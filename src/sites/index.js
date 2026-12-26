/**
 * Registry of built-in site polish adapters.
 */

import { amazonAdapter } from './amazon.js';

const ADAPTERS = [amazonAdapter];

export function getSiteAdapter(hostname) {
  if (!hostname) return null;
  for (const adapter of ADAPTERS) {
    if (adapter.matches(hostname)) return adapter;
  }
  return null;
}

export { amazonAdapter };
