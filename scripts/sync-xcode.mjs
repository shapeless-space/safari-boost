#!/usr/bin/env node
/**
 * Syncs built extension assets from `dist/extension/` into the macOS Xcode project's
 * Safari Web Extension Resources directory (and updates macOS AppIcon PNGs if present).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_EXT = path.join(ROOT, 'dist', 'extension');
const SAFARI_DIR = path.join(ROOT, 'safari');

function findExtensionResourcesDirs(baseDir) {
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
        if (entry.name !== 'DerivedData' && !entry.name.endsWith('.xcodeproj')) {
          walk(full);
        }
      }
    }
  };
  walk(baseDir);
  return matches;
}

function copyDirRecursive(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

export function syncXcodeResources() {
  if (!fs.existsSync(DIST_EXT)) {
    throw new Error(`Missing built extension directory: ${DIST_EXT}. Run npm run build first.`);
  }
  const targets = findExtensionResourcesDirs(SAFARI_DIR);
  if (targets.length === 0) {
    console.log('No Xcode extension Resources directory found under safari/ yet (skipping sync).');
    return [];
  }
  for (const target of targets) {
    copyDirRecursive(DIST_EXT, target);
    console.log(`Synced dist/extension -> ${path.relative(ROOT, target)}`);
  }
  return targets;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  syncXcodeResources();
}
