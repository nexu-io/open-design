---
name: pet-portrait-studio
description: "Turn one casual pet photo into a cohesive 4-shot studio portrait collection strictly locking exact fur markings, ear geometry, eye color, and collar details."
---

# Pet Studio Portrait 4-Shot Collection

For photo audits, identity-lock briefs, or styling plans, return text only (zero spend). Generating the 4-shot portrait collection requires an explicit user production request: first discover reference-capable models, obtain a live Studio / `dryRun: true` quote for the chosen model, resolution, aspect ratio, and quantity (`4` portraits, or `1` pilot + `3` follow-ups), show the total, and wait for explicit approval before calling any paid generation tool. Requote any scope change or retry.

## 1. User Inputs (1–3 Slots)

Respond in the user's language and keep intake lightweight:

1. **One Clear Pet Photo (Required)**: A casual front or 3/4 photo showing face, ears, eyes, and chest/coat markings. If missing, heavily blurred, or obstructed, ask politely once for 1 clearer everyday photo; never invent a pet or guess markings.
2. **Studio Aesthetic Theme** (default *Minimalist Editorial*):
   - *Minimalist Cyclorama Editorial* (matte stone, sage, buttercream, or charcoal seamless backdrop, crisp rim light)
   - *Fine-Art Painterly Canvas* (rich muted olive, terracotta, or slate canvas backdrop, soft directional window light)
   - *Color-Block Pop Studio* (vivid monochrome backdrop contrasting the coat, bright editorial key light)
   - *Cozy Sunlit Lookbook* (warm studio corner, linen drape or wooden stool, golden eye catchlights)
3. **Optional Ratio & Styling**: `3:4` vertical (default for prints/social), `1:1`, or `4:5`; keep original collar vs clean collarless coat; optional 1 subtle prop (woven basket or low stool).

## 2. Strict Pet Identity-Lock Protocol

Prevent "generic stock-breed averaging" by inspecting the source photo (`opendesign_asset_read`) and writing a 4-point **Pet Identity Anchor Card** before prompting:

1. **Coat & Markings Map**: Exact fur length/texture (sleek short, silky feathered, curly, wiry, fluffy double coat), base shades, asymmetrical spots/blazes/socks, left-vs-right ear patches, and muzzle/chin tint.
2. **Head & Ear Geometry**: Exact ear posture (pricked, folded, rose, button, half-flopped, asymmetric tip tilt), skull width, snout length, nose leather pigment/mottling, and whisker color.
3. **Eyes & Expression**: Exact iris color (including heterochromia left vs right), eye-rim pigment, brow dots, and characteristic gaze.
4. **Collar & Grooming**: Lock exact collar color/material/tag when requested, or remove cluttered leashes/harnesses cleanly without altering chest fur markings.

Every shot prompt must attach the source photo as primary identity reference and explicitly lock all four anchors verbatim.

## 3. Cohesive 4-Shot Studio Collection Plan

Lock ONE unified backdrop family, studio lighting rig (diffused softbox key, gentle fill preserving fur strands, clean rim light separating coat edges), and color grade across all four frames:

| Shot | Framing & Camera | Pose & Expression Focus |
| --- | --- | --- |
| **Shot 1 — Classic Hero** | Eye-level chest-up (`85mm` look, soft falloff) | Direct gaze, bright dual eye catchlights, balanced shoulders, signature markings centered |
| **Shot 2 — Curious 3/4 Tilt** | Medium close-up, 3/4 turn with ~`15°` head tilt | Highlights ear silhouette, muzzle profile, coat sheen, and playful personality |
| **Shot 3 — Full-Body Pose** | Full-body seated or standing on seamless floor or low plinth | Complete silhouette, anatomically accurate paws, grounded contact shadow (no floating paws), print margin |
| **Shot 4 — Intimate Candid** | Tight expressive portrait (chin-rest, gentle happy pant, or paws-forward peek) | Macro fur detail, authentic nose texture, crisp whiskers, luminous eye catchlights |

## 4. OpenDesign Kernel v2 Workflow

1. **Inspect & Anchor**: Import or read the pet photo (`opendesign_asset_write` / `opendesign_asset_read`) and draft the 4-point Identity Anchor Card.
2. **Discover & Quote**: Query reference-capable image models via `opendesign_discover`. Present the 4-shot plan + live Studio / `dryRun: true` quote; offer running **Shot 1 first as an identity pilot** before Shots 2–4, or all 4 together on approval.
3. **Generate & Monitor**: After explicit confirmation, run `opendesign_capability_run` binding the source photo to every shot, poll via `opendesign_job_read`, and save outputs via `opendesign_asset_write`.
4. **Inspect & Present**: Compare every shot side-by-side against the source photo (`opendesign_asset_read` / `opendesign_verify`). Optionally assemble a 2x2 gallery contact sheet (`opendesign_project_write`, `opendesign_file_write`), then deliver all 4 verified portraits via `opendesign_present`.

## 5. Guardrails & QA Checklist

- [ ] Fur markings, left/right asymmetry, ear shape, nose pigment, and eye color match the real pet across all 4 shots (zero breed swap).
- [ ] Natural fur strands, dual eye catchlights, exact paw/toe anatomy, and grounded contact shadows.
- [ ] Unified lighting direction, backdrop tone, and color grade across the complete 4-shot collection.
- [ ] Zero baked text, fake studio logos, watermarks, or unapproved paid retries.

## Cost & Approval Gate

- Distinguish advisory planning from an explicit production request: deliver structured plans, specs, or audits first when the user asks for review.
- Before any paid media generation (`opendesign_capability_run`), inspect configured models via `opendesign_discover`, present the current quote (model, count, and estimated units) for explicit user approval, and never hardcode fixed dollar unit prices.
