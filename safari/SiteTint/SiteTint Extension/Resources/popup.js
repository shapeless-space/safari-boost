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
  __modules["apps/popup/main.js"] = function (module, exports, __require) {
/**
 * Thin Popup effect & view interpreter: dispatches `PopupAction` into `reducePopupState`
 * and executes emitted `PopupEffect` ADTs via `StorageInterpreter` and `TabPort`.
 */
const { match } = __require("foundation/adt.js");
const { Err, Ok, isErr, isOk, tryCatchAsyncResult, unwrapOr } = __require("foundation/result.js");
const { Color, contrastRatio, toRgba } = __require("domain/color.js");
const { createDefaultBoostBook, encodeBoostBook, encodePolarity } = __require("domain/boost.js");
const { PRESET_LIST, getPreset, resolveTheme, swatchesForBoost } = __require("domain/palette.js");
const { RuntimeCommand } = __require("domain/protocol.js");
const { detectDomainFamily, formatScopeKey } = __require("domain/scope.js");
const { createBrowserStoragePort, createBrowserTabPort } = __require("interpreters/ports.js");
const { StorageError, createStorageInterpreter } = __require("interpreters/storage-interpreter.js");
const { PopupAction, createInitialPopupState, reducePopupState } = __require("apps/popup/state.js");

const CSS_SNIPPETS = Object.freeze({
  'hide-sponsored': `\n/* Hide sponsored Amazon placements */\n[data-component-type="sp-sponsored-result"],\n.AdHolder {\n  display: none !important;\n}\n`,
  'reader-width': `\n/* Center main article column */\nmain, article {\n  max-width: 780px;\n  margin-inline: auto;\n}\n`,
  'rounded-cards': `\n/* Extra soft rounded cards */\n.a-box, .s-card-container, article {\n  border-radius: 14px !important;\n}\n`,
});

function createPopupApp() {
  const storage = createStorageInterpreter(createBrowserStoragePort(), null);
  const tabPort = createBrowserTabPort();

  const els = {
    siteHost: document.getElementById('site-host'),
    siteBadge: document.getElementById('site-badge'),
    brandDot: document.getElementById('brand-dot'),
    scopeToggle: document.getElementById('scope-toggle'),
    scopeLabel: document.getElementById('scope-label'),
    contrastPill: document.getElementById('contrast-pill'),
    restrictedNotice: document.getElementById('restricted-notice'),
    toggleEnabled: document.getElementById('toggle-enabled'),
    modeBtns: Array.from(document.querySelectorAll('.mode-btn')),
    tabBtns: Array.from(document.querySelectorAll('.tab-btn')),
    panels: Array.from(document.querySelectorAll('.panel')),
    tintPadWrap: document.getElementById('tint-pad-wrap'),
    tintPad: document.getElementById('tint-pad'),
    tintPuck: document.getElementById('tint-puck'),
    btnNeutralTint: document.getElementById('btn-neutral-tint'),
    presetGrid: document.getElementById('preset-grid'),
    presetName: document.getElementById('preset-name'),
    colorBackground: document.getElementById('color-background'),
    colorSurface: document.getElementById('color-surface'),
    colorText: document.getElementById('color-text'),
    colorAccent: document.getElementById('color-accent'),
    hexBackground: document.getElementById('hex-background'),
    hexSurface: document.getElementById('hex-surface'),
    hexText: document.getElementById('hex-text'),
    hexAccent: document.getElementById('hex-accent'),
    sliderContrast: document.getElementById('slider-contrast'),
    sliderBrightness: document.getElementById('slider-brightness'),
    sliderImageDim: document.getElementById('slider-imagedim'),
    valContrast: document.getElementById('val-contrast'),
    valBrightness: document.getElementById('val-brightness'),
    valImageDim: document.getElementById('val-imagedim'),
    toggleProductFrames: document.getElementById('toggle-product-frames'),
    btnResetSite: document.getElementById('btn-reset-site'),
    statusTexts: Array.from(document.querySelectorAll('[data-status]')),
    customCss: document.getElementById('custom-css'),
    btnClearCss: document.getElementById('btn-clear-css'),
    chipBtns: Array.from(document.querySelectorAll('.chip-btn')),
    toggleGlobal: document.getElementById('toggle-global'),
    sitesList: document.getElementById('sites-list'),
    sitesCount: document.getElementById('sites-count'),
    btnExport: document.getElementById('btn-export'),
    btnImport: document.getElementById('btn-import'),
    importFile: document.getElementById('import-file'),
  };

  let state = createInitialPopupState({ book: createDefaultBoostBook(), hostname: '', isRestricted: true });
  let activeTabId = null;
  let persistTimer = null;
  let pendingBook = null;
  let storageReadable = false;
  let paintedPadIsDark = null;

  async function sendTabCommand(command) {
    if (!tabPort || !activeTabId || state.isRestricted) return Ok(undefined);
    return tabPort.sendCommand(activeTabId, command);
  }

  async function persist(book) {
    clearTimeout(persistTimer);
    pendingBook = null;
    // Saving over a book we could not read would wipe the user's Boosts
    if (!storageReadable) return Err(StorageError.Unavailable());
    return storage.saveBoostBook(book);
  }

  function reportSaveError(res) {
    if (isErr(res)) dispatch(PopupAction.StatusUpdated(`Save error: ${res.error.code}`));
  }

  function runEffects(effects) {
    for (const effect of effects) {
      match(effect, {
        PreviewTab: ({ boost }) => sendTabCommand(RuntimeCommand.PreviewBoost(boost)),
        ApplyTab: ({ boost }) => sendTabCommand(RuntimeCommand.ApplyBoost(boost)),
        ResetTab: () => sendTabCommand(RuntimeCommand.ResetBoost()),
        PersistNow: ({ book }) => {
          persist(book).then(reportSaveError);
        },
        SchedulePersist: ({ book, boost }) => {
          clearTimeout(persistTimer);
          pendingBook = book;
          persistTimer = setTimeout(async () => {
            const saved = await persist(book);
            const delivered = await sendTabCommand(RuntimeCommand.ApplyBoost(boost));
            if (isErr(saved)) reportSaveError(saved);
            else dispatch(PopupAction.StatusUpdated(isOk(delivered) ? 'Saved' : 'Saved. Reload the page to apply'));
          }, 150);
        },
      });
    }
  }

  function dispatch(action) {
    const { state: nextState, effects } = reducePopupState(state, action);
    state = nextState;
    render();
    runEffects(effects);
  }

  function paintTintPadCanvas(isDark) {
    // ~31k gamut-mapped pixels: only repaint when the gradient itself changes, not on every drag event
    if (paintedPadIsDark === isDark) return;
    paintedPadIsDark = isDark;
    const canvas = els.tintPad;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const w = canvas.width;
      const h = canvas.height;
      const img = ctx.createImageData(w, h);
      const data = img.data;
      for (let y = 0; y < h; y++) {
        const cNorm = 1 - y / (h - 1);
        const L = isDark ? 0.24 + cNorm * 0.34 : 0.94 - cNorm * 0.28;
        const C = cNorm * (isDark ? 0.18 : 0.16);
        for (let x = 0; x < w; x++) {
          const hue = (x / (w - 1)) * 360;
          const rgb = toRgba(Color.Oklch(L, C, hue));
          const idx = (y * w + x) * 4;
          data[idx] = Math.round(rgb.r);
          data[idx + 1] = Math.round(rgb.g);
          data[idx + 2] = Math.round(rgb.b);
          data[idx + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    }
  }

  function renderTintPad(isDark, boost, swatches) {
    paintTintPadCanvas(isDark);

    const coord = match(boost.source, {
      Preset: ({ presetId }) => getPreset(presetId).tint,
      TintPad: ({ hue, chroma }) => ({ hue, chroma }),
      CustomSwatches: () => ({ hue: 250, chroma: 0.35 }),
    });
    const xPct = 4 + (coord.hue / 360) * 92;
    const yPct = 10 + (1 - Math.min(1, Math.max(0, coord.chroma))) * 80;
    els.tintPuck.style.left = `${xPct}%`;
    els.tintPuck.style.top = `${yPct}%`;
    els.tintPuck.style.backgroundColor = swatches.accent;
  }

  function renderPresets(boost) {
    const activePresetId = boost.source._tag === 'Preset' ? boost.source.presetId : null;
    els.presetGrid.innerHTML = '';
    for (const preset of PRESET_LIST) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `preset-btn${activePresetId === preset.id ? ' active' : ''}`;
      btn.dataset.presetId = preset.id;
      btn.title = preset.name;

      const dot = document.createElement('span');
      dot.className = 'preset-dot';
      dot.style.background = preset.swatches.background;
      const half = document.createElement('span');
      half.className = 'preset-dot-accent';
      half.style.background = preset.swatches.accent;
      dot.appendChild(half);

      const label = document.createElement('span');
      label.className = 'preset-title';
      label.textContent = preset.shortName;

      btn.appendChild(dot);
      btn.appendChild(label);
      btn.addEventListener('click', () => dispatch(PopupAction.SelectPreset(preset.id)));
      els.presetGrid.appendChild(btn);
    }
  }

  function renderSitesList() {
    els.sitesList.innerHTML = '';
    const list = Object.values(state.book.entries || {}).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    els.sitesCount.textContent = `${list.length} ${list.length === 1 ? 'site' : 'sites'}`;
    els.toggleGlobal.checked = Boolean(state.book.global.enabled);

    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'section-hint';
      empty.textContent = 'No custom site boosts yet.';
      els.sitesList.appendChild(empty);
      return;
    }

    for (const boost of list) {
      const key = formatScopeKey(boost.scope);
      const swatches = swatchesForBoost(boost, boost.polarity._tag !== 'Light');
      const row = document.createElement('div');
      row.className = 'site-row';

      const left = document.createElement('div');
      left.className = 'site-row-left';

      const dot = document.createElement('span');
      dot.className = 'preset-dot';
      dot.style.background = swatches.background;
      const half = document.createElement('span');
      half.className = 'preset-dot-accent';
      half.style.background = swatches.accent;
      dot.appendChild(half);

      const meta = document.createElement('div');
      meta.style.minWidth = '0';
      const keyEl = document.createElement('div');
      keyEl.className = 'site-row-key';
      keyEl.textContent = key;
      const subEl = document.createElement('div');
      subEl.className = 'site-row-sub';
      const sourceLabel = match(boost.source, {
        Preset: ({ presetId }) => getPreset(presetId).name,
        TintPad: () => '2D Tint',
        CustomSwatches: () => 'Custom',
      });
      subEl.textContent = `${sourceLabel} · ${encodePolarity(boost.polarity)}`;
      meta.appendChild(keyEl);
      meta.appendChild(subEl);

      left.appendChild(dot);
      left.appendChild(meta);

      const actions = document.createElement('div');
      actions.className = 'site-row-actions';

      const sw = document.createElement('label');
      sw.className = 'switch small';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = Boolean(boost.enabled);
      cb.addEventListener('change', () => dispatch(PopupAction.ToggleSavedSite(boost.scope, cb.checked)));
      const track = document.createElement('span');
      track.className = 'switch-track';
      const thumb = document.createElement('span');
      thumb.className = 'switch-thumb';
      track.appendChild(thumb);
      sw.appendChild(cb);
      sw.appendChild(track);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'icon-btn';
      delBtn.title = `Remove ${key}`;
      delBtn.textContent = '✕';
      delBtn.addEventListener('click', () => dispatch(PopupAction.DeleteSavedSite(boost.scope)));

      actions.appendChild(sw);
      actions.appendChild(delBtn);

      row.appendChild(left);
      row.appendChild(actions);
      els.sitesList.appendChild(row);
    }
  }

  function render() {
    const boost = state.activeBoost;
    const isDark = boost.polarity._tag !== 'Light';
    const swatches = swatchesForBoost(boost, isDark);

    els.siteHost.textContent = state.hostname || 'SiteTint';
    els.siteBadge.classList.toggle('hidden', !state.isAmazon);
    els.restrictedNotice.classList.toggle('hidden', !state.isRestricted);
    els.toggleEnabled.checked = Boolean(boost.enabled);
    els.brandDot.style.background = swatches.accent;
    els.brandDot.style.boxShadow = `0 0 10px ${swatches.accent}`;
    document.documentElement.style.setProperty('--ui-accent', swatches.accent);

    const hasFamily = Boolean(detectDomainFamily(state.hostname));
    els.scopeToggle.classList.toggle('hidden', !hasFamily);
    els.scopeLabel.textContent = formatScopeKey(state.activeScope);

    const polarityStr = encodePolarity(boost.polarity);
    for (const btn of els.modeBtns) {
      btn.classList.toggle('active', btn.dataset.mode === polarityStr);
      btn.setAttribute('aria-checked', String(btn.dataset.mode === polarityStr));
    }
    for (const btn of els.tabBtns) {
      btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
      btn.setAttribute('aria-selected', String(btn.dataset.tab === state.activeTab));
    }
    for (const panel of els.panels) {
      panel.classList.toggle('active', panel.dataset.panel === state.activeTab);
    }

    els.presetName.textContent = match(boost.source, {
      Preset: ({ presetId }) => getPreset(presetId).name,
      TintPad: () => '2D Tint',
      CustomSwatches: () => 'Custom Palette',
    });

    els.colorBackground.value = swatches.background;
    els.colorSurface.value = swatches.surface;
    els.colorText.value = swatches.text;
    els.colorAccent.value = swatches.accent;
    els.hexBackground.textContent = swatches.background;
    els.hexSurface.textContent = swatches.surface;
    els.hexText.textContent = swatches.text;
    els.hexAccent.textContent = swatches.accent;

    const cPct = Math.round(boost.tuning.contrast * 100);
    const bPct = Math.round(boost.tuning.brightness * 100);
    const dPct = Math.round(boost.tuning.imageDim * 100);
    els.sliderContrast.value = String(cPct);
    els.sliderBrightness.value = String(bPct);
    els.sliderImageDim.value = String(dPct);
    els.valContrast.textContent = `${cPct}%`;
    els.valBrightness.textContent = `${bPct}%`;
    els.valImageDim.textContent = `${dPct}%`;
    els.toggleProductFrames.checked = Boolean(boost.tuning.preserveWhiteProductCards);

    if (els.customCss.value !== boost.customCss) {
      els.customCss.value = boost.customCss;
    }
    for (const el of els.statusTexts) el.textContent = state.statusText;

    const previewRes = resolveTheme({ ...boost, enabled: true }, { systemPrefersDark: true });
    els.contrastPill.textContent = match(previewRes, {
      Suspended: () => 'Passthrough',
      Active: ({ theme }) => {
        const ratio = contrastRatio(theme.colors.textPrimary, theme.colors.bg0);
        const grade = ratio >= 7 ? 'AAA' : ratio >= 4.5 ? 'AA' : 'Low';
        return `${grade} · ${ratio.toFixed(1)}:1`;
      },
    });

    renderTintPad(isDark, boost, swatches);
    renderPresets(boost);
    renderSitesList();
  }

  function pickTintFromClientCoords(clientX, clientY) {
    const rect = els.tintPadWrap.getBoundingClientRect();
    const nx = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const ny = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
    dispatch(PopupAction.PickTint(Math.round(nx * 360), Number((1 - ny).toFixed(3))));
  }

  function wireDomEvents() {
    for (const btn of els.tabBtns) {
      btn.addEventListener('click', () => dispatch(PopupAction.SelectTab(btn.dataset.tab)));
    }
    els.toggleEnabled.addEventListener('change', () => dispatch(PopupAction.SetEnabled(els.toggleEnabled.checked)));
    els.scopeToggle.addEventListener('click', () => dispatch(PopupAction.ToggleScopeMode()));
    for (const btn of els.modeBtns) {
      btn.addEventListener('click', () => dispatch(PopupAction.SetPolarity(btn.dataset.mode)));
    }

    let dragging = false;
    els.tintPadWrap.addEventListener('pointerdown', (e) => {
      dragging = true;
      els.tintPadWrap.setPointerCapture(e.pointerId);
      pickTintFromClientCoords(e.clientX, e.clientY);
    });
    els.tintPadWrap.addEventListener('pointermove', (e) => {
      if (dragging) pickTintFromClientCoords(e.clientX, e.clientY);
    });
    const endDrag = () => {
      dragging = false;
    };
    els.tintPadWrap.addEventListener('pointerup', endDrag);
    els.tintPadWrap.addEventListener('pointercancel', endDrag);
    els.tintPadWrap.addEventListener('dblclick', () => dispatch(PopupAction.SetNeutralTint()));
    els.btnNeutralTint.addEventListener('click', () => dispatch(PopupAction.SetNeutralTint()));

    const bindSwatch = (input, key) =>
      input.addEventListener('input', () => dispatch(PopupAction.PickSwatch(key, input.value)));
    bindSwatch(els.colorBackground, 'background');
    bindSwatch(els.colorSurface, 'surface');
    bindSwatch(els.colorText, 'text');
    bindSwatch(els.colorAccent, 'accent');

    els.sliderContrast.addEventListener('input', () =>
      dispatch(PopupAction.SetTuning({ contrast: Number(els.sliderContrast.value) / 100 }))
    );
    els.sliderBrightness.addEventListener('input', () =>
      dispatch(PopupAction.SetTuning({ brightness: Number(els.sliderBrightness.value) / 100 }))
    );
    els.sliderImageDim.addEventListener('input', () =>
      dispatch(PopupAction.SetTuning({ imageDim: Number(els.sliderImageDim.value) / 100 }))
    );
    els.toggleProductFrames.addEventListener('change', () =>
      dispatch(PopupAction.SetTuning({ preserveWhiteProductCards: els.toggleProductFrames.checked }))
    );

    els.btnResetSite.addEventListener('click', () => dispatch(PopupAction.ResetActiveSite()));
    els.customCss.addEventListener('input', () => dispatch(PopupAction.SetCustomCss(els.customCss.value)));
    els.btnClearCss.addEventListener('click', () => dispatch(PopupAction.SetCustomCss('')));
    for (const chip of els.chipBtns) {
      chip.addEventListener('click', () =>
        dispatch(PopupAction.AppendCssSnippet(CSS_SNIPPETS[chip.dataset.snippet] || ''))
      );
    }

    els.toggleGlobal.addEventListener('change', () =>
      dispatch(PopupAction.SetGlobalEnabled(els.toggleGlobal.checked))
    );

    els.btnExport.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(encodeBoostBook(state.book), null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'sitetint-settings.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    els.btnImport.addEventListener('click', () => els.importFile.click());
    els.importFile.addEventListener('change', async () => {
      const file = els.importFile.files && els.importFile.files[0];
      if (!file) return;
      const textRes = await tryCatchAsyncResult(
        () => file.text(),
        (err) => String(err && err.message ? err.message : err)
      );
      dispatch(
        match(textRes, {
          Ok: ({ value }) => PopupAction.ImportJson(value),
          Err: ({ error }) => PopupAction.StatusUpdated(`Import failed: ${error}`),
        })
      );
      els.importFile.value = '';
    });

    // Closing the popup destroys the debounce timer, so flush any unsaved edit first
    window.addEventListener('pagehide', () => {
      if (pendingBook) persist(pendingBook);
    });
  }

  async function boot() {
    const bookRes = await storage.loadBoostBook();
    storageReadable = isOk(bookRes);
    const book = unwrapOr(bookRes, createDefaultBoostBook());
    const tabRes = tabPort ? await tabPort.queryActiveTab() : null;
    const tab = tabRes && tabRes._tag === 'Ok' ? tabRes.value : null;
    activeTabId = tab ? tab.id : null;
    const url = tab && tab.url ? tab.url : '';
    const isRestricted = !url || (!url.startsWith('http://') && !url.startsWith('https://'));

    state = createInitialPopupState({
      book,
      hostname: isRestricted ? '' : url,
      isRestricted,
    });
    // Wire input only once the real book is loaded, so no edit can be based on placeholder defaults
    wireDomEvents();
    if (isErr(bookRes)) {
      dispatch(PopupAction.StatusUpdated(`Can’t read saved Boosts, edits won’t be saved (${bookRes.error.code})`));
      return;
    }
    render();
  }

  return Object.freeze({ boot });
}

createPopupApp().boot();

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
  __modules["apps/popup/state.js"] = function (module, exports, __require) {
/**
 * Pure Popup state machine (Elm-style ADT architecture):
 * `(PopupState, PopupAction) -> { state: PopupState, effects: PopupEffect[] }`.
 * Zero DOM, zero storage IO, zero side effects.
 */
const { defineAdt, match } = __require("foundation/adt.js");
const { flatMapResult, tryCatchResult } = __require("foundation/result.js");
const { ConfigError, PaletteSource, Polarity, createBoost, decodeBoostBook, decodePolarity, removeBoost, resolveBoostForHost, updateBoost, upsertBoost } = __require("domain/boost.js");
const { Scope, detectDomainFamily, formatScopeKey, isAmazonHostname, normalizeHostname, recommendedScopeForHost } = __require("domain/scope.js");
const { getPreset, swatchesForBoost } = __require("domain/palette.js");
const PopupAction = defineAdt('PopupAction', {
  SelectTab: (tab) => ({ tab }),
  SetEnabled: (enabled) => ({ enabled: Boolean(enabled) }),
  ToggleScopeMode: () => ({}),
  SetPolarity: (polarityStr) => ({ polarityStr }),
  SelectPreset: (presetId) => ({ presetId }),
  PickTint: (hue, chroma) => ({ hue, chroma }),
  SetNeutralTint: () => ({}),
  PickSwatch: (key, hex) => ({ key, hex }),
  SetTuning: (patch) => ({ patch }),
  SetCustomCss: (css) => ({ css }),
  AppendCssSnippet: (snippet) => ({ snippet }),
  ResetActiveSite: () => ({}),
  SetGlobalEnabled: (enabled) => ({ enabled: Boolean(enabled) }),
  ToggleSavedSite: (scope, enabled) => ({ scope, enabled: Boolean(enabled) }),
  DeleteSavedSite: (scope) => ({ scope }),
  ImportJson: (jsonText) => ({ jsonText }),
  StatusUpdated: (text) => ({ text }),
});
const PopupEffect = defineAdt('PopupEffect', {
  PreviewTab: (boost) => ({ boost }),
  ApplyTab: (boost) => ({ boost }),
  ResetTab: () => ({}),
  SchedulePersist: (book, boost) => ({ book, boost }),
  PersistNow: (book) => ({ book }),
});

function selectInitialScope(book, hostname, isRestricted) {
  if (isRestricted || !hostname) return Scope.DomainFamily('amazon');
  const exact = Scope.ExactHost(hostname);
  const exactKey = formatScopeKey(exact);
  if (book.entries[exactKey]) return exact;

  const family = detectDomainFamily(hostname);
  if (family) {
    const familyScope = Scope.DomainFamily(family);
    if (book.entries[formatScopeKey(familyScope)]) return familyScope;
  }
  return recommendedScopeForHost(hostname);
}

/** The Boost the page at `hostname` really renders, or null when nothing applies. */
function winningBoost(book, hostname) {
  return match(resolveBoostForHost(book, hostname), {
    Matched: ({ boost }) => boost,
    Unmatched: () => null,
  });
}

/** Saved Boost for `scope`, else a new one seeded from whatever currently themes that scope. */
function editableBoostForScope(book, scope) {
  const saved = book.entries[formatScopeKey(scope)];
  if (saved) return saved;
  const inherited = match(scope, {
    ExactHost: ({ host }) => winningBoost(book, host),
    _: () => (book.global.enabled ? book.global : null),
  });
  return createBoost(scope, inherited || { enabled: false });
}

function syncTabEffect(book, hostname) {
  const boost = winningBoost(book, hostname);
  return boost ? PopupEffect.ApplyTab(boost) : PopupEffect.ResetTab();
}
function createInitialPopupState({ book, hostname = '', isRestricted = false }) {
  const cleanHost = normalizeHostname(hostname);
  const activeScope = selectInitialScope(book, cleanHost, isRestricted);
  const activeBoost = editableBoostForScope(book, activeScope);

  return Object.freeze({
    book,
    hostname: cleanHost,
    isRestricted: Boolean(isRestricted),
    isAmazon: isAmazonHostname(cleanHost),
    activeTab: 'colors',
    activeScope,
    activeBoost,
    statusText: 'Live preview active',
  });
}

function commitBoostChange(state, nextBoost, statusText) {
  const nextBook = upsertBoost(state.book, nextBoost);
  const nextState = Object.freeze({
    ...state,
    book: nextBook,
    activeBoost: nextBoost,
    statusText: statusText || state.statusText,
  });
  // A more specific scope may outrank the one being edited, so show the page's real winner
  const visibleBoost = winningBoost(nextBook, state.hostname) || nextBoost;
  return {
    state: nextState,
    effects: [PopupEffect.PreviewTab(visibleBoost), PopupEffect.SchedulePersist(nextBook, visibleBoost)],
  };
}
function reducePopupState(state, action) {
  return match(action, {
    SelectTab: ({ tab }) => ({
      state: Object.freeze({ ...state, activeTab: tab }),
      effects: [],
    }),

    SetEnabled: ({ enabled }) => {
      const next = updateBoost(state.activeBoost, { enabled });
      return commitBoostChange(state, next, enabled ? 'Boost enabled' : 'Boost paused');
    },

    ToggleScopeMode: () => {
      const family = detectDomainFamily(state.hostname);
      if (!family || !state.hostname) return { state, effects: [] };
      const familyScope = Scope.DomainFamily(family);
      const exactScope = Scope.ExactHost(state.hostname);
      const nextScope = state.activeScope._tag === 'DomainFamily' ? exactScope : familyScope;
      const nextBoost = editableBoostForScope(state.book, nextScope);
      return {
        state: Object.freeze({
          ...state,
          activeScope: nextScope,
          activeBoost: nextBoost,
          statusText: `Editing ${formatScopeKey(nextScope)}`,
        }),
        effects: [],
      };
    },

    SetPolarity: ({ polarityStr }) => {
      const polarity = decodePolarity(polarityStr);
      let nextSource = state.activeBoost.source;
      if (polarity._tag === 'Light' && nextSource._tag === 'Preset' && getPreset(nextSource.presetId).isDark) {
        nextSource = PaletteSource.Preset('paper');
      } else if (polarity._tag === 'Dark' && nextSource._tag === 'Preset' && nextSource.presetId === 'paper') {
        nextSource = PaletteSource.Preset(state.isAmazon ? 'amazon-amber' : 'obsidian');
      }
      const next = updateBoost(state.activeBoost, { enabled: true, polarity, source: nextSource });
      return commitBoostChange(state, next, `Mode: ${polarityStr}`);
    },

    SelectPreset: ({ presetId }) => {
      const preset = getPreset(presetId);
      const polarity = preset.isDark
        ? state.activeBoost.polarity._tag === 'Auto'
          ? Polarity.Auto()
          : Polarity.Dark()
        : Polarity.Light();
      const next = updateBoost(state.activeBoost, {
        enabled: true,
        polarity,
        source: PaletteSource.Preset(preset.id),
      });
      return commitBoostChange(state, next, `Applied ${preset.name}`);
    },

    PickTint: ({ hue, chroma }) => {
      const next = updateBoost(state.activeBoost, {
        enabled: true,
        source: PaletteSource.TintPad(hue, chroma),
      });
      return commitBoostChange(state, next, 'Live tint preview');
    },

    SetNeutralTint: () => {
      const next = updateBoost(state.activeBoost, {
        enabled: true,
        source: PaletteSource.TintPad(250, 0.02),
      });
      return commitBoostChange(state, next, 'Neutral tint');
    },

    PickSwatch: ({ key, hex }) => {
      const isDark = state.activeBoost.polarity._tag !== 'Light';
      const currentSwatches = swatchesForBoost(state.activeBoost, isDark);
      const next = updateBoost(state.activeBoost, {
        enabled: true,
        source: PaletteSource.CustomSwatches({ ...currentSwatches, [key]: hex }),
      });
      return commitBoostChange(state, next, 'Custom palette');
    },

    SetTuning: ({ patch }) => {
      const next = updateBoost(state.activeBoost, { tuning: patch });
      return commitBoostChange(state, next, 'Updated tuning');
    },

    SetCustomCss: ({ css }) => {
      const enabled = state.activeBoost.enabled || Boolean(css.trim());
      const next = updateBoost(state.activeBoost, { enabled, customCss: css });
      return commitBoostChange(state, next, 'Updated CSS');
    },

    AppendCssSnippet: ({ snippet }) => {
      const combined = `${state.activeBoost.customCss || ''}${snippet}`.trimStart();
      const next = updateBoost(state.activeBoost, { enabled: true, customCss: combined });
      return commitBoostChange(state, next, 'Added CSS snippet');
    },

    ResetActiveSite: () => {
      const nextBook = removeBoost(state.book, state.activeScope);
      const freshBoost = editableBoostForScope(nextBook, state.activeScope);
      return {
        state: Object.freeze({
          ...state,
          book: nextBook,
          activeBoost: freshBoost,
          statusText: 'Reset to default',
        }),
        effects: [PopupEffect.PersistNow(nextBook), syncTabEffect(nextBook, state.hostname)],
      };
    },

    SetGlobalEnabled: ({ enabled }) => {
      const nextGlobal = updateBoost(state.book.global, { enabled });
      const nextBook = upsertBoost(state.book, nextGlobal);
      return {
        state: Object.freeze({
          ...state,
          book: nextBook,
          statusText: enabled ? 'Enabled globally' : 'Per-site only',
        }),
        effects: [PopupEffect.PersistNow(nextBook)],
      };
    },

    ToggleSavedSite: ({ scope, enabled }) => {
      const key = formatScopeKey(scope);
      const existing = state.book.entries[key];
      if (!existing) return { state, effects: [] };
      const updated = updateBoost(existing, { enabled });
      const nextBook = upsertBoost(state.book, updated);
      const isSameScope = key === formatScopeKey(state.activeScope);
      return {
        state: Object.freeze({
          ...state,
          book: nextBook,
          activeBoost: isSameScope ? updated : state.activeBoost,
          statusText: `${key} ${enabled ? 'enabled' : 'paused'}`,
        }),
        effects: isSameScope
          ? [PopupEffect.PersistNow(nextBook), syncTabEffect(nextBook, state.hostname)]
          : [PopupEffect.PersistNow(nextBook)],
      };
    },

    DeleteSavedSite: ({ scope }) => {
      const key = formatScopeKey(scope);
      const nextBook = removeBoost(state.book, scope);
      const isSameScope = key === formatScopeKey(state.activeScope);
      const fresh = isSameScope ? editableBoostForScope(nextBook, state.activeScope) : state.activeBoost;
      return {
        state: Object.freeze({
          ...state,
          book: nextBook,
          activeBoost: fresh,
          statusText: `Removed ${key}`,
        }),
        effects: isSameScope
          ? [PopupEffect.PersistNow(nextBook), syncTabEffect(nextBook, state.hostname)]
          : [PopupEffect.PersistNow(nextBook)],
      };
    },

    ImportJson: ({ jsonText }) => {
      const parsedRes = tryCatchResult(
        () => JSON.parse(jsonText),
        (err) => ConfigError.InvalidJson(err.message)
      );
      const decodedRes = flatMapResult(parsedRes, (raw) => decodeBoostBook(raw));
      return match(decodedRes, {
        Err: ({ error }) => ({
          state: Object.freeze({ ...state, statusText: `Import failed: ${error.message}` }),
          effects: [],
        }),
        Ok: ({ value: nextBook }) => {
          const nextBoost = editableBoostForScope(nextBook, state.activeScope);
          return {
            state: Object.freeze({
              ...state,
              book: nextBook,
              activeBoost: nextBoost,
              statusText: 'Imported BoostBook',
            }),
            effects: [PopupEffect.PersistNow(nextBook), syncTabEffect(nextBook, state.hostname)],
          };
        },
      });
    },

    StatusUpdated: ({ text }) => ({
      state: Object.freeze({ ...state, statusText: text }),
      effects: [],
    }),
  });
}

exports.createInitialPopupState = createInitialPopupState;
exports.reducePopupState = reducePopupState;
exports.PopupAction = PopupAction;
exports.PopupEffect = PopupEffect;

  };
  __require("apps/popup/main.js");
})();
