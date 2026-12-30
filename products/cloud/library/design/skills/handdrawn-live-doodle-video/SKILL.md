---
name: handdrawn-live-doodle-video
description: "Mixed-media workflow layering animated chalk, marker, or neon hand-drawn doodles and comic callouts onto live-action video or portraits with synced motion."
---

# Hand-Drawn Doodle & Sketch Over Live Action

For doodle beat sheets, visual concepts, or styling advice, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings, and quantity (via `dryRun: true` where supported), show the itemized total, and wait for explicit user approval. If a quote is unavailable, stop before spending. Requote and confirm any changes to the approved scope.

## 1. User Input Slots (1–3 Items)

- **Base live video or portrait (required)**: 1 live-action clip or portrait/product photo to annotate. If missing, ask once concisely for 1 clip or photo.
- **Doodle medium & vibe (optional)**: Glowing neon scribble trails, matte white/pastel chalk notes, bold comic ink callouts/sparks, or colorful marker explainer sketches.
- **Emphasis moments (optional)**: Actions, objects, or spoken lines to highlight (e.g., kinetic halo/wings on a dancer, chalk arrows on a product demo, scribble cut transitions).

## 2. Mixed-Media Craft & Visual Rules

1. **Authentic Hand-Drawn Boil**: Keep live-action footage smooth (24/30fps) while animating doodle strokes on 2s or 3s (8–12fps discrete wobble across 3 hand-traced path variants) so overlays feel inked on celluloid rather than sterile vector slides.
2. **Choose the Production Route**:
   - **Route A — Editable Mixed-Media Overlay (Default for live video & crisp callouts)**: Build animated SVG/Canvas hand-drawn paths, arrows, underlines, aura trails, and comic badges over the live plate in Motion Studio. Every stroke, label, and timestamp stays editable with zero paid video regeneration.
   - **Route B — Stylized AI Live-Plus-Doodle Generation (For animating a still portrait into a live-doodle clip or organic painted-in-motion video)**: Stage keyframes and video clips in TV Studio after quoting live model rates (`dryRun: true`) and obtaining explicit approval.
3. **Luminance-Aware Palette & Brush Lock**:
   - Over dark/moody plates: matte chalk white (`#F6F3EA`), warm pastel yellow (`#FFE15A`), or neon accents (`#C6FF3D`, `#00F0FF`, `#FF4D8D` with tight outer glow).
   - Over bright daylight plates: bold charcoal ink (`#151515`) with a 3–5px white sticker outline or vivid marker fill so lines never wash out.
   - Keep one cohesive brush medium and consistent stroke weight (`4–8px` at 1080p, tapered ends) throughout the clip.
4. **Anchor Tracking & Safe-Zone Clearance**:
   - Anchor every doodle to a real landmark (hand gesture, shoulder curve, sneaker stride, product corner) and time draw-on (`180–350ms` ease-out) to peak movement or spoken emphasis.
   - Cap simultaneous screen motifs at **2–3 elements**; clear outgoing sketches with a snappy reverse-erase or burst-off pop.
   - Keep eyes, mouth, product labels, and platform margins (`bottom 18–22%` and right edge on `9:16`) completely clear.

## 3. OpenDesign Kernel v2 Workflow

1. **Inspect Plate & Discover**: Call `opendesign_project_read` and import the live video or portrait with `opendesign_asset_write`; inspect dimensions, duration, and framing via `opendesign_asset_read`. For Route B generation or SFX, call `opendesign_discover(target="models")` to pick live `available: true` models.
2. **Doodle Beat Sheet (Zero Spend)**: Deliver a timecoded plan (`Beat # | Timecode | Physical Anchor | Doodle Motif | Medium & Color | Draw-On & Boil Timing | SFX Cue`) and confirm Route A (Motion Studio overlay) vs Route B (TV Studio generation).
3. **Author & Stage**:
   - **Route A (Motion Studio)**: Author the timed composition via `opendesign_project_write` and `opendesign_file_write` (`studio="motion"`), layering the live plate beneath animated stroke-dashoffset paths, 3-frame hand-drawn boil jitter, and synced cues (marker squeak, chalk tap, comic pop), then validate with `opendesign_verify`.
   - **Route B (TV Studio)**: Author the idle DAG via `opendesign_studio_action(studio="tv", action="canvas_author")`: base portrait/plate -> stylized doodle keyframe (`image`) -> mixed-media video (`video`) -> tactile SFX (`audio`) -> editor. Validate via `opendesign_verify`, quote live rates with `opendesign_studio_action(studio="tv", action="stage_produce")` (`dryRun: true`) or `opendesign_capability_run`, and wait for explicit approval before rendering (`opendesign_job_read` to track jobs).
4. **Verify & Present**: Inspect key transition frames via `opendesign_asset_read` and `opendesign_verify` for anchor alignment, readability, and face clearance, then present via `opendesign_present`.

## 4. Guardrails & QA Checklist

- [ ] Doodles never cross eyes, mouth, or key product typography.
- [ ] Maximum 2–3 simultaneous motifs; every stroke syncs to real movement or speech.
- [ ] Hand-drawn boil rhythm (8–12fps feel) and brush weight stay consistent across the clip.
- [ ] Callout labels are brief (1–4 words) and crisp—zero garbled lettering or watermarks.
- [ ] Live quote verified and approved before any paid Route B generation or SFX rendering.
