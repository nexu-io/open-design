---
name: ppt
description: >-
  Design, author, iterate, verify, and export 16:9 interactive HTML presentation decks (PPT / pitch decks / keynote
  slides with speaker notes and PPTX/PDF export). Use for standalone slide decks or cross-artifact decks derived from
  an existing game, prototype, or brief. Do NOT trigger for interactive web/app UI prototypes (use prototype),
  single-frame promotional posters or store covers (use poster), or motion films (use video).
---

# Presentation & Pitch Deck Production (16:9 HTML Deck)

Create high-craft, executive-ready 16:9 interactive HTML slide decks with structured speaker notes, zero overflow, and clean PPTX/PDF exportability using the active host's file and browser capabilities.

## 1. Core workflow (80% path)

1. **Ground content & facts first (especially cross-artifact or real-market decks):**
   - If the user references an existing Game, Prototype, or document (e.g., "make a pitch deck for the game I just built"), read the referenced project's **summary** (highlights, verified screenshots, version) first.
   - If the summary is missing, stale, or lacks exact details, inspect the read-only mounted source directory directly. Never mutate the referenced source project and never invent unbuilt features.
   - For pure brand, industry, or fundraising decks, honor any stated slide count constraints (e.g., "strictly 10 slides"), target audience, and language (fill unspecified minor fields with tasteful defaults per L1). When web research is available for real companies, products, or market benchmarks, verify real facts rather than fabricating statistics; label illustrative projections honestly.
   - **High-leverage clarification slots (slot dictionary only — trigger rules live in L1):** Only when L1 triggers a clarifying turn, ask at most 2 missing dimensions from: target audience & goal, narrative focus, and visual tone (never re-ask details already stated or in composer options).
2. **Lock visual direction & enforce hard 16:9 craft standards:**
   - **Visual system lock:** Bind the active `DESIGN.md` or brand tokens first. When no brand is supplied, pick ONE coherent visual direction tailored to the brief and bind its tokens in `:root` (OKLch-derived surfaces, 1 dominant ground, 1–2 surfaces, 1 accent used at most twice per slide, at most 2 font families):
     - *Editorial Executive* (neutral paper `oklch(98% 0.004 95)`, ink `oklch(20% 0.018 70)`, serif display + clean sans body, hairline rules, zero drop-shadow clutter) — investor letters, strategy reports, brand narratives.
     - *Modern Keynote Light/Dark* (crisp alabaster or deep obsidian surface, tight display tracking `-0.02em`, cobalt or product signature accent, `tabular-nums`) — product launches, AI/SaaS pitch decks, tech talks.
     - *Consulting Data Precision* (high-contrast clean canvas, crisp data hierarchy, structured grids, signal accents strictly for metrics/deltas) — quarterly business reviews, industry research, SRE postmortems.
     - *Campaign Creative* (bold typographic poster cadence, strong asymmetric 60/40 visual split, full-bleed hero imagery, high-contrast color blocking) — brand co-marketing, consumer launch proposals.
   - **Stage & split-pane safety (`1920×1080`):** Author a single clean `index.html` implementing the standard deck host navigation protocol and per-slide speaker notes. Size slides cleanly for both full-screen and narrow split preview panes using fluid `aspect-ratio: 16 / 9; width: min(100vw, 177.78vh); height: min(100vh, 56.25vw); margin: auto` (or fixed centered scaling)—never wrap a raw `1920px` stage in `display: grid; place-items: center`.
   - **Legibility & whitespace floor (`1920×1080`):** Titles `>= 36px` (cover/section headlines `56–84px`), body copy `>= 24px`, captions/footnotes `>= 18px`, generous whitespace (`>= 30%` breathing room), paired WCAG AA contrast (`>= 4.5:1` body, `>= 3:1` large display/icons), zero orphaned 1–2 character widows on headlines, and zero clipped text or overlapping footers.
   - **Layout rhythm & zero AI-slide clichés (P0 regressions):**
     - Vary slide compositions deliberately across consecutive slides (cinematic hero cover, full-bleed insight statement, asymmetric 60/40 visual split, big-number KPI spotlight, filled data chart, crisp comparison matrix, horizontal roadmap/timeline, clean system architecture diagram, decisive closing CTA)—never repeat the same 3-column bullet card grid on back-to-back slides.
     - Never use default Tailwind purple/indigo gradient washes (`#6366f1`, `#8b5cf6`, purple→blue hero slides), emoji bullets (`✨`, `🚀`, `🎯`, `💡`), colored vertical left-border callout cards, decorative blob/wave SVGs, hollow outline-only charts, or filler copy (`lorem ipsum`, unlabelled fake metrics).
   - Honor hard copy constraints strictly (e.g., exact slide count, no fabricated speaker name/date/fluff headers or footers when forbidden, consistent page numbering).
3. **Embed real visual assets & filled data visuals:**
   - Reuse verified screenshots/covers from referenced projects or generate purposeful key visuals for covers and hero product slides under `./assets/` via relative paths (never external placeholder CDNs or empty gray boxes).
   - Keep text overlays on imagery inside a dark/light scrim or dedicated typographic band with clean inset margins—never floating raw text over busy art. Draw every chart/diagram with filled data encodings, legible axis labels, and `tabular-nums`.
4. **Verify every slide in headless browser before delivery:**
   - Render slides at `1920×1080`, inspect every slide for horizontal or vertical overflow (`scrollWidth`/`scrollHeight` clipping), broken images, console errors, contrast readability, anti-cliché visual variety, filled charts, and speaker-notes completeness. Fix any P0 layout, clipping, or generic visual defect before handoff.
   - When PPTX or PDF export is requested, generate the export artifact cleanly (in sandbox or host export flow) and verify 16:9 ratio, slide count, non-empty pages, and speaker-notes coverage before sharing the download link.
5. **Scoped iteration:**
   - On follow-up edits (theme swap, slide pruning, review comments), edit the existing deck project in place without creating a duplicate project; preserve untouched slides and tokens.

## 2. Conditional style catalog lookup

- When the user explicitly requests a named visual style or publication aesthetic (e.g., Swiss editorial, magazine deck, dark executive, Xiaohongshu tutorial deck), query the read-only **design style catalog** by keyword first and load **only the single best-matching style recipe** to guide palette and typography. Do not browse unrelated catalog items.
- To apply or switch a catalog design system on a deck, pass its ID when creating a new deck, or install `design-system:<id>` server-side directly onto an existing deck project so `DESIGN.md`, `tokens.css`, and the stylesheet link are written in place without copy-pasting raw CSS.

## 3. Hard pre-read triggers for Tier-3 references (20% specialized branches)

Read the matching reference **before authoring** whenever a condition below applies:

| Trigger condition | Mandatory reference to read first |
| --- | --- |
| Authoring a new deck from scratch, deck host protocol, or speaker-notes structure | [Deck Protocol & Narrative](references/deck-protocol.md) |
| Editorial, keynote, or typography-heavy executive pitch deck | [Typography Hierarchy](references/typography-hierarchy.md), [Editorial Typography](references/typography-editorial.md) |
| Custom palette construction, dark-mode theme swap, or rejecting generic AI slide clichés | [Color Craft](references/color.md), [Anti-AI-Slop Standards](references/anti-ai-slop.md) |
| Exporting `.pptx` / `.pdf` / `.png`, or resolving preview annotations | [Export & Iteration](references/export-and-iterate.md) |
