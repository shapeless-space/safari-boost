/**
 * Pure Popup state machine (Elm-style ADT architecture):
 * `(PopupState, PopupAction) -> { state: PopupState, effects: PopupEffect[] }`.
 * Zero DOM, zero storage IO, zero side effects.
 */

import { defineAdt, match } from '../../foundation/adt.js';
import { flatMapResult, tryCatchResult } from '../../foundation/result.js';
import {
  ConfigError,
  PaletteSource,
  Polarity,
  createBoost,
  decodeBoostBook,
  decodePolarity,
  removeBoost,
  resolveBoostForHost,
  updateBoost,
  upsertBoost,
} from '../../domain/boost.js';
import {
  Scope,
  detectDomainFamily,
  formatScopeKey,
  isAmazonHostname,
  normalizeHostname,
  recommendedScopeForHost,
} from '../../domain/scope.js';
import { getPreset, swatchesForBoost } from '../../domain/palette.js';

export const PopupAction = defineAdt('PopupAction', {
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

export const PopupEffect = defineAdt('PopupEffect', {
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

export function createInitialPopupState({ book, hostname = '', isRestricted = false }) {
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

export function reducePopupState(state, action) {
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
