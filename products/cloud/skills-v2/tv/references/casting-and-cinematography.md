# Casting, Cinematography & Canvas Audit

Visual-direction standards for tiered character/scene anchor locking, motivation-driven cinematic acting, combat choreography, zero-spend prompt reframing, and mandatory pre-spend canvas wiring audits.

## 1. Character & scene anchor purity and reference consistency

Prevent face, wardrobe, prop, and environment drift across multi-shot narratives by locking clean anchors in Stage 1–2 before generating downstream keyframes or video sequences:

1. **Three unmistakable visual invariants per lead:** Define hair silhouette, signature garment color/material, and one memorable permanent accessory or visual trait (carried consistently across transformations or episodes) so `image-to-image` and `reference-to-video` models maintain identity cleanly.
2. **Tiered anchor & scene purity:**
   - **Anchor isolation:** Keep `character`, `scene`, `prop`, and `style` anchor nodes self-contained with concise visual descriptions and zero incoming `script`/`director` edges so narrative scripts never turn anchors into multi-panel comics or caption posters.
   - **Clean single-subject portrait vs. casting turnaround:** For direct `reference-to-video` and `image-to-image` wiring, prefer a **clean single-subject portrait** (neutral softbox lighting, unobstructed full-body or 3/4 view matching the canvas orientation, zero transient single-shot props) so video models never inherit split-screen grid artifacts. Generate a `16:9` or `4:3` multi-view turnaround sheet (*clean light gray cyclorama background, front, 3/4 side, back, neutral expression*) **only** when the user explicitly asks for casting review or 2D animation model sheets.
   - **Spatial interior room views (capacity-gated):** For recurring interior dialogue sets, anchor one clean empty-room 3/4 view; add the opposite diagonal 3/4 reverse-angle wall view **only** when live model `maxInputImages` has headroom after reserving reference slots for all participating actors. Wire **only the single camera-facing wall** into static `image-to-image` keyframes (preventing wall confusion), and wire both opposite views into multi-shot `reference-to-video` shot-reverse-shot scenes only when input capacity permits.
   - **Affirmative visual & acoustic descriptors:** Specify concrete visible traits (silhouettes, materials, masks, mist, lighting temperature) rather than negated anatomy phrases that accidentally summon the excluded feature. Concise structural guardrails for audio and framing (*"spoken dialogue, natural room tone, and diegetic foley only — zero background music"*, *"lips remain closed for inner monologue"*) are encouraged.
   - For user-uploaded actor photos or illustrations, wire them directly as reference inputs without overwriting the original upload.
3. **Vocal identity & casting map:** Lock a concise vocal-timbre cue (gender, age, pitch, pace, emotional grain) per recurring character for native audio-video prompts (`generateAudio: true`). When external TTS is required (cross-shot narration bridges or non-native-audio models), pick distinct native-language voices from the live speech catalog matching the script language and recheck compatibility whenever switching speech models.
4. **Explicit turnaround-to-keyframe wiring (single source of truth):** Connect every approved character anchor, recurring antagonist/entity anchor, and active scene anchor directly into its participating downstream visual nodes via `ref_image` edges—either into `image-to-image` shot keyframes (single-shot auxiliary track) or directly into `reference-to-video` video nodes (multi-shot primary track, strictly within live `maxInputImages` with participating actors prioritized first). Wire only entities and locations appearing in each shot. Keep `image-to-video` nodes wired strictly to `first_frame`, and enable `first-last-frame` (`first_frame` + `last_frame`) or `reference-to-video` multi-reference edges only when live discovery confirms support on the selected video model. Implicit consistency-lock metadata alone does not satisfy the pre-spend audit.
5. **Realistic-face portrait eligibility:** Inspect live video portrait restrictions on the **final connected input** of each shot (including character and scene edges) before batching realistic faces; edited/upscaled frames do not inherit source eligibility. Verify one representative shot first, and explain trade-offs before switching models on rejection.

## 2. Cinematic shot design, motivation-driven acting & camera grammar

Triage the user's need before drafting (zero spend for design-only requests):
- **Single keyframe still:** Freeze **only the opening anticipation beat immediately before motion begins** (keep post-impact outcomes and second timestamps out of the static frame), specifying composition, focal length, motivated light, texture, depth of field, and safe-zone clearance.
- **Single motion shot or multi-beat sequence:** Drive continuous physical progression (`initiating gesture -> action/contact -> witness reaction -> ending state`) with clear camera motivation, continuing forward from the prior cut without replaying completed gestures or triggering unintended mid-clip jump cuts.
- **3–6 shot sequence:** Continuous 180-degree axis, eyeline match, shot-size progression, prop presence/absence continuity, and explicit cut/transition triggers.
- **Prompt diagnosis:** Keep subject/dialogue intact, flag concrete defects, and output a drop-in rewrite.

### Shot-scale & lens pairing

| Shot scale | Typical lens | Best use in AI video |
| --- | --- | --- |
| Extreme Wide / Establishing (EWS) | 21–24mm | World reveal, skyline, architectural scale |
| Wide / Full Body (WS) | 28–35mm | Two-character blocking, pursuit geography |
| Medium Shot (MS) | 50mm | Dialogue exchange, over-the-shoulder confrontation, upper-body gestures |
| Close-Up (CU) | 85mm f/1.4 | Emotional turn, native spoken dialogue, subtle reaction |
| Insert / Detail (ECU) | 100mm macro | Clue or prop reveal (ring, blade, phone screen, data chip) |

### Motivation-driven acting & semantic trap avoidance

- **Psychological motivation + 1 observable visual anchor:** Instead of stiff muscle-by-muscle anatomical scripts or vague adjectives ("sad", "epic"), state the character's immediate inner motive paired with **one clear physical anchor** (e.g., *"holding back humiliation as eyes drop to the cracked watch, fingers whitening on the hilt"*), letting the video model synthesize organic facial micro-acting.
- **Avoid semantic expression traps:** Ambiguous words like *"cold smirk"* often render as friendly smiles—replace with concrete hostile tension (*"icy flat gaze, jaw clenched, zero smile, motionless mouth"*).
- **One primary camera move per beat:** Pair at most one clear camera trajectory per single shot (slow dolly-in, lateral tracking, gentle crane reveal, or locked tripod); inside planned multi-beat `reference-to-video` sequences, call out explicit shot-reverse-shot transitions cleanly.
- **Motivated lighting:** Specify light source, color temperature, and shadow falloff (cold cyan neon spill on wet asphalt vs. warm tungsten hallway key light, rim separation in rain mist, blue-hour dusk vs. diffused window light).

## 3. Action & fight choreography

Build readable, physically grounded combat, martial arts, and chase sequences without morphing limbs or broken geography:

1. **Preserve screen geography (180-degree axis):** Keep Fighter A driving left-to-right and Fighter B right-to-left across consecutive cuts unless an explicit orbital transition bridges the axis.
2. **Three-beat action grammar:** **Anticipation (0–1s)** weight shift/stance plant -> **Impact (1–3.5s)** clean strike vector, spark/debris reaction, controlled motion blur -> **Follow-through (3.5–5s)** recoil, dust settling, eyeline lock preparing the cut.
3. **First-last-frame geometry boundary & combo extensions:** Reserve `first-last-frame` (`first_frame` + `last_frame`, second image edge on `last_frame`) for tight spatial match-cuts, camera occlusions, or controlled action transitions where start and end frames share coherent perspective and subject scale (avoid forcing unrelated big-leap compositions through FLF); chain `video-extend` onto the preceding clip for continuous 8–10s combos.
4. **Impact foley layer:** Let native audio (`generateAudio: true`) capture organic contact foley when supported, and pair signature strikes or collisions with dedicated `sfx` audio nodes when live discovery reports SFX available.

## 4. Prompt diagnosis & aspect-ratio reframing (zero spend)

Audit weak prompts for five failure modes before spending credits:

1. **Conflicting camera instructions:** Multiple competing moves in one short clip -> distill to one clear trajectory.
2. **Unanchored subject drift:** Missing clothing/prop/lighting invariants -> bind back to project entities and explicit anchor-to-keyframe or anchor-to-Ref2V `ref_image` edges.
3. **Still-image buzzwords or outcome spoilers:** Replace static quality spam ("8k masterpiece") in video prompts with temporal physics and subject velocity; rewrite keyframes showing post-impact outcomes back to the pre-action opening beat.
4. **Aspect-ratio framing collision:** `16:9 -> 9:16` converts side-by-side two-shots into OTS/staggered depth with top ~10–15% title clearance, right ~20% interactive-rail clearance, and bottom safe-zone subtitle clearance; `9:16 -> 16:9` expands horizontal thirds and left/right blocking; `-> 1:1` centers hero geometry cleanly.
5. **Preserve user locks:** Keep exact spoken dialogue, brand copy, and explicitly selected model IDs intact; deliver root causes (max 4 bullets), before/after diffs, and updated aspect-ratio settings.

## 5. Dual-track 6-column DAG layout & pre-spend canvas wiring audit

Organize TV canvases left-to-right for readable inspection and deterministic execution:
- **Col 0:** Premise / brief `text`, `script`, or `director` node.
- **Col 1:** Tiered character portraits / turnarounds (`role: "character"`) and core scene/prop anchors (`role: "scene"` / `"prop"`), with zero incoming `script`/`director` edges.
- **Col 2:** Per-shot keyframe `image` nodes (+ optional image `upscale`), wired via `ref_image` from participating Col 1 anchors—**required** for the single-shot auxiliary track (`image-to-video` / `first-last-frame`) and **optional** for the multi-shot `reference-to-video` primary track (which wires directly from Col 1 clean anchors to Col 3).
- **Col 3:** Per-shot or multi-beat `video` nodes (`reference-to-video`, `image-to-video`, `first-last-frame`, `extend`, `upscale`, or capability-gated `lipsync`) with `generateAudio: true` on speaking/OS shots and `generateAudio: false` on silent/fallback shots.
- **Col 4:** Separated `audio` nodes (`bgm`, `sfx`, plus optional explicit-`startSec` cross-shot `voiceover` bridges).
- **Col 5:** Final `editor` timeline/stitch node receiving all primary video clips, audio stems, and aligned subtitles.

### Five-point pre-spend wiring audit checklist

Always run the deterministic read-only canvas audit before quoting Stage 2–4 spend and report findings grouped into **Blocking Issues**, **Warnings**, and **Proposed Repairs**:

1. **Anchor isolation & reference integrity:** Zero `script`/`director` edges into `character`/`scene`/`prop`/`style` anchors; zero missing file references; every participating shot carries explicit incoming `ref_image` edges (respecting live `maxInputImages`) from its character and scene anchors into either its `image-to-image` keyframe or its `reference-to-video` node.
2. **Edge & mode contract parity:**

| Target node mode | Required upstream inputs |
| --- | --- |
| `image` (`text-to-image`) | Self-contained visual prompt (or optional `text`/`script` for non-anchor shots only) |
| `image` (`image-to-image` / edit) | At least 1 upstream `image` or attached reference asset |
| `image` (`upscale`) | 1 upstream `image` |
| `video` (`image-to-video`) | 1 upstream `image` (first frame) |
| `video` (`first-last-frame`) | 2 upstream `image` nodes (second wired to `last_frame`) |
| `video` (`reference-to-video`) | At least 1 upstream reference `image` (<= live `maxInputImages`) + Ref2V-capable live model |
| `video` (`lipsync`) | Both 1 upstream `video` AND 1 upstream `audio` (only when live discovery confirms lipsync) |
| `video` (`extend` / `upscale`) | 1 upstream `video` |
| `editor` | At least 1 upstream `video` + optional `bgm` / `sfx` / `voiceover` audio stems |

3. **Explicit aspect-ratio parity:** Every delivery `image`, `video`, and `editor` node explicitly declares the canvas target `aspectRatio` (landscape turnaround sheets and static bound uploads exempt; explicit `auto` allowed on frame-anchored `video` nodes); flag drift across nodes feeding the same `editor`.
4. **Audio purity, language match & duration accounting:** External TTS `voiceover` nodes contain strictly speakable lines with zero embedded tone/acting directions and match the script's spoken language (preferring native `generateAudio: true` for single-shot dialogue/OS); sum only primary shots feeding `editor`, excluding unattached A/B sibling branches.
5. **Clear node-state reporting:** Separate nodes honestly into `Unconfigured / Missing Refs`, `Ready (Idle, Zero Spend)`, `In-Flight`, and `Verified Output` (valid non-zero playable media).
