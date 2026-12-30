---
name: product-ad-ugc-video
description: "Performance-oriented product ad and UGC short-video direction turning product photos or briefs into a scroll-stopping hook, proof-driven storyboard, and conversion-ready ad cut."
---

# 爆款带货短视频 / UGC 广告（Product Ad & UGC Video）

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

## 一、用户输入槽位（小白防跑偏 1–3 项）

- 商品图片 / 商品链接 / 核心卖点简介（至少提供一项）
- 广告风格（真人 UGC 种草口播 / 苹果风科技大片 / 15 秒电商投流爆款，默认 15s 投流 UGC）
- 投放平台与画幅（抖音/TikTok/Reels 默认 9:16 竖屏，官网/YouTube 可选 16:9）

## 二、OpenDesign 标准执行工作流

- 1. **去广告味脚本（Hook-Problem-Proof-CTA）**：用第一人称自然口语写 15–30 秒脚本，前 2 秒用真实痛点或视觉奇观抓住注意力，中段展示可视化的产品证据（Before/After 或特写），结尾只留 1 个明确行动号召。
- 2. **分镜与画面生成**：逐节拍匹配真实产品特写、使用动作镜头与动效卖点字卡，锁死商品一致性。
- 3. **配音字幕与成片封装**：生成口语节奏配音、高可读关键词高亮字幕与卡点 BGM，交付可直接投放的视频成片 + 可改文案工程。

## 三、防跑偏与质量红线

- 脚本必须是说人话的真实分享口吻，严禁“尊享品质/颠覆想象/全网最低”等空洞广告腔。
- 产品数字、价格、成分与功效必须严格来自用户输入，绝不编造参数或评测数据。
- 未获用户确认前不自动触发批量高耗算力渲染；先给分镜表确认再出成片。

## 附录：已整合的底层工艺指令（源自实拉上游 SKILL.md，已适配 OpenDesign）

### 参考工艺来源：`openmotion-ad-script.md`

# OpenMotion · Ad Script

Build the video as a native OpenMotion HTML/CSS/JS composition through the installed OpenMotion production Skill: create or open the project, author the composition, save with revision protection and preview. This library Skill adds creative direction only; it registers no MCP Tool or production route. Treat palette, font and timing values below as starting points; a supplied Brandkit or the user's brand wins. For missing images, voice or music, first discover providers and model IDs with `OpenDesign Studio tools`, then generate with `OpenDesign Studio tools`; get the user's consent before any paid generation. Never invent quotes, numbers, specs or dates.

**Status:** recipe / draft. No executable template or rendered comparison yet.

**Use for:** product promos, app launches and creator-style ads that need a script and shot plan before anything is made.

## Look

| Element | Starting value |
| --- | --- |
| Script table | Time · Beat · Line · Visual, one row per beat; active beat marked in coral `#FF6B4A` |
| Preview | A 9:16 or 16:9 frame per beat beside the table, matching the target format |
| Captions | Bold sans, white, one coloured keyword per line |
| Tone | Spoken first person or a viewer-facing line; plain words, no slogans |

## Motion

- Hook in the first 1.5 s: a concrete outcome or a surprising, true line.
- One beat every 2–5 s: hook, problem, proof, payoff, call to action.
- Proof is shown on screen (a demo, a before/after, a real screen), not just said.
- The call to action fills the last 2–3 s and asks for one thing.

## Inputs

Required: the product page or notes with the claims that can be made, who the viewer is, length and aspect ratio. Optional: existing footage or screen recordings, the offer, brand voice. Offer 2–3 angles (pain, transformation, demo, objection) and write the chosen one in full.

## Avoid

Invented prices, numbers, guarantees, reviews or endorsements; feature lists in place of benefits; more than one call to action; visuals the user cannot actually make; naming competitors.

## Review

The first two seconds say why the viewer should care; every claim points to a source; the script reads aloud within the length; each beat has a visual and caption the user can produce.

## Provenance

Written for OpenMotion after surveying publicly listed workflow names and descriptions in ChatCut's preset gallery (November 2026). Original text; no ChatCut prompts, source code, templates or media are included. Apache-2.0, like the rest of the repository.

### 参考工艺来源：`commerce-ugc-15s-ad.md`

# 15s Commerce & UGC Performance Ad (15秒买量带货与口播成片)

Produce punchy `9:16` 15-second product/UGC performance ads combining real product imagery, presenter lip-sync, upbeat voiceover, and subtitle-safe conversion framing.

## 1. Execution & Cost Boundary

- **Boundary**: `full-pipeline-confirm`.
- Phase A imports user product photos (`opendesign_asset_write` / workspace asset attachments) if provided, lays out the 4-beat 15s DAG via `opendesign_studio_action` (`studio="tv"`, `action="canvas_author"`, zero paid spend), preserves exact brand/SKU claims without inventing unverified specs, and prints an itemized live quote from `dryRun: true` / current model rates for the chosen settings and clip durations.
- **Confirmation Gate**: Pause after wiring nodes and wait for explicit approval before calling `opendesign_studio_action(studio="tv", action="stage_produce")` (quote with `dryRun: true` first), `opendesign_capability_run`, or Motion Studio composition assembly (`opendesign_project_write` + `opendesign_file_write` with `studio="motion"`). An auto-run request does not approve spending.

## 2. 4-Beat 15-Second Conversion Structure

| Beat | Duration | Visual & OpenTV Model | Audio & Copy Role |
| --- | --- | --- | --- |
| Beat 1 · Pain Hook | `3s` | Relatable frustration close-up (`google/nano-banana-3/text-to-image` -> `minimax/h3-developer/image-to-video`) | Punchy question hook (`rhythm-hook-3s`) |
| Beat 2 · Hero Product Reveal | `4s` | Imported product photo -> `google/nano-banana-3/edit` -> `minimax/h3-fast/reference-to-video` | Key differentiator + crisp SFX hit (`elevenlabs/sfx-v3/text-to-sound-effects`) |
| Beat 3 · Presenter Lip-Sync | `5s` | Talking-head clip + TTS audio (`alibaba/qwen-audio-3.1-tts-flash/text-to-speech`) -> `veed/lipsync` (`mode: 'lipsync'`) | Authentic UGC testimonial line |
| Beat 4 · CTA End Card | `3s` | Clean studio composition (`openai/gpt-image-2.6-flare/text-to-image` -> `minimax/h3-max-turbo/image-to-video`) | Offer reminder + clean bottom safe zone for SRT & CTA |

## 3. Compliance & Stitch Checklist

- Never fabricate discounts, medical claims, or unprovided product specifications.
- Wire `voiceover` (`audioTrackKind: 'voiceover'`), upbeat `bgm` (`minimax/music-3.0`, auto-ducked at `0.25`), and `sfx` into the `editor` node, then verify final `1080x1920` MP4 via `opendesign_asset_read` and Motion Studio composition assembly (`opendesign_project_write` + `opendesign_file_write` with `studio="motion"`) with `subtitlesSrt`.

### 参考工艺来源：`product-hero-commercial.md`

# Studio Product Hero & Multi-Angle Showcase (商业产品棚拍大片)

Transform user-provided product photos (or a detailed SKU brief) into high-craft commercial stills and smooth turntable/macro motion shots without warping logos or packaging geometry.

## 1. Execution & Cost Boundary

- **Boundary**: `canvas-confirm`.
- Import the user's source product files with `opendesign_asset_write` / workspace asset attachments (never overwrite originals), construct the multi-angle studio node graph with `opendesign_studio_action` (`studio="tv"`, `action="canvas_author"`, zero paid spend), display the per-node cost estimate, and **stop for user confirmation** before invoking `opendesign_studio_action(studio="tv", action="stage_produce")` (quote with `dryRun: true` first) or `opendesign_capability_run`.

## 2. Product Fidelity & Lighting Blueprint

1. **Preserve Exact SKU Geometry**:
   - Wire the imported source image directly into every `google/nano-banana-3/edit` (`mode: 'image-to-image'`) and `minimax/h3-fast/reference-to-video` (`mode: 'reference-to-video'`) node.
   - Explicitly specify: `keep exact product silhouette, label typography, proportions, and surface finish from reference image`.
2. **Three Standard Commercial Angles**:
   - **Hero 3/4 Studio Shot**: Softbox rim highlight, subtle slate/stone podium, clean negative space for brand lockup.
   - **Macro Material Detail**: 100mm macro focus on brushed metal, condensation droplets, glass refraction, or fabric weave.
   - **Lifestyle Context Shot**: Product resting naturally on a sunlit marble counter or warm minimalist desk.
3. **Upscale & Turntable Motion**:
   - Chain `atlascloud/image-upscaler` before hero export or I2V.
   - Use slow, stabilized camera moves (`slow 30-degree orbital pan`, `gentle linear dolly push`) with `minimax/h3-fast/reference-to-video` or `kwaivgi/kling-v3.0-pro/image-to-video` for flagship glass/liquid reflections (quote live rates for chosen settings before generating).

### 参考工艺来源：`higgsfield-product-reel.md`

# Execution Steps
1. Inspect the attached white-background product photo (`{{productPhoto}}`) and lock exact product silhouette, material finish, colorway, and visible label details. If `{{productPhoto}}` is missing or heavily occluded, politely ask once for 1 clean full-product white-background image without asking for technical camera parameters.
2. Stage the product cleanly inside the chosen commercial environment (`{{sceneStyle}}`) with physically grounded contact shadows, controlled rim/key studio lighting, and smooth high-end hero camera choreography (slow orbit, push-in, or parallax glide).
3. Render the video strictly in aspect ratio `{{aspectRatio}}` with zero product warping, zero garbled packaging text, zero platform watermarks, and zero unsolicited end-card logos.
4. Present the final clean commercial reel via `opendesign_present`.

### 参考工艺来源：`brand-tvc-film.md`

# Execution Steps
1. Inspect `{{productVisual}}` and lock exact product geometry, material finish, proportions, and silhouette. If `{{productVisual}}` is missing, politely ask once for 1 clean product image.
2. Build a cohesive 3-beat commercial narrative around `{{brandStory}}` in the `{{commercialTone}}` style: human/environmental sensory cue -> tactile product hero moment with natural light caustics/reflections -> serene brand-atmosphere close.
3. Render 16:9 ARRI Alexa commercial-grade footage with stable cinematic camera choreography, realistic physics, zero product warping, zero garbled packaging text, and zero unsolicited third-party logos or price tags.
4. Present the final commercial reel via `opendesign_present` alongside a concise Chinese 3-beat voiceover & music cue recommendation.
