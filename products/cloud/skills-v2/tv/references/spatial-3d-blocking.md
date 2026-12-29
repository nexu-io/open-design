# 3D White-Box Spatial Blocking

Zero-GPU deterministic 3D white-box set and prop blocking for multi-shot spatial consistency in TV Studio (active when 3D spatial blocking is enabled for the session; when unavailable, follow Section 4).

## 1. When to use 3D white-box spatial blocking

Build a deterministic 3D white-box model **before** spending image or video credits whenever a production requires ironclad spatial geometry across cuts:

- **Reverse shots & interior coverage:** Construct an interior room, alley, rooftop, pavilion, corridor, or cockpit once, then render multiple camera angles (`front`, `back`, `left`, `right`, `top`, `iso`, `quad`) so doors, windows, furniture, and sightlines never teleport between shots.
- **Recurring hero props & architecture:** Cyber street lamps, airlocks, shrines, artifact pedestals, weapons, or sci-fi consoles that reappear across scenes or episodes.
- **Multi-reference video anchoring:** Feed rendered views into stylized `image-to-image` keyframes and wire them into reference-to-video or first-last-frame video nodes to sharply reduce spatial hallucination retries.

## 2. Parametric geometry discipline

- **Coordinate system & units:** Z-up right-handed coordinates, defaulting to real-world meters (`m`, or `mm` for fine props).
- **Watertight manifold builds:** Keep strict manifold validation enabled (`strict: true`) so exported 3D meshes render cleanly from any angle.
- **Primitives & positioning:**
  - `box(w, d, h, at=(x, y, z))`, `cyl(r, h, segs=..., at=...)`, `cone(r1, r2, h, segs=..., at=...)`, `sphere(r, segs=..., at=...)`, `icosphere(...)`, `torus(R, r, segs=..., rot=...)`, `pipe(r_out, r_in, h, at=...)`.
- **Pipe composition & helpers:**
  - Chain operations left-to-right with `|`: `add`, `cut`, `intersect`, `bevel(top_rim | bottom_rim | outer_rim | vertical | all, w)`, `move`, `rot`, `scale`, `mirror`, `radial`, `array`.
  - Use list comprehensions with coordinate tuple pairs for repeating grids (legs, pillars, window mullions).
  - Prefix temporary helper/cutout geometry with `_` so helper volumes are excluded from exported scenes.

### Six canonical semantic material slots

Always assign one of the six semantic material slots via `| mat(...)` so white-box renders expose clear visual hierarchy for downstream image stylization:

| Slot | Architectural / prop role |
| --- | --- |
| `primary` | Main structural mass (walls, hulls, columns) |
| `secondary` | Floors, bases, secondary panels |
| `trim` | Frames, railings, beams, mechanical hardware |
| `accent` | Focal hero color (pillars, furniture, landmarks, hazard locks) |
| `emissive` | Practical light sources (neon signage, light strips, energy rings) |
| `glass` | Transparent barriers (windows, viewports, display domes) |

## 3. Multi-view blocking & TV canvas integration

Turn a deterministic, zero-GPU 3D set into spatially locked multi-shot video across TV Studio's 4-stage workflow:

1. **Stage 1 (Zero Spend) — Build once, render shot angles:**
   - Build the 3D set with an overview `quad` render (and optional 3-view architectural blueprint) to check spatial proportions and sightlines.
   - Re-render shot-specific angles (`front` establishing, `iso` push-in, `left`/`right` reverse OTS, `top` overview) from the saved 3D geometry without rebuilding the mesh.
   - Place the rendered white-box angles on the TV canvas as reference image nodes in `idle` state.
2. **Stage 3 (Confirmed Quote) — Stylized paint-over keyframes:**
   - Wire each white-box angle reference into a stylized `image-to-image` keyframe node with an explicit layout lock: *"preserve exact architectural layout, proportions, and camera perspective from the reference render; relight and style as [target mood/lighting/lens]."*
3. **Stage 4 (Confirmed Quote) — Spatially locked motion:**
   - *Single-angle camera move:* Stylized keyframe -> `image-to-video`.
   - *Start-to-end angle transition:* Angle A stylized keyframe (`first_frame`) + Angle B stylized keyframe (`last_frame`) -> `first-last-frame` video node.
   - *Multi-view consistency:* `quad` overview + shot-angle stylized keyframes + clean single-subject character reference (avoiding multi-view turnaround grids on video inputs) -> `reference-to-video` node (strictly within the live video capability's maximum reference image count).

## 4. Fallback when 3D spatial blocking is unavailable

When live capability discovery or runtime reports 3D spatial blocking unavailable for the active session, fulfill spatial blocking natively inside TV Studio at zero detour cost:

1. **Disclose & stay TV-native for spatial blocking:** State clearly that deterministic 3D white-box blocking is unavailable in this session, and deliver spatial continuity directly on the TV canvas rather than creating an unrequested WebGL/HTML substitute (keep separate web/HTML projects strictly for explicitly requested web or document deliverables).
2. **Author isolated multi-angle scene anchors at zero spend:** Add `role: "scene"` image nodes in `idle` state on the TV canvas for the core angles needed (e.g., wide establishing layout, reverse/OTS view, focal landmark detail) with concise positive camera, lens, axis, and geometry locks and zero incoming `script`/`director` edges.
3. **Wire & quote through standard TV stages:** Connect those scene anchors (plus locked character/prop anchors) via `ref_image` edges into `image-to-image` shot keyframes, and run all paid visual generation through TV Studio's staged quote cards rather than bypassing with standalone media generation.
