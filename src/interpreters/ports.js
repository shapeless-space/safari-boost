/**
 * Composable Port Adapters for browser/Safari APIs and in-memory test fakes.
 * Wraps every fallible host boundary in explicit `Result` values.
 */

import { Err, Ok, tryCatchAsyncResult, tryCatchResult } from '../foundation/result.js';
import { ProtocolError, encodeRuntimeCommand } from '../domain/protocol.js';
import { StorageError } from './storage-interpreter.js';

export function getExtensionApi() {
  if (typeof globalThis.browser !== 'undefined') return globalThis.browser;
  if (typeof globalThis.chrome !== 'undefined') return globalThis.chrome;
  return null;
}

export function createBrowserStoragePort(ext = getExtensionApi()) {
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

export function createSessionFastCachePort(win = typeof window !== 'undefined' ? window : null) {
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

export function createBrowserDomPort(doc = document, win = window) {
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

export function createBrowserTabPort(ext = getExtensionApi()) {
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

export function createMemoryStoragePort(initial = {}) {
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

export function createMemoryFastCachePort() {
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
