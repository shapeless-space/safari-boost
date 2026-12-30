#!/usr/bin/env node
/**
 * Archives a signed SiteTint build for the Mac App Store.
 *
 *   npm run release -- --team ABCDE12345            archive and export build/export/SiteTint.pkg
 *   npm run release -- --team ABCDE12345 --upload   archive and upload to App Store Connect
 *
 * Needs an Apple Developer account in Xcode → Settings → Accounts.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT = path.join(ROOT, 'safari', 'SiteTint', 'SiteTint.xcodeproj');
const OUT = path.join(ROOT, 'build');
const ARCHIVE = path.join(OUT, 'SiteTint.xcarchive');
const EXPORT_OPTIONS = path.join(OUT, 'ExportOptions.plist');

function fail(message) {
  console.error(`✖ ${message}`);
  process.exit(1);
}

function run(command, args) {
  console.log(`\n▶ ${command} ${args.slice(0, 3).join(' ')}`);
  const { status } = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit' });
  if (status !== 0) fail(`${command} failed (exit ${status}).`);
}

const { values } = parseArgs({ options: { team: { type: 'string' }, upload: { type: 'boolean', default: false } } });
if (!/^[A-Z0-9]{10}$/.test(values.team || '')) {
  fail('Pass your 10-character Team ID: npm run release -- --team ABCDE12345\n  Find it at https://developer.apple.com/account under Membership details.');
}

run('npm', ['run', 'build']);
const dirty = spawnSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
if (dirty) fail(`Commit your changes first, so the release matches a commit:\n${dirty}`);
run('npm', ['test']);

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(
  EXPORT_OPTIONS,
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>method</key>
	<string>app-store-connect</string>
	<key>destination</key>
	<string>${values.upload ? 'upload' : 'export'}</string>
	<key>signingStyle</key>
	<string>automatic</string>
	<key>teamID</key>
	<string>${values.team}</string>
</dict>
</plist>
`
);

run('xcodebuild', [
  'archive',
  '-project', PROJECT,
  '-scheme', 'SiteTint',
  '-configuration', 'Release',
  '-destination', 'generic/platform=macOS',
  '-archivePath', ARCHIVE,
  '-allowProvisioningUpdates',
  '-quiet',
  `DEVELOPMENT_TEAM=${values.team}`,
]);
run('xcodebuild', [
  '-exportArchive',
  '-archivePath', ARCHIVE,
  '-exportOptionsPlist', EXPORT_OPTIONS,
  '-exportPath', path.join(OUT, 'export'),
  '-allowProvisioningUpdates',
]);

console.log(values.upload ? '\n✔ Uploaded. The build appears in App Store Connect after processing.' : '\n✔ Exported to build/export/');
