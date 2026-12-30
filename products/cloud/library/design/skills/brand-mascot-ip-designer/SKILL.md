---
name: brand-mascot-ip-designer
description: "Brand mascot and IP character system crafting distinct trade-rooted silhouettes, unified SVG/illustration pose rigs, expression kits, and web/brand placements."
---

# Brand Mascot & IP Character Kit Designer

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

Reply in the user's language and inherit existing brand tokens whenever a Brandkit or design system is supplied.

## 1. Minimal User Inputs (1–3 Slots)

1. **Brand, Trade & Mascot Job (required)**: What the business builds and what recurring role the mascot fills (e.g., café morning host, dev-tool PR messenger, study guide). Skip inventing a mascot if the brand already has one or the surface requires sober documentary or security focus.
2. **Brand Tokens & Surfaces**: Palette hexes, corner/stroke feel, and placements (web inline SVG, avatar/favicon, sticker pack, packaging/merch IP).
3. **Delivery Mode**:
   - **Vector SVG Rig & Placement Kit (default — zero paid spend)**: Reusable parts sheet, 3–5 poses, simplified `favicon.svg`, and preview.
   - **Rendered 2D/3D IP Pack**: Turnaround, expression sheet, and mockup visuals (explicit production request only).

## 2. Step-by-Step Creative Direction

### Step 1: Trade-Clue Metaphor & Silhouette Lock
- Fuse **one observable clue from the trade** with **one living creature or gesture** (e.g., a pour-over kettle whose spout is a wren's beak and handle is its tail).
- Sketch the outer contour in single ink first. Run the **face-cover test**: hide eyes and mouth—the trade idea must still read cleanly at `32px`.
- Reject soft smiling blobs, generic animals with pasted-on props, or mascots unrelated to the product.

### Step 2: Shape Language, Palette & Lighting
- Pick **one base shape** (rounded wedge, pill, chamfered bean) and derive limbs, ears, tail, and props as scaled echoes on a square construction grid.
- Lock **2–3 brand colors**, giving each **3 tones (base, light, shade)** from one fixed light direction, plus one soft highlight and a grounded contact shadow (wider at rest, smaller mid-air).
- Enforce one edge rule across the kit (either outline-free shapes or a single uniform stroke that survives `32px`).

### Step 3: Readable Face & Pose-from-Weight Rig
- **Face at 48px and 24px**: Cap facial features to ~5 crisp marks, keeping each eye `>= 6%` of body width; compare hero scale beside `48px` and `24px`.
- **Single reusable rig**: Define head, body, markings, feet, and face variants once as named `<g>` / `<symbol>` parts with local `<use>` references and unique page-scoped ID prefixes so inline SVGs never collide.
- **3–5 weight-driven poses** (`pose-wave`, `pose-work`, `pose-celebrate`, `pose-wait`, `pose-rest`): Anchor limbs at joints and shift whole-body weight—lean `5–10°`, squash/stretch `5–15%`, lift a foot, and alter the outer silhouette. Moving one arm on a rigid torso is not a pose.

### Step 4: Placement, Motion & Accessibility Hygiene
- Ground the mascot on real brand surfaces (product bag, status card, floor edge) rather than floating tiny in empty panels. Desktop hero `>= 280px` tall; recurring returns `>= 96px`; simplified silhouette below `32px`.
- Trigger motion only from meaningful state changes (still under `prefers-reduced-motion`; zero perpetual bounce). Keep mascots off checkout/payment flows, destructive dialogs, dense data tables, and repetitive list bullets.
- Add `role="img" aria-label="..."` on meaningful scenes and `aria-hidden="true"` on purely decorative repeats.

### Step 5: OpenDesign Studio Workflow & Cost Gate
- **Vector SVG Kit (Zero Paid Spend)**:
  1. Inspect brand/design files via `opendesign_project_read`, `opendesign_file_read`, or `opendesign_catalog`.
  2. Write `mascot-spec.md`, self-contained `poses.svg` (3–5 `pose-*` groups, zero remote assets, `< 60 KB`), `favicon.svg`, and a light/dark scale-test preview HTML via `opendesign_file_write`.
  3. Validate via `opendesign_verify` and present via `opendesign_present`.
- **Optional Rendered IP / Merch Pack (Explicit Request Only)**:
  1. Call `opendesign_discover` for `available: true` image models; register vector anchors via `opendesign_asset_write`.
  2. Author turnaround/expression nodes via `opendesign_studio_action(studio="tv", action="canvas_author")` (or direct spec for `opendesign_capability_run`), quote live rates with `dryRun: true` (`stage_produce` or `opendesign_capability_run`), show total, and wait for approval.
  3. Track with `opendesign_job_read`, inspect via `opendesign_verify`, and present with `opendesign_present`.

## 3. Quality & Anti-Drift Checklist

- [ ] Trade clue + living gesture reads unmistakably at `32px` with the face covered.
- [ ] All 3–5 poses share one rig, palette, and light direction while changing silhouette and weight.
- [ ] Face holds at `48px` and `24px`; strokes and key openings stay legible on light and dark grounds.
- [ ] Each SVG is self-contained, `< 60 KB`, ID-scoped, ARIA-labeled, and still under reduced motion; zero unsolicited paid runs.
