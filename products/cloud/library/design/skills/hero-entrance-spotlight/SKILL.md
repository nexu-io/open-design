---
name: hero-entrance-spotlight
description: "Cinematic 5-15 second character entrance spotlight workflow transforming a portrait or OC art into an iconic reveal shot with dramatic lighting and motion."
---

# Character Hero Entrance Spotlight Shot

For creative concepts, lighting specs, or shot prompt rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings, and quantity (via `dryRun: true` where supported), show the itemized total, and wait for explicit user approval. If a quote is unavailable, stop before spending. Requote and confirm any changes to the approved scope.

## 1. User Input Slots (1–3 Items)

- **Character reference (required)**: 1 clear portrait photo, cosplay image, or original character (OC) illustration. If missing or heavily blurred, ask once politely for 1 clear front or three-quarter reference without jargon.
- **Entrance archetype & mood (optional)**: e.g., neon rain alley emerge, guofeng mist-and-blade draw, sci-fi hangar spotlight, dark-fantasy cathedral sunbeam, or idol stage drop.
- **Duration & aspect ratio (optional)**: `5s` single iconic sting, `10s` build-and-reveal, or `15s` three-beat hero intro; `9:16` vertical card or `16:9` widescreen trailer shot.

## 2. Three-Beat Hero Reveal Choreography

Build an escalating lighting and camera arc so the reveal feels cinematic rather than a flat zoom:

| Beat | Runtime Share | Staging & Camera | Lighting & Secondary Physics |
| --- | --- | --- | --- |
| **1. Atmosphere Tease** | 0–25% | Silhouette emerging through mist, doorway shadow, or foreground pillar | Strong rim backlight, volumetric haze shafts, wet/reflective floor bounce |
| **2. Iconic Reveal** | 25–75% | **One clean hero trajectory**: low-angle push-in (`24–35mm`), 120° smooth orbit, or rising pedestal tilt | Motivated key light reveals face and emblem; wind-swept hair, coat hem, sparks, or rain drift with real inertia |
| **3. Hero Pose Lock** | 75–100% | Signature stance and direct eye-line lock with subtle breathing/cloth settle | Crisp rim separation against clean negative space for optional name card or sting |

### Identity & Style Fidelity Rules

1. **Immutable Character Invariants**: Lock exact facial structure, eye color, hairstyle, scars/accessories, costume silhouette, palette, and signature weapon/prop from the reference image.
2. **Medium Preservation**: Match the input art medium faithfully—preserve crisp 2D cel-shaded anime ink lines for 2D OC art (zero photorealistic drift), tactile PBR shading for 3D avatars, and natural skin/fabric optics for live portraits or cosplay.
3. **Grounded Lighting & Shadows**: Name the exact key light, rim light color temperature, and cast floor shadows so the figure sits physically inside the environment rather than pasted over a flat backdrop.
4. **One Move Per Clip**: Never combine whip-pan, crane, zoom, and spin in a 5s clip. For `10–15s` reveals, bridge cleanly with first-last-frame keyframes or a chained video extension.

## 3. OpenDesign Kernel v2 Workflow

1. **Discover & Ingest**: Call `opendesign_project_read` and `opendesign_discover(target="models")` to pick live `available: true` image editing, video, and SFX models (checking portrait policies for realistic human photos). Import the character reference with `opendesign_asset_write`; inspect dimensions and framing via `opendesign_asset_read`.
2. **Spotlight Shot Plan (Zero Spend)**: Present the 3-beat choreography table, lens/lighting spec, opening/closing keyframe prompts, and optional SFX or title-card cue. Wait for creative approval.
3. **Author TV Canvas DAG & Quote (Zero Spend)**: On production request, write the idle graph via `opendesign_studio_action(studio="tv", action="canvas_author")`: Column 0 brief & invariants -> Column 1 locked character reference anchor -> Column 2 hero start keyframe (+ optional end-pose keyframe for first-last-frame bridging) -> Column 3 spotlight motion clip (+ optional extend for 10–15s) -> Column 4 impact SFX (sub-bass drop, cloak whoosh, blade ring) + sting -> editor. Validate via `opendesign_verify`. Quote live rates via `opendesign_studio_action(studio="tv", action="stage_produce")` (`dryRun: true`) or `opendesign_capability_run` quotes, show the itemized total, and wait for explicit approval.
4. **Keyframe-First Render & Present**: Render and inspect the hero keyframe first (`opendesign_job_read` + `opendesign_asset_read`) to verify likeness and rim separation before spending on video motion. If a stylized character name card is requested, layer editable typography in Motion Studio (`opendesign_project_write` / `opendesign_file_write`), run `opendesign_verify`, and deliver via `opendesign_present`.

## 4. Guardrails & QA Checklist

- [ ] Face, hair, wardrobe palette, and signature props match the reference with zero mid-clip morphing.
- [ ] Source art medium stays locked (2D OC remains crisp 2D; live portrait remains photorealistic).
- [ ] One clear, smooth camera trajectory per clip; rim light cleanly separates subject from background.
- [ ] Optional title card stays within safe zones, clear of the face; zero garbled in-frame text or watermarks.
- [ ] Live quote explicitly approved before generating keyframes, motion clips, or SFX.
