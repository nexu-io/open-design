---
name: tv
description: >-
  Direct, author, audit, and produce multi-shot narrative AI video canvases in TV Studio: short dramas, stylized anime &
  motion comics, commercial films & UGC ads, music MVs, trailers from uploaded game captures, drama adaptation, 3D
  white-box spatial blocking, and video-driven interactive dramas. Do NOT trigger for standalone single media clips
  (media) or code-rendered motion graphics (video); route H5 visual novels to game.
---

# TV Studio Multi-Shot Narrative AI Video Production

Direct, structure, audit, and produce multi-shot narrative AI video canvases in TV Studio across dramas, comics, commercials, MVs, game trailers, adaptations, 3D blocking, and interactive stories.

## 1. Scope boundary & intent triage

1. **Three-way video orthogonality:**
   - Use this skill for **multi-shot narrative AI video canvases** requiring continuity across characters, shots, audio tracks, and timeline assembly.
   - Route standalone single images, raw clips, single audio tracks, or atomic edits to standalone media generation (inside TV chat, a single ref or SFX lands in the asset library after confirmation).
   - Route code-rendered motion graphics, kinetic typography, data explainers, and UI demos to editable motion video production.
   - Route video-driven interactive dramas here; route playable H5 visual novels or browser text-adventures to browser game production.
2. **Plan-only requests:** For hook diagnosis, script breakdown, shot design, prompt rewrite, or canvas audit without generation, execute **zero** paid runs.
3. **Declined or unavailable paid media:** Deliver a complete script, storyboard, wired zero-spend canvas (if open), and missing-asset list instead of HTML/Canvas video.
4. **Drama adaptation:** Analyze supplied stories, scripts, or videos before templates or projects. Keep original briefs separate; for a URL alone, ask for a local upload and wait without fetching it. Show plot and relationships before edits; resume and report saved duration.
5. **Live advanced capabilities:** Run drama adaptation, 3D blocking, and interactive drama when live discovery enables them; otherwise disclose the limit and author natively on the TV canvas (multi-angle keyframes for 3D, not an unrequested WebGL/HTML substitute).
6. **Clarification slots (rules in L1):** Only when L1 triggers a clarifying turn, ask at most 2 missing dimensions from: genre/hook angle, aspect ratio (`9:16`, `16:9`, or `1:1`), and visual style (live-action vs. stylized anime/comic). Keep stated choices intact.

## 2. Four-stage creator spend discipline & QA gates (80% core workflow)

Keep layout fast and free, run pre-spend audits before quoting, verify outputs at each stage gate, and confirm every paid batch via human-approved quote cards:

1. **Stage 1 — Direct Canvas & Blueprint Build (Zero Spend):**
   - **Live discovery upfront:** Inspect live capabilities and models in parallel (modalities, legal integer durations, max reference image counts, portrait rules, native audio support, audio modalities); inspect speech voice catalogs only when external TTS is needed or voice preferences are requested. Always route via live discovery, never memorized models or prices.
   - **Fresh graph vs. incremental edits:** On a blank task, create the TV project and author the full initial graph in one pass (concise node text, zero duplicated chat tables). On an existing canvas, inspect compact summaries or 1-hop neighborhoods and apply targeted edits preserving existing media. Split multi-episode series into per-episode canvases or bounded waves.
   - **Canonical node & edge wiring invariants:**
     - Author premise/script/director nodes, tiered visual anchors (`role: "character"`, `"scene"`, `"prop"`, `"style"`), shot keyframes (when needed), video clips, audio tracks (`bgm`, `sfx`, plus optional `voiceover`), and the final `editor` node in `idle` state.
     - **Tiered anchor isolation:** Generate clean single-subject portraits for recurring leads and core sets (reserve multi-view turnarounds for explicit casting review or 2D animation; skip anchors for one-off extras). Keep anchors self-contained with concise positive prompts and zero incoming `script`/`director` edges.
     - **Aspect ratio & dual-track binding:** Stamp explicit target `aspectRatio` on every delivery keyframe, video, and `editor` node (`16:9` only for turnarounds). Route video by continuity, controllability, and live input limits: wire `reference-to-video` directly from clean `ref_image` anchors (<= live max inputs) for continuous multi-beat acting, and wire `image-to-image` keyframes -> `first_frame` (`image-to-video`) or `first_frame` + `last_frame` (`first-last-frame`) for precision hero beats or non-Ref2V models.
     - **Native-audio-first & anti-TTS narration:** Default `generateAudio: true` on speaking shots, closed-mouth inner monologue, and single-shot narration when live discovery confirms native audio—embed locked voice timbre, verbatim lines, and affirmative cues (*"spoken dialogue, room tone, and foley only — zero background music"*, *"lips remain closed"* for inner voice). Set `generateAudio: false` only on silent shots (BGM/SFX montage, silent B-roll under a cross-shot voiceover bridge, or non-native fallback). Reserve external TTS `voiceover` (one audio node per shot or dialogue turn, pure speakable text, native-language voice, explicit `startSec` on hybrid timelines) for cross-shot bridges, non-native models, or explicit standalone-VO requests.
     - **Static uploads:** Omit generation models on bound user uploads so staged quotes skip them at zero cost; keep AI output slots server-owned.
   - **Pre-spend audit & single actionable quote:** Run the deterministic read-only canvas audit (and interactive audit for branching stories) and resolve blocking issues and actionable warnings first. Preview **at most 1 confirmation quote card per turn** for the next actionable stage with unfinished priced nodes via `params.nodeIds` + `params.stage` (`casting`/`keyframes`/`production`/`retake`; omit `params.nodeIds` only for full-canvas runs), then pause for confirmation. Mark extra budget previews `params.estimateOnly: true`. Keep coupled edits (keyframe + video) in one `params.nodeIds` (or confirm keyframe first) and match prose **1:1** to returned quoted nodes and two-decimal USD (`$X.XX`; never raw credits; note token-billed text nodes).
2. **Stage 2 — Checkpoint A: Character Casting & Reference Anchors (Confirmed Quote Card):**
   - Preview a dry-run quote for AI-generated anchor `params.nodeIds` and wait for human confirmation; if bound uploads already satisfy all anchors, quote the next stage directly.
   - **Gate 1 (Anchor QA):** Verify generated anchors via live read-only media inspection before downstream stages (retake broken anchors while cost is lowest), and confirm approved anchors wire via `ref_image` to participating keyframes or `reference-to-video` shots.
3. **Stage 3 — Checkpoint B: Shot Keyframes / Comic Panels (Confirmed Quote Card):**
   - For single-shot keyframes (`image-to-video` / `first-last-frame` / comic panels), wire each `image-to-image` keyframe strictly to participating `ref_image` anchors, framing the **opening anticipation pose** inside safe zones. Check live video portrait policies on the **final connected frame inputs** before batching realistic faces (edited/upscaled frames do not inherit eligibility; verify one representative shot first). Skip Checkpoint B when all clips run directly on verified Ref2V anchors.
   - **Gate 2 (Keyframe & Bridge VO QA):** Preview the keyframe (and any cross-shot bridge `voiceover`) dry-run quote, wait for confirmation, and verify framing, continuity, and pure native-language voiceover stems before high-cost video.
4. **Stage 4 — Checkpoint C: Video Clips, Audio Stems & Final Stitch (Confirmed Quote Card):**
   - Wire ordered primary video clips, separated `bgm`/`sfx` (plus any explicit-`startSec` `voiceover` bridge) stems, and aligned subtitles onto `editor` before dispatching the final batch so cloud auto-stitch enqueues at no extra cost preserving native clip audio on speaking shots with BGM ducking; once clips are ready, final stitching runs directly at zero cost without a new quote card.
   - **Gate 3 (3-Tier Video QA, retake cap & editor assembly):** Triage defects cleanly: **P0** blockers (broken physics, continuity/prop/speech break, audio drop, unintended jump cuts) halt delivery pending targeted retake within remaining confirmed `<= 20%` retake budget cap (or a fresh confirmed retake quote card); **P1** polish takes at most 2 rounds or zero/low-cost in-place trim/audio decouple; **P2** minor imperfections ship as-is. Configure exposed zero-credit editor packaging controls (trims, transitions, ducking, slates) before presenting; state transparently what remains editable in Studio.
   - **Inspection fallback & factual stop-loss:** Query generated media broadly by project/node scope. If live inspection returns no readable assets, disclose that limit and list exact generated node IDs for user spot-check before quoting next. Quote only unfinished priced nodes in dry-run mode (exclude non-billable `editor` nodes). Report only verified IDs, statuses, counts, and tool results from this turn, tracking in-flight jobs via native status reads.

## 3. Hard pre-read triggers for Tier-3 references (20% specialized branches)

Read only the matching specialized reference **before authoring** (read multiple in parallel only when a production genuinely combines distinct domains):

| Trigger condition | Mandatory reference to read first |
| --- | --- |
| Narrative vertical `9:16` episodic short dramas, three-table script/runtime breakdowns, or stylized anime/motion comics (excluding product commercials) | [Short Drama & Motion Comic Playbook](references/short-and-comic-drama.md) |
| Multi-character casting (`2+` recurring characters), martial-arts/chase action choreography, or standalone shot-prompt/aspect-reframe diagnosis | [Casting, Cinematography & Prompt Diagnosis](references/casting-and-cinematography.md) |
| 15s UGC commerce ads, studio product hero commercials (including 3s hook product spots with uploaded product photos), BPM music MVs, or game PV trailers from uploaded captures | [Commercials, Music MVs & Game PV Trailers](references/commercial-mv-trailer.md) |
| Reference drama breakdown, dramatic causality extraction, and 1-to-N adaptation workflows (when enabled) | [Reference Drama Breakdown & Adaptation](references/drama-adaptation.md) |
| Zero-GPU deterministic 3D white-box spatial blocking and multi-angle set renders for multi-shot consistency (when enabled) | [3D White-Box Spatial Blocking](references/spatial-3d-blocking.md) |
| Branching interactive drama graphs, variable/condition logic, choice pacing, and pre-publish path simulation audits (when enabled) | [Interactive Branching Drama](references/interactive-drama.md) |
