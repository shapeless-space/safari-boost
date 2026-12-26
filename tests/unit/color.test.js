import test from 'node:test';
import assert from 'node:assert/strict';

import { match } from '../../src/foundation/adt.js';
import { isErr, isOk } from '../../src/foundation/result.js';
import {
  Color,
  ColorCategory,
  ColorError,
  classifyColor,
  contrastRatio,
  ensureContrast,
  formatCss,
  formatHex,
  parseCssColor,
  relativeLuminance,
  toOklch,
  toRgba,
} from '../../src/domain/color.js';

test('parseCssColor returns Result<Color.Rgba, ColorError> with explicit error variants', () => {
  const hex = parseCssColor('#131921');
  assert.equal(isOk(hex), true);
  assert.equal(hex.value._tag, 'Rgba');
  assert.equal(hex.value.r, 19);
  assert.equal(hex.value.g, 25);
  assert.equal(hex.value.b, 33);

  const css4 = parseCssColor('rgb(255 153 0 / 50%)');
  assert.equal(isOk(css4), true);
  assert.equal(css4.value.a, 0.5);

  const oklch = parseCssColor('oklch(0.7 0.14 240)');
  assert.equal(isOk(oklch), true);
  assert.ok(oklch.value.b > oklch.value.r);

  const emptyErr = parseCssColor('');
  assert.equal(isErr(emptyErr), true);
  assert.equal(emptyErr.error._tag, 'EmptyInput');

  const keywordErr = parseCssColor('inherit');
  assert.equal(isErr(keywordErr), true);
  assert.equal(keywordErr.error._tag, 'UnsupportedKeyword');

  const formatErr = parseCssColor('not-a-color');
  assert.equal(isErr(formatErr), true);
  assert.equal(formatErr.error._tag, 'InvalidFormat');

  // ColorError is an exhaustive ADT
  const label = match(formatErr.error, {
    EmptyInput: () => 'empty',
    UnsupportedKeyword: () => 'keyword',
    InvalidFormat: () => 'format',
  });
  assert.equal(label, 'format');
});

test('Color ADT round-trips Rgba <-> Oklch accurately and clamps out-of-gamut chroma', () => {
  const samples = ['#000000', '#ffffff', '#111216', '#f5a623', '#007600', '#cc0c39', '#7c8cff', '#f5efe2'];
  for (const hex of samples) {
    const rgba = parseCssColor(hex).value;
    const lch = toOklch(rgba);
    assert.equal(lch._tag, 'Oklch');
    const back = toRgba(lch);
    assert.ok(Math.abs(rgba.r - back.r) <= 1.2);
    assert.ok(Math.abs(rgba.g - back.g) <= 1.2);
    assert.ok(Math.abs(rgba.b - back.b) <= 1.2);
  }

  const clamped = toRgba(Color.Oklch(0.72, 0.45, 145, 1));
  assert.ok(clamped.r >= 0 && clamped.r <= 255);
  assert.ok(clamped.g > clamped.r && clamped.g > clamped.b);
});

test('WCAG contrast and ensureContrast elevate low-contrast semantic colors while preserving ColorCategory ADT', () => {
  const white = parseCssColor('#ffffff').value;
  const black = parseCssColor('#000000').value;
  assert.equal(relativeLuminance(black), 0);
  assert.ok(Math.abs(contrastRatio(white, black) - 21) < 1e-4);

  const darkSurface = parseCssColor('#111419').value;
  const amazonGreen = parseCssColor('#007600').value;
  assert.ok(contrastRatio(amazonGreen, darkSurface) < 4.5);

  const accessibleGreen = ensureContrast(amazonGreen, darkSurface, 4.5);
  assert.ok(contrastRatio(accessibleGreen, darkSurface) >= 4.5);
  assert.equal(classifyColor(accessibleGreen)._tag, 'Success');

  const amazonRed = parseCssColor('#cc0c39').value;
  const accessibleRed = ensureContrast(amazonRed, darkSurface, 4.5);
  assert.ok(contrastRatio(accessibleRed, darkSurface) >= 4.5);
  assert.equal(classifyColor(accessibleRed)._tag, 'Danger');

  assert.equal(formatHex(white), '#ffffff');
  assert.equal(formatCss(Color.Rgba(255, 255, 255, 0)), 'transparent');
  assert.equal(ColorCategory.is(classifyColor(white)), true);
  assert.equal(ColorError.is(parseCssColor('').error), true);
});
