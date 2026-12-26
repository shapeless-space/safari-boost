/**
 * Scope ADT: binds a Boost to an ExactHost, DomainFamily (e.g. amazon.*),
 * Wildcard (*.domain.tld), or Global (*) target.
 */

import { defineAdt, match } from '../foundation/adt.js';
import { Err, Ok } from '../foundation/result.js';

export const AMAZON_TLDS = Object.freeze([
  'com',
  'co.uk',
  'de',
  'fr',
  'it',
  'es',
  'ca',
  'co.jp',
  'com.au',
  'in',
  'nl',
  'se',
  'pl',
  'com.mx',
  'com.br',
  'sg',
  'ae',
  'sa',
  'com.tr',
  'eg',
  'com.be',
  'ie',
  'co.za',
]);

const DOMAIN_FAMILIES = Object.freeze({
  amazon: {
    id: 'amazon',
    matchesHost: (host) =>
      AMAZON_TLDS.some((tld) => {
        const suffix = `amazon.${tld}`;
        return host === suffix || host.endsWith(`.${suffix}`);
      }),
  },
});

export const Scope = defineAdt('Scope', {
  ExactHost: (host) => ({ host: stripWww(normalizeHostname(host)) }),
  DomainFamily: (family) => ({ family: String(family).toLowerCase() }),
  Wildcard: (baseDomain) => ({ baseDomain: normalizeHostname(baseDomain) }),
  Global: () => ({}),
});

export const ScopeError = defineAdt('ScopeError', {
  InvalidScopeKey: (raw) => ({
    code: 'SCOPE_INVALID_KEY',
    message: `Invalid scope key: ${String(raw)}`,
    raw,
  }),
  UnknownDomainFamily: (family) => ({
    code: 'SCOPE_UNKNOWN_FAMILY',
    message: `Unknown domain family: ${String(family)}`,
    family,
  }),
});

export function normalizeHostname(input) {
  if (typeof input !== 'string') return '';
  let host = input.trim().toLowerCase();
  if (!host) return '';
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname.toLowerCase();
    } catch {
      return '';
    }
  }
  return host.replace(/\.+$/, '');
}

export function stripWww(host) {
  return host.startsWith('www.') ? host.slice(4) : host;
}

export function isAmazonHostname(input) {
  const host = normalizeHostname(input);
  return Boolean(host && DOMAIN_FAMILIES.amazon.matchesHost(host));
}

export function detectDomainFamily(input) {
  const host = normalizeHostname(input);
  if (!host) return null;
  for (const family of Object.values(DOMAIN_FAMILIES)) {
    if (family.matchesHost(host)) return family.id;
  }
  return null;
}

export function recommendedScopeForHost(input) {
  const host = normalizeHostname(input);
  if (!host) return Scope.Global();
  const family = detectDomainFamily(host);
  return family ? Scope.DomainFamily(family) : Scope.ExactHost(host);
}

export function formatScopeKey(scope) {
  return match(scope, {
    ExactHost: ({ host }) => host,
    DomainFamily: ({ family }) => `${family}.*`,
    Wildcard: ({ baseDomain }) => `*.${baseDomain}`,
    Global: () => '*',
  });
}

export function parseScopeKey(rawKey) {
  if (typeof rawKey !== 'string') return Err(ScopeError.InvalidScopeKey(rawKey));
  const trimmed = rawKey.trim().toLowerCase();
  if (!trimmed) return Err(ScopeError.InvalidScopeKey(rawKey));
  if (trimmed === '*') return Ok(Scope.Global());

  if (trimmed.endsWith('.*')) {
    const family = trimmed.slice(0, -2);
    if (!Object.prototype.hasOwnProperty.call(DOMAIN_FAMILIES, family)) {
      return Err(ScopeError.UnknownDomainFamily(family));
    }
    return Ok(Scope.DomainFamily(family));
  }

  if (trimmed.startsWith('*.')) {
    const base = normalizeHostname(trimmed.slice(2));
    return base ? Ok(Scope.Wildcard(base)) : Err(ScopeError.InvalidScopeKey(rawKey));
  }

  const host = normalizeHostname(trimmed);
  return host ? Ok(Scope.ExactHost(host)) : Err(ScopeError.InvalidScopeKey(rawKey));
}

export function matchHostnameAgainstScope(rawHostname, scope) {
  const host = normalizeHostname(rawHostname);
  if (!host) return false;

  return match(scope, {
    ExactHost: ({ host: target }) => host === target || host === `www.${target}`,
    DomainFamily: ({ family }) => {
      const def = DOMAIN_FAMILIES[family];
      return Boolean(def && def.matchesHost(host));
    },
    Wildcard: ({ baseDomain }) => host === baseDomain || host.endsWith(`.${baseDomain}`),
    Global: () => true,
  });
}

export function scopePrecedence(scope) {
  return match(scope, {
    ExactHost: () => 400,
    DomainFamily: () => 300,
    Wildcard: ({ baseDomain }) => 200 + baseDomain.length,
    Global: () => 100,
  });
}
