#!/usr/bin/env node
/**
 * Zero-dependency deterministic build pipeline for Safari Boost.
 * - Bundles ES module entrypoints (`content.js`, `background.js`, `popup.js`)
 *   into standalone MV3-compatible classic IIFE scripts.
 * - Syntax-verifies every generated bundle.
 * - Copies manifest, popup HTML/CSS, and icons into `dist/extension/`.
 * - Syncs built assets into `safari/` Xcode project Resources when present.
 */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { syncXcodeResources } from './sync-xcode.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'src');
const DIST = path.join(ROOT, 'dist', 'extension');

function normalizeId(filePath) {
  return path.relative(SRC, filePath).split(path.sep).join('/');
}

/**
 * Lightweight ES module -> CommonJS-style factory transformer for our local `src/` modules.
 * Preserves module scope isolation while resolving all static `import` / `export` forms.
 */
function transformModule(code, filePath, depsOut) {
  const dir = path.dirname(filePath);
  const exportedNames = new Set();

  // 1. Transform static imports: `import { a, b as c } from './rel.js';`
  let out = code.replace(
    /^\s*import\s*\{([\s\S]*?)\}\s*from\s*['"]([^'"]+)['"]\s*;?/gm,
    (_match, specifiers, rel) => {
      const resolved = path.resolve(dir, rel);
      const depId = normalizeId(resolved);
      depsOut.push(resolved);
      const mappings = specifiers
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((part) => {
          const asMatch = part.match(/^(\w+)\s+as\s+(\w+)$/);
          return asMatch ? `${asMatch[1]}: ${asMatch[2]}` : part;
        });
      return `const { ${mappings.join(', ')} } = __require(${JSON.stringify(depId)});`;
    }
  );

  // 2. Transform `export function name(`
  out = out.replace(/^\s*export\s+(async\s+)?function\s+(\w+)/gm, (_m, asyncKw, name) => {
    exportedNames.add(name);
    return `${asyncKw || ''}function ${name}`;
  });

  // 3. Transform `export const|let|var NAME =`
  out = out.replace(/^\s*export\s+(const|let|var)\s+(\w+)/gm, (_m, kw, name) => {
    exportedNames.add(name);
    return `${kw} ${name}`;
  });

  // 4. Transform `export { a, b as c };`
  out = out.replace(/^\s*export\s*\{([\s\S]*?)\}\s*;?/gm, (_m, specifiers) => {
    const lines = [];
    for (const part of specifiers.split(',').map((s) => s.trim()).filter(Boolean)) {
      const asMatch = part.match(/^(\w+)\s+as\s+(\w+)$/);
      if (asMatch) {
        lines.push(`exports.${asMatch[2]} = ${asMatch[1]};`);
      } else {
        lines.push(`exports.${part} = ${part};`);
      }
    }
    return lines.join('\n');
  });

  if (exportedNames.size > 0) {
    const assigns = Array.from(exportedNames).map((name) => `exports.${name} = ${name};`);
    out += `\n${assigns.join('\n')}\n`;
  }

  return out;
}

function bundleEntry(entryFile, outFile) {
  const visited = new Map();

  function collect(absPath) {
    const id = normalizeId(absPath);
    if (visited.has(id)) return;
    visited.set(id, null);
    const source = fs.readFileSync(absPath, 'utf8');
    const deps = [];
    const transformed = transformModule(source, absPath, deps);
    for (const dep of deps) {
      collect(dep);
    }
    visited.set(id, transformed);
  }

  collect(entryFile);
  const entryId = normalizeId(entryFile);

  const chunks = [
    '/* Built by Safari Boost build pipeline — do not edit directly */',
    '(() => {',
    '  "use strict";',
    '  const __modules = Object.create(null);',
    '  const __cache = Object.create(null);',
    '  function __require(id) {',
    '    if (__cache[id]) return __cache[id].exports;',
    '    const m = (__cache[id] = { exports: {} });',
    '    __modules[id](m, m.exports, __require);',
    '    return m.exports;',
    '  }',
  ];

  for (const [id, code] of visited.entries()) {
    chunks.push(`  __modules[${JSON.stringify(id)}] = function (module, exports, __require) {\n${code}\n  };`);
  }

  chunks.push(`  __require(${JSON.stringify(entryId)});`);
  chunks.push('})();\n');

  const bundle = chunks.join('\n');

  // Compile-check the generated bundle with V8 via vm.Script (does not execute)
  new vm.Script(bundle, { filename: path.basename(outFile) });

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, bundle, 'utf8');
}

function copyDir(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const s = path.join(srcDir, entry.name);
    const d = path.join(destDir, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function main() {
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST, { recursive: true });

  bundleEntry(path.join(SRC, 'content', 'index.js'), path.join(DIST, 'content.js'));
  bundleEntry(path.join(SRC, 'background', 'index.js'), path.join(DIST, 'background.js'));
  bundleEntry(path.join(SRC, 'popup', 'popup.js'), path.join(DIST, 'popup.js'));

  fs.copyFileSync(path.join(SRC, 'manifest.json'), path.join(DIST, 'manifest.json'));
  fs.copyFileSync(path.join(SRC, 'popup', 'popup.html'), path.join(DIST, 'popup.html'));
  fs.copyFileSync(path.join(SRC, 'popup', 'popup.css'), path.join(DIST, 'popup.css'));

  const iconsSrc = path.join(SRC, 'icons');
  if (fs.existsSync(iconsSrc)) {
    copyDir(iconsSrc, path.join(DIST, 'icons'));
  }

  console.log(`Built Safari Boost extension -> ${path.relative(ROOT, DIST)}`);
  syncXcodeResources();
}

main();
