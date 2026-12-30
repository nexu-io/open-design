---
name: ai-music-video-mv
description: "Beat-synced AI music video workflow mapping BPM and song sections to visual pacing, optional vocal lip-sync cuts, and audio-locked assembly."
---

# AI Music Video & Beat-Synced Storyboard

For advice, beat maps, or script rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings, and quantity (via `dryRun: true` where supported), show the itemized total, and wait for explicit user approval. If a quote is unavailable, stop before spending. Requote and confirm any changes to the approved scope.

## 1. User Input Slots (1–3 Items)

- **Audio source (required)**: An existing song file/stem (MP3/WAV) OR a music brief (genre, BPM, mood, language, and optional original lyrics) to generate a master track.
- **Visual identity & concept (required)**: 1–3 artist or character reference images (or an aesthetic direction: neon performance stage, narrative romance, sci-fi drift, anime concert).
- **Format & segment length (optional)**: `16:9` widescreen MV or `9:16` vertical short MV; 15s hook teaser, 30s chorus cut, or 60–90s section.

If both audio and visual concept are missing, ask once concisely without technical jargon.

## 2. Musical Structure to Visual Pacing

Map visual cuts strictly to musical phrasing instead of arbitrary intervals:

| Section | Cut Cadence | Camera & Framing | Lighting & Energy |
| --- | --- | --- | --- |
| **Intro** | 1–2 holds (4–8 beats) | Wide establish or slow dolly-in | Backlit silhouette, haze tease |
| **Verse** | Steady narrative (4 beats / 2–4s) | `50mm` medium/close-up, grounded blocking | Restrained palette, story props |
| **Pre-Chorus** | Accelerating (2–4 beats) | Rising push-in, tighter eye-line | Pulsing rim lights, wind/particles |
| **Drop / Chorus** | Rapid impact (1–2 beats) or hero sweep | Hero orbit, crane reveal, low angle | Peak contrast, vibrant rim glow |
| **Bridge / Outro** | Decompressed hold (4–8 beats) | Slow pull-back or lingering close-up | Cool-down palette, clean fade |

### Creative Rules

1. **Audio-First Runtime Lock**: Measure exact audio duration first and verify `sum(shot.durationSec)` matches the target track window within ±0.5s.
2. **One Primary Camera Move Per Cut**: Assign one clear trajectory per 2–5s clip (dolly-in, orbit, lateral track, or locked performance); never combine conflicting moves.
3. **Selective Vocal Lip-Sync**: Route only front-facing singing close-ups through lip-sync; render wide stage shots, silhouettes, instrument inserts, and B-roll via standard image-to-video or reference-to-video for higher visual stability.
4. **Continuity & Lyric Safe Zones**: Keep artist wardrobe, hair, and color arc anchored across sections; reserve the bottom 18–22% (`9:16`) or lower third (`16:9`) for optional kinetic lyrics.

## 3. OpenDesign Kernel v2 Workflow

1. **Discover & Ingest**: Call `opendesign_project_read` and `opendesign_discover(target="models")` to select live `available: true` image, video, music, and lip-sync models. Import user audio and artist references with `opendesign_asset_write`; measure exact duration via `opendesign_asset_read`.
2. **Beat Map Plan (Zero Spend)**: Deliver a section-by-section table (`Shot # | Section | Timecode | Duration | Framing & Camera | Action | Lyric Cue | Lip-Sync Y/N`) and wait for sign-off.
3. **Author TV Canvas DAG (Zero Spend)**: On production request, write the idle graph with `opendesign_studio_action(studio="tv", action="canvas_author")`: Column 0 master music track + lyrics script -> Column 1 locked artist & set anchors -> Column 2 section keyframes (`image`) -> Column 3 beat-matched clips (`video`) + optional vocal lip-sync nodes -> Column 4 editor assembly. Validate wiring with `opendesign_verify`.
4. **Quote & Staged Render**: Quote live rates via `opendesign_studio_action(studio="tv", action="stage_produce")` (`dryRun: true`) or planned `opendesign_capability_run` calls, display the itemized total, and wait for explicit approval. Offer rendering one representative chorus shot first (`opendesign_job_read` + `opendesign_asset_read`) before executing the full batch.
5. **Assemble & Present**: Stitch cuts locked to the primary music stem (in TV editor or Motion Studio via `opendesign_project_write` / `opendesign_file_write` for stylized lyric captions), verify sync and runtime with `opendesign_asset_read` and `opendesign_verify`, and present via `opendesign_present`.

## 4. Guardrails & QA Checklist

- [ ] No third-party copyrighted lyrics or celebrity likenesses cloned without rights.
- [ ] Visual transitions land cleanly on downbeats/drops; runtime matches audio segment.
- [ ] Artist identity, wardrobe, and color arc stay consistent across every section.
- [ ] Lip-sync restricted to singing close-ups with zero jaw flicker or silent-beat lip drift.
- [ ] Live quote shown and explicitly approved before any paid sample or batch render.
