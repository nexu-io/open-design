---
name: product-unboxing-reveal
description: "Tactile product reveal workflow directing paper-breakthrough bursts and frosted-glass condensation wipes with locked framing and product fidelity."
---

# Creative Paper-Tear & Wipe Product Reveal (`product-unboxing-reveal`)

Respond in the user's language while keeping product names, packaging text, and surface titles verbatim. Return text only for plans or prompt drafts. Media generation requires an explicit request. Before any paid run—including stills, clips, or retries—obtain a live Studio quote (`dryRun: true` or active model rates) for the selected model, settings, and quantity, show the total, and wait for explicit approval. Stop if unavailable, and requote any scope change.

## 1. Reveal Tracks & Global Ratio Lock

Select the track matching the brief (default to Track A for tactile burst reveals):

| Track | Mechanism | Required Input | Default Ratio |
| --- | --- | --- | --- |
| **Track A: Paper-Breakthrough** | Intact paper bulges and rips from behind as a hand pushes the SKU through curled fibers | Product photo `P` (paper ref optional; auto-matched) | `3:4` vertical |
| **Track B: Frosted-Glass Wipe** | Misty condensation pane hides a locked hero scene until one hand wipes a clear path | Clear product hero `A` | Source ratio of `A` |

**Ratio Lock**: Lock **one identical aspect ratio** across every still and video. Never stretch, pad, add borders, or crop the SKU; regenerate any off-ratio frame before video.

## 2. Track A — Paper-Breakthrough Burst (Sequential Chain)

Never generate the torn still before securing intact paper, and inspect the actual torn still before writing video prompts:

1. **Stage 1 — Intact Paper (`S`)**: Reuse a matching-ratio user backdrop, or generate flat front-lit studio paper matched to the SKU palette (matte/fiber paper for luxury glass/metal; pastel or subtle print for playful goods). Must contain **zero** SKU, hands, tears, holes, logos, or borders.
2. **Stage 2 — Torn-Paper End (`E`)**: Reference `P` (exact shape, finish, hues, hardware, readable text—no redesign or extra props) and verified `S` (identical color, fiber grain, pattern, and studio light). Tear an organic center opening with fibers, curled flaps, and creases; one clean-nailed hand emerges gripping `P` without covering brand lettering.
3. **Stage 3 — Burst Video (`V`)**: Bind `S` as **Start Frame** and `E` as **End Frame** on a locked macro camera: brief hold -> center bulges -> fibers rip outward -> hand pushes `P` smoothly onto exact `E` pose, grip, and tear geometry. Zero cuts, dissolves, teleporting SKUs, label shimmer, or extra fingers; minimize rotation on glossy glass.
   - **Frame Guard**: Never bind `E` as start frame. If dual-frame video is unavailable and verified clip reversal exists, reverse-generate (`E` pulling back as the tear heals into `S`) then reverse; otherwise disclose the limit and deliver verified `S` and `E`.

## 3. Track B — Frosted-Glass Condensation Wipe

1. **Stage 1 — Frosted Still (`S`)**: Inspect clear hero `A` (`opendesign_asset_read`) and lock exact crop, exposure, and pixels. Edit `A` to add one full-frame frosted glass pane with dense milky mist and irregular droplets hiding the SKU category (faint color masses only; zero clear spots, hands, or readable text). Place optional surface title `C` crisp on the front mist so the wipe clears it.
2. **Stage 2 — Hand Wipe (`V`)**: Start on exact pixels of `S` on a locked tripod: `0–15%` mist hold -> `15–25%` natural adult hand (5 stable fingers, short nails, no distracting jewelry) enters and presses glass -> `25–75%` smooth single wipe clearing mist strictly behind contact (never prematurely or re-fogging) -> `75–90%` clean exit with sparse gravity drops clear of the label -> `90–100%` hold on `A`.
   - **Audio & Compositing**: Subtle wet-glass friction and droplet SFX only (no music/speech). If contact-matte compositing is unavailable and reveal uses generative video (`S -> A`), disclose transparently and reject label drift, duplicate SKUs, or returning fog.

## 4. OpenDesign Kernel v2 Workflow

1. **Author Graph (Zero Spend)**: Read/register assets (`opendesign_project_read`, `opendesign_asset_read`, `opendesign_asset_write`), wire `[P or A] -> [S] -> [E (Track A)] -> [V]` via `opendesign_studio_action(studio="tv", action="canvas_author")`, and validate with `opendesign_verify`.
2. **Discover & Quote**: Call `opendesign_discover(target="models", modality="image" | "video" | "audio")` to confirm reference-edit and dual-frame support. Quote live Studio / `dryRun: true` cost per stage and wait for approval.
3. **Run & Present**: Execute approved runs via `opendesign_capability_run` or `opendesign_studio_action(studio="tv", action="stage_produce")`, poll via `opendesign_job_read` (max 2 fixes per stage), and deliver via `opendesign_present`.

## 5. Pass/Fail QA Checklist

- [ ] One identical ratio holds across all stills and video with zero stretching, borders, or SKU cropping.
- [ ] SKU silhouette, finish, and packaging text stay 100% faithful to `P`/`A` with zero shimmer or duplication.
- [ ] Track A: `S` is intact paper; `E` matches `S`'s grain and light; `V` tears continuously from `S` into `E`.
- [ ] Track B: `S` hides the SKU naturally behind frost; wipe clears strictly behind contact and never re-fogs.
- [ ] Hand shows five natural fingers throughout with clean edges, grounded shadows, and zero watermarks.

## Cost & Approval Gate

- Distinguish advisory planning from an explicit production request: deliver structured plans, specs, or audits first when the user asks for review.
- Before any paid media generation (`opendesign_capability_run`), inspect configured models via `opendesign_discover`, present the current quote (model, count, and estimated units) for explicit user approval, and never hardcode fixed dollar unit prices.
