#!/usr/bin/env node
/**
 * Automatic End-to-End Verification Layer for SiteTint.
 *
 * Runs real headless Chromium (via zero-dependency CDP) against:
 *   1. Built Popup UI (layout non-truncation, unclipped Tint Pad puck, live messaging, zero errors)
 *   2. Built content.js on Amazon Search & PDP fixtures at real `https://www.amazon.com` origin
 *      (WCAG AA computed contrast, zero filter:invert, visible search sprite, dark checkboxes,
 *       mix-blend-mode:multiply seamless cutouts, live preset switch, 100% clean revert)
 *   3. Auto `prefers-color-scheme` live OS appearance switching + zero-FOUC `document_start` paint
 *   4. macOS Safari Web Extension resource sync & Xcode bundle ID prefix invariant
 *   5. Optional `--live` checks against live amazon.com & news.ycombinator.com with screenshot export
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { contrastRatio, parseCssColor, toOklch } from '../src/domain/color.js';
import { launchHeadlessBrowser } from '../tests/e2e/cdp-driver.mjs';
import { findExtensionResourcesDirs } from './sync-xcode.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist', 'extension');
const FIXTURES = path.join(ROOT, 'tests', 'e2e', 'fixtures');
const ARTIFACTS = path.join(ROOT, 'test-artifacts', 'e2e');
const RUN_LIVE = process.argv.includes('--live');

const contentBundle = fs.readFileSync(path.join(DIST, 'content.js'), 'utf8');

function assertContrastAA(fgCss, bgCss, label, minRatio = 4.5) {
  const fg = parseCssColor(fgCss);
  const bg = parseCssColor(bgCss);
  assert.equal(fg._tag, 'Ok', `${label}: unparseable fg ${fgCss}`);
  assert.equal(bg._tag, 'Ok', `${label}: unparseable bg ${bgCss}`);
  const ratio = contrastRatio(fg.value, bg.value);
  assert.ok(ratio >= minRatio, `${label}: contrast ${ratio.toFixed(2)} < ${minRatio} (${fgCss} on ${bgCss})`);
}

function buildExtensionShim(initialBook = null, activeUrl = 'https://www.amazon.com/s?k=keyboard') {
  return `
    (() => {
      const store = ${initialBook ? JSON.stringify({ safariBoostBookV2: initialBook }) : '{}'};
      const msgListeners = [];
      const changeListeners = [];
      window.__sbSentMessages = [];
      window.__sbDispatchMessage = (msg) => {
        let reply = null;
        for (const fn of msgListeners) fn(msg, {}, (r) => { reply = r; });
        return reply;
      };
      window.browser = {
        storage: {
          local: {
            async get(k) { return { [k]: store[k] }; },
            async set(obj) {
              Object.assign(store, obj);
              for (const l of changeListeners) l({ safariBoostBookV2: { newValue: store.safariBoostBookV2 } }, 'local');
            },
          },
          onChanged: {
            addListener(fn) { changeListeners.push(fn); },
            removeListener(fn) { const i = changeListeners.indexOf(fn); if (i >= 0) changeListeners.splice(i, 1); },
          },
        },
        runtime: {
          onMessage: { addListener(fn) { msgListeners.push(fn); } },
        },
        tabs: {
          async query() { return [{ id: 101, url: ${JSON.stringify(activeUrl)} }]; },
          async sendMessage(tabId, msg) {
            window.__sbSentMessages.push({ tabId, msg });
            return { ok: true };
          },
        },
      };
    })();
  `;
}

async function runSuite(name, fn) {
  const start = Date.now();
  try {
    await fn();
    console.log(`✔ [E2E] ${name} (${Date.now() - start}ms)`);
  } catch (err) {
    console.error(`✖ [E2E] ${name} (${Date.now() - start}ms)`);
    throw err;
  }
}

async function verifyPopupE2e(browser) {
  const page = await browser.openPage();
  try {
    await page.setViewport(356, 640, 2);
    await page.interceptUrls({
      'https://popup.local/popup.html': {
        body: fs.readFileSync(path.join(DIST, 'popup.html')),
        contentType: 'text/html; charset=utf-8',
      },
      'https://popup.local/popup.css': {
        body: fs.readFileSync(path.join(DIST, 'popup.css')),
        contentType: 'text/css; charset=utf-8',
      },
      'https://popup.local/popup.js': {
        body: fs.readFileSync(path.join(DIST, 'popup.js')),
        contentType: 'application/javascript; charset=utf-8',
      },
    });
    await page.addInitScript(buildExtensionShim(null, 'https://www.amazon.com/s?k=keyboard'));
    await page.goto('https://popup.local/popup.html');
    await new Promise((r) => setTimeout(r, 200));

    // Assert layout integrity: zero preset truncation, unclipped puck, Amazon Polish badge visible
    const layout = await page.evaluate(() => {
      const presets = Array.from(document.querySelectorAll('.preset-title')).map((el) => ({
        text: el.textContent,
        truncated: el.scrollWidth > el.clientWidth + 1,
      }));
      const padRect = document.getElementById('tint-pad-wrap').getBoundingClientRect();
      const puckRect = document.getElementById('tint-puck').getBoundingClientRect();
      return {
        host: document.getElementById('site-host').textContent,
        badgeVisible: !document.getElementById('site-badge').classList.contains('hidden'),
        scope: document.getElementById('scope-label').textContent,
        contrast: document.getElementById('contrast-pill').textContent,
        presets,
        puckInsidePad:
          puckRect.left >= padRect.left - 1 &&
          puckRect.right <= padRect.right + 1 &&
          puckRect.top >= padRect.top - 1 &&
          puckRect.bottom <= padRect.bottom + 1,
      };
    });

    assert.equal(layout.host, 'www.amazon.com');
    assert.equal(layout.badgeVisible, true);
    assert.equal(layout.scope, 'amazon.*');
    assert.match(layout.contrast, /^(AAA|AA) · /);
    assert.equal(layout.presets.length, 8);
    assert.deepEqual(
      layout.presets.filter((p) => p.truncated),
      [],
      `Truncated preset titles found: ${JSON.stringify(layout.presets)}`
    );
    assert.equal(layout.puckInsidePad, true, '2D Tint Pad puck must not clip outside canvas');

    // Click 2D Tint Pad via real CDP mouse input -> emits PREVIEW_BOOST + APPLY_BOOST
    await page.clickSelector('#tint-pad-wrap', 0.78, 0.25);
    await new Promise((r) => setTimeout(r, 260));

    const msgs = await page.evaluate(() => window.__sbSentMessages);
    assert.ok(msgs.some((m) => m.msg.type === 'PREVIEW_BOOST'), 'Expected PREVIEW_BOOST message on Tint Pad click');
    assert.ok(msgs.some((m) => m.msg.type === 'APPLY_BOOST'), 'Expected debounced APPLY_BOOST message');

    // Switch to CSS tab & click snippet chip
    await page.clickSelector('[data-tab="css"]');
    await page.clickSelector('[data-snippet="hide-sponsored"]');
    const cssVal = await page.evaluate(() => document.getElementById('custom-css').value);
    assert.ok(cssVal.includes('sp-sponsored-result'));

    // Switch to Sites tab & confirm amazon.* entry exists
    await page.clickSelector('[data-tab="sites"]');
    const siteKeys = await page.evaluate(() =>
      Array.from(document.querySelectorAll('.site-row-key')).map((el) => el.textContent)
    );
    assert.ok(siteKeys.includes('amazon.*'));

    await page.screenshot(path.join(ARTIFACTS, 'popup-sites.png'));

    // An edit made right before the popup closes must still be saved (debounce flushed on pagehide)
    await page.clickSelector('[data-tab="colors"]');
    const flushed = await page.evaluate(async () => {
      document.querySelector('[data-preset-id="plum"]').click();
      window.dispatchEvent(new Event('pagehide'));
      const { safariBoostBookV2 } = await window.browser.storage.local.get('safariBoostBookV2');
      return safariBoostBookV2.entries['amazon.*'].source.presetId;
    });
    assert.equal(flushed, 'plum', 'Closing the popup must not drop the last edit');
    assert.deepEqual(page.getErrors(), [], `Popup console/runtime errors: ${page.getErrors().join('; ')}`);
  } finally {
    await page.close();
  }
}

async function verifyAmazonFixturesE2e(browser) {
  const page = await browser.openPage();
  try {
    await page.setViewport(1366, 860, 1);
    await page.interceptUrls({
      'https://www.amazon.com/s?k=keyboard': {
        body: fs.readFileSync(path.join(FIXTURES, 'amazon-search.html')),
        contentType: 'text/html; charset=utf-8',
      },
      'https://www.amazon.com/dp/B0CF3VGQFL': {
        body: fs.readFileSync(path.join(FIXTURES, 'amazon-pdp.html')),
        contentType: 'text/html; charset=utf-8',
      },
    });
    await page.addInitScript(`${buildExtensionShim(null)}\n${contentBundle}`);

    // 1. Amazon Search Page
    await page.goto('https://www.amazon.com/s?k=keyboard');
    await new Promise((r) => setTimeout(r, 250));

    const search = await page.evaluate(() => {
      const bodyBg = getComputedStyle(document.body).backgroundColor;
      const cardBg = getComputedStyle(document.querySelector('.s-card-container')).backgroundColor;
      const submitBtnBg = getComputedStyle(document.getElementById('nav-search-submit-button')).backgroundColor;
      const checkbox = getComputedStyle(document.querySelector('.a-icon-checkbox'));
      const img = getComputedStyle(document.querySelector('img.s-image'));
      const innerWrapBg = getComputedStyle(document.querySelector('.s-product-image-container .inner-wrap')).backgroundColor;
      const priceColor = getComputedStyle(document.querySelector('.a-price')).color;
      const savingsColor = getComputedStyle(document.querySelector('.savingsPercentage')).color;
      const ctaBg = getComputedStyle(document.querySelector('.a-button-primary .a-button-inner')).backgroundColor;
      const ctaText = getComputedStyle(document.querySelector('.a-button-primary .a-button-text')).color;
      const allStyles = Array.from(document.querySelectorAll('[data-safari-boost-style]'))
        .map((s) => s.textContent)
        .join('\n');
      return {
        rootAttr: document.documentElement.getAttribute('data-safari-boost'),
        siteAttr: document.documentElement.getAttribute('data-safari-boost-site'),
        hasInvert: /invert\s*\(/i.test(allStyles),
        bodyBg,
        cardBg,
        submitBtnBg,
        checkboxBgImg: checkbox.backgroundImage,
        checkboxBgColor: checkbox.backgroundColor,
        imgMixBlend: img.mixBlendMode,
        innerWrapBg,
        frameBg: getComputedStyle(document.querySelector('.s-product-image-container')).backgroundColor,
        frameIcon: getComputedStyle(document.querySelector('.s-product-image-container .a-icon-heart-off')).backgroundColor,
        priceColor,
        savingsColor,
        ctaBg,
        ctaText,
      };
    });

    assert.equal(search.rootAttr, 'on');
    assert.equal(search.siteAttr, 'amazon');
    assert.equal(search.hasInvert, false);
    assert.equal(search.submitBtnBg, 'rgba(0, 0, 0, 0)', 'Search submit button must stay transparent so magnifying glass sprite stays visible');
    assert.equal(search.checkboxBgImg, 'none', 'Sidebar checkbox must replace white sprite');
    assert.notEqual(search.checkboxBgColor, 'rgb(255, 255, 255)', 'Sidebar checkbox must not be bright white');
    assert.equal(search.imgMixBlend, 'multiply', 'Product image must blend seamlessly into matte frame');
    assert.equal(search.innerWrapBg, 'rgba(0, 0, 0, 0)', 'Inner product image wrapper must be transparent');
    assertContrastAA(search.frameIcon, search.frameBg, 'Icon over a light product frame');
    assertContrastAA(search.priceColor, search.cardBg, 'Amazon search price');
    assertContrastAA(search.savingsColor, search.cardBg, 'Amazon search savings %');
    assertContrastAA(search.ctaText, search.ctaBg, 'Amazon Add to cart CTA');

    // Live preset switch to Pine via RuntimeCommand
    await page.evaluate(() => {
      window.__sbDispatchMessage({
        type: 'PREVIEW_BOOST',
        boost: {
          scopeKey: 'amazon.*',
          enabled: true,
          polarity: 'dark',
          source: { kind: 'preset', presetId: 'pine' },
          tuning: { contrast: 1, brightness: 1, imageDim: 0.1, preserveWhiteProductCards: true },
          customCss: '',
        },
      });
    });
    await nextFrame(page);
    const pineBodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    assert.equal(pineBodyBg, 'rgb(15, 26, 22)', 'Live preset switch to Pine should update body canvas');

    // Clean full revert
    await page.evaluate(() => window.__sbDispatchMessage({ type: 'RESET_BOOST' }));
    const reverted = await page.evaluate(() => ({
      rootAttr: document.documentElement.getAttribute('data-safari-boost'),
      styleCount: document.querySelectorAll('[data-safari-boost-style]').length,
      mappedCount: document.querySelectorAll('[data-sb-mapped]').length,
      bodyBg: getComputedStyle(document.body).backgroundColor,
    }));
    assert.equal(reverted.rootAttr, null);
    assert.equal(reverted.styleCount, 0);
    assert.equal(reverted.mappedCount, 0);
    assert.equal(reverted.bodyBg, 'rgb(255, 255, 255)');

    // 2. Amazon Product Detail Page
    await page.goto('https://www.amazon.com/dp/B0CF3VGQFL');
    await new Promise((r) => setTimeout(r, 250));

    const pdp = await page.evaluate(() => {
      const buyBoxBg = getComputedStyle(document.getElementById('desktop_buybox')).backgroundColor;
      const inStockColor = getComputedStyle(document.querySelector('#availability .a-color-success')).color;
      const deliveryColor = getComputedStyle(document.getElementById('contextualIngressPtLabel_deliveryShortLine')).color;
      const landingImg = getComputedStyle(document.getElementById('landingImage'));
      return { buyBoxBg, inStockColor, deliveryColor, landingMixBlend: landingImg.mixBlendMode };
    });

    assert.equal(pdp.landingMixBlend, 'multiply');
    assertContrastAA(pdp.inStockColor, pdp.buyBoxBg, 'Amazon PDP In Stock');
    assertContrastAA(pdp.deliveryColor, pdp.buyBoxBg, 'Amazon PDP delivery line');

    // Quantity stepper glyphs come from a near-black sprite: they must be redrawn in legible ink
    const readStepperIcons = () =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll('[data-a-component="stepper"] .a-icon')).map((icon) => {
          const computed = getComputedStyle(icon);
          const pill = icon.closest('[data-a-component="stepper"]');
          return {
            label: `${pill.dataset.aType} ${icon.className}`,
            sprite: computed.backgroundImage,
            mask: computed.maskImage,
            ink: computed.backgroundColor,
            opacity: computed.opacity,
            pillBg: getComputedStyle(pill).backgroundColor,
          };
        })
      );
    const assertStepperIcons = async (theme) => {
      const icons = await readStepperIcons();
      assert.equal(icons.length, 4);
      for (const icon of icons) {
        assert.equal(icon.sprite, 'none', `${theme} ${icon.label}: dark sprite must be replaced`);
        assert.match(icon.mask, /^url\(/, `${theme} ${icon.label}: glyph must be drawn by a mask`);
        assertContrastAA(icon.ink, icon.pillBg, `${theme} ${icon.label}`);
        assert.equal(icon.opacity, icon.label.endsWith('-disabled') ? '0.45' : '1', `${theme} ${icon.label}: only disabled icons are dimmed`);
      }
    };
    const assertRatingsAndGlyphs = async (theme) => {
      const seen = await page.evaluate(() => {
        const css = (selector) => getComputedStyle(document.querySelector(selector));
        const star = css('#rating .a-icon-star');
        return {
          reviewsBg: css('#customerReviews').backgroundColor,
          track: css('#histogramTable .a-meter').backgroundColor,
          ratingBar: css('#histogramTable > .a-meter .a-meter-bar').backgroundColor,
          progressBar: css('#histogramTable .a-progress-bar .a-meter-bar').backgroundColor,
          starFill: star.backgroundImage,
          starMask: star.maskImage,
          glyphs: Array.from(document.querySelectorAll('#glyphs .a-icon'), (icon) => ({
            name: icon.className,
            sprite: getComputedStyle(icon).backgroundImage,
            mask: getComputedStyle(icon).maskImage,
            ink: getComputedStyle(icon).backgroundColor,
            // The nearest painted surface behind the glyph
            bg: (function surface(el) {
              const bg = getComputedStyle(el).backgroundColor;
              return bg === 'rgba(0, 0, 0, 0)' ? surface(el.parentElement) : bg;
            })(icon.parentElement),
          })),
          expanderArrow: css('.a-icon-extender-expand').borderBottomColor,
          keptSprites: Array.from(document.querySelectorAll('#photo-icons .a-icon'), (icon) => getComputedStyle(icon).backgroundImage),
        };
      });
      const barHue = toOklch(parseCssColor(seen.ratingBar).value).h;
      assert.ok(barHue > 50 && barHue < 95, `${theme}: rating bar must be gold, got ${seen.ratingBar}`);
      const progressHue = toOklch(parseCssColor(seen.progressBar).value).h;
      assert.ok(progressHue > 120 && progressHue < 175, `${theme}: progress bar must stay green, got ${seen.progressBar}`);
      assertContrastAA(seen.ratingBar, seen.track, `${theme} rating bar`, 3);
      assertContrastAA(seen.progressBar, seen.track, `${theme} progress bar`, 3);
      assert.match(seen.starMask, /^url\(/, `${theme}: dark gray stars must be redrawn`);
      assert.match(seen.starFill, /^linear-gradient\(.*70%/, `${theme}: 3.5 stars must fill 70%, got ${seen.starFill}`);
      assert.equal(seen.glyphs.length, 5);
      for (const glyph of seen.glyphs) {
        assert.equal(glyph.sprite, 'none', `${theme} ${glyph.name}: dark sprite must be replaced`);
        assert.match(glyph.mask, /^url\(/, `${theme} ${glyph.name}: glyph must be drawn by a mask`);
        assertContrastAA(glyph.ink, glyph.bg, `${theme} ${glyph.name}`);
      }
      assertContrastAA(seen.expanderArrow, seen.reviewsBg, `${theme} "See more" arrow`);
      assert.ok(seen.keptSprites.every((image) => image.startsWith('url(')), `${theme}: logos, orange stars and already-white icons keep their sprite`);
    };
    await assertStepperIcons('Dark');
    await assertRatingsAndGlyphs('Dark');
    await page.screenshot(path.join(ARTIFACTS, 'amazon-pdp-dark.png'));

    await page.evaluate(() => {
      window.__sbDispatchMessage({
        type: 'PREVIEW_BOOST',
        boost: {
          scopeKey: 'amazon.*',
          enabled: true,
          polarity: 'light',
          source: { kind: 'preset', presetId: 'paper' },
          tuning: { contrast: 1, brightness: 1, imageDim: 0.1, preserveWhiteProductCards: true },
          customCss: '',
        },
      });
    });
    await nextFrame(page);
    await assertStepperIcons('Light');
    await assertRatingsAndGlyphs('Light');

    await page.evaluate(() => window.__sbDispatchMessage({ type: 'RESET_BOOST' }));
    for (const icon of await readStepperIcons()) {
      assert.match(icon.sprite, /^url\(/, `${icon.label}: reset must restore the page's own sprite`);
      assert.equal(icon.mask, 'none');
    }
    assert.deepEqual(page.getErrors(), [], `Amazon E2E errors: ${page.getErrors().join('; ')}`);
  } finally {
    await page.close();
  }
}

async function verifyAmazonHomepageE2e(browser) {
  const page = await browser.openPage();
  try {
    await page.setViewport(1440, 900, 1);
    await page.interceptUrls({
      'https://www.amazon.co.uk/': {
        body: fs.readFileSync(path.join(FIXTURES, 'amazon-homepage.html')),
        contentType: 'text/html; charset=utf-8',
      },
    });
    await page.addInitScript(`${buildExtensionShim(null)}\n${contentBundle}`);
    await page.goto('https://www.amazon.co.uk/');
    await new Promise((r) => setTimeout(r, 250));

    const hp = await page.evaluate(() => {
      const quadCell = document.querySelector('._cXVhZ_asin-container_EaHh8');
      const quadImg = document.querySelector('img._cXVhZ_asin-image_2BYur');
      const quadMeta = document.querySelector('._cXVhZ_asin-metadata_3BlP4');
      const badge = document.querySelector('._cXVhZ_badgeLabel_rzdVa');
      const badgeText = document.querySelector('._cXVhZ_badgeLabel_rzdVa .badge-text');
      const badgeMsg = document.querySelector('._cXVhZ_asin-metadata_3BlP4 .badge-msg');
      const arrow = document.querySelector('.gwm-navigation-right-button');
      const navMain = document.getElementById('nav-main');
      const alexaSub = document.querySelector('.nav-alexa-sub');
      const singleWrap = document.querySelector('.single-card-img-wrap');
      return {
        siteAttr: document.documentElement.getAttribute('data-safari-boost-site'),
        quadCellBg: getComputedStyle(quadCell).backgroundColor,
        quadImgBlend: getComputedStyle(quadImg).mixBlendMode,
        quadMetaBlend: getComputedStyle(quadMeta).mixBlendMode,
        badgeBg: getComputedStyle(badge).backgroundColor,
        badgeColor: getComputedStyle(badgeText).color,
        badgeMsgBg: getComputedStyle(badgeMsg).backgroundColor,
        badgeMsgColor: getComputedStyle(badgeMsg).color,
        arrowBg: getComputedStyle(arrow).backgroundColor,
        arrowBgImg: getComputedStyle(arrow).backgroundImage,
        navMainBg: getComputedStyle(navMain).backgroundColor,
        alexaSubColor: getComputedStyle(alexaSub).color,
        singleWrapBg: getComputedStyle(singleWrap).backgroundColor,
      };
    });

    assert.equal(hp.siteAttr, 'amazon');

    // 1. Quad tile matte frame is light (> 0.70 L) so multiply blends white background seamlessly without blacking out
    const quadCellL = toOklch(parseCssColor(hp.quadCellBg).value).L;
    assert.ok(quadCellL >= 0.72, `Quad tile must stay light matte frame when preserveWhiteProductCards is on, got ${hp.quadCellBg} (L=${quadCellL.toFixed(2)})`);
    assert.equal(hp.quadImgBlend, 'multiply');

    // 2. Metadata wrapper MUST neutralize mix-blend-mode so deal badges NEVER crush to dark maroon
    assert.equal(hp.quadMetaBlend, 'normal', 'Quad metadata wrapper must neutralize mix-blend-mode to normal');
    const badgeBgL = toOklch(parseCssColor(hp.badgeBg).value).L;
    assert.ok(badgeBgL >= 0.44, `Deal badge red must stay vivid, got ${hp.badgeBg} (L=${badgeBgL.toFixed(2)})`);
    assertContrastAA(hp.badgeColor, hp.badgeBg, 'Amazon homepage deal badge inner text');
    assert.equal(hp.badgeMsgBg, 'rgba(0, 0, 0, 0)', 'Deal badge message must stay transparent on matte tile');
    assertContrastAA(hp.badgeMsgColor, hp.quadCellBg, 'Amazon homepage Limited time deal text');

    // 3. Carousel arrow button must be dark-themed (not stark white) with crisp CSS arrow
    const arrowL = toOklch(parseCssColor(hp.arrowBg).value).L;
    assert.ok(arrowL < 0.40, `Carousel arrow button must be dark themed, got ${hp.arrowBg}`);
    assert.equal(hp.arrowBgImg, 'none', 'Carousel arrow dark-stroke inline SVG should be replaced by theme-aware chevron');

    // 4. Top subnav `alexa for shopping` secondary text must pass WCAG AA against #nav-main
    assertContrastAA(hp.alexaSubColor, hp.navMainBg, 'Amazon subnav alexa for shopping text');

    // 5. Bottom-row single product card uses matte product frame (not stark raw #ffffff)
    assert.notEqual(hp.singleWrapBg, 'rgb(255, 255, 255)', 'Single product card should use matte --sb-product-frame-bg, not raw #ffffff');

    // 6. Toggle preserveWhiteProductCards OFF -> quad tile goes dark AND img mix-blend-mode neutralizes to `normal`!
    await page.evaluate(() => {
      window.__sbDispatchMessage({
        type: 'PREVIEW_BOOST',
        boost: {
          scopeKey: 'amazon.*',
          enabled: true,
          polarity: 'dark',
          source: { kind: 'preset', presetId: 'amazon-amber' },
          tuning: { contrast: 1, brightness: 1, imageDim: 0.1, preserveWhiteProductCards: false },
          customCss: '',
        },
      });
    });
    await nextFrame(page);
    const offFrames = await page.evaluate(() => ({
      quadCellBg: getComputedStyle(document.querySelector('._cXVhZ_asin-container_EaHh8')).backgroundColor,
      quadImgBlend: getComputedStyle(document.querySelector('img._cXVhZ_asin-image_2BYur')).mixBlendMode,
      quadMetaBlend: getComputedStyle(document.querySelector('._cXVhZ_asin-metadata_3BlP4')).mixBlendMode,
    }));
    assert.ok(toOklch(parseCssColor(offFrames.quadCellBg).value).L < 0.40, 'Quad tile should darken when product frames are disabled');
    assert.equal(offFrames.quadImgBlend, 'normal', 'Quad IMG must neutralize multiply to normal when tile is dark');
    assert.equal(offFrames.quadMetaBlend, 'normal');

    assert.deepEqual(page.getErrors(), [], `Amazon homepage E2E errors: ${page.getErrors().join('; ')}`);
  } finally {
    await page.close();
  }
}

async function verifyAutoPolarityAndZeroFoucE2e(browser) {
  const page = await browser.openPage();
  try {
    await page.setViewport(1024, 720, 1);
    await page.setEmulatedMedia([{ name: 'prefers-color-scheme', value: 'dark' }]);

    const autoBook = {
      version: 2,
      global: { scopeKey: '*', enabled: false, polarity: 'dark', source: { kind: 'preset', presetId: 'obsidian' } },
      entries: {
        'example.org': {
          scopeKey: 'example.org',
          enabled: true,
          polarity: 'auto',
          source: { kind: 'preset', presetId: 'obsidian' },
          tuning: { contrast: 1, brightness: 1, imageDim: 0.1, preserveWhiteProductCards: true },
          customCss: '',
        },
      },
    };

    await page.interceptUrls({
      'https://example.org/article': {
        body: fs.readFileSync(path.join(FIXTURES, 'article.html')),
        contentType: 'text/html; charset=utf-8',
      },
    });

    // Pre-seed sessionStorage fast-cache and probe data-safari-boost BEFORE DOMContentLoaded
    await page.addInitScript(`
      ${buildExtensionShim(autoBook, 'https://example.org/article')}
      window.sessionStorage.setItem('__safari_boost_fast_cache_v2__', JSON.stringify({
        hostname: 'example.org',
        boost: ${JSON.stringify(autoBook.entries['example.org'])}
      }));
      window.__sbEarlyPaintAttr = null;
      document.addEventListener('DOMContentLoaded', () => {
        window.__sbEarlyPaintAttr = document.documentElement?.getAttribute('data-safari-boost') || null;
      }, { capture: true, once: true });
      ${contentBundle}
    `);

    await page.goto('https://example.org/article');
    await new Promise((r) => setTimeout(r, 200));

    const darkState = await page.evaluate(() => ({
      earlyPaintAttr: window.__sbEarlyPaintAttr,
      activeAttr: document.documentElement.getAttribute('data-safari-boost'),
      bodyBg: getComputedStyle(document.body).backgroundColor,
    }));
    assert.equal(darkState.earlyPaintAttr, 'on', 'Zero-FOUC: fast-cache must paint at document_start');
    assert.equal(darkState.activeAttr, 'on');
    assert.equal(darkState.bodyBg, 'rgb(17, 18, 22)');

    // Dark -> light theme switch must re-read page styles even when the page animates color changes
    await page.evaluate((boost) => {
      const style = document.createElement('style');
      style.id = 'page-transitions';
      style.textContent = '* { transition: color 0.4s, background-color 0.4s; }';
      document.head.appendChild(style);
      window.__sbDispatchMessage({ type: 'PREVIEW_BOOST', boost });
    }, { ...autoBook.entries['example.org'], polarity: 'light', source: { kind: 'preset', presetId: 'paper' } });
    await nextFrame(page);
    const paper = await page.evaluate(() => {
      const callout = document.querySelector('.callout');
      return {
        bg: getComputedStyle(callout).backgroundColor,
        text: getComputedStyle(callout.querySelector('p')).color,
        link: getComputedStyle(callout.querySelector('a')).color,
        styleCount: document.querySelectorAll('[data-safari-boost-style]').length,
      };
    });
    assert.ok(toOklch(parseCssColor(paper.bg).value).L > 0.8, `Callout must turn light, got ${paper.bg}`);
    assertContrastAA(paper.text, paper.bg, 'Article text after dark -> light switch');
    assertContrastAA(paper.link, paper.bg, 'Article link after dark -> light switch');
    assert.ok(toOklch(parseCssColor(paper.text).value).L < 0.4, `Body text must be primary ink, got ${paper.text}`);
    assert.equal(paper.styleCount, 1, 'Transition guard must not stay in the page');
    await page.evaluate((boost) => {
      document.getElementById('page-transitions').remove();
      window.__sbDispatchMessage({ type: 'PREVIEW_BOOST', boost });
    }, autoBook.entries['example.org']);
    await nextFrame(page);

    // Flip OS emulated media to LIGHT -> Auto polarity must cleanly suspend dark theme!
    await page.setEmulatedMedia([{ name: 'prefers-color-scheme', value: 'light' }]);
    await new Promise((r) => setTimeout(r, 150));
    const lightState = await page.evaluate(() => ({
      activeAttr: document.documentElement.getAttribute('data-safari-boost'),
      bodyBg: getComputedStyle(document.body).backgroundColor,
    }));
    assert.equal(lightState.activeAttr, null, 'Auto mode must suspend dark theme in OS light mode');
    assert.equal(lightState.bodyBg, 'rgb(255, 255, 255)');

    // Flip back to DARK -> reactivates cleanly!
    await page.setEmulatedMedia([{ name: 'prefers-color-scheme', value: 'dark' }]);
    await new Promise((r) => setTimeout(r, 150));
    const backToDark = await page.evaluate(() => document.documentElement.getAttribute('data-safari-boost'));
    assert.equal(backToDark, 'on');
    assert.deepEqual(page.getErrors(), []);
  } finally {
    await page.close();
  }
}

/** Previews are painted on the next frame. */
const nextFrame = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

async function verifyLiveSurfacesE2e(browser) {
  const page = await browser.openPage();
  const url = 'https://example.org/live';
  const tuning = { contrast: 1, brightness: 1, imageDim: 0.1, preserveWhiteProductCards: true };
  const entry = { scopeKey: 'example.org', enabled: true, polarity: 'dark', source: { kind: 'preset', presetId: 'obsidian' }, tuning, customCss: '' };
  const settle = () => new Promise((r) => setTimeout(r, 120));
  const css = (selector, prop, pseudo = null) =>
    page.evaluate(({ selector, prop, pseudo }) => getComputedStyle(document.querySelector(selector), pseudo)[prop], { selector, prop, pseudo });
  const lch = (value) => toOklch(parseCssColor(value).value);
  try {
    await page.setViewport(900, 700, 1);
    await page.interceptUrls({ [url]: { body: fs.readFileSync(path.join(FIXTURES, 'live-surfaces.html')) } });
    await page.addInitScript(
      `${buildExtensionShim({ version: 2, global: { ...entry, scopeKey: '*', enabled: false }, entries: { 'example.org': entry } }, url)}\n${contentBundle}`
    );
    await page.goto(url);
    await settle();
    const pageBg = await css('body', 'backgroundColor');

    // Surfaces that take no inline style of their own
    const badgeBg = await css('#badge', 'backgroundColor', '::before');
    assert.equal(badgeBg, pageBg, 'White ::before box must follow the page');
    assertContrastAA(await css('#badge', 'color', '::before'), badgeBg, '::before text');
    assert.equal(await css('#tip', 'borderTopColor', '::after'), pageBg, 'Tooltip arrow must match its surface');
    assertContrastAA(await css('#path', 'fill'), pageBg, 'Dark SVG icon', 3);
    assert.equal(await css('#disc', 'fill'), 'rgb(0, 0, 0)', 'Two-tone artwork must not be flattened');
    assertContrastAA(await css('#outlined', 'outlineColor'), pageBg, 'Outline', 1.5);
    assertContrastAA(await css('#underlined', 'textDecorationColor'), pageBg, 'Underline');
    assertContrastAA(await css('#field', 'caretColor'), await css('#field', 'backgroundColor'), 'Caret');

    // Hover: remapped, does not leak into children, respects the page's cascade, and ends cleanly
    const rowBg = await css('#row', 'backgroundColor');
    const childBg = await css('#row-child', 'backgroundColor');
    await page.hover('#row');
    const rowHover = await css('#row', 'backgroundColor');
    assert.notEqual(rowHover, rowBg, 'Hover color must show');
    assert.ok(lch(rowHover).L < 0.45 && lch(rowHover).C > 0.03, `Hover must be a dark tinted surface, got ${rowHover}`);
    assertContrastAA(await css('#row', 'color'), rowHover, 'Text on hovered row');
    assert.equal(await css('#row-child', 'backgroundColor'), childBg, 'Hover color must not leak into children');
    const lockedBg = await css('#locked', 'backgroundColor');
    await page.hover('#locked');
    assert.equal(await css('#locked', 'backgroundColor'), lockedBg, 'A stronger resting rule must beat :hover');
    await page.hover('#plain');
    assert.ok(lch(await css('#plain', 'backgroundColor')).L < 0.45, 'Hover on a transparent element must be themed');
    const iconFill = await css('#path', 'fill');
    await page.hover('#icon');
    assert.notEqual(await css('#path', 'fill'), iconFill, 'Icon hover color must show');
    // Text that inherits its color must follow the hovered element, or it vanishes into the new background
    await page.hover('#solid');
    const solidHover = await css('#solid', 'backgroundColor');
    assertContrastAA(await css('#solid-text', 'color'), solidHover, 'Child text on hovered button');
    assertContrastAA(await css('#solid-deep', 'color'), solidHover, 'Nested text on hovered button');
    await page.hover('#order');
    assertContrastAA(await css('#order', 'color'), await css('#order', 'backgroundColor'), 'Text when only the background hovers');
    const moreText = await css('#more-text', 'color');
    const moreArrow = await css('#more', 'color', '::after');
    await page.hover('#more');
    assert.notEqual(await css('#more-text', 'color'), moreText, 'Link text must follow link hover');
    assert.notEqual(await css('#more', 'color', '::after'), moreArrow, 'Generated text must follow link hover');
    await page.hover();
    assert.equal(await css('#row', 'backgroundColor'), rowBg, 'Hover color must end with the hover');

    // Class change made while hovered, on an element that also animates
    const restingTab = await css('#tab', 'backgroundColor');
    await page.hover('#tab');
    await page.evaluate(() => {
      const tab = document.getElementById('tab');
      window.__slid = false;
      tab.addEventListener('transitionrun', (e) => { if (e.propertyName === 'transform') window.__slid = true; });
      tab.classList.add('selected');
    });
    await new Promise((r) => setTimeout(r, 450));
    const selected = await css('#tab', 'backgroundColor');
    assert.ok(lch(selected).C > 0.08, `Selected tab must turn blue, got ${selected}`);
    assertContrastAA(await css('#tab', 'color'), selected, 'Selected tab text');
    assert.equal(await page.evaluate(() => window.__slid), true, 'Page movement transitions must survive a repaint');
    await page.evaluate(() => document.getElementById('tab').classList.remove('selected'));
    await page.hover();
    await new Promise((r) => setTimeout(r, 450));
    assert.equal(await css('#tab', 'backgroundColor'), restingTab, 'Deselected tab must return to its resting color');

    // Class change made while focused: the focus color must not become the resting color
    const restingFocusable = await css('#focusable', 'backgroundColor');
    await page.evaluate(() => { const el = document.getElementById('focusable'); el.focus(); el.classList.add('on'); });
    await settle();
    await page.evaluate(() => document.getElementById('focusable').blur());
    await settle();
    assert.equal(await css('#focusable', 'backgroundColor'), restingFocusable, 'Focus color must end with focus');

    // A new element must appear in its themed color, not fade in from the page's white
    const firstPaint = await page.evaluate(async () => {
      const frame = () => new Promise((r) => requestAnimationFrame(r));
      const el = document.createElement('div');
      el.className = 'fade';
      document.body.append(el);
      for (let i = 0; i < 3; i++) await frame();
      const color = getComputedStyle(el).backgroundColor;
      el.remove();
      return color;
    });
    assert.equal(firstPaint, pageBg, 'Added element must not flash');

    // A burst of inline writes is throttled, but the color it ends on is still themed
    await page.evaluate(async () => {
      const el = document.getElementById('inline');
      for (let i = 0; i <= 40; i++) {
        el.style.background = i % 2 ? '#ffffff' : '#ffeeaa';
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }
    });
    await new Promise((r) => setTimeout(r, 1100));
    assert.ok(lch(await css('#inline', 'backgroundColor')).L < 0.45, 'Last color of a burst must be themed');

    // Class changes on the root or an earlier sibling recolor exactly the elements the page's rules name
    const themed = async (selector) => lch(await css(selector, 'backgroundColor'));
    const restingLamp = await css('#lamp', 'backgroundColor');
    for (const [target, name, reached] of [
      ['html', 'night', ['#lamp', '#nested', '#utility']],
      ['body', 'tinted', ['#variable']],
      ['#switch', 'open', ['#panel']],
    ]) {
      const toggle = () => page.evaluate(({ target, name }) => document.querySelector(target).classList.toggle(name), { target, name });
      await toggle();
      await settle();
      for (const selector of reached) assert.ok((await themed(selector)).C > 0.05, `${target}.${name} must recolor ${selector}`);
      await toggle();
      await settle();
      for (const selector of reached) assert.equal(await css(selector, 'backgroundColor'), restingLamp, `${selector} must return to rest`);
    }

    // Dragging a slider: many previews in one frame cost one repaint, and applying the last costs none
    const drag = await page.evaluate(async (boost) => {
      const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const read = window.getComputedStyle;
      let reads = 0;
      window.getComputedStyle = (el, pseudo) => { if (el.id === 'lamp') reads++; return read.call(window, el, pseudo); };
      const send = (type, brightness) => window.__sbDispatchMessage({ type, boost: { ...boost, tuning: { ...boost.tuning, brightness } } });
      for (let i = 1; i <= 10; i++) send('PREVIEW_BOOST', 1 + i / 100);
      await frame();
      const previews = reads;
      const color = read(document.getElementById('lamp')).backgroundColor;
      send('APPLY_BOOST', 1.1);
      const applied = reads - previews;
      send('PREVIEW_BOOST', 1.2);
      send('APPLY_BOOST', 1.1);
      await frame();
      const isStale = read(document.getElementById('lamp')).backgroundColor !== color;
      send('APPLY_BOOST', 1);
      window.getComputedStyle = read;
      return { previews, applied, isStale };
    }, entry);
    assert.deepEqual(drag, { previews: 1, applied: 0, isStale: false }, 'Previews must be painted once per frame');

    // Inline colors written by page scripts
    await page.evaluate(() => { document.getElementById('inline').style.background = '#ffe08a'; });
    await settle();
    const inlineBg = await css('#inline', 'backgroundColor');
    assert.ok(lch(inlineBg).L < 0.45, `Inline write must be themed, got ${inlineBg}`);
    assertContrastAA(await css('#inline', 'color'), inlineBg, 'Text after inline write');

    // Our own writes must not feed the observer, and revert must leave nothing behind
    const writes = await page.evaluate(async () => {
      let count = 0;
      const obs = new MutationObserver((records) => { count += records.length; });
      obs.observe(document.documentElement, { subtree: true, childList: true, attributes: true });
      await new Promise((r) => setTimeout(r, 300));
      obs.disconnect();
      return count;
    });
    assert.equal(writes, 0, 'The extension must be idle when the page is');
    const leftovers = await page.evaluate(() => {
      window.__sbDispatchMessage({ type: 'RESET_BOOST' });
      return {
        marks: document.querySelectorAll('[data-sb-mapped], [data-sb-before], [data-sb-after], [data-sb-inherits], [data-sb-reading], [data-safari-boost-style]').length,
        inline: document.getElementById('inline').style.backgroundColor,
        styled: Array.from(document.querySelectorAll('[style]'), (el) => `${el.id || el.tagName}: ${el.getAttribute('style')}`),
        fill: getComputedStyle(document.getElementById('path')).fill,
      };
    });
    assert.deepEqual(leftovers, {
      marks: 0,
      inline: 'rgb(255, 224, 138)',
      styled: ['row-child: background: rgb(255, 255, 255);', 'inline: background: rgb(255, 224, 138); color: rgb(34, 34, 34);'],
      fill: 'rgb(17, 17, 17)',
    });
    assert.deepEqual(page.getErrors(), []);
  } finally {
    await page.close();
  }
}

async function verifyLateStylesheetsE2e(browser) {
  const page = await browser.openPage();
  const origin = 'https://example.org';
  const url = `${origin}/late`;
  const tuning = { contrast: 1, brightness: 1, imageDim: 0.1, preserveWhiteProductCards: true };
  const entry = { scopeKey: 'example.org', enabled: true, polarity: 'dark', source: { kind: 'preset', presetId: 'obsidian' }, tuning, customCss: '' };
  const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));
  const css = (selector, prop) =>
    page.evaluate(({ selector, prop }) => getComputedStyle(document.querySelector(selector))[prop], { selector, prop });
  const lch = (value) => toOklch(parseCssColor(value).value);
  const text = (body, more = {}) => ({ body, contentType: 'text/css; charset=utf-8', ...more });
  const addLink = (href) =>
    page.evaluate((href) => new Promise((resolve) => {
      const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href });
      link.onload = resolve;
      document.head.append(link);
    }), href);
  /** Counts how often each element's own style is read while `work` runs, leaving out pseudo-elements. */
  const readsDuring = async (work) => {
    await page.evaluate(() => {
      const read = window.getComputedStyle;
      window.__reads = {};
      window.__stopReads = () => { window.getComputedStyle = read; return window.__reads; };
      window.getComputedStyle = (el, pseudo) => { if (el.id && !pseudo) window.__reads[el.id] = (window.__reads[el.id] || 0) + 1; return read.call(window, el, pseudo); };
    });
    await work();
    return page.evaluate(() => window.__stopReads());
  };
  const assertBlue = async (selector, label) => {
    const bg = await css(selector, 'backgroundColor');
    assert.ok(lch(bg).C > 0.08 && lch(bg).L < 0.65, `${label}: must take its new color, got ${bg}`);
    assertContrastAA(await css(selector, 'color'), bg, label);
  };
  try {
    await page.setViewport(900, 700, 1);
    await page.interceptUrls({
      [url]: { body: fs.readFileSync(path.join(FIXTURES, 'late-styles.html')) },
      [`${origin}/slow.css`]: text('.slow { background: #ffffff; color: #222222; border: 1px solid #dddddd; }', { delayMs: 500 }),
      [`${origin}/lazy.css`]: text('.lazy { background: #0b57d0; color: #ffffff; }'),
      ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`https://cdn.example.net/burst-${i}.css`, text(`.b${i} { color: red; }`)])),
      'https://cdn.example.net/cross.css': text('.cross { background: #0b57d0; color: #ffffff; } .hovered:hover { background: #ffe08a; }'),
    });
    // Records what was painted before the slow sheet arrived
    await page.addInitScript(
      `${buildExtensionShim({ version: 2, global: { ...entry, scopeKey: '*', enabled: false }, entries: { 'example.org': entry } }, url)}\n${contentBundle}
      document.addEventListener('DOMContentLoaded', () => setTimeout(() => {
        window.__paintedEarly = Boolean(document.querySelector('#slow[data-sb-mapped]')) && !Array.from(document.styleSheets).some((s) => /slow/.test(s.href));
      }, 60));`
    );
    await page.goto(url);
    await settle();
    assert.equal(await page.evaluate(() => window.__paintedEarly), true, 'The page must be painted before its slow stylesheet loads');

    // 1. A link in <head> that finishes after the first paint
    const slowBg = await css('#slow', 'backgroundColor');
    assert.ok(lch(slowBg).L < 0.45, `Slow stylesheet's white card must turn dark, got ${slowBg}`);
    assertContrastAA(await css('#slow-text', 'color'), slowBg, 'Text on a late card');
    assert.ok(lch(await css('#slow', 'borderTopColor')).L < 0.6, 'Late border must be themed');

    // 2. A sheet scripts may not read, loaded while the pointer rests on an element it gives a hover color
    const restingHovered = await css('#hovered', 'backgroundColor');
    await page.hover('#hovered');
    await addLink('https://cdn.example.net/cross.css');
    await settle();
    await assertBlue('#cross', 'Cross-origin sheet');
    await page.hover();
    await settle();
    assert.equal(await css('#hovered', 'backgroundColor'), restingHovered, 'A hover color read while loading must end with the hover');

    // 3. An injected <style> repaints what it matches and nothing else, then its removal undoes it
    const restingInjected = await css('#injected', 'backgroundColor');
    const reads = await readsDuring(async () => {
      await page.evaluate(() => {
        const style = Object.assign(document.createElement('style'), { id: 'late-style', textContent: '.injected { background: #0b57d0; color: #ffffff; }' });
        document.head.append(style);
      });
      await settle();
    });
    await assertBlue('#injected', 'Injected style');
    assert.equal(reads.quiet, undefined, 'Elements a small sheet does not match must not be read again');
    assert.equal(reads.injected, 1, 'One new sheet must cost one repaint');
    await page.evaluate(() => { document.getElementById('late-style').textContent = '.injected { background: #ffffff; }'; });
    await settle();
    assert.ok(lch(await css('#injected', 'backgroundColor')).L < 0.45, 'Rewritten <style> must be themed');
    await page.evaluate(() => document.getElementById('late-style').remove());
    await settle();
    assert.equal(await css('#injected', 'backgroundColor'), restingInjected, 'Removing a sheet must undo its color');

    // 4. The common lazy-loading trick: a print sheet switched to all media, and back off
    const restingLazy = await css('#lazy-card', 'backgroundColor');
    await page.evaluate(() => { document.getElementById('lazy').media = 'all'; });
    await settle();
    await assertBlue('#lazy-card', 'Lazy sheet');
    await page.evaluate(() => { document.getElementById('lazy').disabled = true; });
    await settle();
    assert.equal(await css('#lazy-card', 'backgroundColor'), restingLazy, 'Disabling a sheet must undo its color');

    // 5. A color variable set on the root can recolor anything
    await page.evaluate(() => {
      document.head.append(Object.assign(document.createElement('style'), { textContent: ':root { --late: #0b57d0; }' }));
    });
    await settle();
    await assertBlue('#variable', 'Late root variable');

    // 6. Many unreadable sheets in a row must not repaint the page once each
    const burst = await readsDuring(async () => {
      await page.evaluate(async () => {
        const load = (i) => new Promise((resolve) => {
          const link = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: `https://cdn.example.net/burst-${i}.css` });
          link.onload = resolve;
          document.head.append(link);
        });
        for (let i = 0; i < 12; i++) {
          await load(i);
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        }
      });
      await settle(700);
    });
    assert.ok(burst.quiet >= 1 && burst.quiet <= 4, `12 sheets in a row must share repaints, got ${burst.quiet}`);

    // 7. Cascade order: a rule repeated after its rival wins again, and so does a sheet moved to the end
    const addStyle = (id, text) =>
      page.evaluate(({ id, text }) => document.head.append(Object.assign(document.createElement('style'), { id, textContent: text })), { id, text });
    const BLUE = 'background: #0b57d0; color: #ffffff;';
    await addStyle('first', `#injected { ${BLUE} }`);
    await addStyle('second', '#injected { background: #ffffff; color: #111111; }');
    await settle();
    assert.ok(lch(await css('#injected', 'backgroundColor')).C < 0.03);
    await page.evaluate(() => document.head.append(document.getElementById('first')));
    await settle();
    await assertBlue('#injected', 'Moved sheet');
    await addStyle('third', '#injected { background: #ffffff; color: #111111; }');
    await settle();
    assert.ok(lch(await css('#injected', 'backgroundColor')).C < 0.03, 'Repeated rule must win over the one before it');
    await page.evaluate(() => ['first', 'second', 'third'].forEach((id) => document.getElementById(id).remove()));

    // 8. Rules that hold at rest, and borders whose width arrives after their color
    await addStyle('rest', `#injected:not(:hover) { ${BLUE} } #quiet { border-color: #dddddd; }`);
    await settle();
    await assertBlue('#injected', ':not(:hover) rule');
    await addStyle('width', '#quiet { border-width: 2px; border-style: solid; }');
    await settle();
    assert.ok(lch(await css('#quiet', 'borderTopColor')).L < 0.6, 'Border that becomes visible late must be themed');
    await page.evaluate(() => ['rest', 'width'].forEach((id) => document.getElementById(id).remove()));

    // 9. Breakpoints and the system appearance switch page colors without any DOM change
    await addStyle('media', `@media (max-width: 700px) { #injected { ${BLUE} } } @media (prefers-color-scheme: light) { #quiet { ${BLUE} } }`);
    await settle();
    const wide = await css('#injected', 'backgroundColor');
    await page.setViewport(600, 700, 1);
    await page.setEmulatedMedia([{ name: 'prefers-color-scheme', value: 'light' }]);
    await settle(600);
    await assertBlue('#injected', 'Narrow breakpoint');
    await assertBlue('#quiet', 'System appearance');
    await page.setViewport(900, 700, 1);
    await settle(600);
    assert.equal(await css('#injected', 'backgroundColor'), wide, 'Leaving the breakpoint must undo its color');
    await page.evaluate(() => document.getElementById('media').remove());

    // 10. Rules inserted by script after a click, and off again through the sheet's own switch
    await settle(1100);
    await page.evaluate((blue) => {
      document.querySelector('style').sheet.insertRule(`#injected { ${blue} }`, 0);
      document.body.dispatchEvent(new Event('pointerup', { bubbles: true }));
    }, BLUE);
    await settle(400);
    await assertBlue('#injected', 'Rule inserted by a click handler');
    await page.evaluate(() => document.querySelector('style').sheet.deleteRule(0));

    // 11. A page that replaces <head> or resets <html> must not lose the theme
    await page.evaluate(() => {
      document.head.replaceWith(document.head.cloneNode(false));
      for (const { name } of [...document.documentElement.attributes]) document.documentElement.removeAttribute(name);
    });
    await settle();
    assert.equal(await css('body', 'backgroundColor'), 'rgb(17, 18, 22)', 'Theme must survive a replaced <head>');
    assert.equal(await page.evaluate(() => document.documentElement.getAttribute('data-safari-boost')), 'on');
    await settle(1200);

    // Idle afterwards, and fully reverted
    const idle = await readsDuring(() => settle(300));
    assert.deepEqual(idle, {}, 'Nothing may be read while the page is idle');
    const marks = await page.evaluate(() => {
      window.__sbDispatchMessage({ type: 'RESET_BOOST' });
      return document.querySelectorAll('[data-sb-mapped], [data-sb-reading], [data-safari-boost-style]').length;
    });
    assert.equal(marks, 0);
    assert.deepEqual(page.getErrors(), []);
  } finally {
    await page.close();
  }
}

async function verifyRestingStatesE2e(browser) {
  const page = await browser.openPage();
  const url = 'https://example.org/states';
  const tuning = { contrast: 1, brightness: 1, imageDim: 0.1, preserveWhiteProductCards: true };
  const entry = { scopeKey: 'example.org', enabled: true, polarity: 'dark', source: { kind: 'preset', presetId: 'obsidian' }, tuning, customCss: '' };
  const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));
  const bg = (id) => page.evaluate((id) => getComputedStyle(document.getElementById(id)).backgroundColor, id);
  const lch = (value) => toOklch(parseCssColor(value).value);
  // Every mismatch is reported at once, because each case is independent
  const problems = [];
  const same = async (a, b, label) => {
    const [x, y] = [await bg(a), typeof b === 'string' && b.startsWith('rgb') ? b : await bg(b)];
    if (x !== y) problems.push(`${label}: ${x}, expected ${y}`);
  };
  try {
    await page.setViewport(900, 700, 1);
    await page.interceptUrls({ [url]: { body: fs.readFileSync(path.join(FIXTURES, 'resting-states.html')) } });
    await page.addInitScript(
      `${buildExtensionShim({ version: 2, global: { ...entry, scopeKey: '*', enabled: false }, entries: { 'example.org': entry } }, url)}\n${contentBundle}`
    );
    await page.goto(url);
    await settle();

    await page.evaluate(() => document.activeElement.blur());
    await settle();
    await same('focused', 'unfocused', 'Focused at first paint, then blurred');
    await page.evaluate(() => {
      const added = Object.assign(document.createElement('button'), { id: 'added', textContent: 'Added' });
      document.body.append(added);
      added.focus();
    });
    await settle();
    await page.evaluate(() => document.activeElement.blur());
    await settle();
    await same('added', 'unfocused', 'Focused when added, then blurred');

    const restingCell = await bg('cell');
    await page.hover('#under');
    await page.evaluate(() => document.getElementById('cell').classList.add('on'));
    await settle();
    await page.hover();
    await settle();
    await same('cell', restingCell, 'Changed while its row was hovered');

    await page.evaluate(() => document.getElementById('on').click());
    await settle();
    await same('track-on', 'track-off', 'Checked at first paint, then unchecked');
    await page.evaluate(() => document.getElementById('on').click());
    await settle();
    if (lch(await bg('track-on')).C < 0.05) problems.push('Checked again: must be blue');

    await page.evaluate(() => { document.getElementById('submit').disabled = false; document.getElementById('group').disabled = false; });
    await settle();
    await same('submit', 'ready', 'Enabled button');
    await same('grouped', 'ready', 'Button in an enabled fieldset');

    await page.evaluate(() => document.getElementById('message').classList.add('bad'));
    await settle();
    const blue = async (id, label) => { if (lch(await bg(id)).C < 0.05) problems.push(`${label}: must be blue`); };
    const plain = async (id, label) => { if (lch(await bg(id)).C >= 0.05) problems.push(`${label}: must not be blue`); };
    await blue('field', ':has() on an ancestor');
    await blue('after', ':has() on an earlier sibling');
    await blue('no-bad', ':not(:has()) before the change');
    await page.evaluate(() => {
      for (const id of ['message-2', 'message-3']) document.getElementById(id).classList.add('bad');
      document.getElementById('dialog').classList.add('open');
    });
    await settle();
    await plain('no-bad', ':not(:has())');
    await blue('before', ':has(+ …)');
    await blue('panel', 'body:has() with a descendant');

    // The same card, visited again and again inside a wrapper that stays hovered
    const restingCard = await bg('card');
    for (const visit of [1, 2, 3]) {
      await page.hover('#card');
      await page.clickSelector('#card');
      await settle();
      await page.hover('#elsewhere');
      await settle();
      await same('card', restingCard, `Clicked and left, visit ${visit}`);
    }
    // Read while pressed, then released outside
    await page.hover('#card-2');
    await page.mouse('mousePressed', '#card-2');
    await page.evaluate(() => document.getElementById('card-2').classList.add('on'));
    await settle();
    await page.hover('#elsewhere');
    await page.mouse('mouseReleased', '#elsewhere');
    await settle();
    await same('card-2', restingCard, 'Pressed, then released elsewhere');
    // A moved element gets no event of its own when it slips away from the pointer
    await page.hover('#card-2');
    await page.evaluate(() => { document.getElementById('card-2').classList.remove('on'); });
    await settle();
    await page.evaluate(() => document.body.append(document.getElementById('card-2')));
    await page.hover('#elsewhere');
    await settle();
    await same('card-2', restingCard, 'Moved while hovered');

    // Switches: animated by the page, driven by variables, and set by script without any `change`
    const fading = await page.evaluate(async () => {
      const track = document.getElementById('fade');
      const color = () => getComputedStyle(track).backgroundColor;
      document.getElementById('toggle').click();
      await new Promise((r) => setTimeout(r, 150));
      const middle = color();
      await new Promise((r) => setTimeout(r, 500));
      return { middle, end: color() };
    });
    if (fading.middle === fading.end) problems.push('A switch must keep its own color animation');
    await page.evaluate(() => document.getElementById('vars').click());
    await settle();
    await blue('knob', 'Switch colored by a variable');
    await page.evaluate(() => {
      document.getElementById('elsewhere').onclick = () => { document.getElementById('vars').checked = false; };
    });
    await page.clickSelector('#elsewhere');
    await settle();
    await same('knob', 'knob-off', 'Unchecked by script during a click');
    const writes = await page.evaluate(async () => {
      let count = 0;
      const observer = new MutationObserver((records) => { count += records.length; });
      observer.observe(document.body, { subtree: true, childList: true, attributes: true });
      document.getElementById('panel').click();
      await new Promise((r) => setTimeout(r, 100));
      observer.disconnect();
      return count;
    });
    if (writes > 0) problems.push(`A click that changes no control must not repaint, saw ${writes} writes`);

    // Rules that a copied state rule cannot express are followed too
    await page.evaluate(() => { for (const id of ['local', 'mixed', 'ticked', 'edged']) document.getElementById(id).click(); });
    await settle();
    await blue('track-local', 'Switch with a variable set on its own container');
    await blue('track-mixed', 'Switch with a color we cannot parse');
    const drawn = await page.evaluate(() => ({
      tick: getComputedStyle(document.getElementById('tick'), '::before').color,
      edge: getComputedStyle(document.getElementById('edge')).borderTopColor,
    }));
    if (lch(drawn.tick).L < 0.6) problems.push(`Check mark must be visible: ${drawn.tick}`);
    if (lch(drawn.edge).L > 0.6) problems.push(`Border that appears must be themed: ${drawn.edge}`);
    // The last change lands together with a new stylesheet, and without any event
    await page.evaluate(() => {
      document.getElementById('local').checked = false;
      document.head.append(Object.assign(document.createElement('style'), { textContent: 'input:checked + .extra { --x: red }' }));
    });
    await settle();
    await same('track-local', 'lane-off', 'Unchecked by script while a stylesheet arrives');

    // Rules after one with `:placeholder-shown`
    const restingTile = await bg('tile');
    await page.hover('#tile-2');
    await page.evaluate(() => document.getElementById('tile-2').setAttribute('style', 'background: #fffffe'));
    await settle();
    await page.evaluate(() => document.getElementById('tile-2').removeAttribute('style'));
    await settle();
    await page.hover();
    await settle();
    await same('tile-2', restingTile, 'Read while hovered, after a :placeholder-shown rule');
    await page.evaluate(() => document.getElementById('night').classList.add('night'));
    await settle();
    if ((await bg('tile')) === restingTile) problems.push('A class toggle must reach rules after a :placeholder-shown rule');
    await page.evaluate(() => {
      const css = '.late-in > input:not(:placeholder-shown) ~ label { color: #333333; } .late { background: #ffffff; color: #222222; }';
      document.head.append(Object.assign(document.createElement('style'), { textContent: css }));
    });
    await settle();
    if (lch(await bg('late')).L > 0.5) problems.push(`Late stylesheet with a :placeholder-shown rule: ${await bg('late')}`);

    // Text color that comes from a painted wrapper must not be mapped a second time
    const ink = (id) => page.evaluate((id) => getComputedStyle(document.getElementById(id)).color, id);
    await page.evaluate(() => {
      for (const id of ['note', 'in-link']) document.getElementById(id).classList.add('on');
      document.getElementById('note-2').after(Object.assign(document.createElement('p'), { id: 'note-3', textContent: 'Added' }));
    });
    await settle();
    for (const id of ['note', 'bold', 'note-3']) {
      if ((await ink(id)) !== (await ink('note-2'))) problems.push(`Inherited text color of ${id}: ${await ink(id)}, expected ${await ink('note-2')}`);
    }
    await page.hover('#link');
    if ((await ink('in-link')) !== (await ink('link'))) problems.push('A repainted child must follow the hover color of its link');
    await page.hover();

    await page.evaluate(() => { document.getElementById('menu').classList.remove('current'); document.getElementById('menu-2').classList.add('current'); });
    await settle();
    if (lch(parseCssColor(await bg('menu-link')).value.a ? await bg('menu-link') : '#000000').C >= 0.05) problems.push('Menu item left: must not be blue');
    await blue('menu-link-2', 'Menu item entered, with :not(:hover)');

    await page.evaluate(() => { document.getElementById('gloss').click(); document.getElementById('deep-open').classList.add('unfolded'); });
    await settle();
    const gloss = await page.evaluate(() => getComputedStyle(document.getElementById('glossy')).backgroundImage);
    if (gloss !== 'none') problems.push(`A checked color must replace the gradient: ${gloss}`);
    await blue('deep-item', 'Nested rules below :has()');

    await page.evaluate(() => {
      document.head.append(Object.assign(document.createElement('style'), { textContent: '.late-hover, .late { outline: 2px solid #cccccc }' }));
    });
    await settle();
    await page.evaluate(() => {
      document.head.append(Object.assign(document.createElement('style'), { textContent: '.late-hover:hover { outline-color: #0b57d0 }' }));
      // The page's own write in the same moment must win, also after we leave
      document.getElementById('newly').style.outlineColor = 'rgb(200, 0, 0)';
      document.getElementById('newly').style.outlineColor = '';
      document.getElementById('late').style.outline = '2px solid rgb(200, 0, 0)';
    });
    await settle(300);
    const outline = () => page.evaluate(() => getComputedStyle(document.getElementById('newly')).outlineColor);
    const restingOutline = await outline();
    await page.hover('#newly');
    await settle();
    if ((await outline()) === restingOutline) problems.push('A hover rule that arrives late must show on painted elements');
    await page.hover();

    const icon = await page.evaluate(() => Array.from(document.querySelectorAll('#icon path'), (el) => getComputedStyle(el).fill));
    if (Math.abs(lch(icon[0]).L - lch(icon[1]).L) < 0.06) problems.push(`Two-tone icon merged: ${icon}`);

    const restingNested = await bg('nested');
    await page.hover('#nested');
    if ((await bg('nested')) === restingNested) problems.push('Hover color inside a nested @media must show');
    await page.hover();

    // A page may replace <html>'s children and bring the body a frame later
    await page.evaluate(async () => {
      const { head, body } = document;
      head.remove();
      body.remove();
      document.documentElement.append(document.createElement('head'));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      document.head.replaceWith(head);
      document.documentElement.append(body);
    });
    await settle();
    problems.push(...page.getErrors());

    // Copies of painted elements carry our paint; it must not pass for the page's own style
    const copies = await page.evaluate(async () => {
      const copy = document.getElementById('painted').cloneNode(true);
      const plain = document.getElementById('ready').cloneNode(true);
      const recolored = document.getElementById('painted').cloneNode(true);
      recolored.style.backgroundColor = 'rgb(200, 0, 0)';
      document.body.append(Object.assign(copy, { id: 'copy' }), Object.assign(plain, { id: 'plain-copy' }), Object.assign(recolored, { id: 'recolored' }));
      await new Promise((r) => setTimeout(r, 100));
      const late = Object.assign(document.getElementById('painted').cloneNode(true), { id: 'late-copy' });
      document.body.append(late);
      window.__sbDispatchMessage({ type: 'RESET_BOOST' });
      return ['painted', 'copy', 'late-copy', 'plain-copy'].map((id) => document.getElementById(id).getAttribute('style'))
        .concat(document.getElementById('recolored').style.backgroundColor, document.getElementById('late').style.outlineColor);
    });
    const own = 'background: rgb(255, 243, 196);';
    if (JSON.stringify(copies) !== JSON.stringify([own, own, own, null, 'rgb(200, 0, 0)', 'rgb(200, 0, 0)'])) problems.push(`Copies after revert: ${JSON.stringify(copies)}`);
    const marks = await page.evaluate(() => Array.from(document.querySelectorAll('*')).flatMap((el) => el.getAttributeNames().filter((name) => name.startsWith('data-sb-'))));
    if (marks.length > 0) problems.push(`Marks left after revert: ${marks.join()}`);
    assert.deepEqual(problems, []);
  } finally {
    await page.close();
  }
}

async function verifyMacOsBundleSyncE2e() {
  const dirs = findExtensionResourcesDirs();
  assert.ok(dirs.length >= 1, 'Expected synced Xcode extension Resources directory under safari/');

  const manifest = JSON.parse(fs.readFileSync(path.join(DIST, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);

  const requiredFiles = [
    'manifest.json',
    'content.js',
    'background.js',
    'popup.js',
    'popup.html',
    'popup.css',
    ...Object.values(manifest.icons),
  ];

  for (const resDir of dirs) {
    for (const rel of requiredFiles) {
      const distBuf = fs.readFileSync(path.join(DIST, rel));
      const xcodeBuf = fs.readFileSync(path.join(resDir, rel));
      assert.equal(distBuf.equals(xcodeBuf), true, `Xcode resource out of sync with dist: ${rel}`);
    }
  }

  const xcproj = fs.readFileSync(path.join(ROOT, 'safari', 'SiteTint', 'SiteTint.xcodeproj', 'project.xcproj'), 'utf8');
  assert.ok(xcproj.includes('"PRODUCT_BUNDLE_IDENTIFIER": "app.sitetint.SiteTint"'), 'Parent bundle ID must be app.sitetint.SiteTint');
  assert.ok(xcproj.includes('"PRODUCT_BUNDLE_IDENTIFIER": "app.sitetint.SiteTint.Extension"'), 'Extension bundle ID must be prefixed by parent ID');
}

async function verifyLiveSitesE2e(browser) {
  const page = await browser.openPage();
  try {
    await page.setViewport(1366, 860, 1);
    await page.addInitScript(buildExtensionShim(null));

    // Live Hacker News
    await page.goto('https://news.ycombinator.com', 25000);
    await page.evaluate((code) => {
      window.browser.storage.local.set({
        safariBoostBookV2: {
          version: 2,
          global: { scopeKey: '*', enabled: true, polarity: 'dark', source: { kind: 'preset', presetId: 'midnight' }, tuning: { contrast: 1, brightness: 1, imageDim: 0.1, preserveWhiteProductCards: true }, customCss: '' },
          entries: {},
        },
      });
      eval(code);
    }, contentBundle);
    await new Promise((r) => setTimeout(r, 400));
    await page.screenshot(path.join(ARTIFACTS, 'live-hn-midnight.png'));
    const hnActive = await page.evaluate(() => document.documentElement.getAttribute('data-safari-boost'));
    assert.equal(hnActive, 'on');

    // Live Amazon Search (skip gracefully if bot-gated by CAPTCHA)
    await page.goto('https://www.amazon.com/s?k=mechanical+keyboard', 25000);
    const hasCaptcha = await page.evaluate(() =>
      Boolean(document.querySelector('form[action*=validateCaptcha], #captchacharacters'))
    );
    if (!hasCaptcha) {
      await page.evaluate((code) => eval(code), contentBundle);
      await new Promise((r) => setTimeout(r, 700));
      await page.screenshot(path.join(ARTIFACTS, 'live-amazon-gold.png'));
      const amzCheck = await page.evaluate(() => ({
        site: document.documentElement.getAttribute('data-safari-boost-site'),
        submitBg: getComputedStyle(document.getElementById('nav-search-submit-button')).backgroundColor,
      }));
      assert.equal(amzCheck.site, 'amazon');
      assert.equal(amzCheck.submitBg, 'rgba(0, 0, 0, 0)');
    } else {
      console.log('ℹ [E2E] Live Amazon served a CAPTCHA gate — skipped live Amazon assertion cleanly.');
    }
  } finally {
    await page.close();
  }
}

async function main() {
  await runSuite('macOS Safari Web Extension bundle & Xcode sync integrity', verifyMacOsBundleSyncE2e);

  const browser = await launchHeadlessBrowser();
  try {
    await runSuite('Popup UI real-browser layout, Tint Pad interaction & messaging', () => verifyPopupE2e(browser));
    await runSuite('Amazon Search & PDP real-browser CSS cascade, contrast & clean revert', () => verifyAmazonFixturesE2e(browser));
    await runSuite('Amazon Homepage (quad tiles, blend modes, deal badges, carousel arrows, subnav)', () => verifyAmazonHomepageE2e(browser));
    await runSuite('Auto prefers-color-scheme live emulation & zero-FOUC document_start paint', () => verifyAutoPolarityAndZeroFoucE2e(browser));
    await runSuite('Hover, class changes, pseudo-elements, SVG & page inline writes', () => verifyLiveSurfacesE2e(browser));
    await runSuite('Stylesheets that load, change or leave after the first paint', () => verifyLateStylesheetsE2e(browser));
    await runSuite('Focus, hover, checked and disabled controls, :has(), and copied elements', () => verifyRestingStatesE2e(browser));
    if (RUN_LIVE) {
      await runSuite('Live websites (Hacker News + Amazon) real-browser verification', () => verifyLiveSitesE2e(browser));
    }
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
