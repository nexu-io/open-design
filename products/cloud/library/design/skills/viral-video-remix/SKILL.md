---
name: viral-video-remix
description: "Shot-by-shot viral reference video remix workflow extracting hook timing, cut cadence, framing, and caption beats to swap in your product or presenter without copying copyrighted assets."
---

# 爆款视频复刻（Viral Video Remix）

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

## 一、用户输入槽位（小白防跑偏 1–3 项）

- 参考视频文件或公开链接（必填，用于抽帧拆解镜头节奏、景别与剪辑节拍）
- 需要替换的新主体（你的产品图 / 角色图 / 口播视频或品牌卖点）
- 目标画幅与时长（默认沿用参考视频，可选 9:16 竖屏 / 16:9 横屏）

## 二、OpenDesign 标准执行工作流

- 1. **节奏与结构拆解**：逐镜拆解参考视频的黄金前 3 秒钩子、切镜时长（秒级节拍）、景别变化、字幕花字位置与音频重音。
- 2. **资产映射与替换锁死**：把参考视频中的旧产品/旧主体映射为用户上传的新主体，锁死品牌色、产品外观细节与文字卖点，禁止出现原参考视频的品牌水印或无关文字。
- 3. **分镜重制与可编辑工程交付**：按原视频节拍生成替换后的分镜画面与动效转场，保留时间轴可编辑工程（字幕/画面/配乐可二次微调），并在消耗付费算力前给出分镜与费用确认。

## 三、防跑偏与质量红线

- 绝不照抄参考视频的原品牌 Logo、水印或侵权台词；必须替换为用户的产品/角色与合规卖点。
- 若用户只贴链接未上传文件且链接无法抓取，仅追问一次让用户直接上传参考视频或 3–5 张关键帧截图。
- 保持原视频的剪辑节奏（尤其是前 3 秒钩子与情绪转折点），不得自行拉长成冗长慢节奏。

## 附录：已整合的底层工艺指令（源自实拉上游 SKILL.md，已适配 OpenDesign）

### 参考工艺来源：`openmotion-talking-head-recreation.md`

# OpenMotion · Talking Head Recreation

Build the video as a native OpenMotion HTML/CSS/JS composition through the installed OpenMotion production Skill: create or open the project, author the composition, save with revision protection and preview. This library Skill adds creative direction only; it registers no MCP Tool or production route. Treat palette, font and timing values below as starting points; a supplied Brandkit or the user's brand wins. For missing images, voice or music, first discover providers and model IDs with `OpenDesign Studio tools`, then generate with `OpenDesign Studio tools`; get the user's consent before any paid generation. Never invent quotes, numbers, specs or dates.

Use the creator's own recording and measured speech timing. Do not place graphics over someone else's speech, and keep the face and mouth clear.

**Status:** recipe / draft. No executable template or rendered comparison yet.

**Use for (talking-head branch):** creators who have their own talking-head recording and a reference edit whose style they want. When the user instead uploads a product photo or character image to swap the subject inside a reference beat map, follow Sections 一–三 above using OpenDesign Studio image/video generation and editing tools.

## Look

| Element | Starting value |
| --- | --- |
| Captions | Measured from the reference; sample: condensed caps, white, lime `#C6FF3D` keyword |
| Punch-ins | Reference zoom amount, usually 110–120%, centred above the eyes |
| Text cards | Reference card colour and two-word rhythm; sample: black with one lime word |
| Name tag | Reference position and length; sample: lower left, accent bar, 1.5 s |

## Motion

- First build a beat map of the reference: every cut, zoom, card, tag and B-roll with its timecode and job.
- Map each beat to the creator's line that does the same job (key line, number, list, call to action); match function, not timestamp.
- Keep the average shot length within ±20% of the reference.
- Punch-ins snap in about 120 ms on the key word; cards hold 1–1.5 s.

## Inputs (Talking-Head Branch)

Required for talking-head recreation: the creator's recording(s), the reference video (file or link), and measured speech timing for both. Optional: logo or product images for B-roll, notes on length. For product or character replacement without self-filmed footage, extract the reference beat map and generate replacement shots using the user's product/character references per Sections 一–三.

## Avoid

Copying the reference's words, music, logos or footage into the output; forcing a beat where the creator says nothing that fits; punch-ins that crop the chin or forehead; captions that cover the mouth.

## Review

Deliver the beat map as matched, adapted or skipped with a reason for each; check every punch-in frame; the result is an editable composition, not a flattened file.

## Provenance

Written for OpenMotion after surveying publicly listed workflow names and descriptions in ChatCut's preset gallery (November 2026). Original text; no ChatCut prompts, source code, templates or media are included. Apache-2.0, like the rest of the repository.

### 参考工艺来源：`openmotion-before-after.md`

# OpenMotion · Before and After

Build the video as a native OpenMotion HTML/CSS/JS composition through the installed OpenMotion production Skill: create or open the project, author the composition, save with revision protection and preview. This library Skill adds creative direction only; it registers no MCP Tool or production route. Treat palette, font and timing values below as starting points; a supplied Brandkit or the user's brand wins. For missing images, voice or music, first discover providers and model IDs with `OpenDesign Studio tools`, then generate with `OpenDesign Studio tools`; get the user's consent before any paid generation. Never invent quotes, numbers, specs or dates.

**Status:** recipe / draft. No executable template or rendered comparison yet.

**Use for:** products whose value is a visible change — stains removed, frizz calmed, scratches filled, rooms tidied.

## Look

| Element | Starting value |
| --- | --- |
| Frames | Same subject, same angle, same light for before and after; vertical or horizontal split |
| Labels | Small caps pills: `BEFORE` in slate `#5B6573`, `AFTER` in fresh green `#18B26B`, white text |
| Divider | 4 px white line with a round handle, soft shadow |
| Product | A clean product shot between the two halves or in the corner, 20–30% of the frame |
| Type | One plain bold sans for a 3–6 word result line |

## Motion

- Hold the before for 1–1.5 s so the problem is clear.
- Show the product in use for 1.5–2.5 s (pour, spray, brush, wipe).
- The divider wipes across in 900–1200 ms, revealing the after; a short sparkle or tick marks the end.
- End on the after with the product and the result line, held 1.5 s.

## Inputs

Required: the real product, a true description of the result. Optional: the user's own before and after footage, presenter, timing claim.

When the user has no footage, the before, use and after shots are generated through OpenDesign native media generation and workspace assets from the product photo. Approve one test clip first, then generate the rest with the same subject and lighting. Generated people and results are labelled as generated; never present them as a real customer.

## Avoid

Changing angle, light or subject between before and after, exaggerated results, invented time claims, beauty filters on the after only.

## Review

Before and after match framing within 5%; the change shown is the one the product claims; labels never cover the change; generated content is labelled.

## Provenance

Written for OpenMotion after surveying publicly listed workflow names and descriptions in ChatCut's preset gallery (November 2026). Original text; no ChatCut prompts, source code, templates or media are included. Apache-2.0, like the rest of the repository.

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
