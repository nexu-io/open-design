---
name: first-last-frame-vfx-transition
description: "Seamless transition and VFX choreography connecting start and end keyframes through match cuts, continuous camera bridges, sticker/peel reveals, and high-energy visual effects."
---

# 首尾帧丝滑转场与视频特效（First-Last Frame Transition & VFX）

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

## 一、用户输入槽位（小白防跑偏 1–3 项）

- 首帧图 + 尾帧图（做丝滑 Match Cut 转场），或 1 张主角/产品图（做视觉特效）
- 转场或特效类型（空间穿梭一镜到底 / 材质无缝变形 / 时间凝固环绕 / 能量粒子高燃特效）

## 二、OpenDesign 标准执行工作流

- 1. **视觉桥梁设计**：识别首帧与尾帧中的几何形状、色彩或运动方向共同点，设计合理的物理过渡路径（如穿过镜头前景、光线横扫、物体变形）。
- 2. **特效层次与节奏控制**：设计“蓄力（0–1.5s）→ 爆发/过渡（1.5–3.5s）→ 稳定落幅（3.5–5s）”三段动态节奏，避免特效糊脸。
- 3. **模型调用与成片校验**：驱动支持首尾帧控制的高性能视频模型生成，并检查首尾衔接是否丝滑无跳帧。

## 三、防跑偏与质量红线

- 首尾帧构图差异过大时，须通过前景遮挡或快速摇镜做自然过渡，防止生硬形变穿帮。
- 特效光效不得掩盖人物面部或产品核心识别特征。

## 附录：已整合的底层工艺指令（源自实拉上游 SKILL.md，已适配 OpenDesign）

### 参考工艺来源：`first-last-frame-transition.md`

# Execution Steps
1. Verify both `{{firstFrame}}` and `{{lastFrame}}` are present; if either is missing, politely ask once for the missing keyframe without asking technical questions.
2. Analyze shared geometric anchors, horizon line, lighting shift, and subject continuity between `{{firstFrame}}` and `{{lastFrame}}` (apply the "change only intended motion delta" rule to avoid face/prop hallucination).
3. Generate a smooth 5-second video transition using `{{transitionMove}}` choreography with natural optical motion blur, physically plausible camera acceleration/deceleration, and zero mid-clip melting or flicker.
4. Ensure clean edges with zero watermarks or garbled text, and present the final clip via `opendesign_present`.

### 参考工艺来源：`anime-keyframe-motion-director.md`

# Anime & Guofeng Keyframe Motion Director (二次元/国风动态漫镜头)

Specialize in turning illustrated comic panels or novel chapters into stylized anime motion shots while keeping ink linework, eyes, and color palettes strictly faithful to 2D art direction.

## 1. Execution & Cost Boundary

- **Boundary**: `canvas-confirm`.
- Phase A extracts entities (structured character/entity extraction saved in the project spec), locks art style/palette presets (`style-guofeng-cyber-comic` or `style-korean-webtoon` + `palette-ink-crimson-gold` or `palette-violet-magenta`), imports any existing comic art via `opendesign_asset_write` / workspace asset attachments, and wires the panel -> upscale -> motion DAG via `opendesign_studio_action` (`studio="tv"`, `action="canvas_author"`, zero paid spend).
- **Confirmation Gate**: Summarize panel count, chosen models, and estimated USD cost before invoking `opendesign_studio_action(studio="tv", action="stage_produce")` (quote with `dryRun: true` first) or `opendesign_capability_run`.

## 2. Anti-Photorealism & Linework Preservation

1. **Draft Cheap, Final Crisp**: Prototype layout options with `openai/gpt-image-2.5-flare/text-to-image` or `qwen-image-3.0/text-to-image`; produce hero panels with `google/nano-banana-3/text-to-image`, `google/nano-banana-3/edit`, or `openai/gpt-image-2.6-flare/text-to-image` (always quote live rates for the chosen settings and count before generating).
2. **Pre-Motion Upscale**: For detailed hero close-ups, insert an `atlascloud/image-upscaler` (`mode: 'upscale'`) node before video generation so ink edges stay sharp.
3. **2.5D Motion Prompting**:
   - Explicitly anchor every video prompt with: `preserve crisp 2D cel-shaded anime ink linework and painterly shading, zero photorealistic morphing`.
   - Focus motion on layered atmospheric dynamics: hair/cloak wind, glowing particles, sakura/rain parallax, subtle `cam-dolly-in-closeup` or `cam-orbit-hero`.
   - Prefer `minimax/h3/image-to-video`, `minimax/h3-fast/reference-to-video`, or `alibaba/happywan/image-to-video` (quote live rates via `dryRun: true` before rendering).
4. **A/B Style Take Comparison**: Wire two sibling `video` nodes from the hero panel so the creator can pick the cleaner motion pass via `takeHistory` without losing work.

### 参考工艺来源：`openmotion-sticker-peel.md`

# OpenMotion · Sticker Peel

Build the video as a native OpenMotion HTML/CSS/JS composition through the installed OpenMotion production Skill: create or open the project, author the composition, save with revision protection and preview. This library Skill adds creative direction only; it registers no MCP Tool or production route. Treat palette, font and timing values below as starting points; a supplied Brandkit or the user's brand wins. For missing images, voice or music, first discover providers and model IDs with `OpenDesign Studio tools`, then generate with `OpenDesign Studio tools`; get the user's consent before any paid generation. Never invent quotes, numbers, specs or dates.

**Status:** recipe / draft. No executable template or rendered comparison yet.

**Use for:** playful transitions in promos, drops and list videos.

## Look

| Element | Starting value |
| --- | --- |
| Scenes | Full-frame flat colours, e.g. `#FF6B35`, `#127C77`, `#F4EEE2`, each with one big line of type |
| Paper back | Off-white `#F1ECE3` shading to `#BFB5A6` at the fold, so the curl reads as paper |
| Shadow | Soft drop shadow under the lifted part, about 10 px offset and 14 px blur |
| Stickers | Small die-cut badges with an 8–12 px white outline and a short drop shadow |
| Type | One heavy display font plus one editorial serif; text stays inside the safe area |

## Motion

- Start with a small corner lift (about 0.5 s) so the viewer sees what is about to happen.
- Peel along a straight diagonal fold in 1.2–1.7 s with an ease-in-out; vary the corner between transitions.
- The next scene's content is already in place underneath; only small stickers pop in after the peel (back-out, 400–500 ms).
- Keep at least 1.5 s of readable hold between peels.

## Inputs

Required: three or four short lines or images for the scenes. Optional: brand colours, product stills, the user's own photos or clips as scene backgrounds.

Build the peel in code: clip the top scene with a half-plane and draw the flap as its mirror across the fold line. Only generate imagery through OpenDesign native media generation and workspace assets when the user has none, and approve one test image first.

## Avoid

Peeling in random directions, a flap with no shading (it reads as a wipe), two peels at once.

## Review

Every fold edge is straight and the flap mirrors the removed corner; no scene shows blank space mid-peel; all text is readable during the holds.

## Provenance

Written for OpenMotion after surveying publicly listed workflow names and descriptions in ChatCut's preset gallery (November 2026). Original text; no ChatCut prompts, source code, templates or media are included. Apache-2.0, like the rest of the repository.

### 参考工艺来源：`openmotion-time-freeze.md`

# OpenMotion · Time Freeze

Build the video as a native OpenMotion HTML/CSS/JS composition through the installed OpenMotion production Skill: create or open the project, author the composition, save with revision protection and preview. This library Skill adds creative direction only; it registers no MCP Tool or production route. Treat palette, font and timing values below as starting points; a supplied Brandkit or the user's brand wins. For missing images, voice or music, first discover providers and model IDs with `OpenDesign Studio tools`, then generate with `OpenDesign Studio tools`; get the user's consent before any paid generation. Never invent quotes, numbers, specs or dates.

**Status:** recipe / draft. No executable template or rendered comparison yet.

**Use for:** action highlights, dance moves and product splashes.

## Look

| Element | Starting value |
| --- | --- |
| Frozen moment | One clear subject at the peak of action, with particles (water, leaves, dust) around it |
| Depth | Three to five layers: far background, mid scenery, subject, foreground particles |
| Freeze grade | A cool tint over the frame while frozen, e.g. `rgba(40,60,110,.4)` at the edges |
| HUD | Small timecode and shutter label on dark pills `rgba(30,20,30,.45)`; the timecode stops on freeze |
| Type | One clean grotesk such as Space Grotesk; a short title after time resumes |

## Motion

- Play real motion for 1.5–2 s, then freeze on the peak with a 60 ms white flash.
- While frozen (3–4 s), move the camera: a slow lateral dolly plus a 15–25% push-in, each layer shifted by its depth (far 0.2×, mid 0.5×, subject 1×, foreground 1.5×).
- Nothing in the scene moves during the freeze; only the camera does.
- Release with a second, softer flash and let the action finish within about 1 s.

## Inputs

Required: the moment to freeze and the action before and after it. Optional: the user's own clip, brand colours, a title line.

Without suitable footage, generate the scene or separated subject, background and particle layers through OpenDesign native media generation and workspace assets. Approve one test image or clip before generating the rest, and label any generated person as generated.

## Avoid

Particles that keep drifting while frozen, a camera move faster than the action, freezing on a blurry frame, more than one freeze per clip.

## Review

The freeze lands on the peak; layers keep consistent parallax; subject edges stay clean; the timecode holds still during the freeze.

## Provenance

Written for OpenMotion after surveying publicly listed workflow names and descriptions in ChatCut's preset gallery (November 2026). Original text; no ChatCut prompts, source code, templates or media are included. Apache-2.0, like the rest of the repository.
