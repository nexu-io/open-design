---
name: script-to-cinema-storyboard
description: "Film-director storyboarding workflow translating a story logline or script excerpt into shot-by-shot framing, lens choices, camera movement, lighting continuity, and visual panels."
---

# 剧本一键转电影分镜（Script to Cinema Storyboard）

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

## 一、用户输入槽位（小白防跑偏 1–3 项）

- 剧本片段、小说段落或一句话故事创意（必填）
- 画风与画幅（真人电影 16:9 / 竖屏短剧 9:16 / 国漫 CG / 赛博动画，默认真人电影）
- 已有角色或场景参考图（可选，用于多镜头视觉锁定）

## 二、OpenDesign 标准执行工作流

- 1. **场次与情绪节拍拆解**：提取场景时空、核心冲突、人物动线与情绪转折点，先锁定 180° 轴线与空间方位。
- 2. **专业导演分镜表生成**：按景别（远/全/中/近/特写）、机位角度、焦段光影、单镜头物理动作、运镜轨迹与时长（3–5 秒/镜）输出结构化分镜表。
- 3. **九宫格故事板 / 关键帧预览**：可按需直接生成风格统一的九宫格分镜预览图或单镜高清首帧，无缝衔接后续图生视频。

## 三、防跑偏与质量红线

- 每个视频分镜只安排 1 个主动作 + 1 条清晰主运镜，避免互相打架的复杂运镜指令导致画面崩坏。
- 全套分镜必须保持角色服装、发型、环境光线与轴线方向一致。
- 先完成纯文本分镜规划（零算力消耗），经用户确认后再进入批量生图/生视频环节。

## 附录：已整合的底层工艺指令（源自实拉上游 SKILL.md，已适配 OpenDesign）

### 参考工艺来源：`cinematic-shot-designer.md`

# Cinematic Shot Designer (电影镜头语言设计师)

Turn a plain scene idea, emotional beat, or draft prompt into precise, model-executable camera direction tailored to OpenDesign 短剧/影视工作室's image and video models.

## 1. Execution & Cost Boundary

- **Planning**. For advice, shot design or prompt editing, deliver text only and stop before generation.
- **Production**. Quote requested storyboard images separately from any later video production. Use `opendesign_capability_run` or `stage_produce` only for explicitly requested outputs after the applicable approval. Use `dryRun: true` to quote `stage_produce` first.
- Only read existing canvas context (`opendesign_project_read`, `opendesign_project_read` / `opendesign_asset_read`, `opendesign_discover` (target="models")) when the user references an active node or asks to inspect current prompts.

## 2. Mode Triage (Answer First)

Identify which deliverable the user needs before drafting:
1. **Single Keyframe Still (`image`)**: Composition, focal length, motivated lighting, texture, depth of field, and negative constraints.
2. **Single Motion Shot (`video`)**: Opening frame anchor + physical subject action + single primary camera trajectory + pacing (`5s` default).
3. **3–6 Shot Sequence**: Continuous spatial axis (180-degree rule), eye-line match, shot-size progression, and cut triggers.
4. **Prompt Diagnosis**: Keep the user's subject/dialogue intact; list concrete issues (vague emotion words, contradictory camera moves, missing light source) and provide a drop-in rewrite.

Apply consistent shot-scale, lens, lighting, and OpenTV preset grammar (`cam-dolly-in-closeup`, `cam-orbit-hero`, `cam-handheld-chase`, `cam-crane-reveal`, `comp-dutch-suspense`, `comp-low-angle-hero`).

## 3. Emotion-to-Camera Translation Rules

Replace abstract emotion labels ("sad", "tense", "epic") with observable physical cues:
- **Subject Blocking**: Posture, micro-action (hand tightening, breath mist, glance shift), wardrobe physics (wet trench coat, drifting hair).
- **One Clear Camera Move**: Pair at most ONE primary camera move per 5s video shot (e.g. slow dolly-in OR lateral tracking, never simultaneous whip-pan + crane + zoom).
- **Motivated Lighting**: Name the light source, color temperature, and shadow falloff (e.g. cold cyan vending-machine bounce vs warm tungsten hallway spill).
- **Model Pairing Hint**:
  - Photoreal/cinematic keyframe: `google/nano-banana-3/text-to-image` or `minimax/h3-image/text-to-image`.
  - Smooth acting/motion (budget tier): `minimax/h3-developer/image-to-video` or `alibaba/happywan/image-to-video`.
  - Complex camera physics (high-craft tier): `sand-ai/magi-2/image-to-video` or `kwaivgi/kling-v3.0-pro/image-to-video`.

## 4. Deliverable Contract

Always deliver cleanly structured sections:
1. **Intent & Format**: Aspect ratio (`9:16` / `16:9`), duration, recommended OpenTV model & preset IDs.
2. **Director's Breakdown**: Subject, environment, light motivation, lens/framing, camera trajectory.
3. **Ready-to-Paste Prompts**: Separate `Keyframe Image Prompt` and `Motion Video Prompt` (keeping visual wording concrete and concise).
4. **Optional Next Step**: Ask if the user wants to write these prompts onto canvas nodes (`opendesign_studio_action(studio="tv", action="canvas_author")`) before running any generation.

### 参考工艺来源：`storyboard-script-breakdown.md`

# Storyboard Script Breakdown & Runtime Audit (影视分镜脚本拆解)

Convert a narrative script or treatment into a production-ready three-table storyboard blueprint where total shot durations match the target runtime exactly.

## 1. Execution & Cost Boundary

- **Boundary**: `canvas-confirm`.
- Default behavior is **document-only delivery** (zero canvas mutation, zero generation cost).
- Only when the user confirms writing to canvas, create/update `script`, `director`, `image`, `video`, and `audio` placeholder nodes using structured character/entity extraction saved in the project spec and `opendesign_studio_action` (`studio="tv"`, `action="canvas_author"`, zero paid spend).
- **Never** run `opendesign_studio_action(studio="tv", action="stage_produce")` (quote with `dryRun: true` first) or `opendesign_capability_run` in this skill without explicit separate confirmation.

## 2. Three Mandatory Deliverables

Apply this three-table storyboard rubric strictly:
1. **Table 1 — Global Bible & Retention Locks**:
   - Aspect ratio, target total duration (seconds), visual style/palette (`style-*`, `palette-*`), and recurring `StoryEntity` list (characters + assigned TTS `voiceId`, locations, hero props).
   - Explicitly preserve any dialogue, model choices, or reference assets already specified by the user; flag conflicts rather than silently rewriting them.
2. **Table 2 — Act Rhythm & Runtime Audit**:
   - Group shots into beats/acts (`Hook`, `Escalation`, `Turn`, `Climax`, `Cliffhanger`).
   - Compute `sum(shot.durationSec)` per act AND across the full cut (excluding A/B alternates so runtime is never double-counted). Verify `computedTotalSec === targetDurationSec` (or report the exact delta in seconds).
3. **Table 3 — Shot-by-Shot Production Script**:
   - One row per shot: `Shot #`, `Beat`, `Duration (s)`, `Scale & Camera`, `Characters / Refs`, `Keyframe Prompt`, `Motion Prompt`, `Exact Dialogue / VO`, `SFX / BGM Cue`, `Suggested Model`.

## 3. Optional Canvas Materialization

When the user asks to place the breakdown onto the canvas:
1. Call `opendesign_project_read` to inspect existing nodes and preserve user work.
2. Call structured character/entity extraction saved in the project spec to persist `StoryEntity` records into `project.entities`.
3. Call `opendesign_studio_action(studio="tv", action="canvas_author")` to place clean idle columns (`script` -> `image` keyframes -> `video` clips -> `audio` stems -> `editor`), leaving every media node in `idle` state.
4. Report node IDs, total estimated generation cost (using `minimax/h3-developer/image-to-video` or `alibaba/happywan/image-to-video`), and pause for confirmation.

### 参考工艺来源：`cinematic-storyboard-grid.md`

# Execution Steps
1. Break `{{storyBeat}}` into 9 sequential shots following professional cinema blocking (Shot 1 establishing wide -> Shots 2-4 action/spatial staging -> Shots 5-7 rising tension medium/close-ups -> Shots 8-9 climax & visual hook). Never produce 9 identical medium talking shots.
2. Lock character likeness, wardrobe, and environment continuity across all 9 panels using `{{castReference}}` when provided, graded strictly in `{{genreStyle}}`.
3. Render one crisp 16:9 3x3 nine-panel cinematic storyboard grid separated by thin clean black borders, with zero panel numbers, zero text overlays, and zero watermarks inside the image.
4. Present the 3x3 image via `opendesign_present` together with a concise 9-row Chinese shot breakdown (景别 / 运镜 / 画面动作 / 下一步首尾帧建议).
