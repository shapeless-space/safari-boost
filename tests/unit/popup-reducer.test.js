import test from 'node:test';
import assert from 'node:assert/strict';

import { createDefaultBoostBook } from '../../src/domain/boost.js';
import {
  PopupAction,
  PopupEffect,
  createInitialPopupState,
  reducePopupState,
} from '../../src/apps/popup/state.js';

test('Popup state machine transitions purely via PopupAction ADT and emits declarative PopupEffect ADTs', () => {
  const initial = createInitialPopupState({
    book: createDefaultBoostBook(),
    hostname: 'www.amazon.com',
    isRestricted: false,
  });

  assert.equal(initial.activeScope._tag, 'DomainFamily');
  assert.equal(initial.activeBoost.enabled, true);

  // 1. Selecting a preset updates state and emits Preview + Persist effects
  const r1 = reducePopupState(initial, PopupAction.SelectPreset('pine'));
  assert.equal(r1.state.activeBoost.source._tag, 'Preset');
  assert.equal(r1.state.activeBoost.source.presetId, 'pine');
  assert.deepEqual(
    r1.effects.map((e) => e._tag),
    ['PreviewTab', 'SchedulePersist']
  );

  // 2. Picking a 2D TintPad point switches source to TintPad and emits Preview + Persist
  const r2 = reducePopupState(r1.state, PopupAction.PickTint(290, 0.72));
  assert.equal(r2.state.activeBoost.source._tag, 'TintPad');
  assert.equal(r2.state.activeBoost.source.hue, 290);
  assert.equal(r2.effects[0]._tag, 'PreviewTab');

  // 3. Toggling scope on Amazon switches between DomainFamily (amazon.*) and ExactHost (amazon.com)
  const r3 = reducePopupState(r2.state, PopupAction.ToggleScopeMode());
  assert.equal(r3.state.activeScope._tag, 'ExactHost');
  assert.equal(r3.state.activeScope.host, 'amazon.com');

  // 4. Switching Polarity to Light on a dark preset switches cleanly to Warm Paper
  const r4 = reducePopupState(r1.state, PopupAction.SetPolarity('light'));
  assert.equal(r4.state.activeBoost.polarity._tag, 'Light');
  assert.equal(r4.state.activeBoost.source.presetId, 'paper');

  // 5. Resetting current site removes scope entry and emits PersistNow + ResetTab
  const r5 = reducePopupState(r1.state, PopupAction.ResetActiveSite());
  assert.equal(r5.state.activeBoost.enabled, false);
  assert.deepEqual(
    r5.effects.map((e) => e._tag),
    ['PersistNow', 'ResetTab']
  );

  // 6. Importing invalid JSON returns explicit status error without mutating BoostBook
  const rBadImport = reducePopupState(r1.state, PopupAction.ImportJson('{invalid'));
  assert.equal(rBadImport.state.book, r1.state.book);
  assert.match(rBadImport.state.statusText, /Import failed: Invalid JSON/i);
  assert.equal(PopupEffect.is(r1.effects[0]), true);
});
