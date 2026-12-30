---
name: novel-to-short-drama
description: "Plan-first pipeline adapting novel chapters into vertical 9:16 short dramas with locked cast bibles, continuous actor blocking, and TV canvas staging."
---

# Novel Chapter to Vertical 9:16 Short Drama Pipeline

For chapter analysis, adaptation plans, scripts, or shot revisions, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings, and quantity (via `dryRun: true` where supported), show the itemized total, and wait for explicit user approval. If a quote is unavailable, stop before spending. Requote and confirm any changes to the approved scope.

## 1. Plan-First Boundary & User Inputs (1–3 Items)

Default to **text-only planning first** (zero canvas writes, zero spend): deliver the Causality Breakdown, Cast/Scene Bible, and Episode Shot Script before staging TV canvas nodes or quoting renders.

- **Source text (required)**: A novel chapter, web-fiction excerpt, or serialized episode outline.
- **Episode scope & tone (optional)**: Runtime (default 60–90s `9:16`), genre (suspense, period palace, sci-fi, romance), and visual style (live cinema, guofeng anime, 3D CG).
- **Cast/style refs (optional)**: Existing portraits, moodboards, or prior episode assets for continuity.

## 2. Four-Stage Short-Drama Adaptation Craft

1. **Stage 1 — Causality & Cast Distillation**: Extract one dramatic chain (`motivation -> triggering physical action -> witness reaction -> visible consequence`). Cut subplots and inner monologue; keep the chapter's real turning event unless the user requests a pivot. Cap active cast at **≤ 5 leads** and **1–3 concrete locations**.
2. **Stage 2 — Vertical 9:16 Screenwriting**: Open *in media res* on immediate visual conflict—cut "three years earlier..." summaries. Write oral dialogue where each line forces the listener to react or shift tactics. Avoid rigid fixed shot-length or character-count caps; size beats to true performance pacing and end on a visible consequence or cliffhanger.
3. **Stage 3 — Continuous Directing & Lip-Sync Anti-Drift**:
   - Choreograph each scene as a silent-readable continuous physical event before cutting (blocking, prop ownership, eyelines, 180° axis, shot-size alternation) rather than a static slideshow.
   - Separate **`visualPrompt`** (freezes only the opening beat before motion, framing subjects in the upper two-thirds with the **bottom 20–25%** clear for subtitles) from **`motionPrompt`** (`initiating gesture -> contact/movement -> witness reaction -> ending state` + one motivated camera move).
   - **Multi-face lip-sync anti-drift**: When 2+ faces share a speaking frame, direct that **only the active speaker's mouth moves while listeners keep mouths closed and react with eyes/posture** (or frame over-the-shoulder). Keep mouths closed in silent reactions, narration, and inner monologue.
4. **Stage 4 — Model-Aware Production & Surgical Repair**: Lock recurring `character` portraits, `scene` anchors, and distinct voices before shot frames. Inspect live model limits (`durations`, `max_input_images`, audio support, portrait policy) via `opendesign_discover(target="models")`. Run a 1–2 shot previz trial before full renders; fix and re-run only Shot `#k` on failure.

## 3. OpenDesign Kernel v2 Workflow

1. **Deliver Script Blueprint (Zero Spend)**: Read series context via `opendesign_project_read` and import cast refs via `opendesign_asset_write`. Present: (a) Causality Chain, (b) Cast & Scene Bible (≤ 5 leads, 1–3 sets), and (c) Shot Script Table (`Shot # | Beat | Scale & Camera | Blocking | Opening Frame | Motion | Speaker & Line | SFX/BGM`). Pause for approval.
2. **Author TV Canvas DAG (Zero Spend)**: On production request, call `opendesign_discover(target="models")` to pick live `available: true` models, then build the idle 6-column DAG via `opendesign_studio_action(studio="tv", action="canvas_author")`: script -> locked cast portraits & scene anchors -> `9:16` keyframes -> shot videos (+ lip-sync on close-up speaking beats) -> voiceover/SFX/ducked BGM -> master editor + `.srt`. Validate with `opendesign_verify`.
3. **Quote, Previz & Staged Render**: Quote live rates via `opendesign_studio_action(studio="tv", action="stage_produce")` (`dryRun: true`) or `opendesign_capability_run`, display the itemized total, and wait for explicit approval. Render anchors first (`opendesign_job_read` + `opendesign_asset_read`), run a 1–2 shot previz check, then render approved shots.
4. **Audit, Surgical Repair & Episode 2+**: Check adjacent cuts for wardrobe, props, eyelines, and lip-sync attribution; update only failing nodes via `opendesign_studio_action(studio="tv", action="canvas_author")` and re-run targeted shots. Reuse locked cast/scene assets for Episode 2+, then present the stitched master + `.srt` via `opendesign_present`.

## 4. Guardrails & QA Checklist

- [ ] Plan and episode script delivered in text first before any paid generation.
- [ ] Chapter causality and cast continuity preserved faithfully (pivoting only when asked).
- [ ] Multi-face speaking shots isolate lip motion to the speaker; silent shots keep mouths closed.
- [ ] Bottom 20–25% of every `9:16` frame stays clean for subtitles; zero watermarks or garbled text.
- [ ] Live quote reviewed and explicitly approved prior to anchors, previz, or full renders.
