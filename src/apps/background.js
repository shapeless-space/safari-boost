/**
 * Background service worker entrypoint: seeds default BoostBook on install
 * and synchronizes toolbar action badge with active tab Boost state.
 */

import { match } from '../foundation/adt.js';
import { isOk, tryCatchAsyncResult } from '../foundation/result.js';
import { createDefaultBoostBook, resolveBoostForHost } from '../domain/boost.js';
import { swatchesForBoost } from '../domain/palette.js';
import { normalizeHostname } from '../domain/scope.js';
import { createBrowserStoragePort, getExtensionApi } from '../interpreters/ports.js';
import { createStorageInterpreter } from '../interpreters/storage-interpreter.js';

function bootBackground() {
  const ext = getExtensionApi();
  if (!ext) return;
  const storage = createStorageInterpreter(createBrowserStoragePort(ext), null);

  async function ensureSeeded() {
    const res = await storage.loadBoostBook();
    if (isOk(res)) return res.value;
    const defaults = createDefaultBoostBook();
    await storage.saveBoostBook(defaults);
    return defaults;
  }

  async function syncTabBadge(tabId, url) {
    if (!ext.action || !tabId) return;
    const host = normalizeHostname(url);
    if (!host) {
      await tryCatchAsyncResult(() => ext.action.setBadgeText({ tabId, text: '' }), () => null);
      return;
    }

    const book = await ensureSeeded();
    const matched = resolveBoostForHost(book, host);
    await match(matched, {
      Unmatched: async () => {
        await tryCatchAsyncResult(() => ext.action.setBadgeText({ tabId, text: '' }), () => null);
      },
      Matched: async ({ boost }) => {
        const text = boost.enabled ? 'ON' : '';
        await tryCatchAsyncResult(() => ext.action.setBadgeText({ tabId, text }), () => null);
        if (boost.enabled && ext.action.setBadgeBackgroundColor) {
          const swatches = swatchesForBoost(boost, boost.polarity._tag !== 'Light');
          await tryCatchAsyncResult(
            () => ext.action.setBadgeBackgroundColor({ tabId, color: swatches.accent }),
            () => null
          );
        }
      },
    });
  }

  if (ext.runtime && ext.runtime.onInstalled) {
    ext.runtime.onInstalled.addListener(() => {
      ensureSeeded();
    });
  }

  if (ext.tabs && ext.tabs.onActivated) {
    ext.tabs.onActivated.addListener(async ({ tabId }) => {
      const tabRes = await tryCatchAsyncResult(() => ext.tabs.get(tabId), () => null);
      if (isOk(tabRes) && tabRes.value) {
        await syncTabBadge(tabId, tabRes.value.url);
      }
    });
  }

  if (ext.tabs && ext.tabs.onUpdated) {
    ext.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
      if (changeInfo.url || changeInfo.status === 'complete') {
        syncTabBadge(tabId, (tab && tab.url) || changeInfo.url);
      }
    });
  }

  storage.subscribeChanges(async () => {
    if (!ext.tabs || !ext.tabs.query) return;
    const tabsRes = await tryCatchAsyncResult(() => ext.tabs.query({ active: true }), () => []);
    if (isOk(tabsRes)) {
      for (const tab of tabsRes.value) {
        await syncTabBadge(tab.id, tab.url);
      }
    }
  });
}

bootBackground();
