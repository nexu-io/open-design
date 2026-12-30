---
name: short-drama-hook-script-doctor
description: "Vertical short-drama script doctor diagnosing pacing bottlenecks, sharpening 3-second opening hooks, tightening character conflict, and rewriting episode beats for retention."
---

# 短剧黄金前 3 秒钩子与剧本改稿（Short Drama 3s Hook & Script Doctor）

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

## 一、用户输入槽位（小白防跑偏 1–3 项）

- 一句话脑洞、小说片段或已有短剧初稿（必填）
- 题材与投放平台（都市爽剧/古风穿越/悬疑反转/海外竖屏短剧 ReelShort 等）

## 二、OpenDesign 标准执行工作流

- 1. **逐场诊断与节奏把脉**：标出前 3 秒无冲突、铺垫过长、台词书面化或卡点不足的具体位置。
- 2. **3 版黄金前 3 秒钩子重写**：给出 3 种不同爆款起手式（强悬念视觉开场 / 极致反转台词 / 情绪冲突爆点）供创作者挑选。
- 3. **单集 60–90 秒结构化分场输出**：按“0–3s 钩子 → 3–30s 冲突升级 → 30–60s 高潮反转 → 结尾强留钩”输出可直接进分镜的剧本。

## 三、防跑偏与质量红线

- 改稿须保留作者核心人物关系与主线设定，不得私自改成无关故事。
- 台词必须口语化、短促有力，适合演员表演或 AI 配音，杜绝大段旁白灌水。

## 附录：已整合的底层工艺指令（源自实拉上游 SKILL.md，已适配 OpenDesign）

### 参考工艺来源：`short-drama-hook-rewriter.md`

# Short Drama 3s Hook & Twist Doctor (短剧前3秒钩子与反转医生)

Sharpen vertical `9:16` short-drama scripts before generating a single frame so the first 3 seconds arrest scrolling and the final 3 seconds compel the next episode.

## 1. Execution & Cost Boundary

- **Boundary**: `plan-only` (**zero generation cost**).
- Operates purely on text/script content (and optional read-only `opendesign_project_read` / `opendesign_project_read` / `opendesign_asset_read` inspection). Never triggers paid media generation.

## 2. Retention Engineering Rules

1. **Cold-Open Conflict (0–3s, `rhythm-hook-3s`)**:
   - Cut exposition ("three years ago..."). Start *in media res* on a high-stakes visual contradiction + one razor-sharp opening line (<= 14 Chinese chars / <= 9 English words).
2. **Escalation Every 5–8 Seconds**:
   - Every 5s video slot must flip status, reveal a prop/clue, or raise emotional stakes. Eliminate filler walking/waiting shots.
3. **Speakable, Lip-Sync-Friendly Dialogue**:
   - Keep lines crisp and rhythmic for `google/gemini-2.5-flash-tts` or `alibaba/qwen-audio-3.1-tts-flash/text-to-speech`; flag exact close-up beats suited for `veed/lipsync`.
4. **Cliffhanger Exit Beat**:
   - End the episode mid-revelation (door swinging open, masked face turning, phone message flashing) paired with a tight `cam-dolly-in-closeup` hold.

## 3. Deliverable Contract

Always provide:
1. **Diagnosis**: Why the current opening loses viewers in seconds 0–3.
2. **3 Hook Variants** (Suspense Reveal / Status Reversal / Emotional Confrontation) each with Opening Visual + Spoken Line + SFX Cue.
3. **Polished 4–6 Shot Beat Sheet** preserving all mandatory plot points and character names, ready to hand to `/short-drama` or `/storyboard-script`.

### 参考工艺来源：`opentv-short-drama.md`

# OpenTV Short Drama (9:16 竖屏短剧) Playbook

Skip this production appendix for hook writing, diagnosis and script revisions. Only use it if the user separately requests footage. Quote the selected shots and obtain approval for paid rendering first.

## 1. Channel-First Model Selection (OpenDesign vs BYOK)

**Always call `opendesign_discover` (target="models") first and pick ONLY models with `available: true`.**

- **OpenDesign Account (signed in, no BYOK API keys)**: use `available: true` `opendesign:*` models (e.g. `opendesign:nano-banana-3`, `opendesign:happywan`, `opendesign:magi-2`, OpenDesign TTS), or **omit `model`** when adding nodes so OpenTV automatically binds the signed-in OpenDesign channel per modality/mode. Do NOT hardcode unconfigured AtlasCloud model IDs.
- **AtlasCloud BYOK (configured, `available: true`)**: use available models matching the requested settings:

| Stage | Recommended BYOK Model | Standard / Flagship Alternative | Notes |
| --- | --- | --- | --- |
| Script & Entity Extraction (`text` / `director`) | `deepseek-ai/deepseek-v4.1-flash` | `openai/gpt-6.3-astra-codex` | Strong Chinese/English drama hooks & structured `StoryEntity` JSON |
| Keyframes & Character Sheets (`image`) | `google/nano-banana-3/text-to-image` | `openai/gpt-image-2.6-flare/text-to-image` | Use `google/nano-banana-3/edit` with locked character refs |
| Image Upscale (`image` `mode: 'upscale'`) | `atlascloud/image-upscaler` | — | Sharpen hero keyframes before I2V |
| Shot Video Clips (`video`) | `minimax/h3-developer/image-to-video` or `alibaba/happywan/image-to-video` | `sand-ai/magi-2/image-to-video` or `bytedance/seedance-2.5/image-to-video` | Quote live rates via `dryRun: true` before generating |
| Reference / First-Last / Extend (`video`) | `minimax/h3-fast/reference-to-video`, `alibaba/happywan/video-extend` | `black-forest-labs/flux-3/first-last-frame-to-video` | Lock character appearance or bridge keyframes seamlessly |
| Lip-Sync & Video Upscale (`video`) | `veed/lipsync`, `atlascloud/video-upscaler` | `sync/lipsync-v3` | Sync close-up dialogue clips to TTS audio |
| Multi-Speaker TTS (`audio`) | `google/gemini-2.5-flash-tts` or `alibaba/qwen-audio-3.1-tts-flash/text-to-speech` | `elevenlabs/v4-turbo/text-to-speech` | Assign distinct `voiceId` values from the selected model's `inputContract.capabilities.voices` or omit for its default. Use `Zephyr` and `Puck` only with Gemini. |
| SFX & BGM (`audio`) | `elevenlabs/sfx-v3/text-to-sound-effects` / `minimax/music-3.0` | `elevenlabs/music-v2.5/text-to-music` | Tag `audioTrackKind: 'bgm'` (auto-ducked 0.25) or `'sfx'` |

### Plan the video input before generating realistic faces

Check the selected video model's portrait restrictions before choosing how to generate characters and frames. Treat missing policy information as unknown. Apply the check to the **final input of each shot**, including hidden references from consistency locks.

- When a direct portrait suffices, prefer an available text-to-image model matching the policy. A fresh, unedited original on the same upstream account and platform is only a candidate. Approval is never guaranteed.
- For recurring cast, preserve identity and scene anchors. An edited frame, upscale or extracted still cannot inherit the original's candidate status. In automatic mode choose a compatible video route for those inputs before paying for the images. Keep the user's budget, duration, sound and framing. If no compatible route is known, explain the trade-off.
- Review the connected frames and any portrait warnings before submitting a batch. Apply portrait restrictions only when the input contains realistic faces. Respect explicitly selected models and ask before changing the plan. Try one representative planned shot within the authorized scope, verify the result and then continue.
- Stop the affected route on confirmed policy rejection. For pending orders check the original job and recover it. Never submit a duplicate or assume a moderation failure.

## 2. Short Drama Production Discipline

1. **3-Second Viral Hook (`rhythm-hook-3s`)**: Shot 1 must open with immediate visual/emotional stakes and a sharp opening line.
2. **Vertical 9:16 Safe Zone (`comp-vertical-rule-thirds`)**: Frame characters in the upper two-thirds; leave the bottom 20–25% uncluttered for SRT dialogue subtitles.
3. **Entity Extraction + Consistency Lock**:
   - Run structured character/entity extraction saved in the project spec on the premise/script first (`createCharacterNodes: true`) to generate `StoryEntity` records with fixed `voiceId`s and turnaround reference images.
   - Enable `consistencyLock` (`locked: true`) on the canvas so every shot keyframe and Ref2V clip automatically inherits character descriptions and reference images.
4. **A/B Branching & Take History**:
   - Only when the user requests and budgets a comparison, compare `minimax/h3-developer` vs `alibaba/happywan` on pivotal shots using A/B sibling `video` nodes wired to the same keyframe `image`.
   - Iterate prompts freely: every re-run saves a new entry in `takeHistory` (`v1 / v2`) so you can roll back anytime.
5. **Lip-Sync + Multi-Track Audio + SRT Subtitles**:
   - For close-up speaking shots, chain `shot-video` + `vo-audio` into a `video` node with `mode: 'lipsync'` (`veed/lipsync`).
   - Tag dialogue `audio` nodes with `audioTrackKind: 'voiceover'` + character `voiceId`, underscore with `audioTrackKind: 'bgm'`, and pass `subtitlesSrt` into Motion Studio composition assembly (`opendesign_project_write` + `opendesign_file_write` with `studio="motion"`) / `editor` to burn/mux `.srt` tracks into `final.mp4`.

## 3. Canvas Graph Blueprint (4-Shot Short Drama)

1. `premise` (`text`) + `director` (`director`) — Or instantiate the built-in `9:16 都市悬疑短剧模板` via `opendesign_catalog` + `opendesign_project_write`.
2. `char-lead` (`image`) — Character turnaround sheet (`role: 'character'`), locked via `consistencyLock`.
3. `shot-1-img` .. `shot-N-img` (`image`) — Keyframe for each shot, wired from `char-lead` + `director`.
4. `shot-1-vid` .. `shot-N-vid` (`video`) — Wired from `shot-k-img`, optionally chained into `lipsync` (`veed/lipsync`), `extend` (`alibaba/happywan/video-extend`), or `upscale` (`atlascloud/video-upscaler`).
5. `vo-1` .. `vo-N` (`audio`, `audioTrackKind: 'voiceover'`, per-character `voiceId`) + `bgm-main` (`audio`, `audioTrackKind: 'bgm'`) + `sfx-*` (`audio`, `audioTrackKind: 'sfx'`).
6. `final-editor` (`editor`) — Wired from all final `video` clips and `audio` stems to render the stitched master cut with timed subtitles.

### 参考工艺来源：`short-drama-hook-opener.md`

# Execution Steps (Script-First by Default; Rendering Only on Explicit Request)
1. Distill `{{coreConflict}}` into an instant 3-shot opening hook strictly following `{{hookFormula}}`: Shot 1 (0-1.5s extreme visual shock/abnormal detail close-up), Shot 2 (1.5-3.2s immediate emotional reaction/power gaze), Shot 3 (3.2-5.0s dramatic reveal or cliffhanger cut). Never open with a slow scenic establishing shot.
2. Anchor protagonist likeness and wardrobe to `{{leadPhoto}}` whenever provided in the shot plan.
3. By default, deliver the 3-shot opening hook script, visual framing guide, and punchy 4-layer SFX cue sheet (including the 3-frame head/tail trim tip for clean cuts) **without running paid video generation**.
4. **Only when the user explicitly requests rendering the opening clip and confirms a live cost quote (`dryRun: true`)**, render high-contrast vertical 9:16 drama footage with crisp foreground motion and zero embedded garbled captions/watermarks, and present it via `opendesign_present` alongside the cue sheet.
