---
name: virtual-try-on-outfit
description: "Identity-preserving virtual try-on and outfit swap workflow fitting garments and lookbook styling while locking face, physique, pose, and lighting."
---

# Virtual Try-On & Outfit Swap (`virtual-try-on-outfit`)

Respond in the user's language while keeping exact SKU names and brand lettering verbatim. For advice or prompt rewrites, return text only. Media generation requires an explicit production request. Before any paid run—including samples or retries—obtain a live Studio quote (`dryRun: true` or active model rates) for the selected model, settings, and quantity, show the total, and wait for explicit user approval. If a quote is unavailable, stop before spending. Requote before any scope change.

## 1. Production Modes & Minimum Inputs

Pick the narrowest mode that satisfies the brief:

| Mode | Use Case | Default Output |
| --- | --- | --- |
| `in-place-swap` | Swap clothing, shoes, or accessories while locking the person's exact pose, lens, and background | 1–2 matched candidates (`source ratio`) |
| `mirror-selfie-tryon` | Authentic fitting-room or bedroom mirror-selfie UGC try-on showcasing the target garment | 2 candid mirror shots (`3:4` or `9:16`) |
| `editorial-lookbook` | Multi-angle PDP or campaign lookbook showing one locked model across 1–3 target outfits | 3–4 coordinated looks (`3:4` or `4:5`) |

Required inputs: 1 clear person reference (use real-person likeness only when supplied and authorized; otherwise cast a fictional adult archetype) plus 1–3 garment reference photos (or exact fabric/cut description). Ask at most 3 short labeled questions for missing essentials: swap scope (`Garment only` / `Garment + shoes` / `Full outfit + accessories`), mode, and whether to lock original pose and background.

## 2. Four-Asset Lock Specification

Inspect references via `opendesign_project_read` and `opendesign_asset_read` and bind four explicit anchors:

1. **Person Invariants**: facial geometry, eye spacing, nose/lip shape, skin undertone, hair silhouette/color, height and head-to-body ratio, shoulder/waist/hip build, distinguishing marks, and (for `in-place-swap`) exact stance, shoulder tilt, and hand pose.
2. **Original Outfit Delta**: list explicitly what is replaced versus kept (e.g., replace coat and trousers; retain watch, glasses, and sneakers).
3. **Target Garment Spec**: silhouette, neckline/collar, hem length, seams, fasteners, print placement, fabric weight/drape (structured wool, crisp poplin, matte knit, raw denim, fluid silk), and exact brand marks.
4. **Scene & Light Lock**: key-light angle, Kelvin temperature, shadow softness, lens depth, and film grain.

## 3. Garment Physics & Styling Craft

- **Contact & Occlusion**: Seat collars cleanly on clavicle/neck, bunch cuffs naturally at wrists, match waistband tension and tuck behavior, preserve natural hair/hand foreground overlap, and ground footwear soles with crisp floor contact shadows.
- **Lighting Match**: Align lit faces, shadow edges, and ambient color bounce inside folds to the scene's key light so garments never look pasted or flat. Keep subtle rim separation when dark fabrics meet dark backgrounds.
- **Mirror-Selfie Rules (`mirror-selfie-tryon`)**: Frame a believable full-length mirror with a relaxed five-finger phone grip that never blocks the garment focal zone, accurate room reflection depth, and explicit handling of mirrored vs. readable logos.
- **Negative Guardrails**: Forbid face drift, age shift, slimming/height edits, extra fingers, sticker-like fabric paste, altered prints, floating hems, melted collars, plastic skin, or unintended background swaps.

## 4. OpenDesign Kernel v2 Workflow

1. **Read & Bind**: Inspect active workspace assets with `opendesign_project_read` and `opendesign_asset_read` (register new uploads via `opendesign_asset_write`). Never overwrite originals.
2. **Author Graph (Zero Spend)**: Save multi-look specs with `opendesign_file_write` or wire `[Person Ref] + [Garment Ref] -> [Try-On Image]` (and optional `[Catwalk/Turnaround Clip]`) via `opendesign_studio_action(studio="tv", action="canvas_author")`. Validate structure with `opendesign_verify`.
3. **Discover & Quote**: Query reference-capable image/edit models via `opendesign_discover(target="models", modality="image")` (and `modality="video"` only when motion is requested). Present chosen model, resolution, aspect ratio, count, and live Studio / `dryRun: true` total. Wait for explicit approval.
4. **Run, Poll & Present**: Execute approved runs via `opendesign_capability_run` or `opendesign_studio_action(studio="tv", action="stage_produce")`, poll via `opendesign_job_read`, run at most 2 targeted re-quoted repairs if needed, and deliver via `opendesign_present`.

## 5. Pass/Fail QA Checklist

- [ ] Face, skin tone, hair silhouette, and body proportions match the person reference with zero drift.
- [ ] Garment cut, color, texture, hardware, and prints match the target SKU faithfully.
- [ ] Collar, cuffs, waist, hem, and footwear contact shadows sit naturally with true cloth occlusion.
- [ ] Lighting angle, contrast, ambient bounce, and grain match the scene with clean edge separation.
- [ ] Hands show five natural fingers with zero garment clipping, watermarks, or garbled lettering.

## Cost & Approval Gate

- Distinguish advisory planning from an explicit production request: deliver structured plans, specs, or audits first when the user asks for review.
- Before any paid media generation (`opendesign_capability_run`), inspect configured models via `opendesign_discover`, present the current quote (model, count, and estimated units) for explicit user approval, and never hardcode fixed dollar unit prices.
