---
name: miniature-product-world
description: "Miniature product world workflow transforming a product package into a tactile multi-level diorama factory revealed via a fixed-camera half-turn."
---

# Miniature Product World Ad (`miniature-product-world`)

Respond in the user's language while preserving exact brand names and packaging text. For blueprints or prompt drafts, return text only. Media generation requires an explicit production request. Before any paid run—including frame tests or retries—obtain a live Studio quote (`dryRun: true` or active model rates) for the selected model, settings, and quantity, show the total, and wait for explicit approval. Stop if unavailable, and requote any scope change.

## 1. Inputs, Defaults & Sequential Rule

- **Required**: 1 clear product photo `P` (optional extra angles of the same SKU). Never copy colors, brands, or ingredients from prior examples.
- **Defaults**: `3:4` vertical ratio and `5s` clip unless overridden. Lock **one identical aspect ratio** across Start Frame `S`, End Frame `E`, and Video `V`.
- **No Parallelism**: Execute strictly in order: `Inspect P -> Blueprint -> Verify S -> Verify E (P + S) -> Verify V (Start=S, End=E)`.

## 2. Product-to-Factory Blueprint

Inspect `P` (`opendesign_project_read`, `opendesign_asset_read`) and define the 3-level layout (optionally save via `opendesign_file_write`):

| Layer | Specification |
| --- | --- |
| **Package Lock** | Exact silhouette, ratio, cap/pump/seal, primary/accent hues, real finish (glass, matte, crinkle), and legible front label |
| **Top Floor** | Category-true raw-material intake, washing, or sorting (visual craft only; never invent unverified claims) |
| **Middle Floor** | Core processing (pressing, roasting, blending, emulsifying, or assembly) linked by transparent pipes or conveyors |
| **Ground Floor** | Filling, capping/sealing, labeling, QC, and boxing feeding a ground exit aligned to an exterior curved road |
| **World & Fleet** | Tactile clay/3D diorama props in harmonized brand tones, miniature workers, mini SKUs, and branded trucks |

## 3. Three-Stage Creative Direction

### Stage 1 — Intact Front Hero (`S`)
- Bind `P` as sole appearance source. Stand the closed SKU centered and upright from base to cap with clear margin; interior factory stays hidden.
- Render surroundings in tactile clay/3D miniature craft under warm softbox light and shallow depth of field while keeping authentic SKU finish.
- **Pre-lay Fixed Geography**: Establish sky, horizon, terrain, and the curved outbound road at the SKU base so Stage 2 inherits an identical world.

### Stage 2 — 180° Rear Cutaway Factory (`E`)
- Reference both `P` (package lock) and verified `S` (exact camera angle, scale, lighting, and world).
- Depict the exact product rotated 180° around its vertical axis with a neat rear cutaway revealing the 3-level factory strictly inside intact walls, cap, and base. Never mirror the front label onto the back or dismantle the silhouette.
- Join the ground exit cleanly to the curved road from `S`. Place mini branded trucks carrying mini SKUs facing **strictly outbound**.

### Stage 3 — Fixed-Camera Spin Video (`V`)
- Explicitly bind verified `S` as **Start Frame** and verified `E` as **End Frame** (never let a tool auto-assign `E` as start frame).
- **Camera Lock**: 100% locked tripod—zero zoom, pan, tilt, push-in, or cut.
- **Pacing (~40% spin / ~60% factory)**: `0–2.0s` short intact hold then smooth constant-speed 180° in-place vertical spin (cap/label rotate away; zero explosion, melt, dissolve, or road shift; no trucks cross mid-spin) -> `2.0–5.0s` settle on `E`; all three floors run coherently while mini trucks drive **outward only** along the road.
- **Audio**: Diegetic mechanical, processing, packaging, and tiny truck SFX only—no music or speech. Note post-audio via `opendesign_discover(target="models", modality="audio")` if video is silent.

## 4. OpenDesign Kernel v2 Workflow

1. **Author Graph (Zero Spend)**: Read/register assets (`opendesign_project_read`, `opendesign_asset_read`, `opendesign_asset_write`) and wire `[P] -> [S] -> [E] -> [V]` via `opendesign_studio_action(studio="tv", action="canvas_author")`. Validate with `opendesign_verify`.
2. **Discover & Quote**: Call `opendesign_discover(target="models", modality="image" | "video")` to confirm reference-edit and dual-frame video capability (disclose upfront if unavailable). Quote live Studio / `dryRun: true` cost per stage and wait for approval.
3. **Run & Present**: Execute approved runs via `opendesign_capability_run` or `opendesign_studio_action(studio="tv", action="stage_produce")`, poll via `opendesign_job_read`, cap retries at 2 targeted fixes per stage, and deliver via `opendesign_present`.

## 5. Pass/Fail QA Checklist

- [ ] `S` locks SKU shape, material, logo, and closed front while pre-laying the fixed curved road and world.
- [ ] `E` matches `S`'s camera, scale, and world; cutaway stays inside intact walls; order is top-intake -> mid-process -> ground-pack.
- [ ] `V` opens on `S`, completes a fixed-camera 180° spin without cuts or melting, and lands cleanly on `E`.
- [ ] Trucks exit outbound only after rotation settles; workers and machinery run cleanly without clipping or flicker.
- [ ] Aspect ratio matches across `S`, `E`, and `V`; audio (if rendered) uses diegetic SFX only with zero music or voice.

## Cost & Approval Gate

- Distinguish advisory planning from an explicit production request: deliver structured plans, specs, or audits first when the user asks for review.
- Before any paid media generation (`opendesign_capability_run`), inspect configured models via `opendesign_discover`, present the current quote (model, count, and estimated units) for explicit user approval, and never hardcode fixed dollar unit prices.
