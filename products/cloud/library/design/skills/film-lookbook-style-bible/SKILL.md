---
name: film-lookbook-style-bible
description: "Visual lookbook and lighting bible workflow locking color grading, time-of-day atmosphere, lens texture, and environment palettes so multi-shot films and series maintain strict visual continuity."
---

# 影视美术光影圣经（统一视觉画风）（Film Lookbook & Visual Style Bible）

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

## 一、用户输入槽位（小白防跑偏 1–3 项）

- 项目题材/世界观简介，或 1–3 张目标调性参考图（必填）
- 应用范围（短剧全季统一 / 品牌系列广告 / 游戏世界观设定）

## 二、OpenDesign 标准执行工作流

- 1. **风格基因提炼**：把模糊风格词（如“王家卫感/赛博国风”）拆解为可执行的色彩比例（60/30/10 精确色值）、对比度曲线、颗粒度、镜头焦段偏好与天气光影规则。
- 2. **正负提示词风格锁（Style Prefix & Negative Lock）**：生成一段可直接注入每一镜的标准化风格锚定词，以及禁止出现的出戏元素黑名单。
- 3. **可视 Lookbook 样板板输出**：生成 4–6 格代表性光影/材质/环境氛围样板图，供全剧/全团队复用。

## 三、防跑偏与质量红线

- 风格规范必须具象到色值、光源色温与材质质感，不得只给空泛形容词。
- 确保风格锚定词精炼可控，不与单镜头的动作/人物主体提示词冲突。

## 附录：已整合的底层工艺指令（源自实拉上游 SKILL.md，已适配 OpenDesign）

### 参考工艺来源：`film-lookbook-bible.md`

# Execution Steps
1. Translate `{{worldTheme}}` and optional visual cues from `{{styleReference}}` into 4 complementary cinema environments (exterior architectural scale, intimate interior lighting, tactile texture/bokeh close-up, atmospheric human silhouette).
2. Enforce the chosen optical & color system (`{{opticalStyle}}`) with authentic lens physics, natural shadow falloff, and zero glossy AI plastic look.
3. Render one clean 16:9 dark matte-charcoal moodboard containing the 4 photographic frames above 5 clean circular color swatches—strictly zero text, zero hex strings, zero typography, zero watermarks.
4. Present the lookbook board via `opendesign_present` alongside a concise Chinese cinematography guide (镜头焦段建议 / 布光原则 / 禁区提示).

### 参考工艺来源：`opentv-director.md` (adapted for OpenDesign Studio)

# Multi-Shot Continuity & Director Rules

When applying a visual lookbook across an episodic drama or multi-shot OpenTV / OpenDesign project:

1. **Channel & Model Readiness**: Always inspect available image/video models in the current workspace before generating lookbook boards or shot keyframes, and pause for cost confirmation before paid batch runs.
2. **Consistent Visual Anchors**: Lock 60/30/10 palette hex values, key-to-fill contrast ratio, lens focal length range, color temperature (Kelvin), and film grain / surface texture rules inside the project's style anchor so every character sheet, environment still, and video clip matches the same world.
3. **Deliverable First**: Deliver the 4-frame + 5-swatch lookbook board plus a concise lighting/lens cheat sheet and negative-prompt block before generating episode shots.
