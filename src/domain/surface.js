/**
 * Pure SurfaceDecision ADT and perceptual remapping rules for page elements.
 * Zero DOM dependencies — returns tagged verdicts interpreted by `dom-interpreter`.
 */

import { defineAdt, match } from '../foundation/adt.js';
import { isOk } from '../foundation/result.js';
import {
  Color,
  clamp,
  classifyColor,
  compositeOver,
  contrastRatio,
  ensureContrast,
  formatCss,
  mixColors,
  parseCssColor,
  toOklch,
  toRgba,
  withAlpha,
} from './color.js';

const MEDIA_TAGS = new Set([
  'IMG',
  'PICTURE',
  'VIDEO',
  'CANVAS',
  'IFRAME',
  'OBJECT',
  'EMBED',
  'SOURCE',
  'AUDIO',
]);

const COLOR_TOKEN_RE = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|color)\([^)]+\)/gi;

const DARKENING_BLEND_MODES = new Set(['multiply', 'darken', 'color-burn', 'plus-darker']);

export const SurfaceDecision = defineAdt('SurfaceDecision', {
  Preserve: () => ({}),
  Transparent: () => ({}),
  RemapSolid: (color) => ({ color, css: formatCss(color) }),
  RemapGradient: (css) => ({ css }),
  RemapShadow: (css) => ({ css }),
  RemapBlendMode: (value) => ({ value }),
});

export function isProtectedMedia(tagName, backgroundImage) {
  if (MEDIA_TAGS.has(String(tagName || '').toUpperCase())) return true;
  if (typeof backgroundImage === 'string' && /url\s*\(/i.test(backgroundImage)) return true;
  return false;
}

const lightnessOf = (css) => toOklch(parseCssColor(css).value).L;

// Source lightness of the grays that sites use for page, panel and raised surfaces
const PAGE_L = 1;
const PANEL_L = lightnessOf('#f5f5f5');
const RAISED_L = lightnessOf('#e5e7eb');
const DARK_PIVOT_L = 0.5;

/** Continuous piecewise mapping of source lightness through `[lightness, color]` stops, lightest first. */
function toneCurve(L, stops) {
  const next = stops.findIndex(([stopL]) => L >= stopL);
  if (next === 0) return stops[0][1];
  if (next < 0) return stops[stops.length - 1][1];
  const [fromL, from] = stops[next - 1];
  const [toL, to] = stops[next];
  return mixColors(from, to, (fromL - L) / (fromL - toL));
}

/**
 * Light source surfaces invert into raised dark ones, so every step of gray stays distinct.
 * Sources that are already dark stay dark: below the pivot the curve falls towards near-black.
 */
function darkNeutralTone(L, { bg0, bg1, bg2, bg3 }) {
  const top = toOklch(bg3);
  return toneCurve(L, [
    [PAGE_L, bg0],
    [PANEL_L, bg1],
    [RAISED_L, bg2],
    [DARK_PIVOT_L, Color.Oklch(top.L + 0.06, top.C, top.h)],
    [0, Color.Oklch(0.12, top.C * 0.5, top.h)],
  ]);
}

function decideDarkBackground(rgba, lch, category, theme, isInteractive) {
  const { colors } = theme;
  const isNeutralLike = category._tag === 'Neutral' || lch.C < 0.045;

  if (isNeutralLike) {
    return SurfaceDecision.RemapSolid(withAlpha(darkNeutralTone(lch.L, colors), rgba.a));
  }

  if (lch.L >= 0.78) {
    return SurfaceDecision.RemapSolid(
      toRgba(Color.Oklch(clamp(0.24 + (1 - lch.L) * 0.25, 0.21, 0.32), clamp(lch.C * 0.85, 0.04, 0.11), lch.h, rgba.a))
    );
  }

  if (isInteractive) {
    return SurfaceDecision.RemapSolid(
      toRgba(Color.Oklch(clamp(lch.L, 0.34, 0.78), clamp(lch.C, 0.06, 0.18), lch.h, rgba.a))
    );
  }

  // Vivid mid-tone semantic badges (e.g. #cc0c39 red deal pills, green/blue status pills):
  // keep them vibrant and readable with white text instead of crushing into muddy dark maroon
  if (lch.L >= 0.35 && lch.L <= 0.65 && lch.C >= 0.11) {
    return SurfaceDecision.RemapSolid(
      toRgba(Color.Oklch(clamp(lch.L, 0.45, 0.60), clamp(lch.C, 0.11, 0.21), lch.h, rgba.a))
    );
  }

  return SurfaceDecision.RemapSolid(
    toRgba(Color.Oklch(clamp(lch.L * 0.55 + 0.12, 0.22, 0.50), clamp(lch.C * 0.9, 0.05, 0.16), lch.h, rgba.a))
  );
}

function decideLightBackground(rgba, lch, category, theme) {
  const { colors } = theme;
  if (category._tag === 'Neutral' || lch.C < 0.04) {
    if (lch.L < 0.35) return SurfaceDecision.Preserve();
    const tone = toneCurve(lch.L, [
      [PAGE_L, colors.bg0],
      [PANEL_L, colors.bg1],
      [RAISED_L, colors.bg2],
      [0.65, colors.bg3],
      [0.35, Color.Oklch(0.35, 0, 0)],
    ]);
    return SurfaceDecision.RemapSolid(withAlpha(tone, rgba.a));
  }
  if (lch.L >= 0.9) {
    return SurfaceDecision.RemapSolid(withAlpha(mixColors(rgba, colors.bg1, 0.45), rgba.a));
  }
  return SurfaceDecision.Preserve();
}

export function decideBackground(cssColor, theme, options = {}) {
  const parsed = parseCssColor(cssColor);
  if (!isOk(parsed) || parsed.value.a <= 0.01) {
    return SurfaceDecision.Transparent();
  }
  const rgba = parsed.value;
  const lch = toOklch(rgba);
  const category = classifyColor(rgba);
  return theme.isDark
    ? decideDarkBackground(rgba, lch, category, theme, Boolean(options.isInteractive))
    : decideLightBackground(rgba, lch, category, theme);
}

/**
 * Keeps the source text's translucency when it can meet `minRatio` once composited,
 * otherwise falls back to opaque ink.
 */
function legibleInk(color, alpha, bg, minRatio) {
  const translucent = ensureContrast(withAlpha(color, alpha), bg, minRatio);
  return contrastRatio(translucent, bg) >= minRatio ? translucent : ensureContrast(withAlpha(color, 1), bg, minRatio);
}

export function decideText(cssColor, effectiveBgColor, theme, options = {}) {
  const parsed = parseCssColor(cssColor);
  if (!isOk(parsed) || parsed.value.a <= 0.01) {
    return SurfaceDecision.Transparent();
  }

  const rgba = parsed.value;
  const lch = toOklch(rgba);
  const category = classifyColor(rgba);
  const bg = effectiveBgColor || theme.colors.bg0;
  const bgIsDark = toOklch(bg).L < 0.52;
  const minContrast = options.isLargeText ? 3.2 : 4.5;

  if (options.isLink && (category._tag === 'Info' || category._tag === 'Neutral')) {
    return SurfaceDecision.RemapSolid(legibleInk(theme.colors.link, rgba.a, bg, minContrast));
  }

  return match(category, {
    Neutral: () => {
      let base;
      if (bgIsDark) {
        base =
          lch.L <= 0.32 || lch.L >= 0.85
            ? theme.colors.textPrimary
            : lch.L <= 0.52
              ? theme.colors.textSecondary
              : theme.colors.textMuted;
      } else if (!theme.isDark) {
        base =
          lch.L <= 0.35
            ? theme.colors.textPrimary
            : lch.L <= 0.55
              ? theme.colors.textSecondary
              : theme.colors.textMuted;
      } else {
        base = Color.Rgba(17, 19, 24, 1);
      }
      return SurfaceDecision.RemapSolid(legibleInk(base, rgba.a, bg, minContrast));
    },
    _: () => {
      const target = toRgba(
        Color.Oklch(
          bgIsDark ? clamp(Math.max(lch.L, 0.72), 0.66, 0.86) : clamp(Math.min(lch.L, 0.46), 0.28, 0.52),
          clamp(lch.C, 0.09, 0.20),
          lch.h,
          rgba.a
        )
      );
      return SurfaceDecision.RemapSolid(legibleInk(target, rgba.a, bg, minContrast));
    },
  });
}

// Lightness between two lost paints of one drawing, so that shades stay apart once both are remapped
const SHADE_STEP_L = 0.09;

/**
 * SVG fill or stroke. Legible paint is kept; paint lost against the backdrop is remapped like text,
 * unless that would merge it with another paint (`artworkPaints`) of the same drawing. Several lost
 * paints step down from light to dark. Paint in the text color (`textColor`) keeps the painted text
 * color, so the others step down from there.
 */
export function decideVectorPaint(cssPaint, effectiveBgColor, theme, artworkPaints = [], textColor = null) {
  const parsed = parseCssColor(cssPaint);
  if (!isOk(parsed) || parsed.value.a <= 0.01) return SurfaceDecision.Preserve();
  const bg = effectiveBgColor || theme.colors.bg0;
  if (contrastRatio(parsed.value, bg) >= 3) return SurfaceDecision.Preserve();
  const inkOf = (paint) => decideText(paint, bg, theme, { isLargeText: true }).color;
  const others = artworkPaints
    .filter((paint) => paint !== cssPaint)
    .map((css) => ({ css, parsed: parseCssColor(css) }))
    .filter((other) => isOk(other.parsed) && other.parsed.value.a > 0.01)
    .map((other) => ({ css: other.css, rgba: other.parsed.value }));
  const isLost = ({ rgba }) => contrastRatio(rgba, bg) < 3;
  const lostShades = others.filter((other) => isLost(other) && contrastRatio(other.rgba, parsed.value) >= 1.1);

  let color = inkOf(cssPaint);
  if (lostShades.length > 0 && cssPaint !== textColor) {
    // Text tiers give a mid gray less light than black, so every shade steps down from one shared top
    const ink = toOklch(color);
    const usesTextColor = lostShades.some(({ css }) => css === textColor);
    const topL = usesTextColor
      ? toOklch(inkOf(textColor)).L
      : Math.max(ink.L, ...lostShades.map(({ css }) => toOklch(inkOf(css)).L));
    const sourceL = toOklch(parsed.value).L;
    const aheadCount = lostShades.filter(({ css, rgba }) => css === textColor || toOklch(rgba).L > sourceL).length;
    const shade = toRgba(Color.Oklch(Math.max(topL - aheadCount * SHADE_STEP_L, 0), ink.C, ink.h, color.a));
    color = ensureContrast(shade, bg, 3);
  }
  const merges = others.some((other) => !isLost(other) && contrastRatio(color, other.rgba) < 1.5);
  return merges ? SurfaceDecision.Preserve() : SurfaceDecision.RemapSolid(color);
}

export function decideBorder(cssColor, effectiveBgColor, theme) {
  const parsed = parseCssColor(cssColor);
  if (!isOk(parsed) || parsed.value.a <= 0.01) {
    return SurfaceDecision.Transparent();
  }
  const rgba = parsed.value;
  const lch = toOklch(rgba);
  const category = classifyColor(rgba);
  const bg = effectiveBgColor || theme.colors.bg0;

  return match(category, {
    Neutral: () =>
      SurfaceDecision.RemapSolid(
        withAlpha(lch.L > 0.72 ? theme.colors.borderSubtle : theme.colors.borderStrong, rgba.a)
      ),
    _: () => {
      const bgIsDark = toOklch(bg).L < 0.52;
      const adjusted = toRgba(
        Color.Oklch(
          bgIsDark ? clamp(Math.max(lch.L, 0.58), 0.52, 0.78) : clamp(Math.min(lch.L, 0.52), 0.35, 0.60),
          clamp(lch.C, 0.07, 0.18),
          lch.h,
          rgba.a
        )
      );
      return SurfaceDecision.RemapSolid(ensureContrast(adjusted, bg, 3.0));
    },
  });
}

export function decideBackgroundImage(cssBgImage, theme) {
  if (!cssBgImage || cssBgImage === 'none') return SurfaceDecision.Preserve();
  if (/url\s*\(/i.test(cssBgImage)) return SurfaceDecision.Preserve();
  if (!/gradient\s*\(/i.test(cssBgImage)) return SurfaceDecision.Preserve();

  let changed = false;
  const replaced = cssBgImage.replace(COLOR_TOKEN_RE, (token) => {
    const parsed = parseCssColor(token);
    if (!isOk(parsed) || parsed.value.a <= 0.01) return token;
    const lch = toOklch(parsed.value);
    if (lch.C < 0.045 || (theme.isDark && lch.L > 0.75)) {
      const decision = decideBackground(token, theme);
      if (decision._tag === 'RemapSolid') {
        changed = true;
        return decision.css;
      }
    }
    return token;
  });

  return changed ? SurfaceDecision.RemapGradient(replaced) : SurfaceDecision.Preserve();
}

/**
 * Average opaque color of a CSS gradient over `baseColor`, used as the backdrop for text contrast.
 * Returns `baseColor` when the value carries no parseable gradient stops.
 */
export function gradientBackdrop(cssBgImage, baseColor) {
  if (!cssBgImage || /url\s*\(/i.test(cssBgImage) || !/gradient\s*\(/i.test(cssBgImage)) return baseColor;
  const stops = (cssBgImage.match(COLOR_TOKEN_RE) || [])
    .map(parseCssColor)
    .filter(isOk)
    .map(({ value }) => compositeOver(value, baseColor));
  if (stops.length === 0) return baseColor;
  const mean = (channel) => stops.reduce((sum, stop) => sum + stop[channel], 0) / stops.length;
  return Color.Rgba(mean('r'), mean('g'), mean('b'), 1);
}

export function decideBoxShadow(cssBoxShadow, theme) {
  if (!theme.isDark || !cssBoxShadow || cssBoxShadow === 'none') {
    return SurfaceDecision.Preserve();
  }
  let changed = false;
  const replaced = cssBoxShadow.replace(COLOR_TOKEN_RE, (token) => {
    const parsed = parseCssColor(token);
    if (!isOk(parsed)) return token;
    const lch = toOklch(parsed.value);
    if (lch.L > 0.72 && lch.C < 0.05) {
      changed = true;
      return `rgba(0, 0, 0, ${Number(clamp(parsed.value.a * 0.45, 0.12, 0.45).toFixed(2))})`;
    }
    return token;
  });

  return changed ? SurfaceDecision.RemapShadow(replaced) : SurfaceDecision.Preserve();
}

/**
 * Neutralizes darkening blend modes (`multiply`, `darken`, `color-burn`, `plus-darker`)
 * whenever an element sits over a dark effective background so photos and badges never black out.
 */
export function decideBlendMode(cssMixBlendMode, effectiveBgColor, theme) {
  if (!theme || !theme.isDark) return SurfaceDecision.Preserve();
  const mode = String(cssMixBlendMode || 'normal').trim().toLowerCase();
  if (!DARKENING_BLEND_MODES.has(mode)) return SurfaceDecision.Preserve();
  const bg = effectiveBgColor || theme.colors.bg0;
  return toOklch(bg).L < 0.52 ? SurfaceDecision.RemapBlendMode('normal') : SurfaceDecision.Preserve();
}
