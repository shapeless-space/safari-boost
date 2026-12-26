/**
 * Smart color remapping engine: maps computed CSS backgrounds, text, borders,
 * neutral gradients, and shadows into a target perceptual theme palette while
 * preserving semantic hues, WCAG AA contrast, and media/image fidelity.
 */

import {
  clamp,
  classifySemanticColor,
  contrastRatio,
  ensureContrast,
  mixColors,
  oklchToRgb,
  parseColor,
  rgbToCss,
  rgbToOklch,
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

/**
 * Returns true if an element is media/raster content that must NEVER be
 * color-inverted or have its image data altered.
 */
export function isProtectedMediaElement(element, computedStyle) {
  if (!element) return false;
  const tag = String(element.tagName || '').toUpperCase();
  if (MEDIA_TAGS.has(tag)) return true;
  if (computedStyle && typeof computedStyle.backgroundImage === 'string') {
    if (/url\s*\(/i.test(computedStyle.backgroundImage)) {
      return true;
    }
  }
  return false;
}

/**
 * Remaps a computed CSS background color into the target theme's elevation
 * hierarchy (neutral surfaces) or dark-compatible chromatic tone (badges/buttons).
 * Returns null if the background should stay untouched (e.g. transparent).
 */
export function remapBackgroundColor(cssColor, palette, options = {}) {
  if (!palette || !palette.active) return null;
  const parsed = parseColor(cssColor);
  if (!parsed || parsed.a <= 0.01) return null;

  const lch = rgbToOklch(parsed);
  if (!lch) return null;

  const semantic = classifySemanticColor(lch);
  const { rgb, isDark } = palette;

  if (isDark) {
    // Neutral / near-neutral surfaces
    if (semantic === 'neutral' || lch.C < 0.045) {
      // Light neutral backgrounds -> monotonic elevation mapping (bg0..bg3)
      // Calibrated in OKLCH lightness where #fff=1.0, #f5f5f5=0.970, #e5e7eb=0.928, #ccc=0.845
      if (lch.L >= 0.988) return applyAlpha(rgb.bg0, parsed.a);
      if (lch.L >= 0.945) return applyAlpha(rgb.bg1, parsed.a);
      if (lch.L >= 0.86) return applyAlpha(rgb.bg2, parsed.a);
      if (lch.L >= 0.65) return applyAlpha(rgb.bg3, parsed.a);

      // Mid-gray surfaces -> gently map into elevated dark surface
      if (lch.L >= 0.42) {
        const mapped = mixColors(rgb.bg2, rgb.bg3, clamp((lch.L - 0.42) / 0.23, 0, 1));
        return applyAlpha(mapped, parsed.a);
      }

      // Already dark surfaces (e.g., Amazon's dark navy #131921 navbar):
      // subtly harmonize hue with target palette without crushing contrast
      const targetBgLch = rgbToOklch(rgb.bg1);
      const harmonized = oklchToRgb({
        L: clamp(lch.L * 0.92 + 0.03, 0.12, 0.32),
        C: Math.min(lch.C, 0.04),
        h: lch.C < 0.015 ? targetBgLch.h : lch.h,
        a: parsed.a,
      });
      return rgbToCss(harmonized);
    }

    // Chromatic backgrounds (buttons, deals, warning banners, Amazon gold CTAs, Prime badges)
    // Very bright pastel tints (e.g., #e7f4f5, #fff8e1, #fce8e6) -> deep rich tinted surface
    if (lch.L >= 0.78) {
      const tintedDark = oklchToRgb({
        L: clamp(0.24 + (1 - lch.L) * 0.25, 0.21, 0.32),
        C: clamp(lch.C * 0.85, 0.04, 0.11),
        h: lch.h,
        a: parsed.a,
      });
      return rgbToCss(tintedDark);
    }

    // Medium-bright saturated badges/buttons (e.g. Amazon yellow #ffd814 or orange #ff9900):
    // Keep recognizable brand/semantic color, just prevent neon glare if overly bright
    if (options.isInteractiveControl) {
      const controlled = oklchToRgb({
        L: clamp(lch.L, 0.34, 0.78),
        C: clamp(lch.C, 0.06, 0.18),
        h: lch.h,
        a: parsed.a,
      });
      return rgbToCss(controlled);
    }

    const richDark = oklchToRgb({
      L: clamp(lch.L * 0.55 + 0.12, 0.22, 0.50),
      C: clamp(lch.C * 0.9, 0.05, 0.16),
      h: lch.h,
      a: parsed.a,
    });
    return rgbToCss(richDark);
  }

  // Light theme mode (e.g. Warm Paper or tinted light Boost)
  if (semantic === 'neutral' || lch.C < 0.04) {
    if (lch.L >= 0.988) return applyAlpha(rgb.bg0, parsed.a);
    if (lch.L >= 0.945) return applyAlpha(rgb.bg1, parsed.a);
    if (lch.L >= 0.85) return applyAlpha(rgb.bg2, parsed.a);
    // Keep intentionally dark navbars/footers dark in light theme
    if (lch.L < 0.35) return null;
    return applyAlpha(rgb.bg3, parsed.a);
  }

  // Softly warm/tint very bright pastel surfaces in light mode
  if (lch.L >= 0.9) {
    return applyAlpha(mixColors(parsed, rgb.bg1, 0.45), parsed.a);
  }
  return null;
}

/**
 * Remaps a foreground text color against its effective (post-remapped) background,
 * preserving semantic hues (success/warning/danger/info/links) and enforcing WCAG AA (>= 4.5:1).
 */
export function remapTextColor(cssColor, effectiveBgCss, palette, options = {}) {
  if (!palette || !palette.active) return null;
  const parsed = parseColor(cssColor);
  if (!parsed || parsed.a <= 0.01) return null;

  const effectiveBg = parseColor(effectiveBgCss) || palette.rgb.bg0;
  const bgLch = rgbToOklch(effectiveBg);
  const lch = rgbToOklch(parsed);
  const semantic = classifySemanticColor(lch);
  const minContrast = options.isLargeText ? 3.2 : 4.5;

  // If element sits on a light surface (e.g., bright CTA button or light mode), pick dark ink if needed
  const bgIsDark = bgLch.L < 0.52;

  // Links: use theme's cohesive link color when standard blue/neutral
  if (options.isLink && (semantic === 'info' || semantic === 'neutral')) {
    const linkTarget = ensureContrast(palette.rgb.link, effectiveBg, minContrast);
    return applyAlpha(linkTarget, parsed.a);
  }

  // Neutral text -> map onto primary/secondary/muted hierarchy with strict AA enforcement
  if (semantic === 'neutral') {
    let baseTarget;
    if (bgIsDark) {
      // Original dark text on white page (L < 0.30) -> primary text
      // Original medium gray text (0.30..0.55) -> secondary text
      // Original light/muted gray text (> 0.55) -> muted text (still >= 4.5:1!)
      if (lch.L <= 0.32 || lch.L >= 0.85) {
        baseTarget = palette.rgb.textPrimary;
      } else if (lch.L <= 0.52) {
        baseTarget = palette.rgb.textSecondary;
      } else {
        baseTarget = palette.rgb.textMuted;
      }
    } else {
      // On light surface (either light theme or bright accent button)
      if (!palette.isDark) {
        if (lch.L <= 0.35) baseTarget = palette.rgb.textPrimary;
        else if (lch.L <= 0.55) baseTarget = palette.rgb.textSecondary;
        else baseTarget = palette.rgb.textMuted;
      } else {
        // Dark ink on a bright button/badge inside dark mode
        baseTarget = parseColor('#111318');
      }
    }

    const ensured = ensureContrast(baseTarget, effectiveBg, minContrast);
    return applyAlpha(ensured, parsed.a);
  }

  // Chromatic semantic text (green "In Stock", red "-30%" deal, amber stars, blue info)
  // Preserve original hue while calibrating lightness/chroma for AA contrast on effectiveBg!
  const semanticTarget = oklchToRgb({
    L: bgIsDark ? clamp(Math.max(lch.L, 0.72), 0.66, 0.86) : clamp(Math.min(lch.L, 0.46), 0.28, 0.52),
    C: clamp(lch.C, 0.09, 0.20),
    h: lch.h,
    a: parsed.a,
  });

  const ensuredSemantic = ensureContrast(semanticTarget, effectiveBg, minContrast);
  return applyAlpha(ensuredSemantic, parsed.a);
}

/**
 * Remaps border colors to keep subtle separation without harsh white/black seams.
 */
export function remapBorderColor(cssColor, effectiveBgCss, palette) {
  if (!palette || !palette.active) return null;
  const parsed = parseColor(cssColor);
  if (!parsed || parsed.a <= 0.01) return null;

  const lch = rgbToOklch(parsed);
  const semantic = classifySemanticColor(lch);

  if (semantic === 'neutral') {
    const borderRgb = lch.L > 0.72 ? palette.rgb.borderSubtle : palette.rgb.borderStrong;
    return applyAlpha(borderRgb, parsed.a);
  }

  const effectiveBg = parseColor(effectiveBgCss) || palette.rgb.bg0;
  const bgIsDark = rgbToOklch(effectiveBg).L < 0.52;
  const adjusted = oklchToRgb({
    L: bgIsDark ? clamp(Math.max(lch.L, 0.58), 0.52, 0.78) : clamp(Math.min(lch.L, 0.52), 0.35, 0.60),
    C: clamp(lch.C, 0.07, 0.18),
    h: lch.h,
    a: parsed.a,
  });
  return rgbToCss(ensureContrast(adjusted, effectiveBg, 3.0));
}

/**
 * Safely remaps light neutral CSS gradients (e.g. `linear-gradient(#fff, #f3f3f3)`)
 * while NEVER modifying `url(...)` background images.
 */
export function remapBackgroundImage(cssBgImage, palette) {
  if (!palette || !palette.active || !cssBgImage || cssBgImage === 'none') return null;
  if (/url\s*\(/i.test(cssBgImage)) return null;
  if (!/gradient\s*\(/i.test(cssBgImage)) return null;

  // Replace concrete color tokens inside gradients when they are light neutral stops
  const colorTokenRe = /#[0-9a-f]{3,8}\b|rgba?\([^)]+\)|hsla?\([^)]+\)/gi;
  let changed = false;
  const replaced = cssBgImage.replace(colorTokenRe, (match) => {
    const parsed = parseColor(match);
    if (!parsed || parsed.a <= 0.01) return match;
    const lch = rgbToOklch(parsed);
    if (lch && (lch.C < 0.045 || (palette.isDark && lch.L > 0.75))) {
      const mapped = remapBackgroundColor(match, palette);
      if (mapped) {
        changed = true;
        return mapped;
      }
    }
    return match;
  });

  return changed ? replaced : null;
}

/**
 * Softens harsh white/gray box shadows in dark mode.
 */
export function remapBoxShadow(cssBoxShadow, palette) {
  if (!palette || !palette.active || !palette.isDark) return null;
  if (!cssBoxShadow || cssBoxShadow === 'none') return null;

  const colorTokenRe = /#[0-9a-f]{3,8}\b|rgba?\([^)]+\)/gi;
  let changed = false;
  const replaced = cssBoxShadow.replace(colorTokenRe, (match) => {
    const parsed = parseColor(match);
    if (!parsed) return match;
    const lch = rgbToOklch(parsed);
    // Bright white inset highlights on white pages look jarring in dark mode
    if (lch && lch.L > 0.72 && lch.C < 0.05) {
      changed = true;
      return `rgba(0, 0, 0, ${Number(clamp(parsed.a * 0.45, 0.12, 0.45).toFixed(2))})`;
    }
    return match;
  });

  return changed ? replaced : null;
}

function applyAlpha(rgb, alpha) {
  return rgbToCss({ r: rgb.r, g: rgb.g, b: rgb.b, a: alpha });
}
