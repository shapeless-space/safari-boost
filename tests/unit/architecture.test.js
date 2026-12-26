import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SRC_ROOT = path.resolve(import.meta.dirname, '../../src');

const LAYER_RANK = {
  foundation: 0,
  domain: 1,
  interpreters: 2,
  apps: 3,
};

function walkJs(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkJs(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

function layerOf(absPath) {
  const rel = path.relative(SRC_ROOT, absPath).split(path.sep);
  return rel[0];
}

test('architecture enforces strict 4-layer DAG (foundation -> domain -> interpreters -> apps) and composition over inheritance', () => {
  const files = walkJs(SRC_ROOT);
  assert.ok(files.length >= 10, 'Expected full layered source tree');

  const importRe = /import\s+[\s\S]*?from\s+['"]([^'"]+)['"]/g;
  const classRe = /\bclass\s+\w+/;

  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    const fromLayer = layerOf(file);
    const fromRank = LAYER_RANK[fromLayer];
    assert.notEqual(fromRank, undefined, `Unexpected top-level folder under src/: ${fromLayer}`);

    const codeWithoutComments = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');

    // Composition over inheritance: zero class declarations in src/
    assert.equal(classRe.test(codeWithoutComments), false, `Found class declaration in ${path.relative(SRC_ROOT, file)} — prefer composition/factories`);

    // Never use naïve filter: invert() anywhere in src/
    assert.equal(/filter\s*:\s*invert\s*\(/i.test(codeWithoutComments), false, `Found filter: invert() in ${path.relative(SRC_ROOT, file)}`);

    // Pure layers must never touch browser/DOM globals
    if (fromLayer === 'foundation' || fromLayer === 'domain') {
      assert.equal(/\b(document|window|sessionStorage|localStorage|MutationObserver)\b/.test(codeWithoutComments), false, `Pure layer ${path.relative(SRC_ROOT, file)} must not reference DOM/browser globals`);
    }

    // Dependency direction check
    for (const m of src.matchAll(importRe)) {
      const target = path.resolve(path.dirname(file), m[1]);
      const toLayer = layerOf(target);
      const toRank = LAYER_RANK[toLayer];
      assert.ok(
        toRank <= fromRank,
        `Layer violation: ${path.relative(SRC_ROOT, file)} (${fromLayer}) imports ${path.relative(SRC_ROOT, target)} (${toLayer})`
      );
    }
  }
});
