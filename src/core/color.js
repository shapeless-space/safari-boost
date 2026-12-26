/**
 * Perceptual color math utilities: CSS parsing, sRGB <-> OKLCH conversions,
 * sRGB gamut clamping, WCAG 2.1 contrast calculation, and contrast enforcement.
 */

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

function normalizeHue(h) {
  if (!Number.isFinite(h)) return 0;
  let res = h % 360;
  if (res < 0) res += 360;
  return res;
}

function parseAlpha(token) {
  if (token == null || token === '') return 1;
  const trimmed = token.trim();
  if (trimmed.endsWith('%')) {
    const n = parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(n) ? clamp(n / 100, 0, 1) : 1;
  }
  const n = parseFloat(trimmed);
  return Number.isFinite(n) ? clamp(n, 0, 1) : 1;
}

function parseRgbChannel(token) {
  const trimmed = token.trim();
  if (trimmed.endsWith('%')) {
    const n = parseFloat(trimmed.slice(0, -1));
    return Number.isFinite(n) ? clamp((n / 100) * 255, 0, 255) : NaN;
  }
  const n = parseFloat(trimmed);
  return Number.isFinite(n) ? clamp(n, 0, 255) : NaN;
}

function parseAngle(token) {
  const trimmed = token.trim().toLowerCase();
  if (trimmed.endsWith('deg')) return normalizeHue(parseFloat(trimmed));
  if (trimmed.endsWith('rad')) return normalizeHue((parseFloat(trimmed) * 180) / Math.PI);
  if (trimmed.endsWith('turn')) return normalizeHue(parseFloat(trimmed) * 360);
  if (trimmed.endsWith('grad')) return normalizeHue(parseFloat(trimmed) * 0.9);
  const n = parseFloat(trimmed);
  return Number.isFinite(n) ? normalizeHue(n) : NaN;
}

function hslToRgb(h, s, l, a = 1) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = normalizeHue(h) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  let r1 = 0, g1 = 0, b1 = 0;
  if (hp >= 0 && hp < 1) [r1, g1, b1] = [c, x, 0];
  else if (hp < 2) [r1, g1, b1] = [x, c, 0];
  else if (hp < 3) [r1, g1, b1] = [0, c, x];
  else if (hp < 4) [r1, g1, b1] = [0, x, c];
  else if (hp < 5) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  const m = l - c / 2;
  return {
    r: clamp((r1 + m) * 255, 0, 255),
    g: clamp((g1 + m) * 255, 0, 255),
    b: clamp((b1 + m) * 255, 0, 255),
    a: clamp(a, 0, 1),
  };
}

/**
 * Parse a CSS color string into `{ r, g, b, a }` (r,g,b in 0..255; a in 0..1).
 * Returns null if the string cannot be parsed as a concrete color.
 */
export function parseColor(input) {
  if (!input) return null;
  if (typeof input === 'object' && typeof input.r === 'number') {
    return {
      r: clamp(input.r, 0, 255),
      g: clamp(input.g, 0, 255),
      b: clamp(input.b, 0, 255),
      a: input.a == null ? 1 : clamp(input.a, 0, 1),
    };
  }
  if (typeof input !== 'string') return null;
  const raw = input.trim().toLowerCase();
  if (!raw || raw === 'none' || raw === 'inherit' || raw === 'initial' || raw === 'unset' || raw === 'currentcolor') {
    return null;
  }

  if (Object.prototype.hasOwnProperty.call(NAMED_COLORS, raw)) {
    const [r, g, b, a] = NAMED_COLORS[raw];
    return { r, g, b, a };
  }

  if (raw.startsWith('#')) {
    const hex = raw.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = parseInt(hex[0] + hex[0], 16);
      const g = parseInt(hex[1] + hex[1], 16);
      const b = parseInt(hex[2] + hex[2], 16);
      const a = hex.length === 4 ? parseInt(hex[3] + hex[3], 16) / 255 : 1;
      if ([r, g, b, a].some(Number.isNaN)) return null;
      return { r, g, b, a };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1;
      if ([r, g, b, a].some(Number.isNaN)) return null;
      return { r, g, b, a };
    }
    return null;
  }

  const fnMatch = raw.match(/^(rgba?|hsla?|oklch)\(([^)]+)\)$/);
  if (!fnMatch) return null;
  const fn = fnMatch[1];
  const body = fnMatch[2].trim();

  // Split either by commas or CSS Color 4 whitespace + optional `/ alpha`
  let parts;
  let alphaToken = null;
  if (body.includes(',')) {
    parts = body.split(',').map((s) => s.trim());
    if (parts.length === 4) alphaToken = parts[3];
  } else {
    const slashSplit = body.split('/');
    parts = slashSplit[0].trim().split(/\s+/);
    if (slashSplit.length > 1) alphaToken = slashSplit[1].trim();
  }

  if (parts.length < 3) return null;
  const a = parseAlpha(alphaToken);

  if (fn === 'rgb' || fn === 'rgba') {
    const r = parseRgbChannel(parts[0]);
    const g = parseRgbChannel(parts[1]);
    const b = parseRgbChannel(parts[2]);
    if ([r, g, b].some(Number.isNaN)) return null;
    return { r, g, b, a };
  }

  if (fn === 'hsl' || fn === 'hsla') {
    const h = parseAngle(parts[0]);
    const s = parseFloat(parts[1]) / 100;
    const l = parseFloat(parts[2]) / 100;
    if ([h, s, l].some(Number.isNaN)) return null;
    return hslToRgb(h, clamp(s, 0, 1), clamp(l, 0, 1), a);
  }

  if (fn === 'oklch') {
    const lToken = parts[0].trim();
    const L = lToken.endsWith('%') ? parseFloat(lToken) / 100 : parseFloat(lToken);
    const C = parseFloat(parts[1]);
    const h = parseAngle(parts[2]);
    if ([L, C, h].some(Number.isNaN)) return null;
    return oklchToRgb({ L: clamp(L, 0, 1), C: Math.max(0, C), h, a });
  }

  return null;
}

export function rgbToHex(rgb, includeAlpha = false) {
  const c = parseColor(rgb);
  if (!c) return '#000000';
  const r = Math.round(clamp(c.r, 0, 255)).toString(16).padStart(2, '0');
  const g = Math.round(clamp(c.g, 0, 255)).toString(16).padStart(2, '0');
  const b = Math.round(clamp(c.b, 0, 255)).toString(16).padStart(2, '0');
  if (includeAlpha && c.a < 0.999) {
    const a = Math.round(clamp(c.a, 0, 1) * 255).toString(16).padStart(2, '0');
    return `#${r}${g}${b}${a}`;
  }
  return `#${r}${g}${b}`;
}

export function rgbToCss(rgb) {
  const c = parseColor(rgb);
  if (!c) return 'transparent';
  if (c.a <= 0.001) return 'transparent';
  if (c.a >= 0.999) return rgbToHex(c, false);
  const r = Math.round(clamp(c.r, 0, 255));
  const g = Math.round(clamp(c.g, 0, 255));
  const b = Math.round(clamp(c.b, 0, 255));
  const a = Number(clamp(c.a, 0, 1).toFixed(3));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

export function srgbChannelToLinear(c255) {
  const c = clamp(c255 / 255, 0, 1);
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function linearChannelToSrgb(lin) {
  const c = clamp(lin, 0, 1);
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return clamp(s * 255, 0, 255);
}

/**
 * Exact Björn Ottosson sRGB -> Oklab -> OKLCH conversion.
 */
export function rgbToOklch(input) {
  const c = parseColor(input);
  if (!c) return null;
  const r = srgbChannelToLinear(c.r);
  const g = srgbChannelToLinear(c.g);
  const b = srgbChannelToLinear(c.b);

  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

  const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
  const aVal = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
  const bVal = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;

  const C = Math.hypot(aVal, bVal);
  const h = C < 1e-6 ? 0 : normalizeHue((Math.atan2(bVal, aVal) * 180) / Math.PI);

  return {
    L: clamp(L, 0, 1),
    C: Math.max(0, C),
    h,
    a: c.a,
  };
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

  const r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const b = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
  return { r, g, b };
}

function isInLinearSrgbGamut({ r, g, b }) {
  const eps = 1e-5;
  return r >= -eps && r <= 1 + eps && g >= -eps && g <= 1 + eps && b >= -eps && b <= 1 + eps;
}

/**
 * Convert OKLCH to sRGB `{ r, g, b, a }` with binary-search chroma reduction
 * to stay cleanly within sRGB gamut without distorting hue or lightness.
 */
export function oklchToRgb({ L, C, h, a = 1 }) {
  const clampedL = clamp(L, 0, 1);
  const clampedC = Math.max(0, C);
  const normH = normalizeHue(h);

  if (clampedL <= 0.0001) return { r: 0, g: 0, b: 0, a: clamp(a, 0, 1) };
  if (clampedL >= 0.9999) return { r: 255, g: 255, b: 255, a: clamp(a, 0, 1) };

  let lin = oklchToLinearRgbRaw(clampedL, clampedC, normH);
  if (!isInLinearSrgbGamut(lin)) {
    let low = 0;
    let high = clampedC;
    for (let i = 0; i < 18; i++) {
      const mid = (low + high) / 2;
      const test = oklchToLinearRgbRaw(clampedL, mid, normH);
      if (isInLinearSrgbGamut(test)) {
        low = mid;
        lin = test;
      } else {
        high = mid;
      }
    }
    lin = oklchToLinearRgbRaw(clampedL, low, normH);
  }

  return {
    r: linearChannelToSrgb(lin.r),
    g: linearChannelToSrgb(lin.g),
    b: linearChannelToSrgb(lin.b),
    a: clamp(a, 0, 1),
  };
}

export function oklchToHex(oklch) {
  return rgbToHex(oklchToRgb(oklch));
}

export function compositeOver(fgInput, bgInput) {
  const fg = parseColor(fgInput);
  const bg = parseColor(bgInput) || { r: 0, g: 0, b: 0, a: 1 };
  if (!fg) return bg;
  const a = fg.a;
  if (a >= 0.999) return { r: fg.r, g: fg.g, b: fg.b, a: 1 };
  const inv = 1 - a;
  return {
    r: fg.r * a + bg.r * inv,
    g: fg.g * a + bg.g * inv,
    b: fg.b * a + bg.b * inv,
    a: a + bg.a * inv,
  };
}

/**
 * WCAG 2.1 relative luminance in [0, 1].
 */
export function relativeLuminance(input) {
  const c = parseColor(input);
  if (!c) return 0;
  const R = srgbChannelToLinear(c.r);
  const G = srgbChannelToLinear(c.g);
  const B = srgbChannelToLinear(c.b);
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

/**
 * WCAG 2.1 contrast ratio in [1, 21]. Handles translucent foregrounds via compositing.
 */
export function contrastRatio(fgInput, bgInput) {
  const bg = parseColor(bgInput) || { r: 255, g: 255, b: 255, a: 1 };
  const fgRaw = parseColor(fgInput);
  if (!fgRaw) return 1;
  const fg = fgRaw.a < 0.999 ? compositeOver(fgRaw, bg) : fgRaw;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Adjusts foreground OKLCH lightness (preserving hue and keeping chroma within gamut)
 * so that contrast against `bg` meets at least `minRatio` (default 4.5 for WCAG AA).
 */
export function ensureContrast(fgInput, bgInput, minRatio = 4.5, options = {}) {
  const fg = parseColor(fgInput);
  const bg = parseColor(bgInput);
  if (!fg || !bg) return fg || { r: 255, g: 255, b: 255, a: 1 };

  const currentRatio = contrastRatio(fg, bg);
  if (currentRatio >= minRatio) return fg;

  const fgLch = rgbToOklch(fg);
  const bgLum = relativeLuminance(bg);
  const bgLch = rgbToOklch(bg);

  // Prefer going lighter on dark backgrounds and darker on light backgrounds
  const preferLighter =
    options.direction === 'lighter'
      ? true
      : options.direction === 'darker'
        ? false
        : bgLum < 0.179;

  const searchDirection = (goLighter, chromaScale = 1) => {
    const targetC = fgLch.C * chromaScale;
    const extremeL = goLighter ? 1.0 : 0.0;
    const extremeRgb = oklchToRgb({ L: extremeL, C: targetC, h: fgLch.h, a: fg.a });
    const extremeContrast = contrastRatio(extremeRgb, bg);
    if (extremeContrast < minRatio) {
      return { rgb: extremeRgb, contrast: extremeContrast, met: false };
    }

    let lo = goLighter ? Math.max(fgLch.L, bgLch.L) : 0;
    let hi = goLighter ? 1 : Math.min(fgLch.L, bgLch.L);
    let bestRgb = extremeRgb;

    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) / 2;
      const cand = oklchToRgb({ L: mid, C: targetC, h: fgLch.h, a: fg.a });
      const ratio = contrastRatio(cand, bg);
      if (ratio >= minRatio) {
        bestRgb = cand;
        if (goLighter) hi = mid;
        else lo = mid;
      } else {
        if (goLighter) lo = mid;
        else hi = mid;
      }
    }
    return { rgb: bestRgb, contrast: contrastRatio(bestRgb, bg), met: true };
  };

  // Try preferred direction first
  const primary = searchDirection(preferLighter, 1);
  if (primary.met) return primary.rgb;

  // Try reducing chroma slightly in preferred direction if gamut-limited near poles
  const softened = searchDirection(preferLighter, 0.5);
  if (softened.met) return softened.rgb;

  // Try opposite direction (e.g. mid-tone background where opposite pole has higher contrast)
  const secondary = searchDirection(!preferLighter, 1);
  if (secondary.met) return secondary.rgb;

  const neutralPreferred = searchDirection(preferLighter, 0);
  const neutralSecondary = searchDirection(!preferLighter, 0);

  const candidates = [primary, softened, secondary, neutralPreferred, neutralSecondary];
  candidates.sort((a, b) => b.contrast - a.contrast);
  return candidates[0].rgb;
}

/**
 * Semantic hue classification in OKLCH space.
 */
export function classifySemanticColor(input) {
  const lch = input && typeof input.L === 'number' ? input : rgbToOklch(input);
  if (!lch) return 'neutral';
  if (lch.C < 0.032) return 'neutral';
  const h = normalizeHue(lch.h);
  if (h >= 348 || h < 36) return 'danger';
  if (h >= 36 && h < 110) return 'warning';
  if (h >= 110 && h < 175) return 'success';
  if (h >= 175 && h < 272) return 'info';
  return 'accent';
}

export function shiftOklch(input, mods = {}) {
  const lch = rgbToOklch(input);
  if (!lch) return { r: 0, g: 0, b: 0, a: 1 };
  return oklchToRgb({
    L: mods.L != null ? clamp(mods.L, 0, 1) : clamp(lch.L + (mods.dL || 0), 0, 1),
    C: mods.C != null ? Math.max(0, mods.C) : Math.max(0, lch.C + (mods.dC || 0)),
    h: mods.h != null ? normalizeHue(mods.h) : normalizeHue(lch.h + (mods.dh || 0)),
    a: mods.a != null ? clamp(mods.a, 0, 1) : lch.a,
  });
}

export function mixColors(c1Input, c2Input, t = 0.5) {
  const a = rgbToOklch(c1Input);
  const b = rgbToOklch(c2Input);
  if (!a) return parseColor(c2Input);
  if (!b) return parseColor(c1Input);
  const k = clamp(t, 0, 1);
  // Shortest-arc hue interpolation
  let dh = b.h - a.h;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  const h = a.C < 0.005 ? b.h : b.C < 0.005 ? a.h : normalizeHue(a.h + dh * k);
  return oklchToRgb({
    L: a.L + (b.L - a.L) * k,
    C: a.C + (b.C - a.C) * k,
    h,
    a: a.a + (b.a - a.a) * k,
  });
}
