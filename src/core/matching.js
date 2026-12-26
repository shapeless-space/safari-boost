/**
 * Hostname normalization, domain-family matching (e.g. amazon.*), and site config resolution.
 */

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

export function normalizeHostname(input) {
  if (!input || typeof input !== 'string') return '';
  let host = input.trim().toLowerCase();
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname.toLowerCase();
    } catch {
      return '';
    }
  }
  host = host.replace(/\.+$/, '');
  return host;
}

export function isAmazonHostname(input) {
  const host = normalizeHostname(input);
  if (!host) return false;
  for (const tld of AMAZON_TLDS) {
    const suffix = `amazon.${tld}`;
    if (host === suffix || host.endsWith(`.${suffix}`)) {
      return true;
    }
  }
  return false;
}

/**
 * Returns the canonical domain-family key for known multi-TLD families (e.g. `amazon.*`),
 * or null if the hostname doesn't belong to a built-in domain family.
 */
export function getDomainFamilyKey(input) {
  if (isAmazonHostname(input)) return 'amazon.*';
  return null;
}

/**
 * Strips leading `www.` to create a clean display/default host key when appropriate.
 */
export function getCanonicalHostKey(input) {
  const host = normalizeHostname(input);
  if (!host) return '';
  return host.startsWith('www.') ? host.slice(4) : host;
}

/**
 * Returns the default recommended scope key for a hostname (e.g. `amazon.*` on Amazon).
 */
export function getRecommendedScopeKey(input) {
  const family = getDomainFamilyKey(input);
  if (family) return family;
  return getCanonicalHostKey(input);
}

/**
 * Checks whether a hostname matches a saved scopeKey (`amazon.*`, `*.example.com`, or exact host).
 */
export function matchesScopeKey(inputHostname, scopeKey) {
  const host = normalizeHostname(inputHostname);
  const key = (scopeKey || '').trim().toLowerCase();
  if (!host || !key) return false;

  if (key === 'amazon.*') {
    return isAmazonHostname(host);
  }

  if (key.startsWith('*.')) {
    const base = key.slice(2);
    return host === base || host.endsWith(`.${base}`);
  }

  // Exact match (also match `www.<key>` when key has no www prefix)
  if (host === key) return true;
  if (!key.startsWith('www.') && host === `www.${key}`) return true;
  return false;
}

/**
 * Resolves the active configuration for a given hostname from the storage state.
 * Priority:
 *   1. Exact host rule (including www-stripped canonical host)
 *   2. Domain-family rule (e.g. `amazon.*`)
 *   3. Wildcard rule (`*.example.com`)
 *   4. Global default (if `global.enabled` is true)
 */
export function resolveSiteConfig(storageState, hostname) {
  const host = normalizeHostname(hostname);
  const sites = (storageState && storageState.sites) || {};
  const globalCfg = (storageState && storageState.global) || null;

  if (host) {
    // 1. Exact hostname match
    if (sites[host]) {
      return { config: sites[host], matchedScopeKey: host, source: 'exact-host' };
    }
    const canonical = getCanonicalHostKey(host);
    if (canonical && sites[canonical]) {
      return { config: sites[canonical], matchedScopeKey: canonical, source: 'exact-host' };
    }

    // 2. Built-in domain family match (e.g. amazon.*)
    const familyKey = getDomainFamilyKey(host);
    if (familyKey && sites[familyKey]) {
      return { config: sites[familyKey], matchedScopeKey: familyKey, source: 'domain-family' };
    }

    // 3. Custom wildcard rules (`*.domain.tld`), longest suffix wins
    let bestWildcardKey = null;
    for (const key of Object.keys(sites)) {
      if (key.startsWith('*.') && matchesScopeKey(host, key)) {
        if (!bestWildcardKey || key.length > bestWildcardKey.length) {
          bestWildcardKey = key;
        }
      }
    }
    if (bestWildcardKey) {
      return { config: sites[bestWildcardKey], matchedScopeKey: bestWildcardKey, source: 'wildcard' };
    }
  }

  // 4. Global fallback
  if (globalCfg && globalCfg.enabled) {
    return { config: globalCfg, matchedScopeKey: '*', source: 'global' };
  }

  return { config: null, matchedScopeKey: null, source: 'none' };
}
