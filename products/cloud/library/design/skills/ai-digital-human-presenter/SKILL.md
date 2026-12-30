---
name: ai-digital-human-presenter
description: "Consent-first digital human presenter workflow turning an authorized portrait and script or voice track into lip-synced talking-head video with captions."
---

# Digital Human Lip-Sync Presenter

For advice, script edits, or pacing reviews, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings, and quantity (via `dryRun: true` where supported), show the itemized total, and wait for explicit user approval. If a quote is unavailable, stop before spending. Requote and confirm any changes to the approved scope.

## 1. Consent, Likeness Rights & Disclosure Gate

- **Authorized likeness only**: Animate only a portrait or base clip the user owns or has explicit permission to use (the user themselves, a consented team member, or an original synthetic studio avatar).
- **Zero unauthorized impersonation**: Refuse cloning or lip-syncing real public figures, celebrities, or third-party individuals without documented consent.
- **Transparent labeling**: Ground all product/factual claims strictly in user-provided info and recommend clear AI-presenter disclosure for testimonials, ads, or news-style explainers.

## 2. User Input Slots (1–3 Items)

- **Authorized portrait or base clip (required)**: 1 clean front-facing portrait photo or steady talking-head clip (even studio light, unobstructed mouth/eyes, chest-up framing) OR an original synthetic avatar brief.
- **Spoken script or voice audio (required)**: Final script (with language and delivery tone) OR a clean recorded voice track.
- **Format & overlays (optional)**: `9:16` vertical social, `16:9` course/keynote, or `1:1` square; optional lower-third name/title and B-roll assets.

## 3. Talking-Head Staging & Lip-Sync Craft

1. **Portrait Geometry**: Frame chest-up with eyes near the upper-third line, 10–15% headroom, level shoulders, and soft background separation. Flag extreme profiles, sunglasses, hands/mics covering the mouth, or flickering backlight before spending credits.
2. **Breath-Aligned Script Pacing**: Target natural speech speed (~130–155 English words/min or ~220–250 Chinese chars/min). Break monologues over 12s into 6–10s segments with 0.3–0.5s natural breath pauses so animation preserves authentic blinking, subtle nods, and crisp jaw articulation.
3. **Anti-Fatigue Cutaway Rhythm**: Keep retention high without breaking lip-sync credibility:
   - Use subtle `108–115%` punch-ins centered above the eyes on key claims or numbers.
   - Cut to 2–4s product photos, UI screens, or metric cards every 8–15s while voiceover continues underneath.
   - Show a clean lower-third name/title card for 1.5–2.5s near the opening.
4. **Caption Safe Zones**: Position synced captions over the lower chest (`bottom 15–22%`), strictly clear of the chin, mouth, and platform edge UI, at 1–2 concise lines per beat.

## 4. OpenDesign Kernel v2 Workflow

1. **Discover & Validate**: Call `opendesign_project_read` and `opendesign_discover(target="models")` to select live `available: true` portrait/video, TTS, and lip-sync models (checking portrait policies before spending). Import portrait, voice, and B-roll assets with `opendesign_asset_write`; inspect dimensions and audio length with `opendesign_asset_read`.
2. **Timed Presenter Plan (Zero Spend)**: Deliver a segment table (`Segment # | Timecode | Spoken Copy | Framing / Punch-In | B-Roll / Lower-Third | Audio Source`), confirm likeness rights, and wait for sign-off.
3. **Author TV Canvas DAG & Scoped Quote (Zero Spend)**: On production request, author the idle workflow via `opendesign_studio_action(studio="tv", action="canvas_author")`: Column 0 timed script -> Column 1 portrait anchor / base clip + B-roll -> Column 2 voiceover segments (imported or TTS) + ducked BGM -> Column 3 lip-synced video segments -> Column 4 master editor + `.srt` captions. Validate via `opendesign_verify`. For TV canvas production, quote live rates specifically via `opendesign_studio_action(studio="tv", action="stage_produce", params={ dryRun: true, nodeIds: [...] })` — for videos over 15s, scope `nodeIds` strictly to the first 5–10s sample segment first so the full batch is never queued prematurely. Show the itemized total and wait for explicit approval before submitting `stage_produce` with that confirmed `quoteId` (use standalone `opendesign_capability_run` dry-run quotes only when generating a single clip outside a TV canvas).
4. **Sample-First Check & Remaining Render**: Inspect the approved 5–10s sample (`opendesign_job_read` + `opendesign_asset_read`) for lip-sync accuracy, teeth/jaw stability, and voice cadence; only after the sample passes, requote (`dryRun: true`) and obtain explicit approval for the remaining segment `nodeIds` before submitting the rest of the canvas.
5. **Overlay Polish & Present**: Layer kinetic captions, lower-thirds, or slide cutaways in Motion Studio (`opendesign_project_write` / `opendesign_file_write`), run `opendesign_verify`, and present master MP4 + `.srt` via `opendesign_present`.

## 5. Guardrails & QA Checklist

- [ ] Likeness and voice authorization confirmed; zero unauthorized real-person impersonation.
- [ ] Lip sync lands within ±2 frames with clean teeth/jaw motion and natural eye blinks.
- [ ] BGM ducks cleanly under speech so vocal intelligibility stays sharp.
- [ ] Captions and lower-thirds stay clear of the mouth, chin, and platform UI.
- [ ] Live quote explicitly approved before any sample or full render.
