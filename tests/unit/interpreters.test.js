import test from 'node:test';
import assert from 'node:assert/strict';

import { isErr, isOk } from '../../src/foundation/result.js';
import { classifyColor, contrastRatio, parseCssColor } from '../../src/domain/color.js';
import { PaletteSource, Polarity, createBoost, createDefaultBoostBook } from '../../src/domain/boost.js';
import { Scope } from '../../src/domain/scope.js';
import { resolveTheme } from '../../src/domain/palette.js';
import { amazonProfile, genericProfile } from '../../src/domain/site-profile.js';
import { compileRenderPlan } from '../../src/domain/plan.js';
import { RuntimeCommand, encodeRuntimeCommand } from '../../src/domain/protocol.js';
import { STYLE_IDS } from '../../src/interpreters/stylesheet.js';
import { createDomInterpreter } from '../../src/interpreters/dom-interpreter.js';
import { createStorageInterpreter } from '../../src/interpreters/storage-interpreter.js';
import { createRuntimeInterpreter } from '../../src/interpreters/runtime-interpreter.js';
import { createMemoryFastCachePort, createMemoryStoragePort } from '../../src/interpreters/ports.js';
import { createFakeDomEnv } from '../helpers/fake-dom.js';

test('DomInterpreter executes PaintEarly, PaintFull, MutationObserver updates, idempotent preset switches, and full Revert', () => {
  const { doc, win } = createFakeDomEnv({ includeBody: false });
  const dom = createDomInterpreter({ doc, win });

  const obsidianBoost = createBoost(Scope.ExactHost('example.com'), {
    enabled: true,
    polarity: Polarity.Dark(),
    source: PaletteSource.Preset('obsidian'),
    customCss: 'body { line-height: 1.6; }',
  });
  const obsidianRes = resolveTheme(obsidianBoost, { systemPrefersDark: true });

  // 1. PaintEarly before body exists (zero-FOUC)
  const earlyRes = dom.execute(compileRenderPlan(obsidianRes, genericProfile, obsidianBoost.customCss, { hasBody: false }));
  assert.equal(isOk(earlyRes), true);
  assert.equal(doc.documentElement.getAttribute('data-safari-boost'), 'on');
  assert.ok(doc.getElementById(STYLE_IDS.base));
  assert.equal(doc.getElementById(STYLE_IDS.custom).textContent, 'body { line-height: 1.6; }');

  // 2. Attach body with realistic DOM elements
  doc.body = doc.createElement('body', { backgroundColor: '#ffffff', color: '#0f1111' });
  doc.documentElement.appendChild(doc.body);

  const card = doc.createElement('div', {
    backgroundColor: '#f5f5f5',
    color: '#111111',
    borderTopColor: '#dddddd',
    borderTopWidth: '1px',
  });
  card.style.setProperty('padding', '16px');
  const title = doc.createElement('h1', { backgroundColor: 'rgba(0,0,0,0)', color: '#111111', fontSize: '24px' });
  const photo = doc.createElement('img', { backgroundColor: '#ffffff' });
  card.appendChild(title);
  card.appendChild(photo);
  doc.body.appendChild(card);

  // PaintFull
  const fullRes = dom.execute(compileRenderPlan(obsidianRes, genericProfile, obsidianBoost.customCss, { hasBody: true }));
  assert.equal(isOk(fullRes), true);
  const obsidianCardBg = card.style.getPropertyValue('background-color');
  const obsidianTitleColor = title.style.getPropertyValue('color');
  assert.equal(obsidianCardBg, obsidianRes.theme.hex.bg1);
  assert.ok(contrastRatio(parseCssColor(obsidianTitleColor).value, parseCssColor(obsidianCardBg).value) >= 4.5);
  assert.equal(photo.hasAttribute('data-sb-mapped'), false);

  // Dynamic node via MutationObserver
  const toast = doc.createElement('div', { backgroundColor: '#ffffff', color: '#222222' });
  doc.body.appendChild(toast);
  win.flushFrames();
  assert.equal(toast.style.getPropertyValue('background-color'), obsidianRes.theme.hex.bg0);

  // Live switch Obsidian -> Pine -> Obsidian is 100% idempotent (zero cumulative drift)
  const pineRes = resolveTheme(
    createBoost(Scope.ExactHost('example.com'), { enabled: true, source: PaletteSource.Preset('pine') }),
    { systemPrefersDark: true }
  );
  dom.execute(compileRenderPlan(pineRes, genericProfile, '', { hasBody: true }));
  assert.equal(card.style.getPropertyValue('background-color'), pineRes.theme.hex.bg1);

  dom.execute(compileRenderPlan(obsidianRes, genericProfile, '', { hasBody: true }));
  assert.equal(card.style.getPropertyValue('background-color'), obsidianCardBg);
  assert.equal(title.style.getPropertyValue('color'), obsidianTitleColor);

  // Revert restores original inline styles and disconnects MutationObserver
  dom.execute(compileRenderPlan(resolveTheme(createBoost(Scope.ExactHost('example.com'), { enabled: false })), genericProfile, '', { hasBody: true }));
  assert.equal(dom.isActive(), false);
  assert.equal(win.activeObserverCount(), 0);
  assert.equal(doc.getElementById(STYLE_IDS.base), null);
  assert.equal(card.style.getPropertyValue('padding'), '16px');
  assert.equal(card.style.getPropertyValue('background-color'), '');
  assert.equal(title.hasAttribute('style'), false);
  assert.equal(toast.hasAttribute('style'), false);
});

test('DomInterpreter with amazonProfile protects product frames, stars, search submit, and primary CTAs while guaranteeing AA semantic colors', () => {
  const { doc, win } = createFakeDomEnv({ includeBody: true });
  const frame = doc.createElement('div', { backgroundColor: '#ffffff' });
  frame.classList.add('s-product-image-container');
  const innerWrap = doc.createElement('div', { backgroundColor: '#f7f7f7' });
  const img = doc.createElement('img', { backgroundColor: '#ffffff' });
  img.classList.add('s-image');
  innerWrap.appendChild(img);
  frame.appendChild(innerWrap);

  const buyBox = doc.createElement('aside', { backgroundColor: '#ffffff', color: '#0f1111' });
  buyBox.id = 'desktop_buybox';
  const stock = doc.createElement('span', { backgroundColor: 'rgba(0,0,0,0)', color: '#007600' });
  const cta = doc.createElement('button', { backgroundColor: '#ffd814', color: '#0f1111' });
  cta.id = 'add-to-cart-button';
  buyBox.appendChild(stock);
  buyBox.appendChild(cta);

  doc.body.appendChild(frame);
  doc.body.appendChild(buyBox);

  const boost = createBoost(Scope.DomainFamily('amazon'), { enabled: true });
  const res = resolveTheme(boost, { systemPrefersDark: true });
  const dom = createDomInterpreter({ doc, win });
  dom.execute(compileRenderPlan(res, amazonProfile, '', { hasBody: true }));

  const siteCss = doc.getElementById(STYLE_IDS.site).textContent;
  assert.equal(/invert\s*\(/i.test(siteCss), false);
  assert.ok(siteCss.includes('mix-blend-mode: multiply'));
  assert.ok(siteCss.includes('.a-icon-checkbox'));
  assert.ok(siteCss.includes('#nav-search-submit-button'));

  assert.equal(frame.hasAttribute('data-sb-mapped'), false);
  assert.equal(innerWrap.hasAttribute('data-sb-mapped'), false);
  assert.equal(img.hasAttribute('data-sb-mapped'), false);
  assert.equal(cta.hasAttribute('data-sb-mapped'), false);

  const stockColor = parseCssColor(stock.style.getPropertyValue('color')).value;
  const buyBoxBg = parseCssColor(buyBox.style.getPropertyValue('background-color')).value;
  assert.equal(classifyColor(stockColor)._tag, 'Success');
  assert.ok(contrastRatio(stockColor, buyBoxBg) >= 4.5);
});

test('DomInterpreter generically neutralizes mix-blend-mode: multiply on media and metadata over darkened surfaces and restores it on Revert', () => {
  const { doc, win } = createFakeDomEnv({ includeBody: true });

  const tile = doc.createElement('div', { backgroundColor: '#f7f7f7', color: '#111111' });
  const photo = doc.createElement('img', { backgroundColor: 'rgba(0,0,0,0)', mixBlendMode: 'multiply' });
  const meta = doc.createElement('div', { backgroundColor: 'rgba(0,0,0,0)', color: '#ffffff', mixBlendMode: 'multiply' });
  meta.style.setProperty('mix-blend-mode', 'multiply');
  const badge = doc.createElement('span', { backgroundColor: '#cc0c39', color: '#ffffff' });
  meta.appendChild(badge);
  tile.appendChild(photo);
  tile.appendChild(meta);
  doc.body.appendChild(tile);

  const boost = createBoost(Scope.ExactHost('shop.example.com'), {
    enabled: true,
    polarity: Polarity.Dark(),
    source: PaletteSource.Preset('obsidian'),
  });
  const res = resolveTheme(boost, { systemPrefersDark: true });
  const dom = createDomInterpreter({ doc, win });
  dom.execute(compileRenderPlan(res, genericProfile, '', { hasBody: true }));

  assert.equal(photo.style.getPropertyValue('mix-blend-mode'), 'normal', 'IMG mix-blend-mode: multiply must neutralize over dark tile');
  assert.equal(meta.style.getPropertyValue('mix-blend-mode'), 'normal', 'Metadata wrapper mix-blend-mode: multiply must neutralize over dark tile');

  // Badge stays vivid red with >= 4.5:1 contrast against white text
  const mappedBadgeBg = parseCssColor(badge.style.getPropertyValue('background-color')).value;
  const mappedBadgeFg = parseCssColor(badge.style.getPropertyValue('color')).value;
  assert.ok(contrastRatio(mappedBadgeFg, mappedBadgeBg) >= 4.5);

  // Revert restores original inline mix-blend-mode cleanly
  dom.execute(compileRenderPlan(resolveTheme(createBoost(Scope.ExactHost('shop.example.com'), { enabled: false })), genericProfile, '', { hasBody: true }));
  assert.equal(photo.hasAttribute('style'), false);
  assert.equal(meta.style.getPropertyValue('mix-blend-mode'), 'multiply');
});

test('StorageInterpreter and RuntimeInterpreter return explicit Results without throwing', async () => {
  const storage = createStorageInterpreter(createMemoryStoragePort(), createMemoryFastCachePort());
  const loaded = await storage.loadBoostBook();
  assert.equal(isOk(loaded), true);
  assert.ok(loaded.value.entries['amazon.*']);

  const saved = await storage.saveBoostBook(createDefaultBoostBook());
  assert.equal(isOk(saved), true);

  // Fast cache round-trip
  const amzBoost = loaded.value.entries['amazon.*'];
  assert.equal(isOk(storage.writeFastCache('www.amazon.com', amzBoost)), true);
  const hit = storage.readFastCache('www.amazon.com');
  assert.equal(isOk(hit), true);
  assert.equal(hit.value.enabled, true);

  // RuntimeInterpreter dispatches commands via ADT match
  const seen = [];
  const runtime = createRuntimeInterpreter({
    onPreviewBoost: (b) => {
      seen.push(['preview', b.enabled]);
      return { ok: true, active: true };
    },
    onApplyBoost: (b) => {
      seen.push(['apply', b.enabled]);
      return { ok: true, active: true };
    },
    onResetBoost: () => {
      seen.push(['reset']);
      return { ok: true, active: false };
    },
    onQueryPageStatus: () => ({ ok: true, hostname: 'www.amazon.com' }),
  });

  const r1 = runtime.handleRawMessage(encodeRuntimeCommand(RuntimeCommand.PreviewBoost(amzBoost)));
  assert.equal(isOk(r1), true);
  assert.deepEqual(seen[0], ['preview', true]);

  const rBad = runtime.handleRawMessage({ type: 'INVALID_OP' });
  assert.equal(isErr(rBad), true);
  assert.equal(rBad.error._tag, 'UnknownCommand');
});
