import test from 'node:test';
import assert from 'node:assert/strict';

import { match } from '../../src/foundation/adt.js';
import { isErr, isOk } from '../../src/foundation/result.js';
import {
  Scope,
  formatScopeKey,
  matchHostnameAgainstScope,
  normalizeHostname,
  parseScopeKey,
  recommendedScopeForHost,
} from '../../src/domain/scope.js';
import {
  PaletteSource,
  Polarity,
  createBoost,
  createDefaultBoostBook,
  decodeBoostBook,
  encodeBoostBook,
  resolveBoostForHost,
  upsertBoost,
} from '../../src/domain/boost.js';

test('Scope ADT parses, formats, and matches exact hosts, amazon.* domain family, wildcards, and global scopes', () => {
  const family = parseScopeKey('amazon.*');
  assert.equal(isOk(family), true);
  assert.equal(family.value._tag, 'DomainFamily');
  assert.equal(formatScopeKey(family.value), 'amazon.*');

  assert.equal(matchHostnameAgainstScope('www.amazon.com', family.value), true);
  assert.equal(matchHostnameAgainstScope('smile.amazon.co.uk', family.value), true);
  assert.equal(matchHostnameAgainstScope('www.amazon.co.jp', family.value), true);
  assert.equal(matchHostnameAgainstScope('notamazon.com', family.value), false);
  assert.equal(matchHostnameAgainstScope('amazon.com.evil.org', family.value), false);

  const wild = parseScopeKey('*.github.io').value;
  assert.equal(wild._tag, 'Wildcard');
  assert.equal(matchHostnameAgainstScope('docs.github.io', wild), true);
  assert.equal(matchHostnameAgainstScope('github.com', wild), false);

  const exact = parseScopeKey('news.ycombinator.com').value;
  assert.equal(exact._tag, 'ExactHost');
  assert.equal(matchHostnameAgainstScope('www.news.ycombinator.com', exact), true);

  const bad = parseScopeKey('   ');
  assert.equal(isErr(bad), true);
  assert.equal(bad.error._tag, 'InvalidScopeKey');

  assert.equal(recommendedScopeForHost('www.amazon.de')._tag, 'DomainFamily');
  assert.equal(recommendedScopeForHost('www.github.com')._tag, 'ExactHost');
  assert.equal(normalizeHostname('https://WWW.Example.COM./path'), 'www.example.com');
});

test('BoostBook resolves Boosts by precedence (ExactHost > DomainFamily > Wildcard > Global) and round-trips cleanly', () => {
  let book = createDefaultBoostBook();

  // Default book pre-seeds amazon.* with Amazon Gold dark boost
  const deRes = resolveBoostForHost(book, 'www.amazon.de');
  assert.equal(deRes._tag, 'Matched');
  assert.equal(deRes.scope._tag, 'DomainFamily');
  assert.equal(deRes.boost.enabled, true);

  // Adding exact-host override for amazon.co.uk takes precedence over amazon.*
  const ukBoost = createBoost(Scope.ExactHost('amazon.co.uk'), {
    enabled: true,
    polarity: Polarity.Dark(),
    source: PaletteSource.Preset('midnight'),
  });
  book = upsertBoost(book, ukBoost);

  const ukRes = resolveBoostForHost(book, 'www.amazon.co.uk');
  assert.equal(ukRes._tag, 'Matched');
  assert.equal(ukRes.scope._tag, 'ExactHost');
  assert.equal(
    match(ukRes.boost.source, {
      Preset: ({ presetId }) => presetId,
      TintPad: () => 'tint',
      CustomSwatches: () => 'custom',
    }),
    'midnight'
  );

  // Encode & decode round-trip via explicit Result
  const encoded = encodeBoostBook(book);
  const decoded = decodeBoostBook(encoded);
  assert.equal(isOk(decoded), true);
  assert.equal(resolveBoostForHost(decoded.value, 'www.amazon.co.uk').scope._tag, 'ExactHost');

  // Invalid raw payload returns explicit Err
  const invalid = decodeBoostBook('not-an-object');
  assert.equal(isErr(invalid), true);
  assert.equal(invalid.error._tag, 'InvalidSchema');
});
