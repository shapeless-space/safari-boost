import test from 'node:test';
import assert from 'node:assert/strict';

import {
  classifySemanticColor,
  contrastRatio,
  ensureContrast,
  oklchToRgb,
  parseColor,
  relativeLuminance,
  rgbToHex,
  rgbToOklch,
} from '../src/core/color.js';

test('parseColor handles hex, rgb/rgba, CSS4 slash syntax, hsl, oklch, named colors, and invalid strings', () => {
  assert.deepEqual(parseColor('#fff'), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseColor('#0000'), { r: 0, g: 0, b: 0, a: 0 });
  assert.deepEqual(parseColor('#131921'), { r: 19, g: 25, b: 33, a: 1 });
  assert.deepEqual(parseColor('rgb(17, 18, 22)'), { r: 17, g: 18, b: 22, a: 1 });
  assert.deepEqual(parseColor('rgba(255, 153, 0, 0.5)'), { r: 255, g: 153, b: 0, a: 0.5 });
  assert.deepEqual(parseColor('rgb(255 255 255 / 50%)'), { r: 255, g: 255, b: 255, a: 0.5 });

  const hslRed = parseColor('hsl(0, 100%, 50%)');
  assert.equal(Math.round(hslRed.r), 255);
  assert.equal(Math.round(hslRed.g), 0);
  assert.equal(Math.round(hslRed.b), 0);

  const oklchParsed = parseColor('oklch(0.7 0.14 240)');
  assert.ok(oklchParsed && oklchParsed.b > oklchParsed.r);

  assert.deepEqual(parseColor('transparent'), { r: 0, g: 0, b: 0, a: 0 });
  assert.deepEqual(parseColor('white'), { r: 255, g: 255, b: 255, a: 1 });
  assert.equal(parseColor('inherit'), null);
  assert.equal(parseColor('var(--foo)'), null);
  assert.equal(parseColor('not-a-color'), null);
});

test('sRGB <-> OKLCH round-trip preserves colors accurately within 1 channel unit', () => {
  const samples = [
    '#000000',
    '#ffffff',
    '#111216',
    '#f5a623',
    '#007185',
    '#cc0c39',
    '#007600',
    '#7c8cff',
    '#88c0d0',
    '#f5efe2',
  ];

  for (const hex of samples) {
    const orig = parseColor(hex);
    const lch = rgbToOklch(orig);
    const back = oklchToRgb(lch);
    assert.ok(Math.abs(orig.r - back.r) <= 1.2, `Red mismatch for ${hex}: ${orig.r} vs ${back.r}`);
    assert.ok(Math.abs(orig.g - back.g) <= 1.2, `Green mismatch for ${hex}: ${orig.g} vs ${back.g}`);
    assert.ok(Math.abs(orig.b - back.b) <= 1.2, `Blue mismatch for ${hex}: ${orig.b} vs ${back.b}`);
  }
});

test('oklchToRgb clamps extreme out-of-gamut chroma smoothly into valid sRGB', () => {
  const mapped = oklchToRgb({ L: 0.72, C: 0.45, h: 145 });
  assert.ok(mapped.r >= 0 && mapped.r <= 255);
  assert.ok(mapped.g >= 0 && mapped.g <= 255);
  assert.ok(mapped.b >= 0 && mapped.b <= 255);
  // Hue should remain unmistakably green (G dominant)
  assert.ok(mapped.g > mapped.r && mapped.g > mapped.b);
});

test('WCAG 2.1 luminance and contrastRatio match reference values', () => {
  assert.equal(relativeLuminance('#000000'), 0);
  assert.ok(Math.abs(relativeLuminance('#ffffff') - 1) < 1e-6);
  assert.ok(Math.abs(contrastRatio('#ffffff', '#000000') - 21) < 1e-4);
  assert.equal(contrastRatio('#334455', '#334455'), 1);

  // Translucent foreground composites over background before contrast calculation
  const translucentContrast = contrastRatio('rgba(255, 255, 255, 0.5)', '#000000');
  assert.ok(translucentContrast > 4 && translucentContrast < 10);
});

test('ensureContrast elevates low-contrast text to WCAG AA (>= 4.5) and AAA (>= 7.0) while preserving semantic hue', () => {
  // Amazon dark green #007600 on dark surface #111419 fails WCAG AA initially
  const darkBg = '#111419';
  const rawGreen = '#007600';
  assert.ok(contrastRatio(rawGreen, darkBg) < 4.5);

  const fixedGreen = ensureContrast(rawGreen, darkBg, 4.5);
  assert.ok(contrastRatio(fixedGreen, darkBg) >= 4.5, `Expected >= 4.5, got ${contrastRatio(fixedGreen, darkBg)}`);
  assert.equal(classifySemanticColor(fixedGreen), 'success');

  // Amazon red #b12704 on dark surface
  const rawRed = '#b12704';
  const fixedRed = ensureContrast(rawRed, darkBg, 4.5);
  assert.ok(contrastRatio(fixedRed, darkBg) >= 4.5);
  assert.equal(classifySemanticColor(fixedRed), 'danger');

  // Dark gray text on light background -> enforces AAA 7.0
  const lightBg = '#f5efe2';
  const fixedDark = ensureContrast('#999999', lightBg, 7.0);
  assert.ok(contrastRatio(fixedDark, lightBg) >= 7.0);
  assert.ok(rgbToHex(fixedDark).startsWith('#'));
});
