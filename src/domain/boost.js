/**
 * Boost aggregate, BoostBook collection, Polarity ADT, PaletteSource ADT,
 * and explicit Result-based encoding/decoding & scope precedence resolution.
 */

import { defineAdt, match } from '../foundation/adt.js';
import { Err, Ok, isOk } from '../foundation/result.js';
import { clamp, formatHex, normalizeHue, parseCssColor } from './color.js';
import {
  Scope,
  formatScopeKey,
  matchHostnameAgainstScope,
  normalizeHostname,
  parseScopeKey,
  scopePrecedence,
} from './scope.js';

export const BOOST_BOOK_VERSION = 2;

export const Polarity = defineAdt('Polarity', {
  Dark: () => ({}),
  Light: () => ({}),
  Auto: () => ({}),
});

export const PaletteSource = defineAdt('PaletteSource', {
  Preset: (presetId) => ({ presetId: String(presetId) }),
  TintPad: (hue, chroma) => ({
    hue: normalizeHue(Number(hue) || 0),
    chroma: clamp(Number(chroma) || 0, 0, 1),
  }),
  CustomSwatches: (swatches) => ({
    swatches: Object.freeze({
      background: swatches.background,
      surface: swatches.surface,
      text: swatches.text,
      accent: swatches.accent,
    }),
  }),
});

export const BoostMatch = defineAdt('BoostMatch', {
  Matched: (scope, boost) => ({ scope, boost }),
  Unmatched: () => ({}),
});

export const ConfigError = defineAdt('ConfigError', {
  InvalidSchema: (reason) => ({
    code: 'CONFIG_INVALID_SCHEMA',
    message: `Invalid BoostBook payload: ${reason}`,
    reason,
  }),
  InvalidJson: (message) => ({
    code: 'CONFIG_INVALID_JSON',
    message: `Invalid JSON: ${message}`,
  }),
});

export const DEFAULT_TUNING = Object.freeze({
  contrast: 1.0,
  brightness: 1.0,
  imageDim: 0.1,
  preserveWhiteProductCards: true,
});

const DEFAULT_FALLBACK_SWATCHES = Object.freeze({
  background: '#111216',
  surface: '#191b22',
  text: '#edeff5',
  accent: '#7c8cff',
});

export function sanitizeTuning(raw = {}) {
  return Object.freeze({
    contrast: clamp(Number(raw.contrast ?? DEFAULT_TUNING.contrast) || 1.0, 0.7, 1.4),
    brightness: clamp(Number(raw.brightness ?? DEFAULT_TUNING.brightness) || 1.0, 0.7, 1.3),
    imageDim: clamp(Number(raw.imageDim ?? DEFAULT_TUNING.imageDim) || 0, 0, 0.5),
    preserveWhiteProductCards:
      raw.preserveWhiteProductCards == null
        ? DEFAULT_TUNING.preserveWhiteProductCards
        : Boolean(raw.preserveWhiteProductCards),
  });
}

function sanitizeHexOrFallback(value, fallback) {
  const parsed = parseCssColor(value);
  return isOk(parsed) ? formatHex(parsed.value) : fallback;
}

export function createBoost(scope, overrides = {}) {
  const isAmazonScope = scope._tag === 'DomainFamily' && scope.family === 'amazon';
  const defaultSource = PaletteSource.Preset(isAmazonScope ? 'amazon-amber' : 'obsidian');

  return Object.freeze({
    scope,
    enabled: Boolean(overrides.enabled),
    polarity: Polarity.is(overrides.polarity) ? overrides.polarity : Polarity.Dark(),
    source: PaletteSource.is(overrides.source) ? overrides.source : defaultSource,
    tuning: sanitizeTuning(overrides.tuning || {}),
    customCss: typeof overrides.customCss === 'string' ? overrides.customCss.slice(0, 50000) : '',
    updatedAt: Number.isFinite(overrides.updatedAt) ? overrides.updatedAt : Date.now(),
  });
}

export function updateBoost(boost, patch = {}) {
  return createBoost(patch.scope || boost.scope, {
    ...boost,
    ...patch,
    tuning: { ...boost.tuning, ...(patch.tuning || {}) },
    updatedAt: patch.updatedAt ?? Date.now(),
  });
}

export function createDefaultBoostBook() {
  const amazonScope = Scope.DomainFamily('amazon');
  const amazonBoost = createBoost(amazonScope, {
    enabled: true,
    polarity: Polarity.Dark(),
    source: PaletteSource.Preset('amazon-amber'),
  });

  return Object.freeze({
    version: BOOST_BOOK_VERSION,
    global: createBoost(Scope.Global(), {
      enabled: false,
      polarity: Polarity.Dark(),
      source: PaletteSource.Preset('obsidian'),
    }),
    entries: Object.freeze({
      [formatScopeKey(amazonScope)]: amazonBoost,
    }),
  });
}

export function upsertBoost(book, boost) {
  if (boost.scope._tag === 'Global') {
    return Object.freeze({ ...book, global: boost });
  }
  const key = formatScopeKey(boost.scope);
  return Object.freeze({
    ...book,
    entries: Object.freeze({
      ...book.entries,
      [key]: boost,
    }),
  });
}

export function removeBoost(book, scope) {
  const key = formatScopeKey(scope);
  const nextEntries = { ...book.entries };
  delete nextEntries[key];
  return Object.freeze({
    ...book,
    entries: Object.freeze(nextEntries),
  });
}

export function resolveBoostForHost(book, rawHostname) {
  const host = normalizeHostname(rawHostname);
  if (host && book && book.entries) {
    let best = null;
    for (const boost of Object.values(book.entries)) {
      if (matchHostnameAgainstScope(host, boost.scope)) {
        if (!best || scopePrecedence(boost.scope) > scopePrecedence(best.scope)) {
          best = boost;
        }
      }
    }
    if (best) {
      return BoostMatch.Matched(best.scope, best);
    }
  }

  if (book && book.global && book.global.enabled) {
    return BoostMatch.Matched(book.global.scope, book.global);
  }
  return BoostMatch.Unmatched();
}

export function encodePolarity(polarity) {
  return match(polarity, {
    Dark: () => 'dark',
    Light: () => 'light',
    Auto: () => 'auto',
  });
}

export function decodePolarity(raw) {
  const map = { dark: Polarity.Dark, light: Polarity.Light, auto: Polarity.Auto };
  const ctor = map[String(raw || '').toLowerCase()];
  return ctor ? ctor() : Polarity.Dark();
}

export function encodePaletteSource(source) {
  return match(source, {
    Preset: ({ presetId }) => ({ kind: 'preset', presetId }),
    TintPad: ({ hue, chroma }) => ({ kind: 'tint', hue, chroma }),
    CustomSwatches: ({ swatches }) => ({ kind: 'swatches', swatches: { ...swatches } }),
  });
}

export function decodePaletteSource(raw, fallbackPreset = 'obsidian') {
  if (!raw || typeof raw !== 'object') return PaletteSource.Preset(fallbackPreset);

  const decoders = {
    preset: (r) => PaletteSource.Preset(typeof r.presetId === 'string' ? r.presetId : fallbackPreset),
    tint: (r) => PaletteSource.TintPad(r.hue, r.chroma),
    swatches: (r) => {
      const s = r.swatches || {};
      return PaletteSource.CustomSwatches({
        background: sanitizeHexOrFallback(s.background, DEFAULT_FALLBACK_SWATCHES.background),
        surface: sanitizeHexOrFallback(s.surface, DEFAULT_FALLBACK_SWATCHES.surface),
        text: sanitizeHexOrFallback(s.text, DEFAULT_FALLBACK_SWATCHES.text),
        accent: sanitizeHexOrFallback(s.accent, DEFAULT_FALLBACK_SWATCHES.accent),
      });
    },
  };
  const decode = decoders[raw.kind];
  return decode ? decode(raw) : PaletteSource.Preset(fallbackPreset);
}

export function encodeBoost(boost) {
  return {
    scopeKey: formatScopeKey(boost.scope),
    enabled: boost.enabled,
    polarity: encodePolarity(boost.polarity),
    source: encodePaletteSource(boost.source),
    tuning: { ...boost.tuning },
    customCss: boost.customCss,
    updatedAt: boost.updatedAt,
  };
}

export function decodeBoost(raw) {
  if (!raw || typeof raw !== 'object') {
    return Err(ConfigError.InvalidSchema('Boost must be an object'));
  }
  const scopeRes = parseScopeKey(raw.scopeKey || '*');
  if (!isOk(scopeRes)) {
    return Err(ConfigError.InvalidSchema(scopeRes.error.message));
  }
  const scope = scopeRes.value;
  const fallbackPreset = scope._tag === 'DomainFamily' && scope.family === 'amazon' ? 'amazon-amber' : 'obsidian';
  return Ok(
    createBoost(scope, {
      enabled: Boolean(raw.enabled),
      polarity: decodePolarity(raw.polarity),
      source: decodePaletteSource(raw.source, fallbackPreset),
      tuning: raw.tuning || {},
      customCss: typeof raw.customCss === 'string' ? raw.customCss : '',
      updatedAt: raw.updatedAt,
    })
  );
}

export function encodeBoostBook(book) {
  const entries = {};
  for (const [key, boost] of Object.entries(book.entries || {})) {
    entries[key] = encodeBoost(boost);
  }
  return {
    version: BOOST_BOOK_VERSION,
    global: encodeBoost(book.global),
    entries,
  };
}

export function decodeBoostBook(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return Err(ConfigError.InvalidSchema('Expected root BoostBook object'));
  }
  if (!raw.global && !raw.entries) {
    return Err(ConfigError.InvalidSchema('Missing both "global" and "entries"'));
  }

  const defaults = createDefaultBoostBook();
  const globalRes = raw.global ? decodeBoost({ ...raw.global, scopeKey: '*' }) : Ok(defaults.global);
  if (!isOk(globalRes)) return globalRes;

  const entries = {};
  if (raw.entries && typeof raw.entries === 'object') {
    for (const [key, item] of Object.entries(raw.entries)) {
      const decoded = decodeBoost({ ...item, scopeKey: key });
      if (isOk(decoded)) {
        entries[formatScopeKey(decoded.value.scope)] = decoded.value;
      }
    }
  }

  return Ok(
    Object.freeze({
      version: BOOST_BOOK_VERSION,
      global: globalRes.value,
      entries: Object.freeze(entries),
    })
  );
}
