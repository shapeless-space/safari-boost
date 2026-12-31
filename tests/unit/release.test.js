import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const pkg = JSON.parse(read('package.json'));
const manifest = JSON.parse(read('src/manifest.json'));
const project = read('safari/SiteTint/SiteTint.xcodeproj/project.xcproj');
const listing = JSON.parse(read('docs/app-store/listing.json'));

const settings = (key) => Array.from(project.matchAll(new RegExp(`"${key}": "([^"]*)"`, 'g')), (m) => m[1]);

test('release version is identical in package.json, the manifest, and both Xcode targets', () => {
  assert.equal(manifest.version, pkg.version);
  assert.deepEqual(settings('MARKETING_VERSION'), [pkg.version, pkg.version]);
  assert.equal(new Set(settings('CURRENT_PROJECT_VERSION')).size, 1);
});

test('Xcode project carries the metadata the Mac App Store requires', () => {
  assert.deepEqual(settings('INFOPLIST_KEY_LSApplicationCategoryType'), ['public.app-category.utilities']);
  assert.deepEqual(settings('ENABLE_APP_SANDBOX'), ['YES', 'YES']);
  for (const copyright of settings('INFOPLIST_KEY_NSHumanReadableCopyright')) assert.match(copyright, /^© \d{4} \S/);
  assert.match(read('safari/SiteTint/SiteTint/Info.plist'), /<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
});

test('manifest requires the first Safari version that supports Manifest V3', () => {
  assert.equal(manifest.browser_specific_settings.safari.strict_min_version, '15.4');
});

test('product name avoids Apple trademarks and store metadata avoids third-party ones', () => {
  assert.doesNotMatch(manifest.name, /safari|apple|mac/i);
  assert.ok(listing.name.startsWith(`${manifest.name}: `));
  const metadata = [manifest.description, ...Object.values(listing)].join('\n');
  assert.doesNotMatch(metadata, /amazon|\barc\b|dark reader|chrome|firefox/i);
});

test('user-visible extension text carries no leftover or third-party product names', () => {
  for (const file of ['src/apps/popup/main.js', 'src/apps/popup/popup.html', 'src/domain/palette.js']) {
    assert.doesNotMatch(read(file), /Safari Boost|safari-boost-config|name: '(Nord|Amazon)/i, file);
  }
});

test('public pages and listing state who owns the trademarks', () => {
  for (const text of [listing.description, read('README.md'), read('SUPPORT.md')]) {
    assert.match(text, /Safari and Mac are trademarks of Apple Inc\./);
  }
});

test('every public place names the same publisher and a contact address that needs no account', () => {
  const publisher = 'FOX & MOSS LAB LIMITED';
  assert.equal(listing.copyright, `2026 ${publisher}`);
  assert.deepEqual(settings('INFOPLIST_KEY_NSHumanReadableCopyright'), [`© 2026 ${publisher}`, `© 2026 ${publisher}`]);
  assert.ok(read('PRIVACY.md').includes(`published by ${publisher}`));
  for (const page of ['PRIVACY.md', 'SUPPORT.md']) assert.match(read(page), /mailto:extensions@foxandmosslab\.co\.uk/);
});

test('App Store listing fits App Store Connect limits', () => {
  for (const [field, max] of Object.entries({ name: 30, subtitle: 30, promotionalText: 170, description: 4000 })) {
    assert.ok(listing[field].length > 0 && listing[field].length <= max, `${field}: ${listing[field].length}/${max}`);
  }
  assert.ok(Buffer.byteLength(listing.keywords) <= 100, `keywords: ${Buffer.byteLength(listing.keywords)}/100 bytes`);
});

test('keywords do not waste space on words already indexed from the name and subtitle', () => {
  const indexed = new Set(`${listing.name} ${listing.subtitle}`.toLowerCase().match(/[a-z]+/g));
  const keywords = listing.keywords.split(',');
  assert.equal(new Set(keywords).size, keywords.length);
  assert.deepEqual(keywords.filter((k) => indexed.has(k) || k !== k.trim()), []);
});

test('privacy policy and support pages exist and are linked from the containing app', () => {
  const swift = read('safari/SiteTint/SiteTint/AppLinks.swift');
  for (const [url, file] of [[listing.privacyPolicyUrl, 'PRIVACY.md'], [listing.supportUrl, 'SUPPORT.md']]) {
    assert.ok(url.endsWith(`/${file}`));
    assert.ok(fs.existsSync(path.join(ROOT, file)));
    assert.ok(swift.includes(url), `AppLinks.swift must link ${url}`);
  }
});

test('shipped code makes no network requests, as the privacy policy states', () => {
  const walk = (dir) =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  for (const file of walk(path.join(ROOT, 'src')).filter((f) => f.endsWith('.js'))) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|sendNativeMessage/, file);
  }
});
