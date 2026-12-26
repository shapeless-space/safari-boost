# AGENTS.md — Safari Boost

## Overview
Safari Boost is a macOS Safari Web Extension providing Arc Boosts–style per-site smart color themes, dark mode, and custom CSS with first-class polish for `amazon.*`.

## Key Commands
- `npm run icons` — Regenerate PNG icon assets in `src/icons/`.
- `npm run build` — Bundle extension scripts into `dist/extension/` and sync into the Xcode project resources (`safari/Safari Boost/Safari Boost Extension/Resources/`).
- `npm test` — Run all unit and DOM integration tests via Node's built-in test runner (`node --test`).
- `npm run verify:xcode` — Verify the macOS Safari Web Extension builds cleanly with `xcodebuild` (unsigned CLI verification).

## Architecture Conventions
- Zero external runtime or build dependencies (pure ES modules in `src/`, bundled via `scripts/build.mjs` into browser-ready IIFE scripts for MV3 compatibility).
- Never use naïve `filter: invert(1)` for theming. All color transformations go through OKLCH perceptual math (`src/core/color.js`), elevation palette derivation (`src/core/palette.js`), and contrast-checked mapping (`src/core/mapper.js`).
- Keep site-specific polish rules (`src/sites/*.js`) driven by `--sb-*` CSS custom properties so every preset and custom tint re-themes the site seamlessly.
- Every DOM mutation performed by `src/content/dom-mapper.js` must record original inline styles in a `WeakMap` and restore them completely on disable/teardown.
- Always run `npm run build && npm test` after modifying extension source files so `safari/` resources stay in sync.
