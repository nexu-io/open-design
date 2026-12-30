---
name: video-image-reverse-prompt
description: "Reverse-engineering workflow dissecting reference videos or images into structured subject traits, camera optics, lighting recipes, pacing beats, and reusable generation prompts."
---

# 视频/图片爆款反推拆解（Video & Image Reverse Prompt Lab）

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

## 一、用户输入槽位（小白防跑偏 1–3 项）

- 任意喜欢的参考图片或参考视频（必填）
- 反推用途（复刻同款生图提示词 / 拆解视频分镜与运镜公式 / 改画幅与换主体重用）

## 二、OpenDesign 标准执行工作流

- 1. **6 维视觉基因拆解**：精确提取参考素材的①主体与服饰材质、②构图景别与焦段、③主光源方向与色温、④色调配色方案、⑤动效/运镜节拍、⑥画面氛围质感。
- 2. **可替换模板化输出**：把拆解结果输出为「中英双语可直接复制提示词」+「带 `[主体]`/`[场景]` 占位符的可复用公式」，方便用户换主角一键二创。
- 3. **一键改写续作**：支持用户直接说“把里面的汽车换成我的耳机”，秒级输出改版提示词并衔接生图/生视频。

## 三、防跑偏与质量红线

- 只描述可见的客观视觉特征与物理光影，不臆造画面里不存在的细节。
- 自动剥离原图水印、平台角标与第三方品牌词，不写入复刻提示词。

## 附录：已整合的底层工艺指令（源自实拉上游 SKILL.md，已适配 OpenDesign）

### 参考工艺来源：`prompt-diagnose-aspect-reframe.md`

# Prompt Diagnosis & Aspect-Ratio Reframer (提示词诊断与画幅重构)

Improve hit-rate on first-try image and video runs by debugging prompt flaws and adapting framing cleanly when repurposing projects between vertical (`9:16`), widescreen (`16:9`), and square (`1:1`).

## 1. Execution & Cost Boundary

- **Boundary**: `canvas-confirm` (**zero generation cost**).
- Read target nodes with `opendesign_project_read` / `opendesign_project_read` / `opendesign_asset_read`.
- Deliver the diagnosis + side-by-side rewrite first; update TV canvas node `prompt` and `aspectRatio` via `opendesign_studio_action(studio="tv", action="canvas_author")` (`update_node` with current `revision`) only when asked, and **never** run generation without separate confirmation.

## 2. Diagnosis Rubric

Inspect each prompt for 5 common AI video/image failure modes:
1. **Conflicting Camera Instructions**: Multiple contradictory moves in one 5s clip -> distill to one clear trajectory.
2. **Unanchored Subject Drift**: Missing concrete clothing/lighting invariants -> bind back to `project.entities` or `consistencyLock`.
3. **Still-Image Phrases Inside Video Prompts**: Static quality spam ("8k masterpiece trending on artstation") instead of temporal action -> replace with subject motion, physics, and camera velocity.
4. **Aspect-Ratio Framing Collision**:
   - `16:9 -> 9:16`: Convert wide two-shots into over-the-shoulder or staggered vertical depth; move primary eyes into the upper third (`comp-vertical-rule-thirds`) and leave the bottom 22% clear for subtitles.
   - `9:16 -> 16:9`: Expand environmental storytelling across horizontal thirds, establish leading lines, and re-specify left/right blocking.
   - `-> 1:1`: Center hero geometry with balanced breathing room for social feed crops.
5. **Preserve User Locks**: Never delete exact spoken dialogue, brand copy, or explicitly selected model IDs.

## 3. Deliverable Format

For each diagnosed node or prompt, output:
- **Root Causes Found** (max 4 bullet points).
- **Before vs. After Diff** (concise rewrite ready for `opendesign_studio_action(studio="tv", action="canvas_author")` `update_node`).
- **Updated Node Settings** (`aspectRatio`, `presets`, optional `negativePrompt`).

### 参考工艺来源：`cinematic-shot-designer.md`

# Cinematic Shot Designer (电影镜头语言设计师)

Turn a plain scene idea, emotional beat, or draft prompt into precise, model-executable camera direction tailored to OpenDesign 短剧/影视工作室's image and video models.

## 1. Execution & Cost Boundary

- **Planning**. For advice, shot design or prompt editing, deliver text only and stop before generation.
- **Production**. A prompt rewrite alone does not authorize generating a sample or remix. Use `opendesign_capability_run` or `stage_produce` only for explicitly requested outputs after the applicable approval. Use `dryRun: true` to quote `stage_produce` first.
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
