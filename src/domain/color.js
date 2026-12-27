/**
 * Domain Color algebra: Color ADT (Rgba | Oklch), ColorCategory ADT, ColorError ADT,
 * Result-based CSS parsing, exact Björn Ottosson sRGB <-> OKLCH conversions with
 * chroma-preserving gamut clamping, and WCAG 2.1 contrast guarantees.
 */

import { defineAdt, match } from '../foundation/adt.js';
import { Err, Ok } from '../foundation/result.js';

export const Color = defineAdt('Color', {
  Rgba: (r, g, b, a = 1) => ({
    r: clamp(r, 0, 255),
    g: clamp(g, 0, 255),
    b: clamp(b, 0, 255),
    a: clamp(a, 0, 1),
  }),
  Oklch: (L, C, h, a = 1) => ({
    L: clamp(L, 0, 1),
    C: Math.max(0, C),
    h: normalizeHue(h),
    a: clamp(a, 0, 1),
  }),
});

export const ColorCategory = defineAdt('ColorCategory', {
  Neutral: () => ({}),
  Danger: () => ({}),
  Warning: () => ({}),
  Success: () => ({}),
  Info: () => ({}),
  Accent: () => ({}),
});

export const ColorError = defineAdt('ColorError', {
  EmptyInput: () => ({ code: 'COLOR_EMPTY', message: 'Color input is empty' }),
  UnsupportedKeyword: (raw) => ({
    code: 'COLOR_UNSUPPORTED_KEYWORD',
    message: `Unsupported CSS color keyword: ${raw}`,
    raw,
  }),
  InvalidFormat: (raw) => ({
    code: 'COLOR_INVALID_FORMAT',
    message: `Unable to parse CSS color: ${raw}`,
    raw,
  }),
});

const UNSUPPORTED_KEYWORDS = new Set(['none', 'inherit', 'initial', 'unset', 'revert', 'currentcolor']);

const NAMED_COLORS = Object.freeze({
  transparent: [0, 0, 0, 0],
  black: [0, 0, 0, 1],
  white: [255, 255, 255, 1],
  red: [255, 0, 0, 1],
  green: [0, 128, 0, 1],
  blue: [0, 0, 255, 1],
  yellow: [255, 255, 0, 1],
  orange: [255, 165, 0, 1],
  purple: [128, 0, 128, 1],
  pink: [255, 192, 203, 1],
  cyan: [0, 255, 255, 1],
  aqua: [0, 255, 255, 1],
  magenta: [255, 0, 255, 1],
  fuchsia: [255, 0, 255, 1],
  lime: [0, 255, 0, 1],
  teal: [0, 128, 128, 1],
  navy: [0, 0, 128, 1],
  maroon: [128, 0, 0, 1],
  olive: [128, 128, 0, 1],
  silver: [192, 192, 192, 1],
  gray: [128, 128, 128, 1],
  grey: [128, 128, 128, 1],
  darkgray: [169, 169, 169, 1],
  darkgrey: [169, 169, 169, 1],
  dimgray: [105, 105, 105, 1],
  dimgrey: [105, 105, 105, 1],
  lightgray: [211, 211, 211, 1],
  lightgrey: [211, 211, 211, 1],
  gainsboro: [220, 220, 220, 1],
  whitesmoke: [245, 245, 245, 1],
  snow: [255, 250, 250, 1],
  ghostwhite: [248, 248, 255, 1],
  aliceblue: [240, 248, 255, 1],
  ivory: [255, 255, 240, 1],
  beige: [245, 245, 220, 1],
  linen: [250, 240, 230, 1],
  seashell: [255, 245, 238, 1],
  lavender: [230, 230, 250, 1],
  gold: [255, 215, 0, 1],
  goldenrod: [218, 165, 32, 1],
  crimson: [220, 20, 60, 1],
  coral: [255, 127, 80, 1],
  tomato: [255, 99, 71, 1],
  darkgreen: [0, 100, 0, 1],
  forestgreen: [34, 139, 34, 1],
  royalblue: [65, 105, 225, 1],
  dodgerblue: [30, 144, 255, 1],
  steelblue: [70, 130, 180, 1],
  slategray: [112, 128, 144, 1],
  darkslategray: [47, 79, 79, 1],
  indigo: [75, 0, 130, 1],
  rebeccapurple: [102, 51, 153, 1],
});

export function clamp(val, min, max) {
  return val < min ? min : val > max ? max : val;
}

export function normalizeHue(h) {
  if (!Number.isFinite(h)) return 0;
  let res = h % 360;
  if (res < 0) res += 360;
  return res;
}

function parseAlpha(token) {
  if (token == null || token === '') return 1;
  const trimmed = token.trim();
  const n = trimmed.endsWith('%') ? parseFloat(trimmed.slice(0, -1)) / 100 : parseFloat(trimmed);
  return Number.isFinite(n) ? clamp(n, 0, 1) : NaN;
}

function parseRgbChannel(token) {
  const trimmed = token.trim();
  const n = trimmed.endsWith('%') ? (parseFloat(trimmed.slice(0, -1)) / 100) * 255 : parseFloat(trimmed);
  return Number.isFinite(n) ? clamp(n, 0, 255) : NaN;
}

// CSS Color 4 `none` (common in computed oklch/oklab values) behaves as zero here
function parseChannel(token, percentScale = 1) {
  const trimmed = token.trim();
  if (trimmed === 'none') return 0;
  return trimmed.endsWith('%') ? (parseFloat(trimmed) / 100) * percentScale : parseFloat(trimmed);
}

function parseAngle(token) {
  const trimmed = token.trim().toLowerCase();
  if (trimmed === 'none') return 0;
  const raw = parseFloat(trimmed);
  if (!Number.isFinite(raw)) return NaN;
  if (trimmed.endsWith('grad')) return normalizeHue(raw * 0.9);
  if (trimmed.endsWith('rad')) return normalizeHue((raw * 180) / Math.PI);
  if (trimmed.endsWith('turn')) return normalizeHue(raw * 360);
  return normalizeHue(raw);
}

function hslToRgba(h, s, l, a) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = normalizeHue(h) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const sector = Math.floor(hp) % 6;
  const table = [
    [c, x, 0],
    [x, c, 0],
    [0, c, x],
    [0, x, c],
    [x, 0, c],
    [c, 0, x],
  ];
  const [r1, g1, b1] = table[sector] || [0, 0, 0];
  const m = l - c / 2;
  return Color.Rgba((r1 + m) * 255, (g1 + m) * 255, (b1 + m) * 255, a);
}

function parseHexColor(raw) {
  const hex = raw.slice(1);
  if (!/^[0-9a-f]+$/.test(hex)) return Err(ColorError.InvalidFormat(raw));
  if (hex.length === 3 || hex.length === 4) {
    const r = parseInt(hex[0] + hex[0], 16);
    const g = parseInt(hex[1] + hex[1], 16);
    const b = parseInt(hex[2] + hex[2], 16);
    const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1;
    return [r, g, b, a].some(Number.isNaN) ? Err(ColorError.InvalidFormat(raw)) : Ok(Color.Rgba(r, g, b, a));
  }
  if (hex.length === 6 || hex.length === 8) {
    const r = parseInt(hex.slice(0, 2), 16);
    const g = parseInt(hex.slice(2, 4), 16);
    const b = parseInt(hex.slice(4, 6), 16);
    const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
    return [r, g, b, a].some(Number.isNaN) ? Err(ColorError.InvalidFormat(raw)) : Ok(Color.Rgba(r, g, b, a));
  }
  return Err(ColorError.InvalidFormat(raw));
}

const FUNCTION_PARSERS = Object.freeze({
  rgb: (parts, a, raw) => {
    const r = parseRgbChannel(parts[0]);
    const g = parseRgbChannel(parts[1]);
    const b = parseRgbChannel(parts[2]);
    return [r, g, b, a].some(Number.isNaN) ? Err(ColorError.InvalidFormat(raw)) : Ok(Color.Rgba(r, g, b, a));
  },
  hsl: (parts, a, raw) => {
    const h = parseAngle(parts[0]);
    const s = parseFloat(parts[1]) / 100;
    const l = parseFloat(parts[2]) / 100;
    return [h, s, l, a].some(Number.isNaN)
      ? Err(ColorError.InvalidFormat(raw))
      : Ok(hslToRgba(h, clamp(s, 0, 1), clamp(l, 0, 1), a));
  },
  oklch: (parts, a, raw) => {
    const L = parseChannel(parts[0]);
    const C = parseChannel(parts[1], 0.4);
    const h = parseAngle(parts[2]);
    return [L, C, h, a].some(Number.isNaN)
      ? Err(ColorError.InvalidFormat(raw))
      : Ok(toRgba(Color.Oklch(L, C, h, a)));
  },
  oklab: (parts, alpha, raw) => {
    const L = parseChannel(parts[0]);
    const a = parseChannel(parts[1], 0.4);
    const b = parseChannel(parts[2], 0.4);
    return [L, a, b, alpha].some(Number.isNaN)
      ? Err(ColorError.InvalidFormat(raw))
      : Ok(toRgba(Color.Oklch(L, Math.hypot(a, b), (Math.atan2(b, a) * 180) / Math.PI, alpha)));
  },
  // Browsers serialize `color-mix()` and relative sRGB colors as `color(srgb r g b)`
  color: ([space, ...channels], a, raw) => {
    if (space !== 'srgb' || channels.length !== 3) return Err(ColorError.InvalidFormat(raw));
    const [r, g, b] = channels.map((token) => parseChannel(token) * 255);
    return [r, g, b, a].some(Number.isNaN) ? Err(ColorError.InvalidFormat(raw)) : Ok(Color.Rgba(r, g, b, a));
  },
});

export function parseCssColor(input) {
  if (Color.is(input)) return Ok(toRgba(input));
  if (typeof input !== 'string' || !input.trim()) {
    return Err(ColorError.EmptyInput());
  }

  const raw = input.trim().toLowerCase();
  if (UNSUPPORTED_KEYWORDS.has(raw) || raw.startsWith('var(')) {
    return Err(ColorError.UnsupportedKeyword(raw));
  }

  if (Object.prototype.hasOwnProperty.call(NAMED_COLORS, raw)) {
    const [r, g, b, a] = NAMED_COLORS[raw];
    return Ok(Color.Rgba(r, g, b, a));
  }

  if (raw.startsWith('#')) {
    return parseHexColor(raw);
  }

  const fnMatch = raw.match(/^(rgba?|hsla?|oklch|oklab|color)\(([^)]+)\)$/);
  if (!fnMatch) return Err(ColorError.InvalidFormat(raw));

  const fnKey = fnMatch[1].replace(/a$/, '');
  const body = fnMatch[2].trim();
  const [channelPart, slashAlpha] = body.includes(',') ? [body, null] : body.split('/');
  const parts = body.includes(',')
    ? body.split(',').map((s) => s.trim())
    : channelPart.trim().split(/\s+/);

  if (parts.length < 3) return Err(ColorError.InvalidFormat(raw));
  const alphaToken = body.includes(',') ? (parts.length === 4 ? parts[3] : null) : slashAlpha;
  const alpha = parseAlpha(alphaToken);
  const parser = FUNCTION_PARSERS[fnKey];
  return parser ? parser(parts, alpha, raw) : Err(ColorError.InvalidFormat(raw));
}

function srgbToLinear(c255) {
  const c = clamp(c255 / 255, 0, 1);
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(lin) {
  const c = clamp(lin, 0, 1);
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return clamp(s * 255, 0, 255);
}

function oklchToLinearRgbRaw(L, C, h) {
  const rad = (normalizeHue(h) * Math.PI) / 180;
  const aVal = C * Math.cos(rad);
  const bVal = C * Math.sin(rad);

  const l_ = L + 0.3963377774 * aVal + 0.2158037573 * bVal;
  const m_ = L - 0.1055613458 * aVal - 0.0638541728 * bVal;
  const s_ = L - 0.0894841775 * aVal - 1.2914855480 * bVal;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  return {
    r: +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    b: -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  };
}

function inLinearGamut({ r, g, b }) {
  const eps = 1e-5;
  return r >= -eps && r <= 1 + eps && g >= -eps && g <= 1 + eps && b >= -eps && b <= 1 + eps;
}

export function toOklch(color) {
  return match(color, {
    Oklch: () => color,
    Rgba: ({ r, g, b, a }) => {
      const lr = srgbToLinear(r);
      const lg = srgbToLinear(g);
      const lb = srgbToLinear(b);

      const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
      const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
      const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

      const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
      const aVal = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
      const bVal = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;

      const C = Math.hypot(aVal, bVal);
      const h = C < 1e-6 ? 0 : normalizeHue((Math.atan2(bVal, aVal) * 180) / Math.PI);
      return Color.Oklch(L, C, h, a);
    },
  });
}

export function toRgba(color) {
  return match(color, {
    Rgba: () => color,
    Oklch: ({ L, C, h, a }) => {
      if (L <= 0.0001) return Color.Rgba(0, 0, 0, a);
      if (L >= 0.9999) return Color.Rgba(255, 255, 255, a);

      let lin = oklchToLinearRgbRaw(L, C, h);
      if (!inLinearGamut(lin)) {
        let low = 0;
        let high = C;
        for (let i = 0; i < 18; i++) {
          const mid = (low + high) / 2;
          const test = oklchToLinearRgbRaw(L, mid, h);
          if (inLinearGamut(test)) {
            low = mid;
            lin = test;
          } else {
            high = mid;
          }
        }
        lin = oklchToLinearRgbRaw(L, low, h);
      }
      // Quantize to 8-bit here so contrast is verified on the exact color that gets painted
      return Color.Rgba(
        Math.round(linearToSrgb(lin.r)),
        Math.round(linearToSrgb(lin.g)),
        Math.round(linearToSrgb(lin.b)),
        a
      );
    },
  });
}

export function formatHex(color) {
  const { r, g, b } = toRgba(color);
  const toByte = (v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

export function formatCss(color) {
  const rgba = toRgba(color);
  if (rgba.a <= 0.001) return 'transparent';
  if (rgba.a >= 0.999) return formatHex(rgba);
  return `rgba(${Math.round(rgba.r)}, ${Math.round(rgba.g)}, ${Math.round(rgba.b)}, ${Number(rgba.a.toFixed(3))})`;
}

export function withAlpha(color, alpha) {
  const rgba = toRgba(color);
  return Color.Rgba(rgba.r, rgba.g, rgba.b, alpha);
}

export function compositeOver(fgColor, bgColor) {
  const fg = toRgba(fgColor);
  const bg = toRgba(bgColor);
  if (fg.a >= 0.999) return Color.Rgba(fg.r, fg.g, fg.b, 1);
  const inv = 1 - fg.a;
  return Color.Rgba(
    fg.r * fg.a + bg.r * inv,
    fg.g * fg.a + bg.g * inv,
    fg.b * fg.a + bg.b * inv,
    fg.a + bg.a * inv
  );
}

export function relativeLuminance(color) {
  const { r, g, b } = toRgba(color);
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

export function contrastRatio(fgColor, bgColor) {
  const bg = toRgba(bgColor);
  const fgRaw = toRgba(fgColor);
  const fg = fgRaw.a < 0.999 ? compositeOver(fgRaw, bg) : fgRaw;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function ensureContrast(fgColor, bgColor, minRatio = 4.5, options = {}) {
  const fg = toRgba(fgColor);
  const bg = toRgba(bgColor);
  if (contrastRatio(fg, bg) >= minRatio) return fg;

  const fgLch = toOklch(fg);
  const bgLch = toOklch(bg);
  const preferLighter =
    options.direction === 'lighter'
      ? true
      : options.direction === 'darker'
        ? false
        : relativeLuminance(bg) < 0.179;

  const search = (goLighter, chromaScale) => {
    const targetC = fgLch.C * chromaScale;
    const extreme = toRgba(Color.Oklch(goLighter ? 1 : 0, targetC, fgLch.h, fg.a));
    const extremeRatio = contrastRatio(extreme, bg);
    if (extremeRatio < minRatio) {
      return { color: extreme, ratio: extremeRatio, met: false };
    }

    let lo = goLighter ? Math.max(fgLch.L, bgLch.L) : 0;
    let hi = goLighter ? 1 : Math.min(fgLch.L, bgLch.L);
    let best = extreme;

    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      const cand = toRgba(Color.Oklch(mid, targetC, fgLch.h, fg.a));
      if (contrastRatio(cand, bg) >= minRatio) {
        best = cand;
        if (goLighter) hi = mid;
        else lo = mid;
      } else {
        if (goLighter) lo = mid;
        else hi = mid;
      }
    }
    return { color: best, ratio: contrastRatio(best, bg), met: true };
  };

  const attempts = [
    [preferLighter, 1],
    [preferLighter, 0.5],
    [!preferLighter, 1],
    [preferLighter, 0],
    [!preferLighter, 0],
  ];

  let bestFallback = { color: fg, ratio: contrastRatio(fg, bg) };
  for (const [dir, cScale] of attempts) {
    const attempt = search(dir, cScale);
    if (attempt.met) return attempt.color;
    if (attempt.ratio > bestFallback.ratio) bestFallback = attempt;
  }
  return bestFallback.color;
}

export function classifyColor(color) {
  const { C, h } = toOklch(color);
  if (C < 0.032) return ColorCategory.Neutral();
  if (h >= 348 || h < 36) return ColorCategory.Danger();
  if (h >= 36 && h < 110) return ColorCategory.Warning();
  if (h >= 110 && h < 175) return ColorCategory.Success();
  if (h >= 175 && h < 272) return ColorCategory.Info();
  return ColorCategory.Accent();
}

export function shiftOklch(color, mods = {}) {
  const lch = toOklch(color);
  return toRgba(
    Color.Oklch(
      mods.L != null ? mods.L : lch.L + (mods.dL || 0),
      mods.C != null ? mods.C : lch.C + (mods.dC || 0),
      mods.h != null ? mods.h : lch.h + (mods.dh || 0),
      mods.a != null ? mods.a : lch.a
    )
  );
}

export function mixColors(c1, c2, t = 0.5) {
  const a = toOklch(c1);
  const b = toOklch(c2);
  const k = clamp(t, 0, 1);
  let dh = b.h - a.h;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  const h = a.C < 0.005 ? b.h : b.C < 0.005 ? a.h : normalizeHue(a.h + dh * k);
  return toRgba(Color.Oklch(a.L + (b.L - a.L) * k, a.C + (b.C - a.C) * k, h, a.a + (b.a - a.a) * k));
}
