# Reins console — DESIGN

## Discovery (from WS6 brief — no re-litigating)

- **Artifact:** instrument panel / ops dashboard. Judges see it ~60 s on video; an engineer must
  read the state of a live AI rollout in 3 s.
- **Positioning:** technical, calm, trustworthy. Controlling something live, not selling it.
- **Adjectives:** precise, calm, dense, mechanical, legible.
- **Essence (3 words):** ground-control readout.

## Aesthetic commitment + signature move

Dark-first control room: flat panels, hairline structure, no glow, no gradient, no glass.
**Signature move:** the *traffic split bar* — one segmented gauge (control = neutral, candidate =
cyan) reused in list rows, the detail header and the rollout stepper, so "how much traffic is on
the candidate" is the same visual object everywhere. Numbers are IBM Plex Mono tabular and update
in place without layout shift.

## Typography

- UI: **IBM Plex Sans** (400/500/600). Mono: **IBM Plex Mono** (400/500/600) for every number, id,
  prompt ref, weight and timestamp. Self-hosted via `@fontsource/*`.
- Scale: 1.25 ratio on a 14 px base → 11.2 / 14 / 17.5 / 21.9 / 27.3. Caps/tracked micro-labels
  for section titles. `font-variant-numeric: tabular-nums` on all numeric output.

## Color (OKLCH; meaning only, never decoration)

| Role | Dark | Light |
|---|---|---|
| bg | 0.172 0.008 264 | 0.965 0.004 264 |
| surface | 0.212 0.009 264 | 0.995 0.002 264 |
| surface-2 | 0.252 0.011 264 | 0.93 0.005 264 |
| fg | 0.93 0.005 264 | 0.24 0.01 264 |
| muted | 0.70 0.012 264 | 0.47 0.012 264 |
| border | 0.315 0.011 264 | 0.85 0.006 264 |
| candidate (accent) | 0.79 0.11 196 (cyan) | 0.55 0.10 210 |
| control | neutral 0.62 | neutral 0.52 |
| healthy | 0.77 0.15 160 | 0.55 0.13 160 |
| approaching | 0.82 0.13 90 | 0.60 0.11 85 |
| breached | 0.70 0.19 28 | 0.55 0.18 28 |

Accent is cyan — deliberately outside the indigo/violet AI band and clear of the green/amber/red
semantic band. Semantic hues never encode anything but guardrail state; colour is never the only
signal (labels + icons accompany).

## Tokens / craft rules

- Spacing base 4 px; tight inside groups (8–12), generous between sections (24–32).
- Radius: 6 px panels, 4 px controls. Nothing larger.
- Shadow: none. Elevation is lightness only (`surface` steps over `bg`); structure is 1 px borders.
- Motion: opacity/transform only, ≤ 200 ms ease-out. Breach = colour change + new audit entry, no
  pulse/flash animation. `prefers-reduced-motion` kills all transitions.
- Tables: text left, numbers right in tabular mono, hairline row separators.
- Buttons ranked (primary solid / secondary outline / danger outline-red), not coloured by meaning;
  every interactive element has hover/focus/disabled states and ≥ 24 px targets, visible focus ring.
- Dialogs: native `<dialog>`, keyboard-dismissable, focus-trapped by the browser.

## Anti-slop audit

No Inter/Roboto, no purple/gradient/glass, no emoji, no pulsing dots, no sidebar-template chrome,
no bounce easing. Colour carries guardrail semantics only. Density fits an ops tool, not a landing
page. Checked against `references/slop-checklist.md` categories: typography ✓, colour ✓, motion ✓,
numeric alignment ✓, state matrix ✓.
