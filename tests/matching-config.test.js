import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createDefaultStorageState,
  createSiteConfig,
  sanitizeSiteConfig,
  sanitizeStorageState,
} from '../src/core/config.js';
import {
  getDomainFamilyKey,
  isAmazonHostname,
  matchesScopeKey,
  normalizeHostname,
  resolveSiteConfig,
} from '../src/core/matching.js';
import { buildThemePalette } from '../src/core/palette.js';

test('amazon.* domain family matches regional Amazon storefronts and rejects spoofs', () => {
  const validHosts = [
    'amazon.com',
    'www.amazon.com',
    'smile.amazon.co.uk',
    'www.amazon.de',
    'amazon.co.jp',
    'www.amazon.ca',
    'amazon.fr',
    'amazon.in',
    'www.amazon.com.au',
    'https://www.amazon.es/dp/B09V3KXJPB',
  ];

  for (const h of validHosts) {
    assert.equal(isAmazonHostname(h), true, `Should match ${h}`);
    assert.equal(getDomainFamilyKey(h), 'amazon.*');
    assert.equal(matchesScopeKey(h, 'amazon.*'), true);
  }

  const invalidHosts = ['notamazon.com', 'amazon.com.evil.org', 'myamazon.co.uk', 'github.com', ''];
  for (const h of invalidHosts) {
    assert.equal(isAmazonHostname(h), false, `Should NOT match ${h}`);
    assert.equal(matchesScopeKey(h, 'amazon.*'), false);
  }
});

test('resolveSiteConfig respects exact-host > domain-family > wildcard > global priority', () => {
  const state = createDefaultStorageState();
  state.sites['amazon.co.uk'] = createSiteConfig('amazon.co.uk', {
    enabled: true,
    presetId: 'midnight',
  });
  state.sites['*.github.io'] = createSiteConfig('*.github.io', {
    enabled: true,
    presetId: 'pine',
  });
  state.global.enabled = true;
  state.global.presetId = 'espresso';

  // Exact host overrides amazon.*
  const uk = resolveSiteConfig(state, 'www.amazon.co.uk');
  assert.equal(uk.source, 'exact-host');
  assert.equal(uk.config.presetId, 'midnight');

  // Other Amazon TLD uses amazon.* domain family
  const de = resolveSiteConfig(state, 'www.amazon.de');
  assert.equal(de.source, 'domain-family');
  assert.equal(de.matchedScopeKey, 'amazon.*');
  assert.equal(de.config.presetId, 'amazon-amber');

  // Wildcard rule matches subdomain
  const gh = resolveSiteConfig(state, 'docs.github.io');
  assert.equal(gh.source, 'wildcard');
  assert.equal(gh.config.presetId, 'pine');

  // Arbitrary site falls back to global when global.enabled is true
  const other = resolveSiteConfig(state, 'news.ycombinator.com');
  assert.equal(other.source, 'global');
  assert.equal(other.config.presetId, 'espresso');

  // Normalize URL inputs safely
  assert.equal(normalizeHostname('https://WWW.Example.COM./path'), 'www.example.com');
});

test('auto mode follows system prefers-color-scheme cleanly', () => {
  const darkAutoCfg = createSiteConfig('amazon.*', {
    enabled: true,
    mode: 'auto',
    presetId: 'obsidian',
  });

  // macOS in Dark Mode -> applies dark palette
  const inDark = buildThemePalette(darkAutoCfg, true);
  assert.equal(inDark.active, true);
  assert.equal(inDark.isDark, true);

  // macOS in Light Mode -> suspends dark preset cleanly
  const inLight = buildThemePalette(darkAutoCfg, false);
  assert.equal(inLight.active, false);
  assert.equal(inLight.reason, 'auto-system-light');

  // Explicit light preset (Warm Paper) still applies in Auto mode during Light Mode
  const paperAutoCfg = createSiteConfig('example.com', {
    enabled: true,
    mode: 'auto',
    presetId: 'paper',
  });
  const paperInLight = buildThemePalette(paperAutoCfg, false);
  assert.equal(paperInLight.active, true);
  assert.equal(paperInLight.isDark, false);
});

test('config sanitization clamps out-of-range sliders and repairs malformed inputs', () => {
  const dirty = sanitizeSiteConfig({
    scopeKey: '  Example.COM  ',
    enabled: 1,
    mode: 'bogus',
    presetId: 'nonexistent',
    colors: { background: 'not-a-hex', accent: '#00ff88' },
    adjustments: { contrast: 99, brightness: -5, imageDim: 2.0 },
  });

  assert.equal(dirty.scopeKey, 'example.com');
  assert.equal(dirty.enabled, true);
  assert.equal(dirty.mode, 'dark');
  assert.equal(dirty.presetId, 'obsidian');
  assert.equal(dirty.colors.background, '#111216');
  assert.equal(dirty.colors.accent, '#00ff88');
  assert.equal(dirty.adjustments.contrast, 1.4);
  assert.equal(dirty.adjustments.brightness, 0.7);
  assert.equal(dirty.adjustments.imageDim, 0.5);

  const sanitizedState = sanitizeStorageState(null);
  assert.ok(sanitizedState.sites['amazon.*']);
});
