> See [source and execution notes](../PROVENANCE.md).

# Stylization — Cohesive Art Direction

**Scope:** Optional deep art-direction reference for multi-asset visual coherence (Fast Track and single-pass builds pin visual palette inline without a separate `design/style.md`).

Independent model calls share no memory. Pin one concise English visual direction (inside `design/plan.md` or your asset batch notes) and reuse it across every asset prompt and engine lighting setup so the game reads as one world.

## 1. Visual Style Direction

Write one compact English paragraph covering five roles (honoring any `[locked]` user style; source notes or provenance comments in reference files are not user constraints; otherwise rejecting the genre's most predictable cliché):

| Role | What It Pins Down |
|---|---|
| **1. Rendering medium** | Physical/artistic craft and surface grain (e.g., *2D cel-shaded anime with crisp ink lineart*, *tactile matte diorama*, *stylized PBR*). Never mix live-action DSLR photos into 2D/anime scenes. |
| **2. Silhouette language** | Proportions and contour clarity that read cleanly at gameplay camera distance. |
| **3. Palette by readability role** | Muted cohesive environment base < medium obstacles < high-contrast hero < one reserved signal hue for hazards/pickups/objectives. |
| **4. Light & mood** | Key light direction, color temperature, atmosphere, and time of day. |
| **5. Perspective** | Match camera grammar (`side-view`, `top-down`, `isometric`, `flat frontal` for 2D; clean neutral isolated concept views for 3D). |

## 2. Prompt Assembly, Batching & Inspection

Combine `<asset role & clear silhouette> + <style direction> + <framing/background constraints>`:
- **Transparent sprites/UI:** Prefer live native transparency where the selected model's discovery parameters publish it (such as `parameters.background: "transparent"`) or live `remove-background`; never post-process generated assets with ad-hoc local shell image/cutout scripts. Fall back to clean runtime chroma-keying (key hue absent from subject, clearing enclosed holes) only when neither is available.
- **Seamless tiles & 3D textures:** Request flat, even, shadowless lighting with wrapping edges; finish tiling/PBR maps as needed.
- **Isolated 3D concepts:** Generate clean uniform-background full-body concepts (front symmetric empty-handed A-pose for rigged humanoids) for P0/P1 meshes.
- **Batch & inspect once:** Submit approved assets concurrently while coding core mechanics, then inspect outputs once before wiring (max 2 retries/asset within approved spend). Right-size rasters to on-screen resolution (Studio's publish/export bundler auto-transcodes large images and GLB textures to WebP).

## 3. 3D Lighting Sync & Quality Valve

- **Engine lighting must match your pinned palette:** Align key/fill light, skybox/IBL, fog tint, and tone mapping with the palette. Fix color drift via lighting/material tint before regenerating meshes, and keep primary-sightline props at comparable material fidelity to hero anchors.
- **Cohesion beats provenance:** Generate real assets first whenever fitting models are connected and approved; fall back cleanly to crisp procedural visuals and WebAudio when unavailable or declined (recording why in `design/assets.csv`). If any generated or external asset looks blurry, fused, or stylistically jarring in live captures, replace or discard it rather than defending sunk cost.
