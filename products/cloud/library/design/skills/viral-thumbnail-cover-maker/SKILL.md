---
name: viral-thumbnail-cover-maker
description: "High-CTR thumbnail and cover design direction applying visual hierarchy, curiosity-gap framing, mobile-safe title placement, and platform-native 3:4, 16:9, or 9:16 ratios."
---

# 高点击封面图（小红书 / YouTube / 短剧）（High-CTR Thumbnail & Cover Maker）

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

## 一、用户输入槽位（小白防跑偏 1–3 项）

- 视频/笔记主题与封面核心大字（建议 4–10 字，必填）
- 主体照片/角色图/产品图（可选，无图可由 AI 按主题生成）
- 目标平台与画幅（YouTube/B站 16:9 · 小红书 3:4 · 抖音/短剧 9:16）

## 二、OpenDesign 标准执行工作流

- 1. **缩略图可读性构图**：按手机信息流小图尺寸倒推设计——1 个高情绪大主体 + 1 句超大对比标题 + 最多 1 个视觉对比元素（箭头/数字/Before-After）。
- 2. **3 方向变体同步产出**：默认提供 3 个差异化高点击方向（强情绪特写版 / 强反差对比版 / 杂志极简大字版）方便做封面 A/B 测试。
- 3. **防遮挡与安全区检查**：避开 YouTube/B站右下角时长角标、抖音底部文字区与小红书角落标签。

## 三、防跑偏与质量红线

- 封面文字精简且超大号、高对比，避免出现小字说明书或 3 行以上长段落。
- 严禁低俗擦边或虚假诱导点击元素。

## 附录：已整合的底层工艺指令（源自实拉上游 SKILL.md，已适配 OpenDesign）

### 参考工艺来源：`higgsfield-youtube-thumbnail.md` (adapted for OpenDesign Studio)

# High-CTR Thumbnail Craft Direction

Create a clean thumbnail concept, generate each variant through OpenDesign Studio's native image generation tools, inspect it, and make only requested surgical edits.

## UX rules

1. Match the user's language. Keep internal tool/model mechanics out of normal chat.
2. Do not ask for facts already present in the brief. Ask one compact question only when a missing choice changes the result.
3. Never invent claims, outcomes, products, people, screenshots, or statistics that are not true of the video.
4. Do not print raw JSON or internal job IDs to the user. Deliver the rendered visuals with a short variant label.
5. A style-reference thumbnail is for visual analysis only. Never pass another creator's thumbnail directly as an identity/composition copy reference; analyze its framing, contrast, palette, and emotion, then generate an original scene.
6. Give every concept, emotion, or camera take its own deliberate prompt instead of repeating identical paraphrases.

## Intake gates

Collect only what the brief does not answer:

- The video's topic/title and the truthful promise the thumbnail may imply.
- Exact scene requirements, if any.
- Who appears: 0–3 people. If a concept needs a person and no face photo was provided, ask whether to use the user, another provided person, or a generic generated character. Never choose silently.
- Optional style-reference thumbnail. Analyze it visually for energy, framing, split layout, palette, and emotion without copying its identity.
- Optional logo and whether it stays flat or becomes a 3D object.
- Optional headline, 2–4 words. Keep headline typography massive, crisp, and legible at mobile thumbnail scale (or deliver a clean text-free base when requested).
- Ratio: `16:9` for YouTube/Bilibili, `3:4` for Xiaohongshu, or `9:16` for Shorts/Reels/Short Drama.
- One final concept or a 3–4 variant set for A/B comparison.

If the user gives an emotion count without names, use this ladder: shock, hype, rage, awe, laugh, fear, smug, charisma, confusion, determination, disgust.

## Concept gate

Brainstorm at least five truthful concepts internally across multiple frameworks (Curiosity Gap, Before/After Contrast, Reaction + Hero Object, Bold Minimalist Statement, Split Comparison), then select the strongest information gap with one focal subject and minimal clutter. Combine frameworks only when the result still reads in under one second at roughly 120px wide.

When a reference thumbnail exists, extract this structure before prompting:

```text
brief, generic subject pose/action, elements, location, composition, background,
split (true/false), split_count, person_count, emotion, emotion_detail
```

The reference supplies art direction, never a specific identity. User instructions override it field by field.

## Reference order

Attach face reference images first in character order, then the brand logo. When two or more references are attached, begin the prompt with an explicit manifest such as:

```text
IMAGE REFERENCES: image 1 = CHARACTER 1 face reference; image 2 = brand logo.
```

## Prompt contract

Assemble every main-render prompt in this order:

1. **Frame:** `Bold, punchy YouTube-thumbnail composite — poster-grade, photoreal and high-impact, NOT a muted cinematic movie still, <ratio>, single unified frame — no split-screen, no diagonal divide, everything blends smoothly and organically across the same continuous shot.` For `9:16`, add `faces in the upper two-thirds`. A requested graphical representation replaces photoreal language with a clean diagram/graphic brief.
2. **Scene brief:** depict the user's exact content.
3. **Text:** default `No text, no readable UI labels, no watermark.` For explicit baked headline: `TEXT: bold thumbnail headline text baked into the image, reading exactly "<TEXT>" — massive, ultra-legible sans-serif with a clean outline/glow treatment, placed where it never covers the subject's face. No other text, no watermark.`
4. **Subjects:** large, foreground-dominant, chest-up or medium-close, filling about 40–60% of the frame. End with `All faces crisply sharp as the anchors of the shot.`
5. **Key elements:** only signature props/effects that explain the information gap.
6. **Logo:** preserve exact shapes, colors, proportions, and letterforms; keep it away from faces.
7. **Location:** place, time, weather, and atmosphere when relevant.
8. **Composition:** one power-third hero, clear scale hierarchy, depth, and strong subject/background separation.
9. **Background:** vivid high-contrast color field or environment, soft vignette and edge falloff; do not divide it unless a split layout was explicitly requested.
10. **Lighting on people:** `signature YouTube thumbnail lighting rig — strong key light sculpting the face, soft dreamy fill lifting shadows, and defined back light plus hair light tracing a clean bright rim around hair, shoulders and silhouette.` Only the rim may use a colored accent.
11. **Grade:** vivid, bright, glossy, poster-punchy, deep blacks, crisp highlights, rich saturated colors, cohesive as one image. Restrain it only for an explicit calm/premium/muted brief.

For each photo-referenced person, include:

```text
CHARACTER N: the person from attached face reference #K — IDENTITY LOCK: reproduce
this exact person with a photographic identity match — same bone structure, eye shape,
nose, lips, jawline, skin tone, hairline and hair texture. Do not beautify, average,
or restyle the face. Expression: <emotion phrase>.
```

### Split layouts

Use a split only when the user asks for `split`, `before/after`, `versus`, `side by side`, or the analyzed reference is split. Do not invent a split screen for ordinary single-subject topics.

### 参考工艺来源：`openmotion-content-cover.md`

# OpenMotion · Content Cover

Build the video as a native OpenMotion HTML/CSS/JS composition through the installed OpenMotion production Skill: create or open the project, author the composition, save with revision protection and preview. This library Skill adds creative direction only; it registers no MCP Tool or production route. Treat palette, font and timing values below as starting points; a supplied Brandkit or the user's brand wins. For missing images, voice or music, first discover providers and model IDs with `OpenDesign Studio tools`, then generate with `OpenDesign Studio tools`; get the user's consent before any paid generation. Never invent quotes, numbers, specs or dates.

**Status:** recipe / draft. No executable template or rendered comparison yet.

**Use for:** Video thumbnails, vertical social covers, podcast episode art and article headers made from the content itself.

## Look

| Element | Starting value |
| --- | --- |
| Format | 3:4 vertical or 16:9 thumbnail, as the platform needs; show options side by side, the pick enlarged |
| Bold set | Yellow `#FFD43B` or red `#E8322B` ground, heavy condensed caps 3–5 words, a rotated sticker tag |
| Safe set | Off-white `#F4EFE6` or navy `#1C2340`, a serif or clean sans headline, one quiet accent |
| Person | A real frame of the creator, cut out, face large and unobstructed |
| Proof | Source panel showing the transcript line the title came from, highlighted in `#FFE24A` |

## Motion

- Highlight the chosen transcript line in 0.6 s and pop 2–3 keywords as chips.
- Generate four options, two bold and two safe, each popping in 350 ms apart.
- Mark the pick with a check, fade the rest in 0.5 s, then scale the pick to fill the frame in 0.9 s.
- Finish on the chosen cover held for 2 s with a label of its format.

## Inputs

Required: the video transcript or article text, at least one clear frame of the creator if they appear. Optional: channel style or past covers, platform and ratio, words that must or must not appear.

If no usable frame exists, a cover portrait may be generated through OpenDesign native media generation and workspace assets only with the user's consent, after one approved test image, and it is labelled as generated.

## Avoid

Titles the content does not deliver on, expressions the creator never made, more than six words, small text.

## Review

Every headline is traceable to a line in the source; the face and headline are readable at 160 px wide; bold and safe sets look clearly different; the final cover is exported at the platform's size.

## Provenance

Written for OpenMotion after surveying publicly listed workflow names and descriptions in ChatCut's preset gallery (November 2026). Original text; no ChatCut prompts, source code, templates or media are included. Apache-2.0, like the rest of the repository.

### 参考工艺来源：`movie-keyart-poster.md`

# Execution Steps
1. Inspect `{{keyStill}}` and strictly lock the protagonist facial features and key visual motif. If `{{keyStill}}` is missing, politely ask once for 1 clear still or character image.
2. Compose a museum-grade 3:4 vertical theatrical Key Art layout matching `{{posterStyle}}` with deliberate visual safe zones at top or bottom so typography never covers faces or eyes.
3. Render ONLY the clean user-provided title/tagline from `{{titleAndTagline}}` with crisp, legible film-title hierarchy—strictly omit fake gibberish billing blocks, fake festival laurels, or third-party studio logos.
4. Present the final high-resolution 3:4 poster via `opendesign_present`.
