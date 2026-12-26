# Model domain decisions as Algebraic Data Types executed by thin interpreters

We model core decisions (`Scope`, `Polarity`, `PaletteSource`, `ThemeResolution`, `SurfaceDecision`, `RenderPlan`, `RuntimeCommand`, `PopupAction`, `PopupEffect`) as frozen tagged unions dispatched via exhaustive `match()`, rather than imperative `if/else` chains interleaved with DOM and browser side effects.

This separates pure domain computation (`src/domain/`) from effectful execution (`src/interpreters/`), makes invalid states unrepresentable, eliminates silent branch omissions, and allows every domain transition and popup state flow to be tested without browser globals.

## Considered Options
- **Imperative condition trees in content/popup scripts**: Simpler initially, but mixes business decisions with DOM side effects, invites forgotten branches when adding new modes or scopes, and forces heavy mocking to test state transitions.
- **Class hierarchies with method polymorphism**: Introduces inheritance coupling across unrelated concerns (parsing, matching, rendering) and makes serialization across `browser.storage.local` and `runtime.sendMessage` awkward.
