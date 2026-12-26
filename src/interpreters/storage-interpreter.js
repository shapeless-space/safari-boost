/**
 * Storage Interpreter: persists & decodes BoostBook via an injected StoragePort
 * and manages the synchronous zero-FOUC FastCachePort with explicit Result handling.
 */

import { defineAdt, match } from '../foundation/adt.js';
import { Err, Ok, flatMapResult, mapResult, tryCatchResult } from '../foundation/result.js';
import {
  createDefaultBoostBook,
  decodeBoost,
  decodeBoostBook,
  encodeBoost,
  encodeBoostBook,
} from '../domain/boost.js';

export const BOOST_BOOK_STORAGE_KEY = 'safariBoostBookV2';
export const FAST_CACHE_STORAGE_KEY = '__safari_boost_fast_cache_v2__';

export const StorageError = defineAdt('StorageError', {
  Unavailable: () => ({ code: 'STORAGE_UNAVAILABLE', message: 'Storage port unavailable' }),
  ReadFailed: (message) => ({ code: 'STORAGE_READ_FAILED', message }),
  WriteFailed: (message) => ({ code: 'STORAGE_WRITE_FAILED', message }),
  CacheMiss: () => ({ code: 'FAST_CACHE_MISS', message: 'No matching fast-cache entry' }),
});

export function createStorageInterpreter(storagePort, fastCachePort) {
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
