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
  __modules["popup/popup.js"] = function (module, exports, __require) {
/**
 * Arc Boosts–inspired popup UI controller.
 * Manages 2D perceptual tint pad, presets, custom color pickers, sliders,
 * custom CSS, saved sites, and 60fps live tab preview via runtime messaging.
 */
const { contrastRatio, oklchToRgb } = __require("core/color.js");
const { STORAGE_KEY, createDefaultStorageState, createSiteConfig, getEditableSiteConfig, sanitizeSiteConfig, sanitizeStorageState } = __require("core/config.js");
const { getCanonicalHostKey, getDomainFamilyKey, getRecommendedScopeKey, isAmazonHostname, normalizeHostname } = __require("core/matching.js");
const { PRESETS, PRESET_LIST, buildThemePalette, deriveColorsFromTint } = __require("core/palette.js");

const ext = typeof globalThis.browser !== 'undefined'
  ? globalThis.browser
  : typeof globalThis.chrome !== 'undefined'
    ? globalThis.chrome
    : null;

const CSS_SNIPPETS = {
  'hide-sponsored': `\n/* Hide sponsored Amazon placements */\n[data-component-type="sp-sponsored-result"],\n.AdHolder {\n  display: none !important;\n}\n`,
  'reader-width': `\n/* Center main article column */\nmain, article {\n  max-width: 780px;\n  margin-inline: auto;\n}\n`,
  'rounded-cards': `\n/* Extra soft rounded cards */\n.a-box, .s-card-container, article {\n  border-radius: 14px !important;\n}\n`,
};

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
  statusText: document.getElementById('status-text'),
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

let storageState = createDefaultStorageState();
let activeTabId = null;
let currentHostname = '';
let activeScopeKey = 'amazon.*';
let siteConfig = createSiteConfig('amazon.*', { enabled: true });
let isRestricted = false;
let persistTimer = null;

function setStatus(msg) {
  els.statusText.textContent = msg;
}

async function loadStorageState() {
  if (!ext || !ext.storage || !ext.storage.local) return createDefaultStorageState();
  const data = await ext.storage.local.get(STORAGE_KEY);
  if (!data || !data[STORAGE_KEY]) {
    const defaults = createDefaultStorageState();
    await ext.storage.local.set({ [STORAGE_KEY]: defaults });
    return defaults;
  }
  return sanitizeStorageState(data[STORAGE_KEY]);
}

async function saveStorageState() {
  if (!ext || !ext.storage || !ext.storage.local) return;
  await ext.storage.local.set({ [STORAGE_KEY]: storageState });
}

function sendTabMessage(payload) {
  if (!ext || !ext.tabs || !activeTabId || isRestricted) return;
  try {
    ext.tabs.sendMessage(activeTabId, payload).catch(() => {});
  } catch {
    // Ignore when content script is not injected on current page
  }
}

function schedulePersist(messageType = 'APPLY_BOOST') {
  siteConfig = sanitizeSiteConfig({ ...siteConfig, scopeKey: activeScopeKey, updatedAt: Date.now() });
  storageState.sites[activeScopeKey] = siteConfig;

  sendTabMessage({ type: 'PREVIEW_BOOST', config: siteConfig });

  clearTimeout(persistTimer);
  persistTimer = setTimeout(async () => {
    await saveStorageState();
    if (messageType === 'APPLY_BOOST') {
      sendTabMessage({ type: 'APPLY_BOOST', config: siteConfig });
    }
    setStatus('Saved');
    renderSitesList();
  }, 160);
}

function renderTintPadCanvas() {
  const canvas = els.tintPad;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  const img = ctx.createImageData(w, h);
  const data = img.data;
  const isDark = siteConfig.mode !== 'light';

  for (let y = 0; y < h; y++) {
    // Top = vibrant chroma (1.0), bottom = neutral (0.0)
    const chromaNorm = 1 - y / (h - 1);
    const L = isDark ? 0.24 + chromaNorm * 0.34 : 0.94 - chromaNorm * 0.28;
    const C = chromaNorm * (isDark ? 0.18 : 0.16);
    for (let x = 0; x < w; x++) {
      const hue = (x / (w - 1)) * 360;
      const rgb = oklchToRgb({ L, C, h: hue });
      const idx = (y * w + x) * 4;
      data[idx] = Math.round(rgb.r);
      data[idx + 1] = Math.round(rgb.g);
      data[idx + 2] = Math.round(rgb.b);
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

function updateTintPuckPosition() {
  const hue = siteConfig.tint ? siteConfig.tint.hue : 250;
  const chroma = siteConfig.tint ? siteConfig.tint.chroma : 0.2;
  // Clamp inside 10px padding so the 18px puck never clips at canvas edges
  const xPct = 4 + (hue / 360) * 92;
  const yPct = 10 + (1 - Math.min(1, Math.max(0, chroma))) * 80;
  els.tintPuck.style.left = `${xPct}%`;
  els.tintPuck.style.top = `${yPct}%`;
  els.tintPuck.style.backgroundColor = siteConfig.colors.accent;
}

function renderPresets() {
  els.presetGrid.innerHTML = '';
  for (const preset of PRESET_LIST) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `preset-btn${siteConfig.presetId === preset.id ? ' active' : ''}`;
    btn.dataset.presetId = preset.id;
    btn.title = preset.name;

    const dot = document.createElement('span');
    dot.className = 'preset-dot';
    dot.style.background = preset.colors.background;

    const accentHalf = document.createElement('span');
    accentHalf.className = 'preset-dot-accent';
    accentHalf.style.background = preset.colors.accent;
    dot.appendChild(accentHalf);

    const label = document.createElement('span');
    label.className = 'preset-title';
    label.textContent = preset.id === 'amazon-amber' ? 'Amazon' : preset.id === 'paper' ? 'Paper' : preset.name;

    btn.appendChild(dot);
    btn.appendChild(label);
    btn.addEventListener('click', () => {
      siteConfig = sanitizeSiteConfig({
        ...siteConfig,
        enabled: true,
        mode: preset.isDark ? (siteConfig.mode === 'auto' ? 'auto' : 'dark') : 'light',
        presetId: preset.id,
        colors: { ...preset.colors },
        tint: { ...preset.tint },
      });
      renderAll();
      setStatus(`Applied ${preset.name}`);
      schedulePersist();
    });

    els.presetGrid.appendChild(btn);
  }
}

function renderSitesList() {
  els.sitesList.innerHTML = '';
  const entries = Object.entries(storageState.sites || {}).sort((a, b) =>
    (b[1].updatedAt || 0) - (a[1].updatedAt || 0)
  );
  els.sitesCount.textContent = `${entries.length} ${entries.length === 1 ? 'site' : 'sites'}`;
  els.toggleGlobal.checked = Boolean(storageState.global && storageState.global.enabled);

  if (!entries.length) {
    const empty = document.createElement('div');
    empty.className = 'section-hint';
    empty.textContent = 'No custom site boosts yet.';
    els.sitesList.appendChild(empty);
    return;
  }

  for (const [key, cfg] of entries) {
    const row = document.createElement('div');
    row.className = 'site-row';

    const left = document.createElement('div');
    left.className = 'site-row-left';

    const dot = document.createElement('span');
    dot.className = 'preset-dot';
    dot.style.background = cfg.colors.background;
    const dotAccent = document.createElement('span');
    dotAccent.className = 'preset-dot-accent';
    dotAccent.style.background = cfg.colors.accent;
    dot.appendChild(dotAccent);

    const meta = document.createElement('div');
    meta.style.minWidth = '0';
    const keyEl = document.createElement('div');
    keyEl.className = 'site-row-key';
    keyEl.textContent = key;
    const subEl = document.createElement('div');
    subEl.className = 'site-row-sub';
    const pName = PRESETS[cfg.presetId] ? PRESETS[cfg.presetId].name : 'Custom';
    subEl.textContent = `${pName} · ${cfg.mode}`;
    meta.appendChild(keyEl);
    meta.appendChild(subEl);

    left.appendChild(dot);
    left.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'site-row-actions';

    const switchLabel = document.createElement('label');
    switchLabel.className = 'switch small';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = Boolean(cfg.enabled);
    cb.addEventListener('change', async () => {
      storageState.sites[key] = sanitizeSiteConfig({ ...cfg, enabled: cb.checked, updatedAt: Date.now() });
      if (key === activeScopeKey) {
        siteConfig = storageState.sites[key];
        renderAll();
        sendTabMessage({ type: 'APPLY_BOOST', config: siteConfig });
      }
      await saveStorageState();
    });
    const track = document.createElement('span');
    track.className = 'switch-track';
    const thumb = document.createElement('span');
    thumb.className = 'switch-thumb';
    track.appendChild(thumb);
    switchLabel.appendChild(cb);
    switchLabel.appendChild(track);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'icon-btn';
    delBtn.title = `Remove ${key}`;
    delBtn.textContent = '✕';
    delBtn.addEventListener('click', async () => {
      delete storageState.sites[key];
      await saveStorageState();
      if (key === activeScopeKey) {
        siteConfig = createSiteConfig(activeScopeKey, { enabled: false });
        sendTabMessage({ type: 'RESET_BOOST' });
        renderAll();
      } else {
        renderSitesList();
      }
    });

    actions.appendChild(switchLabel);
    actions.appendChild(delBtn);

    row.appendChild(left);
    row.appendChild(actions);
    els.sitesList.appendChild(row);
  }
}

function renderContrastBadge() {
  const palette = buildThemePalette({ ...siteConfig, mode: siteConfig.mode === 'auto' ? 'dark' : siteConfig.mode }, true);
  if (!palette.active || !palette.tokens) {
    els.contrastPill.textContent = 'Passthrough';
    return;
  }
  const ratio = contrastRatio(palette.tokens.textPrimary, palette.tokens.bg0);
  const grade = ratio >= 7 ? 'AAA' : ratio >= 4.5 ? 'AA' : 'Low';
  els.contrastPill.textContent = `${grade} · ${ratio.toFixed(1)}:1`;
}

function renderAll() {
  els.toggleEnabled.checked = Boolean(siteConfig.enabled);
  els.brandDot.style.background = siteConfig.colors.accent;
  els.brandDot.style.boxShadow = `0 0 10px ${siteConfig.colors.accent}`;
  document.documentElement.style.setProperty('--ui-accent', siteConfig.colors.accent);

  for (const btn of els.modeBtns) {
    btn.classList.toggle('active', btn.dataset.mode === siteConfig.mode);
  }

  els.presetName.textContent = PRESETS[siteConfig.presetId] ? PRESETS[siteConfig.presetId].name : 'Custom Tint';

  els.colorBackground.value = siteConfig.colors.background;
  els.colorSurface.value = siteConfig.colors.surface;
  els.colorText.value = siteConfig.colors.text;
  els.colorAccent.value = siteConfig.colors.accent;
  els.hexBackground.textContent = siteConfig.colors.background;
  els.hexSurface.textContent = siteConfig.colors.surface;
  els.hexText.textContent = siteConfig.colors.text;
  els.hexAccent.textContent = siteConfig.colors.accent;

  const cPct = Math.round((siteConfig.adjustments.contrast || 1) * 100);
  const bPct = Math.round((siteConfig.adjustments.brightness || 1) * 100);
  const dPct = Math.round((siteConfig.adjustments.imageDim || 0) * 100);
  els.sliderContrast.value = String(cPct);
  els.sliderBrightness.value = String(bPct);
  els.sliderImageDim.value = String(dPct);
  els.valContrast.textContent = `${cPct}%`;
  els.valBrightness.textContent = `${bPct}%`;
  els.valImageDim.textContent = `${dPct}%`;
  els.toggleProductFrames.checked = Boolean(siteConfig.adjustments.preserveWhiteProductCards);

  els.customCss.value = siteConfig.customCss || '';

  const familyKey = getDomainFamilyKey(currentHostname);
  if (familyKey) {
    els.scopeToggle.classList.remove('hidden');
    els.scopeLabel.textContent = activeScopeKey;
  } else {
    els.scopeToggle.classList.add('hidden');
  }

  renderTintPadCanvas();
  updateTintPuckPosition();
  renderPresets();
  renderContrastBadge();
  renderSitesList();
}

function applyTintFromPointer(clientX, clientY) {
  const rect = els.tintPadWrap.getBoundingClientRect();
  const nx = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  const ny = Math.min(1, Math.max(0, (clientY - rect.top) / rect.height));
  const hue = Math.round(nx * 360);
  const chroma = Number((1 - ny).toFixed(3));
  const isDark = siteConfig.mode !== 'light';
  const derived = deriveColorsFromTint({ hue, chroma, isDark });

  siteConfig = sanitizeSiteConfig({
    ...siteConfig,
    enabled: true,
    presetId: 'custom',
    tint: { hue, chroma, lightness: isDark ? 0.19 : 0.94 },
    colors: derived,
  });

  renderAll();
  setStatus('Live tint preview');
  schedulePersist();
}

function wireEvents() {
  // Tabs
  for (const btn of els.tabBtns) {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      for (const b of els.tabBtns) b.classList.toggle('active', b === btn);
      for (const p of els.panels) p.classList.toggle('active', p.dataset.panel === target);
    });
  }

  // Master ON/OFF
  els.toggleEnabled.addEventListener('change', () => {
    siteConfig.enabled = els.toggleEnabled.checked;
    setStatus(siteConfig.enabled ? 'Boost enabled' : 'Boost paused');
    schedulePersist();
  });

  // Scope switch (e.g. amazon.* <-> www.amazon.co.uk)
  els.scopeToggle.addEventListener('click', () => {
    const familyKey = getDomainFamilyKey(currentHostname);
    const hostKey = getCanonicalHostKey(currentHostname);
    if (!familyKey || !hostKey) return;
    activeScopeKey = activeScopeKey === familyKey ? hostKey : familyKey;
    siteConfig = getEditableSiteConfig(storageState, currentHostname, activeScopeKey);
    renderAll();
    setStatus(`Editing ${activeScopeKey}`);
  });

  // Mode segmented buttons
  for (const btn of els.modeBtns) {
    btn.addEventListener('click', () => {
      const nextMode = btn.dataset.mode;
      siteConfig.mode = nextMode;
      siteConfig.enabled = true;
      if (nextMode === 'light' && siteConfig.presetId !== 'custom' && PRESETS[siteConfig.presetId]?.isDark) {
        siteConfig.presetId = 'paper';
        siteConfig.colors = { ...PRESETS.paper.colors };
        siteConfig.tint = { ...PRESETS.paper.tint };
      } else if (nextMode === 'dark' && siteConfig.presetId === 'paper') {
        const fallback = isAmazonHostname(currentHostname) ? PRESETS['amazon-amber'] : PRESETS.obsidian;
        siteConfig.presetId = fallback.id;
        siteConfig.colors = { ...fallback.colors };
        siteConfig.tint = { ...fallback.tint };
      }
      renderAll();
      setStatus(`Mode: ${nextMode}`);
      schedulePersist();
    });
  }

  // 2D Tint Pad pointer interactions
  let dragging = false;
  els.tintPadWrap.addEventListener('pointerdown', (e) => {
    dragging = true;
    els.tintPadWrap.setPointerCapture(e.pointerId);
    applyTintFromPointer(e.clientX, e.clientY);
  });
  els.tintPadWrap.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    applyTintFromPointer(e.clientX, e.clientY);
  });
  els.tintPadWrap.addEventListener('pointerup', () => {
    dragging = false;
  });
  els.tintPadWrap.addEventListener('dblclick', () => {
    const isDark = siteConfig.mode !== 'light';
    const derived = deriveColorsFromTint({ hue: 250, chroma: 0.02, isDark });
    siteConfig = sanitizeSiteConfig({
      ...siteConfig,
      enabled: true,
      presetId: 'custom',
      tint: { hue: 250, chroma: 0.02, lightness: isDark ? 0.18 : 0.96 },
      colors: derived,
    });
    renderAll();
    schedulePersist();
  });

  els.btnNeutralTint.addEventListener('click', () => {
    const isDark = siteConfig.mode !== 'light';
    const derived = deriveColorsFromTint({ hue: 250, chroma: 0.01, isDark });
    siteConfig = sanitizeSiteConfig({
      ...siteConfig,
      enabled: true,
      presetId: 'custom',
      tint: { hue: 250, chroma: 0.01, lightness: isDark ? 0.18 : 0.96 },
      colors: derived,
    });
    renderAll();
    setStatus('Neutral tint');
    schedulePersist();
  });

  // Direct color pickers
  const bindColorInput = (inputEl, key) => {
    inputEl.addEventListener('input', () => {
      siteConfig.enabled = true;
      siteConfig.presetId = 'custom';
      siteConfig.colors[key] = inputEl.value;
      renderAll();
      schedulePersist();
    });
  };
  bindColorInput(els.colorBackground, 'background');
  bindColorInput(els.colorSurface, 'surface');
  bindColorInput(els.colorText, 'text');
  bindColorInput(els.colorAccent, 'accent');

  // Sliders
  els.sliderContrast.addEventListener('input', () => {
    siteConfig.adjustments.contrast = Number(els.sliderContrast.value) / 100;
    els.valContrast.textContent = `${els.sliderContrast.value}%`;
    renderContrastBadge();
    schedulePersist();
  });

  els.sliderBrightness.addEventListener('input', () => {
    siteConfig.adjustments.brightness = Number(els.sliderBrightness.value) / 100;
    els.valBrightness.textContent = `${els.sliderBrightness.value}%`;
    renderContrastBadge();
    schedulePersist();
  });

  els.sliderImageDim.addEventListener('input', () => {
    siteConfig.adjustments.imageDim = Number(els.sliderImageDim.value) / 100;
    els.valImageDim.textContent = `${els.sliderImageDim.value}%`;
    schedulePersist();
  });

  els.toggleProductFrames.addEventListener('change', () => {
    siteConfig.adjustments.preserveWhiteProductCards = els.toggleProductFrames.checked;
    schedulePersist();
  });

  // Reset current site
  els.btnResetSite.addEventListener('click', async () => {
    delete storageState.sites[activeScopeKey];
    await saveStorageState();
    siteConfig = createSiteConfig(activeScopeKey, { enabled: false });
    sendTabMessage({ type: 'RESET_BOOST' });
    renderAll();
    setStatus('Reset to default');
  });

  // Custom CSS editor
  els.customCss.addEventListener('input', () => {
    siteConfig.enabled = true;
    siteConfig.customCss = els.customCss.value;
    schedulePersist();
  });

  els.btnClearCss.addEventListener('click', () => {
    siteConfig.customCss = '';
    els.customCss.value = '';
    schedulePersist();
  });

  for (const chip of els.chipBtns) {
    chip.addEventListener('click', () => {
      const snippet = CSS_SNIPPETS[chip.dataset.snippet] || '';
      siteConfig.enabled = true;
      siteConfig.customCss = `${siteConfig.customCss || ''}${snippet}`.trimStart();
      els.customCss.value = siteConfig.customCss;
      schedulePersist();
    });
  }

  // Global toggle
  els.toggleGlobal.addEventListener('change', async () => {
    storageState.global.enabled = els.toggleGlobal.checked;
    await saveStorageState();
    setStatus(storageState.global.enabled ? 'Enabled globally' : 'Per-site only');
  });

  // Export / Import JSON
  els.btnExport.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(storageState, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'safari-boost-config.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  els.btnImport.addEventListener('click', () => {
    els.importFile.click();
  });

  els.importFile.addEventListener('change', async () => {
    const file = els.importFile.files && els.importFile.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      storageState = sanitizeStorageState(JSON.parse(text));
      await saveStorageState();
      siteConfig = getEditableSiteConfig(storageState, currentHostname, activeScopeKey);
      renderAll();
      sendTabMessage({ type: 'APPLY_BOOST', config: siteConfig });
      setStatus('Imported settings');
    } catch {
      setStatus('Invalid JSON file');
    }
    els.importFile.value = '';
  });
}

async function init() {
  wireEvents();
  storageState = await loadStorageState();

  try {
    const tabs = ext && ext.tabs ? await ext.tabs.query({ active: true, currentWindow: true }) : [];
    const tab = tabs && tabs[0];
    activeTabId = tab ? tab.id : null;
    const url = tab && tab.url ? tab.url : '';

    if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) {
      isRestricted = true;
      currentHostname = '';
      activeScopeKey = 'amazon.*';
      els.siteHost.textContent = 'Safari Boost';
      els.restrictedNotice.classList.remove('hidden');
      siteConfig = getEditableSiteConfig(storageState, 'www.amazon.com', 'amazon.*');
    } else {
      currentHostname = normalizeHostname(url);
      els.siteHost.textContent = currentHostname;

      const isAmazon = isAmazonHostname(currentHostname);
      els.siteBadge.classList.toggle('hidden', !isAmazon);

      const hostKey = getCanonicalHostKey(currentHostname);
      const familyKey = getDomainFamilyKey(currentHostname);
      if (storageState.sites[hostKey]) {
        activeScopeKey = hostKey;
      } else if (familyKey && storageState.sites[familyKey]) {
        activeScopeKey = familyKey;
      } else {
        activeScopeKey = getRecommendedScopeKey(currentHostname);
      }

      siteConfig = getEditableSiteConfig(storageState, currentHostname, activeScopeKey);
    }
  } catch {
    isRestricted = true;
    els.siteHost.textContent = 'Safari Boost';
    els.restrictedNotice.classList.remove('hidden');
  }

  renderAll();
}

init();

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
  __require("popup/popup.js");
})();
