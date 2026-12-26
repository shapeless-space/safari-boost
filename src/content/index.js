/**
 * Content script entry point (runs at `document_start`).
 * Handles zero-FOUC early paint via sessionStorage fast-cache, async reconciliation
 * with `browser.storage.local`, `prefers-color-scheme` live auto-follow, and
 * 60fps live preview messages from the popup UI.
 */

import { STORAGE_KEY, sanitizeSiteConfig, sanitizeStorageState } from '../core/config.js';
import { getRecommendedScopeKey, normalizeHostname, resolveSiteConfig } from '../core/matching.js';
import { buildThemePalette } from '../core/palette.js';
import { getSiteAdapter } from '../sites/index.js';
import { createBoostEngine } from './dom-mapper.js';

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
