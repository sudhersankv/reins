# Expand.ai — orbital instrumentation

## Overview

A dark developer-tool aesthetic with the drama of an eclipse and the detail of a benchtop instrument. Warm charcoal and off-white do most of the work, with coral light and a trace of deep teal; a saturated coral sign-off breaks the darkness. Closely spaced grotesk headlines sit beside tiny mono markings, annotated interface illustrations and legible demonstrations. The chapters breathe, even when the interfaces and comparison tables get dense.

### Essentials

- Put the promise inside the object: the default marketing opening centers two balanced lines inside a roughly 526px black eclipse on the left, opposite a compact input-to-output schematic. Start with the 80px/0.95 display recipe and size the whole lockup to the disc.
- Make navigation feel like one suspended control: a 930px by 64px dark glass capsule, with 12px mono links and a 28px coral pill at the right. The action inside the eclipse is graphite, not another coral button.
- Treat color like a signal until the sign-off: warm gray fills dominate; coral belongs to the winning number, active control and rim light, while teal stays atmospheric and other hues stay in small emblems or demo annotations. Save the only full-width saturated field for the footer.
- Make capability panels look plotted rather than upholstered: square 1px frames with 2px corner registration marks, 12px gutters and inset 12px media windows. If there is no interface to show, draw a concrete transformation with labeled input and output artifacts.
- Give a result an instrument reading: 48px coral winning figure versus 40px neutral peers, glowing vertical bar, quiet mono scale and a small methods caption. Use a verified measurement and its conditions, or show a clearly labeled illustrative reading rather than inventing proof.
- End at architectural scale: on marketing pages echo the eclipse with a cropped 2400px glowing horizon under a 64px closing line; on every page cross a 40px dithered seam into coral and finish with a near-black custom block-letter name spanning the content width.

## Colors

### Brand

| Name | Value | Token | Roles | Use |
| --- | --- | --- | --- | --- |
| Signal coral | `#ff6542` | `--color-coral` | accent, action, background, text | Selected values and controls, eclipse light and the full footer. |

### Accent

| Name | Value | Token | Roles | Use |
| --- | --- | --- | --- | --- |
| Deep teal haze | `#054d4d` | `--color-teal-haze` | background | Teal at 40% over eclipse black before blur; visible lighting is softer and darker toward the edges. |

### Neutral

| Name | Value | Token | Roles | Use |
| --- | --- | --- | --- | --- |
| Eclipse black | `#030302` | `--color-canvas` | background, surface | Eclipse field, black demo wells and the base hue of navigation glass. |
| Deep charcoal | `#151513` | `--color-recess` | background, surface | Playground, commercial and FAQ bands, methods cards, recessed code and results. |
| Warm charcoal | `#252422` | `--color-chapter` | background, surface | Default long-form marketing chapter and raised instrument shell. |
| Quiet divider | `#2c2c2b` | `--color-faq-rule` | border | Visible white at 10% over deep charcoal; flat accordion rules. |
| Lighter charcoal | `#31302d` | `--color-raised-band` | background | One distinct benefits band, not the default surface. |
| Graphite control | `#353431` | `--color-control` | surface, action, text | Neutral buttons and field fills; ink on off-white plan buttons. |
| Construction rule | `#454442` | `--color-frame` | border | Solid outer frames and registration-grid strokes. |
| Warm gray | `#898580` | `--color-muted` | text, accent | Chapter support, inactive controls, data markings and corner dots. |
| Veiled off-white | `#abaaa9` | `--color-answer` | text | Off-white at 65% over deep charcoal for FAQ answers. |
| Pewter | `#b6b2af` | `--color-secondary` | text, accent | Supporting proof copy and neutral comparison bars. |
| Warm white | `#fbfaf9` | `--color-text` | text, action | Primary dark-field text and light plan-button fill; use the same hue at reduced opacity for supporting text over artwork. |
| White | `#ffffff` | `--color-white` | text, surface | Conversion labels, footer copy and status plate. |

## Typography

- **rinterFont** — Headlines and feature-card propositions. Clean, close-set sans with fairly narrow, open shapes and an even midweight texture. If unavailable, use **Inter**. Use 500 and retain the tight tracking; balance the lockup by width. Font stack: "rinterFont", "Inter", "rinterFont Fallback", sans-serif.
- **geistSansLatin** — Reading text, section tags, instrument numbers and interface controls. Low-contrast modern grotesk, clear at tiny sizes; numbers stay unornamented. If unavailable, use **Geist**. Font stack: "geistSansLatin", "Geist", "geistSans Fallback", sans-serif.
- **geistMonoLatin** — Navigation, commercial actions, footer links, markup, and small instrument labels. Even-width technical lettering, readable rather than decorative. If unavailable, use **Geist Mono**. Font stack: "geistMonoLatin", "Geist Mono", ui-monospace, SFMono-Regular, "Roboto Mono", Menlo, Monaco, "Liberation Mono", "DejaVu Sans Mono", "Courier New", monospace.
- **kalamFont** (only for annotations beside developer demonstrations) — A marginal note or a quick diagnosis in an illustration. Casual handwritten aside, subordinate to the diagram. If unavailable, use **Kalam**. Font stack: "kalamFont", "Kalam", "kalamFont Fallback", cursive.

| Recipe | Font | Weight | Size | Line height | Tracking | Use |
| --- | --- | --- | --- | --- | --- | --- |
| display | rinterFont | 500 | 80px | 0.95 | -0.025em | Two-line opening promise; set within the eclipse lockup. |
| closing-display | rinterFont | 500 | 64px | 1 | -0.025em | Centered horizon call. |
| overview-heading | rinterFont | 500 | 56px | 1.25 | -0.025em | Centered capability overview. |
| chapter-heading | rinterFont | 500 | 48px | 1.05 | -0.025em | Left-aligned capability chapter lead. |
| proof-number | geistSansLatin | 600 | 48px | 1.5 | -0.025em | Winning figure in coral above the bar. |
| section-heading | rinterFont | 500 | 40px | 1 | -0.025em | Default for proof and setup section leads and for the savings question. |
| invitation-heading | rinterFont | 500 | 40px | 1.5 | -0.025em | Centered invitations into try-it and benefits panels. |
| faq-heading | rinterFont | 500 | 40px | 1.05 | -0.025em | Left-rail question index. |
| peer-number | geistSansLatin | 500 | 40px | 1.5 | -0.025em | Neutral reading for comparison. |
| feature-heading | rinterFont | 500 | 32px | 1.1 | -0.025em | Claim beside a product demonstration. |
| hero-support | geistSansLatin | 400 | 24px | 1.375 | normal | Literal explanation under the opening promise; off-white at 80%. |
| reading | geistSansLatin | 500 | 18px | 1.5 | normal | Capability and overview paragraphs. |
| chapter-label | geistSansLatin | 500 | 18px | 1.5 | 0.1em, uppercase | Label beside the illuminated chapter emblem. |
| tile-title | rinterFont | 500 | 18px | 1.5 | -0.025em | Compact capability index claim; wider lead tile uses 28px/1.5 with the same weight and tracking. |
| group-title | geistSansLatin | 600 | 18px | 1.5 | normal | Footer column and proof-method headings. |
| body-small | geistSansLatin | 500 | 15px | 1.5 | normal | Technical notes, concise links, accordion triggers and hero button labels. |
| answer | geistSansLatin | 500 | 15px | 1.625 | normal | Expanded FAQ copy. |
| utility | geistMonoLatin | 500 | 13px | 1.5 | normal | Conversion buttons and footer link lists. |
| nav-link | geistMonoLatin | 500 | 12px | 1.5 | normal | Navigation labels and short file names. |
| caption | geistSansLatin | 500 | 12px | 1.5 | normal | Benchmark sample and test conditions below the plot. |
| tile-copy | geistSansLatin | 500 | 12px | 1.625 | normal | Small supporting paragraph in an index or benefits tile. |
| axis | geistMonoLatin | 500 | 11px | 1.5 | normal | Percent tick labels and short reading orientation cues. |
| faq-label | geistMonoLatin | 500 | 11px | 1.5 | 0.05em, uppercase | Question index kicker, in off-white at half opacity. |
| closing-label | geistSansLatin | 500 | 11px | 1.5 | 0.1em, uppercase | Small line above the closing display, not a capsule. |
| instrument-label | geistMonoLatin | 500 | 10.5px | 1.5 | 0.1em, uppercase | Capability tiles and small benefit labels. |
| micro-label | geistMonoLatin | 500 | 10px | 1.5 | 0.1em, uppercase | Announcement badge and method label. |

### Page-type variants

| Only for | Recipe | Font | Weight | Size | Line height | Tracking | Use |
| --- | --- | --- | --- | --- | --- | --- | --- |
| pricing sections and pages | pricing-title | rinterFont | 500 | 40px | 1.25 | -0.025em | Equal-size white title and gray value line. |
| pricing sections and pages | comparison-title | rinterFont | 400 | 32px | 1.25 | -0.025em | Comparison table lead cell, not plan names. |
| pricing sections and pages | pricing-subhead | rinterFont | 500 | 24px | 1.5 | normal | Tiers and allocation headings. |
| pricing calculators | calculator-number | geistSansLatin | 500 | 24px | 1 | normal | Inputs and result values, with the final outcome accented. |
| pricing sections and pages | plan-title | geistSansLatin | 600 | 18px | 1.25 | normal | Plan names inside the comparison header. |
| annotations beside developer demonstrations | hand-note | kalamFont | 500 | 15px | 1.5 | normal | A handwritten marginal note. |

**Notes:**

- Keep display text at medium weight and −0.025em; let line-height and alignment distinguish the several 40px roles. Reserve stronger weight for a result or utility heading, not the brand promise.
- Keep code and labeling mono but main prose sans. The opening lockup is visually reduced as a group; at desktop the nominal 80px headline reads closer to 52px inside the disc.

## Layout

**Density:** Airy between chapters, compact inside demonstration shells, file headers and aligned tables.

### Spacing

| Value | Use |
| --- | --- |
| 6px | Short icon-label gaps and compact card text steps. |
| 12px | Index gutters, small stacked headings and the opening action pair before lockup scaling. |
| 20px | Capability tile padding and accordion trigger vertical padding. |
| 24px | Navigation side insets, calculator controls, and chart-to-method-caption gap. |
| 32px | Proof card inner padding and chart-to-method-card gap. |
| 40px | Standard desktop side gutters, FAQ column gap and stippled transition depth. |
| 56px | Desktop split hero gap. |
| 64px | Chapter lead grid gap and inner top breathing space in the question section. |
| 144px | Major pricing/FAQ chapter breaks and footer top inset. |
| 160px | Space between capability chapters. |

### Containers and grids

- **Opening split**: max width 1600px · 2 columns · gap 56px · side padding 40px. Left promise and slightly wider right schematic; tracks in a 1 to 1.15 ratio.
- **Chapter frame**: max width 1440px · 2 columns · side padding 40px. Use the full 1360px inner measure for diagrams and indexed content; core feature detail is often half text, half media.
- **Capability index**: max width 1360px · 3 columns · gap 12px · side padding 16px. Two-column lead group and one-column side stack.
- **Measured proof**: max width 1152px · 2 columns · gap 32px. Chart and methods in a 1.7 to 1 ratio.
- **Heading measure**: max width 672px. Centered overview title and short support lines; keep copy much narrower than its grid.
- **Question rail**: max width 1152px · 2 columns · gap 40px · side padding 40px. Left index and right answers at 1 to 1.6; right column about 635px.
- **Footer links**: max width 1440px · 5 columns · gap 40px · side padding 96px. Equal link columns, with other footer rows using the same 1248px inner measure.
- **Plan matrix** (only for pricing sections and pages): max width 1440px · 4 columns · gap 0px · side padding 40px. Feature label column about two sevenths wide, then three matched plan columns.

## Corner radius

| Element | Radius |
| --- | --- |
| Capsules | 9999px (pill) |
| Plan buttons and code wells | 8px |
| Media shells and demo input | 12px |
| Instrument insert | 16px |
| Instrument outer shell | 20px |

## Surfaces and depth

### Shadows

| Name | Value | Use |
| --- | --- | --- |
| Registration frame | `0 0 0 1px #454442` | Thin solid frame around square feature grids, methods sidebars and showcase windows. |
| Instrument glaze | `inset 0 1px 0 rgba(255,255,255,0.08), inset 0 0 0 1px rgba(255,255,255,0.05), 0 1px 3px rgba(0,0,0,0.02), 0 6px 6px rgba(0,0,0,0.02), 0 12px 7px rgba(0,0,0,0.01)` | Inner proof and calculator panels; keep the lit edge more visible than the drop shadow. |

### Surfaces

#### Warm chapter canvas · level 0

**Use:** Default reading surface.

**CSS:** `background-color: #252422`

**Observed:** Broad continuous fields carry the proof and capability chapters.

**Transfer:** Change shade only at a narrative break; do not alternate cards by background hue.

#### Eclipse field · level 0

**Use:** Atmospheric opening and closing call.

**CSS:** `background-color: #030302; overflow: hidden`

**Observed:** Almost-black stage with a darker reading core and a luminous edge.

**Transfer:** Keep the center and far edges dark enough that the illumination describes a shape.

#### Deep utility band · level 0

**Use:** Hands-on, setup, pricing and questions.

**CSS:** `background-color: #151513`

**Observed:** Some stretches use a tiled 100px grain layer at 10% in screen mode.

**Transfer:** Use small soft noise, not visibly repeating or rough paper.

#### Benefits band · level 0

**Use:** One supporting set of compact product propositions.

**CSS:** `background-color: #31302d`

**Observed:** Three square translucent boxes sit within this brighter charcoal plateau.

**Transfer:** Use as a brief tonal lift without changing theme.

#### Instrument shell · level 1

**Use:** Chart or estimator.

**CSS:** `background-color: #252422; padding: 4px; border-radius: 20px; box-shadow: inset 0 1px 0 rgba(255,255,255,0.08), inset 0 0 0 1px rgba(255,255,255,0.06), 0 22px 49px rgba(0,0,0,0.24)`

**Observed:** The inset 16px panel reads as a second bezel; estimator results sit in a darker lower tray.

**Transfer:** Nest close tonal steps rather than outlining the whole card in coral.

#### Media window · level 1

**Use:** A working example or edited product scene.

**CSS:** `background-color: #252422; border-radius: 12px; border: 1px solid rgba(255,255,255,0.086); box-shadow: 0 18px 40px -24px rgba(0,0,0,0.6), inset 0 1px 0 rgba(255,255,255,0.05)`

**Observed:** A small monochrome header can contain file labels, tabs or three window dots; the surrounding chapter grid stays square.

**Transfer:** Use black wells for floating diagrams and charcoal for denser live interfaces.

#### Coral footer field · level 0

**Use:** Full-bleed sign-off.

**CSS:** `background-color: #ff6542; color: #ffffff`

**Observed:** The submerged dark nav remains visible over this field. A lightly whitened rectangular editorial tile sits above the links.

**Transfer:** Keep the band contiguous down to the bottom lettering.

## Components

### Announcement rail

**Use:** One timely update above navigation.

**CSS:** `background-color: #030302; height: 41px; border-bottom: 1px solid rgba(255,255,255,0.08)`

**Text style:** `micro-label` — geistMonoLatin 500 · 10px/1.5 · tracking 0.1em · uppercase

**Observed:** Centered line: small gray capsule with 2px by 8px padding, bright release name, muted explanation and a tiny read arrow.

**Transfer:** Fit the update and its consequence on one desktop line.

### Floating navigation

**Use:** Persistent route selection.

**CSS:** `max-width: 930px; height: 64px; padding: 0px 24px; background-color: rgba(3,3,2,0.8); backdrop-filter: blur(8px); border-radius: 9999px; box-shadow: 0 0 0 1px rgba(251,250,249,0.15)`

**Text style:** `nav-link` — geistMonoLatin 500 · 12px/1.5

**Observed:** Small white mark at left, short links, then an isolated search/keyboard capsule and the Coral conversion pill. It starts below the announcement and remains near the top as the document scrolls.

**States:** Declared: hover on route links lowers opacity to 0.75.

### Coral conversion pill

**Use:** Persistent trial or entry action.

**CSS:** `background-color: #ff6542; background-image: linear-gradient(to top, rgba(0,0,0,0), rgba(255,255,255,0.075)); color: #ffffff; height: 28px; padding: 0px 12px; border-radius: 9999px; box-shadow: inset 0 1px 0 rgba(255,255,255,0.15)`

**Text style:** `utility` — geistMonoLatin 500 · 13px/1.5

**Observed:** Short, centered mono label. A narrow lit top edge gives it a molded finish.

**States:** Declared: focus-visible 1.5px solid warm-white outline with 2px offset; active translate 0 0.

### Icon-stack action

**Use:** Main action within the orbital scenes.

**CSS:** `background-color: #353431; color: #fbfaf9; height: 44px; padding: 0px 20px 0px 6px; gap: 12px; border-radius: 9999px; box-shadow: inset 0 1px 0 rgba(255,255,255,0.1), 0 0 0 1px rgba(255,255,255,0.15)`

**Text style:** `body-small` — geistSansLatin 500 · 15px/1.5

**Observed:** Overlapping off-white icon discs precede the label. The 44px closing action is the unscaled variant; the opening group reduces it to about 28px high.

**States:** Declared: hover changes fill to rgb(43,42,40).

**Transfer:** Use supported integration marks or neutral workflow glyphs with the same overlapping white-disc construction.

### Video pill

**Use:** Secondary action beside the icon-stack action.

**CSS:** `background-color: rgba(255,255,255,0.06); color: #fbfaf9; height: 28px; padding: 0px 20px 0px 16px; gap: 10px; backdrop-filter: blur(8px); border-radius: 9999px; box-shadow: 0 0 0 1px rgba(255,255,255,0.2)`

**Text style:** `body-small` — geistSansLatin 500 · 15px/1.5

**Observed:** Small play triangle at left. Height is the visible opening footprint; scale label and inset with the opening lockup.

**States:** Declared: hover raises fill to white at 12% in oklab.

### Capability index tile

**Use:** Link to a capability chapter.

**CSS:** `background-color: rgba(21,21,19,0.4); padding: 20px; box-shadow: 0 0 0 1px #454442; border-radius: 0px`

**Text style:** `tile-title` — rinterFont 500 · 18px/1.5 · tracking -0.025em

**Observed:** Circular lighted emblem on the left; uppercase instrument label, one-line claim and muted small copy; arrow high at right. Four corner dots sit across the rule.

### Question row

**Use:** One objection and a collapsible answer.

**CSS:** `border-bottom: 1px solid rgba(255,255,255,0.1); min-height: 64px`

**Text style:** `body-small` — geistSansLatin 500 · 15px/1.5

**Observed:** Flat edge-to-edge trigger with 20px vertical padding and a small plus at the far right; it becomes a cross when open. The first answer is shown open, indented only by the layout of the column.

### Proof bar

**Use:** Show one leading result and its peers.

**CSS:** `background-color: #ff6542; background-image: linear-gradient(to top, rgba(0,0,0,0), rgba(255,255,255,0.15)); border-radius: 10px 10px 3px 3px; width: 108px; box-shadow: inset 0 1px 0 rgba(255,255,255,0.4)`

**Text style:** `proof-number` — geistSansLatin 600 · 48px/1.5 · tracking -0.025em

**Observed:** The value floats above the bar; the label sits below the baseline. Neutral peers have a pewter finish and share the grid. A local soft coral bloom singles out the lead bar.

### Footer directory

**Use:** Grouped routes beneath the editorial callout.

**CSS:** `display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 40px`

**Text style:** `utility` — geistMonoLatin 500 · 13px/1.5

**Observed:** White links under sans group titles. Below, a separate utility row pairs a white rectangular status plate and green indicator on the left with dot-separated legal links on the right.

### Demo input

**Only for:** interactive product demonstrations

**Use:** Submit one concrete input within a product stage.

**CSS:** `background-color: #353431; border-radius: 12px; height: 48px; max-width: 540px; padding: 0px 48px 0px 16px; box-shadow: inset 0 1px 0 rgba(255,255,255,0.1), inset 0 0 0 1px rgba(255,255,255,0.06)`

**Observed:** A compact 32px square coral arrow nests in the right end. A small group of example inputs sits below the field rather than in the window chrome.

### Plan action

**Only for:** pricing sections and pages

**Use:** Aligned actions spanning plan header cells.

**CSS:** `background-color: #fbfaf9; background-image: linear-gradient(to top, rgba(0,0,0,0), rgba(53,52,49,0.05)); color: #353431; height: 32px; padding: 0px 10px; border-radius: 8px; width: 100%`

**Text style:** `utility` — geistMonoLatin 500 · 13px/1.5

**Observed:** Free and contact-led plans use the pale version; the recommended middle plan uses coral and white text, with a small inset coral-tinted recommendation tag beside its name.

**States:** Declared: hover on pale version mixes warm white to 90%; focus-visible 1.5px solid warm-white outline with 2px offset; active translate 0 0.

## Imagery and graphics

### Orbital light

**Use:** The opening object and its scaled-up closing counterpart.

**Observed:** An opaque black disc cuts into coral-red edge light and a diffuse teal field, with fine scanlines, grain, incomplete orbital rings and pinpricks. In the close, a huge disc rises from below; only its upper arc is seen, brightest directly under the centered action.

**Transfer:** No 3D assets needed: preserve the lit silhouette, grain and sparse peripheral detail. Keep type in the dark core in the opening and above the rim in the close.

**Build:** On eclipse black, center 897px of teal at 40% with 150px blur behind the 526px disc. Add coral circles of 583px with 150px blur and 526px with 10px blur immediately under the opaque core. Mask 1px concentric ring strokes with a conic fade from white at 3% to an isolated 85% glint and back; add a few 3px white dots with 4px glow. Overlay a 2px repeating texture (1px dark at 85%, 1px clear, blur 0.5px) and restrained noise. For the horizon use a 2400px black circle centered horizontally below the headline, with its crest near the CTA. Light the top rim with 0 -1px white at 85%, 0 -3px 12px coral at 72%, then outer coral at 44% with 80px blur and at 22% with 220px blur; push a broad low-alpha teal halo farther out.

### Input-to-output schematic

**Use:** Opening visual proof opposite the eclipse.

**Observed:** A dark folded-corner document with a tiny legible comparison matrix floats above two graphite output windows. Delicate branching connectors and tiny arrows lead to the windows; file titles, code and short reply bubbles make the contrast concrete. The full cluster occupies roughly half the width, not the background.

**Transfer:** Use one illustrated input artifact and two readable outcomes, with one small meaningful difference highlighted. Plain diagrams with actual sample values work better than a generic dashboard.

**Build:** Draw a 269px by 179px document with a clipped top corner. Center it above two equal dark 12–20px radius windows. Connect from a center node through a thin rounded fork to the two headers; use three subdued window dots and a 12px mono label per header. Mark an output difference with a restrained red/green signal confined to the diagram.

### Framed interface evidence

**Use:** Capability, onboarding and try-it chapters.

**Observed:** Scenes isolate a real task: a light example document with selection outlines beside dark markup, a small status tree, a query with ranked results, or a short code/event view. Some sit in black wells; full-width browser-style demos have charcoal chrome. The wide try-it panel has a ghosted horizontal oval of dots behind its form.

**Transfer:** Compose one readable step and its result; trim unrelated controls but leave the change caused by the interaction visible.

**Build:** For the try-it halo, mask a repeated 1px stipple field to a wide elliptical ring between about 68% and 92% of the panel width. Use off-white below 15% opacity, with a wider blurred edge and a soft falloff toward the central controls.

### Registration and transition graphics

**Use:** Panel corners and chapter seams.

**Observed:** Tiny squared registration marks, low-contrast dashed construction guides and stippled 40px transitions give the page a machined, pixel-textured edge.

**Transfer:** Use them as alignment and transition cues, never as an all-over background mesh.

**Build:** Mark corners with 2px warm-gray squares surrounded by a 2px ring of the host field. For the footer seam, layer repeating offset 1px circular dots on a 4px lattice, driving density from sparse coral on black to mostly coral at the bottom with several stepped mask bands.

### Bottom word sculpture

**Use:** Last visual on either page type.

**Observed:** A near-black, all-caps modular word spans the 1248px inner width on coral and meets the bottom edge; the letters use thick uniform bars, square openings, clipped diagonals and occasional rounded outside corners. This is a separate image-scale mark, not the small header logo blown up.

**Transfer:** Compose the new product name as modular lettering. The minimum version is a custom high-weight geometric silhouette with edited corners and rectangular counters.

**Build:** Draw letters as solid SVG paths on an even cell grid. Use an approximately 1248 by 214 view box, adapting proportions to name length. Use bars about one cell thick with deliberate breaks and clipped corners; align cap tops and baseline, distribute equal optical gaps, and scale to the full inner width with no bottom gutter.

### Icons

**Observed:** Utility arrows, search and disclosure glyphs are generally 12–16px, with 1.5px round strokes in warm white or gray. Product chapter icons are larger (36–56px), with pixel-like white motifs inside colored, double-bezeled discs. Major centered headings often carry a small coral pixel mark above them.

**Transfer:** Draw distinct simple pixel silhouettes for capabilities; place them over a slightly brighter radial center with a subdued rim and a small colored glow. Keep ordinary navigation marks single-stroke and subdued.

## Section recipes

How recurring sections are built.

### First screen: Orbital product opening

**Observed:** Beneath Announcement rail and Floating navigation, use an almost full-screen two-track stage. In the left half, Orbital light fills the background, with grain and faint rings behind a black disc roughly 37% of viewport width, centered lower than the midpoint of the first screen. Center a balanced, two-line, warm-white display within it, then a short two-line literal support and Icon-stack action beside Video pill. The right half is slightly wider: a small centered problem caption above the Input-to-output schematic, whose folded document starts higher than the left headline and whose twin panels end near the disc base. The headline, description, both actions and the main comparison are in the first 900px; the centered customer-logo strip is below.

**Transfer:** Use the orb as the promise's reading field and draw one specific transformation for the neighboring proof. Apply the Orbital light recipe and compensate for the lockup scale so the line measure is about three fifths of the disc. Open commercial pages instead with a centered, small coral emblem and 40px Pricing title/value pair on Deep utility band, with plan headers and the start of the table visible in the first screen.

**Avoid:** A full-width centered H1 over a generic starfield, a large gradient headline, or a detached dashboard that competes with the eclipse.

**Text style:** `display` — rinterFont 500 · 80px/0.95 · tracking -0.025em

### Measured proof spread

**Observed:** A small emblem and centered Section-heading sit above a two-tab selector (24px semibold sans, coral bottom rule on the active tab). Measured proof pairs the Instrument shell with a near-black square methods card. Inside the chart, place a title, one-line metric label, tiny direction cue at right, a common percent grid, Proof bars, and a caption 24px below the data labels.

**Transfer:** Put the conditions and sample size beside or below the visual, not in a tooltip. Keep the case for the metric separate from the metric itself.

**Text style:** `section-heading` — rinterFont 500 · 40px/1 · tracking -0.025em

### Capability overview and chapters

**Observed:** An emblem and centered Overview-heading introduce two successively quieter support lines. The Capability index is three tracks: one large lead across the first two, smaller paired tiles beneath it, and a third-track stack. Individual chapters start left with a colored badge plus Chapter-label, then Chapter-heading and muted support, with a docs arrow parked far right. Feature-heading and body sit beside Media window, sometimes swapping sides; especially dense examples can go full-width.

**Transfer:** Index the capabilities in one compact map, then expand the most persuasive ones into examples. Lead long chapters with outcomes rather than repeating the navigation nouns.

**Text style:** `chapter-heading` — rinterFont 500 · 48px/1.05 · tracking -0.025em

### Benefits and setup

**Observed:** The Benefits band holds a centered Invitation-heading over three 12px-gapped square tiles with small gray disc icons, instrument labels and miniature interface proofs. The setup block moves to Deep utility band; Section-heading and muted paragraph sit left, a tabbed code window sits right. Code wells are 8px radius and darker than the outer frame; tiny copy controls sit inside them.

**Transfer:** Use the brighter band for short differentiators and one supporting artifact per tile. In setup, show the shortest successful task, with technology switches in the chrome instead of extra prose.

**Text style:** `invitation-heading` — rinterFont 500 · 40px/1.5 · tracking -0.025em

### Objection rail

**Observed:** Within Question rail, put coral emblem, FAQ-label and FAQ-heading in the left column. A single vertical stack of Question rows fills the right; body appears immediately below the expanded trigger without a separate card.

**Transfer:** Phrase the questions like genuine uncertainties, starting with the one that changes the buying or adoption decision.

**Text style:** `faq-heading` — rinterFont 500 · 40px/1.05 · tracking -0.025em

### Coral sign-off

**Observed:** A stippled seam crosses into Coral footer field. With 144px of top breathing room, place a small white mark opposite a light-tinted editorial link tile. Footer directory follows; separate its status/legal row and Bottom word sculpture with broad 96px steps. The huge black geometry ends at the page edge.

**Transfer:** Use a real editorial destination and utility links, then sign the page with the new product name. Commercial pages go straight from objections into this sign-off without the Horizon call.

### Try-it stage

**Only for:** interactive product demonstrations

**Observed:** Centered emblem, Invitation-heading and a short support line over a 1360px wide nested window. A tab strip runs across the top; Dim oval stipple sits behind a centered Demo input, prompt and compact four-example row.

**Transfer:** Stage one playable action with a few recognizable sample inputs; use the same stage for an annotated static walkthrough if no live service is available.

**Text style:** `invitation-heading` — rinterFont 500 · 40px/1.5 · tracking -0.025em

### Commercial comparison

**Only for:** pricing sections and pages

**Observed:** Pricing title uses a white line over a muted line of the same size, with a coral pixel emblem above. The square Plan matrix sits roughly 48px below it. Top cells put name and short copy above aligned Plan actions; 52px rows alternate transparent with warm white at 5%, separated by fine dashed vertical tracks. A hatched spacer bridges to two side-by-side detail panels, one tabular and one with a coral-filled slider and paired readouts.

**Transfer:** Let the label column be wider and line up comparable prices and actions. Surface limits and overage conditions in the detailed pair below, not in disconnected cards.

**Text style:** `pricing-title` — rinterFont 500 · 40px/1.25 · tracking -0.025em

### Interactive cost readout

**Only for:** pricing calculators

**Observed:** Centered Section-heading and two-line explanation above a roughly 678px Instrument shell surrounded by quiet vertical grid lines. In the upper tray, volume uses a 24px-high pill track with dot ticks, coral fill, 22px diffuse glow and a white thumb. The selector sits between volume and a two-tone mix slider. Results below are four paired, dashed-separated rows on Deep utility band, muted labels left and bright values right; the final value is coral.

**Transfer:** Ask for a few understandable inputs and show baseline, adjusted value and net effect together. Use hue for the active or final signal only.

**Text style:** `calculator-number` — geistSansLatin 500 · 24px/1

### Horizon call

**Only for:** marketing landing pages

**Observed:** Return to Eclipse field; centered Closing-label and two short Closing-display lines sit above the arc of Orbital light. Center the full-size Icon-stack action at the crest. The big black arc and faint orbit marks are more prominent than any detail below the button.

**Transfer:** Restate the promise in a fresh short line and offer a setup action. Make the rim the last visual beat before the footer, not another detailed product demo.

**Text style:** `closing-display` — rinterFont 500 · 64px/1 · tracking -0.025em

## Page flow

**Storyline:** Short promise → concrete proof or plan comparison → deeper workings and economics → objections → branded sign-off.

### Make a technical product's benefit visible and give a builder a starting point

1. **Promise** — Orbital split with a short promise and a branching example; customer marks below.
2. **Quantified proof** — Tabbed chart with method, neutral comparison set and one coral reading.
3. **Product demonstration** — One try-it task in a full-width window.
4. **Capability chapters** — Compact index, detailed visual examples, benefit triptych and setup with code.
5. **Commercial terms and objections** — Comparison grid and details, then a two-rail question stack.
6. **Closing call** — Glowing horizon and single action, then the coral directory and word sculpture.

**Transfer:** Choose only the explanatory chapters the product warrants; keep proof grounded and maintain the contrast between instrument panels and atmospheric bookends.

### Help a buyer compare entry points and understand the economics

1. **Commercial promise** — Centered icon and two equally sized lines on deep charcoal.
2. **Plan comparison** — Aligned matrix with one recommended option, followed by table-and-slider detail.
3. **Cost modeling** — Centered interactive instrument with a bright result and visible baseline.
4. **Objection handling** — Flat accordion in a narrow right rail.
5. **Sign-off** — Dither seam into the shared coral footer; no separate horizon CTA.

**Transfer:** Put comparable terms on the first screen and use a calculator only for a quantity the buyer can understand and vary.

## Writing

A technically fluent peer: plain about what runs and what comes back, confident enough to be a little cheeky. Strong comparative claims sit beside their conditions or a route to the method.

**Do not copy:** Do not reuse Expand marks, custom word artwork, named features, customer identities, endorsement, prices, benchmark claims or numerical examples as claims for a different product. The examples below show the pattern only; write new copy for the new product.

- **Addressing the reader:** Talk to the reader as you and your, including their team or automation as the actor. Use we for what was tested or built, not for rhetoric.
- **Rhythm:** Short display lines with hard stops, direct support and occasional two-sentence input/output staccato. Dense qualifications move to small copy, not the headline.

| Role | Pattern | Typical length | Examples of the pattern |
| --- | --- | --- | --- |
| Hero headline | Plain imperative about the reader gaining a capability. | 5–8 words | “Let your agent see the web” |
| Support line | Name the interface and list the key verbs. | One sentence | “API to search, fetch and crawl the web.” |
| Capability proposition | A compact benefit with either a vivid analogy or a practical constraint. | 4–9 words | “Instant web data on tap.”<br>“Every fetch becomes an asset you own.” |
| Method label | Name the job of the adjacent technical note. | 2–4 words | “How we measured” |
| Commercial support | Reassurance about the billing unit without sales jargon. | One short line | “Only pay for what you need” |
| Question | Ask the slightly skeptical question a real buyer asks. | 5–12 words | “Do I pay for failed requests?” |
| Action | Simple verb with object or familiar destination. | 2–4 words | “Try API for free”<br>“Contact Us” |

**Words and phrasing to use:** one call; what it returns; without configuration; per request; how we measured; no extra cost when true

**Avoid:** revolutionary; seamlessly empower; unlock boundless potential; unqualified best-in-class

**Rules:**

- Name the input, unit, or artifact. Use workflow nouns and verbs rather than abstract outcomes alone.
- When asserting a gain, pair it with the basis of comparison, conditions and a concrete unit.
- Let chapter labels name the tool and headlines say what it does; avoid restating the label as the headline.
- Use playfulness in a short heading and literal language in the supporting sentence.

## Do's and Don'ts

### Do

- Frame the chapter interiors with 40px desktop gutters and 1px construction rules.
- Place the method card beside the chart; give its explanation a different dark fill from the plot.
- Keep plain utility marks at 12–16px and reserve bezel discs for capabilities.
- Use the 16px insert inside the 20px instrument frame with its 4px lip.
- Align the three 32px plan actions on the same baseline.
- Pair the white directory typography with near-black bottom lettering to give coral two levels of contrast.

### Don't

- Don't give square registration tiles rounded dashboard-card corners.
- Don't use a single heavy white grid for both proof and pricing; chart lines recede and plan divisions are dashed.
- Don't set axis values as large, bright display type; the 11px mono scale is deliberately quiet.
- Don't make every plan button coral or turn the entire recommended column into an orange slab.
- Don't scatter colorful feature badges through prose; attach them to capability names or diagrams.
- Don't make the FAQ a stack of raised boxes; its 1px horizontal rules belong directly on the band.

## Motion and responsive

### Motion

**Observed:**

- Declared hero text reveal is 1s cubic-bezier(0.33,1,0.68,1); the closing pinpricks use a 3.4s ease-in-out loop.
- Declared utility transitions include 0.15s cubic-bezier(.4,0,.2,1); pixel icon animation uses three steps of 0.2s with stepped interpolation.

**Transfer:**

- Reveal the lockup as a related group; keep the orbital silhouette and test result readable at rest. Use sparse sparkle rather than moving the whole field.

**Unknown:**

- Exact sequencing of the comparison and live demo interactions beyond declared values.

### Responsive

**Observed:**

- Breakpoint declarations include 640px, 768px, 1024px and 1280px. The opening declares 44px then 56px then 80px display type; the comparison index declares two columns before three. The desktop plan matrix is hidden below its medium breakpoint.

**Transfer:**

- On narrow screens stack the promise disc before the schematic and keep both outputs readable, even if the two panels must stack. Replace the wide matrix with equivalent plan groups; retain the coral sign-off and scale the SVG lettering with its width.

**Unknown:**

- Narrow-screen composition and runtime transitions are not verified.

## How to use this guide

1. Start from the Essentials and the first-screen recipe; where the guide offers variants, use the default named for a new marketing page.
2. Plan the page before building: map your content onto the section recipes and page flow, then check the plan against the Do's and Don'ts.
3. Build with the tokens and component specs; recreate signature graphics with their build recipes instead of generic decoration, and use the named font substitutes if a font is unavailable.
4. Render the page at desktop and mobile widths, compare it with the Essentials and the Don'ts, and fix the differences before you finish.
