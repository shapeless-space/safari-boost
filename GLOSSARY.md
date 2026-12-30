# SiteTint

Per-website visual theming and perceptual dark mode for Safari on macOS, with first-class polish for regional Amazon storefronts.

## Language

### Configuration & Matching

**Boost**:
A user's theming specification for a **Scope**, combining enablement, **Polarity**, **PaletteSource**, **Tuning**, and optional custom CSS.
_Avoid_: SiteConfig, settings, theme config

**BoostBook**:
The persisted collection of **Boost** entries indexed by **Scope**, paired with a global fallback **Boost**.
_Avoid_: StorageState, database, prefs

**Scope**:
A matching target that binds a **Boost** to one exact host, a multi-region **DomainFamily**, a wildcard host pattern, or all websites globally.
_Avoid_: Pattern, rule key, host match

**DomainFamily**:
A curated group of regional storefronts sharing one brand identity, such as `amazon.*` across all regional Amazon TLDs.
_Avoid_: TLD list, brand group

**Polarity**:
Whether a **Boost** renders as dark, light, or follows the host operating system's appearance automatically.
_Avoid_: Mode, scheme, darkFlag

### Palette & Rendering

**PaletteSource**:
The origin of a **Boost**'s base colors: a curated preset, a 2D perceptual tint coordinate, or four explicit user swatches.
_Avoid_: Color input, picker mode

**Tuning**:
Per-**Boost** perceptual adjustments: contrast scale, brightness shift, media dimming, and white product cutout framing.
_Avoid_: Sliders, adjustments, tweaks

**Theme**:
A resolved, contrast-verified set of perceptual color tokens (elevation surfaces, text hierarchy, borders, accents, links, and semantic colors) produced from a **Boost** and OS appearance.
_Avoid_: Palette object, CSS vars

**ThemeResolution**:
The outcome of resolving a **Boost** against the current OS appearance: either an active **Theme** or a suspended passthrough.
_Avoid_: Active state, theme result

**SurfaceDecision**:
The pure verdict for how a single rendered page element's paint should be treated: preserved untouched, left transparent, remapped to a target color, remapped gradient, or softened shadow.
_Avoid_: Style override, DOM mutation

**StateRule**:
A page color rule for an interactive state (hover, focus, active, checked), remapped so that it still overrides an element's resting paint.
_Avoid_: Hover hack, pseudo-class override

**SiteProfile**:
A composable set of site-specific preservation predicates and token-driven polish rules layered on top of generic remapping (such as Amazon).
_Avoid_: Site adapter, hack, override

**RenderPlan**:
A pure, declarative description of what the page renderer must execute: revert all styling, paint early stylesheets before body exists, or paint full stylesheets plus live DOM remapping.
_Avoid_: Apply options, render action
