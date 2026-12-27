import test from 'node:test';
import assert from 'node:assert/strict';

import { Err, isErr, isOk } from '../../src/foundation/result.js';
import { contrastRatio, compositeOver, parseCssColor } from '../../src/domain/color.js';
import {
  PaletteSource,
  Polarity,
  createBoost,
  createDefaultBoostBook,
  decodeBoostBook,
  encodeBoostBook,
  updateBoost,
  upsertBoost,
} from '../../src/domain/boost.js';
import { PRESET_LIST, getPreset, resolveTheme } from '../../src/domain/palette.js';
import { compileRenderPlan } from '../../src/domain/plan.js';
import { Scope } from '../../src/domain/scope.js';
import { genericProfile } from '../../src/domain/site-profile.js';
import { decideText } from '../../src/domain/surface.js';
import { createDomInterpreter } from '../../src/interpreters/dom-interpreter.js';
import { StorageError, createStorageInterpreter } from '../../src/interpreters/storage-interpreter.js';
import { PopupAction, createInitialPopupState, reducePopupState } from '../../src/apps/popup/state.js';
import { createFakeDomEnv } from '../helpers/fake-dom.js';

const HOST = Scope.ExactHost('example.com');
const themeFor = (presetId, polarity = Polarity.Dark()) =>
  resolveTheme(createBoost(HOST, { enabled: true, polarity, source: PaletteSource.Preset(presetId) }));
const planFor = (resolution) => compileRenderPlan(resolution, genericProfile, '', { hasBody: true });
const colorOf = (el, prop) => parseCssColor(el.style.getPropertyValue(prop)).value;

test('parseCssColor handles grad hues, `none` channels, and modern computed color spaces, and rejects malformed hex', () => {
  const grad = parseCssColor('hsl(100grad 50% 50%)');
  const deg = parseCssColor('hsl(90 50% 50%)');
  assert.deepEqual(grad.value, deg.value);

  for (const white of ['oklch(1 0 none)', 'color(srgb 1 1 1)', 'oklab(1 0 0)']) {
    const parsed = parseCssColor(white);
    assert.equal(isOk(parsed), true, white);
    assert.ok(parsed.value.r > 254 && parsed.value.g > 254 && parsed.value.b > 254, white);
  }
  assert.equal(parseCssColor('color(srgb 0 0 0 / 0.5)').value.a, 0.5);
  assert.equal(isErr(parseCssColor('#1g2g3g')), true);
});

test('text tokens keep WCAG AA on every surface that carries text, across presets and tuning extremes', () => {
  for (const preset of PRESET_LIST) {
    for (const polarity of [Polarity.Dark(), Polarity.Light()]) {
      for (const contrast of [0.7, 1, 1.4]) {
        for (const brightness of [0.7, 1, 1.3]) {
          const { colors } = resolveTheme(
            createBoost(HOST, {
              enabled: true,
              polarity,
              source: PaletteSource.Preset(preset.id),
              tuning: { contrast, brightness },
            })
          ).theme;
          for (const token of ['textPrimary', 'textSecondary', 'textMuted', 'link', 'linkHover', 'success', 'warning', 'danger', 'info']) {
            for (const surface of ['bg0', 'bg1', 'bg2']) {
              const ratio = contrastRatio(colors[token], colors[surface]);
              assert.ok(ratio >= 4.5, `${preset.id}/${polarity._tag} ${token} on ${surface}: ${ratio.toFixed(2)}`);
            }
          }
        }
      }
    }
  }
});

test('translucent source text still meets WCAG AA once composited', () => {
  const { theme } = themeFor('obsidian');
  for (const css of ['rgba(0, 0, 0, 0.45)', 'rgba(0, 0, 0, 0.1)', 'rgba(200, 0, 0, 0.3)']) {
    const { color } = decideText(css, theme.colors.bg0, theme);
    assert.ok(contrastRatio(compositeOver(color, theme.colors.bg0), theme.colors.bg0) >= 4.5, css);
  }
});

test('BoostBook decoding rejects unrelated JSON and prototype-named presets', () => {
  assert.equal(isErr(decodeBoostBook({ name: 'some-package' })), true);
  assert.equal(isErr(decodeBoostBook({})), true);
  assert.equal(getPreset('constructor').id, 'obsidian');

  const forged = encodeBoostBook(createDefaultBoostBook());
  forged.entries['example.com'] = { source: { _type: 'PaletteSource', _tag: 'Bogus' }, scope: { _type: 'Scope', _tag: 'Global' } };
  const { value: book } = decodeBoostBook(forged);
  assert.equal(book.entries['example.com'].source._tag, 'Preset');
  assert.equal(book.entries['example.com'].scope._tag, 'ExactHost');
});

test('a translucent dark overlay on a light theme does not flip its text to light ink', () => {
  const { doc, win } = createFakeDomEnv();
  const row = doc.createElement('div', { backgroundColor: 'rgba(0, 0, 0, 0.05)', color: '#111111' });
  doc.body.appendChild(row);
  const resolution = themeFor('paper', Polarity.Light());
  createDomInterpreter({ doc, win }).execute(planFor(resolution));

  const backdrop = compositeOver(parseCssColor('rgba(0, 0, 0, 0.05)').value, resolution.theme.colors.bg0);
  assert.ok(contrastRatio(colorOf(row, 'color'), backdrop) >= 4.5);
});

test('text over a preserved gradient is checked against the gradient, not the page canvas', () => {
  const { doc, win } = createFakeDomEnv();
  const hero = doc.createElement('div', {
    backgroundImage: 'linear-gradient(rgb(0, 40, 120), rgb(0, 60, 160))',
    color: '#ffffff',
  });
  doc.body.appendChild(hero);
  createDomInterpreter({ doc, win }).execute(planFor(themeFor('paper', Polarity.Light())));
  assert.ok(contrastRatio(colorOf(hero, 'color'), parseCssColor('rgb(0, 50, 140)').value) >= 4.5);
});

test('switching from a dark to a light theme leaves no dark-theme inline paint behind', () => {
  const { doc, win } = createFakeDomEnv();
  const dark = doc.createElement('div', { backgroundColor: '#222222', color: '#ffffff', boxShadow: 'rgb(255, 255, 255) 0px 0px 4px' });
  doc.body.appendChild(dark);
  const dom = createDomInterpreter({ doc, win });
  dom.execute(planFor(themeFor('obsidian')));
  assert.notEqual(dark.style.getPropertyValue('background-color'), '');
  assert.notEqual(dark.style.getPropertyValue('box-shadow'), '');

  dom.execute(planFor(themeFor('paper', Polarity.Light())));
  assert.equal(dark.style.getPropertyValue('background-color'), '');
  assert.equal(dark.style.getPropertyValue('box-shadow'), '');
});

test('repainting re-reads computed styles instead of reusing values from the previous theme', () => {
  const { doc, win } = createFakeDomEnv();
  const card = doc.createElement('div', { backgroundColor: '#ffffff' });
  doc.body.appendChild(card);
  const dom = createDomInterpreter({ doc, win });
  const { theme } = themeFor('obsidian');
  dom.execute(planFor(themeFor('obsidian')));
  assert.equal(card.style.getPropertyValue('background-color'), theme.hex.bg0);

  card._computedBase.backgroundColor = '#f5f5f5';
  dom.execute(planFor(themeFor('obsidian')));
  assert.equal(card.style.getPropertyValue('background-color'), theme.hex.bg1);
});

test('revert keeps inline styles the page wrote after painting, and detached nodes are released', () => {
  const { doc, win } = createFakeDomEnv();
  const label = doc.createElement('div', { color: '#111111' });
  const gone = doc.createElement('div', { backgroundColor: '#ffffff' });
  doc.body.appendChild(label);
  doc.body.appendChild(gone);
  const dom = createDomInterpreter({ doc, win });
  dom.execute(planFor(themeFor('obsidian')));
  const before = dom.mappedCount();

  doc.body.removeChild(gone);
  win.flushFrames();
  assert.equal(dom.mappedCount(), before - 1);
  assert.equal(gone.hasAttribute('style'), false);

  label.style.setProperty('color', 'rebeccapurple');
  dom.execute(planFor(resolveTheme(createBoost(HOST, { enabled: false }))));
  assert.equal(label.style.getPropertyValue('color'), 'rebeccapurple');
});

test('storage read failures surface as Err rather than defaults', async () => {
  const storage = createStorageInterpreter({ get: async () => Err(StorageError.ReadFailed('disk')) }, null);
  const res = await storage.loadBoostBook();
  assert.equal(isErr(res), true);
  assert.equal(res.error.code, 'STORAGE_READ_FAILED');
});

test('popup drives the tab with the Boost that actually wins for the host', () => {
  const exact = createBoost(Scope.ExactHost('amazon.com'), { enabled: true, source: PaletteSource.Preset('midnight') });
  const book = upsertBoost(createDefaultBoostBook(), exact);
  const initial = createInitialPopupState({ book, hostname: 'www.amazon.com' });
  assert.equal(initial.activeScope._tag, 'ExactHost');

  // Editing amazon.* while amazon.com overrides it must not repaint the tab with amazon.*
  const family = reducePopupState(initial, PopupAction.ToggleScopeMode()).state;
  const edited = reducePopupState(family, PopupAction.SelectPreset('pine'));
  for (const effect of edited.effects) assert.equal(effect.boost.source.presetId, 'midnight');
  assert.equal(edited.state.book.entries['amazon.*'].source.presetId, 'pine');

  // Resetting the override falls back to amazon.*, not to an unthemed page
  const reset = reducePopupState(initial, PopupAction.ResetActiveSite());
  assert.deepEqual(reset.effects.map((e) => e._tag), ['PersistNow', 'ApplyTab']);
  assert.equal(reset.effects[1].boost.scope._tag, 'DomainFamily');
});

test('popup shows the inherited global Boost for unsaved sites so it can be switched off per site', () => {
  const defaults = createDefaultBoostBook();
  const book = upsertBoost(defaults, updateBoost(defaults.global, { enabled: true }));
  const state = createInitialPopupState({ book, hostname: 'example.com' });
  assert.equal(state.activeBoost.enabled, true);
  assert.equal(state.activeBoost.scope._tag, 'ExactHost');

  const off = reducePopupState(state, PopupAction.SetEnabled(false));
  assert.equal(off.state.book.entries['example.com'].enabled, false);
  assert.equal(off.effects[0].boost.enabled, false);
});

test('clearing custom CSS does not enable a disabled Boost', () => {
  const state = createInitialPopupState({ book: createDefaultBoostBook(), hostname: 'example.com' });
  assert.equal(reducePopupState(state, PopupAction.SetCustomCss('')).state.activeBoost.enabled, false);
  assert.equal(reducePopupState(state, PopupAction.SetCustomCss('a{}')).state.activeBoost.enabled, true);
});
