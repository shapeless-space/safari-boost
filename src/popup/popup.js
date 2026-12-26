/**
 * Arc Boosts–inspired popup UI controller.
 * Manages 2D perceptual tint pad, presets, custom color pickers, sliders,
 * custom CSS, saved sites, and 60fps live tab preview via runtime messaging.
 */

import { contrastRatio, oklchToRgb } from '../core/color.js';
import {
  STORAGE_KEY,
  createDefaultStorageState,
  createSiteConfig,
  getEditableSiteConfig,
  sanitizeSiteConfig,
  sanitizeStorageState,
} from '../core/config.js';
import {
  getCanonicalHostKey,
  getDomainFamilyKey,
  getRecommendedScopeKey,
  isAmazonHostname,
  normalizeHostname,
} from '../core/matching.js';
import { PRESETS, PRESET_LIST, buildThemePalette, deriveColorsFromTint } from '../core/palette.js';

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
