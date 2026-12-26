#!/usr/bin/env node
/**
 * Syncs built extension files from `dist/extension/` into the Xcode extension Resources folder.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_EXT = path.join(ROOT, 'dist', 'extension');
const SAFARI_DIR = path.join(ROOT, 'safari');

export function findExtensionResourcesDirs(baseDir = SAFARI_DIR) {
  if (!fs.existsSync(baseDir)) return [];
  const matches = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'Resources' && fs.existsSync(path.join(full, 'manifest.json'))) {
          matches.push(full);
          continue;
        }
        if (entry.name !== 'DerivedData' && !entry.name.endsWith('.xcodeproj')) walk(full);
      }
    }
  };
  walk(baseDir);
  return matches;
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

export function syncXcodeResources() {
  if (!fs.existsSync(DIST_EXT)) {
    throw new Error(`Missing built extension directory: ${DIST_EXT}. Run npm run build first.`);
  }
  const targets = findExtensionResourcesDirs();
  for (const target of targets) {
    copyDir(DIST_EXT, target);
    console.log(`Synced dist/extension -> ${path.relative(ROOT, target)}`);
  }
  return targets;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  syncXcodeResources();
}
