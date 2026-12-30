---
name: viral-3d-blindbox-portrait
description: "Stylized 3D blind-box figurine and editorial portrait direction preserving key subject likeness while applying tactile vinyl/clay shaders, studio rim lighting, and collectible props."
---

# 照片一键变 3D 潮玩手办 / 爆款写真（Photo to 3D Blind-Box & Viral Portrait）

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

## 一、用户输入槽位（小白防跑偏 1–3 项）

- 1 张清晰的人物正面/半身照或宠物照（必填）
- 爆款玩法风格（3D PVC 潮玩手办盲盒 / 宠物杂志大片 / 复古胶片写真 / 节日主题写真）
- 可选配件或场景道具（如拿着咖啡、戴墨镜、带透明盲盒展示盒）

## 二、OpenDesign 标准执行工作流

- 1. **主体特征高保真提取**：锁定原图中人物的脸部识别特征、发型、穿搭配色，或宠物的花色、耳型与眼神。
- 2. **高质感材质与棚拍光影渲染**：按选定玩法注入真实材质细节（PVC 哑光/半透树脂/盲盒透明亚克力罩/专业影棚柔光箱）。
- 3. **单图直出 + 轻动效延展**：快速生成高清成品图，并支持一键转成 5 秒 360° 展示台旋转短视频发朋友圈/小红书。

## 三、防跑偏与质量红线

- 必须严格保留原图人物/宠物的核心辨识度，禁止“换头”或改变宠物花色。
- 未上传原图时仅用一句温和提示引导上传 1 张清晰照片，不盲目瞎画。

## 附录：已整合的底层工艺指令（源自实拉上游 SKILL.md，已适配 OpenDesign）

### 参考工艺来源：`photo-to-blindbox-figure.md`

# Execution Steps
1. Inspect the attached reference image (`{{sourcePhoto}}`) and lock core subject identity (hairstyle, facial features, glasses, outfit colors/silhouettes, or pet breed/markings). If `{{sourcePhoto}}` is missing or severely blurred, politely ask once for 1 clear front or half-body photo and do not ask technical prompt questions.
2. Translate the subject into a cute stylized 2.5-head chibi 3D collectible designer-toy figure matching `{{figureStyle}}` (studio softbox lighting, tactile PVC/vinyl/flocked materials, clean display base, and blind-box collector packaging aesthetic).
3. Integrate optional mini props or short clean base detail requested in `{{accessoryNote}}`; if omitted, add 1-2 cohesive lifestyle props that naturally fit the subject's outfit.
4. Render a crisp 3:4 product-photography image with zero garbled text, zero third-party brand logos, and zero corner watermarks, then present the result cleanly via `opendesign_present`.

### 参考工艺来源：`cat-photo-studio.md`

# Steps
1. Lock facial markings, eye color, and collar from {{catPhoto}}.
2. Apply style {{photoStyle}} and optional tweak {{extraNote}}.
3. Render 4 cohesive 3:4 studio shots and present via opendesign_present.
