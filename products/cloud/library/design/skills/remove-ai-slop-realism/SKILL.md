---
name: remove-ai-slop-realism
description: "Anti-AI-slop realism direction eliminating plastic skin, lifeless symmetry, over-saturated lighting, and synthetic micro-expressions across portraits, product shots, and video prompts."
---

# 去除 AI 感（真实质感优化）（De-AI & Realism Polish）

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

## 一、用户输入槽位（小白防跑偏 1–3 项）

- 需要“去 AI 味”的素材（AI 生成的人物/画面图、提示词草稿，或页面/海报设计稿）
- 期望质感方向（自然电影胶片纪实 / 真实微表情表演 / 去模板化高级平面 UI，自动识别）

## 二、OpenDesign 标准执行工作流

- 1. **AI 味病灶诊断**：精准指出当前画面或设计稿里的“塑料感来源”（过度对称构图、假磨皮油光、空洞假笑、悬空光源、默认紫蓝渐变或空洞文案）。
- 2. **真实物理与微表情重构**：为人像/视频注入自然皮肤纹理、非对称微表情与分秒情绪节拍、有明确物理来源的环境光；为 UI/海报替换掉模板化渐变与套话。
- 3. **无损改写或重绘输出**：输出可直接复用的高真实感改写提示词或精修后的画面/设计稿，并列出改了哪 3–5 处关键细节。

## 三、防跑偏与质量红线

- 去 AI 感不等于把画面变脏变糊，而是在保持清晰度的前提下恢复真实光影衰减、自然材质瑕疵与克制表演。
- 不改动用户原有的核心主体身份、构图意图与核心信息。

## 附录：已整合的底层工艺指令（源自实拉上游 SKILL.md，已适配 OpenDesign）

### 参考工艺来源：Anti-UI-Slop Craft Principles (adapted for OpenDesign Studio)

# Stop Making Generic AI Slop

## Work from the product

Read the brief, existing UI, components, tokens, and constraints before designing. They always outrank generic presets. Keep familiar interaction conventions and make the product's own objects, workflow, and priorities visually clear. Do not add decorative gradients, fake glass cards, or generic bento clutter for their own sake.

## Intentional refinement checklist

- **Visual hierarchy**: One focal action or subject per frame; eliminate competing badges, redundant borders, and boilerplate copy.
- **Natural surface & texture**: Prefer believable lighting, measured contrast, and authentic typography over oversaturated neon/plastic AI clichés.
- **Finish**: When the environment supports rendering or previewing, inspect once and fix observable breakage such as clipping, overlap, distorted media, inaccessible controls, or inert interactions. Keep the handoff concise.

### 参考工艺来源：`romance-reaction-pacing.md`

# Let the listener answer first

Work in text only (`plan-only`, no generation cost). Preserve the supplied characters, relationship, dialogue language and ending. Use the requested runtime, or 15 seconds if none is given. Do not run generation tools or modify the canvas.

## Find the turning point

Write one sentence describing what the listener believes before the scene and what observable detail changes that belief. Choose a prop or gesture already in the script. If none is supplied, suggest one reversible addition and label it as a proposal. Keep the original lines and level of familiarity unless the user requests a rewrite.

## Block the exchange for 9:16

1. Show the two positions in a medium two-shot. Pick a screen side for each person and keep eyelines consistent on the reverse angle.
2. Show the detail from the listener's position. Give it enough time to read once without dialogue explaining it.
3. Cut to the listener before the speaker finishes. Carry the last few words over the cut, then leave a quiet beat for one visible action. In a silent exchange, let a sound from the detail bridge the cut instead. Describe the action precisely enough that another director could film it.
4. Let the reply change the distance between them. Hold the outcome long enough to see whether the other person accepts it. Preserve any unresolved question in the original ending.

## Let the light follow the blocking

Locate a warm source in the scene, such as a shop window or a table lamp. Establish its position in the two-shot. Let a turn toward it catch light in the listener's eyes, and keep the same source direction on the reverse. If the scene calls for cold or flat light, use a change of gaze or focus to mark recognition. Avoid a sudden color shift at the cut.

## Return a shootable plan

Return the belief change, a table of contiguous time ranges with framing, visible action and sound, and a continuity check. Start at zero and end at the requested runtime. Reserve space for subtitles away from faces, hands and the key detail. Keep room tone through the pause. If the runtime is tight, trim setup before removing the reaction. Offer one alternate final gesture that preserves the dialogue and outcome.

## Worked example

Two former partners meet outside a repair shop. Lin expects a routine handover until she sees the little bell she tied to the umbrella handle years ago and realizes Min kept it.

| Seconds | Framing | Visible action | Sound |
| --- | --- | --- | --- |
| 0–3 | Medium pair | Lin stands left under the awning, beside the warm shop window. Min holds the closed umbrella on the right. | Rain on metal |
| 3–5 | Lin's view | Min turns the handle. The brass bell swings into the window light. | One faint ring. Min begins “I fixed the…” |
| 5–8 | Close on Lin | Lin looks down at the bell, then lifts her eyes to the right. The window catches in her eyes. | Min finishes “…spring.” Only rain from 6–8 s. |
| 8–12 | Waist-up pair | Lin takes the handle as Min lets go. She opens the umbrella and tilts it toward him. | Lin asks “Which way are you going?” |
| 12–15 | Medium pair | Min steps under the umbrella on her right. They wait at the curb. | Rain softens under the canopy |

Keep the bell attached to the handle and the umbrella closed until second eight. Keep subtitles above the handle insert. For a more tentative ending, let Min step under the canopy but keep one shoulder in the rain.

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
