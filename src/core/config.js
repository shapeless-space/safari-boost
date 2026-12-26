/**
 * Versioned storage schema, defaults, sanitization, and serialization helpers
 * for Safari Boost's `browser.storage.local` persistence.
 */

import { clamp, parseColor, rgbToHex } from './color.js';
import { DEFAULT_ADJUSTMENTS, PRESETS } from './palette.js';
import { getDomainFamilyKey, getRecommendedScopeKey, isAmazonHostname } from './matching.js';

export const STORAGE_KEY = 'safariBoostState';
export const SCHEMA_VERSION = 1;

export function createSiteConfig(scopeKey, overrides = {}) {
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

export function sanitizeSiteConfig(raw = {}) {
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

export function createDefaultStorageState() {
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

export function sanitizeStorageState(raw) {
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

export function getEditableSiteConfig(storageState, hostname, preferredScopeKey = null) {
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
