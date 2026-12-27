import test from 'node:test';
import assert from 'node:assert/strict';

import { match } from '../../src/foundation/adt.js';
import { classifyColor, contrastRatio, parseCssColor, toOklch } from '../../src/domain/color.js';
import { PaletteSource, Polarity, createBoost } from '../../src/domain/boost.js';
import { Scope } from '../../src/domain/scope.js';
import { PRESET_LIST, deriveSwatchesFromTint, resolveTheme } from '../../src/domain/palette.js';
import {
  SurfaceDecision,
  decideBackground,
  decideBackgroundImage,
  decideBlendMode,
  decideBorder,
  decideBoxShadow,
  decideText,
} from '../../src/domain/surface.js';
import { amazonProfile, composeProfiles, resolveSiteProfile } from '../../src/domain/site-profile.js';
import { RenderPlan, compileRenderPlan } from '../../src/domain/plan.js';
import { decodeRuntimeCommand } from '../../src/domain/protocol.js';
import { isErr, isOk } from '../../src/foundation/result.js';

test('all curated presets resolve to monotonic elevation surfaces and WCAG AA contrast across all tokens', () => {
  for (const preset of PRESET_LIST) {
    const boost = createBoost(Scope.ExactHost('example.com'), {
      enabled: true,
      polarity: preset.isDark ? Polarity.Dark() : Polarity.Light(),
      source: PaletteSource.Preset(preset.id),
    });
    const resolution = resolveTheme(boost, { systemPrefersDark: true });
    assert.equal(resolution._tag, 'Active');
    const t = resolution.theme.colors;

    const [l0, l1, l2, l3] = [t.bg0, t.bg1, t.bg2, t.bg3].map((c) => toOklch(c).L);
    if (preset.isDark) {
      assert.ok(l0 < l1 && l1 < l2 && l2 < l3, `Dark elevation mismatch for ${preset.id}`);
    } else {
      assert.ok(l0 > l1 && l1 > l2 && l2 > l3, `Light elevation mismatch for ${preset.id}`);
    }

    for (const key of ['textPrimary', 'textSecondary', 'textMuted', 'link', 'accent', 'success', 'warning', 'danger', 'info']) {
      assert.ok(contrastRatio(t[key], t.bg0) >= 4.5, `${preset.id}.${key} failed AA on bg0`);
      assert.ok(contrastRatio(t[key], t.bg1) >= 4.5, `${preset.id}.${key} failed AA on bg1`);
    }
    assert.ok(contrastRatio(t.accentText, t.accent) >= 4.5);
    assert.equal(classifyColor(t.success)._tag, 'Success');
    assert.equal(classifyColor(t.danger)._tag, 'Danger');
  }
});

test('Auto Polarity ADT suspends dark themes during OS light mode and activates during OS dark mode', () => {
  const autoDark = createBoost(Scope.DomainFamily('amazon'), {
    enabled: true,
    polarity: Polarity.Auto(),
    source: PaletteSource.Preset('obsidian'),
  });

  assert.equal(resolveTheme(autoDark, { systemPrefersDark: true })._tag, 'Active');
  const suspended = resolveTheme(autoDark, { systemPrefersDark: false });
  assert.equal(suspended._tag, 'Suspended');
  assert.equal(suspended.reason, 'AutoSystemLight');

  // 2D TintPad source derives accessible dark and light palettes across hues
  const tinted = createBoost(Scope.ExactHost('example.com'), {
    enabled: true,
    polarity: Polarity.Dark(),
    source: PaletteSource.TintPad(285, 0.7),
  });
  const tintedTheme = resolveTheme(tinted, { systemPrefersDark: true });
  assert.equal(tintedTheme._tag, 'Active');
  assert.ok(contrastRatio(tintedTheme.theme.colors.textPrimary, tintedTheme.theme.colors.bg0) >= 5.5);
  assert.ok(deriveSwatchesFromTint(140, 0.5, false).background.startsWith('#'));
});

test('SurfaceDecision ADT classifies backgrounds, semantic text, media protection, gradients, and shadows without if/else leaks', () => {
  const boost = createBoost(Scope.DomainFamily('amazon'), {
    enabled: true,
    polarity: Polarity.Dark(),
    source: PaletteSource.Preset('amazon-amber'),
  });
  const theme = resolveTheme(boost, { systemPrefersDark: true }).theme;

  assert.equal(decideBackground('rgba(0, 0, 0, 0)', theme)._tag, 'Transparent');
  assert.equal(decideBackground('#ffffff', theme).css, theme.hex.bg0);
  assert.equal(decideBackground('#f5f5f5', theme).css, theme.hex.bg1);
  assert.equal(decideBackground('#e5e7eb', theme).css, theme.hex.bg2);

  // Semantic green "In Stock" stays Success AND >= 4.5:1 on dark bg1
  const greenDecision = decideText('#007600', theme.colors.bg1, theme, {});
  assert.equal(greenDecision._tag, 'RemapSolid');
  assert.equal(classifyColor(greenDecision.color)._tag, 'Success');
  assert.ok(contrastRatio(greenDecision.color, theme.colors.bg1) >= 4.5);

  // Dark ink on bright yellow button stays dark ink
  const yellowBg = parseCssColor('#ffd814').value;
  const ctaText = decideText('#0f1111', yellowBg, theme, {});
  assert.ok(toOklch(ctaText.color).L < 0.25);
  assert.ok(contrastRatio(ctaText.color, yellowBg) >= 7.0);

  // url(...) background images are Preserved; light neutral gradients are RemapGradient
  assert.equal(decideBackgroundImage('url("https://m.media-amazon.com/a.jpg")', theme)._tag, 'Preserve');
  const gradDecision = decideBackgroundImage('linear-gradient(#ffffff, #f3f3f3)', theme);
  assert.equal(gradDecision._tag, 'RemapGradient');
  assert.ok(gradDecision.css.includes(theme.hex.bg0) && gradDecision.css.includes(theme.hex.bg1));

  // Borders and harsh white shadows
  assert.equal(decideBorder('#d5d9d9', theme.colors.bg1, theme).css, theme.hex.borderSubtle);
  assert.equal(decideBoxShadow('inset 0 1px 0 rgba(255, 255, 255, 0.8)', theme)._tag, 'RemapShadow');
  assert.equal(SurfaceDecision.is(gradDecision), true);

  // Darkening mix-blend-modes over dark surfaces must be neutralized to `normal`
  for (const mode of ['multiply', 'darken', 'color-burn', 'plus-darker']) {
    const bd = decideBlendMode(mode, theme.colors.bg1, theme);
    assert.equal(bd._tag, 'RemapBlendMode', `Expected RemapBlendMode for ${mode} on dark bg`);
    assert.equal(bd.value, 'normal');
  }
  // Over a light matte product frame, multiply stays preserved
  assert.equal(decideBlendMode('multiply', parseCssColor('#e5e7eb').value, theme)._tag, 'Preserve');
  assert.equal(decideBlendMode('normal', theme.colors.bg1, theme)._tag, 'Preserve');

  // Vivid semantic deal badge (#cc0c39) stays vivid & readable with white text on dark themes
  const dealBadgeBg = decideBackground('#cc0c39', theme);
  assert.equal(dealBadgeBg._tag, 'RemapSolid');
  assert.ok(toOklch(dealBadgeBg.color).L >= 0.44, `Deal badge red crushed too dark: L=${toOklch(dealBadgeBg.color).L}`);
  assert.ok(contrastRatio(parseCssColor('#ffffff').value, dealBadgeBg.color) >= 4.5);
});

test('SiteProfile composition, RenderPlan ADT compilation, and RuntimeCommand protocol decoding', () => {
  const composed = composeProfiles([
    amazonProfile,
    {
      id: 'extra',
      name: 'Extra',
      matches: () => true,
      shouldPreserve: (el) => el.id === 'custom-protected',
      buildCss: () => '/* extra */',
    },
  ]);
  assert.equal(composed.shouldPreserve({ id: 'custom-protected' }), true);
  assert.equal(composed.shouldPreserve({ id: 'landingImage' }), true);

  assert.equal(resolveSiteProfile('www.amazon.de').id, 'amazon');
  assert.equal(resolveSiteProfile('example.com').id, 'generic');

  const boost = createBoost(Scope.DomainFamily('amazon'), { enabled: true });
  const active = resolveTheme(boost, { systemPrefersDark: true });
  const earlyPlan = compileRenderPlan(active, amazonProfile, '', { hasBody: false });
  assert.equal(earlyPlan._tag, 'PaintEarly');
  const fullPlan = compileRenderPlan(active, amazonProfile, 'body {}', { hasBody: true });
  assert.equal(fullPlan._tag, 'PaintFull');

  const disabled = resolveTheme(createBoost(Scope.ExactHost('a.com'), { enabled: false }), { systemPrefersDark: true });
  assert.equal(compileRenderPlan(disabled, resolveSiteProfile('a.com'), '', { hasBody: true })._tag, 'Revert');
  assert.equal(RenderPlan.is(fullPlan), true);

  // RuntimeCommand ADT decoding returns Result
  const resetCmd = decodeRuntimeCommand({ type: 'RESET_BOOST' });
  assert.equal(isOk(resetCmd), true);
  assert.equal(
    match(resetCmd.value, {
      PreviewBoost: () => 'preview',
      ApplyBoost: () => 'apply',
      ResetBoost: () => 'reset',
      QueryPageStatus: () => 'status',
    }),
    'reset'
  );
  assert.equal(isErr(decodeRuntimeCommand({ type: 'BOGUS' })), true);
});
