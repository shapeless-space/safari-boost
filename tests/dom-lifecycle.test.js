import test from 'node:test';
import assert from 'node:assert/strict';

import { contrastRatio } from '../src/core/color.js';
import { buildThemePalette } from '../src/core/palette.js';
import { createBoostEngine } from '../src/content/dom-mapper.js';
import { STYLE_IDS } from '../src/content/stylesheet.js';
import { createDomEnvironment } from './helpers/dom-harness.js';

test('zero-FOUC early paint works at document_start before document.body exists', () => {
  const { doc, win } = createDomEnvironment({ includeBody: false });
  const engine = createBoostEngine(doc, win);
  const palette = buildThemePalette({ presetId: 'obsidian', mode: 'dark' });

  assert.equal(doc.body, null);
  engine.applyEarlyStyles(palette, null, 'body { letter-spacing: 0.01em; }');

  assert.equal(doc.documentElement.getAttribute('data-safari-boost'), 'on');
  assert.equal(doc.documentElement.getAttribute('data-safari-boost-mode'), 'dark');
  assert.ok(doc.getElementById(STYLE_IDS.base));
  assert.ok(doc.getElementById(STYLE_IDS.custom));
  assert.equal(doc.getElementById(STYLE_IDS.custom).textContent, 'body { letter-spacing: 0.01em; }');
  assert.equal(engine.isActive(), true);
});

test('DOM mapper remaps light surfaces, preserves media, tracks dynamic nodes, is 100% idempotent, and reverts cleanly', () => {
  const { doc, win } = createDomEnvironment({ includeBody: true });

  // Build representative web page DOM
  const card = doc.createElement('div', {
    backgroundColor: '#f5f5f5',
    color: '#111111',
    borderTopColor: '#dddddd',
    borderTopWidth: '1px',
  });
  // Card had a pre-existing inline margin style we must preserve on revert!
  card.style.setProperty('margin', '12px');

  const heading = doc.createElement('h2', {
    backgroundColor: 'rgba(0, 0, 0, 0)',
    color: '#1a1a1a',
    fontSize: '24px',
  });
  const photo = doc.createElement('img', {
    backgroundColor: '#ffffff',
  });
  const ctaBtn = doc.createElement('button', {
    backgroundColor: '#ffd814',
    color: '#0f1111',
  });

  card.appendChild(heading);
  card.appendChild(photo);
  card.appendChild(ctaBtn);
  doc.body.appendChild(card);

  const engine = createBoostEngine(doc, win);
  const obsidian = buildThemePalette({ presetId: 'obsidian', mode: 'dark' });
  const espresso = buildThemePalette({ presetId: 'espresso', mode: 'dark' });
  const paper = buildThemePalette({ presetId: 'paper', mode: 'light' });

  // 1. Apply Obsidian
  engine.apply(obsidian);
  const obsidianCardBg = card.style.getPropertyValue('background-color');
  const obsidianHeadingColor = heading.style.getPropertyValue('color');
  assert.equal(obsidianCardBg, obsidian.tokens.bg1);
  assert.ok(contrastRatio(obsidianHeadingColor, obsidianCardBg) >= 4.5);

  // Photo must NOT be touched with inline background overrides or inversion
  assert.equal(photo.hasAttribute('data-sb-mapped'), false);
  assert.equal(photo.style.getPropertyValue('filter'), '');

  // CTA button keeps dark ink on yellow button
  const ctaBg = ctaBtn.style.getPropertyValue('background-color');
  const ctaColor = ctaBtn.style.getPropertyValue('color');
  assert.ok(contrastRatio(ctaColor, ctaBg) >= 4.5);

  // 2. Dynamic element added after apply -> automatically remapped via MutationObserver + RAF
  const dynamicToast = doc.createElement('div', {
    backgroundColor: '#ffffff',
    color: '#222222',
  });
  doc.body.appendChild(dynamicToast);
  win.flushRaf();
  assert.equal(dynamicToast.style.getPropertyValue('background-color'), obsidian.tokens.bg0);
  assert.ok(contrastRatio(dynamicToast.style.getPropertyValue('color'), obsidian.tokens.bg0) >= 4.5);

  // 3. Live switching across presets (Obsidian -> Espresso -> Paper -> Obsidian) is 100% idempotent
  engine.apply(espresso);
  assert.equal(card.style.getPropertyValue('background-color'), espresso.tokens.bg1);

  engine.apply(paper);
  assert.equal(card.style.getPropertyValue('background-color'), paper.tokens.bg1);

  engine.apply(obsidian);
  assert.equal(card.style.getPropertyValue('background-color'), obsidianCardBg, 'Idempotency: no color drift after switching presets');
  assert.equal(heading.style.getPropertyValue('color'), obsidianHeadingColor, 'Idempotency: heading color exact match');

  // 4. Full clean teardown on disable
  engine.revert();
  assert.equal(engine.isActive(), false);
  assert.equal(engine.getMappedCount(), 0);
  assert.equal(win.getActiveObserverCount(), 0);
  assert.equal(doc.documentElement.getAttribute('data-safari-boost'), null);
  assert.equal(doc.getElementById(STYLE_IDS.base), null);
  assert.equal(doc.getElementById(STYLE_IDS.site), null);
  assert.equal(doc.getElementById(STYLE_IDS.custom), null);

  // Original pre-existing inline `margin: 12px` preserved, Boost overrides removed
  assert.equal(card.style.getPropertyValue('margin'), '12px');
  assert.equal(card.style.getPropertyValue('background-color'), '');
  assert.equal(card.hasAttribute('data-sb-mapped'), false);

  // Elements that originally had no `style` attribute have `style` completely removed
  assert.equal(heading.hasAttribute('style'), false);
  assert.equal(dynamicToast.hasAttribute('style'), false);

  // Later DOM additions after revert stay untouched
  const postRevertEl = doc.createElement('div', { backgroundColor: '#ffffff', color: '#000000' });
  doc.body.appendChild(postRevertEl);
  win.flushRaf();
  assert.equal(postRevertEl.hasAttribute('data-sb-mapped'), false);
});
