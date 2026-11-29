# Reins design system — orbital instrumentation

Source of truth: `docs/design/reference-expand-ai.md`. This folder is the code version.

## Use

```ts
import "./design";                          // once, in main.tsx: fonts + tokens.css
import { Panel, InstrumentShell, MediaWindow, ProofBar, MonoLabel, Capsule, Pill, Emblem, Seam } from "./design";
```

All CSS is namespaced: variables `--r-*`, classes `.r-*`. Nothing touches global element styles, so it coexists with `styles.css`.

## Tokens (tokens.css)

| Group | Tokens |
| --- | --- |
| Fields | `--r-canvas` #030302 (hero, black wells) · `--r-recess` #151513 (utility bands, methods, code) · `--r-chapter` #252422 (default chapter, shell) · `--r-raised` #31302d (one benefits band) |
| Lines | `--r-frame` #454442 (construction) · `--r-rule` · `--r-line-soft` / `--r-line` / `--r-line-strong` |
| Ink | `--r-text` warm white · `--r-secondary` pewter · `--r-answer` · `--r-muted` warm gray |
| Signal | `--r-coral` #ff6542 — the winning number, active control, rim light, footer. Nothing else. `--r-teal-haze` atmosphere only. `--r-good` / `--r-warn` / `--r-bad` for status inside diagrams and console signals. |
| Type | `--r-font-display` Inter · `--r-font-sans` Geist · `--r-font-mono` Geist Mono · `--r-font-hand` Kalam (marginal notes only) |
| Space | `--r-s-1..10` = 6 12 20 24 32 40 56 64 144 160 |
| Radius | pill · 8 well · 12 window · 16 insert · 20 shell. Panels are square (0). |
| Depth | `--r-shadow-frame` (1px registration) · `--r-shadow-glaze` (inner panel lit edge) · `--r-shadow-shell` · `--r-shadow-window` |

Type recipe classes: `.r-display` `.r-closing` `.r-overview` `.r-chapter` `.r-section` `.r-feature` `.r-tile-title`
`.r-hero-support` `.r-reading` `.r-body-sm` `.r-answer` `.r-group-title` `.r-caption` `.r-utility` `.r-nav-link`
`.r-axis` `.r-label` `.r-micro` `.r-hand` `.r-proof-number` `.r-peer-number` `.r-num`.
Display text stays weight 500 with −0.025em tracking. Numbers use tabular figures.

Extra classes: `.r-tabs` / `.r-tab[aria-selected]` (coral rule under active, `.r-tabs--sm` mono variant), `.r-code` (8px code well; spans `.k` `.s` `.c`), `.r-focus` (focus ring on any element).

## Primitives (primitives.tsx)

| Component | When |
| --- | --- |
| `Panel` | Square 1px frame with corner registration marks. Tiles, methods cards, diagram cells, table frames. Set `markHost` to the background colour behind it. `solid` = recess fill. Never round. |
| `InstrumentShell` | A chart or a reading (metric comparison, guard verdict). 20px shell → 16px insert, optional darker `tray`. |
| `MediaWindow` | A working example: code, an answer, a product screen. Mono header with dots, `title`, `meta`. `tone="black"` for floating diagrams. |
| `ProofBar` | One coral lead value vs pewter peers. `data=[{value, ratio, label, sub, lead}]`. Put conditions in a caption next to it. |
| `MonoLabel` | Uppercase mono instrument label (`size="micro"` 10px). Section tags, column heads, axis cues. |
| `Capsule` | Pill actions. `coral` = the one conversion action in view · `graphite` = main action in dark scenes (optional `icons` discs) · `ghost` = secondary. `href` renders `<a>`. |
| `Pill` | Non-interactive status chip: `neutral` · `coral` · `good` · `warn`. |
| `Emblem` / `PixelGlyph` | Pixel icon in a lit disc, for capability names only. Glyphs: flag gauge shield hand flask box spark terminal eye. |
| `Seam` | 40px dither transition between fields (default black → coral before the footer). |

## Don't

- Don't round panels, don't outline cards in coral, don't use coral for decoration.
- Don't make axis labels big or bright; 11px mono, muted.
- Don't stack FAQ rows in raised boxes; flat 1px rules on the band.
