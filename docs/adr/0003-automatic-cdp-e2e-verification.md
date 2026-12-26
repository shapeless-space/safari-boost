# Build a zero-dependency Chrome DevTools Protocol E2E verification layer

Unit tests over a fake DOM cannot verify real CSS cascade specificity, sprite layering, `mix-blend-mode` compositing, canvas rendering, or layout truncation. Rather than pulling in heavy external test frameworks, we drive a locally installed Chromium/Chrome binary directly over Node's built-in `WebSocket` and CDP (`tests/e2e/cdp-driver.mjs`), backed by a local HTTP fixture server and optional `--live` checks against real websites.

## Consequences
- `npm run verify:e2e` runs deterministically and offline in seconds against realistic Amazon Search, Amazon Product Detail, Article, and Popup UI pages using real browser rendering and `getComputedStyle`.
- `npm run verify:e2e -- --live` additionally verifies real Amazon and Hacker News pages and captures inspection screenshots.
- Keeps the repository strictly zero-dependency while providing true end-to-end visual and behavioral verification on every change.
