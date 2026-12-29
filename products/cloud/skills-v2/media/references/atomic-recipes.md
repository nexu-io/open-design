# Atomic Multimodal Recipes & Prompt Craft

Apply this guide for specialized atomic edits and non-image modalities: transparent cutouts, studio relighting, multi-reference compositing, camera-controlled video generation, and 3D GLB / 3D world generation.

## 1. Transparent background cutout (`remove-background` / transparent PNG)

1. **Prefer native transparent output when supported:** Inspect the live image model list and schema first. If an available image-edit model explicitly advertises transparent background support, pass the transparent background option together with PNG or WebP output (never JPEG) and reference the exact source image.
2. **Strict subject fidelity:** Explicitly instruct to preserve the original silhouette, translucent glass/bottle reflections, printed labels, and exact typography without redrawing or re-hallucinating logos or packaging copy.
3. **Fallback when native alpha is unavailable:** Request a clean, uniform pure-matte chroma backdrop contrasting sharply with the subject (never matching the subject's colors), then run deterministic alpha matting/flood-fill cleanup in the sandbox to output a true RGBA transparent PNG and inspect edges visually.

## 2. Studio relighting & commercial product compositing (`relight` / `image-edit`)

- **Lock object identity first:** Pass the original product image as the primary reference and state explicitly what must stay pixel-faithful (bottle shape, transparent liquid refraction, label text, brand logo, color).
- **Specify physical lighting rather than vague buzzwords:** Name light direction, key-to-fill ratio, surface material reflection, and shadow contact (e.g., "soft top-right rim light with crisp specular highlight along the glass edge, grounded contact shadow on dark matte charcoal stone plinth, zero extra logos").
- **Localized edit / theme restyle:** When removing an unwanted element (such as a bottom promo banner) or shifting light-to-dark theme on an existing Chinese/English poster, name the exact region to remove/expand and explicitly lock every retained text string to prevent glyph corruption.

## 3. Multi-reference consistency (characters, style transfer, multi-shot)

- Pass the approved hero reference image on every downstream turn (sprite variants, character portraits, angle shifts, or video first-frame shots).
- Reuse identical style descriptors, palette hex codes, line-weight rules, and lighting tags across all variants.
- When generating paired assets for a game or campaign (e.g., 1:1 icon + 16:9 banner + transparent character sprite), keep the exact aspect ratio and framing requirements distinct per file while locking palette and motif consistency.

## 4. Standalone video clips (`text-to-video` / `image-to-video`)

- Use standalone video generation ONLY for raw AI video clips (5–10s cinematic shots, image-to-video animation). For multi-scene editable motion films, typography/subtitle MG videos, or template adaptation, use the `video` skill instead.
- **Image-to-video fidelity:** Pass the exact source frame as the first-frame anchor; describe physical motion, camera movement (slow push-in, tracking pan, locked tripod), and environmental dynamics (wet track reflections, subtle cloth sway) without changing the anchored subject's geometry or identity.
- **Camera & multi-shot prompting:** Keep one clear camera verb per clip; specify pacing (slow-motion vs. real-time), lens feel, and continuity cues across shots.

## 5. Standalone 3D assets & 3D worlds (`3d-asset` / `3d-world`)

- **3D prop/character GLB (`text-to-3d` / `image-to-3d`):** Describe a single isolated object centered in frame, clean silhouette, watertight geometry, PBR materials, front-facing neutral pose, and zero floating ground clutter. Prefer passing a clean front-view reference image when precision matters.
- **Concurrency & budget discipline:** Keep parallel 3D generation bursts small (at most 2 concurrent tasks per turn) because 3D/world runs are slow and costly. Never resubmit a timed-out job with a new request identifier—check/recover the existing task first.
- **Verify delivered `.glb`:** Confirm the file exists as a valid non-empty `.glb`, inspect scale/orientation/texture completeness, and verify watertight appearance (no severe inverted faces or broken textures) before handoff.
