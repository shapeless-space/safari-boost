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

function decideDarkBackground(rgba, lch, category, theme, isInteractive) {
  const { colors } = theme;
  const isNeutralLike = category._tag === 'Neutral' || lch.C < 0.045;

  if (isNeutralLike) {
    // Calibrated in OKLCH lightness: #fff=1.0, #f5f5f5=0.970, #e5e7eb=0.928, #ccc=0.845
    if (lch.L >= 0.988) return SurfaceDecision.RemapSolid(withAlpha(colors.bg0, rgba.a));
    if (lch.L >= 0.945) return SurfaceDecision.RemapSolid(withAlpha(colors.bg1, rgba.a));
    if (lch.L >= 0.86) return SurfaceDecision.RemapSolid(withAlpha(colors.bg2, rgba.a));
    if (lch.L >= 0.65) return SurfaceDecision.RemapSolid(withAlpha(colors.bg3, rgba.a));
    if (lch.L >= 0.42) {
      const mixed = mixColors(colors.bg2, colors.bg3, clamp((lch.L - 0.42) / 0.23, 0, 1));
      return SurfaceDecision.RemapSolid(withAlpha(mixed, rgba.a));
    }
    const targetHue = toOklch(colors.bg1).h;
    const harmonized = toRgba(
      Color.Oklch(clamp(lch.L * 0.92 + 0.03, 0.12, 0.32), Math.min(lch.C, 0.04), lch.C < 0.015 ? targetHue : lch.h, rgba.a)
    );
    return SurfaceDecision.RemapSolid(harmonized);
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
    if (lch.L >= 0.988) return SurfaceDecision.RemapSolid(withAlpha(colors.bg0, rgba.a));
    if (lch.L >= 0.945) return SurfaceDecision.RemapSolid(withAlpha(colors.bg1, rgba.a));
    if (lch.L >= 0.85) return SurfaceDecision.RemapSolid(withAlpha(colors.bg2, rgba.a));
    if (lch.L < 0.35) return SurfaceDecision.Preserve();
    return SurfaceDecision.RemapSolid(withAlpha(colors.bg3, rgba.a));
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
