/* Built by SiteTint v2 build pipeline — do not edit directly */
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
  let queuedPreview = null;
  let paintedPlan = '';

  function applyBoost(boost, { persistCache = true } = {}) {
    currentBoost = boost;
    if (persistCache) storage.writeFastCache(hostname, boost);

    const resolution = resolveTheme(boost, { systemPrefersDark: domPort.win.prefersDark() });
    const plan = compileRenderPlan(resolution, siteProfile, boost ? boost.customCss : '', {
      hasBody: Boolean(document.body),
    });
    // Releasing a slider previews, applies, and stores one theme: only the first needs a repaint.
    // While the page still loads, repainting also picks up late styles, so nothing is skipped then.
    const planKey = JSON.stringify(plan);
    if (planKey === paintedPlan && document.readyState === 'complete') return { ok: true, active: dom.isActive() };
    const res = dom.execute(plan);
    paintedPlan = isOk(res) ? planKey : '';
    if (isErr(res)) console.warn(`[SiteTint] ${res.error.code}: ${res.error.message}`);
    return { ok: isOk(res), active: dom.isActive() };
  }

  // Dragging a slider sends previews faster than a large page repaints: paint only the latest per frame
  function previewBoost(boost) {
    isPreviewing = true;
    const isScheduled = queuedPreview !== null;
    queuedPreview = boost;
    if (isScheduled) return;
    domPort.win.scheduleFrame(() => {
      const latest = queuedPreview;
      queuedPreview = null;
      if (latest) applyBoost(latest, { persistCache: false });
    });
  }

  function endPreview() {
    isPreviewing = false;
    queuedPreview = null;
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
    endPreview();
    applyBook(book);
  });

  // 6. Interpret live RuntimeCommands from Popup UI via ADT match
  if (ext && ext.runtime && ext.runtime.onMessage) {
    const runtime = createRuntimeInterpreter({
      onPreviewBoost: (boost) => {
        previewBoost(boost);
        return { ok: true, active: dom.isActive() };
      },
      onApplyBoost: (boost) => {
        endPreview();
        return applyBoost(boost, { persistCache: true });
      },
      onResetBoost: () => {
        endPreview();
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
    name: 'Glacier',
    shortName: 'Glacier',
    isDark: true,
    tint: { hue: 235, chroma: 0.28 },
    swatches: Object.freeze({ background: '#1d222c', surface: '#262d3a', text: '#eceff4', accent: '#88c0d0' }),
  }),
  'amazon-amber': Object.freeze({
    id: 'amazon-amber',
    name: 'Amber Gold',
    shortName: 'Amber',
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

// Amazon ships these single-color icons as near-black pixels in an image sprite, which vanish on dark
// surfaces. Logos, badges and multi-color icons are not listed: they keep their own artwork.
const GLYPHS = Object.freeze({
  plus: { box: '16 16', path: "<path d='M8 2.5v11M2.5 8h11' stroke-width='2'/>" },
  minus: { box: '16 16', path: "<path d='M2.5 8h11' stroke-width='2'/>" },
  bin: { box: '16 16', path: "<path d='M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.7 6.5v4.5M9.3 6.5v4.5' stroke-width='1.3'/>" },
  cross: { box: '12 12', path: "<path d='M2 2l8 8M10 2l-8 8' stroke-width='2'/>" },
  down: { box: '14 9', path: "<path d='M2 2l5 5 5-5' stroke-width='2'/>" },
  up: { box: '14 9', path: "<path d='M2 7l5-5 5 5' stroke-width='2'/>" },
  forward: { box: '9 14', path: "<path d='M2 2l5 5-5 5' stroke-width='2'/>" },
  back: { box: '9 14', path: "<path d='M7 2L2 7l5 5' stroke-width='2'/>" },
  magnifier: { box: '16 16', path: "<circle cx='6.5' cy='6.5' r='4.5' stroke-width='2'/><path d='M10 10l4.5 4.5' stroke-width='2.4'/>" },
  calendar: { box: '16 16', path: "<path d='M2 3.5h12V14H2zM2 7h12M5 1.5v2M11 1.5v2' stroke-width='1.7'/>" },
  restart: { box: '16 16', path: "<path d='M2.8 8.5a5.2 5.2 0 1 0 1.7-3.9L2.8 6.2M2.6 2.4v4h4' stroke-width='2'/>" },
  grid: { box: '11 11', path: "<path fill='black' stroke='none' d='M0 0h3v3H0zM4 0h3v3H4zM8 0h3v3H8zM0 4h3v3H0zM4 4h3v3H4zM8 4h3v3H8zM0 8h3v3H0zM4 8h3v3H4zM8 8h3v3H8z'/>" },
  list: { box: '11 11', path: "<path d='M1 1h9M1 4h9M1 7h9M1 10h9' stroke-width='1.6'/>" },
  cart: { box: '38 26', path: "<path d='M2 2h6l7 15h15l5-11' stroke-width='3'/><circle cx='17' cy='23' r='2.4' fill='black' stroke='none'/><circle cx='28' cy='23' r='2.4' fill='black' stroke='none'/>" },
  heart: { box: '24 24', path: "<path d='M12 20.5C5.5 15.5 3 12.5 3 8.8A4.7 4.7 0 0 1 12 7a4.7 4.7 0 0 1 9 1.8c0 3.7-2.5 6.7-9 11.7z' stroke-width='2'/>" },
  heartFull: { box: '24 24', path: "<path fill='black' d='M12 20.5C5.5 15.5 3 12.5 3 8.8A4.7 4.7 0 0 1 12 7a4.7 4.7 0 0 1 9 1.8c0 3.7-2.5 6.7-9 11.7z' stroke-width='2'/>" },
  stars: {
    box: '80 16',
    path: [0, 16, 32, 48, 64]
      .map((x) => `<path transform='translate(${x})' fill='black' stroke='none' d='M8 .8l2.2 4.7 5.100.6-3.8 3.5 1 5.100L8 12.2l-4.5 2.5 1-5.100L.7 6.100l5.100-.6z'/>`)
      .join(''),
  },
});

// Chevrons in roomy square boxes are drawn with space around them, as in the sprite
const ROOMY = '88% auto';

const MONO_ICONS = Object.freeze([
  { glyph: 'plus', names: ['small-add', 'small-add-disabled', 'base-add', 'base-add-disabled'] },
  { glyph: 'minus', names: ['small-remove', 'small-remove-disabled', 'base-remove', 'base-remove-disabled'] },
  { glyph: 'bin', names: ['small-trash', 'small-trash-disabled', 'base-trash', 'base-trash-disabled'] },
  { glyph: 'cross', names: ['close', 'close-filter', 'remove'] },
  { glyph: 'down', names: ['dropdown', 'section-expand'] },
  { glyph: 'down', names: ['chevron-down', 'popover', 'stepper-chevron'], size: ROOMY },
  { glyph: 'up', names: ['arrow-up', 'section-collapse'] },
  { glyph: 'up', names: ['chevron-up'], size: ROOMY },
  { glyph: 'forward', names: ['next', 'arrow', 'supplemental'], rtlGlyph: 'back' },
  { glyph: 'back', names: ['previous'], rtlGlyph: 'forward' },
  { glyph: 'magnifier', names: ['search'], size: 'min(100%, 15px) auto' },
  { glyph: 'calendar', names: ['calendar'] },
  { glyph: 'restart', names: ['restart'] },
  { glyph: 'grid', names: ['gridview'] },
  { glyph: 'list', names: ['listview'] },
  { glyph: 'cart', names: ['nav-cart'] },
  { glyph: 'heart', names: ['heart-off'] },
  { glyph: 'heartFull', names: ['heart-on'] },
]);

// Product photos keep a light frame on dark themes, where the page's text color would vanish
const LIGHT_FRAMES = [
  '.s-product-image-container',
  '.s-image-square-aspect',
  '.s-image-fixed-height',
  '#imgTagWrapperId',
  '#main-image-container .imgTagWrapper',
  '[class*="_asin-container_"]',
  '.aok-dm-img-container-bg',
].join(', ');

const MONO_ICON_CLASSES = new Set(MONO_ICONS.flatMap(({ names }) => names.map((name) => `a-icon-${name}`)));

function isRedrawnIcon(classNames) {
  // `a-icon-inverse` selects artwork that is already white
  return !classNames.includes('a-icon-inverse') && classNames.some((name) => MONO_ICON_CLASSES.has(name));
}

function maskCss(glyph, size = 'contain') {
  const { box, path } = GLYPHS[glyph];
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${box}' fill='none' stroke='black' stroke-linecap='round' stroke-linejoin='round'>${path}</svg>`;
  const mask = `url("data:image/svg+xml,${encodeURIComponent(svg)}") center / ${size} no-repeat`;
  return `-webkit-mask: ${mask} !important;
  mask: ${mask} !important;`;
}

/** Redraws each icon as a mask filled with the surrounding text color, which is already kept legible. */
function buildMonoIconCss(root) {
  const select = (names, scope = root) => names.map((name) => `${scope} .a-icon.a-icon-${name}:not(.a-icon-inverse)`).join(',\n');
  const rules = MONO_ICONS.flatMap(({ glyph, names, size, rtlGlyph }) => [
    `${select(names)} {
  color: inherit !important;
  background-image: none !important;
  background-color: currentcolor !important;
  ${maskCss(glyph, size)}
}`,
    ...(rtlGlyph ? [`${select(names, `${root}[dir="rtl"]`)} {\n  ${maskCss(rtlGlyph, size)}\n}`] : []),
  ]);
  const disabled = Array.from(MONO_ICON_CLASSES).filter((name) => name.endsWith('-disabled')).map((name) => name.replace('a-icon-', ''));
  const framed = select(Array.from(MONO_ICON_CLASSES, (name) => name.replace('a-icon-', '')), `${root}[data-safari-boost-product-frames="on"] :is(${LIGHT_FRAMES})`);
  return [...rules, `${framed} {\n  color: #0f1111 !important;\n}`, `${select(disabled)} {\n  opacity: 0.45 !important;\n}`].join('\n\n');
}

const RATINGS = Object.freeze([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]);

/** Class names of one rating in the dark gray star set, such as `a-star-brand-mini-4-5`. */
const brandStarClasses = (rating) =>
  ['', '-small', '-mini', '-medium'].map((size) => `.a-star-brand${size}-${String(rating).replace('.', '-')}`);

/** Redraws the dark gray star set in text color. The usual orange stars read well and keep their sprite. */
function buildBrandStarCss(root) {
  const fills = RATINGS.map((rating) => {
    const percent = rating * 20;
    return `${root} .a-icon:is(${brandStarClasses(rating).join(', ')}) {
  background-image: linear-gradient(to right, var(--sb-text) ${percent}%, var(--sb-border-strong) ${percent}%) !important;
}`;
  });
  const all = `.a-icon:is(${RATINGS.flatMap(brandStarClasses).join(', ')})`;
  return `${root} ${all} {
  background-color: transparent !important;
  background-position: 0 0 !important;
  background-size: 100% 100% !important;
  ${maskCss('stars')}
}

${root}[dir="rtl"] ${all} {
  transform: scaleX(-1) !important;
}

${fills.join('\n\n')}`;
}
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
        'a-meter-bar',
        'a-icon-extender-expand',
        'a-icon-extender-collapse',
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
    if (isRedrawnIcon(classStr.split(/\s+/))) return true;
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
/* === SiteTint: Amazon Layered Polish === */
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

/* Single-Color Icons (stepper, close, chevrons, search, calendar, hearts) */
${buildMonoIconCss(root)}

/* "See more" arrows are drawn with borders, not with the sprite */
${root} .a-expander-container :is(.a-icon-extender-expand, .a-icon-extender-collapse) {
  color: inherit !important;
  border-color: currentcolor !important;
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

${buildBrandStarCss(root)}

${root} .a-meter {
  background-color: var(--sb-bg3) !important;
  border-color: var(--sb-border-subtle) !important;
}

${root} .a-meter .a-meter-bar {
  background-color: var(--sb-star-gold) !important;
}

${root} .a-progress-bar .a-meter .a-meter-bar {
  background-color: var(--sb-success) !important;
}

${root} .a-meter:is(.a-disabled, .a-inactive) .a-meter-bar,
${root} .a-histogram-row:is(.a-disabled, .a-inactive) .a-meter .a-meter-bar {
  background-color: var(--sb-border-strong) !important;
  box-shadow: none !important;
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
const { decideBackground, decideBackgroundImage, decideBlendMode, decideBorder, decideBoxShadow, decideText, decideVectorPaint, gradientBackdrop, isProtectedMedia } = __require("domain/surface.js");
const { attributeToken, classToken } = __require("domain/selector-reach.js");
const { READING_ATTR, STATE_VAR_PREFIX, compileStateRules, statePropsOf } = __require("domain/state-rules.js");
const { changedColorRules, hasReadSheet, isAnyOf, pageStylesVersion, readPageStyles, restingTargets } = __require("interpreters/page-styles.js");
const { PSEUDO_NAMES, STYLE_IDS, compileStateResetCss, compileStylesheets, pseudoVar } = __require("interpreters/stylesheet.js");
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

const VECTOR_TAGS = new Set(['PATH', 'RECT', 'CIRCLE', 'ELLIPSE', 'LINE', 'POLYGON', 'POLYLINE', 'TEXT', 'TSPAN', 'USE']);

const SIDES = Object.freeze(['Top', 'Right', 'Bottom', 'Left']);

const NO_BORDERS = Object.freeze([]);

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
  'outline-color',
  'text-decoration-color',
  'fill',
  'stroke',
]);

const TRANSITION_GUARD_CSS = '*, *::before, *::after { transition: none !important; }';

// A page script that animates colors inline would otherwise trigger a repaint on every frame.
// Past this many per window, one repaint at the end of the window picks up the latest color.
const MAX_INLINE_REPAINTS = 30;
const INLINE_REPAINT_WINDOW_MS = 1000;

// States that pass by themselves, and the events after which one of them, or `:checked`, may have ended
const PASSING_STATES = Object.freeze([':hover', ':focus-within', ':active']);
const STATE_EVENTS = Object.freeze([
  'pointerover', 'pointerout', 'pointerup', 'pointercancel', 'dragend', 'focusin', 'focusout', 'keyup', 'change', 'reset', 'click',
]);
// Options are many, and hardly ever styled by what is selected
const STATE_HOLDERS = `:is(${PASSING_STATES.join(', ')}, :checked:not(option))`;

// Attributes that usually come with a color change, for sheets we cannot read
const STATE_ATTRS = new Set(['aria-selected', 'aria-current', 'aria-expanded', 'aria-checked']);

// Unreadable sheets could react to any class. Guessing is only worth it below this many elements
const MAX_GUESSED_ELEMENTS = 300;

const NO_INLINE_PROPS = Object.freeze(
  Object.fromEntries(TRACKED_PROPS.map((prop) => [prop, Object.freeze({ value: '', priority: '' })]))
);

// Reading a pseudo-element is slow. Readable sheets say which elements have one; when a sheet is
// unreadable, only this many elements per pass are checked blindly, in document order.
const MAX_BLIND_PSEUDO_READS = 2000;

const PAGE_STYLES_REFRESH_MS = 1000;

const SHEET_TAGS = new Set(['STYLE', 'LINK']);

// Attributes that switch a stylesheet on or off, such as the `media="print"` lazy-loading trick
const SHEET_ATTRS = new Set(['media', 'disabled', 'rel', 'href', 'type']);

// Matching a long selector list is slower than reading the whole page again
const MAX_MATCHED_RULES = 200;

// Pages can load many unreadable sheets in a row; each could recolor anything
const FULL_REREAD_INTERVAL_MS = 250;

// Page scripts can change rules without touching the DOM, usually in answer to a click or a key
const INPUT_CHECK_MS = 150;
const RESIZE_END_MS = 300;

// A page that removes our stylesheets this many times without a pause between is left alone
const MAX_ROOT_REPAIRS = 10;
const ROOT_REPAIR_PAUSE_MS = 1000;

const isInteractiveElement = (el) =>
  INTERACTIVE_TAGS.has(String(el.tagName).toUpperCase()) || el.getAttribute('role') === 'button';

function restoreProp(el, cssProp, orig) {
  if (orig && orig.value) {
    el.style.setProperty(cssProp, orig.value, orig.priority || '');
  } else {
    el.style.removeProperty(cssProp);
  }
}

function upsertStyle(doc, id, css, { first = false } = {}) {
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
    if (host && first && host.firstChild) host.insertBefore(el, host.firstChild);
    else if (host) host.appendChild(el);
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
  let eventHandles = [];
  const mediaHandles = new Map();
  const switchedRules = [];
  const queuedStyleChecks = new Set();
  let resizeCount = 0;
  let isRootDamaged = false;
  let rootRepairs = 0;
  let rootRepairedAt = 0;
  let activeCustomCss = '';
  const pendingNodes = new Set();
  const removedNodes = new Set();
  let frameScheduled = false;
  let internalMutation = false;
  const restyledNodes = new Set();
  const readInState = new Map();
  // `:checked` rules to follow, as `{ selector, matches, isNeeded }`
  let followedToggles = [];
  let inheritedInk = null;
  let mayHaveChangedStates = false;
  let inlineRepaints = new WeakMap();
  let pageStyles = null;
  let sheetsChanged = false;
  let stylesReadAt = 0;
  let fullyReadAt = 0;
  let isFullRereadQueued = false;
  let hasUnsampledStates = false;
  // Checking for stale styles visits every sheet, so one batch of mutations checks once
  let foundStale = null;
  let stateProps = new Set();
  let artworkPaints = new Map();
  let blindPseudoReads = 0;

  function capturePseudo(el, name) {
    const computed = win.getComputedStyle(el, `::${name}`);
    if (!computed || !computed.content || computed.content === 'none' || computed.content === 'normal') return null;
    const copy = {
      hasText: computed.content !== '""',
      backgroundColor: computed.backgroundColor || '',
      backgroundImage: computed.backgroundImage || 'none',
      color: computed.color || '',
      isArrow: parseFloat(computed.width) === 0 && parseFloat(computed.height) === 0,
    };
    for (const side of SIDES) {
      copy[`border${side}Color`] = computed[`border${side}Color`] || '';
      copy[`border${side}Width`] = computed[`border${side}Width`] || '0px';
    }
    return copy;
  }

  // Each property read from a computed style costs time, so optional parts are only read when present
  function readComputed(el, computed) {
    const outlineStyle = computed.outlineStyle || 'none';
    const hasOutline = outlineStyle !== 'none' && outlineStyle !== 'auto' && parseFloat(computed.outlineWidth) > 0;
    const isUnderlined = (computed.textDecorationLine || 'none') !== 'none';
    const isVector = VECTOR_TAGS.has(String(el.tagName).toUpperCase());
    return {
      backgroundColor: computed.backgroundColor || '',
      color: computed.color || '',
      borders:
        computed.borderWidth === '0px'
          ? NO_BORDERS
          : SIDES.filter((side) => parseFloat(computed[`border${side}Width`]) > 0).map((side) => [
              `border-${side.toLowerCase()}-color`,
              computed[`border${side}Color`] || '',
            ]),
      backgroundImage: computed.backgroundImage || 'none',
      boxShadow: computed.boxShadow || 'none',
      mixBlendMode: computed.mixBlendMode || 'normal',
      fontSize: computed.fontSize || '16px',
      outlineColor: hasOutline ? computed.outlineColor || '' : null,
      textDecorationColor: isUnderlined ? computed.textDecorationColor || '' : null,
      fill: isVector ? computed.fill || 'none' : null,
      stroke: isVector ? computed.stroke || 'none' : null,
    };
  }

  function captureSnapshot(el, readPseudo) {
    const existing = snapshots.get(el);
    if (existing) return existing;

    const computed = win.getComputedStyle(el) || {};
    const hadStyleAttr = el.hasAttribute('style');
    const inlineProps = hadStyleAttr
      ? Object.fromEntries(
          TRACKED_PROPS.map((prop) => [prop, { value: el.style.getPropertyValue(prop), priority: el.style.getPropertyPriority(prop) }])
        )
      : NO_INLINE_PROPS;

    const record = {
      hadStyleAttr,
      inlineProps,
      applied: new Map(),
      computed: readComputed(el, computed),
      pseudo: readPseudo ? Object.fromEntries(PSEUDO_NAMES.map((name) => [name, capturePseudo(el, name)])) : null,
      effectiveBgColor: null,
    };
    if (inheritedInk) {
      record.computed = withPageInk(record.computed);
      record.pseudo = withPageInk(record.pseudo);
    }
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

  /**
   * Removes paint that came with an element rather than from us, such as on a `cloneNode()` copy.
   * The marks say what was painted and which inline values the page had there.
   */
  function stripCopiedPaint(el) {
    const painted = String(el.getAttribute('data-sb-mapped')).split(' ');
    const own = tryCatchResult(() => JSON.parse(el.getAttribute('data-sb-inline') || '{}'), () => null);
    const inline = isOk(own) && own.value ? own.value : {};
    for (const prop of painted) {
      if (!TRACKED_PROPS.includes(prop) && !prop.startsWith('--sb-')) continue;
      // Without `!important` the page has written its own value since
      if (el.style.getPropertyPriority(prop) !== 'important') continue;
      const [value, priority] = Array.isArray(inline[prop]) ? inline[prop] : [];
      restoreProp(el, prop, TRACKED_PROPS.includes(prop) ? { value, priority } : null);
    }
    for (const mark of ['data-sb-mapped', 'data-sb-inline', 'data-sb-inherits', ...PSEUDO_NAMES.map((name) => `data-sb-${name}`)]) {
      el.removeAttribute(mark);
    }
    if (!el.getAttribute('style')) el.removeAttribute('style');
  }

  function stripCopiesIn(root) {
    const marked = Array.from(root.querySelectorAll('[data-sb-mapped]'));
    if (root.hasAttribute('data-sb-mapped')) marked.push(root);
    for (const el of marked) if (!snapshots.has(el)) stripCopiedPaint(el);
  }

  /**
   * The text color that `root` gets from its painted parent, and the page's own color it stands for.
   * Null when the parent shows its own page color.
   */
  function inkFromAbove(root) {
    const rec = root.parentElement && snapshots.get(root.parentElement);
    if (!rec) return null;
    const painted = win.getComputedStyle(root.parentElement).color;
    return painted && painted !== rec.computed.color ? { painted, own: rec.computed.color } : null;
  }

  /** Puts the page's color back wherever a reading holds the painted one, also through `currentcolor`. */
  function withPageInk(reading) {
    if (typeof reading === 'string') return reading.split(inheritedInk.painted).join(inheritedInk.own);
    if (Array.isArray(reading)) return reading.map(withPageInk);
    if (!reading || typeof reading !== 'object') return reading;
    return Object.fromEntries(Object.entries(reading).map(([key, value]) => [key, withPageInk(value)]));
  }

  // Reads the whole subtree before any write, so children never observe a painted parent
  // and the browser recalculates style once instead of once per element.
  function captureSubtree(root) {
    stripCopiesIn(root);
    inheritedInk = inkFromAbove(root);
    const selector = pageStyles.pseudoHostSelector;
    const hosts = new Set(selector ? root.querySelectorAll(selector) : []);
    if (selector && root.matches(selector)) hosts.add(root);
    walkElements(root, (el) => {
      if (isPaintable(el)) captureSnapshot(el, hosts.has(el) || (pageStyles.opaque && blindPseudoReads-- > 0));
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

  function decisionCss(decision) {
    return match(decision, {
      Preserve: () => null,
      Transparent: () => null,
      RemapSolid: ({ css }) => css,
      RemapGradient: ({ css }) => css,
      RemapShadow: ({ css }) => css,
      RemapBlendMode: ({ value }) => value,
    });
  }

  // The page's own inline style outranks its state rules, so only stylesheet colors react to state
  function withState(rec, cssProp, css) {
    const reacts = css !== null && stateProps.has(cssProp) && !(rec.inlineProps[cssProp] && rec.inlineProps[cssProp].value);
    return reacts ? `var(${STATE_VAR_PREFIX}${cssProp}, ${css})` : css;
  }

  /** Elements painted before any state rule set these properties do not react to states yet. */
  function letPaintReact(props) {
    if (props.length === 0) return;
    for (const el of mappedElements) {
      const rec = snapshots.get(el);
      const fixed = props.filter((prop) => {
        const paint = rec.applied.get(prop);
        // A differing value is the page's own, written since; `var(` means that it reacts already
        return paint && !paint.startsWith('var(') && el.style.getPropertyValue(prop) === paint;
      });
      for (const prop of fixed) applyPaint(el, rec, prop, withState(rec, prop, rec.applied.get(prop)));
      if (fixed.length > 0) syncMapped(el, rec);
    }
  }

  function interpretDecision(el, rec, cssProp, decision) {
    applyPaint(el, rec, cssProp, withState(rec, cssProp, decisionCss(decision)));
  }

  function syncMapped(el, rec) {
    for (const name of PSEUDO_NAMES) {
      const prefix = pseudoVar(name, '');
      const props = Array.from(rec.applied.keys()).filter((key) => key.startsWith(prefix));
      if (props.length > 0) el.setAttribute(`data-sb-${name}`, props.map((key) => key.slice(prefix.length)).join(' '));
      else if (el.hasAttribute(`data-sb-${name}`)) el.removeAttribute(`data-sb-${name}`);
    }
    if (rec.inheritsColor && rec.applied.has('color') && stateProps.has('color')) el.setAttribute('data-sb-inherits', '');
    else if (el.hasAttribute('data-sb-inherits')) el.removeAttribute('data-sb-inherits');
    if (rec.applied.size > 0) {
      mappedElements.add(el);
      el.setAttribute('data-sb-mapped', Array.from(rec.applied.keys()).join(' '));
      const own = Array.from(rec.applied.keys()).filter((prop) => rec.inlineProps[prop] && rec.inlineProps[prop].value);
      if (own.length > 0) {
        el.setAttribute('data-sb-inline', JSON.stringify(Object.fromEntries(own.map((prop) => [prop, Object.values(rec.inlineProps[prop])]))));
      } else if (el.hasAttribute('data-sb-inline')) el.removeAttribute('data-sb-inline');
      return;
    }
    mappedElements.delete(el);
    el.removeAttribute('data-sb-mapped');
    if (el.hasAttribute('data-sb-inline')) el.removeAttribute('data-sb-inline');
    // `getAttribute` also makes Chrome write out the emptied attribute; until then it cannot be removed
    if (!rec.hadStyleAttr && !el.getAttribute('style')) el.removeAttribute('style');
  }

  function releaseElement(el) {
    readInState.delete(el);
    const rec = snapshots.get(el);
    if (!rec) return;
    for (const cssProp of Array.from(rec.applied.keys())) clearPaint(el, rec, cssProp);
    if (mappedElements.has(el)) syncMapped(el, rec);
    snapshots.delete(el);
  }

  function releaseAll() {
    for (const el of Array.from(mappedElements)) releaseElement(el);
    snapshots = new WeakMap();
    readInState.clear();
    followedToggles = [];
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

  /** Every fill and stroke used in the drawing `el` belongs to. */
  function paintsOfArtwork(el) {
    const root = el.ownerSVGElement || el;
    if (!artworkPaints.has(root)) {
      const paints = new Set();
      walkElements(root, (node) => {
        const rec = snapshots.get(node);
        if (rec && VECTOR_TAGS.has(String(node.tagName).toUpperCase())) paints.add(rec.computed.fill).add(rec.computed.stroke);
      });
      artworkPaints.set(root, Array.from(paints));
    }
    return artworkPaints.get(root);
  }

  function interpretVector(el, rec, bgColor) {
    for (const prop of ['fill', 'stroke']) {
      const paint = rec.computed[prop];
      const decision = decideVectorPaint(paint, bgColor, activeTheme, paintsOfArtwork(el), rec.computed.color);
      // Paint that matches the text color follows it, including on hover
      if (decision._tag === 'RemapSolid' && paint === rec.computed.color) applyPaint(el, rec, prop, 'currentcolor');
      else interpretDecision(el, rec, prop, decision);
    }
  }

  function interpretPseudo(el, rec, name, hostBgColor) {
    const orig = rec.pseudo && rec.pseudo[name];
    if (!orig) return;
    const paint = (prop, decision) => applyPaint(el, rec, pseudoVar(name, prop), decisionCss(decision));
    const isPhoto = isProtectedMedia('', orig.backgroundImage);

    const bgDecision = decideBackground(orig.backgroundColor, activeTheme);
    if (!isPhoto) paint('background-color', bgDecision);
    const parsedBg = parseCssColor(orig.backgroundColor);
    const pageBg = isOk(parsedBg) && parsedBg.value.a > 0.01 ? parsedBg.value : null;
    const ownBg = !isPhoto && bgDecision._tag === 'RemapSolid' ? bgDecision.color : pageBg;
    const solidBg = ownBg ? compositeOver(ownBg, hostBgColor) : hostBgColor;
    const gradDecision = decideBackgroundImage(orig.backgroundImage, activeTheme);
    paint('background-image', gradDecision);
    const bgColor = gradientBackdrop(decisionCss(gradDecision) || orig.backgroundImage, solidBg);

    // Same color as the host over the host's background: already inherits the host's painted color
    const inherits = orig.color === rec.computed.color && bgColor === hostBgColor;
    if (orig.hasText && !inherits) paint('color', decideText(orig.color, bgColor, activeTheme));
    for (const side of SIDES) {
      if (!(parseFloat(orig[`border${side}Width`]) > 0)) continue;
      const color = orig[`border${side}Color`];
      // A zero-size box is a CSS arrow: its border is the tip of the surface it points from
      paint(
        `border-${side.toLowerCase()}-color`,
        orig.isArrow ? decideBackground(color, activeTheme) : decideBorder(color, bgColor, activeTheme)
      );
    }
  }

  function interpretElement(el, parentBgColor) {
    if (!activeTheme || !isPaintable(el)) return parentBgColor;
    const tag = String(el.tagName).toUpperCase();
    const rec = captureSnapshot(el, false);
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

    const isInteractive = isInteractiveElement(el);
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
    const parentRec = el.parentElement && snapshots.get(el.parentElement);
    rec.inheritsColor = Boolean(parentRec) && parentRec.computed.color === orig.color && !rec.inlineProps.color.value;
    interpretDecision(el, rec, 'color', decideText(orig.color, effectiveBgColor, activeTheme, { isLink, isLargeText }));

    // 4. Visible borders
    for (const [cssProp, color] of orig.borders) {
      interpretDecision(el, rec, cssProp, decideBorder(color, effectiveBgColor, activeTheme));
    }

    // 5. Box shadow, outline, underline
    interpretDecision(el, rec, 'box-shadow', decideBoxShadow(orig.boxShadow, activeTheme));
    if (orig.outlineColor !== null) {
      interpretDecision(el, rec, 'outline-color', decideBorder(orig.outlineColor, parentBgColor, activeTheme));
    }
    if (orig.textDecorationColor !== null) {
      if (orig.textDecorationColor === orig.color) applyPaint(el, rec, 'text-decoration-color', 'currentcolor');
      else interpretDecision(el, rec, 'text-decoration-color', decideText(orig.textDecorationColor, effectiveBgColor, activeTheme));
    }

    // 6. SVG shapes and generated content
    if (VECTOR_TAGS.has(tag)) interpretVector(el, rec, effectiveBgColor);
    for (const name of PSEUDO_NAMES) interpretPseudo(el, rec, name, effectiveBgColor);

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

  function withGuard(css, work) {
    const guard = doc.createElement('style');
    guard.setAttribute('data-safari-boost-style', '1');
    guard.textContent = css;
    (doc.head || doc.documentElement).appendChild(guard);
    try {
      return work();
    } finally {
      guard.parentNode.removeChild(guard);
    }
  }

  /** Turns off our state colors and color transitions inside `roots` only, so the rest is not restyled. */
  function whileReading(roots, work) {
    roots.forEach((root) => root.setAttribute(READING_ATTR, ''));
    try {
      return work();
    } finally {
      roots.forEach((root) => root.removeAttribute(READING_ATTR));
    }
  }

  const pageStylesAreStale = () => sheetsChanged || pageStylesVersion(doc) !== pageStyles.version;

  function refreshPageStyles() {
    sheetsChanged = false;
    stylesReadAt = Date.now();
    pageStyles = readPageStyles(doc);
    stateProps = statePropsOf(pageStyles.rules);
    watchMedia();
  }

  /** Follows the conditions of the page's color rules, such as breakpoints and the system appearance. */
  function watchMedia() {
    for (const [media, handle] of mediaHandles) {
      if (pageStyles.rulesByMedia.has(media)) continue;
      handle.disconnect();
      mediaHandles.delete(media);
    }
    for (const media of pageStyles.rulesByMedia.keys()) {
      if (mediaHandles.has(media)) continue;
      mediaHandles.set(media, win.observeMedia(media, () => switchRules((pageStyles && pageStyles.rulesByMedia.get(media)) || [])));
    }
  }

  function switchRules(rules) {
    if (!activeTheme || rules.length === 0) return;
    for (const rule of rules) switchedRules.push(rule);
    scheduleFlush();
  }

  /** Looks for rules changed by script once `ms` have passed, at most one look per delay at a time. */
  function queueStyleCheck(ms) {
    if (queuedStyleChecks.has(ms)) return;
    queuedStyleChecks.add(ms);
    win.delay(() => {
      queuedStyleChecks.delete(ms);
      if (!activeTheme || !pageStyles || !doc.body || !pageStylesAreStale()) return;
      if (Date.now() - stylesReadAt < PAGE_STYLES_REFRESH_MS && ms < PAGE_STYLES_REFRESH_MS) queueStyleCheck(PAGE_STYLES_REFRESH_MS);
      else noteSheetChange();
    }, ms);
  }

  /** Re-reads the page's rules and returns those that differ from the last reading. */
  function rereadPageStyles() {
    const before = pageStyles;
    refreshPageStyles();
    return changedColorRules(before, pageStyles);
  }

  /** The painted elements whose page colors a change to these rules can alter. */
  function elementsRecoloredBy(changed) {
    if (changed.length === 0 || !doc.body) return [];
    if (changed.includes(null) || changed.length > MAX_MATCHED_RULES) return [doc.body];
    const matching = (rules) => rules.flatMap(({ selector }) => restingTargets(selector)).join(', ');
    const all = matching(changed);
    if (!all) return [];
    // The root and body are not painted, but text color and variables set on them reach everything
    const inherited = matching(changed.filter(({ isInherited }) => isInherited));
    const isOnRoot = inherited && [doc.documentElement, doc.body].some((el) => el.matches(`:is(${inherited})`));
    return isOnRoot ? [doc.body] : Array.from(doc.body.querySelectorAll(`:is(${all})`)).filter(isPaintable);
  }

  /** Lets one re-read of the whole page through per interval, and queues one for the rest. */
  function limitFullRereads(nodes) {
    if (!nodes.includes(doc.body)) return nodes;
    const wait = FULL_REREAD_INTERVAL_MS - (Date.now() - fullyReadAt);
    if (wait <= 0) return nodes;
    if (!isFullRereadQueued) {
      isFullRereadQueued = true;
      win.delay(() => {
        isFullRereadQueued = false;
        if (doc.body) queue(restyledNodes, doc.body);
      }, wait);
    }
    return [];
  }

  function sampleResting(selector) {
    const found = tryCatchResult(() => doc.querySelector(selector), () => null);
    const el = isOk(found) ? found.value : null;
    const rec = el && snapshots.get(el);
    if (!rec || !rec.effectiveBgColor) {
      hasUnsampledStates = true;
      return null;
    }
    const painted = /^var\([^,]+,\s*(.+)\)$/.exec(rec.applied.get('color') || '');
    const ink = parseCssColor(painted ? painted[1] : rec.computed.color);
    return {
      isInteractive: isInteractiveElement(el),
      backdrop: rec.effectiveBgColor,
      color: rec.computed.color,
      ink: isOk(ink) ? ink.value : null,
    };
  }

  /** Runs after painting, because state colors are checked against the painted resting elements. */
  function refreshStateSheets() {
    hasUnsampledStates = false;
    const rootStyle = win.getComputedStyle(doc.documentElement);
    const lookup = (name) => (rootStyle && rootStyle.getPropertyValue ? rootStyle.getPropertyValue(name) : '');
    const { css, copied } = compileStateRules(pageStyles.rules, activeTheme, lookup, sampleResting);
    upsertStyle(doc, STYLE_IDS.stateReset, css ? compileStateResetCss(stateProps) : '', { first: true });
    upsertStyle(doc, STYLE_IDS.state, css);
    followToggles(copied);
  }

  /** The page's state rules that are on for some element right now, out of possibly thousands. */
  function liveStateRules() {
    const holders = [doc.documentElement, ...doc.documentElement.querySelectorAll(STATE_HOLDERS)];
    const findOn = (rules) => {
      const heads = isAnyOf(rules.map(({ head }) => head));
      if (!heads || !holders.some((el) => el.matches(heads))) return [];
      const middle = rules.length >> 1;
      return middle === 0 ? rules : [...findOn(rules.slice(0, middle)), ...findOn(rules.slice(middle))];
    };
    return [...pageStyles.stateRules.filter(({ head }) => !head), ...findOn(pageStyles.stateRules.filter(({ head }) => head))];
  }

  /**
   * Elements read while a state rule was on were read in that state's colors. Remembers those just
   * read below `roots`, with the selectors that matched, to read them again once one stops matching.
   */
  function noteReadStates(roots) {
    const { stateRules, opaque } = pageStyles;
    const remember = (el, held) => {
      if (held.length > 0) readInState.set(el, new Set([...(readInState.get(el) || []), ...held]));
    };
    const live = stateRules.length > 0 ? liveStateRules() : [];
    const isOn = ({ selector }) => `:is(${selector})`;
    const isLive = isAnyOf(live.map(({ selector }) => selector));
    const inheritedLive = live.filter(({ isInherited }) => isInherited);
    const isInheritedLive = isAnyOf(inheritedLive.map(({ selector }) => selector));
    for (const root of roots) {
      // What is on above the root can reach it by inheritance
      const above = isInheritedLive && root.parentElement && root.parentElement.closest(isInheritedLive) ? root.parentElement : null;
      if (above) remember(root, inheritedLive.map(isOn).filter((on) => above.closest(on)).map((on) => `${on} *`));
      for (const el of isLive ? [...(root.matches(isLive) ? [root] : []), ...root.querySelectorAll(isLive)] : []) {
        // The root and body are not painted themselves; only what they pass on matters
        remember(el, (isPaintable(el) ? live : inheritedLive).map(isOn).filter((on) => el.matches(on)));
      }
      // Rules we cannot read may color any state; large elements are not worth reading again for that
      for (const el of opaque ? [root, ...root.querySelectorAll(isAnyOf(PASSING_STATES))] : []) {
        if (isPaintable(el) && el.getElementsByTagName('*').length < MAX_GUESSED_ELEMENTS) {
          remember(el, PASSING_STATES.filter((state) => el.matches(state)));
        }
      }
      for (const { selector, matches } of followedToggles) {
        for (const el of [root, ...root.querySelectorAll(selector)]) if (el.matches(selector)) matches.add(el);
      }
    }
  }

  /** The elements to read again because a state they were read in has ended. */
  function takeEndedStates() {
    const ended = Array.from(readInState).filter(([el, held]) => !el.isConnected || !Array.from(held).every((on) => el.matches(on)));
    ended.forEach(([el]) => readInState.delete(el));
    return ended.map(([el]) => el);
  }

  const matchToggles = (selector) => {
    const html = doc.documentElement;
    return new Set([...(html.matches(selector) ? [html] : []), ...html.querySelectorAll(selector)]);
  };

  /**
   * Watches the `:checked` rules that are not among the `copied` state rules. Copied ones cannot
   * remove a painted gradient, so those that would are watched for the elements that have one.
   */
  function followToggles(copied) {
    const selectorOf = (test) => isAnyOf(pageStyles.toggleRules.filter(test).map(({ selector }) => selector));
    const hasPaintedImage = (el) => snapshots.has(el) && snapshots.get(el).applied.has('background-image');
    followedToggles = [
      { selector: selectorOf(({ copy }) => !copied.has(copy)), isNeeded: () => true },
      { selector: selectorOf(({ copy, clearsImage }) => clearsImage && copied.has(copy)), isNeeded: hasPaintedImage },
    ]
      .filter(({ selector }) => selector)
      .map((toggle) => {
        const same = followedToggles.find(({ selector }) => selector === toggle.selector);
        return { ...toggle, matches: same ? same.matches : matchToggles(toggle.selector) };
      });
  }

  /** The elements that a control turned on or off through a `:checked` rule our state rules cannot copy. */
  function takeToggled() {
    const changed = [];
    followedToggles = followedToggles.map(({ selector, isNeeded, matches }) => {
      const now = matchToggles(selector);
      const differing = [...Array.from(matches).filter((el) => !now.has(el)), ...Array.from(now).filter((el) => !matches.has(el))];
      changed.push(...differing.filter(isNeeded));
      return { selector, isNeeded, matches: now };
    });
    return changed.some((el) => el === doc.documentElement || el === doc.body) ? [doc.body] : changed;
  }

  function onStateEvent() {
    if (!activeTheme || !pageStyles || (readInState.size === 0 && followedToggles.length === 0)) return;
    mayHaveChangedStates = true;
    scheduleFlush();
  }

  function queue(set, node) {
    if (!activeTheme) return;
    set.add(node);
    scheduleFlush();
  }

  function scheduleFlush() {
    if (frameScheduled) return;
    frameScheduled = true;
    win.scheduleFrame(flushPending);
  }

  const outermost = (nodes) => {
    const set = new Set(nodes);
    return nodes.filter((node) => {
      for (let up = node.parentElement; up; up = up.parentElement) if (set.has(up)) return false;
      return true;
    });
  };

  function flushPending() {
    if (observerHandle && observerHandle.takeRecords) handleMutations(observerHandle.takeRecords());
    frameScheduled = false;
    const added = Array.from(pendingNodes);
    const removed = Array.from(removedNodes);
    const recolored = Array.from(restyledNodes);
    pendingNodes.clear();
    removedNodes.clear();
    restyledNodes.clear();
    if (!activeTheme) return;
    internalMutation = true;
    artworkPaints = new Map();
    blindPseudoReads = MAX_BLIND_PSEUDO_READS;
    try {
      // Nodes that left the page (not merely moved) must not stay referenced by mappedElements
      for (const node of removed) {
        if (!node.isConnected) walkElements(node, releaseElement);
      }
      // Rules inserted by script can arrive in a stream, so those alone are re-read at a limited rate
      const mayReread = Date.now() - stylesReadAt > PAGE_STYLES_REFRESH_MS;
      const rereadStyles = sheetsChanged || (mayReread && pageStylesAreStale());
      if (isRootDamaged && Date.now() - rootRepairedAt > ROOT_REPAIR_PAUSE_MS) rootRepairs = 0;
      const mustRepairRoot = isRootDamaged && rootRepairs < MAX_ROOT_REPAIRS;
      isRootDamaged = false;
      if (mustRepairRoot) {
        rootRepairs++;
        rootRepairedAt = Date.now();
        paintSheetsAndRoot(activeTheme, activeProfile, activeCustomCss);
      }
      // New styles replace the rules that are followed, so what the old ones noticed is taken first
      if ((mayHaveChangedStates || rereadStyles) && doc.body) recolored.push(...takeEndedStates(), ...takeToggled());
      mayHaveChangedStates = false;
      const changedRules = switchedRules.splice(0);
      const reactingProps = stateProps;
      if (rereadStyles) changedRules.push(...rereadPageStyles());
      letPaintReact(Array.from(stateProps).filter((prop) => !reactingProps.has(prop)));
      recolored.push(...limitFullRereads(elementsRecoloredBy(changedRules)));
      const restyled = outermost(Array.from(new Set(recolored)).filter((node) => node.isConnected));
      if (restyled.includes(doc.body)) fullyReadAt = Date.now();
      const roots = outermost([...added.filter((node) => node.isConnected), ...restyled]);
      whileReading(roots, () => {
        for (const node of restyled) walkElements(node, releaseElement);
        roots.forEach(captureSubtree);
        for (const node of roots) interpretSubtree(node, inheritedBgColor(node));
        // Commit the painted colors before transitions come back, or they would animate from the old ones
        if (roots.length > 0 && doc.body) void doc.body.offsetHeight;
      });
      if (roots.length > 0) noteReadStates(roots);
      // Styles written by script often follow the elements they are for
      if (roots.length > 0) queueStyleCheck(PAGE_STYLES_REFRESH_MS);
      if (rereadStyles || mustRepairRoot || (mayReread && added.length > 0 && hasUnsampledStates)) {
        stylesReadAt = Date.now();
        refreshStateSheets();
      }
      // Our own writes are not news
      if (observerHandle && observerHandle.takeRecords) observerHandle.takeRecords();
    } finally {
      internalMutation = false;
    }
  }

  function pageRewroteInlineStyle(el) {
    const rec = snapshots.get(el);
    if (!rec) return false;
    const rewritten = TRACKED_PROPS.some((prop) => {
      const expected = rec.applied.has(prop) ? rec.applied.get(prop) : rec.inlineProps[prop].value;
      return el.style.getPropertyValue(prop) !== expected;
    });
    if (!rewritten) return false;
    const now = Date.now();
    const last = inlineRepaints.get(el);
    const burst = last && now - last.since < INLINE_REPAINT_WINDOW_MS ? last : { since: now, count: 0, trailing: false };
    inlineRepaints.set(el, burst);
    burst.count++;
    if (burst.count <= MAX_INLINE_REPAINTS) return true;
    if (!burst.trailing) {
      burst.trailing = true;
      win.delay(() => queue(restyledNodes, el), INLINE_REPAINT_WINDOW_MS - (now - burst.since));
    }
    return false;
  }

  /** The elements around `el` that a `:has()` in their selector could be looking at it from. */
  function holdersAround(el, { holder, sibling }) {
    const found = [];
    for (let up = el; up; up = up.parentElement) {
      if (up !== el && up.matches(`:is(${holder})`)) found.push(up);
      for (let near = sibling && up.previousElementSibling; near; near = sibling === '~' && near.previousElementSibling) {
        if (near.matches(`:is(${holder})`)) found.push(near);
      }
    }
    return found;
  }

  /** The elements whose page colors can differ now that `el` gained or lost these classes or attributes. */
  function reachedBy(el, tokens) {
    const scope = el === doc.documentElement ? doc.body : el;
    const reached = [];
    for (const reach of tokens.map((token) => pageStyles.reachByToken.get(token)).filter(Boolean)) {
      const within = reach.within ? `:is(${Array.from(reach.within).join(', ')})` : '';
      if (isPaintable(el)) {
        if (reach.self) reached.push(el);
      } else if (reach.setsVars && (reach.self || (within && scope.matches(within)))) {
        // The root and body are not painted here, but variables set on them can recolor anything
        return [scope];
      }
      // Painting an element covers everything below it
      if (within && !reached.includes(el)) reached.push(...scope.querySelectorAll(within));
      for (const above of reach.above ? reach.above.values() : []) {
        for (const holder of holdersAround(el, above)) {
          const start = above.beside ? holder.parentElement : holder;
          if (above.within || above.beside) reached.push(...(start ? start.querySelectorAll(`:is(${above.within || above.beside})`) : []));
          else if (isPaintable(holder)) reached.push(holder);
          else if (reach.setsVars) return [doc.body];
        }
      }
      if (reach.beside && el.parentElement) {
        reached.push(...el.parentElement.querySelectorAll(`:is(${Array.from(reach.beside).join(', ')})`));
      }
    }
    return reached.filter((node) => isPaintable(node));
  }

  /** Rules we have not read could react to this change; `html` and `body` change too often to guess there. */
  function guessReached(el) {
    if (!isPaintable(el)) return [];
    if (pageStyles.opaque) return el.getElementsByTagName('*').length < MAX_GUESSED_ELEMENTS ? [el] : [];
    if (foundStale === null) foundStale = pageStylesAreStale();
    return foundStale ? [el] : [];
  }

  function reachedByClassChange(el, oldValue) {
    const names = (value) => new Set(String(value || '').split(/\s+/).filter(Boolean));
    const before = names(oldValue);
    const after = names(el.getAttribute('class'));
    const changed = [...before].filter((name) => !after.has(name)).concat([...after].filter((name) => !before.has(name)));
    if (changed.length === 0) return [];
    const reached = reachedBy(el, changed.map(classToken));
    return reached.includes(el) ? reached : reached.concat(guessReached(el));
  }

  function reachedByAttributeChange({ target, attributeName, oldValue }) {
    if (!pageStyles || attributeName.startsWith('data-sb-') || attributeName.startsWith('data-safari-boost')) return [];
    if (attributeName === 'style') return pageRewroteInlineStyle(target) ? [target] : [];
    if (attributeName === 'class') return reachedByClassChange(target, oldValue);
    if (target.getAttribute(attributeName) === oldValue) return [];
    const reached = reachedBy(target, [attributeToken(attributeName)]);
    return reached.length === 0 && STATE_ATTRS.has(attributeName) ? guessReached(target) : reached;
  }

  const isPageSheet = (node) =>
    SHEET_TAGS.has(String(node.tagName || '').toUpperCase()) && node.getAttribute('data-safari-boost-style') !== '1';

  function noteRootDamage() {
    isRootDamaged = true;
    scheduleFlush();
  }

  function noteSheetChange() {
    if (!activeTheme || !doc.body) return;
    sheetsChanged = true;
    scheduleFlush();
  }

  function handleMutations(records) {
    if (internalMutation || !activeTheme) return;
    foundStale = null;
    for (const rec of records) {
      if (isPageSheet(rec.target) && (rec.type !== 'attributes' || SHEET_ATTRS.has(rec.attributeName))) noteSheetChange();
      if (rec.type === 'attributes') {
        if (rec.target === doc.documentElement && rec.attributeName.startsWith('data-safari-boost')) noteRootDamage();
        if (doc.body && rec.target.isConnected) {
          for (const node of reachedByAttributeChange(rec)) queue(restyledNodes, node);
        }
        continue;
      }
      for (const [nodes, set] of [[rec.addedNodes, pendingNodes], [rec.removedNodes, removedNodes]]) {
        for (const node of Array.from(nodes || [])) {
          if (node.nodeType !== 1) continue;
          const isOwnSheet = node.getAttribute('data-safari-boost-style') === '1';
          if (set === removedNodes && (isOwnSheet || String(node.tagName).toUpperCase() === 'HEAD')) noteRootDamage();
          if (isOwnSheet) continue;
          // A link without its sheet yet changes nothing; its load is reported separately
          if (isPageSheet(node) && (set === removedNodes || node.sheet)) noteSheetChange();
          queue(set, node);
        }
      }
    }
  }

  function ensureObserver() {
    if (observerHandle || !doc.documentElement) return;
    observerHandle = win.observeMutations(doc.documentElement, handleMutations);
    // A linked sheet takes effect when it finishes loading, long after its element was added
    const onLoad = (node) => {
      if (!node || node.nodeType !== 1 || !isPageSheet(node)) return;
      if (sheetsChanged || !pageStyles || !hasReadSheet(pageStyles, node.sheet)) noteSheetChange();
    };
    const onResize = () => {
      const count = ++resizeCount;
      win.delay(() => {
        if (count === resizeCount && pageStyles) switchRules(pageStyles.opaque ? [null] : pageStyles.containerRules);
      }, RESIZE_END_MS);
    };
    eventHandles = [
      win.observeEvents(['load'], onLoad),
      win.observeEvents(['resize'], onResize),
      win.observeEvents(['pointerup', 'keyup'], () => queueStyleCheck(INPUT_CHECK_MS)),
      // Read in the next frame, when the states have settled and a click handler has checked its controls
      win.observeEvents(STATE_EVENTS, onStateEvent),
    ];
  }

  function stopObserver() {
    if (observerHandle) {
      observerHandle.disconnect();
      observerHandle = null;
      eventHandles.forEach((handle) => handle.disconnect());
      eventHandles = [];
    }
    mediaHandles.forEach((handle) => handle.disconnect());
    mediaHandles.clear();
    switchedRules.length = 0;
    isRootDamaged = false;
    pendingNodes.clear();
    removedNodes.clear();
    restyledNodes.clear();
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
    activeCustomCss = customCss;
    switchedRules.length = 0;
    withGuard(TRANSITION_GUARD_CSS, () => {
      releaseAll();
      artworkPaints = new Map();
      blindPseudoReads = MAX_BLIND_PSEUDO_READS;
      inlineRepaints = new WeakMap();
      paintSheetsAndRoot(theme, siteProfile, customCss);
      if (!doc.body) return;
      refreshPageStyles();
      stylesReadAt = Date.now();
      whileReading([doc.body], () => captureSubtree(doc.body));
      interpretSubtree(doc.body, theme.colors.bg0);
      refreshStateSheets();
      // Commit the painted styles before transitions come back, or they would animate from the old ones
      void doc.body.offsetHeight;
    });
    if (doc.body) noteReadStates([doc.body]);
  }

  function revertAll() {
    stopObserver();
    internalMutation = true;
    try {
      releaseAll();
      if (doc.body) stripCopiesIn(doc.body);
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
      pageStyles = null;
      stateProps = new Set();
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
              if (observerHandle && observerHandle.takeRecords) observerHandle.takeRecords();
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

// Lightness between two lost paints of one drawing, so that shades stay apart once both are remapped
const SHADE_STEP_L = 0.09;

/**
 * SVG fill or stroke. Legible paint is kept; paint lost against the backdrop is remapped like text,
 * unless that would merge it with another paint (`artworkPaints`) of the same drawing. Several lost
 * paints step down from light to dark. Paint in the text color (`textColor`) keeps the painted text
 * color, so the others step down from there.
 */
function decideVectorPaint(cssPaint, effectiveBgColor, theme, artworkPaints = [], textColor = null) {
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
exports.decideVectorPaint = decideVectorPaint;
exports.decideBorder = decideBorder;
exports.decideBackgroundImage = decideBackgroundImage;
exports.gradientBackdrop = gradientBackdrop;
exports.decideBoxShadow = decideBoxShadow;
exports.decideBlendMode = decideBlendMode;
exports.SurfaceDecision = SurfaceDecision;

  };
  __modules["domain/selector-reach.js"] = function (module, exports, __require) {
/**
 * Pure analysis of which elements can match a selector differently once a class or attribute
 * changes, so that a change repaints those elements instead of everything below the changed one.
 */
const { restingSelector, skipBlock, splitSelectorList } = __require("domain/state-rules.js");

const TOKEN_RE =
  /\.((?:[\w-]|\\.|[^\x00-\x7f])+)|\[\s*([\w-]+)|:(disabled|enabled|read-only|read-write|required|optional)(?![\w-])/g;

// Pseudo-classes that follow an attribute
const ATTRIBUTE_OF = Object.freeze({
  disabled: 'disabled',
  enabled: 'disabled',
  'read-only': 'readonly',
  'read-write': 'readonly',
  required: 'required',
  optional: 'required',
});
const classToken = (name) => `.${name}`;
const attributeToken = (name) => `[${name}`;

const tokensIn = (text) =>
  Array.from(text.matchAll(TOKEN_RE), ([, className, attribute, pseudo]) =>
    className ? classToken(className.replace(/\\(.)/g, '$1')) : attributeToken(attribute || ATTRIBUTE_OF[pseudo])
  );

/** Splits `a.b > c` into `[{ combinator: '', text: 'a.b' }, { combinator: '>', text: 'c' }]`. */
function splitCompounds(selector) {
  const compounds = [{ combinator: '', text: '' }];
  let i = 0;
  while (i < selector.length) {
    const gap = /^\s*([\s>+~])\s*/.exec(selector.slice(i, i + 16));
    if (gap) {
      compounds.push({ combinator: gap[1].trim() || ' ', text: '' });
      i += gap[0].length;
      continue;
    }
    const ch = selector[i];
    const end = ch === '\\' ? i + 2 : ch === '(' || ch === '[' ? skipBlock(selector, i) : i + 1;
    compounds[compounds.length - 1].text += selector.slice(i, end);
    i = end;
  }
  return compounds.map(({ combinator, text }) => ({ combinator, text: text || '*' }));
}

/** Separates `.x:not(.y)` into the plain part `.x` and the arguments `['.y']`. */
function splitArguments(compound) {
  const args = [];
  let plain = '';
  let i = 0;
  while (i < compound.length) {
    const ch = compound[i];
    if (ch === '(') {
      const end = skipBlock(compound, i);
      args.push(compound.slice(i + 1, end - 1));
      plain = plain.replace(/::?[\w-]+$/, '');
      i = end;
    } else {
      const end = ch === '\\' ? i + 2 : ch === '[' ? skipBlock(compound, i) : i + 1;
      plain += compound.slice(i, end);
      i = end;
    }
  }
  return { plain: plain || '*', args };
}

/**
 * Takes every `:has()` out of a compound, also out of `:not(:has(.x))`. `outside` is the compound
 * without them, and `holder` matches every element that could have them, so it leaves out a `:not()`
 * that contained one. `inside` holds their arguments as `{ arg, holder }`, where `holder` is only set
 * when the element with the `:has()` is around the compound: `.card` in `:is(.card:has(.x) .item)`.
 */
function takeHas(compound) {
  const inside = [];
  let outside = '';
  let holder = '';
  let i = 0;
  while (i < compound.length) {
    const [name] = /^:(?:has|not|is|where)(?=\()/.exec(compound.slice(i, i + 7)) || [];
    const end = name ? skipBlock(compound, i + name.length) : 0;
    const arg = name ? compound.slice(i + name.length + 1, end - 1) : '';
    if (name === ':has') inside.push(...splitSelectorList(arg).map((part) => ({ arg: part, holder: null })));
    else if (name && arg.includes(':has(')) {
      const nested = splitSelectorList(arg).map(takeHasFromCompounds);
      const rest = nested.map((part) => part.outside).filter((part) => part !== '*');
      inside.push(...nested.flatMap((part) => part.inside));
      if (rest.length > 0) outside += `${name}(${rest.join(', ')})`;
      if (name !== ':not') holder += `${name}(${nested.map((part) => part.holder).join(', ')})`;
    } else {
      const text = compound.slice(i, name ? end : compound[i] === '\\' ? i + 2 : i + 1);
      outside += text;
      holder += text;
      i += text.length;
      continue;
    }
    i = end;
  }
  return { outside, inside, holder: holder || '*' };
}

function takeHasFromCompounds(selector) {
  const compounds = splitCompounds(selector);
  const parts = compounds.map(({ text }) => takeHas(text));
  const last = parts[parts.length - 1];
  const join = (texts) => joinCompounds(compounds.map(({ combinator }, i) => ({ combinator, text: texts[i] || '*' })));
  return {
    outside: join(parts.map((part) => part.outside)),
    holder: join(parts.map((part) => (part === last ? part.holder : part.outside))),
    inside: parts.flatMap((part) => part.inside.map(({ arg, holder }) => ({ arg, holder: holder || (part === last ? null : part.holder) }))),
  };
}

/** How a `:has()` argument looks sideways: at the next sibling, at any later one, or not at all. */
const siblingsOf = (arg) => {
  const [, first, rest] = /^\s*([+~]?)([^]*)$/.exec(arg);
  return first === '+' && /[+~]/.test(rest) ? '~' : first || null;
};

const joinCompounds = (compounds) =>
  compounds.map(({ combinator, text }, i) => (i === 0 ? text : combinator === ' ' ? ` ${text}` : ` ${combinator} ${text}`)).join('');

/**
 * For each class and attribute in one selector (not a list): `self` when the changed element can be
 * the match, `within` selects matches below it, `beside` selects matches among and below its siblings,
 * and `above` describes matches of `:has()`, which are found from a holder around the changed element:
 * `{ holder, sibling, within, beside }`, where `sibling` also allows the holder right before it (`+`)
 * or any before it (`~`), and
 * `within` or `beside` select the matches from the holder when it is not the match itself.
 */
function selectorReach(selector) {
  const compounds = splitCompounds(restingSelector(selector));
  return compounds.flatMap(({ text }, i) => {
    const { outside, inside, holder } = takeHas(text);
    const { plain, args } = splitArguments(outside);
    const rest = compounds.slice(i + 1);
    const target = rest.length > 0 ? joinCompounds(rest) : null;
    const isBeside = target !== null && '+~'.includes(rest[0].combinator);
    const within = isBeside ? null : target;
    const beside = isBeside ? target : null;
    const holders = inside.flatMap(({ arg, holder: around }) => {
      const sibling = siblingsOf(arg);
      const above = around
        ? { holder: around, sibling, within: joinCompounds([{ combinator: '', text: outside }, ...rest]), beside: null }
        : { holder, sibling, within, beside };
      return tokensIn(arg).map((token) => ({ token, self: false, within: null, beside: null, above }));
    });
    if (target !== null) {
      const around = [plain, ...args].flatMap(tokensIn).map((token) => ({ token, self: false, within, beside }));
      return [...around, ...holders];
    }
    const direct = tokensIn(plain).map((token) => ({ token, self: true, within: null, beside: null }));
    // `.x:is(.dark *)`: the changed element can be an ancestor of the match
    const nested = args.flatMap((arg) =>
      tokensIn(arg).map((token) => ({ token, self: true, within: /[\s>+~]/.test(arg.trim()) ? plain : null, beside: null }))
    );
    return [...direct, ...nested, ...holders];
  });
}

exports.selectorReach = selectorReach;
exports.classToken = classToken;
exports.attributeToken = attributeToken;

  };
  __modules["domain/state-rules.js"] = function (module, exports, __require) {
/**
 * Pure compiler for interactive page states (`:hover`, `:focus`, `:active`, `:checked`).
 *
 * Elements are painted inline from their resting style, which would freeze these states. Painted
 * values therefore read `var(--sb-s-<prop>, <resting paint>)`, and this module mirrors the page's
 * own color rules as rules that set those variables. State rules set the remapped color; resting
 * rules that could outrank them reset the variable, so the page's own cascade picks the winner.
 */
const { isOk } = __require("foundation/result.js");
const { contrastRatio, formatCss, parseCssColor, toOklch } = __require("domain/color.js");
const { decideBackground, decideBorder, decideText } = __require("domain/surface.js");
const STATE_VAR_PREFIX = '--sb-s-';

/** Marks the subtree whose own page colors are being read; state colors stay off inside it. */
const READING_ATTR = 'data-sb-reading';
const STATE_PROPS = Object.freeze([
  'background-color',
  'color',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'outline-color',
  'fill',
  'stroke',
]);

const STATE_RE = /\\.|:(?:hover|focus|focus-visible|focus-within|active|checked)(?![\w-])/g;
const INTERACTIVE_RE = /\b(?:btn|button|input|select|textarea)\b/i;
const IDENT_RE = /(?:[\w-]|\\.|[^\x00-\x7f])+/y;
// Beyond this the copied rules cost more than hover feedback is worth
const MAX_RULES = 4000;

const isState = (token) => token[0] === ':';

// Escapes are matched first, so the colon in a class like `.a\\:hover` is not taken for a state
const hasStateSelector = (selector) => (selector.match(STATE_RE) || []).some(isState);

/** The selector of the element that a pseudo-element belongs to. */
const hostSelector = (selector) =>
  selector.replace(/(^|[^\\])::?(?:before|after|first-line|first-letter|placeholder|marker)(?![\w-]).*$/, '$1').trim();

/** The selector without its states and pseudo-element: what it matches when nobody interacts. */
const restingSelector = (selector) =>
  hostSelector(withoutNegatedStates(selector).replace(STATE_RE, (token) => (isState(token) ? '' : token)));

/** Drops `:not(:hover)` and the like, which hold while nobody interacts. */
function withoutNegatedStates(selector) {
  let out = '';
  let i = 0;
  while (i < selector.length) {
    const end = selector.startsWith(':not(', i) ? skipBlock(selector, i + 4) : 0;
    if (end && hasStateSelector(selector.slice(i, end))) i = end;
    else out += selector[i++];
  }
  return out;
}

/** Properties that painted elements must let state rules override. */
function statePropsOf(rules) {
  const props = new Set();
  for (const { selector, declarations } of rules) {
    if (!hasStateSelector(selector)) continue;
    for (const prop of Object.keys(declarations)) props.add(prop);
    if (declarations['background-color']) props.add('color');
  }
  return props;
}

/** Index just past the bracket that closes the one at `open`, skipping strings and escapes. */
function skipBlock(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\') i++;
    else if (ch === '"' || ch === "'") {
      for (i++; i < text.length && text[i] !== ch; i++) if (text[i] === '\\') i++;
    } else if (ch === '(' || ch === '[') depth++;
    else if ((ch === ')' || ch === ']') && --depth === 0) return i + 1;
  }
  return text.length;
}

/**
 * The start of a selector up to the element that must be in a state, as `.row:hover` in
 * `.row:hover .cell`, or that element's own selector when it is inside `:is()`. Null when the
 * selector can match without any such element, or when the state is inside `:not()` or `:has()`.
 */
function stateHead(selector) {
  let isFound = false;
  let i = 0;
  while (i < selector.length) {
    const ch = selector[i];
    if (isFound && /[\s>+~]/.test(ch)) return selector.slice(0, i);
    if (ch === '\\') i += 2;
    else if (ch === '(' || ch === '[') {
      const end = skipBlock(selector, i);
      if (!isFound && /:(?:is|where)$/.test(selector.slice(0, i))) {
        const heads = splitSelectorList(selector.slice(i + 1, end - 1)).map(stateHead);
        if (heads.length > 0 && heads.every(Boolean)) return `:is(${heads.join(', ')})`;
      }
      i = end;
    } else {
      isFound = isFound || (ch === ':' && selector.slice(i).search(STATE_RE) === 0);
      i++;
    }
  }
  return isFound ? selector : null;
}
function splitSelectorList(selectorList) {
  const parts = [];
  let start = 0;
  let i = 0;
  while (i < selectorList.length) {
    const ch = selectorList[i];
    if (ch === '\\') i += 2;
    else if (ch === '(' || ch === '[') i = skipBlock(selectorList, i);
    else if (ch === ',') {
      parts.push(selectorList.slice(start, i).trim());
      start = ++i;
    } else i++;
  }
  parts.push(selectorList.slice(start).trim());
  return parts.filter(Boolean);
}

/** CSS specificity packed into one comparable number (ids, then classes, then types). */
function selectorSpecificity(selector) {
  const ID = 1e6;
  const CLASS = 1e3;
  let total = 0;
  let i = 0;
  const ident = () => {
    IDENT_RE.lastIndex = i;
    const hit = IDENT_RE.exec(selector);
    if (hit) i = IDENT_RE.lastIndex;
    return hit ? hit[0].toLowerCase() : '';
  };
  const args = () => {
    if (selector[i] !== '(') return null;
    const end = skipBlock(selector, i);
    const inner = selector.slice(i + 1, end - 1);
    i = end;
    return inner;
  };
  while (i < selector.length) {
    const ch = selector[i];
    if (ch === '[') {
      total += CLASS;
      i = skipBlock(selector, i);
    } else if (ch === '#' || ch === '.') {
      i++;
      ident();
      total += ch === '#' ? ID : CLASS;
    } else if (ch === ':') {
      const isElement = selector[i + 1] === ':';
      i += isElement ? 2 : 1;
      const name = ident();
      const inner = args();
      if (isElement || ['before', 'after', 'first-line', 'first-letter'].includes(name)) total += 1;
      else if (inner !== null && ['is', 'not', 'has'].includes(name)) {
        total += Math.max(0, ...splitSelectorList(inner).map(selectorSpecificity));
      } else if (name !== 'where') total += CLASS;
    } else if (ident()) total += 1;
    else i++;
  }
  return total;
}

/** Substitutes `var()` references; returns null when one cannot be resolved. */
function expandVars(value, lookup) {
  let out = value;
  for (let pass = 0; pass < 12; pass++) {
    const at = out.indexOf('var(');
    if (at < 0) return out.trim();
    const end = skipBlock(out, at + 3);
    const inner = out.slice(at + 4, end - 1);
    const comma = inner.indexOf(',');
    const name = (comma < 0 ? inner : inner.slice(0, comma)).trim();
    const found = lookup(name).trim() || (comma < 0 ? '' : inner.slice(comma + 1).trim());
    if (!found) return null;
    out = out.slice(0, at) + found + out.slice(end);
  }
  return null;
}

/** Adds the "not being read" condition without changing specificity; pseudo-elements must stay last. */
function outsideReading(selector) {
  const element = /(^|[^\\])(?=:(?::|before\b|after\b|first-line\b|first-letter\b))/.exec(selector);
  const end = element ? element.index + element[1].length : selector.length;
  return `${selector.slice(0, end)}:where(:not([${READING_ATTR}], [${READING_ATTR}] *))${selector.slice(end)}`;
}

const cssOf = (decision) => (decision._tag === 'RemapSolid' ? decision.css : null);

function remapStateColors(rule, stateParts, theme, lookup, sample) {
  const resolved = {};
  for (const [prop, { value }] of Object.entries(rule.declarations)) {
    const expanded = expandVars(value, (name) => rule.localVars[name] || lookup(name));
    const parsed = expanded === null ? null : parseCssColor(expanded);
    if (parsed && isOk(parsed)) resolved[prop] = parsed.value;
  }
  if (Object.keys(resolved).length === 0) return {};
  const resting = sample(restingSelector(stateParts[0]));
  const isInteractive = resting ? resting.isInteractive : INTERACTIVE_RE.test(stateParts.join());
  const bgDecision = resolved['background-color'] && decideBackground(resolved['background-color'], theme, { isInteractive });
  const ownBg = bgDecision && (bgDecision._tag === 'RemapSolid' ? bgDecision.color : bgDecision._tag === 'Preserve' && resolved['background-color']);
  const backdrop = ownBg && ownBg.a > 0.5 ? ownBg : (resting && resting.backdrop) || theme.colors.bg1;

  const css = {};
  for (const [prop, color] of Object.entries(resolved)) {
    let mapped;
    if (prop === 'background-color') mapped = cssOf(bgDecision);
    else if (prop.startsWith('border-') || prop === 'outline-color') mapped = cssOf(decideBorder(color, backdrop, theme));
    // Without a known backdrop, light ink on a light theme belongs to a dark element we cannot see
    else if (!ownBg && !resting && !theme.isDark && toOklch(color).L > 0.85) mapped = null;
    else mapped = cssOf(decideText(color, backdrop, theme));
    css[prop] = mapped === null ? formatCss(color) : mapped;
  }
  // Only the background changes: keep the resting ink unless the new background would swallow it
  const onElement = !stateParts.some((part) => part.includes('::'));
  if (onElement && backdrop === ownBg && !resolved.color && resting && resting.ink && contrastRatio(resting.ink, ownBg) < 4.5) {
    const ink = cssOf(decideText(resting.color, ownBg, theme));
    if (ink) css.color = ink;
  }
  return css;
}

/**
 * @param rules page rules in cascade order: `{ selector, declarations: { prop: { value, important } }, conditions, localVars }`
 * @param lookup resolves a custom property on the document root, or returns ''
 * @param sample describes one element matching a resting selector as
 *   `{ isInteractive, backdrop, color, ink }`, or returns null
 * @returns the stylesheet, the properties that have at least one state rule, and the state rules
 *   whose colors were all `copied` into it; others have colors that depend on the element
 */
function compileStateRules(rules, theme, lookup, sample = () => null) {
  const weakest = new Map();
  const copied = new Set();
  const prepared = rules.map((rule) => {
    const parts = splitSelectorList(rule.selector);
    const stateParts = parts.filter(hasStateSelector);
    const colors = stateParts.length > 0 ? remapStateColors(rule, stateParts, theme, lookup, sample) : {};
    if (stateParts.length > 0 && Object.keys(rule.declarations).every((prop) => colors[prop])) copied.add(rule);
    for (const prop of Object.keys(colors)) {
      const spec = Math.min(...stateParts.map(selectorSpecificity));
      weakest.set(prop, Math.min(spec, weakest.get(prop) ?? Infinity));
    }
    return { rule, stateParts, restingParts: parts.filter((part) => !hasStateSelector(part)), colors };
  });

  const out = [];
  const emit = (rule, selectors, body) => {
    if (selectors.length === 0 || body.length === 0) return;
    const open = rule.conditions.map((condition) => `${condition} { `).join('');
    out.push(`${open}${selectors.join(', ')} { ${body.join(' ')} }${' }'.repeat(rule.conditions.length)}`);
  };

  for (const { rule, stateParts, restingParts, colors } of prepared) {
    const bang = (prop) => ((rule.declarations[prop] || rule.declarations['background-color']).important ? ' !important' : '');
    emit(
      rule,
      stateParts.map(outsideReading),
      Object.entries(colors).flatMap(([prop, css]) => [
        `${STATE_VAR_PREFIX}${prop}: ${css}${bang(prop)};`,
        `${prop}: ${css}${bang(prop)};`,
      ])
    );

    const layered = rule.conditions.some((condition) => condition.startsWith('@layer'));
    const contested = Object.keys(rule.declarations).filter((prop) => weakest.has(prop));
    for (const prop of contested) {
      const rivals = restingParts.filter(
        (part) => layered || rule.declarations[prop].important || selectorSpecificity(part) >= weakest.get(prop)
      );
      emit(rule, rivals, [`${STATE_VAR_PREFIX}${prop}: initial${bang(prop)};`]);
    }
  }

  return weakest.size === 0 || out.length > MAX_RULES
    ? { css: '', props: new Set(), copied: new Set() }
    : { css: out.join('\n'), props: new Set(weakest.keys()), copied };
}

exports.withoutNegatedStates = withoutNegatedStates;
exports.statePropsOf = statePropsOf;
exports.skipBlock = skipBlock;
exports.stateHead = stateHead;
exports.splitSelectorList = splitSelectorList;
exports.selectorSpecificity = selectorSpecificity;
exports.expandVars = expandVars;
exports.compileStateRules = compileStateRules;
exports.STATE_VAR_PREFIX = STATE_VAR_PREFIX;
exports.READING_ATTR = READING_ATTR;
exports.STATE_PROPS = STATE_PROPS;
exports.hasStateSelector = hasStateSelector;
exports.hostSelector = hostSelector;
exports.restingSelector = restingSelector;

  };
  __modules["interpreters/page-styles.js"] = function (module, exports, __require) {
/**
 * Reads the page's own stylesheets into plain data: the color rules `state-rules` needs, and which
 * elements each class and attribute can recolor, and which rules differ between two readings. Never fetches: a cross-origin sheet that the browser
 * does not let scripts read only sets `opaque`.
 */
const { isOk, tryCatchResult } = __require("foundation/result.js");
const { selectorReach } = __require("domain/selector-reach.js");
const { STATE_PROPS, hasStateSelector, hostSelector, restingSelector, splitSelectorList, stateHead, withoutNegatedStates } = __require("domain/state-rules.js");

// Properties whose value the page may give as one `var()` in a shorthand, leaving the longhand empty
const SHORTHANDS = Object.freeze({
  'background-color': ['background'],
  'border-top-color': ['border-color', 'border-top', 'border'],
  'border-right-color': ['border-color', 'border-right', 'border'],
  'border-bottom-color': ['border-color', 'border-bottom', 'border'],
  'border-left-color': ['border-color', 'border-left', 'border'],
  'outline-color': ['outline'],
});

const EDGE_PROPS = ['top', 'right', 'bottom', 'left'].flatMap((side) => [`border-${side}-width`, `border-${side}-style`]);
// Only visible borders and outlines are painted, so what makes them visible counts too
const COLOR_PROPS = new Set([...STATE_PROPS, 'background-image', 'box-shadow', ...EDGE_PROPS, 'outline-style', 'outline-width']);
// A custom property holding a length or time cannot be part of a color
const MEASURE_RE = /^\s*-?[\d.]+(?:px|r?em|[sdl]?v[hw]|m?s|deg|fr)\s*$/;

// Unreadable sheets may well contain this
const SYSTEM_DARK = '@media (prefers-color-scheme: dark)';

const RULE_TYPE = Object.freeze({ IMPORT: 3, MEDIA: 4, SUPPORTS: 12 });

function readDeclarations(style) {
  const declarations = {};
  const localVars = {};
  const colors = [];
  let setsColorVars = false;
  for (let i = 0; i < style.length; i++) {
    const prop = style[i];
    if (prop.startsWith('--')) {
      localVars[prop] = style.getPropertyValue(prop);
      if (MEASURE_RE.test(localVars[prop])) continue;
      setsColorVars = true;
      colors.push(`${prop}:${localVars[prop]}`);
    } else if (COLOR_PROPS.has(prop)) {
      if (!STATE_PROPS.includes(prop)) {
        colors.push(`${prop}:${style.getPropertyValue(prop)}`);
        continue;
      }
      const source = [prop, ...(SHORTHANDS[prop] || [])].find((name) => style.getPropertyValue(name));
      if (source) {
        declarations[prop] = {
          value: style.getPropertyValue(source),
          important: style.getPropertyPriority(source) === 'important',
        };
      }
      colors.push(`${prop}:${source ? `${style.getPropertyValue(source)}!${style.getPropertyPriority(source)}` : ''}`);
    }
  }
  return { declarations, localVars, setsColorVars, colors };
}

/** The at-rule prelude to repeat around a copied rule; null when the rule cannot be copied safely. */
function groupCondition(rule) {
  if (rule.type === RULE_TYPE.MEDIA) return `@media ${rule.media.mediaText}`;
  if (rule.type === RULE_TYPE.SUPPORTS) return `@supports ${rule.conditionText}`;
  if (typeof rule.containerQuery === 'string') return `@container ${rule.containerName} ${rule.containerQuery}`;
  // `@layer name { … }`; keyframes also have a name, but a non-zero type
  if (rule.type === 0 && typeof rule.name === 'string') return `@layer ${rule.name}`.trim();
  return null;
}

const cssRulesOf = (sheet) => {
  const list = tryCatchResult(() => sheet.cssRules, () => null);
  return isOk(list) ? list.value || null : null;
};

const pageSheets = (doc) =>
  [...Array.from(doc.styleSheets || []), ...Array.from(doc.adoptedStyleSheets || [])].filter((sheet) => {
    const owner = sheet.ownerNode;
    return !(owner && owner.getAttribute && owner.getAttribute('data-safari-boost-style') === '1');
  });

const mediaOf = (sheet) => (sheet.media && sheet.media.mediaText) || '';

/** Changes when sheets or top-level rules come, go or switch off, including by scripts that never touch the DOM. */
function pageStylesVersion(doc) {
  return pageSheets(doc)
    .map((sheet) => `${sheet.disabled ? '-' : ''}${(cssRulesOf(sheet) || { length: 'x' }).length}${mediaOf(sheet)}`)
    .join();
}

/** Whether a reading already holds everything in `sheet`; imported and unreadable parts can arrive later. */
function hasReadSheet(pageStyles, sheet) {
  const list = sheet && pageStyles.sheets.has(sheet) ? cssRulesOf(sheet) : null;
  return Boolean(list) && !Array.from(list).some((rule) => rule.type === RULE_TYPE.IMPORT);
}

/** One selector for all; `:is()` skips those this browser cannot parse instead of rejecting the whole list. */
const isAnyOf = (selectors) => (selectors.length > 0 ? `:is(${selectors.join(', ')})` : '');

function nestSelector(selector, parent) {
  if (!parent) return selector;
  return selector.includes('&') ? selector.replace(/&/g, `:is(${parent})`) : `:is(${parent}) ${selector}`;
}

/**
 * The color rules that are new, gone or in a different order between two readings, as
 * `{ selector, isInherited }`. An entry is `null` for a sheet that scripts may not read.
 */
function changedColorRules(before, after) {
  const onlyIn = (a, b) => Array.from(a.colorRules).filter(([key]) => !b.colorRules.has(key)).map(([, rule]) => rule);
  const was = Array.from(before.colorRules.keys()).filter((key) => after.colorRules.has(key));
  const is = Array.from(after.colorRules.keys()).filter((key) => before.colorRules.has(key));
  let start = 0;
  let end = is.length;
  while (start < end && was[start] === is[start]) start++;
  while (end > start && was[end - 1] === is[end - 1]) end--;
  const moved = is.slice(start, end).map((key) => after.colorRules.get(key));
  return [...onlyIn(before, after), ...onlyIn(after, before), ...moved];
}

/** The elements a rule paints while nobody interacts with them; empty when it only styles a state. */
const restingTargets = (selectorList) =>
  splitSelectorList(selectorList)
    .map(withoutNegatedStates)
    .filter((selector) => !hasStateSelector(selector))
    .map(restingSelector)
    // `.a > ::before` belongs to any child of `.a`
    .map((selector) => (/(^|[\s>+~])$/.test(selector) ? `${selector}*` : selector));

const HAS_CHECKED_RE = /:checked(?![\w-])/;
// Copied state rules carry plain colors only: no images, shadows, or borders that appear
const UNCOPIED_RE = /^(?:(?:background-image|box-shadow):(?!\s*(?:none|initial)?\s*$)|.*-(?:width|style):)/;

/** Each selector of a list that needs a state to match, as `{ selector, head }` (see `stateHead`). */
const stateTargets = (selectorList) =>
  splitSelectorList(selectorList)
    .filter((selector) => HAS_CHECKED_RE.test(selector) || hasStateSelector(withoutNegatedStates(selector)))
    .map(hostSelector)
    .filter(hasStateSelector)
    .map((selector) => ({ selector: /[\s>+~]$/.test(selector) ? `${selector} *` : selector, head: stateHead(selector) }));
function readPageStyles(doc) {
  const rules = [];
  const colorRules = new Map();
  const rulesByMedia = new Map();
  const containerRules = [];
  const stateRules = [];
  const toggleRules = [];
  const reachByToken = new Map();
  const pseudoHosts = new Set();
  let opaque = false;

  // `setsVars`: descendants that match nothing themselves can still use the variables it sets
  function indexReach(selector, setsVars) {
    for (const { token, self, within, beside, above } of splitSelectorList(selector).flatMap(selectorReach)) {
      if (!reachByToken.has(token)) reachByToken.set(token, { self: false, setsVars: false, within: null, beside: null, above: null });
      const reach = reachByToken.get(token);
      reach.self = reach.self || self;
      reach.setsVars = reach.setsVars || setsVars;
      if (within) (reach.within ||= new Set()).add(within);
      if (beside) (reach.beside ||= new Set()).add(beside);
      if (above) (reach.above ||= new Map()).set(Object.values(above).join('\n'), above);
    }
  }

  // `.a > ::before` is generated by any child of `.a`
  function indexPseudoHosts(selector) {
    for (const part of splitSelectorList(selector)) {
      const hit = /^(.*?)::?(?:before|after)\b/.exec(part);
      if (hit) pseudoHosts.add(/(^|[\s>+~])$/.test(hit[1]) ? `${hit[1]}*` : hit[1]);
    }
  }

  function addColorRule(key, rule, conditions) {
    // A repeated rule can win over what came between, so each copy counts
    let copy = 0;
    while (colorRules.has(`${copy} ${key}`)) copy++;
    colorRules.set(`${copy} ${key}`, rule);
    for (const condition of conditions) {
      if (condition.startsWith('@container')) containerRules.push(rule);
      if (!condition.startsWith('@media') || /\bprint\b/.test(condition)) continue;
      const media = condition.slice('@media '.length);
      if (!rulesByMedia.has(media)) rulesByMedia.set(media, []);
      rulesByMedia.get(media).push(rule);
    }
  }

  function readRules(list, conditions, parent) {
    for (const rule of Array.from(list)) {
      // Declarations directly inside a nested `@media` have no selector of their own
      if (rule.style && (rule.selectorText !== undefined || parent)) {
        const selector = rule.selectorText === undefined ? parent : nestSelector(rule.selectorText, parent);
        const { declarations, localVars, colors, setsColorVars } = readDeclarations(rule.style);
        const content = rule.style.getPropertyValue('content');
        if (colors.length > 0) indexReach(selector, setsColorVars);
        if (content) indexPseudoHosts(selector);
        const copy = { selector, declarations, conditions, localVars };
        if (colors.length > 0 || content) {
          const clearsImage = colors.some((color) => color.startsWith('background-image:'));
          const canCopy = !content && !setsColorVars && !colors.some((color) => UNCOPIED_RE.test(color));
          const isInherited = setsColorVars || Boolean(declarations.color);
          addColorRule([...conditions, selector, ...colors, content].join('\n'), { selector, isInherited }, conditions);
          for (const target of stateTargets(selector)) {
            stateRules.push({ ...target, isInherited });
            if (HAS_CHECKED_RE.test(target.selector)) toggleRules.push({ selector: target.selector, copy: canCopy ? copy : null, clearsImage });
          }
        }
        if (Object.keys(declarations).length > 0) rules.push(copy);
        if (rule.cssRules && rule.cssRules.length > 0) readRules(rule.cssRules, conditions, selector);
      } else if (rule.type === RULE_TYPE.IMPORT) {
        const layer = typeof rule.layerName === 'string' ? [`@layer ${rule.layerName}`.trim()] : [];
        if (rule.styleSheet) readSheet(rule.styleSheet, [...conditions, ...layer]);
      } else if (rule.cssRules) {
        const condition = groupCondition(rule);
        if (condition) readRules(rule.cssRules, [...conditions, condition], parent);
      }
    }
  }

  function readSheet(sheet, conditions) {
    if (sheet.disabled) return;
    const list = cssRulesOf(sheet);
    const media = mediaOf(sheet);
    if (!list) {
      opaque = true;
      addColorRule(`unreadable\n${sheet.href}\n${media}`, null, [...conditions, `@media ${media || 'all'}`, SYSTEM_DARK]);
      return;
    }
    readRules(list, media ? [...conditions, `@media ${media}`] : conditions, '');
  }

  const sheets = new Set(pageSheets(doc));
  for (const sheet of sheets) readSheet(sheet, []);
  const pseudoHostSelector = isAnyOf(Array.from(pseudoHosts));
  return Object.freeze({ sheets, rules, colorRules, rulesByMedia, containerRules, stateRules, toggleRules, reachByToken, pseudoHostSelector, opaque, version: pageStylesVersion(doc) });
}

exports.pageStylesVersion = pageStylesVersion;
exports.hasReadSheet = hasReadSheet;
exports.changedColorRules = changedColorRules;
exports.readPageStyles = readPageStyles;
exports.isAnyOf = isAnyOf;
exports.restingTargets = restingTargets;

  };
  __modules["interpreters/stylesheet.js"] = function (module, exports, __require) {
/**
 * Pure stylesheet compiler: Theme + SiteProfile + custom CSS -> declarative StylesheetSpecs.
 */
const { READING_ATTR, STATE_VAR_PREFIX } = __require("domain/state-rules.js");
const STYLE_IDS = Object.freeze({
  stateReset: 'safari-boost-state-reset',
  state: 'safari-boost-state',
  base: 'safari-boost-theme',
  site: 'safari-boost-site',
  custom: 'safari-boost-custom',
});
const PSEUDO_NAMES = Object.freeze(['before', 'after']);
const PSEUDO_PROPS = Object.freeze([
  'background-color',
  'background-image',
  'color',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
]);
const pseudoVar = (name, prop) => `--sb-${name}-${prop}`;

// Pseudo-elements take no inline style, so their paint travels as variables on the host element
const PSEUDO_CSS = PSEUDO_NAMES.flatMap((name) =>
  PSEUDO_PROPS.map(
    (prop) =>
      `[data-sb-${name}~="${prop}"]::${name} { ${prop}: var(${STATE_VAR_PREFIX}${prop}, var(${pseudoVar(name, prop)})) !important; }`
  )
).join('\n');

// Holds back only color transitions while page colors are read, so a menu that slides open still slides
const READING_GUARD_CSS = ['', '::before', '::after']
  .flatMap((pseudo) => [`[${READING_ATTR}]${pseudo}`, `[${READING_ATTR}] *${pseudo}`])
  .join(', ')
  .concat(
    ' { transition-property: transform, translate, scale, rotate, opacity, visibility, width, height, max-width, ',
    'max-height, top, right, bottom, left, margin, padding, clip-path, filter !important; }'
  );

/** Stops state colors inheriting from a hovered ancestor. Lowest layer, so any page rule outranks it. */
function compileStateResetCss(props) {
  if (props.size === 0) return '';
  const reset = (names) => names.map((prop) => `${STATE_VAR_PREFIX}${prop}: initial;`).join(' ');
  const all = Array.from(props);
  // Text that inherits its color keeps inheriting it when an ancestor changes state
  return `@layer sb-state-reset {
[data-sb-mapped] { ${reset(all.filter((prop) => prop !== 'color'))} }
[data-sb-mapped]:not([data-sb-inherits]), [data-sb-mapped]::before, [data-sb-mapped]::after { ${reset(all)} }
}`;
}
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
  caret-color: var(--sb-text) !important;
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

${PSEUDO_CSS}

${READING_GUARD_CSS}
`;
}
function compileStylesheets(theme, siteProfile, customCss = '') {
  return Object.freeze([
    { id: STYLE_IDS.base, css: compileBaseCss(theme) },
    { id: STYLE_IDS.site, css: siteProfile ? siteProfile.buildCss(theme) : '' },
    { id: STYLE_IDS.custom, css: customCss || '' },
  ]);
}

exports.compileStateResetCss = compileStateResetCss;
exports.compileBaseCss = compileBaseCss;
exports.compileStylesheets = compileStylesheets;
exports.STYLE_IDS = STYLE_IDS;
exports.PSEUDO_NAMES = PSEUDO_NAMES;
exports.PSEUDO_PROPS = PSEUDO_PROPS;
exports.pseudoVar = pseudoVar;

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
      getComputedStyle: (el, pseudo) => win.getComputedStyle(el, pseudo),
      scheduleFrame: (fn) =>
        typeof win.requestAnimationFrame === 'function'
          ? win.requestAnimationFrame(fn)
          : setTimeout(fn, 16),
      delay: (fn, ms) => setTimeout(fn, ms),
      observeMutations: (target, cb) => {
        if (typeof win.MutationObserver !== 'function') return { disconnect: () => {} };
        const obs = new win.MutationObserver(cb);
        obs.observe(target, { childList: true, subtree: true, attributes: true, attributeOldValue: true });
        return { disconnect: () => obs.disconnect(), takeRecords: () => obs.takeRecords() };
      },
      // Caught on the way down, because `load` does not bubble and pages can stop the others.
      // Element `load` events never reach the window, and `resize` only happens there.
      observeEvents: (types, cb) => {
        const targetOf = (type) => (type === 'resize' ? win : doc);
        const listener = (event) => cb(event.target);
        types.forEach((type) => targetOf(type).addEventListener(type, listener, { capture: true, passive: true }));
        return { disconnect: () => types.forEach((type) => targetOf(type).removeEventListener(type, listener, { capture: true })) };
      },
      observeMedia: (media, cb) => {
        const query = win.matchMedia(media);
        query.addEventListener('change', cb);
        return { disconnect: () => query.removeEventListener('change', cb) };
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
