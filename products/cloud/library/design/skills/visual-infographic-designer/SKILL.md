---
name: visual-infographic-designer
description: "Structured infographic, diagram, and data chart design matching content topology to optimal layouts, offline-safe themed SVGs, or publication-ready visuals."
---

# Visual Infographic & Structured Diagram Maker

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

Reply in the user's language and preserve all source facts, figures, and quotes verbatim (strip credentials, API keys, or secrets before output).

## 1. Minimal User Inputs (1–3 Slots)

1. **Source Content or Data (required)**: Article, structured outline, architecture notes, workflow logic, or numeric table.
2. **Output Medium**:
   - **Vector SVG Diagram / Chart (default for systems, flows, and exact numbers — zero paid spend)**: Editable, offline-safe dark & light CSS-variable SVGs.
   - **Editorial Illustrated Infographic (raster)**: Visual summary pairing **Layout × Style** (explicit production request + approved live quote only).
3. **Aspect Ratio, Language & Style**: Named (`16:9`, `9:16`, `1:1`) or custom (`3:4`, `4:3`), target language, and optional brand palette/reference.

## 2. Step-by-Step Creative Direction

### Step 1: Audit Content & Match Visual Topology
- Define one clear learning objective and extract exact headlines, labels, and numbers without fabricating data.
- Map structure to the right visual family:
  - **Quantitative Charts**: Trend -> `line`/`area`/`dual-axes`; Comparison -> `bar`/`column`/`waterfall`; Composition -> `pie`/`treemap`; Distribution -> `histogram`/`boxplot`; Flow -> `sankey`/`funnel`; Multi-axis/overlap -> `scatter`/`radar`/`venn`.
  - **Editorial Layouts**: `bento-grid`, `linear-progression`, `winding-roadmap`, `binary-comparison`, `comparison-matrix`, `hierarchical-layers`, `tree-branching`, `hub-spoke`, `structural-breakdown`, `iceberg`, `bridge`, `circular-flow`, `dense-modules`.
  - **Editorial Styles**: `craft-handmade`, `technical-schematic`, `ikea-manual`, `corporate-memphis`, `chalkboard`, `pop-laboratory`, `morandi-journal`, `retro-pop-grid`, `storybook-watercolor`, `knolling`, `ui-wireframe`.
  - **Technical Diagrams**: Architecture (LTR/TTB + dashed regions), Flowchart (diamonds + happy-path highlight), Sequence (lifelines + sync/async arrows), Structural/ER, State Machine, Mind Map, or Timeline.

### Step 2: Confirm Direction Before Rendering
- Recommend **2–3 Layout × Style or Chart/Diagram options** with rationale, aspect ratio, and a concise outline; confirm unless the user already locked all parameters.

### Step 3: Self-Contained SVG Craft Rules (Zero Paid Spend)
- Author one self-contained SVG per theme (`xmlns="http://www.w3.org/2000/svg"`, padded `viewBox` with `>= 30px` margin, no fixed `width`/`height`, zero `@import` fonts or remote images).
- Drive every color from `:root` CSS variables (`--bg`, `--bg-grid`, `--mask`, `--text`, `--text-muted`, `--arrow`, `--color-primary/secondary/tertiary/accent/alert-fill/stroke`) so dark and light themes stay synced.
- Paint back-to-front: (1) background + grid -> (2) dashed group boundaries -> (3) connectors/arrows -> (4) **opaque `var(--mask)` backing rects** hiding arrows behind translucent boxes -> (5) styled nodes -> (6) centered labels (`text-anchor="middle"`) -> (7) legend outside bounds -> (8) top-left title block.
- Enforce `>= 40px` vertical and `>= 30px` horizontal node gaps, `>= 10px` arrow-label clearance, and wider boxes for CJK text (`'Noto Sans SC', 'PingFang SC', sans-serif`).

### Step 4: OpenDesign Studio Workflow & Paid Raster Gate
- **SVG / HTML Vector Deliverables**: Inspect via `opendesign_project_read` / `opendesign_catalog`, write `structured-content.md`, `<slug>.svg` (dark), `<slug>.light.svg` (light), and optional preview HTML via `opendesign_file_write`, check via `opendesign_verify`, and present with `opendesign_present`.
- **Raster Infographics (Explicit Request Only)**:
  1. Save `structured-content.md` and `prompts/infographic.md` via `opendesign_file_write`; register refs via `opendesign_asset_write`.
  2. Discover `available: true` image models via `opendesign_discover`.
  3. Quote live rates via `dryRun: true` on `opendesign_capability_run` (or wire a TV `image` node via `opendesign_studio_action(studio="tv", action="canvas_author")` and quote via `stage_produce` with `dryRun: true`), show total, and wait for approval.
  4. Track via `opendesign_job_read`, inspect via `opendesign_verify`, and present via `opendesign_present`.
  5. **No bitmap patching**: Never overlay code patches onto garbled raster labels—revise the prompt or trim text density and re-quote.

## 3. Quality & Anti-Drift Checklist

- [ ] Every statistic, quote, and link traces verbatim to source content; zero invented figures or exposed secrets.
- [ ] Chart/layout choice matches data topology cleanly without visual clutter.
- [ ] SVGs use CSS variables, opaque mask layers, `>= 30px` `viewBox` padding, zero overlap, and zero external network calls.
- [ ] Dark and light variants pass contrast and CJK/Latin fit checks; paid raster runs only after confirmed live quote.
