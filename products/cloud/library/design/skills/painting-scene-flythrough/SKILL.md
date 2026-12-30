---
name: painting-scene-flythrough
description: "Continuous FPV flythrough direction turning paintings or still scenes into obstacle-aware camera routes, timed prompts, and return-to-canvas reveals."
---

# Painting & Scene FPV Flythrough Director

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

Reply in the user's language while preserving required artwork titles, lettering, and prompt terms.

## 1. Minimal User Inputs (1–3 Slots)

1. **Source Image (required for rendering)**: One painting, illustration, or still scene (Image A); text-only input supports planning only.
2. **Mode & Optional Route**:
   - **Mode A — Painting-to-Reality Return**: Enter the artwork as a realistic physical world, play out the action leading to the painted instant, and freeze-morph back into the original canvas during the final `0.5–1.0s`.
   - **Mode B — Medium-Preserving Scene Flythrough**: Stay strictly inside the original medium (oil impasto, gongbi silk, watercolor wash, woodblock) and glide through traversable space to a calm close-up landing.
   - Optional trajectory sketch (Image B) or written waypoint list.
3. **Format & Duration**: Default `16:9`; `10s` for Mode B, `15–20s` for Mode A.

## 2. Step-by-Step Creative Direction

### Step 1: Bind Materials & Lock Visual Anchors
- Separate Image A (visual truth) from Image B (route arrows only). Never let arrows, circles, or waypoint numbers appear in output, and never erase native red clothing, flowers, or seals.
- Lock era, medium/brushwork, color palette, light direction, figures, wardrobe, props, and foreground/midground/background layers.
- Pause and clarify if the image is illegible, purely abstract with no traversable space, or too short for the requested route.

### Step 2: Volume-Aware Spatial Obstacle Avoidance
- Treat the camera as a physical body with volume, not a dimensionless point.
- Separate genuine openings (doorways, inter-column gaps) from impassable solids (column shafts + projecting bases, walls, railings, table edges, tree trunks, human bodies). Never treat window lattices or 2D overlaps as flyable paths.
- For each obstacle segment, write a positive detour: decelerate early, shift laterally toward the open side, arc outside the full shaft-and-base contour with real clearance, and reconnect smoothly once clear.
- Never hide clipping via heavy blur, black flashes, hard cuts, or transparent/moving obstacles. If clearance fails, widen the arc or choose another passage.

### Step 3: Continuous `0–T` Timeline & Ending Mechanics
- Partition `0–T` seamlessly with matching position, height, viewing heading, and speed across boundaries; never open on a static full-painting poster and cut inward.
- Create speed through close foreground passes and parallax (approx. `12–24mm` wide feel; no black bars, heavy fisheye, or purposeless 360° spins).
- **Mode A Ending**: Arc back to the exact canvas layout; during the final `0.5–1.0s`, lock camera and subjects still as physical surfaces transform in-place into original brushwork—no fade or filter overlay.
- **Mode B Ending**: Decelerate gently onto a close focal detail keeping foreground/background layering; do not pull back into a panorama unless asked.
- **Micro-Motion & Sound**: Allow only restrained physics (swaying fabric, leaves, breathing); subjects never chase or perform for the lens. Use diegetic scene audio only—no unprompted footsteps, drone hum, voiceover, or BGM.

### Step 4: OpenDesign Studio Workflow & Cost Gate
- **Plan-Only Default**: Deliver (1) Anchor Sheet, (2) Continuous `0–T` Waypoint Table, (3) Self-Contained Video Prompt, and (4) Negative Constraints—zero paid calls.
- **On Explicit Production Request**:
  1. Inspect workspace via `opendesign_project_read` and `opendesign_asset_read`; register clean source stills via `opendesign_asset_write`.
  2. Call `opendesign_discover` to select `available: true` image/video models.
  3. Author the TV graph via `opendesign_studio_action(studio="tv", action="canvas_author")`: optional calibrated start-frame `image` node from Image A wired into an `image-to-video` or `first-last-frame` `video` node.
  4. For TV canvas production, obtain the live TV `quoteId` specifically via `opendesign_studio_action(studio="tv", action="stage_produce", params={ dryRun: true, ... })`, show model, settings, quantity, and total, and wait for explicit approval before submitting `stage_produce` with that confirmed `quoteId` (use standalone `opendesign_capability_run` dry-run quotes only when generating a standalone asset outside TV Studio).
  5. Track via `opendesign_job_read`, validate TV canvas wiring with `opendesign_verify`, inspect the rendered video frames via `opendesign_asset_read` across every obstacle-detour interval before confirming obstacle clearance, and present with `opendesign_present`.

## 3. Quality & Anti-Drift Checklist

- [ ] Every obstacle detour specifies side, shaft-and-base clearance arc, and exit reconnect in positive prose.
- [ ] Segments cover `0–T` continuously without static-poster openings or teleport cuts.
- [ ] Mode A holds live-action reality until the final `0.5–1.0s` return; Mode B preserves original medium without photographic/CG drift.
- [ ] Zero leaked arrows, node labels, subtitles, watermarks, or modern artifacts; planned vs. verified footage clearly distinguished.
