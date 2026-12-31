---
name: brand-tvc-commercial-film
description: "Luxury brand TVC commercial film workflow directing 15s to 30s multi-shot storyboards, lighting grammar, hero packshots, and sound-synced edits."
---

# Luxury Brand TVC Commercial Film (`brand-tvc-commercial-film`)

Respond in the user's language while preserving exact brand marks, product names, and approved taglines verbatim. For treatments, shotlists, or script notes, return text only. Media generation requires an explicit production request. Before any paid run—including keyframe pilots, motion clips, or audio stems—obtain a live Studio quote (`dryRun: true` or active model rates) for the selected model, settings, and quantity, show the total, and wait for explicit approval. Stop if a quote is unavailable, and requote any scope change.

## 1. Minimum Brief Intake

Ask at most 3 concise labeled questions only for missing essentials:
- **Brand & SKU Assets**: 1–3 clear product photos (required for SKU lock) plus optional logo SVG/PNG or Brand Kit (`opendesign_project_read`, `opendesign_asset_read`).
- **Length & Ratio**: `15s` social-hero cut (5–6 shots) or `30s` flagship TVC (8–10 shots); `16:9` widescreen cinema or `9:16` vertical luxury flagship.
- **Visual World & Copy**: Archetype (`Obsidian Chiaroscuro` / `Alabaster Daylight` / `Architectural Brutalism` / `Botanical Dew`) and verbatim tagline/VO copy (never fabricate claims, awards, or stats).

## 2. Five-Act Luxury TVC Architecture

Direct escalating sensory desire rather than flat feature lists:

| Act | 15s Cut | 30s Cut | Directing Objective |
| --- | --- | --- | --- |
| **1. Sensory Hook** | `0–2.5s` | `0–4s` | Macro texture, caustic light sweep, droplet, or silhouette hooking attention before full reveal |
| **2. World & Ritual** | `2.5–6s` | `4–11s` | Tactile human gesture or architectural scale establishing status, time of day, and mood |
| **3. Hero Reveal** | `6–10s` | `11–18s` | Sculptural SKU breaking into key light via one unhurried lens glide showing exact finish |
| **4. Signature Climax** | `10–12.5s` | `18–24s` | Iconic physical moment (liquid crest, precision mechanism, silk billow, refraction) proving craft |
| **5. Packshot Lockup** | `12.5–15s` | `24–30s` | Centered hero packshot on a clean architectural plinth with negative space and >=2.0s hold |

## 3. Optical, Lighting & Sound Grammar Bible

Write a shared visual bible (`opendesign_file_write` -> `tvc-look-bible.md`) before generating stills so every cut shares one camera package:
- **Color & Contrast Lock**: Lock a `60/30/10` palette (dominant environment tone, architectural secondary, single metallic/chromatic accent), key-to-fill ratio (`4:1` rim-lit obsidian vs. `2:1` warm alabaster), and Kelvin temperature (`3200K` tungsten vs. `5600K` gallery daylight).
- **Lens & Camera Discipline**: Assign `85mm–100mm` macro to Acts 1 & 4 and `35mm–50mm` prime to Acts 2 & 5. Enforce **one smooth camera path per shot** (slow dolly-in, gentle 20° orbit, vertical tilt, or locked macro); never stack conflicting pan + zoom + spin moves in one clip.
- **Clean Typography Separation**: Never ask video models to bake small taglines or legal copy. Leave intentional negative space in Act 5 and composite crisp vector/HTML end-card lockups via OpenDesign Studio (`opendesign_project_write` / `opendesign_file_write`).
- **Two-Layer Audio Plan**: Pair tactile foley SFX (glass resonance, fabric sweep, mist burst, room tone) with one restrained score cue aligned to cut points; keep optional voiceover strictly verbatim.

## 4. OpenDesign Kernel v2 Pipeline

1. **Treatment & Storyboard Graph (Zero Spend)**: Read workspace assets (`opendesign_project_read`, `opendesign_asset_read`, `opendesign_catalog`), register uploads (`opendesign_asset_write`), save `tvc-treatment.md` (`opendesign_file_write`), and author the DAG (`[SKU Ref] + [Style Anchor] -> [Keyframes] -> [Video Clips] -> [Audio] -> [Assembly]`) via `opendesign_studio_action(studio="tv", action="canvas_author")`. Validate with `opendesign_verify`.
2. **Staged Discovery & Quotes**: Call `opendesign_discover(target="models", modality="image" | "video" | "audio")`. Quote live Studio / `dryRun: true` cost **per stage** (Keyframes -> Motion -> Audio) and pause for explicit confirmation before each paid stage.
3. **Keyframe Gate Before Video**: Produce and inspect all keyframes via `opendesign_capability_run` or `opendesign_studio_action(studio="tv", action="stage_produce")` (polling via `opendesign_job_read`). Confirm SKU lock and lighting continuity before approving video spend.
4. **Motion, Audio & Delivery**: Generate approved clips and audio stems, verify cut continuity and end-card legibility, and present via `opendesign_present`.

## 5. Pass/Fail QA Checklist

- [ ] SKU silhouette, finish, color, and packaging typography stay 100% faithful across all hero and packshot shots.
- [ ] Color temperature, contrast ratio, and lens texture match continuously across all five acts.
- [ ] Every clip performs one clean camera trajectory with zero warping edges, flicker, or deformed hands.
- [ ] Final packshot holds cleanly >=2.0s uncropped with sharp, non-garbled brand lockup typography.
- [ ] Audio syncs to physical beats with zero fabricated claims, watermarks, or abrupt clipping.

## Cost & Approval Gate

- Distinguish advisory planning from an explicit production request: deliver structured plans, specs, or audits first when the user asks for review.
- Before any paid media generation (`opendesign_capability_run`), inspect configured models via `opendesign_discover`, present the current quote (model, count, and estimated units) for explicit user approval, and never hardcode fixed dollar unit prices.
