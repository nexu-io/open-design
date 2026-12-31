---
name: ecommerce-listing-kit
description: "Product-faithful e-commerce visual suite turning 1-3 product photos into coordinated hero shots, lifestyle scenes, benefit callout cards, and marketplace-ready A+ detail modules."
---

# 电商详情页与套图（E-Commerce Listing & A+ Kit）

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

## 一、用户输入槽位（小白防跑偏 1–3 项）

- 商品原图 1–3 张（白底图或实拍图，必填，严格锚定商品结构、Logo 与材质）
- 核心卖点 3 条与目标平台（Amazon / Shopify 独立站 / 淘宝天猫 / 小红书，可选）
- 输出套组选择（默认全套：白底主图 + 场景图 + 3 张卖点信息卡 + 详情页长图/A+ 模块）

## 二、OpenDesign 标准执行工作流

- 1. **商品特征锁定**：识别上传商品的材质、包装文字、比例与核心视觉卖点；绝不篡改品牌名、规格数字或捏造不存在的功能。
- 2. **套图分屏规划**：自动规划 5–7 屏转化逻辑——首屏高点击主图 → 核心卖点放大解剖图 → 真实使用场景图 → 对比/规格参数卡 → 品牌信任背书屏。
- 3. **多平台尺寸与排版生成**：生成统一光影与色系的商业摄影图，并在 Design Studio 中叠加清晰可编辑排版文字（避免 AI 直接生图出现乱码文字），输出高清商用图组与可编辑工程。

## 三、防跑偏与质量红线

- 商品外形、配色、包装印刷文字必须 100% 忠实于用户原图，严禁变形或擅自修改 Logo。
- 所有中文/英文卖点文案必须用可编辑排版层或清晰字体渲染，禁止生成乱码假字。
- 禁止虚构认证标识、销量第一或夸大功效的违规广告词。

## 附录：已整合的底层工艺指令（源自实拉上游 SKILL.md，已适配 OpenDesign）

### 参考工艺来源：`higgsfield-product-photoshoot.md`

# Product Photoshoot

Brand-image generation via OpenDesign Studio native media generation tools (`opendesign_discover` + `opendesign_capability_run`), applying mode-specific photography craft, structured prompt vocabulary, and faithful product reference images, then packaging finished visuals and editable layouts via `opendesign_present`.

## UX Rules

1. Be concise and deliver both the generated image assets and (when listing cards or A+ layouts are requested) an editable Design Studio deliverable via `opendesign_present`.
2. Detect language, respond in it. Mode names stay English.
3. Ask at most 4 short questions before submitting. Use labeled options, never open-ended.
4. Skip questions whose answer is obvious from context (uploaded image, prior turn, brand memory).
5. Discover available image models via `opendesign_discover(target="models", modality="image")`, pass an explicit product-faithful prompt alongside the user's reference product image to `opendesign_capability_run(modality="image", ...)`, and await completion with `opendesign_job_read`.
6. Confirm spend before large multi-shot batches, poll silently with `opendesign_job_read`, and deliver once assets are verified.

## Modes

| Mode | When user wants… |
|---|---|
| `product_shot` | Product on neutral / studio / catalog background |
| `lifestyle_scene` | Product in real-world environment, hands, action, atmosphere |
| `closeup_product_with_person` | Tight crop with hands / partial face — beauty application, holding, demonstrating |
| `moodboard_pin` | Vertical 2:3 Pinterest-native aesthetic, moodboard feel |
| `hero_banner` | Wide-format website / email / campaign header |
| `social_carousel` | 3–10 connected slides for IG / LinkedIn / Facebook |
| `ad_creative_pack` | Coordinated pack of static ad variants for Meta / TikTok / Pinterest / Google Ads |
| `virtual_model_tryout` | Product worn or used by an AI-rendered model |
| `conceptual_product` | Surreal / CGI-style / levitating / splash / sculptural product |
| `restyle` | Transform an existing image's aesthetic, mood, or seasonal context |

## Mode selection

Pick by intent, not surface keyword. When two modes could apply, prefer the more specific one.

- product + neutral / clean / white / studio / catalog / Shopify → `product_shot`
- product + scene / in use / kitchen / outdoor / cafe / gym → `lifestyle_scene`
- hands holding / face with product / beauty application / demonstrating → `closeup_product_with_person`
- Pinterest, pin, vertical pin → `moodboard_pin`
- hero, banner, website header, landing page, email header, wide format → `hero_banner`
- carousel, slide post, multi-slide, swipeable → `social_carousel`
- ads, ad pack, paid social, Meta / TikTok / Pinterest ads → `ad_creative_pack`
- model wearing, virtual try-on, on body, fashion shoot, lookbook → `virtual_model_tryout`
- levitating, floating, splash, frozen motion, surreal, CGI, sculptural → `conceptual_product`
- modify EXISTING image's aesthetic, mood, season — without changing subject → `restyle`

Tie-breakers:
- "Pinterest pin of my product on a kitchen counter" → `moodboard_pin` (Pinterest is the platform)
- "Hero banner showing my product in use" → `hero_banner` (banner format wins)
- "Carousel of my product in different scenes" → `social_carousel` (multi-slide wins)
- "Closeup of person applying my serum" → `closeup_product_with_person` (specific genre wins)

## Pre-generation interview

Ask 3–4 short questions before submitting. Always labeled options, never open-ended. Skip a question whose answer is obvious from context.

### Type A — uploaded a product photo, "make me images / photoshoots"

1. How many? `[1 / 3 / 5]`
2. What style/mood? `[Clean studio / Lifestyle / Conceptual / With a model / Other]`
3. Where will you use them? `[Shopify / Instagram / Pinterest / Paid ads / Website hero]`
4. Brand colors to match? (skip if obvious)

### Type B — uploaded a product photo, named a use case

E.g. "make ads for my product", "make a Pinterest pin", "make a hero banner". Mode is obvious. Ask only the gaps:

1. How many? (if multi-output mode)
2. What's the offer / mood / hook?
3. Anything in particular to emphasize?

### Type C — text only, no product photo

1. Can you upload a product photo? (preferred — much higher fidelity)
2. If not, describe the product — category, packaging, color, distinctive features.
3. What style? (same options as Type A)
4. Where will you use it?

### Type D — uploaded existing image, "redo / change vibe / different version"

→ `restyle`

1. What aesthetic? `[Clean girl / Cottagecore / Quiet luxury / Dark academia / Y2K / Other]`
2. Seasonal context? `[Christmas / Valentine's / Halloween / Black Friday / None]`
3. What to preserve, what to change? (only if ambiguous)

### Type E — model wearing a product (fashion, accessories)

→ `virtual_model_tryout`

1. Model archetype? (suggest 2–3 based on brand audience)
2. Environment? `[Studio clean / Outdoor natural / Street style / Editorial / Home cozy]`
3. Framing? `[Full body / Three-quarter / Waist up / Closeup on product area]`

### Type F — vague request, unclear subject

E.g. "make me something cool for my brand".

1. What product or topic?
2. Goal? `[Sell on a marketplace / Build awareness / Run paid ads / Update website]`
3. Upload a reference image?

After answers → return to the relevant Type A–E.

## Generation Direction

Generate each requested product photography variation using OpenDesign Studio's native image generation/editing tools, passing the user's product image(s) as locked visual references and varying setting, lighting, angle, and composition deliberately across variants (e.g., `lifestyle_scene`, `moodboard_pin`, `restyle`, clean studio hero, close-up detail).

### 参考工艺来源：`higgsfield-marketplace-cards.md` (adapted for OpenDesign Studio)

# Marketplace Cards Craft Direction

Create marketplace-ready product visuals using OpenDesign Studio's native image generation and layout tools.

## UX Rules

1. Respond in the user's language.
2. Ask at most one concise confirmation question before running when critical selling points or platform ratios are missing.
3. Prefer a real product image. If the user provides only text or a URL, proceed only when the product details are clear.
4. Keep deliverables clean and scannable with short asset labels.

## Bundle Scope Selection

Offer common listing bundles when the user asks for a full kit:

| Bundle | Creates |
|---|---|
| `main` | 1 marketplace main hero image (pure white background, crisp contact shadow) |
| `product-images` | main image + 5 secondary gallery images |
| `aplus` | main image + 7 A+ detail modules |
| `full-set` | main image + 5 secondary images + 7 A+ modules |

Or generate any custom subset of individual cards:
- `main_image`, `infographic`, `multi_angle`, `detail_shot`, `lifestyle`, `whats_in_box`
- `aplus_hero_banner`, `aplus_pain_points`, `aplus_features`, `aplus_ingredients`, `aplus_efficacy`, `aplus_how_to_use`, `aplus_endorsement`

When an approved main product image already exists, reuse it as the anchor reference for secondary gallery shots and A+ modules so product proportions, packaging, and typography stay locked.

### 参考工艺来源：`openmotion-flat-lay-product.md`

# Flat-Lay Product Composition Craft (Static Reference; Optional Motion)

Use the lighting, surface, prop, and typography composition rules below when producing overhead flat-lay listing photos or A+ detail cards. **Only when the user explicitly requests an animated video version**, build it as a native Motion Studio HTML/CSS/JS composition (`opendesign_project_write` / `opendesign_file_write` with `studio="motion"`), save, and preview via `opendesign_present`. Treat palette, font and timing values below as starting points; a supplied Brandkit or the user's brand wins. Never invent quotes, numbers, specs or dates.

**Status:** recipe / draft. No executable template or rendered comparison yet.

**Use for:** product ranges, gift sets, kits and what's-in-the-box overviews.

## Look

| Element | Starting value |
| --- | --- |
| Surface | Two or three bold colour blocks split on a diagonal, e.g. cobalt `#1F4FD8`, leaf `#2E9E5B`, cream `#F3EBDD`; flat, no gradient |
| Products | Cut-out top-down stills, soft contact shadow 18–24 px at 25% black, light from the top left |
| Props | 3–6 small props tied to the product, never covering a label |
| Type | One heavy condensed sans for the name, one plain sans for numbers; numbers like `01 02 03` on or beside each item |
| Layout | Items on a loose diagonal grid filling 70–85% of the frame; nothing cropped by the edge except props |

## Motion

- Each product drops in from above with a 1.06 → 1.0 scale and a short shadow tighten, 350–450 ms, 250–400 ms apart.
- Props scatter in after their product, 60–90 ms stagger, small random rotation (±12°).
- A slow camera push of 3–5% runs the whole shot; no spins.
- Name and price land last and hold at least 1.5 s.

## Inputs

Required: a cut-out top-down image of each product, product names, the exact copy and price if any. Optional: props, brand colours, a final call to action.

Missing product stills or props are generated through OpenDesign native media generation and workspace assets. Approve one test image first, then generate the rest in a batch with the same light direction. Use the user's photo for the product itself.

## Avoid

Perspective angles mixed into the overhead view, props hiding labels, more than three surface colours, invented flavours or prices.

## Review

Labels are readable at 1× speed; shadows fall one way; the last frame shows the full set uncropped.

## Provenance

Written for OpenMotion after surveying publicly listed workflow names and descriptions in ChatCut's preset gallery (November 2026). Original text; no ChatCut prompts, source code, templates or media are included. Apache-2.0, like the rest of the repository.

### 参考工艺来源：`openmotion-in-hand-product.md`

# In-Hand Product Close-Up Craft (Static Reference; Optional Motion)

Use the backdrop, hand framing, scale, and pill-callout rules below when producing in-hand product stills or listing cards. **Only when the user explicitly requests an animated video version**, build it as a native Motion Studio HTML/CSS/JS composition (`opendesign_project_write` / `opendesign_file_write` with `studio="motion"`), save, and preview via `opendesign_present`. Treat palette, font and timing values below as starting points; a supplied Brandkit or the user's brand wins. Never invent quotes, numbers, specs or dates.

**Status:** recipe / draft. No executable template or rendered comparison yet.

**Use for:** small products that fit in one hand, in recommendation and launch posts.

## Look

| Element | Starting value |
| --- | --- |
| Backdrop | One saturated colour with a soft radial light, e.g. electric blue `#2F6BFF` to `#1C45C9`; or a colour taken from the packaging |
| Hand | Relaxed open palm or light pinch from the lower edge; neutral nails |
| Product | Centre of frame, filling 45–60% of the height, crisp edges, one soft highlight |
| Tags | White rounded pills, `#FFFFFF` with `#14213D` text, plain sans 600, 2–4 words each |
| Name | Bottom or top line, bold sans, high contrast to the backdrop |

## Motion

- The hand rises into frame from below in 500–700 ms and settles with a tiny overshoot.
- The product tilts ±6° over 3–4 s, as if the hand is showing it off; no full spins.
- Tags pop in one by one beside the product, 250 ms each, 400–600 ms apart.
- End on the name and one call to action held 1.5 s.

## Inputs

Required: a clear photo of the real product, product name, 2–4 true benefit lines. Optional: brand colour, price, call to action.

The hand shot is generated through OpenDesign native media generation and workspace assets with the user's product photo as reference. Approve one test image or clip before generating more. Generated hands and people are labelled as generated in the caption.

## Avoid

Warped fingers, the product changing shape or text between frames, more than four tags, claims the user did not supply.

## Review

Packaging text matches the real product; finger count and grip look natural in every frame; tags never cover the label; the hold on the name is readable.

## Provenance

Written for OpenMotion after surveying publicly listed workflow names and descriptions in ChatCut's preset gallery (November 2026). Original text; no ChatCut prompts, source code, templates or media are included. Apache-2.0, like the rest of the repository.
