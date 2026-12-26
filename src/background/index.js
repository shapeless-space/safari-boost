/**
 * Background worker for Safari Boost: seeds default storage state on install
 * and keeps toolbar badge indicator synchronized with active tab state.
 */

import { STORAGE_KEY, createDefaultStorageState, sanitizeStorageState } from '../core/config.js';
import { normalizeHostname, resolveSiteConfig } from '../core/matching.js';

const ext = typeof globalThis.browser !== 'undefined'
  ? globalThis.browser
  : typeof globalThis.chrome !== 'undefined'
    ? globalThis.chrome
    : null;

async function ensureInitialState() {
  if (!ext || !ext.storage || !ext.storage.local) return createDefaultStorageState();
  const existing = await ext.storage.local.get(STORAGE_KEY);
  if (!existing || !existing[STORAGE_KEY]) {
    const defaults = createDefaultStorageState();
    await ext.storage.local.set({ [STORAGE_KEY]: defaults });
    return defaults;
  }
  return sanitizeStorageState(existing[STORAGE_KEY]);
}

async function updateTabBadge(tabId, url) {
  if (!ext || !ext.action || !tabId) return;
  try {
    const hostname = normalizeHostname(url);
    if (!hostname) {
      await ext.action.setBadgeText({ tabId, text: '' });
      return;
    }
    const state = await ensureInitialState();
    const resolved = resolveSiteConfig(state, hostname);
    const active = Boolean(resolved.config && resolved.config.enabled);
    await ext.action.setBadgeText({ tabId, text: active ? 'ON' : '' });
    if (active && ext.action.setBadgeBackgroundColor) {
      await ext.action.setBadgeBackgroundColor({
        tabId,
        color: resolved.config.colors.accent || '#7c8cff',
      });
    }
  } catch {
    // Ignore restricted/closed tabs
  }
}

if (ext && ext.runtime && ext.runtime.onInstalled) {
  ext.runtime.onInstalled.addListener(() => {
    ensureInitialState().catch(() => {});
  });
}

if (ext && ext.tabs) {
  if (ext.tabs.onActivated) {
    ext.tabs.onActivated.addListener(async ({ tabId }) => {
      try {
        const tab = await ext.tabs.get(tabId);
        await updateTabBadge(tabId, tab && tab.url);
      } catch {
        // Ignore
      }
    });
  }

  if (ext.tabs.onUpdated) {
    ext.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
      if (changeInfo.url || changeInfo.status === 'complete') {
        updateTabBadge(tabId, (tab && tab.url) || changeInfo.url);
      }
    });
  }
}

if (ext && ext.storage && ext.storage.onChanged) {
  ext.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'local' || !changes[STORAGE_KEY] || !ext.tabs || !ext.tabs.query) return;
    try {
      const tabs = await ext.tabs.query({ active: true });
      for (const tab of tabs) {
        await updateTabBadge(tab.id, tab.url);
      }
    } catch {
      // Ignore
    }
  });
}
