/**
 * Theme presets, Arc Boosts–style 2D tint derivation, and perceptual elevation
 * palette generation with guaranteed WCAG AA contrast across all tokens.
 */

import {
  clamp,
  contrastRatio,
  ensureContrast,
  mixColors,
  oklchToHex,
  oklchToRgb,
  parseColor,
  rgbToHex,
  rgbToOklch,
  shiftOklch,
} from './color.js';

export const PRESETS = Object.freeze({
  obsidian: Object.freeze({
    id: 'obsidian',
    name: 'Obsidian',
    isDark: true,
    tint: { hue: 255, chroma: 0.014, lightness: 0.18 },
    colors: {
      background: '#111216',
      surface: '#191b22',
      text: '#edeff5',
      accent: '#7c8cff',
    },
  }),
  midnight: Object.freeze({
    id: 'midnight',
    name: 'Midnight',
    isDark: true,
    tint: { hue: 245, chroma: 0.042, lightness: 0.19 },
    colors: {
      background: '#0d1526',
      surface: '#142038',
      text: '#eaf1ff',
      accent: '#5ea8ff',
    },
  }),
  espresso: Object.freeze({
    id: 'espresso',
    name: 'Espresso',
    isDark: true,
    tint: { hue: 55, chroma: 0.032, lightness: 0.19 },
    colors: {
      background: '#191411',
      surface: '#241d18',
      text: '#f5ece4',
      accent: '#e89d54',
    },
  }),
  pine: Object.freeze({
    id: 'pine',
    name: 'Pine',
    isDark: true,
    tint: { hue: 158, chroma: 0.036, lightness: 0.19 },
    colors: {
      background: '#0f1a16',
      surface: '#162620',
      text: '#e8f5ef',
      accent: '#4ed69d',
    },
  }),
  plum: Object.freeze({
    id: 'plum',
    name: 'Plum',
    isDark: true,
    tint: { hue: 312, chroma: 0.045, lightness: 0.19 },
    colors: {
      background: '#1a1220',
      surface: '#251a2e',
      text: '#f5ebf9',
      accent: '#d67bff',
    },
  }),
  nord: Object.freeze({
    id: 'nord',
    name: 'Nord',
    isDark: true,
    tint: { hue: 235, chroma: 0.028, lightness: 0.24 },
    colors: {
      background: '#1d222c',
      surface: '#262d3a',
      text: '#eceff4',
      accent: '#88c0d0',
    },
  }),
  'amazon-amber': Object.freeze({
    id: 'amazon-amber',
    name: 'Amazon Gold',
    isDark: true,
    tint: { hue: 240, chroma: 0.018, lightness: 0.18 },
    colors: {
      background: '#111419',
      surface: '#191e26',
      text: '#f1f3f6',
      accent: '#f5a623',
    },
  }),
  paper: Object.freeze({
    id: 'paper',
    name: 'Warm Paper',
    isDark: false,
    tint: { hue: 78, chroma: 0.022, lightness: 0.94 },
    colors: {
      background: '#f5efe2',
      surface: '#ede4d2',
      text: '#26211b',
      accent: '#b45309',
    },
  }),
});

export const PRESET_LIST = Object.freeze(Object.values(PRESETS));

export const DEFAULT_ADJUSTMENTS = Object.freeze({
  contrast: 1.0,
  brightness: 1.0,
  imageDim: 0.1,
  preserveWhiteProductCards: true,
});

/**
 * Derives coherent `{ background, surface, text, accent }` colors from an
 * Arc Boosts–style 2D tint coordinate `{ hue (0..360), chroma (0..1 normalized), lightness? }`.
 */
export function deriveColorsFromTint({ hue = 250, chroma = 0.25, isDark = true } = {}) {
  const h = ((hue % 360) + 360) % 360;
  const cNorm = clamp(chroma, 0, 1);

  if (isDark) {
    // Keep dark surfaces deep & rich without becoming muddy neon
    const bgC = cNorm * 0.065;
    const surfC = cNorm * 0.075;
    const bgL = 0.165 + cNorm * 0.025;
    const surfL = bgL + 0.055;
    const textC = Math.min(0.025, cNorm * 0.03);
    const accentC = cNorm < 0.08 ? 0.14 : 0.13 + cNorm * 0.07;
    const accentL = 0.72;

    const background = oklchToHex({ L: bgL, C: bgC, h });
    const surface = oklchToHex({ L: surfL, C: surfC, h });
    const text = oklchToHex({ L: 0.945, C: textC, h });
    const accent = oklchToHex({ L: accentL, C: accentC, h });
    return { background, surface, text, accent };
  }

  // Light tinted mode (Arc pastel / warm paper feel)
  const bgC = cNorm * 0.045;
  const surfC = cNorm * 0.06;
  const bgL = 0.96 - cNorm * 0.035;
  const surfL = bgL - 0.04;
  const textC = Math.min(0.04, cNorm * 0.05);
  const accentC = cNorm < 0.08 ? 0.15 : 0.14 + cNorm * 0.07;

  const background = oklchToHex({ L: bgL, C: bgC, h });
  const surface = oklchToHex({ L: surfL, C: surfC, h });
  const text = oklchToHex({ L: 0.23, C: textC, h });
  const accent = oklchToHex({ L: 0.52, C: accentC, h });
  return { background, surface, text, accent };
}

/**
 * Generates a full perceptual theme palette with guaranteed elevation hierarchy
 * and WCAG AA text/semantic contrast ratios.
 */
export function buildThemePalette(config = {}, systemPrefersDark = true) {
  const mode = config.mode || 'dark';
  const preset = PRESETS[config.presetId] || PRESETS.obsidian;
  const rawColors = {
    ...preset.colors,
    ...(config.colors || {}),
  };

  // Determine whether the theme is active and whether target polarity is dark
  const baseBgLch = rgbToOklch(rawColors.background) || { L: 0.18, C: 0.015, h: 250 };
  const configuredIsDark = mode === 'dark' ? true : mode === 'light' ? false : preset.isDark;

  if (mode === 'auto' && !systemPrefersDark && configuredIsDark) {
    // In Auto mode when macOS is in Light Mode and a dark preset is selected,
    // suspend dark remapping so the page stays naturally light until sunset/dark mode.
    return {
      active: false,
      isDark: false,
      mode,
      presetId: config.presetId || preset.id,
      reason: 'auto-system-light',
      tokens: null,
    };
  }

  const isDark = mode === 'dark' ? true : mode === 'light' ? false : Boolean(systemPrefersDark);

  const adj = {
    ...DEFAULT_ADJUSTMENTS,
    ...(config.adjustments || {}),
  };
  const contrast = clamp(Number(adj.contrast) || 1.0, 0.7, 1.4);
  const brightness = clamp(Number(adj.brightness) || 1.0, 0.7, 1.3);
  const imageDim = clamp(Number(adj.imageDim ?? 0.1), 0, 0.5);

  // Normalize base background & surface to match target polarity if user flipped dark <-> light
  let bgRgb = parseColor(rawColors.background) || parseColor(preset.colors.background);
  let surfRgb = parseColor(rawColors.surface) || parseColor(preset.colors.surface);
  let textRgb = parseColor(rawColors.text) || parseColor(preset.colors.text);
  let accentRgb = parseColor(rawColors.accent) || parseColor(preset.colors.accent);

  let bgLch = rgbToOklch(bgRgb);
  let surfLch = rgbToOklch(surfRgb);
  let textLch = rgbToOklch(textRgb);
  const accentLch = rgbToOklch(accentRgb);

  if (isDark && bgLch.L > 0.45) {
    // Flip a light custom color cleanly into a dark counterpart preserving hue
    bgLch = { ...bgLch, L: clamp(1 - bgLch.L + 0.12, 0.14, 0.24), C: Math.min(bgLch.C, 0.06) };
    surfLch = { ...surfLch, L: bgLch.L + 0.055, C: Math.min(surfLch.C, 0.07) };
    textLch = { ...textLch, L: 0.94, C: Math.min(textLch.C, 0.025) };
  } else if (!isDark && bgLch.L < 0.55) {
    bgLch = { ...bgLch, L: clamp(1 - bgLch.L + 0.08, 0.9, 0.97), C: Math.min(bgLch.C, 0.045) };
    surfLch = { ...surfLch, L: bgLch.L - 0.04, C: Math.min(surfLch.C, 0.055) };
    textLch = { ...textLch, L: 0.22, C: Math.min(textLch.C, 0.03) };
  }

  // Apply brightness adjustment smoothly in OKLCH lightness
  const brightnessDelta = (brightness - 1.0) * (isDark ? 0.14 : 0.09);
  const bg0L = isDark
    ? clamp(bgLch.L + brightnessDelta, 0.11, 0.30)
    : clamp(bgLch.L + brightnessDelta, 0.84, 0.985);

  // Elevation steps scale slightly with contrast
  const elevStep = (isDark ? 0.05 : -0.042) * clamp(0.85 + (contrast - 1) * 0.4, 0.72, 1.15);

  const bg0 = oklchToRgb({ L: bg0L, C: bgLch.C, h: bgLch.h });

  // Ensure bg1 is strictly separated from bg0 in the right elevation direction
  const desiredBg1L = isDark
    ? Math.max(bg0L + Math.abs(elevStep), clamp(surfLch.L + brightnessDelta, bg0L + 0.04, bg0L + 0.09))
    : Math.min(bg0L - Math.abs(elevStep), clamp(surfLch.L + brightnessDelta, bg0L - 0.08, bg0L - 0.03));

  const bg1 = oklchToRgb({ L: desiredBg1L, C: surfLch.C, h: surfLch.h });
  const bg2 = oklchToRgb({
    L: clamp(desiredBg1L + elevStep, isDark ? 0.18 : 0.72, isDark ? 0.44 : 0.95),
    C: surfLch.C * 1.05,
    h: surfLch.h,
  });
  const bg3 = oklchToRgb({
    L: clamp(desiredBg1L + elevStep * 1.9, isDark ? 0.23 : 0.65, isDark ? 0.52 : 0.92),
    C: surfLch.C * 1.1,
    h: surfLch.h,
  });

  // Borders with clean visibility
  const borderSubtle = oklchToRgb({
    L: isDark ? clamp(bg0L + 0.13 * contrast, 0.24, 0.42) : clamp(bg0L - 0.12 * contrast, 0.68, 0.86),
    C: Math.min(surfLch.C * 1.1, 0.03),
    h: surfLch.h,
  });
  const borderStrong = oklchToRgb({
    L: isDark ? clamp(bg0L + 0.23 * contrast, 0.34, 0.56) : clamp(bg0L - 0.24 * contrast, 0.52, 0.74),
    C: Math.min(surfLch.C * 1.2, 0.04),
    h: surfLch.h,
  });

  // Contrast targets scaled by contrast slider (always >= 4.5 for AA compliance!)
  const primaryMinContrast = clamp(7.0 * contrast, 5.5, 13.5);
  const secondaryMinContrast = clamp(5.0 * contrast, 4.6, 8.5);
  const mutedMinContrast = clamp(4.5 * Math.max(1, contrast * 0.95), 4.5, 6.5);

  // Enforce text contrast against both bg0 and bg1 (the card surface)
  const ensureAgainstSurfaces = (candidate, minRatio) => {
    let adjusted = ensureContrast(candidate, bg0, minRatio);
    if (contrastRatio(adjusted, bg1) < minRatio) {
      adjusted = ensureContrast(adjusted, bg1, minRatio);
    }
    return adjusted;
  };

  const baseTextCandidate = oklchToRgb({
    L: isDark ? clamp(textLch.L, 0.86, 0.97) : clamp(textLch.L, 0.14, 0.30),
    C: Math.min(textLch.C, 0.03),
    h: textLch.h,
  });

  const textPrimary = ensureAgainstSurfaces(baseTextCandidate, primaryMinContrast);
  const textSecondary = ensureAgainstSurfaces(mixColors(textPrimary, bg1, 0.24), secondaryMinContrast);
  const textMuted = ensureAgainstSurfaces(mixColors(textPrimary, bg1, 0.38), mutedMinContrast);

  // Accent & links
  const accent = ensureAgainstSurfaces(
    oklchToRgb({
      L: isDark ? clamp(accentLch.L, 0.64, 0.84) : clamp(accentLch.L, 0.38, 0.58),
      C: clamp(accentLch.C, 0.08, 0.22),
      h: accentLch.h,
    }),
    4.5
  );
  const accentHover = shiftOklch(accent, { dL: isDark ? 0.07 : -0.07 });
  const accentSoft = { ...accent, a: isDark ? 0.18 : 0.14 };

  // Compute readable text color on solid accent buttons (prefer dark ink on bright gold/cyan, light ink on deep accents)
  const darkInk = parseColor('#101216');
  const lightInk = parseColor('#ffffff');
  const accentText =
    contrastRatio(darkInk, accent) >= contrastRatio(lightInk, accent)
      ? ensureContrast(darkInk, accent, 4.5, { direction: 'darker' })
      : ensureContrast(lightInk, accent, 4.5, { direction: 'lighter' });

  // Links: follow accent hue if vibrant, or crisp sky-blue on neutral themes
  const linkBase =
    accentLch.C >= 0.06
      ? accent
      : oklchToRgb({ L: isDark ? 0.76 : 0.48, C: 0.14, h: 245 });
  const link = ensureAgainstSurfaces(linkBase, 4.8);
  const linkHover = ensureAgainstSurfaces(shiftOklch(link, { dL: isDark ? 0.08 : -0.08 }), 4.8);

  // Semantic tokens: hue-preserved and AA contrast-verified against bg0 & bg1
  const semanticL = isDark ? 0.74 : 0.45;
  const success = ensureAgainstSurfaces(oklchToRgb({ L: semanticL, C: 0.15, h: 148 }), 4.6);
  const warning = ensureAgainstSurfaces(oklchToRgb({ L: isDark ? 0.80 : 0.50, C: 0.15, h: 78 }), 4.6);
  const danger = ensureAgainstSurfaces(oklchToRgb({ L: isDark ? 0.69 : 0.48, C: 0.18, h: 24 }), 4.6);
  const info = ensureAgainstSurfaces(oklchToRgb({ L: semanticL, C: 0.14, h: 235 }), 4.6);
  const starGold = ensureAgainstSurfaces(oklchToRgb({ L: isDark ? 0.81 : 0.54, C: 0.165, h: 72 }), 4.5);

  const tokens = {
    bg0: rgbToHex(bg0),
    bg1: rgbToHex(bg1),
    bg2: rgbToHex(bg2),
    bg3: rgbToHex(bg3),
    borderSubtle: rgbToHex(borderSubtle),
    borderStrong: rgbToHex(borderStrong),
    textPrimary: rgbToHex(textPrimary),
    textSecondary: rgbToHex(textSecondary),
    textMuted: rgbToHex(textMuted),
    accent: rgbToHex(accent),
    accentHover: rgbToHex(accentHover),
    accentSoft: `rgba(${Math.round(accentSoft.r)}, ${Math.round(accentSoft.g)}, ${Math.round(accentSoft.b)}, ${accentSoft.a})`,
    accentText: rgbToHex(accentText),
    link: rgbToHex(link),
    linkHover: rgbToHex(linkHover),
    success: rgbToHex(success),
    warning: rgbToHex(warning),
    danger: rgbToHex(danger),
    info: rgbToHex(info),
    starGold: rgbToHex(starGold),
    // Soft matte surface behind white-background product cutouts (never harsh #fff in dark mode)
    productFrameBg: isDark
      ? rgbToHex(oklchToRgb({ L: clamp(0.91 - imageDim * 0.28, 0.76, 0.93), C: 0.008, h: surfLch.h }))
      : '#ffffff',
  };

  return {
    active: true,
    isDark,
    mode,
    presetId: config.presetId || preset.id,
    adjustments: {
      contrast,
      brightness,
      imageDim,
      preserveWhiteProductCards: Boolean(adj.preserveWhiteProductCards),
    },
    tokens,
    // Pre-parsed RGB cache for fast DOM remapping
    rgb: {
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
      link,
      success,
      warning,
      danger,
      info,
    },
  };
}
