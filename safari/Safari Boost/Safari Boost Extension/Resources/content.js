/* Built by Safari Boost v2 build pipeline — do not edit directly */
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
  __modules["apps/content.js"] = function (module, exports, __require) {
/**
 * Content script entrypoint (`document_start`).
 * Pure composition of domain resolvers + DOM, Storage, and Runtime interpreters.
 */
const { match } = __require("foundation/adt.js");
const { isErr, isOk } = __require("foundation/result.js");
const { resolveBoostForHost } = __require("domain/boost.js");
const { resolveTheme } = __require("domain/palette.js");
const { compileRenderPlan } = __require("domain/plan.js");
const { formatScopeKey, normalizeHostname, recommendedScopeForHost } = __require("domain/scope.js");
const { resolveSiteProfile } = __require("domain/site-profile.js");
const { createDomInterpreter } = __require("interpreters/dom-interpreter.js");
const { createBrowserDomPort, createBrowserStoragePort, createSessionFastCachePort, getExtensionApi } = __require("interpreters/ports.js");
const { createRuntimeInterpreter } = __require("interpreters/runtime-interpreter.js");
const { createStorageInterpreter } = __require("interpreters/storage-interpreter.js");

function bootContentScript() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const hostname = normalizeHostname(window.location && window.location.hostname);
  if (!hostname) return;

  const domPort = createBrowserDomPort(document, window);
  const dom = createDomInterpreter(domPort);
  const storage = createStorageInterpreter(createBrowserStoragePort(), createSessionFastCachePort(window));
  const siteProfile = resolveSiteProfile(hostname);
  const ext = getExtensionApi();

  let currentBoost = null;
  let matchedScopeKey = formatScopeKey(recommendedScopeForHost(hostname));
  let isPreviewing = false;

  function applyBoost(boost, { persistCache = true } = {}) {
    currentBoost = boost;
    if (persistCache) storage.writeFastCache(hostname, boost);

    const resolution = resolveTheme(boost, { systemPrefersDark: domPort.win.prefersDark() });
    const plan = compileRenderPlan(resolution, siteProfile, boost ? boost.customCss : '', {
      hasBody: Boolean(document.body),
    });
    const res = dom.execute(plan);
    if (isErr(res)) console.warn(`[Safari Boost] ${res.error.code}: ${res.error.message}`);
    return { ok: isOk(res), active: dom.isActive() };
  }

  function applyBook(book) {
    const matched = resolveBoostForHost(book, hostname);
    match(matched, {
      Matched: ({ scope, boost }) => {
        matchedScopeKey = formatScopeKey(scope);
        applyBoost(boost, { persistCache: true });
      },
      Unmatched: () => {
        matchedScopeKey = formatScopeKey(recommendedScopeForHost(hostname));
        applyBoost(null, { persistCache: true });
      },
    });
  }

  // 1. Synchronous zero-FOUC early paint from fast-cache before first frame
  const cached = storage.readFastCache(hostname);
  if (isOk(cached) && cached.value.enabled) {
    if (document.documentElement) {
      applyBoost(cached.value, { persistCache: false });
    } else if (typeof window.MutationObserver === 'function') {
      const earlyObs = new window.MutationObserver(() => {
        if (document.documentElement) {
          earlyObs.disconnect();
          if (!isPreviewing) applyBoost(cached.value, { persistCache: false });
        }
      });
      earlyObs.observe(document, { childList: true });
    }
  }

  // 2. Async reconcile with authoritative browser.storage.local BoostBook
  storage.loadBoostBook().then((res) => {
    if (!isPreviewing && isOk(res)) {
      applyBook(res.value);
    }
  });

  // 3. Upgrade early paint to full DOM remapping once body is parsed
  const onDomReady = () => {
    if (currentBoost && currentBoost.enabled) {
      applyBoost(currentBoost, { persistCache: false });
    }
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', onDomReady, { once: true });
  } else {
    onDomReady();
  }

  // 4. Follow macOS system appearance live when Polarity is Auto
  domPort.win.onSystemSchemeChange(() => {
    if (currentBoost && currentBoost.enabled && currentBoost.polarity._tag === 'Auto') {
      applyBoost(currentBoost, { persistCache: false });
    }
  });

  // 5. React to cross-tab storage updates
  storage.subscribeChanges((book) => {
    isPreviewing = false;
    applyBook(book);
  });

  // 6. Interpret live RuntimeCommands from Popup UI via ADT match
  if (ext && ext.runtime && ext.runtime.onMessage) {
    const runtime = createRuntimeInterpreter({
      onPreviewBoost: (boost) => {
        isPreviewing = true;
        return applyBoost(boost, { persistCache: false });
      },
      onApplyBoost: (boost) => {
        isPreviewing = false;
        return applyBoost(boost, { persistCache: true });
      },
      onResetBoost: () => {
        isPreviewing = false;
        return applyBoost(null, { persistCache: true });
      },
      onQueryPageStatus: () => ({
        ok: true,
        hostname,
        siteProfileId: siteProfile.id,
        matchedScopeKey,
        active: dom.isActive(),
        systemPrefersDark: domPort.win.prefersDark(),
      }),
    });

    ext.runtime.onMessage.addListener((rawMessage, _sender, sendResponse) => {
      const handled = runtime.handleRawMessage(rawMessage);
      match(handled, {
        Ok: ({ value }) => sendResponse(value),
        Err: ({ error }) => sendResponse({ ok: false, error }),
      });
      return false;
    });
  }
}

bootContentScript();

  };
  __modules["foundation/adt.js"] = function (module, exports, __require) {
/**
 * Tagged Algebraic Data Type (ADT) constructor and exhaustive `match()` interpreter.
 * Uses frozen plain objects — zero classes, zero inheritance.
 */

const TAG_REGISTRY = new Map();
function defineAdt(typeName, variantSpecs) {
  const tags = Object.freeze(Object.keys(variantSpecs));
  TAG_REGISTRY.set(typeName, tags);

  const constructors = {};
  for (const tag of tags) {
    const buildPayload = variantSpecs[tag];
    constructors[tag] = (...args) => {
      const payload = typeof buildPayload === 'function' ? buildPayload(...args) : {};
      return Object.freeze({
        _type: typeName,
        _tag: tag,
        ...payload,
      });
    };
  }

  constructors._type = typeName;
  constructors._tags = tags;
  constructors.is = (value) => Boolean(value && value._type === typeName);
  return Object.freeze(constructors);
}

/**
 * Exhaustively matches an ADT value against a map of variant handlers.
 * Enforces that every variant declared for the ADT is handled unless `_` wildcard is explicitly provided.
 */
function match(value, handlers) {
  if (!value || typeof value._tag !== 'string') {
    throw new TypeError(`match() expected a tagged ADT value, received: ${String(value)}`);
  }

  const knownTags = TAG_REGISTRY.get(value._type);
  const hasWildcard = typeof handlers._ === 'function';

  if (knownTags && !hasWildcard) {
    const missing = knownTags.filter((tag) => typeof handlers[tag] !== 'function');
    if (missing.length > 0) {
      throw new TypeError(
        `Non-exhaustive match for ADT "${value._type}": missing handler(s) for [${missing.join(', ')}]`
      );
    }
  }

  const handler = handlers[value._tag];
  if (typeof handler === 'function') {
    return handler(value);
  }
  if (hasWildcard) {
    return handlers._(value);
  }
  throw new TypeError(`Unhandled ADT variant "${value._type}.${value._tag}"`);
}

exports.defineAdt = defineAdt;
exports.match = match;

  };
  __modules["foundation/result.js"] = function (module, exports, __require) {
/**
 * Explicit Result<T, E> ADT for error handling without implicit exceptions.
 */
const { defineAdt, match } = __require("foundation/adt.js");
const Result = defineAdt('Result', {
  Ok: (value) => ({ value }),
  Err: (error) => ({ error }),
});
const Ok = Result.Ok;
const Err = Result.Err;
function isOk(result) {
  return Boolean(result && result._type === 'Result' && result._tag === 'Ok');
}
function isErr(result) {
  return Boolean(result && result._type === 'Result' && result._tag === 'Err');
}
function mapResult(result, fn) {
  return match(result, {
    Ok: ({ value }) => Ok(fn(value)),
    Err: () => result,
  });
}
function flatMapResult(result, fn) {
  return match(result, {
    Ok: ({ value }) => fn(value),
    Err: () => result,
  });
}
function mapError(result, fn) {
  return match(result, {
    Ok: () => result,
    Err: ({ error }) => Err(fn(error)),
  });
}
function unwrapOr(result, fallback) {
  return match(result, {
    Ok: ({ value }) => value,
    Err: () => fallback,
  });
}
function allResults(results) {
  const values = [];
  for (const r of results) {
    if (isErr(r)) return r;
    values.push(r.value);
  }
  return Ok(values);
}
function tryCatchResult(fn, onThrow) {
  try {
    return Ok(fn());
  } catch (err) {
    return Err(onThrow(err));
  }
}
async function tryCatchAsyncResult(fn, onThrow) {
  try {
    const val = await fn();
    return Ok(val);
  } catch (err) {
    return Err(onThrow(err));
  }
}

exports.isOk = isOk;
exports.isErr = isErr;
exports.mapResult = mapResult;
exports.flatMapResult = flatMapResult;
exports.mapError = mapError;
exports.unwrapOr = unwrapOr;
exports.allResults = allResults;
exports.tryCatchResult = tryCatchResult;
exports.tryCatchAsyncResult = tryCatchAsyncResult;
exports.Result = Result;
exports.Ok = Ok;
exports.Err = Err;

  };
  __modules["domain/boost.js"] = function (module, exports, __require) {
/**
 * Boost aggregate, BoostBook collection, Polarity ADT, PaletteSource ADT,
 * and explicit Result-based encoding/decoding & scope precedence resolution.
 */
const { defineAdt, match } = __require("foundation/adt.js");
const { Err, Ok, isOk } = __require("foundation/result.js");
const { clamp, formatHex, normalizeHue, parseCssColor } = __require("domain/color.js");
const { Scope, formatScopeKey, matchHostnameAgainstScope, normalizeHostname, parseScopeKey, scopePrecedence } = __require("domain/scope.js");
const BOOST_BOOK_VERSION = 2;
const Polarity = defineAdt('Polarity', {
  Dark: () => ({}),
  Light: () => ({}),
  Auto: () => ({}),
});
const PaletteSource = defineAdt('PaletteSource', {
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
const BoostMatch = defineAdt('BoostMatch', {
  Matched: (scope, boost) => ({ scope, boost }),
  Unmatched: () => ({}),
});
const ConfigError = defineAdt('ConfigError', {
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
const DEFAULT_TUNING = Object.freeze({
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
function sanitizeTuning(raw = {}) {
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
function createBoost(scope, overrides = {}) {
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
function updateBoost(boost, patch = {}) {
  return createBoost(patch.scope || boost.scope, {
    ...boost,
    ...patch,
    tuning: { ...boost.tuning, ...(patch.tuning || {}) },
    updatedAt: patch.updatedAt ?? Date.now(),
  });
}
function createDefaultBoostBook() {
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
function upsertBoost(book, boost) {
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
function removeBoost(book, scope) {
  const key = formatScopeKey(scope);
  const nextEntries = { ...book.entries };
  delete nextEntries[key];
  return Object.freeze({
    ...book,
    entries: Object.freeze(nextEntries),
  });
}
function resolveBoostForHost(book, rawHostname) {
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
function encodePolarity(polarity) {
  return match(polarity, {
    Dark: () => 'dark',
    Light: () => 'light',
    Auto: () => 'auto',
  });
}
function decodePolarity(raw) {
  const map = { dark: Polarity.Dark, light: Polarity.Light, auto: Polarity.Auto };
  const ctor = map[String(raw || '').toLowerCase()];
  return ctor ? ctor() : Polarity.Dark();
}
function encodePaletteSource(source) {
  return match(source, {
    Preset: ({ presetId }) => ({ kind: 'preset', presetId }),
    TintPad: ({ hue, chroma }) => ({ kind: 'tint', hue, chroma }),
    CustomSwatches: ({ swatches }) => ({ kind: 'swatches', swatches: { ...swatches } }),
  });
}
function decodePaletteSource(raw, fallbackPreset = 'obsidian') {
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
function encodeBoost(boost) {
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
function decodeBoost(raw) {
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
function encodeBoostBook(book) {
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
function decodeBoostBook(raw) {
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

exports.sanitizeTuning = sanitizeTuning;
exports.createBoost = createBoost;
exports.updateBoost = updateBoost;
exports.createDefaultBoostBook = createDefaultBoostBook;
exports.upsertBoost = upsertBoost;
exports.removeBoost = removeBoost;
exports.resolveBoostForHost = resolveBoostForHost;
exports.encodePolarity = encodePolarity;
exports.decodePolarity = decodePolarity;
exports.encodePaletteSource = encodePaletteSource;
exports.decodePaletteSource = decodePaletteSource;
exports.encodeBoost = encodeBoost;
exports.decodeBoost = decodeBoost;
exports.encodeBoostBook = encodeBoostBook;
exports.decodeBoostBook = decodeBoostBook;
exports.BOOST_BOOK_VERSION = BOOST_BOOK_VERSION;
exports.Polarity = Polarity;
exports.PaletteSource = PaletteSource;
exports.BoostMatch = BoostMatch;
exports.ConfigError = ConfigError;
exports.DEFAULT_TUNING = DEFAULT_TUNING;

  };
  __modules["domain/color.js"] = function (module, exports, __require) {
/**
 * Domain Color algebra: Color ADT (Rgba | Oklch), ColorCategory ADT, ColorError ADT,
 * Result-based CSS parsing, exact Björn Ottosson sRGB <-> OKLCH conversions with
 * chroma-preserving gamut clamping, and WCAG 2.1 contrast guarantees.
 */
const { defineAdt, match } = __require("foundation/adt.js");
const { Err, Ok } = __require("foundation/result.js");
const Color = defineAdt('Color', {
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
const ColorCategory = defineAdt('ColorCategory', {
  Neutral: () => ({}),
  Danger: () => ({}),
  Warning: () => ({}),
  Success: () => ({}),
  Info: () => ({}),
  Accent: () => ({}),
});
const ColorError = defineAdt('ColorError', {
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
function parseCssColor(input) {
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
function toOklch(color) {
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
function toRgba(color) {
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
function formatHex(color) {
  const { r, g, b } = toRgba(color);
  const toByte = (v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}
function formatCss(color) {
  const rgba = toRgba(color);
  if (rgba.a <= 0.001) return 'transparent';
  if (rgba.a >= 0.999) return formatHex(rgba);
  return `rgba(${Math.round(rgba.r)}, ${Math.round(rgba.g)}, ${Math.round(rgba.b)}, ${Number(rgba.a.toFixed(3))})`;
}
function withAlpha(color, alpha) {
  const rgba = toRgba(color);
  return Color.Rgba(rgba.r, rgba.g, rgba.b, alpha);
}
function compositeOver(fgColor, bgColor) {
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
function relativeLuminance(color) {
  const { r, g, b } = toRgba(color);
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}
function contrastRatio(fgColor, bgColor) {
  const bg = toRgba(bgColor);
  const fgRaw = toRgba(fgColor);
  const fg = fgRaw.a < 0.999 ? compositeOver(fgRaw, bg) : fgRaw;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
function ensureContrast(fgColor, bgColor, minRatio = 4.5, options = {}) {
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
function classifyColor(color) {
  const { C, h } = toOklch(color);
  if (C < 0.032) return ColorCategory.Neutral();
  if (h >= 348 || h < 36) return ColorCategory.Danger();
  if (h >= 36 && h < 110) return ColorCategory.Warning();
  if (h >= 110 && h < 175) return ColorCategory.Success();
  if (h >= 175 && h < 272) return ColorCategory.Info();
  return ColorCategory.Accent();
}
function shiftOklch(color, mods = {}) {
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
function mixColors(c1, c2, t = 0.5) {
  const a = toOklch(c1);
  const b = toOklch(c2);
  const k = clamp(t, 0, 1);
  let dh = b.h - a.h;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  const h = a.C < 0.005 ? b.h : b.C < 0.005 ? a.h : normalizeHue(a.h + dh * k);
  return toRgba(Color.Oklch(a.L + (b.L - a.L) * k, a.C + (b.C - a.C) * k, h, a.a + (b.a - a.a) * k));
}

exports.clamp = clamp;
exports.normalizeHue = normalizeHue;
exports.parseCssColor = parseCssColor;
exports.toOklch = toOklch;
exports.toRgba = toRgba;
exports.formatHex = formatHex;
exports.formatCss = formatCss;
exports.withAlpha = withAlpha;
exports.compositeOver = compositeOver;
exports.relativeLuminance = relativeLuminance;
exports.contrastRatio = contrastRatio;
exports.ensureContrast = ensureContrast;
exports.classifyColor = classifyColor;
exports.shiftOklch = shiftOklch;
exports.mixColors = mixColors;
exports.Color = Color;
exports.ColorCategory = ColorCategory;
exports.ColorError = ColorError;

  };
  __modules["domain/scope.js"] = function (module, exports, __require) {
/**
 * Scope ADT: binds a Boost to an ExactHost, DomainFamily (e.g. amazon.*),
 * Wildcard (*.domain.tld), or Global (*) target.
 */
const { defineAdt, match } = __require("foundation/adt.js");
const { Err, Ok } = __require("foundation/result.js");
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

const DOMAIN_FAMILIES = Object.freeze({
  amazon: {
    id: 'amazon',
    matchesHost: (host) =>
      AMAZON_TLDS.some((tld) => {
        const suffix = `amazon.${tld}`;
        return host === suffix || host.endsWith(`.${suffix}`);
      }),
  },
});
const Scope = defineAdt('Scope', {
  ExactHost: (host) => ({ host: stripWww(normalizeHostname(host)) }),
  DomainFamily: (family) => ({ family: String(family).toLowerCase() }),
  Wildcard: (baseDomain) => ({ baseDomain: normalizeHostname(baseDomain) }),
  Global: () => ({}),
});
const ScopeError = defineAdt('ScopeError', {
  InvalidScopeKey: (raw) => ({
    code: 'SCOPE_INVALID_KEY',
    message: `Invalid scope key: ${String(raw)}`,
    raw,
  }),
  UnknownDomainFamily: (family) => ({
    code: 'SCOPE_UNKNOWN_FAMILY',
    message: `Unknown domain family: ${String(family)}`,
    family,
  }),
});
function normalizeHostname(input) {
  if (typeof input !== 'string') return '';
  let host = input.trim().toLowerCase();
  if (!host) return '';
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname.toLowerCase();
    } catch {
      return '';
    }
  }
  return host.replace(/\.+$/, '');
}
function stripWww(host) {
  return host.startsWith('www.') ? host.slice(4) : host;
}
function isAmazonHostname(input) {
  const host = normalizeHostname(input);
  return Boolean(host && DOMAIN_FAMILIES.amazon.matchesHost(host));
}
function detectDomainFamily(input) {
  const host = normalizeHostname(input);
  if (!host) return null;
  for (const family of Object.values(DOMAIN_FAMILIES)) {
    if (family.matchesHost(host)) return family.id;
  }
  return null;
}
function recommendedScopeForHost(input) {
  const host = normalizeHostname(input);
  if (!host) return Scope.Global();
  const family = detectDomainFamily(host);
  return family ? Scope.DomainFamily(family) : Scope.ExactHost(host);
}
function formatScopeKey(scope) {
  return match(scope, {
    ExactHost: ({ host }) => host,
    DomainFamily: ({ family }) => `${family}.*`,
    Wildcard: ({ baseDomain }) => `*.${baseDomain}`,
    Global: () => '*',
  });
}
function parseScopeKey(rawKey) {
  if (typeof rawKey !== 'string') return Err(ScopeError.InvalidScopeKey(rawKey));
  const trimmed = rawKey.trim().toLowerCase();
  if (!trimmed) return Err(ScopeError.InvalidScopeKey(rawKey));
  if (trimmed === '*') return Ok(Scope.Global());

  if (trimmed.endsWith('.*')) {
    const family = trimmed.slice(0, -2);
    if (!Object.prototype.hasOwnProperty.call(DOMAIN_FAMILIES, family)) {
      return Err(ScopeError.UnknownDomainFamily(family));
    }
    return Ok(Scope.DomainFamily(family));
  }

  if (trimmed.startsWith('*.')) {
    const base = normalizeHostname(trimmed.slice(2));
    return base ? Ok(Scope.Wildcard(base)) : Err(ScopeError.InvalidScopeKey(rawKey));
  }

  const host = normalizeHostname(trimmed);
  return host ? Ok(Scope.ExactHost(host)) : Err(ScopeError.InvalidScopeKey(rawKey));
}
function matchHostnameAgainstScope(rawHostname, scope) {
  const host = normalizeHostname(rawHostname);
  if (!host) return false;

  return match(scope, {
    ExactHost: ({ host: target }) => host === target || host === `www.${target}`,
    DomainFamily: ({ family }) => {
      const def = DOMAIN_FAMILIES[family];
      return Boolean(def && def.matchesHost(host));
    },
    Wildcard: ({ baseDomain }) => host === baseDomain || host.endsWith(`.${baseDomain}`),
    Global: () => true,
  });
}
function scopePrecedence(scope) {
  return match(scope, {
    ExactHost: () => 400,
    DomainFamily: () => 300,
    Wildcard: ({ baseDomain }) => 200 + baseDomain.length,
    Global: () => 100,
  });
}

exports.normalizeHostname = normalizeHostname;
exports.stripWww = stripWww;
exports.isAmazonHostname = isAmazonHostname;
exports.detectDomainFamily = detectDomainFamily;
exports.recommendedScopeForHost = recommendedScopeForHost;
exports.formatScopeKey = formatScopeKey;
exports.parseScopeKey = parseScopeKey;
exports.matchHostnameAgainstScope = matchHostnameAgainstScope;
exports.scopePrecedence = scopePrecedence;
exports.AMAZON_TLDS = AMAZON_TLDS;
exports.Scope = Scope;
exports.ScopeError = ScopeError;

  };
  __modules["domain/palette.js"] = function (module, exports, __require) {
/**
 * Curated presets, 2D TintPad color derivation, and ThemeResolution ADT
 * producing monotonic OKLCH elevation surfaces and WCAG AA–verified tokens.
 */
const { defineAdt, match } = __require("foundation/adt.js");
const { unwrapOr } = __require("foundation/result.js");
const { Color, clamp, contrastRatio, ensureContrast, formatHex, mixColors, normalizeHue, parseCssColor, shiftOklch, toOklch, toRgba } = __require("domain/color.js");
const PRESETS = Object.freeze({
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
    name: 'Nord',
    shortName: 'Nord',
    isDark: true,
    tint: { hue: 235, chroma: 0.28 },
    swatches: Object.freeze({ background: '#1d222c', surface: '#262d3a', text: '#eceff4', accent: '#88c0d0' }),
  }),
  'amazon-amber': Object.freeze({
    id: 'amazon-amber',
    name: 'Amazon Gold',
    shortName: 'Amazon',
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
const PRESET_LIST = Object.freeze(Object.values(PRESETS));
const ThemeResolution = defineAdt('ThemeResolution', {
  Active: (theme) => ({ theme }),
  Suspended: (reason) => ({ reason }),
});
function getPreset(presetId) {
  return Object.hasOwn(PRESETS, presetId) ? PRESETS[presetId] : PRESETS.obsidian;
}
function deriveSwatchesFromTint(hue = 250, chroma = 0.25, isDark = true) {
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
function swatchesForBoost(boost, isDark) {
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
function resolveTheme(boost, { systemPrefersDark = true } = {}) {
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

exports.getPreset = getPreset;
exports.deriveSwatchesFromTint = deriveSwatchesFromTint;
exports.swatchesForBoost = swatchesForBoost;
exports.resolveTheme = resolveTheme;
exports.PRESETS = PRESETS;
exports.PRESET_LIST = PRESET_LIST;
exports.ThemeResolution = ThemeResolution;

  };
  __modules["domain/plan.js"] = function (module, exports, __require) {
/**
 * RenderPlan ADT: pure declarative instruction compiled from ThemeResolution,
 * SiteProfile, custom CSS, and document readiness. Executed by `dom-interpreter`.
 */
const { defineAdt, match } = __require("foundation/adt.js");
const RenderPlan = defineAdt('RenderPlan', {
  Revert: () => ({}),
  PaintEarly: (theme, siteProfile, customCss) => ({
    theme,
    siteProfile,
    customCss: customCss || '',
  }),
  PaintFull: (theme, siteProfile, customCss) => ({
    theme,
    siteProfile,
    customCss: customCss || '',
  }),
});
function compileRenderPlan(themeResolution, siteProfile, customCss = '', { hasBody = true } = {}) {
  return match(themeResolution, {
    Suspended: () => RenderPlan.Revert(),
    Active: ({ theme }) =>
      hasBody
        ? RenderPlan.PaintFull(theme, siteProfile, customCss)
        : RenderPlan.PaintEarly(theme, siteProfile, customCss),
  });
}

exports.compileRenderPlan = compileRenderPlan;
exports.RenderPlan = RenderPlan;

  };
  __modules["domain/site-profile.js"] = function (module, exports, __require) {
/**
 * Composable SiteProfile values (composition over inheritance).
 * Includes the generic baseline profile and first-class Amazon layered polish.
 */
const { isAmazonHostname } = __require("domain/scope.js");
const genericProfile = Object.freeze({
  id: 'generic',
  name: 'Generic',
  matches: () => true,
  shouldPreserve: () => false,
  buildCss: () => '',
});
const amazonProfile = Object.freeze({
  id: 'amazon',
  name: 'Amazon',
  matches: (hostname) => isAmazonHostname(hostname),

  shouldPreserve: (element) => {
    if (!element) return false;
    const cls = element.classList;
    const classStr = typeof element.getAttribute === 'function' ? element.getAttribute('class') || '' : '';
    if (cls) {
      const preservedClasses = [
        'a-icon-star',
        'a-icon-star-small',
        'a-icon-star-mini',
        'a-icon-star-medium',
        'a-icon-prime',
        'a-icon-checkbox',
        'nav-search-submit',
        'nav-search-submit-text',
        's-product-image-container',
        's-image',
        'a-amazon-image',
        'aok-dm-img-container-bg',
        'gwm-navigation-left-button',
        'gwm-navigation-right-button',
        'a-carousel-goto-prevpage',
        'a-carousel-goto-nextpage',
        'feed-control-left',
        'feed-control-right',
        'a-button-primary',
      ];
      if (preservedClasses.some((name) => cls.contains(name))) return true;
      if (
        (cls.contains('a-button-inner') || cls.contains('a-button-text') || cls.contains('a-button-input')) &&
        typeof element.closest === 'function' &&
        element.closest('.a-button-primary')
      ) {
        return true;
      }
    }
    if (
      classStr.includes('_asin-container_') ||
      classStr.includes('_asin-image-container_') ||
      classStr.includes('_asin-image_') ||
      classStr.includes('_asin-metadata_') ||
      classStr.includes('_badgeLabel_')
    ) {
      return true;
    }
    if (
      typeof element.closest === 'function' &&
      element.closest('.s-product-image-container, #imgTagWrapperId, .aok-dm-img-container-bg, [class*="_asin-image-container_"], [class*="_asin-metadata_"]')
    ) {
      return true;
    }
    const id = element.id || '';
    return (
      id === 'imgTagWrapperId' ||
      id === 'landingImage' ||
      id === 'nav-search-submit-button' ||
      id === 'nav-search-submit-text' ||
      id === 'add-to-cart-button' ||
      id === 'buy-now-button'
    );
  },

  buildCss: () => {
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
${root} #nav-belt .nav-line-2,
${root} #nav-main .nav-a,
${root} #nav-main button,
${root} #nav-main span:not(.nav-alexa-brand),
${root} #nav-xshop a,
${root} #nav-xshop button,
${root} #nav-xshop span:not(.nav-alexa-brand),
${root} #nav-subnav .nav-a {
  color: var(--sb-text) !important;
}

${root} #nav-main svg [fill="#0f1111"],
${root} #nav-main svg [fill="#0F1111"],
${root} #nav-main svg [fill="#111"],
${root} #nav-main svg [fill="#111111"],
${root} #nav-main svg [fill="#232f3e"],
${root} #nav-main svg [fill="#232F3E"],
${root} #nav-main svg [fill="#000"],
${root} #nav-main svg [fill="#000000"],
${root} #nav-main svg [fill="black"] {
  fill: var(--sb-text) !important;
}

${root} #navbar .nav-line-1 {
  color: var(--sb-text-secondary) !important;
}

/* Search Bar & Magnifying Glass Sprite */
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

/* Product Grid, Tiles & Cards */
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
${root} img.a-amazon-image,
${root} img[class*="_asin-image_"],
${root} #landingImage,
${root} #imgTagWrapperId img,
${root} #altImages img,
${root} .sc-product-image {
  filter: var(--sb-product-img-filter) !important;
  transition: filter 0.16s ease !important;
}

${root} img.s-image:hover,
${root} img.a-amazon-image:hover,
${root} img[class*="_asin-image_"]:hover,
${root} #landingImage:hover,
${root} #imgTagWrapperId img:hover {
  filter: none !important;
}

/* Homepage quad-grid metadata & deal badges: NEVER multiply against dark tiles */
${root} [class*="_asin-metadata_"],
${root} [class*="_asin-metadata_"] *:not([class*="_badgeLabel_"]) {
  mix-blend-mode: normal !important;
  background-color: transparent !important;
}

${root} [class*="_badgeLabel_"],
${root} [data-a-badge-color="sx-lightning-deal-red"] .a-badge-label {
  background-color: #cc0c39 !important;
  color: #ffffff !important;
  mix-blend-mode: normal !important;
}

${root} .a-cardui-header svg [fill="#0f1111"],
${root} .a-cardui-header svg [fill="#0F1111"],
${root} .a-cardui-header svg [fill="#111"],
${root} .a-cardui-header svg [fill="#000"],
${root} .a-cardui-header svg path {
  fill: var(--sb-text-secondary) !important;
}

${root}[data-safari-boost-product-frames="on"] .s-product-image-container,
${root}[data-safari-boost-product-frames="on"] .s-image-square-aspect,
${root}[data-safari-boost-product-frames="on"] .s-image-fixed-height,
${root}[data-safari-boost-product-frames="on"] #imgTagWrapperId,
${root}[data-safari-boost-product-frames="on"] #main-image-container .imgTagWrapper,
${root}[data-safari-boost-product-frames="on"] [class*="_asin-container_"],
${root}[data-safari-boost-product-frames="on"] .aok-dm-img-container-bg {
  background-color: var(--sb-product-frame-bg) !important;
  border-radius: 10px !important;
  overflow: hidden !important;
  border: 1px solid var(--sb-border-subtle) !important;
}

${root}[data-safari-boost-product-frames="on"] .s-product-image-container a,
${root}[data-safari-boost-product-frames="on"] .s-product-image-container div,
${root}[data-safari-boost-product-frames="on"] .s-product-image-container span,
${root}[data-safari-boost-product-frames="on"] [class*="_asin-container_"] [class*="_asin-image-container_"],
${root}[data-safari-boost-product-frames="on"] [class*="_asin-container_"] a {
  background-color: transparent !important;
  border-color: transparent !important;
}

${root}[data-safari-boost-product-frames="on"] [class*="_asin-container_"] [class*="_asin-metadata_"],
${root}[data-safari-boost-product-frames="on"] [class*="_asin-container_"] [class*="_asin-metadata_"] *:not([class*="_badgeLabel_"]) {
  color: #9e0a2e !important;
}

${root}[data-safari-boost-product-frames="on"] [class*="_asin-container_"] [class*="_asin-metadata_"] [class*="_badgeLabel_"],
${root}[data-safari-boost-product-frames="on"] [class*="_asin-container_"] [class*="_asin-metadata_"] [class*="_badgeLabel_"] *,
${root} [class*="_badgeLabel_"],
${root} [class*="_badgeLabel_"] * {
  background-color: #cc0c39 !important;
  color: #ffffff !important;
  mix-blend-mode: normal !important;
}

${root}[data-safari-boost-product-frames="on"] .s-product-image-container img.s-image,
${root}[data-safari-boost-product-frames="on"] [class*="_asin-container_"] img,
${root}[data-safari-boost-product-frames="on"] .aok-dm-img-container-bg img,
${root}[data-safari-boost-product-frames="on"] #landingImage,
${root}[data-safari-boost-product-frames="on"] #imgTagWrapperId img {
  mix-blend-mode: multiply !important;
  border-radius: 8px !important;
}

/* When matte product frames are disabled, keep dark tiles & neutralize multiply so photos stay bright */
${root}:not([data-safari-boost-product-frames="on"]) [class*="_asin-container_"],
${root}:not([data-safari-boost-product-frames="on"]) .aok-dm-img-container-bg {
  background-color: var(--sb-bg2) !important;
  border-radius: 10px !important;
  border: 1px solid var(--sb-border-subtle) !important;
}

${root}:not([data-safari-boost-product-frames="on"]) img.a-amazon-image,
${root}:not([data-safari-boost-product-frames="on"]) img[class*="_asin-image_"] {
  mix-blend-mode: normal !important;
  border-radius: 8px !important;
}

/* Homepage & Feed Carousel Navigation Arrows (dark themed with crisp theme-adaptive chevrons) */
${root} .gwm-navigation-left-button,
${root} .gwm-navigation-right-button,
${root} .a-carousel-goto-prevpage,
${root} .a-carousel-goto-nextpage,
${root} .feed-control-left,
${root} .feed-control-right {
  background-color: var(--sb-bg2) !important;
  border: 1px solid var(--sb-border-strong) !important;
  border-radius: 8px !important;
  color: var(--sb-text) !important;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45) !important;
}

${root} .gwm-navigation-left-button:hover,
${root} .gwm-navigation-right-button:hover,
${root} .a-carousel-goto-prevpage:hover,
${root} .a-carousel-goto-nextpage:hover,
${root} .feed-control-left:hover,
${root} .feed-control-right:hover {
  background-color: var(--sb-bg3) !important;
}

${root} .gwm-navigation-left-button,
${root} .gwm-navigation-right-button {
  background-image: none !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
}

${root} .gwm-navigation-left-button::after,
${root} .gwm-navigation-right-button::after {
  content: "" !important;
  display: block !important;
  width: 11px !important;
  height: 11px !important;
  border-top: 2.5px solid var(--sb-text) !important;
  border-right: 2.5px solid var(--sb-text) !important;
  transform: rotate(45deg) !important;
}

/* Sidebar Filter Checkboxes */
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

/* Buy Box, Prices & Semantic Status */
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
${root} .a-price-symbol {
  color: var(--sb-text) !important;
}

${root} .a-text-price,
${root} .a-text-strike,
${root} .basisPrice {
  color: var(--sb-text-muted) !important;
}

${root} .savingsPercentage,
${root} .a-color-price,
${root} .a-color-error {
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

/* Stars & Rating Histograms */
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
${root} .a-popover-header {
  background-color: var(--sb-bg2) !important;
  color: var(--sb-text) !important;
  border-color: var(--sb-border-strong) !important;
}

${root} .a-keyvalue th,
${root} .prodDetSectionEntry {
  background-color: var(--sb-bg2) !important;
  color: var(--sb-text-secondary) !important;
}

${root} .a-keyvalue td,
${root} .prodDetAttrValue {
  background-color: var(--sb-bg1) !important;
  color: var(--sb-text) !important;
}
`;
  },
});

/**
 * Composes multiple SiteProfiles functionally into one unified SiteProfile.
 */
function composeProfiles(profiles) {
  const list = profiles.filter(Boolean);
  const primary = list[0] || genericProfile;
  return Object.freeze({
    id: primary.id,
    name: primary.name,
    matches: (hostname) => list.some((p) => p.matches(hostname)),
    shouldPreserve: (element) => list.some((p) => p.shouldPreserve(element)),
    buildCss: (theme) => list.map((p) => p.buildCss(theme)).filter(Boolean).join('\n'),
  });
}

const SITE_PROFILES = Object.freeze([amazonProfile]);
function resolveSiteProfile(hostname) {
  const matched = SITE_PROFILES.filter((p) => p.matches(hostname));
  return matched.length > 0 ? composeProfiles(matched) : genericProfile;
}

exports.composeProfiles = composeProfiles;
exports.resolveSiteProfile = resolveSiteProfile;
exports.genericProfile = genericProfile;
exports.amazonProfile = amazonProfile;

  };
  __modules["interpreters/dom-interpreter.js"] = function (module, exports, __require) {
/**
 * DOM Interpreter: executes pure `RenderPlan` and `SurfaceDecision` ADTs against a `DomPort`.
 * Records every element's original inline styles, computed snapshot, and applied paint so that
 * re-theming starts from the page's own styles and teardown never clobbers later page writes.
 */
const { defineAdt, match } = __require("foundation/adt.js");
const { Err, Ok, isOk, tryCatchResult } = __require("foundation/result.js");
const { compositeOver, parseCssColor } = __require("domain/color.js");
const { decideBackground, decideBackgroundImage, decideBlendMode, decideBorder, decideBoxShadow, decideText, gradientBackdrop, isProtectedMedia } = __require("domain/surface.js");
const { STYLE_IDS, compileStylesheets } = __require("interpreters/stylesheet.js");
const DomError = defineAdt('DomError', {
  DocumentUnavailable: () => ({ code: 'DOM_UNAVAILABLE', message: 'Document root is unavailable' }),
  ExecutionFailed: (message) => ({ code: 'DOM_EXECUTION_FAILED', message }),
});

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

const TRACKED_PROPS = Object.freeze([
  'background-color',
  'color',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'background-image',
  'box-shadow',
  'mix-blend-mode',
]);

const TRANSITION_GUARD_CSS = '*, *::before, *::after { transition: none !important; }';

function restoreProp(el, cssProp, orig) {
  if (orig.value) {
    el.style.setProperty(cssProp, orig.value, orig.priority || '');
  } else {
    el.style.removeProperty(cssProp);
  }
}

function upsertStyle(doc, id, css) {
  const existing = doc.getElementById(id);
  if (!css || !css.trim()) {
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    return;
  }
  const el = existing || doc.createElement('style');
  if (!existing) {
    el.id = id;
    el.setAttribute('data-safari-boost-style', '1');
    const host = doc.head || doc.documentElement;
    if (host) host.appendChild(el);
  }
  if (el.textContent !== css) el.textContent = css;
}

function removeAllStyles(doc) {
  for (const id of Object.values(STYLE_IDS)) {
    const el = doc.getElementById(id);
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }
}

/**
 * Factory creating a DOM interpreter bound to `{ doc, win }` port.
 */
function createDomInterpreter({ doc, win }) {
  let snapshots = new WeakMap();
  const mappedElements = new Set();

  let activeTheme = null;
  let activeProfile = null;
  let observerHandle = null;
  const pendingNodes = new Set();
  const removedNodes = new Set();
  let frameScheduled = false;
  let internalMutation = false;

  function captureSnapshot(el) {
    const existing = snapshots.get(el);
    if (existing) return existing;

    const computed = win.getComputedStyle(el) || {};
    const hadStyleAttr = el.hasAttribute('style');
    const inlineProps = {};
    for (const cssProp of TRACKED_PROPS) {
      inlineProps[cssProp] = {
        value: el.style.getPropertyValue(cssProp),
        priority: el.style.getPropertyPriority(cssProp),
      };
    }

    const record = {
      hadStyleAttr,
      inlineProps,
      applied: new Map(),
      computed: {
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
        mixBlendMode: computed.mixBlendMode || 'normal',
        fontSize: computed.fontSize || '16px',
      },
      effectiveBgColor: null,
    };
    snapshots.set(el, record);
    return record;
  }

  function isPaintable(node) {
    if (!node || node.nodeType !== 1 || !node.style) return false;
    const tag = String(node.tagName || '').toUpperCase();
    return !SKIP_TAGS.has(tag) && tag !== 'HTML' && tag !== 'BODY' && node.getAttribute('data-safari-boost-style') !== '1';
  }

  function walkElements(node, visit) {
    if (!node || node.nodeType !== 1) return;
    visit(node);
    const children = node.children || [];
    for (let i = 0; i < children.length; i++) walkElements(children[i], visit);
  }

  // Reads the whole subtree before any write, so children never observe a painted parent
  // and the browser recalculates style once instead of once per element.
  function captureSubtree(root) {
    walkElements(root, (el) => {
      if (isPaintable(el)) captureSnapshot(el);
    });
  }

  function clearPaint(el, rec, cssProp) {
    if (!rec.applied.has(cssProp)) return;
    // A differing value means the page has since written its own style: leave it alone
    if (el.style.getPropertyValue(cssProp) === rec.applied.get(cssProp)) {
      restoreProp(el, cssProp, rec.inlineProps[cssProp]);
    }
    rec.applied.delete(cssProp);
  }

  function applyPaint(el, rec, cssProp, value) {
    if (value === null) {
      clearPaint(el, rec, cssProp);
      return;
    }
    el.style.setProperty(cssProp, value, 'important');
    rec.applied.set(cssProp, el.style.getPropertyValue(cssProp));
  }

  function interpretDecision(el, rec, cssProp, decision) {
    applyPaint(
      el,
      rec,
      cssProp,
      match(decision, {
        Preserve: () => null,
        Transparent: () => null,
        RemapSolid: ({ css }) => css,
        RemapGradient: ({ css }) => css,
        RemapShadow: ({ css }) => css,
        RemapBlendMode: ({ value }) => value,
      })
    );
  }

  function syncMapped(el, rec) {
    if (rec.applied.size > 0) {
      mappedElements.add(el);
      el.setAttribute('data-sb-mapped', '1');
      return;
    }
    mappedElements.delete(el);
    el.removeAttribute('data-sb-mapped');
    if (!rec.hadStyleAttr && !el.style.cssText) el.removeAttribute('style');
  }

  function releaseElement(el) {
    const rec = snapshots.get(el);
    if (!rec) return;
    for (const cssProp of TRACKED_PROPS) clearPaint(el, rec, cssProp);
    if (mappedElements.has(el)) syncMapped(el, rec);
    snapshots.delete(el);
  }

  function releaseAll() {
    for (const el of Array.from(mappedElements)) releaseElement(el);
    snapshots = new WeakMap();
  }

  function inheritedBgColor(el) {
    let cursor = el && el.parentElement;
    while (cursor) {
      const rec = snapshots.get(cursor);
      if (rec && rec.effectiveBgColor) return rec.effectiveBgColor;
      cursor = cursor.parentElement;
    }
    return activeTheme ? activeTheme.colors.bg0 : null;
  }

  function interpretElement(el, parentBgColor) {
    if (!activeTheme || !isPaintable(el)) return parentBgColor;
    const tag = String(el.tagName).toUpperCase();
    const rec = captureSnapshot(el);
    const orig = rec.computed;

    if (activeProfile && activeProfile.shouldPreserve(el)) {
      rec.effectiveBgColor = parentBgColor;
      return parentBgColor;
    }

    // Neutralize darkening blend modes over dark surfaces, for media and regular elements alike
    interpretDecision(el, rec, 'mix-blend-mode', decideBlendMode(orig.mixBlendMode, parentBgColor, activeTheme));

    if (isProtectedMedia(tag, orig.backgroundImage)) {
      syncMapped(el, rec);
      rec.effectiveBgColor = parentBgColor;
      return parentBgColor;
    }

    const isInteractive = INTERACTIVE_TAGS.has(tag) || el.getAttribute('role') === 'button';
    const isLink = tag === 'A';
    const isLargeText = (parseFloat(orig.fontSize) || 16) >= 24;

    // 1. Background color, composited so translucent fills yield the color actually seen
    const bgDecision = decideBackground(orig.backgroundColor, activeTheme, { isInteractive });
    interpretDecision(el, rec, 'background-color', bgDecision);
    const solidBg = match(bgDecision, {
      RemapSolid: ({ color }) => compositeOver(color, parentBgColor),
      Preserve: () => {
        const parsed = parseCssColor(orig.backgroundColor);
        return isOk(parsed) ? compositeOver(parsed.value, parentBgColor) : parentBgColor;
      },
      _: () => parentBgColor,
    });

    // 2. Gradient layered above the background color
    const gradDecision = decideBackgroundImage(orig.backgroundImage, activeTheme);
    interpretDecision(el, rec, 'background-image', gradDecision);
    const paintedImage = match(gradDecision, {
      RemapGradient: ({ css }) => css,
      _: () => orig.backgroundImage,
    });
    const effectiveBgColor = gradientBackdrop(paintedImage, solidBg);

    // 3. Text (WCAG AA contrast-verified against effectiveBgColor)
    interpretDecision(el, rec, 'color', decideText(orig.color, effectiveBgColor, activeTheme, { isLink, isLargeText }));

    // 4. Visible borders
    const sides = [
      ['border-top-color', orig.borderTopColor, orig.borderTopWidth],
      ['border-right-color', orig.borderRightColor, orig.borderRightWidth],
      ['border-bottom-color', orig.borderBottomColor, orig.borderBottomWidth],
      ['border-left-color', orig.borderLeftColor, orig.borderLeftWidth],
    ];
    for (const [cssProp, color, width] of sides) {
      if (parseFloat(width) > 0) {
        interpretDecision(el, rec, cssProp, decideBorder(color, effectiveBgColor, activeTheme));
      }
    }

    // 5. Box shadow
    interpretDecision(el, rec, 'box-shadow', decideBoxShadow(orig.boxShadow, activeTheme));

    syncMapped(el, rec);
    rec.effectiveBgColor = effectiveBgColor;
    return effectiveBgColor;
  }

  function interpretSubtree(node, parentBgColor) {
    if (!node || node.nodeType !== 1) return;
    const nextBg = interpretElement(node, parentBgColor);
    const children = node.children || [];
    for (let i = 0; i < children.length; i++) {
      interpretSubtree(children[i], nextBg);
    }
  }

  function flushPending() {
    frameScheduled = false;
    const batch = Array.from(pendingNodes);
    const removed = Array.from(removedNodes);
    pendingNodes.clear();
    removedNodes.clear();
    if (!activeTheme) return;
    internalMutation = true;
    try {
      // Nodes that left the page (not merely moved) must not stay referenced by mappedElements
      for (const node of removed) {
        if (!node.isConnected) walkElements(node, releaseElement);
      }
      const connected = batch.filter((node) => node.isConnected);
      connected.forEach(captureSubtree);
      for (const node of connected) interpretSubtree(node, inheritedBgColor(node));
    } finally {
      internalMutation = false;
    }
  }

  function ensureObserver() {
    if (observerHandle || !doc.documentElement) return;
    observerHandle = win.observeMutations(doc.documentElement, (records) => {
      if (internalMutation || !activeTheme) return;
      let queued = false;
      for (const rec of records) {
        for (const [nodes, queue] of [[rec.addedNodes, pendingNodes], [rec.removedNodes, removedNodes]]) {
          for (const node of Array.from(nodes || [])) {
            if (node.nodeType === 1 && node.getAttribute('data-safari-boost-style') !== '1') {
              queue.add(node);
              queued = true;
            }
          }
        }
      }
      if (queued && !frameScheduled) {
        frameScheduled = true;
        win.scheduleFrame(flushPending);
      }
    });
  }

  function stopObserver() {
    if (observerHandle) {
      observerHandle.disconnect();
      observerHandle = null;
    }
    pendingNodes.clear();
    removedNodes.clear();
  }

  function paintSheetsAndRoot(theme, siteProfile, customCss) {
    const html = doc.documentElement;
    html.setAttribute('data-safari-boost', 'on');
    html.setAttribute('data-safari-boost-mode', theme.isDark ? 'dark' : 'light');
    if (siteProfile && siteProfile.id !== 'generic') {
      html.setAttribute('data-safari-boost-site', siteProfile.id);
    } else {
      html.removeAttribute('data-safari-boost-site');
    }
    if (theme.tuning.preserveWhiteProductCards) {
      html.setAttribute('data-safari-boost-product-frames', 'on');
    } else {
      html.removeAttribute('data-safari-boost-product-frames');
    }
    for (const sheet of compileStylesheets(theme, siteProfile, customCss)) {
      upsertStyle(doc, sheet.id, sheet.css);
    }
  }

  /**
   * Repaints from the page's own styles: drops all previous paint, then captures and maps the tree.
   * Transitions are suppressed meanwhile, since a running one would make computed colors stale.
   */
  function repaintDocument(theme, siteProfile, customCss) {
    const guard = doc.createElement('style');
    guard.setAttribute('data-safari-boost-style', '1');
    guard.textContent = TRANSITION_GUARD_CSS;
    (doc.head || doc.documentElement).appendChild(guard);
    try {
      releaseAll();
      paintSheetsAndRoot(theme, siteProfile, customCss);
      if (doc.body) {
        captureSubtree(doc.body);
        interpretSubtree(doc.body, theme.colors.bg0);
        // Commit the painted styles before transitions come back, or they would animate from the old ones
        void doc.body.offsetHeight;
      }
    } finally {
      guard.parentNode.removeChild(guard);
    }
  }

  function revertAll() {
    stopObserver();
    internalMutation = true;
    try {
      releaseAll();
      removeAllStyles(doc);
      const html = doc.documentElement;
      if (html) {
        html.removeAttribute('data-safari-boost');
        html.removeAttribute('data-safari-boost-mode');
        html.removeAttribute('data-safari-boost-site');
        html.removeAttribute('data-safari-boost-product-frames');
      }
      activeTheme = null;
      activeProfile = null;
    } finally {
      internalMutation = false;
    }
  }

  function execute(plan) {
    if (!doc || !doc.documentElement) {
      return Err(DomError.DocumentUnavailable());
    }

    return tryCatchResult(
      () =>
        match(plan, {
          Revert: () => {
            revertAll();
            return { applied: false, mappedCount: 0 };
          },
          PaintEarly: ({ theme, siteProfile, customCss }) => {
            activeTheme = theme;
            activeProfile = siteProfile;
            internalMutation = true;
            try {
              paintSheetsAndRoot(theme, siteProfile, customCss);
            } finally {
              internalMutation = false;
            }
            return { applied: true, mappedCount: mappedElements.size };
          },
          PaintFull: ({ theme, siteProfile, customCss }) => {
            activeTheme = theme;
            activeProfile = siteProfile;
            internalMutation = true;
            try {
              repaintDocument(theme, siteProfile, customCss);
              ensureObserver();
            } finally {
              internalMutation = false;
            }
            return { applied: true, mappedCount: mappedElements.size };
          },
        }),
      (err) => DomError.ExecutionFailed(String(err && err.message ? err.message : err))
    );
  }

  return Object.freeze({
    execute,
    isActive: () => Boolean(activeTheme),
    mappedCount: () => mappedElements.size,
  });
}

exports.createDomInterpreter = createDomInterpreter;
exports.DomError = DomError;

  };
  __modules["domain/surface.js"] = function (module, exports, __require) {
/**
 * Pure SurfaceDecision ADT and perceptual remapping rules for page elements.
 * Zero DOM dependencies — returns tagged verdicts interpreted by `dom-interpreter`.
 */
const { defineAdt, match } = __require("foundation/adt.js");
const { isOk } = __require("foundation/result.js");
const { Color, clamp, classifyColor, compositeOver, contrastRatio, ensureContrast, formatCss, mixColors, parseCssColor, toOklch, toRgba, withAlpha } = __require("domain/color.js");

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
const SurfaceDecision = defineAdt('SurfaceDecision', {
  Preserve: () => ({}),
  Transparent: () => ({}),
  RemapSolid: (color) => ({ color, css: formatCss(color) }),
  RemapGradient: (css) => ({ css }),
  RemapShadow: (css) => ({ css }),
  RemapBlendMode: (value) => ({ value }),
});
function isProtectedMedia(tagName, backgroundImage) {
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
function decideBackground(cssColor, theme, options = {}) {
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
function decideText(cssColor, effectiveBgColor, theme, options = {}) {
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
function decideBorder(cssColor, effectiveBgColor, theme) {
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
function decideBackgroundImage(cssBgImage, theme) {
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
function gradientBackdrop(cssBgImage, baseColor) {
  if (!cssBgImage || /url\s*\(/i.test(cssBgImage) || !/gradient\s*\(/i.test(cssBgImage)) return baseColor;
  const stops = (cssBgImage.match(COLOR_TOKEN_RE) || [])
    .map(parseCssColor)
    .filter(isOk)
    .map(({ value }) => compositeOver(value, baseColor));
  if (stops.length === 0) return baseColor;
  const mean = (channel) => stops.reduce((sum, stop) => sum + stop[channel], 0) / stops.length;
  return Color.Rgba(mean('r'), mean('g'), mean('b'), 1);
}
function decideBoxShadow(cssBoxShadow, theme) {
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
function decideBlendMode(cssMixBlendMode, effectiveBgColor, theme) {
  if (!theme || !theme.isDark) return SurfaceDecision.Preserve();
  const mode = String(cssMixBlendMode || 'normal').trim().toLowerCase();
  if (!DARKENING_BLEND_MODES.has(mode)) return SurfaceDecision.Preserve();
  const bg = effectiveBgColor || theme.colors.bg0;
  return toOklch(bg).L < 0.52 ? SurfaceDecision.RemapBlendMode('normal') : SurfaceDecision.Preserve();
}

exports.isProtectedMedia = isProtectedMedia;
exports.decideBackground = decideBackground;
exports.decideText = decideText;
exports.decideBorder = decideBorder;
exports.decideBackgroundImage = decideBackgroundImage;
exports.gradientBackdrop = gradientBackdrop;
exports.decideBoxShadow = decideBoxShadow;
exports.decideBlendMode = decideBlendMode;
exports.SurfaceDecision = SurfaceDecision;

  };
  __modules["interpreters/stylesheet.js"] = function (module, exports, __require) {
/**
 * Pure stylesheet compiler: Theme + SiteProfile + custom CSS -> declarative StylesheetSpecs.
 */
const STYLE_IDS = Object.freeze({
  base: 'safari-boost-theme',
  site: 'safari-boost-site',
  custom: 'safari-boost-custom',
});
function compileBaseCss(theme) {
  const h = theme.hex;
  const imgDim = theme.tuning.imageDim;
  const imgBrightness = Number(Math.max(0.5, 1 - imgDim).toFixed(3));
  const imageFilter = theme.isDark && imgDim > 0.005 ? `brightness(${imgBrightness})` : 'none';
  const productBrightness = Number(Math.max(0.65, 1 - imgDim * 0.75).toFixed(3));
  const productFilter = theme.isDark && imgDim > 0.005 ? `brightness(${productBrightness})` : 'none';
  const colorScheme = theme.isDark ? 'dark' : 'light';

  return `
:root[data-safari-boost="on"] {
  color-scheme: ${colorScheme} !important;
  --sb-bg0: ${h.bg0};
  --sb-bg1: ${h.bg1};
  --sb-bg2: ${h.bg2};
  --sb-bg3: ${h.bg3};
  --sb-border-subtle: ${h.borderSubtle};
  --sb-border-strong: ${h.borderStrong};
  --sb-text: ${h.textPrimary};
  --sb-text-secondary: ${h.textSecondary};
  --sb-text-muted: ${h.textMuted};
  --sb-accent: ${h.accent};
  --sb-accent-hover: ${h.accentHover};
  --sb-accent-soft: ${h.accentSoft};
  --sb-accent-text: ${h.accentText};
  --sb-link: ${h.link};
  --sb-link-hover: ${h.linkHover};
  --sb-success: ${h.success};
  --sb-warning: ${h.warning};
  --sb-danger: ${h.danger};
  --sb-info: ${h.info};
  --sb-star-gold: ${h.starGold};
  --sb-product-frame-bg: ${h.productFrameBg};
  --sb-image-filter: ${imageFilter};
  --sb-product-img-filter: ${productFilter};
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

/* Media & Image Protection: never invert photos/videos/canvas */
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
function compileStylesheets(theme, siteProfile, customCss = '') {
  return Object.freeze([
    { id: STYLE_IDS.base, css: compileBaseCss(theme) },
    { id: STYLE_IDS.site, css: siteProfile ? siteProfile.buildCss(theme) : '' },
    { id: STYLE_IDS.custom, css: customCss || '' },
  ]);
}

exports.compileBaseCss = compileBaseCss;
exports.compileStylesheets = compileStylesheets;
exports.STYLE_IDS = STYLE_IDS;

  };
  __modules["interpreters/ports.js"] = function (module, exports, __require) {
/**
 * Composable Port Adapters for browser/Safari APIs and in-memory test fakes.
 * Wraps every fallible host boundary in explicit `Result` values.
 */
const { Err, Ok, tryCatchAsyncResult, tryCatchResult } = __require("foundation/result.js");
const { ProtocolError, encodeRuntimeCommand } = __require("domain/protocol.js");
const { StorageError } = __require("interpreters/storage-interpreter.js");
function getExtensionApi() {
  if (typeof globalThis.browser !== 'undefined') return globalThis.browser;
  if (typeof globalThis.chrome !== 'undefined') return globalThis.chrome;
  return null;
}
function createBrowserStoragePort(ext = getExtensionApi()) {
  if (!ext || !ext.storage || !ext.storage.local) return null;
  return Object.freeze({
    get: (key) =>
      tryCatchAsyncResult(
        async () => {
          const data = await ext.storage.local.get(key);
          return data ? data[key] : null;
        },
        (err) => StorageError.ReadFailed(String(err && err.message ? err.message : err))
      ),
    set: (key, value) =>
      tryCatchAsyncResult(
        async () => {
          await ext.storage.local.set({ [key]: value });
          return undefined;
        },
        (err) => StorageError.WriteFailed(String(err && err.message ? err.message : err))
      ),
    onChange: (key, cb) => {
      if (!ext.storage.onChanged) return () => {};
      const listener = (changes, area) => {
        if (area === 'local' && changes[key]) {
          cb(changes[key].newValue);
        }
      };
      ext.storage.onChanged.addListener(listener);
      return () => ext.storage.onChanged.removeListener(listener);
    },
  });
}
function createSessionFastCachePort(win = typeof window !== 'undefined' ? window : null) {
  if (!win) return null;
  return Object.freeze({
    getItem: (key) =>
      tryCatchResult(
        () => win.sessionStorage.getItem(key),
        (err) => StorageError.ReadFailed(String(err && err.message ? err.message : err))
      ),
    setItem: (key, value) =>
      tryCatchResult(
        () => {
          win.sessionStorage.setItem(key, value);
          return undefined;
        },
        (err) => StorageError.WriteFailed(String(err && err.message ? err.message : err))
      ),
    removeItem: (key) =>
      tryCatchResult(
        () => {
          win.sessionStorage.removeItem(key);
          return undefined;
        },
        (err) => StorageError.WriteFailed(String(err && err.message ? err.message : err))
      ),
  });
}
function createBrowserDomPort(doc = document, win = window) {
  return Object.freeze({
    doc,
    win: Object.freeze({
      getComputedStyle: (el) => win.getComputedStyle(el),
      scheduleFrame: (fn) =>
        typeof win.requestAnimationFrame === 'function'
          ? win.requestAnimationFrame(fn)
          : setTimeout(fn, 16),
      observeMutations: (target, cb) => {
        if (typeof win.MutationObserver !== 'function') return { disconnect: () => {} };
        const obs = new win.MutationObserver(cb);
        obs.observe(target, { childList: true, subtree: true });
        return { disconnect: () => obs.disconnect() };
      },
      prefersDark: () => {
        const res = tryCatchResult(
          () => Boolean(win.matchMedia && win.matchMedia('(prefers-color-scheme: dark)').matches),
          () => true
        );
        return res._tag === 'Ok' ? res.value : true;
      },
      onSystemSchemeChange: (cb) => {
        const res = tryCatchResult(
          () => {
            const mq = win.matchMedia && win.matchMedia('(prefers-color-scheme: dark)');
            if (!mq) return () => {};
            const handler = (e) => cb(Boolean(e.matches));
            if (typeof mq.addEventListener === 'function') {
              mq.addEventListener('change', handler);
              return () => mq.removeEventListener('change', handler);
            }
            if (typeof mq.addListener === 'function') {
              mq.addListener(handler);
              return () => mq.removeListener(handler);
            }
            return () => {};
          },
          () => () => {}
        );
        return res._tag === 'Ok' ? res.value : () => {};
      },
    }),
  });
}
function createBrowserTabPort(ext = getExtensionApi()) {
  if (!ext || !ext.tabs) return null;
  return Object.freeze({
    queryActiveTab: () =>
      tryCatchAsyncResult(
        async () => {
          const tabs = await ext.tabs.query({ active: true, currentWindow: true });
          return (tabs && tabs[0]) || null;
        },
        (err) => ProtocolError.DeliveryFailed(String(err && err.message ? err.message : err))
      ),
    sendCommand: (tabId, command) => {
      if (!tabId) return Promise.resolve(Err(ProtocolError.DeliveryFailed('No active tab ID')));
      return tryCatchAsyncResult(
        async () => ext.tabs.sendMessage(tabId, encodeRuntimeCommand(command)),
        (err) => ProtocolError.DeliveryFailed(String(err && err.message ? err.message : err))
      );
    },
  });
}
function createMemoryStoragePort(initial = {}) {
  const store = { ...initial };
  const listeners = new Set();
  return Object.freeze({
    get: async (key) => Ok(Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null),
    set: async (key, value) => {
      store[key] = value;
      for (const l of listeners) l(key, value);
      return Ok(undefined);
    },
    onChange: (key, cb) => {
      const fn = (k, v) => {
        if (k === key) cb(v);
      };
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  });
}
function createMemoryFastCachePort() {
  const map = new Map();
  return Object.freeze({
    getItem: (key) => Ok(map.has(key) ? map.get(key) : null),
    setItem: (key, val) => {
      map.set(key, String(val));
      return Ok(undefined);
    },
    removeItem: (key) => {
      map.delete(key);
      return Ok(undefined);
    },
  });
}

exports.getExtensionApi = getExtensionApi;
exports.createBrowserStoragePort = createBrowserStoragePort;
exports.createSessionFastCachePort = createSessionFastCachePort;
exports.createBrowserDomPort = createBrowserDomPort;
exports.createBrowserTabPort = createBrowserTabPort;
exports.createMemoryStoragePort = createMemoryStoragePort;
exports.createMemoryFastCachePort = createMemoryFastCachePort;

  };
  __modules["domain/protocol.js"] = function (module, exports, __require) {
/**
 * RuntimeCommand ADT and explicit Result codec for Popup <-> Content messaging.
 */
const { defineAdt, match } = __require("foundation/adt.js");
const { Err, Ok, flatMapResult } = __require("foundation/result.js");
const { decodeBoost, encodeBoost } = __require("domain/boost.js");
const RuntimeCommand = defineAdt('RuntimeCommand', {
  PreviewBoost: (boost) => ({ boost }),
  ApplyBoost: (boost) => ({ boost }),
  ResetBoost: () => ({}),
  QueryPageStatus: () => ({}),
});
const ProtocolError = defineAdt('ProtocolError', {
  InvalidMessage: (reason) => ({
    code: 'PROTOCOL_INVALID_MESSAGE',
    message: `Invalid runtime message: ${reason}`,
    reason,
  }),
  UnknownCommand: (type) => ({
    code: 'PROTOCOL_UNKNOWN_COMMAND',
    message: `Unknown runtime command: ${String(type)}`,
    type,
  }),
  DeliveryFailed: (message) => ({
    code: 'PROTOCOL_DELIVERY_FAILED',
    message: `Runtime message delivery failed: ${message}`,
  }),
});
function encodeRuntimeCommand(command) {
  return match(command, {
    PreviewBoost: ({ boost }) => ({ type: 'PREVIEW_BOOST', boost: encodeBoost(boost) }),
    ApplyBoost: ({ boost }) => ({ type: 'APPLY_BOOST', boost: encodeBoost(boost) }),
    ResetBoost: () => ({ type: 'RESET_BOOST' }),
    QueryPageStatus: () => ({ type: 'GET_PAGE_STATUS' }),
  });
}

const DECODERS = Object.freeze({
  PREVIEW_BOOST: (raw) => flatMapResult(decodeBoost(raw.boost), (boost) => Ok(RuntimeCommand.PreviewBoost(boost))),
  APPLY_BOOST: (raw) => flatMapResult(decodeBoost(raw.boost), (boost) => Ok(RuntimeCommand.ApplyBoost(boost))),
  RESET_BOOST: () => Ok(RuntimeCommand.ResetBoost()),
  GET_PAGE_STATUS: () => Ok(RuntimeCommand.QueryPageStatus()),
});
function decodeRuntimeCommand(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.type !== 'string') {
    return Err(ProtocolError.InvalidMessage('Missing command type'));
  }
  const decode = DECODERS[raw.type];
  return decode ? decode(raw) : Err(ProtocolError.UnknownCommand(raw.type));
}

exports.encodeRuntimeCommand = encodeRuntimeCommand;
exports.decodeRuntimeCommand = decodeRuntimeCommand;
exports.RuntimeCommand = RuntimeCommand;
exports.ProtocolError = ProtocolError;

  };
  __modules["interpreters/storage-interpreter.js"] = function (module, exports, __require) {
/**
 * Storage Interpreter: persists & decodes BoostBook via an injected StoragePort
 * and manages the synchronous zero-FOUC FastCachePort with explicit Result handling.
 */
const { defineAdt, match } = __require("foundation/adt.js");
const { Err, Ok, flatMapResult, mapResult, tryCatchResult } = __require("foundation/result.js");
const { createDefaultBoostBook, decodeBoost, decodeBoostBook, encodeBoost, encodeBoostBook } = __require("domain/boost.js");
const BOOST_BOOK_STORAGE_KEY = 'safariBoostBookV2';
const FAST_CACHE_STORAGE_KEY = '__safari_boost_fast_cache_v2__';
const StorageError = defineAdt('StorageError', {
  Unavailable: () => ({ code: 'STORAGE_UNAVAILABLE', message: 'Storage port unavailable' }),
  ReadFailed: (message) => ({ code: 'STORAGE_READ_FAILED', message }),
  WriteFailed: (message) => ({ code: 'STORAGE_WRITE_FAILED', message }),
  CacheMiss: () => ({ code: 'FAST_CACHE_MISS', message: 'No matching fast-cache entry' }),
});
function createStorageInterpreter(storagePort, fastCachePort) {
  async function loadBoostBook() {
    if (!storagePort) return Err(StorageError.Unavailable());
    const rawRes = await storagePort.get(BOOST_BOOK_STORAGE_KEY);
    return match(rawRes, {
      Err: ({ error }) => Err(error),
      Ok: ({ value }) => {
        if (value == null) return Ok(createDefaultBoostBook());
        return match(decodeBoostBook(value), {
          Ok: ({ value: book }) => Ok(book),
          Err: () => Ok(createDefaultBoostBook()),
        });
      },
    });
  }

  async function saveBoostBook(book) {
    if (!storagePort) return Err(StorageError.Unavailable());
    return storagePort.set(BOOST_BOOK_STORAGE_KEY, encodeBoostBook(book));
  }

  function readFastCache(hostname) {
    if (!fastCachePort) return Err(StorageError.CacheMiss());
    const rawRes = fastCachePort.getItem(FAST_CACHE_STORAGE_KEY);
    return flatMapResult(rawRes, (raw) => {
      if (!raw) return Err(StorageError.CacheMiss());
      const parsedRes = tryCatchResult(
        () => JSON.parse(raw),
        () => StorageError.CacheMiss()
      );
      return flatMapResult(parsedRes, (parsed) => {
        if (!parsed || parsed.hostname !== hostname || !parsed.boost) {
          return Err(StorageError.CacheMiss());
        }
        return decodeBoost(parsed.boost);
      });
    });
  }

  function writeFastCache(hostname, boost) {
    if (!fastCachePort) return Ok(undefined);
    if (!boost || !boost.enabled) {
      return fastCachePort.removeItem(FAST_CACHE_STORAGE_KEY);
    }
    const serialized = JSON.stringify({ hostname, boost: encodeBoost(boost) });
    return fastCachePort.setItem(FAST_CACHE_STORAGE_KEY, serialized);
  }

  function subscribeChanges(onBookChanged) {
    if (!storagePort || typeof storagePort.onChange !== 'function') return () => {};
    return storagePort.onChange(BOOST_BOOK_STORAGE_KEY, (newValue) => {
      const bookRes = newValue == null ? Ok(createDefaultBoostBook()) : decodeBoostBook(newValue);
      mapResult(bookRes, (book) => onBookChanged(book));
    });
  }

  return Object.freeze({
    loadBoostBook,
    saveBoostBook,
    readFastCache,
    writeFastCache,
    subscribeChanges,
  });
}

exports.createStorageInterpreter = createStorageInterpreter;
exports.BOOST_BOOK_STORAGE_KEY = BOOST_BOOK_STORAGE_KEY;
exports.FAST_CACHE_STORAGE_KEY = FAST_CACHE_STORAGE_KEY;
exports.StorageError = StorageError;

  };
  __modules["interpreters/runtime-interpreter.js"] = function (module, exports, __require) {
/**
 * Runtime Command Interpreter: decodes raw runtime messages into `RuntimeCommand` ADT
 * and dispatches exhaustively via `match()` — zero `if (msg.type === ...)` chains.
 */
const { match } = __require("foundation/adt.js");
const { mapResult } = __require("foundation/result.js");
const { decodeRuntimeCommand } = __require("domain/protocol.js");
function createRuntimeInterpreter(handlers) {
  function handleRawMessage(raw) {
    return mapResult(decodeRuntimeCommand(raw), (command) =>
      match(command, {
        PreviewBoost: ({ boost }) => handlers.onPreviewBoost(boost),
        ApplyBoost: ({ boost }) => handlers.onApplyBoost(boost),
        ResetBoost: () => handlers.onResetBoost(),
        QueryPageStatus: () => handlers.onQueryPageStatus(),
      })
    );
  }

  return Object.freeze({ handleRawMessage });
}

exports.createRuntimeInterpreter = createRuntimeInterpreter;

  };
  __require("apps/content.js");
})();
