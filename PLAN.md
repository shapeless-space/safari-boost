# SiteTint — v2 Architecture & Verification Plan

SiteTint is a macOS Safari Web Extension bringing Arc Boosts–style per-site perceptual color theming, dark mode, and custom CSS to Safari, with first-class polish for `amazon.*`.

## 1. Layered Architecture & Seams

Strict unidirectional dependency DAG (enforced by automated architecture test):

```text
foundation  ──▶  domain  ──▶  interpreters  ──▶  apps
```

- **`src/foundation/`**: Pure functional core — `Result` (`Ok | Err`), `defineAdt` + exhaustive `match`, `pipe`/`compose`. Imports nothing outside `foundation`.
- **`src/domain/`**: Tailored domain model (see [GLOSSARY.md](./GLOSSARY.md)) — zero DOM, zero browser globals, zero implicit throws:
  - `color.js`: `Color` (`Rgba | Oklch`), `ColorCategory` (`Neutral | Danger | Warning | Success | Info | Accent`), `parseCssColor -> Result`, sRGB ↔ OKLCH gamut-clamped transforms, WCAG 2.1 contrast & `ensureContrast`.
  - `scope.js`: `Scope` (`ExactHost | DomainFamily | Wildcard | Global`), hostname normalization, scope parsing (`Result`) and precedence matching.
  - `boost.js`: `Polarity` (`Dark | Light | Auto`), `PaletteSource` (`Preset | TintPad | CustomSwatches`), `Boost`, `BoostBook`, decoding & resolution (`Result`).
  - `palette.js`: Curated presets, 2D TintPad derivation, `ThemeResolution` (`Active | Suspended`), monotonic OKLCH elevation & WCAG AA–verified semantic tokens.
  - `surface.js`: `SurfaceDecision` (`Preserve | Transparent | RemapSolid | RemapGradient | RemapShadow`), pure per-element paint classification & remapping.
  - `state-rules.js`: Mirrors the page's `:hover`/`:focus`/`:active`/`:checked` color rules as rules that set `--sb-s-*` variables, so the page's own cascade decides which state color wins over the resting paint.
  - `selector-reach.js`: Works out which elements a class or attribute change can recolor, so only those are read and painted again.
  - `site-profile.js`: Composable `SiteProfile` values (`composeProfiles`, `amazonProfile`, `resolveSiteProfile`).
  - `plan.js`: `RenderPlan` (`Revert | PaintEarly | PaintFull`), compiled purely from `ThemeResolution`, `SiteProfile`, `customCss`, and document readiness.
  - `protocol.js`: `RuntimeCommand` (`PreviewBoost | ApplyBoost | ResetBoost | QueryPageStatus`) codec (`Result`).
- **`src/interpreters/`**: Thin effectful interpreters executing pure ADTs against explicit ports (plain object factories — zero class inheritance):
  - `stylesheet.js`: Compiles `Theme` + `SiteProfile` + `customCss` into declarative `StylesheetSpec[]`.
  - `dom-interpreter.js`: Interprets `RenderPlan` and `SurfaceDecision` against a `DomPort`, tracking original inline styles in a `WeakMap` for idempotent re-painting and 100% clean revert.
  - `page-styles.js`: Reads the page's stylesheets through the CSSOM into plain data. It never fetches, so a cross-origin sheet the browser will not let scripts read contributes no state rules. When sheets load, change or leave after painting, it reports which color rules differ, so only the elements they match are read again; an unreadable sheet re-reads the whole page, at a limited rate.
  - `storage-interpreter.js`: Interprets `BoostBook` persistence and `sessionStorage` zero-FOUC fast-cache via `StoragePort`, returning `Result`.
  - `runtime-interpreter.js`: Decodes and dispatches `RuntimeCommand` via exhaustive `match()`.
  - `ports.js`: Composable adapters for real Safari/WebExtension APIs and in-memory test fakes.
- **`src/apps/`**: Thin entrypoints (`content.js`, `background.js`, `popup/state.js` pure reducer + `popup/main.js` effect interpreter).

## 2. Automated Multi-Layer Verification

1. **Architecture & Unit TDD Suite (`npm test`)**: Vertical-slice tests at every module seam (`tests/unit/*.test.js`), plus an import-graph boundary test verifying zero layer leaks and zero class inheritance in `src/`.
2. **Automatic Real-Browser E2E Layer (`npm run verify:e2e`)**: Zero-dependency CDP runner launching headless Chrome/Chromium against a local HTTP fixture server (`amazon-search.html`, `amazon-pdp.html`, `article.html`, and real `popup.html`) asserting real computed WCAG contrast, zero `filter: invert()`, unobstructed search icon, themed dark checkboxes, `mix-blend-mode: multiply` seamless product frames, `prefers-color-scheme` `Auto` media emulation, Popup layout non-truncation/non-clipping, live preset switching, and 100% clean revert. Supports `--live` for live Amazon & Hacker News verification.
3. **macOS Safari Bundle & Xcode Verification (`npm run verify:xcode`, `npm run verify:all`)**: Verifies `safari/` resource sync, `manifest.json` integrity, bundle ID prefix invariant (`app.sitetint.SiteTint` → `app.sitetint.SiteTint.Extension`), and full `xcodebuild` compilation.
