/**
 * Curated presets, 2D TintPad color derivation, and ThemeResolution ADT
 * producing monotonic OKLCH elevation surfaces and WCAG AA–verified tokens.
 */

import { defineAdt, match } from '../foundation/adt.js';
import { unwrapOr } from '../foundation/result.js';
import {
  Color,
  clamp,
  contrastRatio,
  ensureContrast,
  formatHex,
  mixColors,
  normalizeHue,
  parseCssColor,
  shiftOklch,
  toOklch,
  toRgba,
} from './color.js';

export const PRESETS = Object.freeze({
  obsidian: Object.freeze({
    id: 'obsidian',
    name: 'Obsidian',
    shortName: 'Obsidian',
    isDark: true,
    tint: { hue: 255, chroma: 0.08 },
    swatches: Object.freeze({ background: '#111216', surface: '#191b22', text: '#edeff5', accent: '#7c8cff' }),
  }),
  midnight: Object.freeze({
    id: 'midnight',
    name: 'Midnight',
    shortName: 'Midnight',
    isDark: true,
    tint: { hue: 245, chroma: 0.42 },
    swatches: Object.freeze({ background: '#0d1526', surface: '#142038', text: '#eaf1ff', accent: '#5ea8ff' }),
  }),
  espresso: Object.freeze({
    id: 'espresso',
    name: 'Espresso',
    shortName: 'Espresso',
    isDark: true,
    tint: { hue: 55, chroma: 0.34 },
    swatches: Object.freeze({ background: '#191411', surface: '#241d18', text: '#f5ece4', accent: '#e89d54' }),
  }),
  pine: Object.freeze({
    id: 'pine',
    name: 'Pine',
    shortName: 'Pine',
    isDark: true,
    tint: { hue: 158, chroma: 0.38 },
    swatches: Object.freeze({ background: '#0f1a16', surface: '#162620', text: '#e8f5ef', accent: '#4ed69d' }),
  }),
  plum: Object.freeze({
    id: 'plum',
    name: 'Plum',
    shortName: 'Plum',
    isDark: true,
    tint: { hue: 312, chroma: 0.45 },
    swatches: Object.freeze({ background: '#1a1220', surface: '#251a2e', text: '#f5ebf9', accent: '#d67bff' }),
  }),
  nord: Object.freeze({
    id: 'nord',
    name: 'Glacier',
    shortName: 'Glacier',
    isDark: true,
    tint: { hue: 235, chroma: 0.28 },
    swatches: Object.freeze({ background: '#1d222c', surface: '#262d3a', text: '#eceff4', accent: '#88c0d0' }),
  }),
  'amazon-amber': Object.freeze({
    id: 'amazon-amber',
    name: 'Amber Gold',
    shortName: 'Amber',
    isDark: true,
    tint: { hue: 65, chroma: 0.20 },
    swatches: Object.freeze({ background: '#111419', surface: '#191e26', text: '#f1f3f6', accent: '#f5a623' }),
  }),
  paper: Object.freeze({
    id: 'paper',
    name: 'Warm Paper',
    shortName: 'Paper',
    isDark: false,
    tint: { hue: 78, chroma: 0.22 },
    swatches: Object.freeze({ background: '#f5efe2', surface: '#ede4d2', text: '#26211b', accent: '#b45309' }),
  }),
});

export const PRESET_LIST = Object.freeze(Object.values(PRESETS));

export const ThemeResolution = defineAdt('ThemeResolution', {
  Active: (theme) => ({ theme }),
  Suspended: (reason) => ({ reason }),
});

export function getPreset(presetId) {
  return Object.hasOwn(PRESETS, presetId) ? PRESETS[presetId] : PRESETS.obsidian;
}

export function deriveSwatchesFromTint(hue = 250, chroma = 0.25, isDark = true) {
  const h = normalizeHue(hue);
  const c = clamp(chroma, 0, 1);

  if (isDark) {
    const bgL = 0.165 + c * 0.025;
    return Object.freeze({
      background: formatHex(Color.Oklch(bgL, c * 0.065, h)),
      surface: formatHex(Color.Oklch(bgL + 0.055, c * 0.075, h)),
      text: formatHex(Color.Oklch(0.945, Math.min(0.025, c * 0.03), h)),
      accent: formatHex(Color.Oklch(0.72, c < 0.08 ? 0.14 : 0.13 + c * 0.07, h)),
    });
  }

  const bgL = 0.96 - c * 0.035;
  return Object.freeze({
    background: formatHex(Color.Oklch(bgL, c * 0.045, h)),
    surface: formatHex(Color.Oklch(bgL - 0.04, c * 0.06, h)),
    text: formatHex(Color.Oklch(0.23, Math.min(0.04, c * 0.05), h)),
    accent: formatHex(Color.Oklch(0.52, c < 0.08 ? 0.15 : 0.14 + c * 0.07, h)),
  });
}

export function swatchesForBoost(boost, isDark) {
  return match(boost.source, {
    Preset: ({ presetId }) => getPreset(presetId).swatches,
    TintPad: ({ hue, chroma }) => deriveSwatchesFromTint(hue, chroma, isDark),
    CustomSwatches: ({ swatches }) => swatches,
  });
}

function sourceImpliesDark(source) {
  return match(source, {
    Preset: ({ presetId }) => getPreset(presetId).isDark,
    TintPad: () => true,
    CustomSwatches: ({ swatches }) => {
      const bg = unwrapOr(parseCssColor(swatches.background), Color.Rgba(17, 18, 22, 1));
      return toOklch(bg).L < 0.55;
    },
  });
}

function parseOr(hex, fallback) {
  return unwrapOr(parseCssColor(hex), fallback);
}

/**
 * Pure domain resolver: Boost + OS appearance -> ThemeResolution (Active | Suspended).
 */
export function resolveTheme(boost, { systemPrefersDark = true } = {}) {
  if (!boost || !boost.enabled) {
    return ThemeResolution.Suspended('Disabled');
  }

  const polarityDecision = match(boost.polarity, {
    Dark: () => ({ suspend: false, isDark: true }),
    Light: () => ({ suspend: false, isDark: false }),
    Auto: () => {
      const configuredDark = sourceImpliesDark(boost.source);
      if (!systemPrefersDark && configuredDark) {
        return { suspend: true, reason: 'AutoSystemLight', isDark: false };
      }
      return { suspend: false, isDark: Boolean(systemPrefersDark) };
    },
  });

  if (polarityDecision.suspend) {
    return ThemeResolution.Suspended(polarityDecision.reason);
  }

  const isDark = polarityDecision.isDark;
  const swatches = swatchesForBoost(boost, isDark);
  const tuning = boost.tuning;
  const contrast = clamp(tuning.contrast, 0.7, 1.4);
  const brightness = clamp(tuning.brightness, 0.7, 1.3);
  const imageDim = clamp(tuning.imageDim, 0, 0.5);

  let bgLch = toOklch(parseOr(swatches.background, Color.Rgba(17, 18, 22, 1)));
  let surfLch = toOklch(parseOr(swatches.surface, Color.Rgba(25, 27, 34, 1)));
  let textLch = toOklch(parseOr(swatches.text, Color.Rgba(237, 239, 245, 1)));
  const accentLch = toOklch(parseOr(swatches.accent, Color.Rgba(124, 140, 255, 1)));

  // Adapt swatch polarity cleanly if user switched Polarity without changing custom swatches
  if (isDark && bgLch.L > 0.45) {
    bgLch = Color.Oklch(clamp(1 - bgLch.L + 0.12, 0.14, 0.24), Math.min(bgLch.C, 0.06), bgLch.h);
    surfLch = Color.Oklch(bgLch.L + 0.055, Math.min(surfLch.C, 0.07), surfLch.h);
    textLch = Color.Oklch(0.94, Math.min(textLch.C, 0.025), textLch.h);
  } else if (!isDark && bgLch.L < 0.55) {
    bgLch = Color.Oklch(clamp(1 - bgLch.L + 0.08, 0.90, 0.97), Math.min(bgLch.C, 0.045), bgLch.h);
    surfLch = Color.Oklch(bgLch.L - 0.04, Math.min(surfLch.C, 0.055), surfLch.h);
    textLch = Color.Oklch(0.22, Math.min(textLch.C, 0.03), textLch.h);
  }

  const bDelta = (brightness - 1.0) * (isDark ? 0.14 : 0.09);
  const bg0L = isDark ? clamp(bgLch.L + bDelta, 0.11, 0.30) : clamp(bgLch.L + bDelta, 0.84, 0.985);
  const elevStep = (isDark ? 0.05 : -0.042) * clamp(0.85 + (contrast - 1) * 0.4, 0.72, 1.15);

  const bg0 = toRgba(Color.Oklch(bg0L, bgLch.C, bgLch.h));
  const bg1L = isDark
    ? Math.max(bg0L + Math.abs(elevStep), clamp(surfLch.L + bDelta, bg0L + 0.04, bg0L + 0.09))
    : Math.min(bg0L - Math.abs(elevStep), clamp(surfLch.L + bDelta, bg0L - 0.08, bg0L - 0.03));

  const bg1 = toRgba(Color.Oklch(bg1L, surfLch.C, surfLch.h));
  const bg2 = toRgba(Color.Oklch(clamp(bg1L + elevStep, isDark ? 0.18 : 0.72, isDark ? 0.44 : 0.95), surfLch.C * 1.05, surfLch.h));
  const bg3 = toRgba(Color.Oklch(clamp(bg1L + elevStep * 1.9, isDark ? 0.23 : 0.65, isDark ? 0.52 : 0.92), surfLch.C * 1.1, surfLch.h));

  const borderSubtle = toRgba(
    Color.Oklch(
      isDark ? clamp(bg0L + 0.13 * contrast, 0.24, 0.42) : clamp(bg0L - 0.12 * contrast, 0.68, 0.86),
      Math.min(surfLch.C * 1.1, 0.03),
      surfLch.h
    )
  );
  const borderStrong = toRgba(
    Color.Oklch(
      isDark ? clamp(bg0L + 0.23 * contrast, 0.34, 0.56) : clamp(bg0L - 0.24 * contrast, 0.52, 0.74),
      Math.min(surfLch.C * 1.2, 0.04),
      surfLch.h
    )
  );

  // Surfaces step monotonically away from bg0, so each pass only pushes the token further from all of them
  const verifyOnSurfaces = (candidate, minRatio) =>
    [bg0, bg1, bg2].reduce((color, surface) => ensureContrast(color, surface, minRatio), candidate);

  const primaryMin = clamp(7.0 * contrast, 5.5, 13.5);
  const secondaryMin = clamp(5.0 * contrast, 4.6, 8.5);
  const mutedMin = clamp(4.5 * Math.max(1, contrast * 0.95), 4.5, 6.5);

  const textSeed = toRgba(
    Color.Oklch(isDark ? clamp(textLch.L, 0.86, 0.97) : clamp(textLch.L, 0.14, 0.30), Math.min(textLch.C, 0.03), textLch.h)
  );
  const textPrimary = verifyOnSurfaces(textSeed, primaryMin);
  const textSecondary = verifyOnSurfaces(mixColors(textPrimary, bg1, 0.24), secondaryMin);
  const textMuted = verifyOnSurfaces(mixColors(textPrimary, bg1, 0.38), mutedMin);

  const accent = verifyOnSurfaces(
    toRgba(Color.Oklch(isDark ? clamp(accentLch.L, 0.64, 0.84) : clamp(accentLch.L, 0.38, 0.58), clamp(accentLch.C, 0.08, 0.22), accentLch.h)),
    4.5
  );
  const accentHover = shiftOklch(accent, { dL: isDark ? 0.07 : -0.07 });
  const darkInk = Color.Rgba(16, 18, 22, 1);
  const lightInk = Color.Rgba(255, 255, 255, 1);
  const accentText =
    contrastRatio(darkInk, accent) >= contrastRatio(lightInk, accent)
      ? ensureContrast(darkInk, accent, 4.5, { direction: 'darker' })
      : ensureContrast(lightInk, accent, 4.5, { direction: 'lighter' });

  const linkSeed = accentLch.C >= 0.06 ? accent : toRgba(Color.Oklch(isDark ? 0.76 : 0.48, 0.14, 245));
  const link = verifyOnSurfaces(linkSeed, 4.8);
  const linkHover = verifyOnSurfaces(shiftOklch(link, { dL: isDark ? 0.08 : -0.08 }), 4.8);

  const semL = isDark ? 0.74 : 0.45;
  const success = verifyOnSurfaces(toRgba(Color.Oklch(semL, 0.15, 148)), 4.6);
  const warning = verifyOnSurfaces(toRgba(Color.Oklch(isDark ? 0.80 : 0.50, 0.15, 78)), 4.6);
  const danger = verifyOnSurfaces(toRgba(Color.Oklch(isDark ? 0.69 : 0.48, 0.18, 24)), 4.6);
  const info = verifyOnSurfaces(toRgba(Color.Oklch(semL, 0.14, 235)), 4.6);
  const starGold = verifyOnSurfaces(toRgba(Color.Oklch(isDark ? 0.81 : 0.54, 0.165, 72)), 4.5);
  const productFrameBg = isDark
    ? toRgba(Color.Oklch(clamp(0.91 - imageDim * 0.28, 0.76, 0.93), 0.008, surfLch.h))
    : Color.Rgba(255, 255, 255, 1);

  const colors = Object.freeze({
    bg0,
    bg1,
    bg2,
    bg3,
    borderSubtle,
    borderStrong,
    textPrimary,
    textSecondary,
    textMuted,
    accent,
    accentHover,
    accentText,
    link,
    linkHover,
    success,
    warning,
    danger,
    info,
    starGold,
    productFrameBg,
  });

  const hex = Object.freeze({
    bg0: formatHex(bg0),
    bg1: formatHex(bg1),
    bg2: formatHex(bg2),
    bg3: formatHex(bg3),
    borderSubtle: formatHex(borderSubtle),
    borderStrong: formatHex(borderStrong),
    textPrimary: formatHex(textPrimary),
    textSecondary: formatHex(textSecondary),
    textMuted: formatHex(textMuted),
    accent: formatHex(accent),
    accentHover: formatHex(accentHover),
    accentSoft: `rgba(${Math.round(accent.r)}, ${Math.round(accent.g)}, ${Math.round(accent.b)}, ${isDark ? 0.18 : 0.14})`,
    accentText: formatHex(accentText),
    link: formatHex(link),
    linkHover: formatHex(linkHover),
    success: formatHex(success),
    warning: formatHex(warning),
    danger: formatHex(danger),
    info: formatHex(info),
    starGold: formatHex(starGold),
    productFrameBg: formatHex(productFrameBg),
  });

  return ThemeResolution.Active(
    Object.freeze({
      isDark,
      tuning: Object.freeze({
        contrast,
        brightness,
        imageDim,
        preserveWhiteProductCards: Boolean(tuning.preserveWhiteProductCards),
      }),
      colors,
      hex,
    })
  );
}
