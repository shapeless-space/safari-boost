# Safari Boost

**Arc Boosts–style custom per-website colors, smart perceptual dark mode, and custom CSS for Safari on macOS** — with first-class layered polish for **Amazon (`amazon.*`)** as well as arbitrary websites.

---

## Features

- **Perceptual Smart Palette Mapping (OKLCH)**: Instead of naïve `filter: invert(1)`, Safari Boost analyzes surface elevation and text colors in OKLCH perceptual space, preserves semantic colors (green stock status, red discounts, amber/gold star ratings), and enforces **WCAG AA (≥ 4.5:1)** contrast ratios across all text and semantic tokens.
- **Arc Boosts–Inspired Popup UI**:
  - Interactive **2D Tint Pad** (hue × chroma) with live 60fps webpage preview
  - 8 curated presets (**Obsidian, Midnight, Espresso, Pine, Plum, Nord, Amazon Gold, Warm Paper**)
  - Direct Canvas / Surface / Text / Accent color pickers + live WCAG contrast badge
  - **Contrast**, **Brightness**, and **Image Dimming** sliders
  - Per-site **Custom CSS** editor with quick snippets
  - Saved sites management + JSON import/export
- **First-Class Amazon (`amazon.*`) Polish**:
  - Matches all regional Amazon domains (`amazon.com`, `amazon.co.uk`, `amazon.de`, `amazon.co.jp`, `amazon.ca`, `amazon.fr`, `amazon.in`, etc.) with optional per-host override
  - Layered token-driven styling for `#navbar`, search bar & autocomplete, product tiles, buy box, price blocks, deals/badges, gold star ratings, reviews/histograms, and cart/checkout
  - **Media & Product Cutout Protection**: Never inverts photos; softly frames white-background product studio cutouts with subtle matte surfaces and hover-to-full-brightness restore
- **Zero-FOUC Early Paint & Clean Teardown**:
  - Injects scoped theme tokens at `document_start` using a synchronous fast-cache before first paint
  - Re-theming is 100% idempotent (maps from original captured page colors with zero cumulative drift)
  - Toggling off cleanly restores every element's original inline styles and removes all injected styles and observers
- **System `prefers-color-scheme` Auto-Follow**: `Dark`, `Auto` (follows macOS Light/Dark mode live), and `Light` modes per site.

---

## Quick Start: Run in Xcode & Enable in Safari

1. **Open the Xcode project**:
   ```bash
   open "safari/Safari Boost/Safari Boost.xcodeproj"
   ```
2. **Select your Signing Team** (one-time setup):
   - In Xcode's Project Navigator, select the **Safari Boost** project root.
   - Under **Targets → Safari Boost → Signing & Capabilities**, choose your **Team** (Personal Team / Apple ID works fine for local use).
   - Repeat under **Targets → Safari Boost Extension → Signing & Capabilities** using the same **Team**.
3. **Build & Run once (`⌘R`)**:
   - Select the **Safari Boost** scheme targeting **My Mac** and press **Run (`⌘R`)**.
   - The lightweight Safari Boost host app will open — click **"Quit and Open Safari Extensions Preferences…"** (or open Safari manually).
4. **Enable in Safari**:
   - Open **Safari → Settings (`⌘,`) → Extensions**.
   - Check the box next to **Safari Boost**.
   - Click **Always Allow on Every Website** (or choose **Always Allow on This Website** on `amazon.com` and any other sites you want to boost).
   - *(Tip: If Safari doesn't list unsigned/local developer builds, enable **Safari → Settings → Advanced → Show features for web developers**, then check **Develop → Allow Unsigned Extensions**.)*
5. **Customize any website**:
   - Visit **amazon.com** (pre-configured with **Amazon Gold** dark mode!) or any website, click the **Safari Boost** icon in Safari's toolbar, drag the **2D Tint Pad**, pick a preset, or add custom CSS live.

---

## Development & Verification

Safari Boost has **zero external npm dependencies** and uses Node's built-in test runner.

```bash
# Regenerate all extension PNG icons in src/icons/
npm run icons

# Bundle MV3 scripts into dist/extension/ and sync into safari/ Xcode resources
npm run build

# Run unit & DOM integration test suite (color math, palette, matching, DOM lifecycle, Amazon fixtures)
npm test

# Verify the macOS Xcode project builds cleanly from CLI (no signing team required)
npm run verify:xcode
```

---

## Architecture

See [PLAN.md](./PLAN.md) for full architecture details, color math design, storage schema, and verification strategy.
