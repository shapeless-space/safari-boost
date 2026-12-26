#!/usr/bin/env node
/**
 * Zero-dependency ES-module bundler for Safari Boost v2.
 * Bundles `src/apps/content.js`, `src/apps/background.js`, and `src/apps/popup/main.js`
 * into MV3-compatible classic IIFEs, V8 syntax-checks each bundle, copies popup/manifest/icons
 * to `dist/extension/`, and syncs into `safari/` Xcode extension resources.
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

const moduleId = (absPath) => path.relative(SRC, absPath).split(path.sep).join('/');

function transformModule(code, filePath, depsOut) {
  const dir = path.dirname(filePath);
  const exported = new Set();

  let out = code.replace(
    /^\s*import\s*\{([\s\S]*?)\}\s*from\s*['"]([^'"]+)['"]\s*;?/gm,
    (_m, specifiers, rel) => {
      const resolved = path.resolve(dir, rel);
      depsOut.push(resolved);
      const bindings = specifiers
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((part) => {
          const asM = part.match(/^(\w+)\s+as\s+(\w+)$/);
          return asM ? `${asM[1]}: ${asM[2]}` : part;
        });
      return `const { ${bindings.join(', ')} } = __require(${JSON.stringify(moduleId(resolved))});`;
    }
  );

  out = out.replace(/^\s*export\s+(async\s+)?function\s+(\w+)/gm, (_m, asyncKw, name) => {
    exported.add(name);
    return `${asyncKw || ''}function ${name}`;
  });

  out = out.replace(/^\s*export\s+(const|let|var)\s+(\w+)/gm, (_m, kw, name) => {
    exported.add(name);
    return `${kw} ${name}`;
  });

  out = out.replace(/^\s*export\s*\{([\s\S]*?)\}\s*;?/gm, (_m, specifiers) =>
    specifiers
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((part) => {
        const asM = part.match(/^(\w+)\s+as\s+(\w+)$/);
        return asM ? `exports.${asM[2]} = ${asM[1]};` : `exports.${part} = ${part};`;
      })
      .join('\n')
  );

  if (exported.size > 0) {
    out += `\n${Array.from(exported).map((n) => `exports.${n} = ${n};`).join('\n')}\n`;
  }
  return out;
}

function bundleEntry(entryFile, outFile) {
  const modules = new Map();

  function collect(absPath) {
    const id = moduleId(absPath);
    if (modules.has(id)) return;
    modules.set(id, null);
    const deps = [];
    const transformed = transformModule(fs.readFileSync(absPath, 'utf8'), absPath, deps);
    for (const dep of deps) collect(dep);
    modules.set(id, transformed);
  }

  collect(entryFile);

  const chunks = [
    '/* Built by Safari Boost v2 build pipeline — do not edit directly */',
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

  for (const [id, body] of modules.entries()) {
    chunks.push(`  __modules[${JSON.stringify(id)}] = function (module, exports, __require) {\n${body}\n  };`);
  }

  chunks.push(`  __require(${JSON.stringify(moduleId(entryFile))});`);
  chunks.push('})();\n');

  const bundle = chunks.join('\n');
  new vm.Script(bundle, { filename: path.basename(outFile) });

  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, bundle, 'utf8');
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

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

bundleEntry(path.join(SRC, 'apps', 'content.js'), path.join(DIST, 'content.js'));
bundleEntry(path.join(SRC, 'apps', 'background.js'), path.join(DIST, 'background.js'));
bundleEntry(path.join(SRC, 'apps', 'popup', 'main.js'), path.join(DIST, 'popup.js'));

fs.copyFileSync(path.join(SRC, 'manifest.json'), path.join(DIST, 'manifest.json'));
fs.copyFileSync(path.join(SRC, 'apps', 'popup', 'popup.html'), path.join(DIST, 'popup.html'));
fs.copyFileSync(path.join(SRC, 'apps', 'popup', 'popup.css'), path.join(DIST, 'popup.css'));
if (fs.existsSync(path.join(SRC, 'icons'))) {
  copyDir(path.join(SRC, 'icons'), path.join(DIST, 'icons'));
}

console.log(`Built Safari Boost v2 extension -> ${path.relative(ROOT, DIST)}`);
syncXcodeResources();
