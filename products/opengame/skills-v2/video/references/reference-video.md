# Read and measure a reference video

This is the shared method for entries that rebuild an actual reference video. It covers obtaining and reading the reference, measuring its timing, framing, and motion from real frames and metadata, choosing an editable representation, and checking fidelity to the source. The selected workflow owns its intent judgment, the extent of comparison and repair, where observations are recorded, and how the result is delivered. Learn from observable behavior rather than guessing the original author's code.

## Obtain the reference

For a link or uploaded video, obtain a decodable copy or workspace asset handle using the host's available capabilities; no particular downloader is a prerequisite. Keep the source URL or asset identity and a checksum when a file copy is available. Links, workspace assets, and uploaded files then take the same route. If the video cannot be obtained or decoded, report that specific blocker instead of guessing from a cover, thumbnail, or description. A cover image or an unreachable link is not a viewed video; never claim to have watched it.

A catalog guidance package returned when inspecting a motion template without editable project files (`hasHtmlProject: false`) links its reference video in its instructions; obtain or inspect that video as above. When the template detail includes a `motionDocument` or structured metadata (`manifest.json`, `timeline.json`, `tracks.json`, `style.json`) recording canvas, fps, stages, palette, objects, and sampled tracks—each marked with a status such as fitted, inferred, or unknown—start from fitted values instead of re-measuring them and treat inferred or unknown values as hints; confirm either against decoded frames where a decision depends on it. The actual decoded video stays authoritative.

## Read the whole reference

Read the reference as a whole before choosing an implementation. Inspect representative frames and consecutive frames around every cut, entrance, exit, and transition. Explain what persists, enters, changes, holds, and exits; keep an object's identity across cuts when it is the same object.

Keep extracted sound in a working file outside the project and use a supported player or file-based audio analyzer for listening when available. For model-side listening, require documented audio-input support for the active model and connection before sending an audio attachment. Keep encoded audio, including base64, out of shell and generic tool results. If model audio input is unavailable or unknown, inspect audio energy, onsets, and silence intervals with `ffmpeg` / `ffprobe` when a decodable sandbox copy is available; otherwise continue the visual and timing work and record the listening status honestly using the [shared audiovisual evidence rules](verification.md#verification-scope).

At each change, read four things: where an element comes from and how (pop, scale, fade, type, word by word, wipe); how it changes on screen (colour, fill, counting, morphing); how it leaves; and whether its edges are solid, stroked, gradient, or glowing.

A one-per-second or half-second overview is for navigation only and is never evidence of motion: it drops 1–3 frame differences, entry directions, blur, and flashes at cuts. Judging motion requires consecutive native frames across that range.

For fast montages, inventory distinct shots and brief events from consecutive decoded frames through the passage before assigning units. Sparse sampling or wide contact-sheet intervals can skip rapid cuts; narrow the inspected time windows or increase sampling density until consecutive frames capture each brief shot's entry, visible peak, and exit in its local comparison.

When an interaction changes the scene, identify both the actor and the affected content. Inspect the state before contact, the response during the action, and the settled result. For a pointer dragging a module, reconstruct the module following the pointer, neighboring modules making room, and the final ordering; animating the pointer alone or sliding one module over a stationary neighbor does not reproduce the interaction. Keep these coupled changes together in the editable timing model.

If decoding, frame extraction, or seeking fails, recover inspection coverage through the [available inspection methods](#inspect-frames-and-media-metadata), or use another available host method that exposes the required frames. Confirm the actual timestamps and inspect the resulting images; a successful command or a screenshot of an unverified playback position does not establish coverage. Keep any unresolved interval or detail explicitly unverified, and continue work that does not depend on it. Report a concrete blocker if the missing evidence cannot be recovered; do not silently replace it with an approximation.

## Inspect frames and media metadata

Inspect the reference using the capabilities actually available in the active cloud environment—never invent unadvertised CLI paths or local installation directories:

1. **Workspace asset frame reading:** When the reference video is stored as a workspace asset, inspect it via the host's asset-read capability with targeted `timestamps` to pull contact sheets and dense frame samples around cuts, entrances, exits, and fast transitions.
2. **Sandbox media tools (`ffprobe` and `ffmpeg`):** When a decodable reference file is accessible in the sandbox (for example an uploaded attachment or fetched working copy outside the motion project), use `ffprobe` for exact stream metadata (dimensions, rational frame rate, picture duration, audio streams) and `ffmpeg` to extract consecutive frames, cropped regions of interest, or silence/onset diagnostics into a temporary working directory outside the project, then inspect the extracted frames with the host's image-reading capability.
3. **Advertised host measurement capabilities:** Use any additional video-analysis or motion-inspection capability advertised by the active host.
4. **Blocked checks stay explicit:** When neither workspace asset reading nor sandbox decoding can access a required interval, record the affected measurement as blocked or unverified with the concrete reason—never as passed.

## Measure specific questions

Answer only the questions the task actually depends on; running every measurement is not mandatory. Write any temporary frame extractions to a working directory outside the motion project, inspect them visually, and keep measured values in the working notes.

| Question | Inspection Method | Use |
|---|---|---|
| Canvas, fps, duration | `ffprobe` stream inspection or workspace asset metadata | Root `data-width`, `data-height`, `data-fps`, `data-duration`. Keep a constant source's rational rate, such as `30000/1001`. For a variable-rate source, inspect timestamps and choose and record a suitable supported output rate rather than copying the advertised maximum. Use the measured picture duration, not a longer audio container |
| Hard cuts | Consecutive frame inspection (optionally seeded by `ffmpeg` scene-change timestamps) | Candidate cut points are only a first draft; verify each candidate against adjacent source frames. Films built on gradients, growth, and morphing have few cuts, so segment further by picture content |
| What changes when | Timestamped contact sheets plus targeted consecutive frame windows (and `ffmpeg` silence/onset checks for audio) | Appearance, disappearance, change and hold times, sound onsets and beats; shows which windows need frame-by-frame reading |
| Frame samples | Dense frame extraction (`ffmpeg` range/crop) or timestamped asset frame reads around transitions | Entry direction and style, on-screen change, exit, edge treatment |
| Motion curve | Consecutive frames across a single moving object's start-to-settle span | Track start, end, duration, overshoot, and easing shape (such as a matching GSAP ease); multiple phases, constraints, or procedural motion may need a richer representation than one tween |
| Text size | Side-by-side frame crops comparing original ink bounds against rendered preview frames | Adjust size, tracking, or layout. Substitute fonts are usually wider; compare numerals too |
| Background and colour | Color sampling across multiple regions and timestamps of decoded frames | The background fills most of the frame. Sample it at several moments and match the gradient direction and light-to-dark falloff |
| Crop an asset | Extract or crop a clean frame from its largest, sharpest moment, then attach via the host's supported workspace asset path | Photos, screenshots, logos, and avatars that belong as local visual materials rather than reconstructed primitives |

Use actual source timestamps, or the zero-based frame index divided by the exact rational fps for constant-rate footage. For variable-rate footage, map actual presentation timestamps onto the recorded output rate. Keep enough precision for the runtime's sampling convention, and check adjacent rendered frames around sensitive boundaries instead of applying one truncation rule to every timeline.

Look for texture where the reference has it:

- **Depth layering:** how much blurrier and darker a back layer is than the front at the same moment; inspect cropped frames of the background layer alongside the foreground.
- **Highlights:** how bright the brightest part is (near pure white, or grey); inspect highlight luminance and color values on representative frames.
- **Motion blur:** direction and length on fast-moving frames; inspect consecutive frames during peak velocity.

Reproduce what is there; do not add effects for polish.

## Choose an editable representation

Choose source and component boundaries through shared behavior. Objects sharing geometry, state, layout, or motion can form one SVG, Canvas, Three.js scene, or native composition; independent contributions can stay separate. There is no requirement for one clip per object, one composition per cut, one tween per move, or a fixed number of poses. Keep relative scene time distinct from the root timeline.

Choose the representation from the appearance and behavior that make each region recognizable. Use clear source views and adjacent frames to obtain visible bounds, texture, typical and extreme feature sizes, motion direction and travel, holds, and event timing. Keep these observations next to the source controls they drive in the working notes.

A stationary boundary can contain scrolling content, changing illumination, or a deforming surface. Preserve recovered texture with local-coordinate transport, masks, aligned content fields, or deformation, according to that source behavior. Derive procedural marks from observed shape, size, spacing, color, and exposure, and carry these properties through movement and transitions. A material crop has a source position and visible pixel bounds; preserve its crop offset and transparent padding when placing, scaling, and reusing it in scene coordinates.

Keep content the user will change easy to locate: wording, brand, images, named objects, and their motion. Use meaningful source names and declare common edits as root variables so the Studio Variables panel shows them. Variables are shortcuts, not an editing whitelist; HTML/CSS/JS source remains authoritative. Format authored source as readable multi-line code.

Use code for controlled text, geometry, and motion. Consider supplied or recovered photos, artwork, rendered imagery, environment detail, logos, screenshots, and textures as local spatial materials when their appearance stays unchanged, and distinguish editable text from artwork that needs an asset replacement. Compare recoverable material and proposed geometry at a clear pose, including contour, surface detail, and surrounding structure, before choosing the representation. Drive observed changes with editable paths, masks, camera, deformation, or content controls, and check the newly exposed areas. Choose 2D, perspective layers, or real 3D according to the observed behavior and the needed edits, not the number of perspective shots. Canvas/WebGL follows the motion engine's deterministic seek and readiness contract: derive the picture from input time and settings, including deterministic randomness, so the same time always renders the same frame.

For small objects whose shape carries meaning, inspect a close crop before choosing the geometry. Match the silhouette, concavities, orientation, proportions, stroke, and attachment to nearby labels, not just the color and bounding box. For example, a mouse pointer with an inset is not a solid triangle; rotating the triangle cannot restore the missing contour. Use an editable vector path or an appropriate visual asset when a CSS primitive cannot represent the observed shape. Check repeated instances and changed states against the reference.

Do not pass off playback of the entire reference, a full-frame image sequence, editable content baked into a background, or an unadaptable per-frame contour transcription as a rebuild. Judge independent assets by their purpose and effect on intended edits, not crop area alone. Time-driven functions, loops, arrays, simulations, and shape interpolation are valid when the content stays reasonably editable.

## Text and fonts

- Preserve type character: geometric shapes, contrast, x-height, and stroke terminals. Start with fonts already supported by the motion runtime and [font guidance](fonts.md); when none fits, use another available font whose license permits the use through the project's supported boundary, as [Typography](typography.md#use-the-face-that-was-chosen) describes. Record any substitution in the working notes.
- When replaceable text uses distinctive lettering (pixel, stencil, wide, or hand-built wordmark), make any new word settable in that same style: the closest face of the same kind, or lettering built so other words can be set with it. Vectorising only the reference's own word leaves every later edit in a plain fallback font.
- Keep editable wording as addressable text. A calligraphic logo or stylized artwork can be an image or vector asset instead; note where it is replaced. Do not build a new font just to keep everything as text when an independent asset meets the task.

## Check fidelity and edit dependencies

When the selected workflow's scope includes comparing with the reference, compare source and rendered frames at the same actual timestamps. Fix concrete issues such as omitted content, wrong text, broken assets, and incorrect timing. When two consecutive fixes for the same issue do not visibly reduce the difference at the same moment, change the approach once; if that also fails, record the issue in the working notes and move on. Recording a remaining defect is not evidence that it passed.

Verify hard cuts against adjacent source frames, then inspect the rendered boundaries. Restore a missing original hard cut unless the user requested a change; do not accept accidental smoothing or a detector's false positive as intended behavior. When the selected workflow requires a cut audit, compare verified cut timestamps on both the reference and the rendered output and pair each verified reference cut with a rendered cut within about three frames. Inspect every unpaired cut on both sides: restore it, or record its time and what the viewer sees instead in the working notes. Fast collage and montage passages lose quick cuts most often.

When an image changes, inspect its crop, masks, and coupled effects. When wording changes, inspect wrapping and reading time. When a scene's duration changes, update dependent scene starts and media timing. When a brand or named object appears several times, check all relevant appearances. Preserve unrelated content.
