/**
 * Content script entrypoint (`document_start`).
 * Pure composition of domain resolvers + DOM, Storage, and Runtime interpreters.
 */

import { match } from '../foundation/adt.js';
import { isErr, isOk } from '../foundation/result.js';
import { resolveBoostForHost } from '../domain/boost.js';
import { resolveTheme } from '../domain/palette.js';
import { compileRenderPlan } from '../domain/plan.js';
import { formatScopeKey, normalizeHostname, recommendedScopeForHost } from '../domain/scope.js';
import { resolveSiteProfile } from '../domain/site-profile.js';
import { createDomInterpreter } from '../interpreters/dom-interpreter.js';
import {
  createBrowserDomPort,
  createBrowserStoragePort,
  createSessionFastCachePort,
  getExtensionApi,
} from '../interpreters/ports.js';
import { createRuntimeInterpreter } from '../interpreters/runtime-interpreter.js';
import { createStorageInterpreter } from '../interpreters/storage-interpreter.js';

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
