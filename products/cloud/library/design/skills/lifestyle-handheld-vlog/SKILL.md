---
name: lifestyle-handheld-vlog
description: "Authentic handheld lifestyle vlog direction locking subject identity, natural available light, imperfect camera movement, and diegetic ambient sound."
---

# Natural Handheld Lifestyle Vlog Director

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

Reply in the user's language while keeping subject continuity locks and prompt directives unambiguous.

## 1. Minimal User Inputs (1–3 Slots)

1. **Subject & Route (required)**: One subject reference photo (face, hair, wardrobe, proportions) plus a walkable location/route (e.g., neighborhood alley, coastal walk, morning café).
2. **Capture Preset**:
   - **Friend-Held Phone / Mirrorless (default)**: Casual follow-cam, slight tilt, brief focus hunting, passing pedestrians, natural motion blur.
   - **Early-2000s Consumer DV**: Softer digital detail, auto-focus breathing, auto-exposure jumps, subtle sensor noise.
   - **Front-Camera / First-Person Walk**: Arm's-length conversational framing synced to real footsteps.
3. **Format & Companions**: Default `15–30s`, `9:16` or `16:9`; note any recurring friend or pet interactions.

Stop and clarify if the reference photo is missing, the route is undefined, or real-person likeness, trademarks, or copyrighted characters need rights confirmation.

## 2. Step-by-Step Creative Direction

### Step 1: Lock Subject & Wardrobe Assets
- Build an immutable **Subject Asset Lock**: facial geometry, hairstyle/stray motion, exact garment cut/fabric/colorway, accessories, and habits (brisk stride, brushing hair back, adjusting bag strap).
- Prohibit drift across beats: no face morphing, age shift, outfit swap, hairstyle change, or hand/limb distortion.
- Before rendering clips with realistic faces, verify portrait-input policies on the chosen video model via `opendesign_discover`.

### Step 2: Engineer Anti-Commercial Camera Physics
- Ban commercial gloss: no studio key/rim lighting, gimbal glides, exaggerated bokeh, beauty-filter skin smoothing, or stylized color grading.
- Prescribe authentic texture: handheld micro-shake synced to walking pace, slightly off-center framing, brief focus hunt around corners, natural exposure shifts between shade and sun, honest skin tone, moderate dynamic range, and subtle grain.

### Step 3: Build a Walkable 3–5 Beat Candid Timeline
- Divide total runtime into connected everyday beats (e.g., `30s`):
  1. **0–5s · Departure**: Adjusting bag or hair outdoors; casual half-smile as the friend steps closer.
  2. **5–12s · Street Transit**: Walking past shops or buying coffee; brief passerby occlusion and focus recovery.
  3. **12–20s · Unscripted Micro-Moment**: Pausing at a stall or laughing at a small misstep—natural pauses over staged acting.
  4. **20–27s · Companion Moment**: Sharing a snack, stepping back to warn about a curb, or reacting to off-camera chatter.
  5. **27–30s · Wind-Down**: Sitting on steps in late light, glancing toward the lens as the camera eases back.
- Direct candid eye-lines: the subject engages with the environment rather than staring continuously at the lens.

### Step 4: Diegetic Ambient Sound & Negative Guardrails
- Restrict audio to real location ambience: footsteps, breeze, distant traffic, shop bells, cup clinks, birdsong, and street chatter. Exclude BGM, voiceover, captions, and commercial SFX unless requested.
- Ban CGI gloss, studio lighting, beauty filters, waxy skin, slow motion, drone shots, gimbal smoothness, artificial wipes, cloned pedestrians, and watermarks.

### Step 5: OpenDesign Studio Workflow & Cost Gate
- **Plan-Only Default**: Deliver Subject Lock, Camera Texture Spec, Beat Timeline, Ambient Audio Plan, Full Vlog Prompt, and Negative Constraints—zero paid calls.
- **On Explicit Production Request**:
  1. Inspect workspace via `opendesign_project_read` and `opendesign_asset_read`; register the subject reference via `opendesign_asset_write`.
  2. Call `opendesign_discover` for `available: true` reference-to-video / image-to-video and optional ambient audio models.
  3. Author the TV graph via `opendesign_studio_action(studio="tv", action="canvas_author")`: locked reference `image` node, beat `video` nodes, optional ambient `audio` nodes, and `editor` stitch node.
  4. Quote live rates via `opendesign_studio_action(studio="tv", action="stage_produce")` with `dryRun: true` (or `opendesign_capability_run` dry-run), show total, and wait for approval.
  5. Track via `opendesign_job_read`, verify via `opendesign_verify`, and present with `opendesign_present`.

## 3. Quality & Anti-Drift Checklist

- [ ] Subject face, hair, proportions, and wardrobe stay locked verbatim across all beats.
- [ ] Handheld sway, focus breathing, and exposure shifts read naturally without whip-pans.
- [ ] Natural available light holds throughout—zero studio lighting or beauty-filter plastic skin.
- [ ] Candid pauses and off-lens glances replace stiff commercial posing; audio stays strictly diegetic.
