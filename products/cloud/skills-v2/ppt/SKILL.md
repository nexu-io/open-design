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

1. **Ground content first (especially cross-artifact decks):**
   - If the user references an existing Game, Prototype, or document (e.g., "make a pitch deck for the game I just built"), read the referenced project's **summary** (highlights, verified screenshots, version) first.
   - If the summary is missing, stale, or lacks exact details, inspect the read-only mounted source directory directly. Never mutate the referenced source project and never invent unbuilt features.
   - For pure brand/topic decks, honor any stated slide count constraints (e.g., "strictly 10 slides"), target audience, and language (fill unspecified minor fields with tasteful defaults per L1).
   - Before outlining slides, fact-check real products, brands, specs, industry benchmarks or current events with built-in web search. Use short entity queries, at most 2 calls per turn. Stop on sufficient evidence, error or unavailability. No bash crawling. Cite returned sources for claims and numbers. Make 0 calls for fictional briefs, forbidden web access or missing tools.
   - **High-leverage clarification slots (slot dictionary only — trigger rules live in L1):** Only when L1 triggers a clarifying turn, ask at most 2 missing dimensions from: target audience & goal, narrative focus, and visual tone (never re-ask details already stated or in composer options).
2. **Design architecture & visual restraint:**
   - Author a single clean `index.html` (`1920×1080` 16:9 stage) implementing the standard deck host navigation protocol and per-slide speaker notes.
   - Establish one cohesive visual system: 1 dominant ground, 1–2 surface tones, 1 brand accent, at most 2 font families, generous whitespace, and zero template cliché cards.
   - Vary slide layouts by information relationship (hero cover, problem/insight split, 3-column comparison, data/metric spotlight, visual showcase, roadmap, closing CTA)—never repeat the same bullet box across consecutive slides.
   - Honor hard copy constraints strictly (e.g., exact slide count, no fabricated speaker name/date/fluff headers or footers when forbidden, consistent page numbering).
3. **Embed real visual assets:**
   - Reuse user-uploaded assets and verified screenshots/covers from referenced projects first without overwriting originals; build charts, diagrams, and icons with clean SVG/CSS. If the user forbids web/network search, run **zero** web or stock image search/import calls—note the offline restriction and reuse or request uploads.
   - When the session includes built-in image search and project image import tools: search named landmarks, real brand products, and real people with `scene="specific"` (**never** fake specific real subjects with AI generation or unrelated stock) and generic photography with `scene="general"` (`<=10` slots per batch). Inspect `#1..#N` preview thumbnails and license metadata before importing to confirm subject match, no watermarks, and `verified_free`/`verified_attribution` (or verifiable official public source); skip `restricted`, missing-source, or unverifiable `unknown` items and never blind-pick `#1`.
   - Reference **only** imported project-relative `assets/stock/...` (or generated `./assets/...`) paths—never hotlink external URLs on download failure. Preserve `assets/stock/credits.json` without cluttering slide footers with photographer credits, list source page + author in the final reply when `attribution_required` is true, and cap per-slot retries at **2** before recording exhausted slots and disclosing missing slots honestly without blocking sibling slides. Reserve multimodal image generation for original fictional visuals under the turn's media policy, and never leave broken `<img>` tags or undisclosed gray boxes.
4. **Verify every slide in headless browser before delivery:**
   - Render slides at `1920×1080` and verify responsive deck preview stages at desktop `1280×768` and mobile `390×844`: inspect every slide for horizontal or vertical overflow (`scrollWidth`/`scrollHeight` clipping), broken images (`naturalWidth > 0`), console errors, contrast readability, and speaker-notes completeness.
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
