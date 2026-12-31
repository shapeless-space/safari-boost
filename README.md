# SiteTint

**Dark mode, custom colors, and custom CSS for each website, as a Safari extension for macOS.** SiteTint remaps each color by perceived lightness instead of inverting the page, so text stays readable. It also includes extra polish for Amazon.

[Support](./SUPPORT.md) · [Privacy policy](./PRIVACY.md)

---

## Architecture (v2)

SiteTint is structured as a strict, zero-dependency 4-layer DAG enforced by automated architecture tests:

```text
src/foundation/  ──▶  src/domain/  ──▶  src/interpreters/  ──▶  src/apps/
```

- **Tailored Domain Model**: Defined in [GLOSSARY.md](./GLOSSARY.md) (`Boost`, `BoostBook`, `Scope`, `DomainFamily`, `Polarity`, `PaletteSource`, `Tuning`, `Theme`, `ThemeResolution`, `SurfaceDecision`, `SiteProfile`, `RenderPlan`).
- **ADTs & Interpreters over `if/else`**: Core variants are frozen tagged unions dispatched via exhaustive `match()` ([ADR 0001](./docs/adr/0001-adt-plan-and-interpreters.md)).
- **Composition over Inheritance**: Zero classes or inheritance across `src/` — plain frozen values, pure functions, `pipe()`, composable `SiteProfile`s, and factory-built interpreters.
- **Explicit Error Handling**: All fallible operations return explicit `Result<T, E>` (`Ok | Err`) with typed error ADTs ([ADR 0002](./docs/adr/0002-explicit-result-error-handling.md)).
- **Automatic Real-Browser E2E Verification**: Zero-dependency Chrome DevTools Protocol runner verifying real CSS cascades, WCAG computed contrast, `prefers-color-scheme` `Auto` emulation, zero-FOUC `document_start` paint, Popup UI layout/interactions, and Xcode bundle sync ([ADR 0003](./docs/adr/0003-automatic-cdp-e2e-verification.md)).

---

## Quick Start: Sign, Run & Enable in Safari

1. **Open the Xcode project**:
   ```bash
   open "safari/SiteTint/SiteTint.xcodeproj"
   ```
2. **Select your Signing Team (one-time)**:
   - Under **Targets → SiteTint → Signing & Capabilities**, choose your **Team**.
   - Repeat under **Targets → SiteTint Extension → Signing & Capabilities** with the same **Team**.
   - If Xcode reports the bundle identifier is unavailable, replace `app.sitetint.SiteTint` with your own prefix across the repo (`git grep -l app.sitetint`). The extension ID must stay `<app ID>.Extension`.
3. **Build & Run (`⌘R`)** targeting **My Mac**, then click **Quit and Open Safari Settings…**.
4. **Enable in Safari → Settings (`⌘,`) → Extensions**:
   - Check **SiteTint** and allow access on `amazon.com` or **All Websites**.
   - *(For unsigned local builds, enable **Safari → Settings → Advanced → Show features for web developers** and check **Develop → Allow Unsigned Extensions**.)*

**Upgrading from Safari Boost:** Safari treats SiteTint as a new extension, so it starts with no saved sites. Before you remove Safari Boost, open its **Sites** tab and choose **Export JSON**. Then choose **Import JSON** in SiteTint.

---

## Development & Automatic Verification

```bash
# Regenerate all extension PNG icons in src/icons/
npm run icons

# Bundle MV3 scripts into dist/extension/ and sync into safari/ Xcode resources
npm run build

# Run unit, seam, and architecture boundary tests
npm test

# Run automatic real-browser E2E verification (Popup UI, Amazon Search/PDP, Auto media, zero-FOUC, Xcode sync)
npm run verify:e2e

# Also run live website checks (Hacker News + Amazon) and export inspection screenshots to test-artifacts/e2e/
npm run verify:e2e -- --live

# Verify macOS Safari Web Extension compiles cleanly via xcodebuild
npm run verify:xcode

# Run the entire verification pipeline end-to-end
npm run verify:all
```

## Release to the Mac App Store

See [docs/app-store/README.md](./docs/app-store/README.md) for the full steps.

```bash
# Regenerate the App Store screenshots
npm run screenshots

# Archive and upload a signed build
npm run release -- --team ABCDE12345 --upload
```

See [PLAN.md](./PLAN.md) and [docs/adr/](./docs/adr/) for detailed design notes.

## Trademarks

SiteTint is an independent app. It is not affiliated with, sponsored by, or approved by Apple Inc. or Amazon. Safari and Mac are trademarks of Apple Inc., registered in the U.S. and other countries and regions. Amazon is a trademark of Amazon.com, Inc. or its affiliates.
