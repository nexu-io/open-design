---
name: giant-product-surreal-ad
description: "FOOH giant-product surreal ad workflow turning reference products into monumental urban installations or spray-paint reveals with credible scale."
---

# Giant Product FOOH Surreal Ad (`giant-product-surreal-ad`)

Respond in the user's language while keeping exact brand and packaging text verbatim. For concept plans or prompt drafts, return text only. Media generation requires an explicit production request. Before any paid run—including hero tests, variations, or video passes—obtain a live Studio quote (`dryRun: true` or active model rates) for the selected model, settings, and quantity, show the total, and wait for explicit approval. Stop if unavailable, and requote any scope change.

## 1. Surreal Commercial Tracks

Run only the requested track (never generate video if only a static poster was requested):

| Track | Concept | Default Output |
| --- | --- | --- |
| **Track A: Monumental FOOH** | Place a faithful SKU at architectural scale in a real urban, retail, or natural scene anchored by people, vehicles, or buildings | 2 hero stills (`4:5` or `9:16`) -> optional 5s clip |
| **Track B: Spray-Paint Reveal** | Lock a studio set, turn only the SKU into a transparent outline sketch, then animate a hand spray-painting it into the finished SKU | Hero Still -> Line-Art Still -> 5s Spray Video |

Required input: 1 clear product photo (`opendesign_project_read`, `opendesign_asset_read`). Request one first if missing.

## 2. Product Identity Lock

Lock from the reference photo:
- Outer silhouette and exact height-to-width-to-depth proportions.
- Primary/accent hues, material finish (glass, matte lacquer, brushed metal, embossed carton), and hardware (pump, cap, tab, seams, ports).
- Verbatim logo and label placement; never redesign the SKU or hallucinate micro-text.

## 3. Creative Direction by Track

### Track A — Monumental FOOH Installation
1. **Explicit Scale Anchor**: State concrete physical scale instead of "giant": `human-scale` (1.8–2.5 m pop-up), `monumental` (3–8 m plaza sculpture), `building-scale` (10–30 m beside storefronts, buses, and crowds), or `landmark-scale` (skyline icon with atmospheric depth). Specify spatial ratios (e.g., "six times the height of an adult standing two meters in front of the base").
2. **Physical Grounding**: Lock base contact shadows, ambient occlusion, vanishing lines, unified sun/sky lighting across people and product, and authentic environmental reflections on glossy or metallic surfaces.
3. **Single-Move Video (Post-Approval Only)**: Start exclusively from the approved hero still. Pick **one** trajectory—low-angle push-in, 30° orbital arc, vertical tilt reveal, or drone pullback. Keep the giant SKU rigid (no breathing, melting, or floating) while allowing subtle ambient life (pedestrians, swaying foliage, clouds, shifting speculars).

### Track B — Line-Art Spray-Paint Reveal (Sequential Chain)
1. **Stage 1 (Finished Hero Still)**: Build a cohesive studio scene (backdrop gradient, sculptural plinth, 2–3 category props, studio lighting) harmonized to the SKU palette.
2. **Stage 2 (Transparent Line-Art Still)**: Reference Stage 1 directly. Keep 100% of background, plinth, props, and light unchanged; replace **only** the SKU with clean monochrome single-line outlines (white on dark/rich sets; black on bright sets), fully transparent inside with no fill or cast shadow so rear props stay visible.
3. **Stage 3 (5s Locked-Camera Spray Reveal)**: Bind Stage 2 as Start Frame and Stage 1 as End Frame on a fixed tripod: `0–1.0s` hold crisp outline -> `1.0–2.5s` real hand sprays **primary-color** mist filling the main body with true texture -> `2.5–4.0s` hand swaps to **accent-color** can coating cap/trim while sharp lettering emerges -> `4.0–5.0s` mist clears into exact Stage 1 hero; light aerosol hiss SFX only, zero prop occlusion.

## 4. OpenDesign Kernel v2 Workflow

1. **Author Graph (Zero Spend)**: Read/register assets (`opendesign_project_read`, `opendesign_asset_read`, `opendesign_asset_write`) and wire a non-destructive DAG via `opendesign_studio_action(studio="tv", action="canvas_author")`. Validate with `opendesign_verify`.
2. **Discover & Quote**: Call `opendesign_discover(target="models", modality="image" | "video")`. Quote live Studio / `dryRun: true` cost for stills first and wait for approval; quote video separately only after hero-still sign-off.
3. **Run & Present**: Execute approved steps via `opendesign_capability_run` or `opendesign_studio_action(studio="tv", action="stage_produce")`, poll with `opendesign_job_read`, inspect outputs, and deliver via `opendesign_present`.

## 5. Pass/Fail QA Checklist

- [ ] SKU silhouette, finish, structural hardware, and readable brand marks match the source photo 100%.
- [ ] Track A: scale contrast reads immediately; ground contact, shadows, perspective, and reflections match real photography.
- [ ] Track B: backdrop, plinth, props, and light stay 100% invariant across all 3 stages; spray hues match real SKU colors.
- [ ] Video holds one smooth move with zero cuts, melting edges, floating drift, deformed hands, or watermarks.

## Cost & Approval Gate

- Distinguish advisory planning from an explicit production request: deliver structured plans, specs, or audits first when the user asks for review.
- Before any paid media generation (`opendesign_capability_run`), inspect configured models via `opendesign_discover`, present the current quote (model, count, and estimated units) for explicit user approval, and never hardcode fixed dollar unit prices.
