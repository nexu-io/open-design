---
name: ecommerce-hero-resize-adapt
description: "Multi-ratio e-commerce hero outpainting and aspect adapter expanding one master SKU visual across 16:9, 4:3, 3:4, 1:1, and 9:16 with layout locks."
---

# E-Commerce Multi-Ratio Outpaint & Aspect-Ratio Adapter (`ecommerce-hero-resize-adapt`)

Respond in the user's language while preserving exact SKU names, dimensions, and packaging text. For layout audits or crop specs, return text only. Media generation requires an explicit production request. Before any paid run—including a single pilot ratio or 5-ratio pack—obtain a live Studio quote (`dryRun: true` or active model rates) for the selected model, target resolution, and ratio count, show the total, and wait for explicit approval. Stop if a quote is unavailable, and requote any scope change.

## 1. Purpose & Minimum Inputs

Expand **one approved master hero visual** cleanly across commercial aspect ratios (`16:9`, `4:3`, `3:4`, `1:1`, `9:16`) using edge-faithful outpainting and channel safe-zone framing—never by stretching the SKU, clipping packaging, or redrawing the product.

- **Required**: 1 high-resolution master hero image (`opendesign_project_read`, `opendesign_asset_read`). If missing, ask for it and stop.
- **Optional (default cleanly)**: Target ratio subset (default: all 5 ratios `16:9`, `4:3`, `3:4`, `1:1`, `9:16`), horizontal banner side (`Right` / `Left` / `Center`, default `Right` so left holds headline/CTA), and copy-free plates vs. editable overlays.

## 2. Five-Ratio Commercial Safe-Zone Matrix

Define subject coordinates and expansion directions before calling any image model:

| Ratio | Channel | SKU Scale & Anchor | Expansion & Safe-Zone Rule |
| --- | --- | --- | --- |
| `16:9` | Desktop hero, web banner, cover | 30–40% width on right or left golden third | Outpaint clean surface across opposite 45% for headline + CTA; keep 8% outer margin |
| `4:3` | Marketplace A+, tablet grid | 45–55% height, centered or slight offset | Extend tabletop, backdrop gradient, and cast shadow horizontally along exact horizon |
| `1:1` | Main SKU card, square social feed | Centered at 65–78% height with even air | Outpaint subtle margin so zero caps, handles, or shadows clip against borders |
| `3:4` | Portrait social card, mobile PDP | Middle-lower 50% vertical band | Extend upper backdrop to clear top 22% headline band and bottom 12% badge strip |
| `9:16` | Reels, TikTok, Stories, splash | Centered inside 22%–72% vertical window | Extend backdrop upward and tabletop downward; keep top 18% (OS UI) and bottom 24% (CTA chrome) clean |

## 3. Immutable SKU & Continuity Rules

1. **Zero SKU Alteration**: Lock original silhouette, proportions, surface finish, packaging spelling, and prop scale. Never squash, stretch, rotate, or regenerate core SKU pixels unless fixing a clipped source edge.
2. **Seam-Free Continuity**: Match key-light vector, cast shadow angle, bokeh gradient, Kelvin warmth, and surface grain across every expanded edge. Forbid seam lines, border halos, tiled repeats, or hallucinated extra units/hands.
3. **Typography Hygiene**: If the master contains baked-in copy that collides with another ratio's safe zone, output clean text-free extended plates first and re-typeset sharp editable HTML/SVG copy via `opendesign_project_write` / `opendesign_file_write`.
4. **Pilot-First Batching**: For large ratio jumps (`1:1 -> 9:16`, `3:4 -> 16:9`) or multi-SKU batches, generate and verify 1 pilot ratio before spending on the remaining ratios.

## 4. OpenDesign Kernel v2 Workflow

1. **Audit Master (Zero Spend)**: Inspect the source asset (`opendesign_project_read`, `opendesign_asset_read`, `opendesign_asset_write`). Record source ratio, SKU bounding box, horizon Y-level, light direction, and text zones.
2. **Plan & Wire Graph**: Write `ratio-adaptation-plan.json` (`opendesign_file_write`) defining anchor coordinates, expansion sides, safe zones, and filenames (`<sku>-16x9.png`, `<sku>-4x3.png`, `<sku>-3x4.png`, `<sku>-1x1.png`, `<sku>-9x16.png`). Optionally lay out `[Master] -> [5 Ratio Nodes]` via `opendesign_studio_action(studio="tv", action="canvas_author")` and validate with `opendesign_verify`.
3. **Discover & Quote**: Call `opendesign_discover(target="models", modality="image")` to pick an outpaint/edit-capable model. Present model ID, resolution, ratio count, and live Studio / `dryRun: true` cost; wait for explicit confirmation.
4. **Run, Verify & Present**: Execute approved runs via `opendesign_capability_run` or `opendesign_studio_action(studio="tv", action="stage_produce")`, poll via `opendesign_job_read`, inspect every export (max 2 targeted retries per ratio), and deliver verified files plus optional safe-zone preview via `opendesign_present`.

## 5. Pass/Fail QA Checklist

- [ ] Core SKU silhouette, proportions, finish, and packaging text match the master image pixel-faithfully across all ratios.
- [ ] Zero visible outpaint seams, border halos, repeated tiling, or color-temperature shifts along expanded edges.
- [ ] Horizon line, perspective vanishing lines, shadow angle, and bokeh falloff stay physically continuous.
- [ ] Zero hallucinated duplicate products, stray props, or smeared typography appear in extended regions.
- [ ] Every ratio preserves its channel UI/headline safe zone (`16:9` copy half, `3:4` top/bottom bands, `9:16` top 18% & bottom 24%).

## Cost & Approval Gate

- Distinguish advisory planning from an explicit production request: deliver structured plans, specs, or audits first when the user asks for review.
- Before any paid media generation (`opendesign_capability_run`), inspect configured models via `opendesign_discover`, present the current quote (model, count, and estimated units) for explicit user approval, and never hardcode fixed dollar unit prices.
