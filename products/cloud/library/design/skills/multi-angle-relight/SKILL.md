---
name: multi-angle-relight
description: "Subject-consistent camera angle reshoot and studio relighting direction shifting viewpoints (top-down, 45-degree, hero low-angle) and light setups without distorting product or character identity."
---

# 多角度视角重拍与智能重新打光（Multi-Angle Reshoot & Smart Relight）

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

## 一、用户输入槽位（小白防跑偏 1–3 项）

- 1 张清晰的商品图、人像图或影视剧照（必填）
- 操作模式与目标参数（换角度：如 45° 侧拍 / 俯拍 / 黄金 4 机位套组；或换打光：如影棚轮廓光 / 日落暖阳 / 赛博霓虹）

## 二、OpenDesign 标准执行工作流

- 1. 锁定主体三维结构、纹理与关键视觉标识；
- 2. 按精确机位角度（旋转/俯仰/景别）或物理光源方向重构画面；
- 3. 校验多视角一致性与光影物理自洽，输出单张或 4 机位成套高清图。

## 三、防跑偏与质量红线

- 换机位和换光影均不得改变原商品 Logo、外形或人物身份。
- 高光方向与投影方向必须物理自洽，杜绝悬空假阴影。

## 四、专业执行规范（OpenDesign 定制工艺）

## 1. 适用场景与核心价值
解决创作者与电商卖家「**手里只有 1 张好图，但需要多个机位镜头/多种光影氛围来拼详情页、分镜或视频首尾帧**」的核心痛点，对标 Higgsfield `Angles 2.0` + `Relight` 与可灵 `视角控制` + `智能光效`。

## 2. 两大核心工作模式

### 模式 A：多角度视角重拍（Multi-Angle Reshoot）
基于 1 张参考图，严格锁定主体结构、材质、服装与环境空间一致性，通过精确三维机位参数重新拍摄：
- **水平旋转（Rotation）**：正面 `0°` / 经典 3/4 侧颜 `±35°` / 正侧面 `±90°` / 背面轮廓 `180°`
- **垂直俯仰（Tilt）**：高机位俯拍 `Flat-lay / +45°` / 平视 `0°` / 英雄仰拍 `-25°`
- **景别缩放（Zoom）**：大特写材质细节 / 半身中景 / 环境全景
- **一键“黄金 4 机位 / 6 机位套组”**：为单张商品图或角色剧照一次输出：正面主图 + 45° 立体侧拍 + 俯拍陈列 + 材质微距特写，直接用于电商详情页或视频分镜首尾帧。

### 模式 B：智能重新打光（Smart Relight）
保持画面几何构图、人物五官与商品形态 **100% 不变**，仅重构物理光源方向、色温与阴影反射：
- **商业棚拍光效**：柔和蝴蝶光、高质感硬朗轮廓光（Rim Light）、深色背景高光扫过（Apple 科技感）
- **自然电影光影**：黄金时刻暖阳侧逆光、蓝调时刻清冷氛围、窗格百叶窗斜射光影、雨夜霓虹冷暖双色补光
- **物理真实校验**：确保主光源方向与高光反射点、地面投影方向、环境漫反射色溢出（Bounce Light）完全自洽。

## 3. 执行护栏
- **主体零漂移**：换角度或换光影时，人物五官、服装图案、商品 Logo 与物理比例不得走样变形。
- **光影不洗白质感**：重新打光须保留真实阴影层次与暗部细节，避免全图过曝变灰。
- 输出多角度图组后，可提示用户一键串联为「首尾帧丝滑运镜转场视频」。

## 附录：已整合的底层工艺指令（源自实拉上游 SKILL.md，已适配 OpenDesign）

### 参考工艺来源：`openmotion-relight-reveal.md`

# OpenMotion · Relight Reveal

Use this section only for a separately requested video reveal. Build the video as a native OpenMotion HTML/CSS/JS composition through the installed OpenMotion production Skill: create or open the project, author the composition, save with revision protection and preview. This library Skill adds creative direction only; it registers no MCP Tool or production route. Treat palette, font and timing values below as starting points; a supplied Brandkit or the user's brand wins. For missing images, voice or music, first discover providers and model IDs with `OpenDesign Studio tools`, then generate with `OpenDesign Studio tools`; get the user's consent before any paid generation. Never invent quotes, numbers, specs or dates.

**Status:** recipe / draft. No executable template or rendered comparison yet.

**Use for:** premium hardware, audio, security and "see what was hidden" product promos of 6–15 s.

## Look

| Element | Starting value |
| --- | --- |
| Background | Near black `#05080D` with a faint cool vignette |
| Light | One soft beam in warm amber `#FFB547` or the brand colour, 120–220 px wide with a heavy blur; a hot white core at 60% |
| Product | Product still or cutout, mostly in shadow; only the area under the beam is lit, plus a thin rim light |
| Type | Condensed bold sans (e.g. Barlow Condensed 700) in off-white `#EEF4F8`, 2–6 words per line |
| Relight | One moment where the whole frame floods with the beam colour and the product is fully lit |

## Motion

- Open on darkness with the beam already moving; it crosses the product in 1.2–1.8 s and lights only what it touches.
- A second pass comes from the opposite side, 0.3 s after a line of type fades up.
- Build to the relight: two beams cross, then the frame floods in 250–400 ms and holds 1–1.5 s.
- Drop back to dark for the logo lockup with a slow 3 s shimmer across the mark.

## Inputs

Required: product image (cutout preferred) or a brief, logo, 2–3 copy lines in the user's words. Optional: brand colour for the beam. When there is no product image, generate one still through OpenDesign native media generation and workspace assets on a plain dark background, get the test image approved before any batch generation, and keep the product shape exact.

## Avoid

Lighting the whole product before the relight, more than one beam colour, strobing faster than three flashes per second, text sitting on the beam's hot core.

## Review

Product shape and logo are unaltered; every line of type is readable against both dark and flooded frames; flashes stay within photosensitivity limits.

## Provenance

Written for OpenMotion after surveying publicly listed workflow names and descriptions in ChatCut's preset gallery (November 2026). Original text; no ChatCut prompts, source code, templates or media are included. Apache-2.0, like the rest of the repository.

### 参考工艺来源：`cinematic-shot-designer.md`

# Cinematic Shot Designer (电影镜头语言设计师)

Turn a plain scene idea, emotional beat, or draft prompt into precise, model-executable camera direction tailored to OpenDesign 短剧/影视工作室's image and video models.

## 1. Execution & Cost Boundary

- **Boundary (Lighting Consultation vs. Relight Generation)**:
  - For lighting/camera consultation, prompt diagnosis, or shot planning, stay **plan-only** (zero generation spend).
  - When the user explicitly asks to generate relit images or motion shots, inspect current model rates / run a `dryRun: true` quote for the chosen settings and quantity, present the live estimate, and wait for explicit approval before calling `opendesign_capability_run` or `opendesign_studio_action(studio="tv", action="stage_produce")`.
- Only read existing canvas context (`opendesign_project_read`, `opendesign_asset_read`, `opendesign_discover` (target="models")) when the user references an active node or asks to inspect current prompts.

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
  - Always quote live pricing for the chosen model, duration, and quantity before generating.

## 4. Deliverable Contract

Always deliver cleanly structured sections:
1. **Intent & Format**: Aspect ratio (`9:16` / `16:9`), duration, recommended OpenTV model & preset IDs.
2. **Director's Breakdown**: Subject, environment, light motivation, lens/framing, camera trajectory.
3. **Ready-to-Paste Prompts**: Separate `Keyframe Image Prompt` and `Motion Video Prompt` (keeping visual wording concrete and concise).
4. **Optional Next Step**: Ask if the user wants to write these prompts onto canvas nodes (`opendesign_studio_action(studio="tv", action="canvas_author")`) before running any generation.
