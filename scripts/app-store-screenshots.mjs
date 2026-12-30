#!/usr/bin/env node
/**
 * Renders the Mac App Store screenshots (2880×1800) from the real built extension:
 * content.js themes a neutral demo page, popup.html shows the matching state, and
 * both captures are placed on a captioned background.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { launchHeadlessBrowser } from '../tests/e2e/cdp-driver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist', 'extension');
const STORE = path.join(ROOT, 'docs', 'app-store');
const OUT = path.join(STORE, 'screenshots');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'sitetint-shots-'));

const HOST = 'fieldnotes.example';
const PAGE_URL = `https://${HOST}/`;
const POPUP_URL = 'https://popup.local/popup.html';
const HTML = 'text/html; charset=utf-8';

const preset = (presetId) => ({ kind: 'preset', presetId });
const boost = (source, polarity = 'dark') => ({
  scopeKey: HOST,
  enabled: true,
  polarity,
  source,
  tuning: { contrast: 1, brightness: 1, imageDim: 0, preserveWhiteProductCards: true },
  customCss: '',
});
const bookOf = (entry) => ({
  version: 2,
  global: { ...boost(preset('obsidian')), scopeKey: '*', enabled: false },
  entries: { [HOST]: entry },
});

const extensionShim = (book) => `
  window.browser = {
    storage: {
      local: { get: async (key) => ({ [key]: ${JSON.stringify(book)} }), set: async () => {} },
      onChanged: { addListener() {}, removeListener() {} },
    },
    runtime: { onMessage: { addListener() {} } },
    tabs: { query: async () => [{ id: 1, url: ${JSON.stringify(PAGE_URL)} }], sendMessage: async () => ({ ok: true }) },
  };
`;

const settle = () => new Promise((resolve) => setTimeout(resolve, 350));
const dataUri = (file) => `data:image/png;base64,${fs.readFileSync(file).toString('base64')}`;

async function withPage(browser, fn) {
  const page = await browser.openPage();
  try {
    const result = await fn(page);
    const errors = page.getErrors();
    if (errors.length) throw new Error(`Page errors: ${errors.join('; ')}`);
    return result;
  } finally {
    await page.close();
  }
}

/** Captures the demo page as SiteTint paints it for `entry`. */
const capturePage = (browser, name, entry, { width, height, scheme = 'dark' }) =>
  withPage(browser, async (page) => {
    await page.setViewport(width, height, 2);
    await page.setEmulatedMedia([{ name: 'prefers-color-scheme', value: scheme }]);
    await page.interceptUrls({ [PAGE_URL]: { body: fs.readFileSync(path.join(STORE, 'demo-page.html')), contentType: HTML } });
    await page.addInitScript(`${extensionShim(bookOf(entry))}\n${fs.readFileSync(path.join(DIST, 'content.js'), 'utf8')}`);
    await page.goto(PAGE_URL);
    await settle();
    const painted = (await page.evaluate(() => document.documentElement.getAttribute('data-safari-boost'))) === 'on';
    const expected = entry.polarity !== 'auto' || scheme === 'dark'; // Auto leaves the site's own light design alone
    if (painted !== expected) throw new Error(`${name}: expected painted=${expected}, got ${painted}`);
    return dataUri(await page.screenshot(path.join(TMP, `${name}.png`)));
  });

/** Captures the real popup at its natural height. */
const capturePopup = (browser, name, entry) =>
  withPage(browser, async (page) => {
    await page.setViewport(356, 640, 2);
    const asset = (file, contentType) => ({ body: fs.readFileSync(path.join(DIST, file)), contentType });
    await page.interceptUrls({
      [POPUP_URL]: asset('popup.html', HTML),
      'https://popup.local/popup.css': asset('popup.css', 'text/css'),
      'https://popup.local/popup.js': asset('popup.js', 'application/javascript'),
    });
    await page.addInitScript(extensionShim(bookOf(entry)));
    await page.goto(POPUP_URL);
    await settle();
    const height = await page.evaluate(() => Math.ceil(document.getElementById('app').getBoundingClientRect().height));
    await page.setViewport(356, height, 2);
    await settle();
    return dataUri(await page.screenshot(path.join(TMP, `${name}-popup.png`)));
  });

const compose = (browser, file, { title, caption, body }) =>
  withPage(browser, async (page) => {
    await page.setViewport(1440, 900, 2);
    const url = 'https://compose.local/';
    await page.interceptUrls({
      [url]: {
        contentType: HTML,
        body: `<!doctype html><meta charset="utf-8"><style>
          * { box-sizing: border-box; }
          body { display: flow-root; margin: 0; width: 1440px; height: 900px; overflow: hidden; position: relative; color: #f4f5fa; background: #171a2b; font-family: -apple-system, sans-serif; text-align: center; }
          h1 { margin: 46px 0 6px; font-size: 46px; letter-spacing: -.02em; }
          p { margin: 0; font-size: 21px; color: #b9bed3; }
          img { position: absolute; display: block; border-radius: 12px; box-shadow: 0 0 0 1px rgba(255,255,255,.14), 0 24px 60px rgba(0,0,0,.5); }
        </style><h1>${title}</h1><p>${caption}</p>${body}`,
      },
    });
    await page.goto(url);
    await settle();
    await page.screenshot(path.join(OUT, file));
    console.log(`✔ ${path.relative(ROOT, path.join(OUT, file))}`);
  });

const img = (src, left, top, width) => `<img src="${src}" style="left:${left}px;top:${top}px;width:${width}px">`;

async function pageWithPopup(browser, file, text, entry) {
  const page = await capturePage(browser, file, entry, { width: 1240, height: 740 });
  const popup = await capturePopup(browser, file, entry);
  await compose(browser, file, { ...text, body: img(page, 60, 172, 1160) + img(popup, 1050, 196, 330) });
}

async function palettes(browser) {
  const shots = [];
  for (const id of ['pine', 'plum', 'espresso', 'paper']) {
    shots.push(await capturePage(browser, `palette-${id}`, boost(preset(id), id === 'paper' ? 'light' : 'dark'), { width: 1240, height: 660 }));
  }
  const body = shots.map((src, i) => img(src, 86 + (i % 2) * 644, 172 + Math.floor(i / 2) * 354, 624)).join('');
  await compose(browser, '2-palettes.png', { title: 'A different look for every site', caption: 'Eight palettes, or choose your own colors', body });
}

async function autoMode(browser) {
  const entry = boost(preset('midnight'), 'auto');
  const size = { width: 800, height: 860 };
  const light = await capturePage(browser, 'auto-light', entry, { ...size, scheme: 'light' });
  const dark = await capturePage(browser, 'auto-dark', entry, { ...size, scheme: 'dark' });
  await compose(browser, '4-auto.png', {
    title: 'Dark only when your Mac is dark',
    caption: 'Auto applies your palette in dark mode and keeps the original in light mode',
    body: img(light, 80, 172, 630) + img(dark, 730, 172, 630),
  });
}

fs.mkdirSync(OUT, { recursive: true });
const browser = await launchHeadlessBrowser();
try {
  // One capture at a time: headless Chrome can return corrupted images for pages captured concurrently
  await pageWithPopup(browser, '1-dark-mode.png', { title: 'Dark mode that stays readable', caption: 'Turn it on for the sites you choose' }, boost(preset('midnight')));
  await palettes(browser);
  await pageWithPopup(browser, '3-tint-pad.png', { title: 'Drag to find your color', caption: 'The page changes while you edit' }, boost({ kind: 'tint', hue: 165, chroma: 0.55 }));
  await autoMode(browser);
} finally {
  await browser.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}
