/**
 * Thin Popup effect & view interpreter: dispatches `PopupAction` into `reducePopupState`
 * and executes emitted `PopupEffect` ADTs via `StorageInterpreter` and `TabPort`.
 */

import { match } from '../../foundation/adt.js';
import { Err, Ok, isErr, isOk, tryCatchAsyncResult, unwrapOr } from '../../foundation/result.js';
import { Color, contrastRatio, toRgba } from '../../domain/color.js';
import { createDefaultBoostBook, encodeBoostBook, encodePolarity } from '../../domain/boost.js';
import { PRESET_LIST, getPreset, resolveTheme, swatchesForBoost } from '../../domain/palette.js';
import { RuntimeCommand } from '../../domain/protocol.js';
import { detectDomainFamily, formatScopeKey } from '../../domain/scope.js';
import { createBrowserStoragePort, createBrowserTabPort } from '../../interpreters/ports.js';
import { StorageError, createStorageInterpreter } from '../../interpreters/storage-interpreter.js';
import { PopupAction, createInitialPopupState, reducePopupState } from './state.js';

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

    els.siteHost.textContent = state.hostname || 'Safari Boost';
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
      a.download = 'safari-boost-config.json';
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
