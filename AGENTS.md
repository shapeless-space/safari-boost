# AGENTS.md — SiteTint

## Overview
SiteTint is a macOS Safari Web Extension providing Arc Boosts–style per-site perceptual color theming, dark mode, and custom CSS with first-class polish for `amazon.*`. See [GLOSSARY.md](./GLOSSARY.md) for canonical domain terms and [docs/adr/](./docs/adr/) for key architectural decisions.

## Key Commands
- `npm run icons` — Regenerate PNG icons in `src/icons/` and the macOS app icon set.
- `npm run build` — Bundle ES modules into `dist/extension/` and sync into `safari/SiteTint/SiteTint Extension/Resources/`.
- `npm test` — Run all unit, architecture, and seam integration tests (`node --test tests/unit/*.test.js`).
- `npm run verify:e2e` — Run automated real-browser CDP E2E tests (Popup UI, Amazon Search/PDP, Article, `Auto` media emulation, macOS bundle sync). Pass `-- --live` to also verify live Amazon & Hacker News.
- `npm run verify:xcode` — Verify the macOS Safari Web Extension builds cleanly with `xcodebuild`.
- `npm run verify:all` — Run `build`, `test`, `verify:e2e`, and `verify:xcode` end-to-end.
- `npm run screenshots` — Regenerate App Store screenshots in `docs/app-store/screenshots/` from the built extension.
- `npm run release -- --team <TEAM_ID> [--upload]` — Archive a signed Mac App Store build. See [docs/app-store/README.md](./docs/app-store/README.md).

## Architecture Conventions
- **Strict 4-layer DAG**: `src/foundation/` → `src/domain/` → `src/interpreters/` → `src/apps/`. Never import upward or leak DOM/browser globals into `foundation/` or `domain/`.
- **ADTs & Interpreters over `if/else`**: Model domain variants with `defineAdt` and dispatch with exhaustive `match()`.
- **Composition over inheritance**: Use plain frozen values, pure functions, `pipe()`, and factory functions — no `class ... extends ...`.
- **Explicit error handling**: Return `Result` (`Ok` / `Err`) with typed error codes from all fallible operations. Avoid implicit throws and silent `catch {}` blocks.
- **TDD at seams**: Write failing tests against public module interfaces before implementation, working in vertical slices.
- **Never use `filter: invert(1)`**: All color remapping uses OKLCH perceptual math with WCAG AA contrast guarantees.
- Always run `npm run build && npm test && npm run verify:e2e` after modifying extension source files.
