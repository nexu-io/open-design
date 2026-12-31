---
name: character-turnaround-sheet
description: "Consistent character design sheet workflow locking facial structure, costume details, and proportions into front/side/back turnaround views and expression reference cards for series production."
---

# 角色定妆三视图与人设卡（Character Turnaround & Casting Sheet）

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

## 一、用户输入槽位（小白防跑偏 1–3 项）

- 角色文字设定（年龄/性别/气质/时代/服装细节）或 1 张人脸参考图（必填）
- 画风定位（真人影视定妆 / 3D 国漫 / 日系二次元 / 游戏原画）
- 需要生成的资产套组（默认：左脸特写 + 正/侧/背全身三视图 + 4 格核心表情卡）

## 二、OpenDesign 标准执行工作流

- 1. **视觉锚点建档**：把模糊形容词（如“帅气冷酷”）拆解为可跨镜头复用的硬特征锚点（发际线/眉形/配饰/材质纹理/固定色板）。
- 2. **无透视畸变三视图生成**：在纯白/中性灰棚拍光线下生成正面、正侧面、背面全身定妆照，确保身高比例、衣褶扣件与配饰左右严格一致。
- 3. **资产入库联动**：将生成的角色设定图沉淀为 OpenDesign 资产库角色卡，供后续分镜、短剧与游戏立绘直接 `@引用` 防崩脸。

## 三、防跑偏与质量红线

- 三视图背景必须干净统一（纯白或中性棚拍灰），禁止杂乱场景背景干扰后续参考图提取。
- 面部骨骼、瞳色、发型与主服装配饰在各视图间必须严格一致。

## 附录：已整合的底层工艺指令（源自实拉上游 SKILL.md，已适配 OpenDesign）

### 参考工艺来源：`character-casting-turnaround.md`

# Character Casting & Turnaround Consistency (角色选角与三视图一致性)

Prevent character face, wardrobe, and voice drift across multi-shot AI dramas and motion comics by establishing canonical casting sheets and `consistencyLock` first.

## 1. Execution & Cost Boundary

- **Boundary**: `canvas-confirm`.
- Phase A extracts entities (structured character/entity extraction saved in the project spec), imports any user-supplied actor photos (`opendesign_asset_write` / workspace asset attachments), creates turnaround `image` nodes (`role: 'character'`), and wires them to downstream shot slots or a dedicated `角色定妆` canvas tab via `opendesign_studio_action(studio="tv", action="canvas_author")` (`add_node` / `connect_nodes` with current `revision`).
- **Pause before running image generation**: Report the cast roster, assigned voices, chosen image model (e.g. `google/nano-banana-3/text-to-image` or `bytedance/seedream-v5.0-flash/text-to-image`), image count, and the live Studio quote (`dryRun: true` / current model rates for the chosen resolution and quantity). Wait for explicit confirmation before calling `opendesign_capability_run`.

## 2. Casting & Visual Anchor Rules

1. **Distinct Silhouette & Wardrobe Hooks**: Give every lead 3 unmistakable visual invariants (hair silhouette, signature garment color/material, one memorable prop/scar/accessory) so image-to-image and Ref2V models never confuse characters.
2. **Turnaround Sheet Specification**:
   - Use neutral studio backdrop (`clean light gray cyclorama studio background, even softbox lighting, no dramatic color cast`).
   - Request three aligned full-body views (`front view, 3/4 side view, back view, plus neutral expression portrait inset`) in `16:9` or `4:3` ratio.
   - If the user provides an existing photo/drawing, import it via `opendesign_asset_write` / workspace asset attachments and wire it into `google/nano-banana-3/edit` (`mode: 'image-to-image'`).
3. **Voice Casting Map**:
   - Assign distinct OpenTV TTS voices (`Zephyr`, `Puck`, `Kore`, `Fenrir`) with `google/gemini-2.5-flash-tts` or `alibaba/qwen-audio-3.1-tts-flash/text-to-speech` so every character sounds consistent across episodes.
4. **Canvas Consistency Lock**:
   - Register extracted character IDs and shared `stylePrompt` in `canvas.consistencyLock` (`locked: true`), and prepare `minimax/h3-fast/reference-to-video` or `alibaba/happywan/reference-to-video` nodes for hero dialogue shots.

## 3. Deliverable Checklist

- Structured Casting Sheet (Name, Age/Archetype, Visual Invariants, Wardrobe, Voice ID, Turnaround Prompt).
- Wired turnaround `image` node IDs + optional `atlascloud/image-upscaler` nodes in `idle` state ready for user approval.

### 参考工艺来源：`film-character-sheet.md`

# Execution Steps
1. Parse the character wardrobe, age, silhouette, and signature props from `{{characterBrief}}`. If `{{referencePhoto}}` is attached, strictly lock facial structure, eye shape, skin tone, and hair silhouette from it.
2. Apply the selected cinema aesthetic (`{{visualTone}}`) using Entity-State Separation: keep face, hair, costume tailoring, and signature accessories 100% identical across all views while varying only camera angle and micro-expression.
3. Compose a crisp 16:9 widescreen production sheet: left half displays full-body Front, Side Profile, and Back turnaround poses on a clean neutral studio backdrop; right half displays a 2x2 close-up grid of four distinct cinema expressions (calm, focused/tense, surprised, subtle smile) under consistent 35mm lighting.
4. Output zero text labels, zero garbled captions, zero watermarks, and present the final sheet along with a short reusable Character Lock Note via `opendesign_present`.
