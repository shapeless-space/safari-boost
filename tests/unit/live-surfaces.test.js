import test from 'node:test';
import assert from 'node:assert/strict';

import { contrastRatio, parseCssColor, toOklch } from '../../src/domain/color.js';
import { PaletteSource, Polarity, createBoost } from '../../src/domain/boost.js';
import { PRESET_LIST, resolveTheme } from '../../src/domain/palette.js';
import { compileRenderPlan } from '../../src/domain/plan.js';
import { Scope } from '../../src/domain/scope.js';
import { amazonProfile, genericProfile } from '../../src/domain/site-profile.js';
import { restingTargets } from '../../src/interpreters/page-styles.js';
import { compileStateRules, expandVars, selectorSpecificity, splitSelectorList, stateHead } from '../../src/domain/state-rules.js';
import { selectorReach } from '../../src/domain/selector-reach.js';
import { decideBackground, decideVectorPaint } from '../../src/domain/surface.js';
import { createDomInterpreter } from '../../src/interpreters/dom-interpreter.js';
import { createFakeDomEnv } from '../helpers/fake-dom.js';

const themeFor = (presetId, polarity) =>
  resolveTheme(createBoost(Scope.ExactHost('example.com'), { enabled: true, polarity, source: PaletteSource.Preset(presetId) }));
const gray = (v) => `rgb(${v}, ${v}, ${v})`;
const targetL = (v, theme) => {
  const decision = decideBackground(gray(v), theme);
  return toOklch(decision._tag === 'Preserve' ? parseCssColor(gray(v)).value : decision.color).L;
};
const obsidian = themeFor('obsidian', Polarity.Dark()).theme;

test('neutral backgrounds keep their order and stay distinct instead of collapsing into elevation buckets', () => {
  for (const preset of PRESET_LIST) {
    const dark = themeFor(preset.id, Polarity.Dark()).theme;
    // Light source surfaces invert: the darker the source, the more raised the result
    for (let v = 255; v - 17 >= 102; v -= 17) {
      assert.ok(targetL(v - 17, dark) > targetL(v, dark) + 0.002, `${preset.id} dark: ${v} -> ${v - 17}`);
    }
    // Already-dark source surfaces stay dark and keep their own order
    for (let v = 85; v >= 17; v -= 17) {
      assert.ok(targetL(v - 17, dark) < targetL(v, dark), `${preset.id} dark: ${v} -> ${v - 17}`);
    }
    const light = themeFor(preset.id, Polarity.Light()).theme;
    for (let v = 255; v >= 17; v -= 17) {
      assert.ok(targetL(v - 17, light) < targetL(v, light), `${preset.id} light: ${v} -> ${v - 17}`);
    }
  }
});

test('neutral background mapping has no visible jumps', () => {
  for (const polarity of [Polarity.Dark(), Polarity.Light()]) {
    const { theme } = themeFor('obsidian', polarity);
    // OKLCH lightness itself is steep in the last few near-black steps
    for (let v = 255; v > 8; v--) {
      assert.ok(Math.abs(targetL(v, theme) - targetL(v - 1, theme)) < 0.03, `${polarity._tag} ${v}`);
    }
  }
});

test('vector paint: dark icons become visible, legible paint is kept, two-tone art never merges', () => {
  const bg = obsidian.colors.bg0;
  const icon = decideVectorPaint('rgb(17, 17, 17)', bg, obsidian, ['rgb(17, 17, 17)']);
  assert.equal(icon._tag, 'RemapSolid');
  assert.ok(contrastRatio(icon.color, bg) >= 3);
  assert.equal(decideVectorPaint('rgb(255, 153, 0)', bg, obsidian, [])._tag, 'Preserve');
  assert.equal(decideVectorPaint('none', bg, obsidian, [])._tag, 'Preserve');
  assert.equal(decideVectorPaint('url("#gradient")', bg, obsidian, [])._tag, 'Preserve');
  // Black disc behind a white check mark: lightening the disc would hide the check
  assert.equal(decideVectorPaint('rgb(0, 0, 0)', bg, obsidian, ['rgb(0, 0, 0)', 'rgb(255, 255, 255)'])._tag, 'Preserve');
});

test('vector paint: several dark shades of one drawing stay apart and keep their order', () => {
  const midnight = themeFor('midnight', Polarity.Dark()).theme;
  for (const [theme, shades] of [[midnight, ['#3a3560', '#1f1d3a']], [obsidian, ['#444444', '#222222', '#000000']]]) {
    const colors = shades.map((shade) => decideVectorPaint(shade, theme.colors.bg0, theme, shades).color);
    for (const color of colors) assert.ok(contrastRatio(color, theme.colors.bg0) >= 3);
    for (let i = 1; i < colors.length; i++) {
      assert.ok(toOklch(colors[i - 1]).L - toOklch(colors[i]).L > 0.06, `${shades[i - 1]} and ${shades[i]} must differ`);
    }
  }
});

test('vector paint: shades stay apart from a paint that follows the text color', () => {
  const shades = ['rgb(34, 34, 34)', 'rgb(68, 68, 68)', 'rgb(0, 0, 0)'];
  const inks = shades.map((shade) => toOklch(decideVectorPaint(shade, obsidian.colors.bg0, obsidian, shades, shades[0]).color).L);
  const text = toOklch(decideVectorPaint(shades[0], obsidian.colors.bg0, obsidian, [shades[0]]).color).L;
  assert.equal(inks[0], text, 'the text color itself is not shifted');
  assert.ok(inks[0] - inks[1] > 0.06 && inks[1] - inks[2] > 0.06, inks.join());
});

test('state rules report which rules they could copy completely', () => {
  const rules = [
    rule('.a:checked', { 'background-color': decl('#2196f3') }),
    rule('.b:checked', { 'background-color': decl('var(--on)'), color: decl('#ffffff') }),
    rule('.c:checked', { 'background-color': decl('color-mix(in srgb, red, blue)') }),
  ];
  assert.deepEqual([...compileStateRules(rules, obsidian, () => '').copied], [rules[0]]);
  const many = Array.from({ length: 4001 }, () => rules[0]);
  assert.equal(compileStateRules(many, obsidian, () => '').copied.size, 0, 'nothing is copied when the sheet is dropped');
});

test('state heads end at the element that must be in the state', () => {
  assert.equal(stateHead('.a .row:hover > .cell'), '.a .row:hover');
  assert.equal(stateHead('input.x:checked:not(.y) + b'), 'input.x:checked:not(.y)');
  assert.equal(stateHead('.f:has(:checked) b'), null);
  // One of the alternatives has to match, so its own head is needed somewhere on the page
  assert.equal(stateHead('.t:is(:where(.group):hover *)'), ':is(:where(.group):hover)');
  assert.equal(stateHead(':is(.a:focus b, .c:hover) i'), ':is(.a:focus, .c:hover)');
  assert.equal(stateHead('.t:is(.on, :hover)'), null);
  assert.equal(stateHead('.t:not(:checked)'), null);
  assert.equal(stateHead('.hover\\:x b'), null);
});

test('selector helpers split lists and compute CSS specificity', () => {
  assert.deepEqual(splitSelectorList('a:is(.x, .y):hover, [title="a,b"] b'), ['a:is(.x, .y):hover', '[title="a,b"] b']);
  const [low, mid, high] = ['a:hover', '.nav .btn', '#main a'].map(selectorSpecificity);
  assert.ok(low < mid && mid < high);
  assert.equal(selectorSpecificity(':where(#a .b)'), 0);
  assert.equal(selectorSpecificity('a:not(.b)::before'), selectorSpecificity('.b a i'));
  assert.equal(selectorSpecificity('.hover\\:x:hover'), selectorSpecificity('.a.b'));
});

test('expandVars resolves nested variables and fallbacks, and reports unresolved ones', () => {
  const vars = { '--a': 'var(--b)', '--b': '#fff', '--loop': 'var(--loop)' };
  const lookup = (name) => vars[name] || '';
  assert.equal(expandVars('var(--a)', lookup), '#fff');
  assert.equal(expandVars('rgb(1 2 3 / var(--none, 1))', lookup), 'rgb(1 2 3 / 1)');
  assert.equal(expandVars('var(--none, var(--b))', lookup), '#fff');
  assert.equal(expandVars('var(--none)', lookup), null);
  assert.equal(expandVars('var(--loop)', lookup), null);
});

const rule = (selector, declarations, conditions = []) => ({ selector, declarations, conditions, localVars: {} });
const decl = (value, important = false) => ({ value, important });

test('state rules are remapped, and stronger resting rules keep winning over weaker hover rules', () => {
  const { css, props } = compileStateRules(
    [
      rule('.btn, .btn:hover', { 'background-color': decl('#eeeeee') }, ['@media (min-width: 1px)']),
      rule('a:hover', { color: decl('#cc0000') }),
      rule('.nav .btn', { color: decl('#ffffff') }),
      rule('p', { color: decl('#222222') }),
    ],
    obsidian,
    () => ''
  );
  assert.deepEqual([...props].sort(), ['background-color', 'color']);
  assert.match(css, /@media \(min-width: 1px\) \{ \.btn:hover:where\([^{]+\) \{ --sb-s-background-color: #/);
  assert.match(css, /a:hover:where\([^{]+\) \{ --sb-s-color: #/);
  assert.match(css, /\.nav \.btn \{ --sb-s-color: initial/);
  assert.equal(/(^|\n)p \{/.test(css), false, 'weaker resting rules cannot win, so they are not copied');
  assert.equal(css.includes('#eeeeee'), false);

  assert.equal(compileStateRules([rule('.a', { color: decl('#fff') })], obsidian, () => '').css, '');
  assert.equal(compileStateRules([rule('.a:hover', { color: decl('var(--missing)') })], obsidian, () => '').css, '');
});

test('state rules use the resting element for context', () => {
  const orange = parseCssColor('#ff9900').value;
  const ink = parseCssColor('#101216').value;
  const seen = [];
  const sample = (selector) => {
    seen.push(selector);
    return { isInteractive: true, backdrop: orange, color: 'rgb(17, 17, 17)', ink };
  };
  // Color only: checked against the element's own background, not the page's
  const colorOnly = compileStateRules([rule('.x:hover', { color: decl('#000000') })], obsidian, () => '', sample).css;
  const painted = parseCssColor(/--sb-s-color: ([^;]+);/.exec(colorOnly)[1]).value;
  assert.ok(contrastRatio(painted, orange) >= 4.5);
  // Background only: the resting ink is replaced once it would be unreadable
  const bgOnly = compileStateRules([rule('.x:focus-visible', { 'background-color': decl('#ffffff') })], obsidian, () => '', sample).css;
  assert.match(bgOnly, /--sb-s-color: #/);
  assert.deepEqual(seen, ['.x', '.x']);
  assert.equal(compileStateRules([rule('.a\\:hover', { color: decl('#fff') })], obsidian, () => '').css, '', 'an escaped colon is part of a class name');
});

test('state colors switch off while a subtree is read, without breaking pseudo-elements or specificity', () => {
  const { css } = compileStateRules([rule('.a:hover > .b\\:c::before', { color: decl('#cc0000') })], obsidian, () => '');
  assert.match(css, /^\.a:hover > \.b\\:c:where\(:not\(\[data-sb-reading\], \[data-sb-reading\] \*\)\)::before \{/);
});

function paintedEnv(build, pageStyles = {}) {
  const env = createFakeDomEnv();
  Object.assign(env.doc, pageStyles);
  const el = build(env.doc);
  env.doc.body.appendChild(el);
  const dom = createDomInterpreter(env);
  const plan = compileRenderPlan(themeFor('obsidian', Polarity.Dark()), genericProfile, '', { hasBody: true });
  assert.equal(dom.execute(plan)._tag, 'Ok');
  const revert = () =>
    dom.execute(compileRenderPlan(resolveTheme(createBoost(Scope.ExactHost('a.com'), { enabled: false })), genericProfile, '', { hasBody: true }));
  return { ...env, el, dom, revert };
}

const styleSheet = (selectorText, declarations) => ({
  ownerNode: null,
  cssRules: [
    {
      selectorText,
      style: {
        length: Object.keys(declarations).length,
        ...Object.keys(declarations),
        getPropertyValue: (p) => declarations[p] || '',
        getPropertyPriority: () => '',
      },
    },
  ],
});

test('a class change that affects color repaints the element from its new page style', () => {
  const { doc, win, el } = paintedEnv(
    (d) => d.createElement('div', { backgroundColor: '#ffffff', color: '#222222' }),
    { styleSheets: [styleSheet('.on', { 'background-color': '#f5f5f5' })] }
  );
  const change = (name) => {
    const oldValue = el.getAttribute('class');
    el.classList.add(name);
    doc._notify([{ type: 'attributes', attributeName: 'class', target: el, oldValue }]);
    win.flushFrames();
  };
  el._computedBase.backgroundColor = '#f5f5f5';
  change('unrelated');
  assert.equal(el.style.getPropertyValue('background-color'), obsidian.hex.bg0, 'classes without color rules are ignored');
  change('on');
  assert.equal(el.style.getPropertyValue('background-color'), obsidian.hex.bg1);
});

test('an inline color written by the page is themed, and revert gives the page value back', () => {
  const { doc, win, el, revert } = paintedEnv((d) => d.createElement('div', { backgroundColor: '#ffffff', color: '#222222' }));
  el.style.setProperty('background-color', '#f5f5f5');
  doc._notify([{ type: 'attributes', attributeName: 'style', target: el, oldValue: '' }]);
  win.flushFrames();
  assert.equal(el.style.getPropertyValue('background-color'), obsidian.hex.bg1);
  revert();
  assert.equal(el.style.getPropertyValue('background-color'), '#f5f5f5');
});

test('pseudo-elements, outlines and svg shapes are painted and fully reverted', () => {
  const { el, revert } = paintedEnv((d) => {
    const box = d.createElement('div', { outlineColor: 'rgb(17, 17, 17)', outlineStyle: 'solid', outlineWidth: '2px' });
    box._pseudo = { '::before': { content: '"new"', backgroundColor: '#ffffff', color: '#222222', backgroundImage: 'none' } };
    const path = d.createElement('path', { color: 'rgb(0, 0, 0)', fill: 'rgb(17, 17, 17)', stroke: 'none' });
    box.appendChild(path);
    return box;
  }, { styleSheets: [{ ownerNode: null, cssRules: null }] });
  const path = el.children[0];
  assert.deepEqual(el.getAttribute('data-sb-before').split(' ').sort(), ['background-color', 'color']);
  assert.equal(el.style.getPropertyValue('--sb-before-background-color'), obsidian.hex.bg0);
  assert.ok(contrastRatio(parseCssColor(el.style.getPropertyValue('--sb-before-color')).value, obsidian.colors.bg0) >= 4.5);
  assert.notEqual(el.style.getPropertyValue('outline-color'), '');
  assert.ok(contrastRatio(parseCssColor(path.style.getPropertyValue('fill')).value, obsidian.colors.bg0) >= 3);
  assert.equal(path.style.getPropertyValue('stroke'), '');
  revert();
  assert.equal(el.hasAttribute('data-sb-before'), false);
  assert.equal(el.hasAttribute('style'), false);
  assert.equal(path.hasAttribute('style'), false);
});

test('selector reach: a class or attribute only affects the elements its selector can lead to', () => {
  const reach = (selector) => selectorReach(selector).map(({ token, self, within, beside }) => [token, self, within, beside]);
  assert.deepEqual(reach('.a.b:hover'), [['.a', true, null, null], ['.b', true, null, null]]);
  assert.deepEqual(reach('.on .card > a::before'), [['.on', false, '.card > a', null], ['.card', false, 'a', null]]);
  assert.deepEqual(reach('.on > ::before'), [['.on', false, '*', null]]);
  assert.deepEqual(reach('.tab ~ .panel b'), [['.tab', false, null, '.panel b'], ['.panel', false, 'b', null]]);
  assert.deepEqual(reach('[aria-busy="a > .b"] p')[0], ['[aria-busy', false, 'p', null]);
  // Nested rules and utility classes name the ancestor inside parentheses
  assert.deepEqual(reach(':is(.dark) .x')[0], ['.dark', false, '.x', null]);
  assert.deepEqual(reach('.dark\\:bg:is(.dark *)'), [['.dark:bg', true, null, null], ['.dark', true, '.dark\\:bg', null]]);
  assert.deepEqual(reach('.x:not(.off)')[1], ['.off', true, null, null]);
  // Pseudo-classes that follow an attribute, and matches that sit above the changed element
  // What holds while nobody interacts must not leave an empty, invalid `:not()` behind
  assert.deepEqual(reach('.on > a:not(:hover)'), [['.on', false, 'a', null]]);
  assert.deepEqual(reach('button:disabled'), [['[disabled', true, null, null]]);
  assert.deepEqual(reach('input:not(:read-only)'), [['[readonly', true, null, null]]);
  assert.deepEqual(selectorReach('.f:has(.on) b'), [
    { token: '.f', self: false, within: 'b', beside: null },
    { token: '.on', self: false, within: null, beside: null, above: { holder: '.f', sibling: null, within: 'b', beside: null } },
  ]);
  const above = (selector) => selectorReach(selector).filter((entry) => entry.above).map(({ token, above }) => [token, ...Object.values(above)]);
  assert.deepEqual(above('.f:not(:has(.on))'), [['.on', '.f', null, null, null]]);
  assert.deepEqual(above('.f:not(.x:has(.on))'), [['.on', '.f', null, null, null]]);
  assert.deepEqual(above('.f:is(.a, :has(.on))'), [['.on', '.f:is(.a, *)', null, null, null]]);
  assert.deepEqual(above(':is(:is(.f:has(.on)) .g) .h'), [['.on', ':is(.f)', null, ':is(:is(.f) .g) .h', null]]);
  assert.deepEqual(above('.f:has(~ .on)'), [['.on', '.f', '~', null, null]]);
  assert.deepEqual(above(':is(.f):has(.on, + .b)'), [['.on', ':is(.f)', null, null, null], ['.b', ':is(.f)', '+', null, null]]);
  assert.deepEqual(above('.f:has(.on) + .g'), [['.on', '.f', null, null, '.g']]);
  assert.deepEqual(reach('.f:not(:has(.on))').filter(([token, self]) => token === '.on' && self), []);
});

/** Counts which elements have their computed style read while `work` runs. */
function readsDuring(env, work) {
  const original = env.win.getComputedStyle;
  const reads = [];
  env.win.getComputedStyle = (el, pseudo) => (reads.push(el), original(el, pseudo));
  work();
  env.win.getComputedStyle = original;
  return reads;
}

function toggleClass({ doc, win }, el, name) {
  const oldValue = el.getAttribute('class');
  el.classList.add(name);
  doc._notify([{ type: 'attributes', attributeName: 'class', target: el, oldValue }]);
  win.flushFrames();
}

const listOf = (size) => (d) => {
  const box = d.createElement('div');
  for (let i = 0; i < size; i++) box.appendChild(d.createElement('p'));
  return box;
};

test('a class on body that only colors body does not re-read the page', () => {
  const env = paintedEnv(listOf(20), { styleSheets: [styleSheet('.on', { 'background-color': '#ffe08a' })] });
  assert.deepEqual(readsDuring(env, () => toggleClass(env, env.doc.body, 'on')), []);
});

test('a class on body that sets color variables re-reads the page, but a size variable does not', () => {
  const env = paintedEnv(listOf(20), { styleSheets: [styleSheet('.night', { '--bg': '#000' }), styleSheet('.scrolled', { '--header': '48px' })] });
  assert.deepEqual(readsDuring(env, () => toggleClass(env, env.doc.body, 'scrolled')), []);
  assert.ok(readsDuring(env, () => toggleClass(env, env.doc.body, 'night')).includes(env.el.children[19]));
});

test('with unreadable styles, an unknown class re-reads small parts of the page but never a large one', () => {
  const opaque = { styleSheets: [{ ownerNode: null, cssRules: null }] };
  const small = paintedEnv(listOf(5), opaque);
  assert.ok(readsDuring(small, () => toggleClass(small, small.el, 'any')).includes(small.el));
  const large = paintedEnv(listOf(400), opaque);
  assert.deepEqual(readsDuring(large, () => toggleClass(large, large.el, 'any')), []);
});

test('a repaint reads only the style properties an element can use', () => {
  const env = createFakeDomEnv();
  const el = env.doc.createElement('div', { backgroundColor: '#ffffff', color: '#222222' });
  env.doc.body.appendChild(el);
  const read = new Set();
  const original = env.win.getComputedStyle;
  env.win.getComputedStyle = (node, pseudo) =>
    node === el ? new Proxy(original(node, pseudo), { get: (o, k) => (read.add(k), o[k]) }) : original(node, pseudo);
  const plan = compileRenderPlan(themeFor('obsidian', Polarity.Dark()), genericProfile, '', { hasBody: true });
  assert.equal(createDomInterpreter(env).execute(plan)._tag, 'Ok');
  for (const unused of ['fill', 'stroke', 'outlineColor', 'textDecorationColor', 'borderTopColor']) assert.equal(read.has(unused), false, unused);
});

test('Amazon single-color sprite icons are redrawn by the site stylesheet and left alone by the painter', () => {
  const { doc } = createFakeDomEnv({ includeBody: true });
  const icon = (...names) => {
    const el = doc.createElement('i');
    el.classList.add('a-icon', ...names);
    return el;
  };
  const css = amazonProfile.buildCss();
  const names = [
    ...['small', 'base'].flatMap((size) => ['add', 'remove', 'trash'].flatMap((glyph) => [`${size}-${glyph}`, `${size}-${glyph}-disabled`])),
    ...['close', 'dropdown', 'popover', 'chevron-down', 'chevron-up', 'next', 'previous', 'search', 'calendar', 'heart-off', 'heart-on'],
  ];
  for (const name of names) {
    assert.equal(amazonProfile.shouldPreserve(icon(`a-icon-${name}`)), true, name);
    assert.match(css, new RegExp(`\\.a-icon-${name}(?![\\w-])`), `${name} must be drawn`);
  }
  assert.equal(amazonProfile.shouldPreserve(icon('a-icon-addon')), false);
  assert.equal(amazonProfile.shouldPreserve(icon('a-icon-heart-off', 'a-icon-inverse')), false);
});

test('Amazon dark gray stars are filled to the rating in their class, and orange stars keep their sprite', () => {
  const css = amazonProfile.buildCss();
  const fillOf = (name) => {
    const rule = css.split('}').find((block) => new RegExp(`\\.${name}(?![\\w-])`).test(block) && block.includes('linear-gradient'));
    return rule && /(\d+)%/.exec(rule)[1];
  };
  assert.equal(fillOf('a-star-brand-4-5'), '90');
  assert.equal(fillOf('a-star-brand-small-4'), '80');
  assert.equal(fillOf('a-star-brand-mini-0'), '0');
  assert.equal(fillOf('a-star-brand-medium-5'), '100');
  assert.equal(fillOf('a-star-4-5'), undefined);
});

test('Amazon rating and progress bars keep the site stylesheet color', () => {
  const { doc } = createFakeDomEnv({ includeBody: true });
  const bar = doc.createElement('div');
  bar.classList.add('a-meter-bar');
  assert.equal(amazonProfile.shouldPreserve(bar), true);
});

/** Adds `el` as a page stylesheet that has finished loading with these sheets in effect. */
function loadSheet(env, styleSheets, el = env.doc.createElement('link')) {
  env.doc.styleSheets = styleSheets;
  if (!el.parentElement) env.doc.head.appendChild(el);
  env.win.emit('load', el);
  env.win.flushFrames();
  return el;
}

test('a stylesheet that loads after painting re-reads only the elements its color rules match', () => {
  const env = paintedEnv(listOf(20));
  const card = env.el.children[3];
  card.classList.add('card');
  const link = env.doc.createElement('link');
  env.doc.head.appendChild(link);
  env.win.flushFrames();
  assert.equal(card.style.getPropertyValue('background-color'), '');
  card._computedBase.backgroundColor = '#f5f5f5';
  const sheet = styleSheet('.card', { 'background-color': '#f5f5f5' });
  assert.deepEqual([...new Set(readsDuring(env, () => loadSheet(env, [sheet], link)))].filter((el) => env.el.children.includes(el)), [card]);
  assert.equal(card.style.getPropertyValue('background-color'), obsidian.hex.bg1);
  // The same rules again, and rules that only size things or style a hover, change nothing at rest
  const sized = styleSheet('.card', { width: '10px' });
  const hover = styleSheet('.card:hover', { 'background-color': '#ffe08a' });
  assert.equal(readsDuring(env, () => loadSheet(env, [sheet, sized, hover])).includes(card), false);
  card._computedBase.backgroundColor = 'rgba(0, 0, 0, 0)';
  loadSheet(env, []);
  assert.equal(card.style.getPropertyValue('background-color'), '', 'leaving rules are undone');
});

test('the first late hover rule makes paint react, but never over a color the page has just written', () => {
  const env = paintedEnv((d) => {
    const list = d.createElement('div');
    for (let i = 0; i < 3; i++) list.appendChild(d.createElement('p', { backgroundColor: '#eeeeee' }));
    return list;
  });
  const [kept, written, cleared] = env.el.children;
  const paint = kept.style.getPropertyValue('background-color');
  assert.notEqual(paint, '');
  const write = (el, change) => {
    const oldValue = el.getAttribute('style');
    change();
    env.doc._notify([{ type: 'attributes', attributeName: 'style', target: el, oldValue }]);
  };
  write(written, () => { written.style.setProperty('background-color', '#198754'); });
  write(cleared, () => { cleared.style.removeProperty('background-color'); });
  loadSheet(env, [styleSheet('.x:hover', { 'background-color': '#ffe08a' })]);
  assert.equal(kept.style.getPropertyValue('background-color'), `var(--sb-s-background-color, ${paint})`);
  // Losing and regaining the rule must not wrap the paint again
  loadSheet(env, []);
  loadSheet(env, [styleSheet('.x:hover', { 'background-color': '#ffe08a' })]);
  assert.equal(kept.style.getPropertyValue('background-color').split('var(').length, 2);
  env.revert();
  assert.equal(written.style.getPropertyValue('background-color'), '#198754');
  assert.equal(cleared.getAttribute('style'), null);
});

test('a late sheet that scripts may not read, or that recolors the root, re-reads the page', () => {
  for (const sheet of [{ ownerNode: null, href: 'https://cdn.net/a.css', cssRules: null }, styleSheet('html', { '--bg': '#000' }), styleSheet('body', { color: '#222' })]) {
    const env = paintedEnv(listOf(20));
    assert.ok(readsDuring(env, () => loadSheet(env, [sheet])).includes(env.el.children[19]));
  }
  const env = paintedEnv(listOf(20));
  assert.equal(readsDuring(env, () => loadSheet(env, [styleSheet('body', { 'background-color': '#fff' })])).includes(env.el.children[19]), false);
});

test('images loading and reverted pages never trigger a style re-read', () => {
  const env = paintedEnv(listOf(5));
  env.doc.styleSheets = [styleSheet('p', { color: '#222' })];
  assert.deepEqual(readsDuring(env, () => { env.win.emit('load', env.doc.createElement('img')); env.win.flushFrames(); }), []);
  env.revert();
  assert.deepEqual(readsDuring(env, () => { env.win.emit('load', env.doc.createElement('link')); env.win.flushFrames(); }), []);
});

test('a rule applies at rest when its state is negated, and not when it needs the state', () => {
  assert.deepEqual(restingTargets('.a:not(:hover), .b:hover, .c:not(.x):not(:focus, .y) b, .d > ::before'), ['.a', '.c:not(.x) b', '.d >*']);
  // `:placeholder-shown` is not the `::placeholder` element; cutting there leaves an open bracket
  assert.deepEqual(restingTargets('.a:not(:placeholder-shown) ~ b, .c::placeholder'), ['.a:not(:placeholder-shown) ~ b', '.c']);
});

test('a page that keeps removing our stylesheet is not fought forever, and revert stops all listening', () => {
  const env = paintedEnv(listOf(2));
  const own = () => env.doc.head.children.find((node) => node.getAttribute('data-safari-boost-style') === '1');
  let repairs = 0;
  for (; repairs < 50 && own(); repairs++) {
    env.doc.head.removeChild(own());
    env.win.flushFrames();
  }
  assert.ok(repairs > 1 && repairs < 20, `gave up after ${repairs}`);
  env.revert();
  assert.equal(env.win.listenerCount(), 0);
});

test('a media condition that switches re-reads the elements of its rules', () => {
  const narrow = { ...styleSheet('.card', { 'background-color': '#f5f5f5' }), media: { mediaText: '(max-width: 700px)' } };
  const env = paintedEnv(listOf(4), { styleSheets: [narrow] });
  const card = env.el.children[1];
  card.classList.add('card');
  card._computedBase.backgroundColor = '#f5f5f5';
  env.win.emit('(max-width: 700px)');
  env.win.flushFrames();
  assert.equal(card.style.getPropertyValue('background-color'), obsidian.hex.bg1);
});

test('a batch of class changes looks for new rules once, and the next batch looks again', () => {
  let looks = 0;
  const sheet = styleSheet('.on', { 'background-color': '#f5f5f5' });
  const rules = [...sheet.cssRules];
  const env = paintedEnv(listOf(30), { styleSheets: [{ ...sheet, get cssRules() { looks++; return rules; } }] });
  const batch = (name) =>
    env.doc._notify(
      env.el.children.map((target) => {
        const oldValue = target.getAttribute('class');
        target.classList.add(name);
        return { type: 'attributes', attributeName: 'class', target, oldValue };
      })
    );
  env.win.flushFrames();
  looks = 0;
  batch('unknown');
  assert.equal(looks, 1);
  // A rule that script inserted is only noticed by looking again
  rules.push(...styleSheet('.late', { 'background-color': '#eeeeee' }).cssRules);
  assert.ok(readsDuring(env, () => { batch('late'); env.win.flushFrames(); }).includes(env.el.children[29]));
});
