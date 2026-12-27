#!/usr/bin/env node
/**
 * Automatic End-to-End Verification Layer for Safari Boost.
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

  const xcproj = fs.readFileSync(path.join(ROOT, 'safari', 'Safari Boost', 'Safari Boost.xcodeproj', 'project.xcproj'), 'utf8');
  assert.ok(xcproj.includes('"PRODUCT_BUNDLE_IDENTIFIER": "app.safariboost.SafariBoost"'), 'Parent bundle ID must be app.safariboost.SafariBoost');
  assert.ok(xcproj.includes('"PRODUCT_BUNDLE_IDENTIFIER": "app.safariboost.SafariBoost.Extension"'), 'Extension bundle ID must be prefixed by parent ID');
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
