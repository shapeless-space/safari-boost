/* Built by Safari Boost build pipeline — do not edit directly */
(() => {
  "use strict";
  const __modules = Object.create(null);
  const __cache = Object.create(null);
  function __require(id) {
    if (__cache[id]) return __cache[id].exports;
    const m = (__cache[id] = { exports: {} });
    __modules[id](m, m.exports, __require);
    return m.exports;
  }
  __modules["content/index.js"] = function (module, exports, __require) {
/**
 * Content script entry point (runs at `document_start`).
 * Handles zero-FOUC early paint via sessionStorage fast-cache, async reconciliation
 * with `browser.storage.local`, `prefers-color-scheme` live auto-follow, and
 * 60fps live preview messages from the popup UI.
 */
const { STORAGE_KEY, sanitizeSiteConfig, sanitizeStorageState } = __require("core/config.js");
const { getRecommendedScopeKey, normalizeHostname, resolveSiteConfig } = __require("core/matching.js");
const { buildThemePalette } = __require("core/palette.js");
const { getSiteAdapter } = __require("sites/index.js");
const { createBoostEngine } = __require("content/dom-mapper.js");

const FAST_CACHE_KEY = '__safari_boost_fast_cache_v1__';

const ext = typeof globalThis.browser !== 'undefined'
  ? globalThis.browser
  : typeof globalThis.chrome !== 'undefined'
    ? globalThis.chrome
    : null;

function getSystemPrefersDark(win) {
  try {
    return Boolean(win.matchMedia && win.matchMedia('(prefers-color-scheme: dark)').matches);
  } catch {
    return true;
  }
}

function readFastCache(hostname) {
  try {
    const raw = window.sessionStorage.getItem(FAST_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.hostname !== hostname) return null;
    return parsed.config ? sanitizeSiteConfig(parsed.config) : null;
  } catch {
    return null;
  }
}

function writeFastCache(hostname, config) {
  try {
    if (!config || !config.enabled) {
      window.sessionStorage.removeItem(FAST_CACHE_KEY);
      return;
    }
    window.sessionStorage.setItem(
      FAST_CACHE_KEY,
      JSON.stringify({ hostname, config })
    );
  } catch {
    // Ignore storage quota or sandboxed iframe restrictions
  }
}

function bootstrap() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const hostname = normalizeHostname(window.location && window.location.hostname);
  if (!hostname) return;

  const siteAdapter = getSiteAdapter(hostname);
  const engine = createBoostEngine(document, window);

  let activeConfig = null;
  let activeSource = 'none';
  let activeScopeKey = getRecommendedScopeKey(hostname);
  let isPreviewing = false;

  const applyConfig = (config, { earlyOnly = false, persistCache = true } = {}) => {
    activeConfig = config;
    if (persistCache) writeFastCache(hostname, config);

    if (!config || !config.enabled) {
      engine.revert();
      return;
    }

    const palette = buildThemePalette(config, getSystemPrefersDark(window));
    if (!palette.active) {
      engine.revert();
      return;
    }

    if (earlyOnly && !document.body) {
      engine.applyEarlyStyles(palette, siteAdapter, config.customCss || '');
    } else {
      engine.apply(palette, siteAdapter, config.customCss || '');
    }
  };

  // 1. Zero-FOUC synchronous early paint before first frame
  const cachedConfig = readFastCache(hostname);
  if (cachedConfig && cachedConfig.enabled) {
    applyConfig(cachedConfig, { earlyOnly: true, persistCache: false });
  }

  // 2. Async reconcile with authoritative `browser.storage.local`
  const syncFromStorage = async () => {
    if (!ext || !ext.storage || !ext.storage.local) return;
    try {
      const result = await ext.storage.local.get(STORAGE_KEY);
      const state = sanitizeStorageState(result ? result[STORAGE_KEY] : null);
      const resolved = resolveSiteConfig(state, hostname);
      activeSource = resolved.source;
      activeScopeKey = resolved.matchedScopeKey || getRecommendedScopeKey(hostname);
      if (!isPreviewing) {
        applyConfig(resolved.config, { earlyOnly: !document.body, persistCache: true });
      }
    } catch {
      // Extension context may be invalidated during reload
    }
  };

  syncFromStorage();

  // Once DOM is ready, run full computed-style pass on body elements
  const onDomReady = () => {
    if (activeConfig && activeConfig.enabled) {
      applyConfig(activeConfig, { earlyOnly: false, persistCache: false });
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', onDomReady, { once: true });
  } else {
    onDomReady();
  }

  // 3. Follow macOS system prefers-color-scheme live when mode === 'auto'
  try {
    const mq = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
    if (mq) {
      const onSchemeChange = () => {
        if (activeConfig && activeConfig.enabled && activeConfig.mode === 'auto') {
          applyConfig(activeConfig, { earlyOnly: false, persistCache: false });
        }
      };
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', onSchemeChange);
      } else if (typeof mq.addListener === 'function') {
        mq.addListener(onSchemeChange);
      }
    }
  } catch {
    // Ignore matchMedia errors
  }

  // 4. Listen for storage changes from other tabs or popup saves
  if (ext && ext.storage && ext.storage.onChanged) {
    ext.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes[STORAGE_KEY]) return;
      isPreviewing = false;
      const state = sanitizeStorageState(changes[STORAGE_KEY].newValue);
      const resolved = resolveSiteConfig(state, hostname);
      activeSource = resolved.source;
      activeScopeKey = resolved.matchedScopeKey || getRecommendedScopeKey(hostname);
      applyConfig(resolved.config, { earlyOnly: false, persistCache: true });
    });
  }

  // 5. Listen for live popup messages (60fps preview, apply, reset, status)
  if (ext && ext.runtime && ext.runtime.onMessage) {
    ext.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message !== 'object') return false;

      if (message.type === 'PREVIEW_BOOST') {
        isPreviewing = true;
        const cfg = message.config ? sanitizeSiteConfig(message.config) : null;
        applyConfig(cfg, { earlyOnly: false, persistCache: false });
        sendResponse({ ok: true, active: engine.isActive() });
        return false;
      }

      if (message.type === 'APPLY_BOOST') {
        isPreviewing = false;
        const cfg = message.config ? sanitizeSiteConfig(message.config) : null;
        applyConfig(cfg, { earlyOnly: false, persistCache: true });
        sendResponse({ ok: true, active: engine.isActive() });
        return false;
      }

      if (message.type === 'RESET_BOOST') {
        isPreviewing = false;
        writeFastCache(hostname, null);
        engine.revert();
        activeConfig = null;
        sendResponse({ ok: true, active: false });
        return false;
      }

      if (message.type === 'GET_PAGE_STATUS') {
        sendResponse({
          ok: true,
          hostname,
          siteAdapterId: siteAdapter ? siteAdapter.id : null,
          siteAdapterName: siteAdapter ? siteAdapter.name : null,
          matchedScopeKey: activeScopeKey,
          source: activeSource,
          active: engine.isActive(),
          systemPrefersDark: getSystemPrefersDark(window),
        });
        return false;
      }

      return false;
    });
  }
}

bootstrap();

  };
  __modules["core/config.js"] = function (module, exports, __require) {
/**
 * Versioned storage schema, defaults, sanitization, and serialization helpers
 * for Safari Boost's `browser.storage.local` persistence.
 */
const { clamp, parseColor, rgbToHex } = __require("core/color.js");
const { DEFAULT_ADJUSTMENTS, PRESETS } = __require("core/palette.js");
const { getDomainFamilyKey, getRecommendedScopeKey, isAmazonHostname } = __require("core/matching.js");
const STORAGE_KEY = 'safariBoostState';
const SCHEMA_VERSION = 1;
function createSiteConfig(scopeKey, overrides = {}) {
  const isAmazonScope = scopeKey === 'amazon.*' || isAmazonHostname(scopeKey);
  const defaultPresetId = isAmazonScope ? 'amazon-amber' : 'obsidian';
  const preset = PRESETS[overrides.presetId] || PRESETS[defaultPresetId];

  const base = {
    scopeKey: scopeKey || '*',
    scopeType: scopeKey === '*' ? 'global' : scopeKey && scopeKey.includes('*') ? 'family' : 'host',
    enabled: false,
    mode: 'dark',
    presetId: preset.id,
    colors: { ...preset.colors },
    tint: { ...preset.tint },
    adjustments: {
      ...DEFAULT_ADJUSTMENTS,
      preserveWhiteProductCards: true,
    },
    customCss: '',
    updatedAt: Date.now(),
  };

  return sanitizeSiteConfig({
    ...base,
    ...overrides,
    colors: { ...base.colors, ...(overrides.colors || {}) },
    tint: { ...base.tint, ...(overrides.tint || {}) },
    adjustments: { ...base.adjustments, ...(overrides.adjustments || {}) },
  });
}
function sanitizeSiteConfig(raw = {}) {
  const preset = PRESETS[raw.presetId] || PRESETS.obsidian;
  const mode = raw.mode === 'light' || raw.mode === 'auto' || raw.mode === 'dark' ? raw.mode : 'dark';

  const cleanHex = (val, fallback) => {
    const parsed = parseColor(val);
    return parsed ? rgbToHex(parsed) : fallback;
  };

  const adj = raw.adjustments || {};
  const tint = raw.tint || {};

  return {
    scopeKey: typeof raw.scopeKey === 'string' && raw.scopeKey.trim() ? raw.scopeKey.trim().toLowerCase() : '*',
    scopeType:
      raw.scopeType === 'global' || raw.scopeType === 'family' || raw.scopeType === 'host'
        ? raw.scopeType
        : raw.scopeKey === '*'
          ? 'global'
          : typeof raw.scopeKey === 'string' && raw.scopeKey.includes('*')
            ? 'family'
            : 'host',
    enabled: Boolean(raw.enabled),
    mode,
    presetId: typeof raw.presetId === 'string' && (PRESETS[raw.presetId] || raw.presetId === 'custom')
      ? raw.presetId
      : preset.id,
    colors: {
      background: cleanHex(raw.colors && raw.colors.background, preset.colors.background),
      surface: cleanHex(raw.colors && raw.colors.surface, preset.colors.surface),
      text: cleanHex(raw.colors && raw.colors.text, preset.colors.text),
      accent: cleanHex(raw.colors && raw.colors.accent, preset.colors.accent),
    },
    tint: {
      hue: ((Number(tint.hue ?? preset.tint.hue) % 360) + 360) % 360,
      chroma: clamp(Number(tint.chroma ?? preset.tint.chroma) || 0, 0, 1),
      lightness: clamp(Number(tint.lightness ?? preset.tint.lightness) || 0.19, 0.1, 0.98),
    },
    adjustments: {
      contrast: clamp(Number(adj.contrast ?? DEFAULT_ADJUSTMENTS.contrast) || 1.0, 0.7, 1.4),
      brightness: clamp(Number(adj.brightness ?? DEFAULT_ADJUSTMENTS.brightness) || 1.0, 0.7, 1.3),
      imageDim: clamp(Number(adj.imageDim ?? DEFAULT_ADJUSTMENTS.imageDim) || 0, 0, 0.5),
      preserveWhiteProductCards:
        adj.preserveWhiteProductCards == null
          ? DEFAULT_ADJUSTMENTS.preserveWhiteProductCards
          : Boolean(adj.preserveWhiteProductCards),
    },
    customCss: typeof raw.customCss === 'string' ? raw.customCss.slice(0, 50000) : '',
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
  };
}
function createDefaultStorageState() {
  return {
    version: SCHEMA_VERSION,
    global: createSiteConfig('*', {
      scopeType: 'global',
      enabled: false,
      mode: 'dark',
      presetId: 'obsidian',
    }),
    sites: {
      // Pre-seed Amazon with a ready-to-use tailored configuration (enabled by default so Amazon shines immediately!)
      'amazon.*': createSiteConfig('amazon.*', {
        scopeType: 'family',
        enabled: true,
        mode: 'dark',
        presetId: 'amazon-amber',
      }),
    },
  };
}
function sanitizeStorageState(raw) {
  if (!raw || typeof raw !== 'object') {
    return createDefaultStorageState();
  }
  const defaults = createDefaultStorageState();
  const sites = {};
  if (raw.sites && typeof raw.sites === 'object') {
    for (const [key, val] of Object.entries(raw.sites)) {
      if (!key || !val || typeof val !== 'object') continue;
      const cleanKey = key.trim().toLowerCase();
      sites[cleanKey] = sanitizeSiteConfig({ ...val, scopeKey: cleanKey });
    }
  }
  return {
    version: SCHEMA_VERSION,
    global: sanitizeSiteConfig({ ...defaults.global, ...(raw.global || {}), scopeKey: '*', scopeType: 'global' }),
    sites,
  };
}
function getEditableSiteConfig(storageState, hostname, preferredScopeKey = null) {
  const scopeKey = preferredScopeKey || getRecommendedScopeKey(hostname);
  if (storageState && storageState.sites && storageState.sites[scopeKey]) {
    return sanitizeSiteConfig(storageState.sites[scopeKey]);
  }
  const familyKey = getDomainFamilyKey(hostname);
  if (!preferredScopeKey && familyKey && storageState && storageState.sites && storageState.sites[familyKey]) {
    return sanitizeSiteConfig(storageState.sites[familyKey]);
  }
  return createSiteConfig(scopeKey);
}

exports.createSiteConfig = createSiteConfig;
exports.sanitizeSiteConfig = sanitizeSiteConfig;
exports.createDefaultStorageState = createDefaultStorageState;
exports.sanitizeStorageState = sanitizeStorageState;
exports.getEditableSiteConfig = getEditableSiteConfig;
exports.STORAGE_KEY = STORAGE_KEY;
exports.SCHEMA_VERSION = SCHEMA_VERSION;

  };
  __modules["core/color.js"] = function (module, exports, __require) {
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
function clamp(val, min, max) {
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
function parseColor(input) {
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
function rgbToHex(rgb, includeAlpha = false) {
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
function rgbToCss(rgb) {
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
function srgbChannelToLinear(c255) {
  const c = clamp(c255 / 255, 0, 1);
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function linearChannelToSrgb(lin) {
  const c = clamp(lin, 0, 1);
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return clamp(s * 255, 0, 255);
}

/**
 * Exact Björn Ottosson sRGB -> Oklab -> OKLCH conversion.
 */
function rgbToOklch(input) {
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
function oklchToRgb({ L, C, h, a = 1 }) {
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
function oklchToHex(oklch) {
  return rgbToHex(oklchToRgb(oklch));
}
function compositeOver(fgInput, bgInput) {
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
function relativeLuminance(input) {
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
function contrastRatio(fgInput, bgInput) {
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
function ensureContrast(fgInput, bgInput, minRatio = 4.5, options = {}) {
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
function classifySemanticColor(input) {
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
function shiftOklch(input, mods = {}) {
  const lch = rgbToOklch(input);
  if (!lch) return { r: 0, g: 0, b: 0, a: 1 };
  return oklchToRgb({
    L: mods.L != null ? clamp(mods.L, 0, 1) : clamp(lch.L + (mods.dL || 0), 0, 1),
    C: mods.C != null ? Math.max(0, mods.C) : Math.max(0, lch.C + (mods.dC || 0)),
    h: mods.h != null ? normalizeHue(mods.h) : normalizeHue(lch.h + (mods.dh || 0)),
    a: mods.a != null ? clamp(mods.a, 0, 1) : lch.a,
  });
}
function mixColors(c1Input, c2Input, t = 0.5) {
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

exports.clamp = clamp;
exports.parseColor = parseColor;
exports.rgbToHex = rgbToHex;
exports.rgbToCss = rgbToCss;
exports.srgbChannelToLinear = srgbChannelToLinear;
exports.linearChannelToSrgb = linearChannelToSrgb;
exports.rgbToOklch = rgbToOklch;
exports.oklchToRgb = oklchToRgb;
exports.oklchToHex = oklchToHex;
exports.compositeOver = compositeOver;
exports.relativeLuminance = relativeLuminance;
exports.contrastRatio = contrastRatio;
exports.ensureContrast = ensureContrast;
exports.classifySemanticColor = classifySemanticColor;
exports.shiftOklch = shiftOklch;
exports.mixColors = mixColors;

  };
  __modules["core/palette.js"] = function (module, exports, __require) {
/**
 * Theme presets, Arc Boosts–style 2D tint derivation, and perceptual elevation
 * palette generation with guaranteed WCAG AA contrast across all tokens.
 */
const { clamp, contrastRatio, ensureContrast, mixColors, oklchToHex, oklchToRgb, parseColor, rgbToHex, rgbToOklch, shiftOklch } = __require("core/color.js");
const PRESETS = Object.freeze({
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
const PRESET_LIST = Object.freeze(Object.values(PRESETS));
const DEFAULT_ADJUSTMENTS = Object.freeze({
  contrast: 1.0,
  brightness: 1.0,
  imageDim: 0.1,
  preserveWhiteProductCards: true,
});

/**
 * Derives coherent `{ background, surface, text, accent }` colors from an
 * Arc Boosts–style 2D tint coordinate `{ hue (0..360), chroma (0..1 normalized), lightness? }`.
 */
function deriveColorsFromTint({ hue = 250, chroma = 0.25, isDark = true } = {}) {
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
function buildThemePalette(config = {}, systemPrefersDark = true) {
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

exports.deriveColorsFromTint = deriveColorsFromTint;
exports.buildThemePalette = buildThemePalette;
exports.PRESETS = PRESETS;
exports.PRESET_LIST = PRESET_LIST;
exports.DEFAULT_ADJUSTMENTS = DEFAULT_ADJUSTMENTS;

  };
  __modules["core/matching.js"] = function (module, exports, __require) {
/**
 * Hostname normalization, domain-family matching (e.g. amazon.*), and site config resolution.
 */
const AMAZON_TLDS = Object.freeze([
  'com',
  'co.uk',
  'de',
  'fr',
  'it',
  'es',
  'ca',
  'co.jp',
  'com.au',
  'in',
  'nl',
  'se',
  'pl',
  'com.mx',
  'com.br',
  'sg',
  'ae',
  'sa',
  'com.tr',
  'eg',
  'com.be',
  'ie',
  'co.za',
]);
function normalizeHostname(input) {
  if (!input || typeof input !== 'string') return '';
  let host = input.trim().toLowerCase();
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname.toLowerCase();
    } catch {
      return '';
    }
  }
  host = host.replace(/\.+$/, '');
  return host;
}
function isAmazonHostname(input) {
  const host = normalizeHostname(input);
  if (!host) return false;
  for (const tld of AMAZON_TLDS) {
    const suffix = `amazon.${tld}`;
    if (host === suffix || host.endsWith(`.${suffix}`)) {
      return true;
    }
  }
  return false;
}

/**
 * Returns the canonical domain-family key for known multi-TLD families (e.g. `amazon.*`),
 * or null if the hostname doesn't belong to a built-in domain family.
 */
function getDomainFamilyKey(input) {
  if (isAmazonHostname(input)) return 'amazon.*';
  return null;
}

/**
 * Strips leading `www.` to create a clean display/default host key when appropriate.
 */
function getCanonicalHostKey(input) {
  const host = normalizeHostname(input);
  if (!host) return '';
  return host.startsWith('www.') ? host.slice(4) : host;
}

/**
 * Returns the default recommended scope key for a hostname (e.g. `amazon.*` on Amazon).
 */
function getRecommendedScopeKey(input) {
  const family = getDomainFamilyKey(input);
  if (family) return family;
  return getCanonicalHostKey(input);
}

/**
 * Checks whether a hostname matches a saved scopeKey (`amazon.*`, `*.example.com`, or exact host).
 */
function matchesScopeKey(inputHostname, scopeKey) {
  const host = normalizeHostname(inputHostname);
  const key = (scopeKey || '').trim().toLowerCase();
  if (!host || !key) return false;

  if (key === 'amazon.*') {
    return isAmazonHostname(host);
  }

  if (key.startsWith('*.')) {
    const base = key.slice(2);
    return host === base || host.endsWith(`.${base}`);
  }

  // Exact match (also match `www.<key>` when key has no www prefix)
  if (host === key) return true;
  if (!key.startsWith('www.') && host === `www.${key}`) return true;
  return false;
}

/**
 * Resolves the active configuration for a given hostname from the storage state.
 * Priority:
 *   1. Exact host rule (including www-stripped canonical host)
 *   2. Domain-family rule (e.g. `amazon.*`)
 *   3. Wildcard rule (`*.example.com`)
 *   4. Global default (if `global.enabled` is true)
 */
function resolveSiteConfig(storageState, hostname) {
  const host = normalizeHostname(hostname);
  const sites = (storageState && storageState.sites) || {};
  const globalCfg = (storageState && storageState.global) || null;

  if (host) {
    // 1. Exact hostname match
    if (sites[host]) {
      return { config: sites[host], matchedScopeKey: host, source: 'exact-host' };
    }
    const canonical = getCanonicalHostKey(host);
    if (canonical && sites[canonical]) {
      return { config: sites[canonical], matchedScopeKey: canonical, source: 'exact-host' };
    }

    // 2. Built-in domain family match (e.g. amazon.*)
    const familyKey = getDomainFamilyKey(host);
    if (familyKey && sites[familyKey]) {
      return { config: sites[familyKey], matchedScopeKey: familyKey, source: 'domain-family' };
    }

    // 3. Custom wildcard rules (`*.domain.tld`), longest suffix wins
    let bestWildcardKey = null;
    for (const key of Object.keys(sites)) {
      if (key.startsWith('*.') && matchesScopeKey(host, key)) {
        if (!bestWildcardKey || key.length > bestWildcardKey.length) {
          bestWildcardKey = key;
        }
      }
    }
    if (bestWildcardKey) {
      return { config: sites[bestWildcardKey], matchedScopeKey: bestWildcardKey, source: 'wildcard' };
    }
  }

  // 4. Global fallback
  if (globalCfg && globalCfg.enabled) {
    return { config: globalCfg, matchedScopeKey: '*', source: 'global' };
  }

  return { config: null, matchedScopeKey: null, source: 'none' };
}

exports.normalizeHostname = normalizeHostname;
exports.isAmazonHostname = isAmazonHostname;
exports.getDomainFamilyKey = getDomainFamilyKey;
exports.getCanonicalHostKey = getCanonicalHostKey;
exports.getRecommendedScopeKey = getRecommendedScopeKey;
exports.matchesScopeKey = matchesScopeKey;
exports.resolveSiteConfig = resolveSiteConfig;
exports.AMAZON_TLDS = AMAZON_TLDS;

  };
  __modules["sites/index.js"] = function (module, exports, __require) {
/**
 * Registry of built-in site polish adapters.
 */
const { amazonAdapter } = __require("sites/amazon.js");

const ADAPTERS = [amazonAdapter];
function getSiteAdapter(hostname) {
  if (!hostname) return null;
  for (const adapter of ADAPTERS) {
    if (adapter.matches(hostname)) return adapter;
  }
  return null;
}
exports.amazonAdapter = amazonAdapter;

exports.getSiteAdapter = getSiteAdapter;

  };
  __modules["sites/amazon.js"] = function (module, exports, __require) {
/**
 * First-class layered polish rules for Amazon (amazon.*).
 * Driven entirely by `--sb-*` CSS tokens so every Arc preset, 2D tint, and
 * custom color picker re-themes Amazon cleanly and reversibly.
 */
const { isAmazonHostname } = __require("core/matching.js");
const amazonAdapter = {
  id: 'amazon',
  name: 'Amazon',
  scopeKey: 'amazon.*',
  matches(hostname) {
    return isAmazonHostname(hostname);
  },

  /**
   * Elements whose colors/filters are curated by Amazon's CSS layer and should not
   * be overridden by generic computed-style DOM remapping.
   */
  shouldPreserveElement(element) {
    if (!element || !element.classList) return false;
    const cls = element.classList;
    if (
      cls.contains('a-icon-star') ||
      cls.contains('a-icon-star-small') ||
      cls.contains('a-icon-star-mini') ||
      cls.contains('a-icon-star-medium') ||
      cls.contains('a-icon-prime') ||
      cls.contains('a-icon-checkbox') ||
      cls.contains('nav-search-submit') ||
      cls.contains('nav-search-submit-text') ||
      cls.contains('s-product-image-container') ||
      cls.contains('s-image') ||
      cls.contains('a-button-primary')
    ) {
      return true;
    }
    if (
      (cls.contains('a-button-inner') || cls.contains('a-button-text') || cls.contains('a-button-input')) &&
      element.closest &&
      element.closest('.a-button-primary')
    ) {
      return true;
    }
    if (element.closest && element.closest('.s-product-image-container, #imgTagWrapperId')) {
      return true;
    }
    const id = element.id || '';
    if (
      id === 'imgTagWrapperId' ||
      id === 'landingImage' ||
      id === 'nav-search-submit-button' ||
      id === 'nav-search-submit-text' ||
      id === 'add-to-cart-button' ||
      id === 'buy-now-button'
    ) {
      return true;
    }
    return false;
  },

  buildCss(palette) {
    if (!palette || !palette.active) return '';
    const root = ':root[data-safari-boost="on"][data-safari-boost-site="amazon"]';

    return `
/* === Safari Boost: Amazon Layered Polish === */
${root} body,
${root} #a-page,
${root} #dp,
${root} #dp-container,
${root} #search,
${root} .s-desktop-width-max {
  background-color: var(--sb-bg0) !important;
  color: var(--sb-text) !important;
}

/* Top Navigation & Subnav */
${root} #navbar,
${root} #nav-belt,
${root} #nav-main,
${root} #nav-subnav,
${root} #nav-xshop-container,
${root} #navFooter,
${root} .navLeftFooter {
  background-color: var(--sb-bg1) !important;
  background-image: none !important;
  color: var(--sb-text) !important;
  border-color: var(--sb-border-subtle) !important;
}

${root} #nav-main,
${root} #nav-subnav {
  background-color: var(--sb-bg2) !important;
  border-bottom: 1px solid var(--sb-border-subtle) !important;
}

${root} #navbar a,
${root} #nav-belt .nav-line-1,
${root} #nav-belt .nav-line-2,
${root} #nav-main .nav-a,
${root} #nav-subnav .nav-a {
  color: var(--sb-text) !important;
}

${root} #navbar .nav-line-1 {
  color: var(--sb-text-secondary) !important;
}

/* Search Bar & Autocomplete */
${root} #nav-search,
${root} #nav-search-bar-form {
  background-color: var(--sb-bg2) !important;
  border: 1px solid var(--sb-border-strong) !important;
  border-radius: 8px !important;
}

${root} #nav-search-bar-form:focus-within {
  border-color: var(--sb-accent) !important;
  box-shadow: 0 0 0 2px var(--sb-accent-soft) !important;
}

${root} #twotabsearchtextbox,
${root} .nav-search-field input {
  background-color: var(--sb-bg2) !important;
  color: var(--sb-text) !important;
}

${root} #nav-search-dropdown-card,
${root} #searchDropdownBox {
  background-color: var(--sb-bg3) !important;
  color: var(--sb-text) !important;
  border-right: 1px solid var(--sb-border-subtle) !important;
}

${root} .nav-search-submit {
  background-color: var(--sb-accent) !important;
  border-color: transparent !important;
  border-radius: 0 7px 7px 0 !important;
}

${root} #nav-search-submit-text {
  background-color: transparent !important;
}

${root} #nav-search-submit-button {
  background-color: transparent !important;
  color: transparent !important;
  border-color: transparent !important;
}

${root} .autocomplete-results-container,
${root} #nav-flyout-searchAjax,
${root} #nav-flyout-iss-anchor .nav-flyout,
${root} #nav-flyout-accountList,
${root} .nav-flyout {
  background-color: var(--sb-bg2) !important;
  color: var(--sb-text) !important;
  border: 1px solid var(--sb-border-strong) !important;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45) !important;
}

${root} .s-suggestion-container:hover,
${root} .s-suggestion:hover {
  background-color: var(--sb-bg3) !important;
}

/* Product Grid, Tiles, & Cards */
${root} .s-result-item .s-card-container,
${root} .puis-card-container,
${root} [data-component-type="s-search-result"] .s-card-border,
${root} .a-carousel-card,
${root} .a-cardui,
${root} .a-box,
${root} .a-box-group .a-box {
  background-color: var(--sb-bg1) !important;
  border-color: var(--sb-border-subtle) !important;
  color: var(--sb-text) !important;
}

${root} .s-result-item .s-card-container,
${root} .puis-card-container,
${root} .a-cardui {
  border-radius: 10px !important;
}

${root} .a-box-inner {
  background-color: transparent !important;
  color: var(--sb-text) !important;
}

/* White-Background Product Image Frames (never inverted!) */
${root} img.s-image,
${root} #landingImage,
${root} #imgTagWrapperId img,
${root} #altImages img,
${root} .sc-product-image {
  filter: var(--sb-product-img-filter) !important;
  transition: filter 0.16s ease !important;
}

${root} img.s-image:hover,
${root} #landingImage:hover,
${root} #imgTagWrapperId img:hover {
  filter: none !important;
}

${root}[data-safari-boost-product-frames="on"] .s-product-image-container,
${root}[data-safari-boost-product-frames="on"] .s-image-square-aspect,
${root}[data-safari-boost-product-frames="on"] .s-image-fixed-height,
${root}[data-safari-boost-product-frames="on"] #imgTagWrapperId,
${root}[data-safari-boost-product-frames="on"] #main-image-container .imgTagWrapper {
  background-color: var(--sb-product-frame-bg) !important;
  border-radius: 10px !important;
  overflow: hidden !important;
  border: 1px solid var(--sb-border-subtle) !important;
}

${root}[data-safari-boost-product-frames="on"] .s-product-image-container a,
${root}[data-safari-boost-product-frames="on"] .s-product-image-container div,
${root}[data-safari-boost-product-frames="on"] .s-product-image-container span {
  background-color: transparent !important;
}

/* Blend pure-white studio JPEG cutouts seamlessly into the matte product frame */
${root}[data-safari-boost-product-frames="on"] img.s-image,
${root}[data-safari-boost-product-frames="on"] #landingImage,
${root}[data-safari-boost-product-frames="on"] #imgTagWrapperId img {
  mix-blend-mode: multiply !important;
}

/* Sidebar filter checkboxes: replace white light-mode sprite boxes with crisp themed checkboxes */
${root} .a-icon-checkbox {
  background-image: none !important;
  background-color: var(--sb-bg2) !important;
  border: 1.5px solid var(--sb-border-strong) !important;
  border-radius: 4px !important;
  box-sizing: border-box !important;
  position: relative !important;
}

${root} input[type="checkbox"]:checked + .a-icon-checkbox {
  background-color: var(--sb-accent) !important;
  border-color: var(--sb-accent) !important;
}

${root} input[type="checkbox"]:checked + .a-icon-checkbox::after {
  content: "" !important;
  position: absolute !important;
  left: 4px !important;
  top: 1px !important;
  width: 4px !important;
  height: 8px !important;
  border: solid var(--sb-accent-text) !important;
  border-width: 0 2px 2px 0 !important;
  transform: rotate(45deg) !important;
}

/* Buy Box & Price Blocks */
${root} #desktop_buybox,
${root} #buybox,
${root} #rightCol .a-box,
${root} #qualifiedBuybox,
${root} #tabular-buybox,
${root} #sc-buy-box {
  background-color: var(--sb-bg2) !important;
  border-color: var(--sb-border-strong) !important;
  color: var(--sb-text) !important;
}

${root} .a-price,
${root} .a-price-whole,
${root} .a-price-fraction,
${root} .a-price-symbol,
${root} #corePrice_feature_div .a-offscreen,
${root} #corePriceDisplay_desktop_feature_div .a-price {
  color: var(--sb-text) !important;
}

${root} .a-text-price,
${root} .a-text-strike,
${root} .basisPrice {
  color: var(--sb-text-muted) !important;
}

${root} .savingsPercentage,
${root} .a-color-price,
${root} .a-color-error,
${root} #dealprice_savings {
  color: var(--sb-danger) !important;
}

${root} .a-color-success,
${root} #availability .a-color-success {
  color: var(--sb-success) !important;
}

${root} .a-color-secondary,
${root} .a-color-tertiary,
${root} #contextualIngressPtLabel,
${root} #contextualIngressPtLabel_deliveryShortLine {
  color: var(--sb-text-secondary) !important;
}

/* Star Ratings & Badges (keep gold stars crisp and un-inverted) */
${root} .a-icon-star,
${root} .a-icon-star-small,
${root} .a-icon-star-mini,
${root} .a-icon-star-medium {
  filter: none !important;
}

${root} .a-meter {
  background-color: var(--sb-bg3) !important;
  border-color: var(--sb-border-subtle) !important;
}

${root} .a-meter .a-meter-bar {
  background-color: var(--sb-star-gold) !important;
}

${root} .a-badge-label,
${root} #dealBadge_feature_div .dealBadge {
  background-color: var(--sb-accent) !important;
  color: var(--sb-accent-text) !important;
}

${root} [data-a-badge-color="sx-lightning-deal-red"] .a-badge-label {
  background-color: var(--sb-danger) !important;
  color: #ffffff !important;
}

/* Primary & Secondary Action Buttons */
${root} .a-button-primary,
${root} .a-button-primary .a-button-inner,
${root} #add-to-cart-button,
${root} #buy-now-button {
  background: var(--sb-accent) !important;
  border-color: var(--sb-accent) !important;
  color: var(--sb-accent-text) !important;
}

${root} .a-button-primary .a-button-text,
${root} #add-to-cart-button,
${root} #buy-now-button {
  color: var(--sb-accent-text) !important;
}

${root} .a-button-primary:hover .a-button-inner,
${root} #add-to-cart-button:hover,
${root} #buy-now-button:hover {
  background: var(--sb-accent-hover) !important;
}

${root} .a-button-base:not(.a-button-primary),
${root} .a-button-base:not(.a-button-primary) .a-button-inner {
  background: var(--sb-bg2) !important;
  border-color: var(--sb-border-strong) !important;
  color: var(--sb-text) !important;
}

${root} .a-button-base:not(.a-button-primary) .a-button-text {
  color: var(--sb-text) !important;
}

/* Reviews, Cart, Popovers & Tables */
${root} #customerReviews,
${root} [data-hook="review"],
${root} .review-text-content,
${root} #sc-active-cart,
${root} .sc-list-item,
${root} #checkoutDisplayPage {
  background-color: var(--sb-bg1) !important;
  color: var(--sb-text) !important;
  border-color: var(--sb-border-subtle) !important;
}

${root} .a-popover-wrapper,
${root} .a-popover-inner,
${root} .a-popover-header,
${root} .a-dropdown-common .a-popover-inner {
  background-color: var(--sb-bg2) !important;
  color: var(--sb-text) !important;
  border-color: var(--sb-border-strong) !important;
}

${root} .a-keyvalue th,
${root} .prodDetSectionEntry {
  background-color: var(--sb-bg2) !important;
  color: var(--sb-text-secondary) !important;
  border-color: var(--sb-border-subtle) !important;
}

${root} .a-keyvalue td,
${root} .prodDetAttrValue {
  background-color: var(--sb-bg1) !important;
  color: var(--sb-text) !important;
  border-color: var(--sb-border-subtle) !important;
}
`;
  },
};

exports.amazonAdapter = amazonAdapter;

  };
  __modules["content/dom-mapper.js"] = function (module, exports, __require) {
/**
 * Smart computed-style DOM remapper with original-state WeakMap tracking,
 * idempotent live re-theming, batched MutationObserver, and 100% clean teardown.
 */
const { parseColor } = __require("core/color.js");
const { isProtectedMediaElement, remapBackgroundColor, remapBackgroundImage, remapBorderColor, remapBoxShadow, remapTextColor } = __require("core/mapper.js");
const { STYLE_IDS, buildBaseStylesheet, buildSiteStylesheet, removeAllBoostStyles, upsertStyleElement } = __require("content/stylesheet.js");

const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'LINK',
  'META',
  'TITLE',
  'HEAD',
  'NOSCRIPT',
  'TEMPLATE',
  'BR',
  'WBR',
]);

const INTERACTIVE_TAGS = new Set(['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA']);

const TRACKED_INLINE_PROPS = [
  ['backgroundColor', 'background-color'],
  ['color', 'color'],
  ['borderTopColor', 'border-top-color'],
  ['borderRightColor', 'border-right-color'],
  ['borderBottomColor', 'border-bottom-color'],
  ['borderLeftColor', 'border-left-color'],
  ['backgroundImage', 'background-image'],
  ['boxShadow', 'box-shadow'],
];

function isTransparent(cssColor) {
  const parsed = parseColor(cssColor);
  return !parsed || parsed.a <= 0.01;
}

function setImportantStyle(el, cssProp, value) {
  if (el.style && typeof el.style.setProperty === 'function') {
    el.style.setProperty(cssProp, value, 'important');
  } else if (el.style) {
    const camel = cssProp.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
    el.style[camel] = value;
  }
}

function restoreInlineProp(el, camelProp, cssProp, originalValue, originalPriority) {
  if (!el.style) return;
  if (originalValue) {
    if (typeof el.style.setProperty === 'function') {
      el.style.setProperty(cssProp, originalValue, originalPriority || '');
    } else {
      el.style[camelProp] = originalValue;
    }
  } else if (typeof el.style.removeProperty === 'function') {
    el.style.removeProperty(cssProp);
  } else {
    el.style[camelProp] = '';
  }
}

/**
 * Creates a self-contained DOM theme controller bound to a `document` and `window`.
 */
function createBoostEngine(doc, win) {
  const originalRecords = new WeakMap();
  const mappedElements = new Set();

  let currentPalette = null;
  let currentSiteAdapter = null;
  let currentCustomCss = '';
  let observer = null;
  let pendingNodes = new Set();
  let flushScheduled = false;
  let isApplying = false;

  const scheduleFlush = () => {
    if (flushScheduled) return;
    flushScheduled = true;
    const raf =
      typeof win.requestAnimationFrame === 'function'
        ? win.requestAnimationFrame.bind(win)
        : (fn) => setTimeout(fn, 16);

    raf(() => {
      flushScheduled = false;
      if (!currentPalette || !currentPalette.active) {
        pendingNodes.clear();
        return;
      }
      const batch = Array.from(pendingNodes);
      pendingNodes.clear();
      isApplying = true;
      try {
        for (const node of batch) {
          if (node && node.nodeType === 1 && (!node.isConnected || node.isConnected === true)) {
            remapSubtree(node, resolveInheritedEffectiveBg(node));
          }
        }
      } finally {
        isApplying = false;
      }
    });
  };

  function captureOriginalSnapshot(el) {
    if (originalRecords.has(el)) return originalRecords.get(el);

    const computed = typeof win.getComputedStyle === 'function' ? win.getComputedStyle(el) : {};
    const hadStyleAttr = typeof el.hasAttribute === 'function' ? el.hasAttribute('style') : Boolean(el.style && el.style.cssText);
    const inlineProps = {};

    for (const [camel, cssProp] of TRACKED_INLINE_PROPS) {
      const value =
        el.style && typeof el.style.getPropertyValue === 'function'
          ? el.style.getPropertyValue(cssProp)
          : (el.style && el.style[camel]) || '';
      const priority =
        el.style && typeof el.style.getPropertyPriority === 'function'
          ? el.style.getPropertyPriority(cssProp)
          : '';
      inlineProps[camel] = { value, priority };
    }

    const record = {
      hadStyleAttr,
      inlineProps,
      originalComputed: {
        backgroundColor: computed.backgroundColor || '',
        color: computed.color || '',
        borderTopColor: computed.borderTopColor || '',
        borderRightColor: computed.borderRightColor || '',
        borderBottomColor: computed.borderBottomColor || '',
        borderLeftColor: computed.borderLeftColor || '',
        borderTopWidth: computed.borderTopWidth || '0px',
        borderRightWidth: computed.borderRightWidth || '0px',
        borderBottomWidth: computed.borderBottomWidth || '0px',
        borderLeftWidth: computed.borderLeftWidth || '0px',
        backgroundImage: computed.backgroundImage || 'none',
        boxShadow: computed.boxShadow || 'none',
        fontSize: computed.fontSize || '16px',
      },
      effectiveBg: null,
    };

    originalRecords.set(el, record);
    return record;
  }

  function resolveInheritedEffectiveBg(el) {
    let cursor = el && el.parentElement;
    while (cursor) {
      const rec = originalRecords.get(cursor);
      if (rec && rec.effectiveBg) return rec.effectiveBg;
      cursor = cursor.parentElement;
    }
    return currentPalette ? currentPalette.tokens.bg0 : '#111216';
  }

  function remapElement(el, parentEffectiveBg) {
    if (!el || el.nodeType !== 1 || !currentPalette || !currentPalette.active) {
      return parentEffectiveBg;
    }
    const tag = String(el.tagName || '').toUpperCase();
    if (SKIP_TAGS.has(tag)) return parentEffectiveBg;
    if (el.getAttribute && el.getAttribute('data-safari-boost-style') === '1') {
      return parentEffectiveBg;
    }

    // Root & body are managed declaratively by Layer 1 base stylesheet
    if (tag === 'HTML' || tag === 'BODY') {
      return currentPalette.tokens.bg0;
    }

    const record = captureOriginalSnapshot(el);
    const orig = record.originalComputed;

    // Never touch media elements or site-adapter-preserved elements (e.g., star sprites, product frames)
    if (isProtectedMediaElement(el, orig)) {
      record.effectiveBg = parentEffectiveBg;
      return parentEffectiveBg;
    }
    if (currentSiteAdapter && typeof currentSiteAdapter.shouldPreserveElement === 'function') {
      if (currentSiteAdapter.shouldPreserveElement(el)) {
        record.effectiveBg = parentEffectiveBg;
        return parentEffectiveBg;
      }
    }

    const isInteractive = INTERACTIVE_TAGS.has(tag) || (el.getAttribute && el.getAttribute('role') === 'button');
    const isLink = tag === 'A';
    const fontSizePx = parseFloat(orig.fontSize) || 16;
    const isLargeText = fontSizePx >= 24;

    let touched = false;
    let effectiveBg = parentEffectiveBg;

    // 1. Background color
    if (!isTransparent(orig.backgroundColor)) {
      const mappedBg = remapBackgroundColor(orig.backgroundColor, currentPalette, {
        isInteractiveControl: isInteractive,
      });
      if (mappedBg) {
        setImportantStyle(el, 'background-color', mappedBg);
        effectiveBg = mappedBg;
        touched = true;
      } else {
        effectiveBg = orig.backgroundColor;
      }
    } else if (mappedElements.has(el)) {
      restoreInlineProp(el, 'backgroundColor', 'background-color', record.inlineProps.backgroundColor.value, record.inlineProps.backgroundColor.priority);
    }

    // 2. Neutral CSS gradients (never url(...) images)
    if (orig.backgroundImage && orig.backgroundImage !== 'none') {
      const mappedGrad = remapBackgroundImage(orig.backgroundImage, currentPalette);
      if (mappedGrad) {
        setImportantStyle(el, 'background-image', mappedGrad);
        touched = true;
      }
    }

    // 3. Text foreground color (verified against effectiveBg for WCAG AA contrast!)
    if (!isTransparent(orig.color)) {
      const mappedText = remapTextColor(orig.color, effectiveBg, currentPalette, {
        isLink,
        isLargeText,
      });
      if (mappedText) {
        setImportantStyle(el, 'color', mappedText);
        touched = true;
      }
    }

    // 4. Visible borders
    const borderSides = [
      ['borderTopColor', 'border-top-color', orig.borderTopWidth],
      ['borderRightColor', 'border-right-color', orig.borderRightWidth],
      ['borderBottomColor', 'border-bottom-color', orig.borderBottomWidth],
      ['borderLeftColor', 'border-left-color', orig.borderLeftWidth],
    ];
    for (const [camel, cssProp, widthStr] of borderSides) {
      if (parseFloat(widthStr) > 0 && !isTransparent(orig[camel])) {
        const mappedBorder = remapBorderColor(orig[camel], effectiveBg, currentPalette);
        if (mappedBorder) {
          setImportantStyle(el, cssProp, mappedBorder);
          touched = true;
        }
      }
    }

    // 5. Box shadow softening
    if (orig.boxShadow && orig.boxShadow !== 'none') {
      const mappedShadow = remapBoxShadow(orig.boxShadow, currentPalette);
      if (mappedShadow) {
        setImportantStyle(el, 'box-shadow', mappedShadow);
        touched = true;
      }
    }

    record.effectiveBg = effectiveBg;
    if (touched) {
      mappedElements.add(el);
      if (typeof el.setAttribute === 'function') {
        el.setAttribute('data-sb-mapped', '1');
      }
    }
    return effectiveBg;
  }

  function remapSubtree(rootEl, inheritedBg) {
    if (!rootEl || rootEl.nodeType !== 1) return;
    const nextBg = remapElement(rootEl, inheritedBg);
    const children = rootEl.children;
    if (!children || !children.length) return;
    for (let i = 0; i < children.length; i++) {
      remapSubtree(children[i], nextBg);
    }
  }

  function startObserver() {
    if (observer || typeof win.MutationObserver !== 'function') return;
    const target = doc.documentElement || doc.body;
    if (!target) return;

    observer = new win.MutationObserver((mutations) => {
      if (isApplying || !currentPalette || !currentPalette.active) return;
      let queued = false;
      for (const m of mutations) {
        if (m.type === 'childList' && m.addedNodes) {
          for (let i = 0; i < m.addedNodes.length; i++) {
            const node = m.addedNodes[i];
            if (node && node.nodeType === 1) {
              if (node.getAttribute && node.getAttribute('data-safari-boost-style') === '1') {
                continue;
              }
              pendingNodes.add(node);
              queued = true;
            }
          }
        }
      }
      if (queued) scheduleFlush();
    });

    observer.observe(target, { childList: true, subtree: true });
  }

  function stopObserver() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    pendingNodes.clear();
  }

  function applyRootAttributes(palette, siteAdapter) {
    const html = doc.documentElement;
    if (!html || typeof html.setAttribute !== 'function') return;
    html.setAttribute('data-safari-boost', 'on');
    html.setAttribute('data-safari-boost-mode', palette.isDark ? 'dark' : 'light');
    if (siteAdapter) {
      html.setAttribute('data-safari-boost-site', siteAdapter.id);
    } else if (typeof html.removeAttribute === 'function') {
      html.removeAttribute('data-safari-boost-site');
    }
    if (palette.adjustments && palette.adjustments.preserveWhiteProductCards) {
      html.setAttribute('data-safari-boost-product-frames', 'on');
    } else if (typeof html.removeAttribute === 'function') {
      html.removeAttribute('data-safari-boost-product-frames');
    }
  }

  function clearRootAttributes() {
    const html = doc.documentElement;
    if (!html || typeof html.removeAttribute !== 'function') return;
    html.removeAttribute('data-safari-boost');
    html.removeAttribute('data-safari-boost-mode');
    html.removeAttribute('data-safari-boost-site');
    html.removeAttribute('data-safari-boost-product-frames');
  }

  /**
   * Early paint at document_start: applies root attributes and declarative CSS
   * immediately before `document.body` exists to prevent white-flash FOUC.
   */
  function applyEarlyStyles(palette, siteAdapter = null, customCss = '') {
    if (!palette || !palette.active) {
      revert();
      return;
    }
    currentPalette = palette;
    currentSiteAdapter = siteAdapter;
    currentCustomCss = customCss || '';

    applyRootAttributes(palette, siteAdapter);
    upsertStyleElement(doc, STYLE_IDS.base, buildBaseStylesheet(palette));
    upsertStyleElement(doc, STYLE_IDS.site, buildSiteStylesheet(palette, siteAdapter));
    upsertStyleElement(doc, STYLE_IDS.custom, currentCustomCss);
  }

  /**
   * Full theme application: declarative sheets + smart computed-style DOM remapping
   * + MutationObserver for dynamically loaded elements.
   */
  function apply(palette, siteAdapter = null, customCss = '') {
    if (!palette || !palette.active) {
      revert();
      return;
    }

    isApplying = true;
    try {
      applyEarlyStyles(palette, siteAdapter, customCss);

      if (doc.body) {
        remapSubtree(doc.body, palette.tokens.bg0);
      }
      startObserver();
    } finally {
      isApplying = false;
    }
  }

  /**
   * Completely removes Safari Boost styling, restores every touched element's
   * exact original inline styles, clears root attributes, and disconnects observers.
   */
  function revert() {
    stopObserver();
    isApplying = true;
    try {
      for (const el of mappedElements) {
        const record = originalRecords.get(el);
        if (record) {
          for (const [camel, cssProp] of TRACKED_INLINE_PROPS) {
            const origProp = record.inlineProps[camel];
            restoreInlineProp(el, camel, cssProp, origProp.value, origProp.priority);
          }
          if (!record.hadStyleAttr && typeof el.removeAttribute === 'function') {
            if (!el.style || !el.style.cssText) {
              el.removeAttribute('style');
            }
          }
        }
        if (typeof el.removeAttribute === 'function') {
          el.removeAttribute('data-sb-mapped');
        }
      }
      mappedElements.clear();
      removeAllBoostStyles(doc);
      clearRootAttributes();
      currentPalette = null;
      currentSiteAdapter = null;
      currentCustomCss = '';
    } finally {
      isApplying = false;
    }
  }

  /**
   * Synchronous helper for tests or immediate dynamic-node processing.
   */
  function flushPending() {
    if (!currentPalette || !currentPalette.active) return;
    const batch = Array.from(pendingNodes);
    pendingNodes.clear();
    isApplying = true;
    try {
      for (const node of batch) {
        if (node && node.nodeType === 1) {
          remapSubtree(node, resolveInheritedEffectiveBg(node));
        }
      }
    } finally {
      isApplying = false;
    }
  }

  return {
    applyEarlyStyles,
    apply,
    revert,
    flushPending,
    isActive: () => Boolean(currentPalette && currentPalette.active),
    getMappedCount: () => mappedElements.size,
  };
}

exports.createBoostEngine = createBoostEngine;

  };
  __modules["core/mapper.js"] = function (module, exports, __require) {
/**
 * Smart color remapping engine: maps computed CSS backgrounds, text, borders,
 * neutral gradients, and shadows into a target perceptual theme palette while
 * preserving semantic hues, WCAG AA contrast, and media/image fidelity.
 */
const { clamp, classifySemanticColor, contrastRatio, ensureContrast, mixColors, oklchToRgb, parseColor, rgbToCss, rgbToOklch } = __require("core/color.js");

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
function isProtectedMediaElement(element, computedStyle) {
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
function remapBackgroundColor(cssColor, palette, options = {}) {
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
function remapTextColor(cssColor, effectiveBgCss, palette, options = {}) {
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
function remapBorderColor(cssColor, effectiveBgCss, palette) {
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
function remapBackgroundImage(cssBgImage, palette) {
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
function remapBoxShadow(cssBoxShadow, palette) {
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

exports.isProtectedMediaElement = isProtectedMediaElement;
exports.remapBackgroundColor = remapBackgroundColor;
exports.remapTextColor = remapTextColor;
exports.remapBorderColor = remapBorderColor;
exports.remapBackgroundImage = remapBackgroundImage;
exports.remapBoxShadow = remapBoxShadow;

  };
  __modules["content/stylesheet.js"] = function (module, exports, __require) {
/**
 * Generates scoped CSS token definitions, base structural rules, media protection,
 * and site-specific layered stylesheets.
 */
const STYLE_IDS = Object.freeze({
  base: 'safari-boost-theme',
  site: 'safari-boost-site',
  custom: 'safari-boost-custom',
});
function buildBaseStylesheet(palette) {
  if (!palette || !palette.active || !palette.tokens) return '';

  const t = palette.tokens;
  const imgDim = palette.adjustments ? palette.adjustments.imageDim : 0.1;
  const imgBrightness = Number(Math.max(0.5, 1 - imgDim).toFixed(3));
  const imageFilter = palette.isDark && imgDim > 0.005 ? `brightness(${imgBrightness})` : 'none';
  const productImgBrightness = Number(Math.max(0.65, 1 - imgDim * 0.75).toFixed(3));
  const productImgFilter =
    palette.isDark && imgDim > 0.005 ? `brightness(${productImgBrightness})` : 'none';
  const colorScheme = palette.isDark ? 'dark' : 'light';

  return `
:root[data-safari-boost="on"] {
  color-scheme: ${colorScheme} !important;
  --sb-bg0: ${t.bg0};
  --sb-bg1: ${t.bg1};
  --sb-bg2: ${t.bg2};
  --sb-bg3: ${t.bg3};
  --sb-border-subtle: ${t.borderSubtle};
  --sb-border-strong: ${t.borderStrong};
  --sb-text: ${t.textPrimary};
  --sb-text-secondary: ${t.textSecondary};
  --sb-text-muted: ${t.textMuted};
  --sb-accent: ${t.accent};
  --sb-accent-hover: ${t.accentHover};
  --sb-accent-soft: ${t.accentSoft};
  --sb-accent-text: ${t.accentText};
  --sb-link: ${t.link};
  --sb-link-hover: ${t.linkHover};
  --sb-success: ${t.success};
  --sb-warning: ${t.warning};
  --sb-danger: ${t.danger};
  --sb-info: ${t.info};
  --sb-star-gold: ${t.starGold};
  --sb-product-frame-bg: ${t.productFrameBg};
  --sb-image-filter: ${imageFilter};
  --sb-product-img-filter: ${productImgFilter};
}

:root[data-safari-boost="on"],
:root[data-safari-boost="on"] body {
  background-color: var(--sb-bg0) !important;
  color: var(--sb-text) !important;
}

:root[data-safari-boost="on"] a {
  color: var(--sb-link);
}

:root[data-safari-boost="on"] a:hover {
  color: var(--sb-link-hover);
}

:root[data-safari-boost="on"] input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="submit"]):not([type="button"]),
:root[data-safari-boost="on"] textarea,
:root[data-safari-boost="on"] select {
  background-color: var(--sb-bg2) !important;
  color: var(--sb-text) !important;
  border-color: var(--sb-border-strong) !important;
}

:root[data-safari-boost="on"] input::placeholder,
:root[data-safari-boost="on"] textarea::placeholder {
  color: var(--sb-text-muted) !important;
}

:root[data-safari-boost="on"] pre,
:root[data-safari-boost="on"] code,
:root[data-safari-boost="on"] kbd {
  background-color: var(--sb-bg2);
  color: var(--sb-text);
  border-color: var(--sb-border-subtle);
}

:root[data-safari-boost="on"] hr {
  border-color: var(--sb-border-subtle) !important;
}

:root[data-safari-boost="on"] ::selection {
  background-color: var(--sb-accent) !important;
  color: var(--sb-accent-text) !important;
}

/* Media & Image Protection: NEVER invert photos/videos/canvas */
:root[data-safari-boost="on"] img,
:root[data-safari-boost="on"] picture,
:root[data-safari-boost="on"] video,
:root[data-safari-boost="on"] canvas {
  filter: var(--sb-image-filter);
}

:root[data-safari-boost="on"] img:hover,
:root[data-safari-boost="on"] video:hover {
  filter: none;
}
`;
}
function buildSiteStylesheet(palette, siteAdapter) {
  if (!palette || !palette.active || !siteAdapter || typeof siteAdapter.buildCss !== 'function') {
    return '';
  }
  return siteAdapter.buildCss(palette);
}
function upsertStyleElement(doc, id, cssText) {
  if (!doc) return null;
  let el = doc.getElementById(id);
  if (!cssText || !cssText.trim()) {
    if (el && el.parentNode) el.parentNode.removeChild(el);
    return null;
  }
  if (!el) {
    el = doc.createElement('style');
    el.id = id;
    el.setAttribute('data-safari-boost-style', '1');
    const target = doc.head || doc.documentElement;
    if (target) target.appendChild(el);
  }
  if (el.textContent !== cssText) {
    el.textContent = cssText;
  }
  return el;
}
function removeAllBoostStyles(doc) {
  if (!doc) return;
  for (const id of Object.values(STYLE_IDS)) {
    const el = doc.getElementById(id);
    if (el && el.parentNode) {
      el.parentNode.removeChild(el);
    }
  }
}

exports.buildBaseStylesheet = buildBaseStylesheet;
exports.buildSiteStylesheet = buildSiteStylesheet;
exports.upsertStyleElement = upsertStyleElement;
exports.removeAllBoostStyles = removeAllBoostStyles;
exports.STYLE_IDS = STYLE_IDS;

  };
  __require("content/index.js");
})();
