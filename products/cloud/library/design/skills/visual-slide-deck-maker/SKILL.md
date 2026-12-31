---
name: visual-slide-deck-maker
description: "Turn notes, articles, or pitch briefs into cohesive 16:9 visual-first slide decks with narrative headlines, unified style systems, and verified layouts."
---

# Visual-First Pitch & Slide Deck Maker

Decks are built for **reading, pitching, and sharing** — self-explanatory `16:9` slides with one core takeaway per slide, narrative action headlines, and generous whitespace. Outlines, slide specs, prompt sets, and editable HTML/CSS Studio decks require zero paid media spend. Paid raster slide or custom illustration generation requires an explicit request: first discover models, obtain a live Studio / `dryRun: true` quote for exact slide count and resolution, show the total, and wait for confirmation before spending. Requote any scope change.

## 1. User Inputs (1–3 Slots)

Respond in the user's language while preserving brand names, metrics, and technical identifiers:

1. **Source Material (Required)**: Pasted brief, article, pitch notes, or mounted workspace document.
2. **Audience & Slide Count**:
   - `executives` (8–12 slides, minimal density, BLUF)
   - `beginners` (8–15 slides, minimal-to-balanced, visual metaphors)
   - `general` / `intermediate` (10–18 slides, balanced)
   - `experts` (12–25 slides, balanced-to-dense, precise diagrams)
   - *Length heuristic*: `<1,000` words -> 5–10 slides; `1,000–3,000` -> 10–18; `3,000–5,000` -> 15–25; `>5,000` -> 20–30.
3. **Style Preset & Mode**: Editable HTML/Canvas Studio Deck (default for crisp text) or Illustrated Raster Slide Set; optional brand palette or reference images.

## 2. Four-Dimension Visual Style System

Lock one unified visual system across every slide (**Texture x Mood x Typography x Density**) using at most 3–4 coordinated colors:

| Preset | Dimensions (Texture / Mood / Type / Density) | Best For |
| --- | --- | --- |
| `blueprint` | grid + cool + technical + balanced | Architecture, systems, engineering reviews |
| `corporate` | clean + professional + geometric + balanced | Investor pitches, quarterly reviews |
| `minimal` | clean + neutral + geometric + minimal | Executive briefings, keynotes |
| `bold-editorial` | clean + vibrant + editorial + balanced | Product launches, marketing stories |
| `sketch-notes` | organic + warm + handwritten + balanced | Tutorials, onboarding, explainers |
| `dark-atmospheric` | clean + dark + editorial + balanced | Entertainment, gaming, creative decks |
| `editorial-infographic` | clean + cool + editorial + dense | Research reports, SaaS metrics |

### Narrative & Layout Rules

- **Action Headlines**: State conclusions, not topic labels (*"Usage doubled in 6 months"*, never *"Key Statistics"*).
- **One Idea per Slide**: Alternate layouts across consecutive slides (Hero Cover, Split Comparison, Metric Callout, Process Timeline, 2x2 Matrix, Diagram Focus, Meaningful Back Cover).
- **Visual Hierarchy**: Headlines `2–3x` body size, `>= 10%` breathing margin on all edges, zero slide-number clutter unless requested, and zero AI clichés (*"Dive into"*, *"Let's explore"*, *"In conclusion"*).
- **Meaningful Back Cover**: Close with a clear CTA, decision prompt, or core takeaway — never bare *"Thank you"*.
- **Data Traceability**: Every figure traces to the user's source; zero `[TBD]` placeholders or invented numbers.

## 3. OpenDesign Kernel v2 Workflow

1. **Analyze & Confirm Plan**: Inspect workspace files or brand kit (`opendesign_project_read`, `opendesign_catalog`, `opendesign_asset_read`, and mounted workspace reads). Confirm topic, language, preset, density, and slide count in one compact checkpoint before authoring slides.
2. **Author Slide Outline**: Create or open the Design deck project via `opendesign_project_write` (`scenario="deck"`) / `opendesign_project_read`, and write a complete `outline.md` inside the mounted workspace project directory listing `# | Narrative Headline | Layout | Visual Anchor | Exact Copy | Source`.
3. **Produce Slides**:
   - **Track A — Editable Studio Deck (Default)**: Author `16:9` HTML/CSS/SVG slides directly in the mounted Design project directory (reserving `opendesign_file_write` for Motion Studio or local MCP environments that expose it for Design). If select slides need bespoke raster illustrations, discover models (`opendesign_discover`), confirm a live `dryRun: true` quote, run `opendesign_capability_run` + `opendesign_job_read`, and import via `opendesign_asset_write`.
   - **Track B — Illustrated Raster Slides (Explicit Request)**: Save self-contained per-slide prompts (`prompts/NN-slide-slug.md`) in the mounted workspace directory repeating exact hex colors, style grammar, and reference rules (`direct` / `style` / `palette`). Confirm a live `dryRun: true` quote for total slides, then generate in controlled batches via `opendesign_capability_run` + `opendesign_job_read`. Never patch broken raster text with crude overlays — fix the prompt and confirm before regenerating a flawed slide.
4. **Verify & Present**: Inspect `16:9` overflow, margins, contrast, and text clarity in sandbox/browser preview (and run `opendesign_verify` only when targeting studios that register a verifier), then deliver via `opendesign_present`.

## 4. Guardrails & QA Checklist

- [ ] Every slide delivers one clear takeaway with a conclusion-driven headline.
- [ ] All statistics trace to supplied source material; zero placeholders or AI clichés.
- [ ] Consistent 3–4 color palette, typography hierarchy, and >= 10% edge margins throughout.
- [ ] Live quote approved before any paid generation; flawed slides requoted cleanly without bitmap text patching.

## Cost & Approval Gate

- Distinguish advisory planning from an explicit production request: deliver structured plans, specs, or audits first when the user asks for review.
- Before any paid media generation (`opendesign_capability_run`), inspect configured models via `opendesign_discover`, present the current quote (model, count, and estimated units) for explicit user approval, and never hardcode fixed dollar unit prices.
