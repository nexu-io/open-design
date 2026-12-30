---
name: image-hd-upscale-restore
description: "Fidelity-preserving image upscaling and restoration guidance recovering fine surface detail, crisp edges, and clean tonal balance while strictly avoiding face drift or hallucinated artifacts."
---

# 智能画质增强与老图高清修复（AI Image Upscale & HD Restoration）

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

## 一、用户输入槽位（小白防跑偏 1–3 项）

- 需要高清修复/放大的原图（必填）
- 目标清晰度与类型（2K/4K；人像保真 / 电商商品 / 二次元插画 / 老照片修复，默认自动识别）

## 二、OpenDesign 标准执行工作流

- 1. 自动诊断原图退化类型（低分辨率/运动模糊/JPEG 压缩噪点/划痕）；
- 2. 按人像/商品/平面类型匹配保真重绘强度，重建真实材质与边缘；
- 3. 输出 2K/4K 无损高清图并提供修复前后细节对比。

## 三、防跑偏与质量红线

- 绝不改变原图人脸身份、商品造型和原有文字拼写。
- 禁止过度锐化导致白边光晕或过度磨皮导致塑料感。

## 四、专业执行规范（OpenDesign 定制工艺）

## 1. 适用场景
针对电商旧图、AI 初稿小图、截图模糊素材、老照片划痕噪点及压缩锯齿，在不改变原图构图、人脸特征与文字内容的前提下，智能重建真实纹理并放大至 2K / 4K 商用清晰度。

## 2. 修复分级策略（按原图类型自动匹配）
1. **人像与影视剧照修复**：重点恢复瞳孔高光、发丝细节与自然皮肤微纹理，**严禁过度磨皮或把人脸“重画成另一个人”**。
2. **电商商品与材质修复**：增强金属拉丝、织物纤维、玻璃反光与边缘锐度，严格保真包装文字与商标轮廓。
3. **老照片与压缩截图修复**：先去 JPEG 块状伪影、去彩噪与折痕，再做克制锐化与自然色彩平衡。
4. **二次元/平面海报修复**：保持干净平涂色块与利落线条，防止出现多余杂点纹理。

## 3. 执行护栏
- **保真优先于脑补**：重绘幅度（Denoise）严格控制在保守区间，绝不凭空添加原图没有的饰品、背景物体或修改字母数字。
- 输出时同步提供修复前后对比要点（目标分辨率、噪点清理项、文字/人脸保真确认）。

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
