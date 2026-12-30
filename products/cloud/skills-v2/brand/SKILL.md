---
name: brand
description: >-
  Extract a brand identity from a live website, screenshots, or existing project, and enforce unified brand colors,
  typography, tone, and visual tokens across multi-artifact creation (such as Game to PPT/Poster/Video or Website to
  Logo/Voiceover). Do NOT trigger for standalone single-deliverable requests that already have a clear theme and need
  no brand extraction or cross-artifact kit.
---

# Brand Extraction & Cross-Artifact Brand Consistency

Measure real visual identity tokens from reference websites or existing artifacts, author a compact reusable Brand Kit, and keep multi-deliverable campaigns visually and verbally unified.

## 1. Core workflow (80% path)

1. **Extract from truth, never guess from memory:**
   - When given a live URL, screenshots, or an existing Game/Prototype, measure actual rendered colors, font families, spacing, contrast, and voice directly from the source. If an anti-bot or login wall blocks a live URL, pause and ask the user rather than guessing.
   - Never mutate the referenced source project while extracting its brand tokens.
2. **Lock a compact 6-field Brand Spec (never regress to generic Inter + Tailwind indigo):**
   - Official name & slogan (exact CJK & Latin spelling)
   - Six semantic color tokens in `oklch()` (`--bg`, `--surface`, `--fg`, `--muted`, `--border`, `--accent`, plus paired hover/focus foreground-background contrast checked to WCAG AA `>= 4.5:1` text / `>= 3:1` icons)
   - Typography pairing (distinct display/headline + readable body + monospace/`tabular-nums`)
   - 3–5 concrete visual motif rules (surface texture, grid/stroke weight, radius discipline, lighting/mood)
   - Brand voice (3 adjectives + explicit anti-patterns to ban)
   - Canonical visual anchors (hero cover/logo/screenshot references)
3. **Propagate consistently across deliverables:**
   - Apply identical hex tokens, typography feel, and naming across every downstream artifact (website/prototype, pitch PPT, standalone poster/logo PNG, motion promo video, voiceover audio) while honoring each deliverable's native craft standards.
   - Verify no drifted palette hexes, misspelled brand names, or conflicting styles appear across sibling deliverables before handoff.

## 2. Hard pre-read triggers for Tier-3 references (20% specialized branches)

Read the matching reference **before authoring** whenever a condition below applies:

| Trigger condition | Mandatory reference to read first |
| --- | --- |
| Extracting a complete Brand Kit from a live website or browser measurement | [Brand Extraction Methodology](references/brand-extraction.md) |
| Propagating brand tokens across multi-artifact bundles (Game/Web → PPT + Poster + Video + Audio) | [Cross-Artifact Brand Consistency](references/brand-consistency.md) |
| Building an accessible custom color system or display/body typography hierarchy | [Color Craft](references/color.md), [Typography Craft](references/typography.md) |
