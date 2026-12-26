import test from 'node:test';
import assert from 'node:assert/strict';

import { classifySemanticColor, contrastRatio, rgbToOklch } from '../src/core/color.js';
import { PRESET_LIST, buildThemePalette, deriveColorsFromTint } from '../src/core/palette.js';
import {
  isProtectedMediaElement,
  remapBackgroundColor,
  remapBackgroundImage,
  remapBorderColor,
  remapTextColor,
} from '../src/core/mapper.js';

test('every built-in preset builds monotonic surface elevation and passes WCAG AA contrast', () => {
  for (const preset of PRESET_LIST) {
    const palette = buildThemePalette({
      presetId: preset.id,
      mode: preset.isDark ? 'dark' : 'light',
      colors: preset.colors,
    });
    assert.equal(palette.active, true);
    const t = palette.tokens;

    const l0 = rgbToOklch(t.bg0).L;
    const l1 = rgbToOklch(t.bg1).L;
    const l2 = rgbToOklch(t.bg2).L;
    const l3 = rgbToOklch(t.bg3).L;

    if (preset.isDark) {
      assert.ok(l0 < l1 && l1 < l2 && l2 < l3, `Dark elevation must rise monotonically for ${preset.id}: ${[l0, l1, l2, l3]}`);
    } else {
      assert.ok(l0 > l1 && l1 > l2 && l2 > l3, `Light elevation must step monotonically for ${preset.id}: ${[l0, l1, l2, l3]}`);
    }

    // All text, link, accent, and semantic tokens must pass WCAG AA (>= 4.5) on BOTH bg0 and bg1
    const fgTokens = ['textPrimary', 'textSecondary', 'textMuted', 'link', 'accent', 'success', 'warning', 'danger', 'info'];
    for (const tokenName of fgTokens) {
      const c0 = contrastRatio(t[tokenName], t.bg0);
      const c1 = contrastRatio(t[tokenName], t.bg1);
      assert.ok(c0 >= 4.5, `${preset.id}.${tokenName} on bg0 contrast ${c0.toFixed(2)} < 4.5`);
      assert.ok(c1 >= 4.5, `${preset.id}.${tokenName} on bg1 contrast ${c1.toFixed(2)} < 4.5`);
    }

    // Primary text on accent buttons must also pass WCAG AA
    const accentBtnContrast = contrastRatio(t.accentText, t.accent);
    assert.ok(accentBtnContrast >= 4.5, `${preset.id}.accentText on accent contrast ${accentBtnContrast.toFixed(2)} < 4.5`);

    // Semantic hue identity preserved
    assert.equal(classifySemanticColor(t.success), 'success');
    assert.equal(classifySemanticColor(t.danger), 'danger');
    assert.equal(classifySemanticColor(t.warning), 'warning');
  }
});

test('2D Arc Tint Pad derives accessible dark and light palettes across the full hue/chroma gamut', () => {
  for (const isDark of [true, false]) {
    for (const hue of [0, 45, 120, 210, 290, 345]) {
      for (const chroma of [0.0, 0.35, 0.85]) {
        const colors = deriveColorsFromTint({ hue, chroma, isDark });
        const palette = buildThemePalette({ mode: isDark ? 'dark' : 'light', presetId: 'custom', colors });
        assert.equal(palette.active, true);
        assert.ok(contrastRatio(palette.tokens.textPrimary, palette.tokens.bg0) >= 5.5);
        assert.ok(contrastRatio(palette.tokens.textSecondary, palette.tokens.bg1) >= 4.5);
      }
    }
  }
});

test('smart surface remapping maps light neutral backgrounds monotonically to dark surfaces', () => {
  const palette = buildThemePalette({ presetId: 'obsidian', mode: 'dark' });

  assert.equal(remapBackgroundColor('transparent', palette), null);
  assert.equal(remapBackgroundColor('rgba(0, 0, 0, 0)', palette), null);

  const pageBg = remapBackgroundColor('#ffffff', palette);
  const cardBg = remapBackgroundColor('#f3f4f6', palette);
  const inputBg = remapBackgroundColor('#e2e5ea', palette);

  assert.equal(pageBg, palette.tokens.bg0);
  assert.equal(cardBg, palette.tokens.bg1);
  assert.equal(inputBg, palette.tokens.bg2);
});

test('smart text remapping guarantees WCAG AA contrast and preserves semantic colors', () => {
  const palette = buildThemePalette({ presetId: 'amazon-amber', mode: 'dark' });
  const darkSurface = palette.tokens.bg1;

  // Dark page text -> high-contrast light text
  const mappedBody = remapTextColor('#0f1111', darkSurface, palette);
  assert.ok(contrastRatio(mappedBody, darkSurface) >= 7.0);

  // Amazon green "In Stock" stays green AND >= 4.5:1
  const mappedStock = remapTextColor('#007600', darkSurface, palette);
  assert.equal(classifySemanticColor(mappedStock), 'success');
  assert.ok(contrastRatio(mappedStock, darkSurface) >= 4.5);

  // Amazon red deal price stays red AND >= 4.5:1
  const mappedDeal = remapTextColor('#cc0c39', darkSurface, palette);
  assert.equal(classifySemanticColor(mappedDeal), 'danger');
  assert.ok(contrastRatio(mappedDeal, darkSurface) >= 4.5);

  // Dark text sitting on a bright gold CTA button stays dark ink for high contrast!
  const mappedBtnText = remapTextColor('#0f1111', '#ffd814', palette);
  assert.ok(contrastRatio(mappedBtnText, '#ffd814') >= 7.0);
  assert.ok(rgbToOklch(mappedBtnText).L < 0.25, 'Text on bright yellow CTA must remain dark ink');
});

test('media protection never flags raster media or url() backgrounds for remapping, while neutral gradients remap safely', () => {
  const palette = buildThemePalette({ presetId: 'obsidian', mode: 'dark' });

  for (const tagName of ['IMG', 'PICTURE', 'VIDEO', 'CANVAS', 'IFRAME']) {
    assert.equal(isProtectedMediaElement({ tagName }, {}), true);
  }
  assert.equal(
    isProtectedMediaElement({ tagName: 'DIV' }, { backgroundImage: 'url("https://example.com/photo.jpg")' }),
    true
  );
  assert.equal(
    isProtectedMediaElement({ tagName: 'DIV' }, { backgroundImage: 'linear-gradient(#ffffff, #f0f0f0)' }),
    false
  );

  // url(...) background-image must NEVER be modified
  assert.equal(remapBackgroundImage('url("https://m.media-amazon.com/images/I/abc.jpg")', palette), null);

  // Light neutral CSS gradient remaps cleanly into dark tones
  const remappedGrad = remapBackgroundImage('linear-gradient(180deg, #ffffff 0%, #f3f3f3 100%)', palette);
  assert.ok(remappedGrad && remappedGrad.includes(palette.tokens.bg0) && remappedGrad.includes(palette.tokens.bg1));

  // Borders remap subtly without vanishing
  const mappedBorder = remapBorderColor('#d5d9d9', palette.tokens.bg1, palette);
  assert.equal(mappedBorder, palette.tokens.borderSubtle);
});
