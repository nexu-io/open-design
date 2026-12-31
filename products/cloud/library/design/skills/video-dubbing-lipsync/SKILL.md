---
name: video-dubbing-lipsync
description: "Cross-border video localization workflow adapting spoken scripts for natural syllable timing, matching speaker emotion and cadence, aligning lip-sync cues, and styling bilingual subtitles."
---

# 视频多语翻译与口型配音（Video Translation, Dubbing & Lip-Sync）

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

## 一、用户输入槽位（小白防跑偏 1–3 项）

- 待翻译配音的原视频文件（必填）
- 目标语言列表（如：中文→英文 / 英文→西语+葡语+日语，必填）
- 配音偏好（贴近原声克隆 / 专业播音或带货音色；是否需要保留双语字幕，可选）

## 二、OpenDesign 标准执行工作流

- 1. 人声与背景音分轨 + 精确时间轴字幕提取；
- 2. 等时长口语化本地化翻译（控制在原句 ±12% 音节时长内）；
- 3. 情感化 TTS 配音合成 + BGM 闪避混音；
- 4. 正面镜头精准口型同步（Lip-Sync）+ 本地化动态字幕封装导出。

## 三、防跑偏与质量红线

- 品牌名、产品型号、币种与参数严禁误译或擅自换算。
- 长视频先出前 10 秒样片确认音色与口型，避免浪费算力。

## 四、专业执行规范（OpenDesign 定制工艺）

## 1. 适用场景与商业价值
面向跨境电商带货视频、海外短剧（ReelShort / DramaBox / TikTok）、SaaS 产品演示与多语社媒矩阵，把一条母语视频高效本地化为英/西/葡/日/韩/德/法/中文多版本，**保住原音色情绪、音节时长与嘴型同步**，对标 Lovart `视频翻译与配音` 与可灵 `对口型`。

## 2. 五步本地化配音与口型同步流程

### Step 1：原片语音拆轨与时间轴提取
- 分离人声轨道（Vocals）与背景音乐/音效轨道（BGM + SFX），保留原始环境氛围音与卡点音效，绝不变成干巴巴的无背景音配音。
- 按语义句生成精确到 0.1 秒的源语言时间轴字幕（含说话人标识、情绪基调与停顿点）。

### Step 2：面向“口型与时长等长”的影视级本地化翻译（关键！）
- **拒绝直译机翻**：按目标市场地道口语习惯改写（尤其是电商卖点、短剧冲突台词、俚语笑点）。
- **音节时长硬约束（Isochrony）**：译文朗读时长必须控制在原句时长的 **±12%** 以内，避免配音被迫 1.8 倍鬼畜加速或音画脱节；对特写正面开口镜头，尽量匹配重音开合口节拍。

### Step 3：音色匹配与情感配音合成
- 根据说话人年龄、性别与原片情绪（兴奋带货 / 专业评测 / 戏剧冲突）选择匹配音色或克隆原声特征。
- 逐句核对停顿、重音与情绪起伏，再与原始保留的 BGM/SFX 做响度平衡混音（人声压低背景音 -14dB ~ -18dB Ducking）。

### Step 4：口型同步（Lip-Sync）分镜策略
- **正面清晰口播镜头**：启用口型同步模型对齐嘴部开合与下颌自然微动，保持面部肤质、牙齿与光照无闪烁伪影。
- **侧脸/远景/画外音/B-roll 镜头**：直接走精准音轨替换，不强行跑口型模型以节省算力并避免误变形。

### Step 5：本地化字幕样式与多语成片交付
- 自动移除或自然覆盖原视频硬字幕区域，叠加符合目标平台阅读习惯的本地化单语/双语动态字幕。
- 一次性交付：**目标语言成片 MP4** + **SRT 字幕文件** + **可二次微调台词的工程文件**。

## 3. 防跑偏红线
- **严禁翻错品牌名、型号、价格币种与单位**（如人民币价格需明确询问是否换算为美元/欧元，禁止擅自瞎换算）。
- **绝不把敏感文化梗直译出错**，发现文化差异词须主动给出本地化替代方案并标出说明。
- 涉及大批量多语种口型渲染前，先用前 10 秒样片让用户确认音色、译文与口型效果后再跑全片。

## 附录：已整合的底层工艺指令（源自实拉上游 SKILL.md，已适配 OpenDesign）

### 参考工艺来源：`openmotion-bilingual-captions.md`

# OpenMotion · Bilingual Captions

Build the video as a native OpenMotion HTML/CSS/JS composition through the installed OpenMotion production Skill: create or open the project, author the composition, save with revision protection and preview. This library Skill adds creative direction only; it registers no MCP Tool or production route. Treat palette, font and timing values below as starting points; a supplied Brandkit or the user's brand wins. For missing images, voice or music, first discover providers and model IDs with `OpenDesign Studio tools`, then generate with `OpenDesign Studio tools`; get the user's consent before any paid generation. Never invent quotes, numbers, specs or dates.

Use the creator's own recording and measured speech timing. Do not place graphics over someone else's speech, and keep the face and mouth clear.

**Status:** recipe / draft. No executable template or rendered comparison yet.

**Use for:** interviews, tutorials, lessons and creator talks that need the original words and a translation on screen together.

## Look

| Element | Starting value |
| --- | --- |
| Caption box | Dark panel `rgba(14,18,16,.66)`, 16 px radius, centred in the bottom 15% safe area |
| Original line | Bold sans, white `#FFFFFF`, the word being spoken in `#FFD45C` |
| Translation | Same width, about 70% of the original size, light italic serif or the same sans in `#D9E6DC` |
| Layout | One line per language, about 42 characters each; use a font that covers both scripts |

## Motion

- The pair cuts in on the first word of the phrase; no fade longer than 150 ms.
- Word highlight on the original line follows the measured word timing, not an even spread.
- The translation fades up 120–250 ms after the original, so the eye reads top line first.
- Swap pairs on phrase boundaries with a 2–3 frame gap; clear the caption during silences over 1 s.

## Inputs

Required: the creator's recording, a word-timed transcript in the spoken language, and the target language (ask; do not guess it from the chat language). Optional: an approved translation or glossary, whether both languages share one style or get separate styles, Brandkit fonts.

## Avoid

Translating names or terms the glossary keeps; three-line captions; a translation that outlives its phrase; captions over the mouth.

## Review

Every pair is readable twice at 1× speed; the translation says what was said, not more; no missing glyphs; highlight lands on each spoken word (±3 frames).

## Provenance

Written for OpenMotion after surveying publicly listed workflow names and descriptions in ChatCut's preset gallery (November 2026). Original text; no ChatCut prompts, source code, templates or media are included. Apache-2.0, like the rest of the repository.

### 参考工艺来源：`openmotion-caption-styling.md`

# OpenMotion · Caption Styling

Build the video as a native OpenMotion HTML/CSS/JS composition through the installed OpenMotion production Skill: create or open the project, author the composition, save with revision protection and preview. This library Skill adds creative direction only; it registers no MCP Tool or production route. Treat palette, font and timing values below as starting points; a supplied Brandkit or the user's brand wins. For missing images, voice or music, first discover providers and model IDs with `OpenDesign Studio tools`, then generate with `OpenDesign Studio tools`; get the user's consent before any paid generation. Never invent quotes, numbers, specs or dates.

Use the creator's own recording and measured speech timing. Do not place graphics over someone else's speech, and keep the face and mouth clear.

**Status:** recipe / draft. No executable template or rendered comparison yet.

**Use for:** talking-head clips, podcasts and tutorials that need readable or more energetic captions.

## Look

| Element | Starting value |
| --- | --- |
| Clean | Sentence case, Inter 600 at about 40 px, white with a soft shadow; spoken words full, upcoming ones at 30% |
| Pop | Uppercase condensed (e.g. Anton) at 70–80 px, black outline, two or three words at a time, active word `#FFE14D` |
| Marker | Poppins 800 at about 56 px, two words at a time, key word on a `#FF6B4A` box |
| Position | Lower third over the chest, clear of face, mouth and platform UI |
| Picker | A small panel with one live sample per style so the user can choose |

## Motion

- Time every word from the transcript; a word appears on its first frame of speech.
- Pop: the active word scales from 70% to 100% with a short overshoot (about 180 ms).
- Marker: the box wipes left to right behind the key word in about 200 ms.
- Change chunks on phrase boundaries, never mid-phrase.

## Inputs

Required: the creator's recording and a word-timed transcript. Optional: brand fonts and colours, a list of key words to emphasise, the target platform.

## Avoid

Captions that paraphrase the speech, more than one emphasis colour, captions over the face, chunks longer than the line width.

## Review

Captions match the audio word for word; timing is within ±2 frames; nothing covers the face; the chosen style stays consistent across the video.

## Provenance

Written for OpenMotion after surveying publicly listed workflow names and descriptions in ChatCut's preset gallery (November 2026). Original text; no ChatCut prompts, source code, templates or media are included. Apache-2.0, like the rest of the repository.
