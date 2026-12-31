---
name: cinema-camera-action-director
description: "Cinematography and action choreography guide orchestrating continuous one-take camera paths, dynamic tracking shots, clear spatial blocking, and readable high-impact combat sequences."
---

# 电影级大师运镜与打斗调度（Cinema Camera & Action Director）

For advice, analysis or rewrites, return text only. Media generation requires an explicit production request. Before any paid run, including samples, obtain a current quote for the selected model, settings and quantity, show the total and wait for user approval. If a quote is unavailable, stop before spending. Requote and confirm changes to the approved scope.

## 一、用户输入槽位（小白防跑偏 1–3 项）

- 首帧剧照/角色图，或一段动作/情绪场景描述（必填）
- 运镜或打斗目标（一镜到底穿梭 / 电影推进环绕 / 高燃武侠或科幻打斗 / 情绪特写推镜）
- 目标视频模型与时长（默认 5–10 秒，适配 Seedance 2.6 / HappyWan / Kling）

## 二、OpenDesign 标准执行工作流

- 1. **物理空间与攻防动线设计**：明确角色左右站位、出手方向、受力反馈与镜头跟拍轨迹，避免动作糊成一团或穿模。
- 2. **大师级运镜参数编译**：选择单一清晰主运镜（如 Dolly In 缓推、360° Orbit 环绕、低机位仰拍跟镜、穿越前景一镜到底），标注起幅与落幅构图。
- 3. **模型专属可执行提示词与出片**：输出适配当前视频模型的结构化分秒动态提示词，经确认后直接驱动图生视频/首尾帧生成。

## 三、防跑偏与质量红线

- 单条 5 秒镜头禁止叠加 3 种以上冲突运镜（如同时推镜+大摇+剧烈旋转）。
- 打斗镜头必须写清「起手→接触→受击反馈」三拍物理因果，保证肢体清晰不扭曲。

## 附录：已整合的底层工艺指令（源自实拉上游 SKILL.md，已适配 OpenDesign）

### 参考工艺来源：`action-choreography-director.md`

# Action Choreography & First-Last Frame Director (动作调度与首尾帧编排)

Build readable, physically grounded combat, pursuit, and stunt sequences without morphing limbs or broken screen geography.

## 1. Execution & Cost Boundary

- **Boundary**: `canvas-confirm`.
- Build and wire the choreography DAG (start/end keyframe `image` nodes -> `first-last-frame` or `image-to-video` `video` nodes -> optional `video-extend` -> `sfx` `audio` nodes -> `editor`), report the exact per-shot model & USD estimate, and **wait for user confirmation** before executing `opendesign_studio_action(studio="tv", action="stage_produce")` (quote with `dryRun: true` first) or `opendesign_capability_run`.

## 2. Choreography & Continuity Rules

1. **Preserve Screen Geography (180-Degree Axis)**: Keep Fighter A moving left-to-right and Fighter B right-to-left across consecutive cuts unless a clear camera orbit transition bridges the axis.
2. **Three-Beat Action Grammar**:
   - **Anticipation (0–1s)**: Weight shift, weapon draw, foot plant.
   - **Impact (1–3.5s)**: Clean vector strike, spark/debris reaction, crisp motion blur (`rhythm-action-impact`).
   - **Follow-Through (3.5–5s)**: Recoil, dust settling, eye-line lock for the next cut.
3. **First-Last Frame Bridging**:
   - For high-precision combat transitions, wire two `image` nodes (Start Pose + End Pose) into one `video` node with `mode: 'first-last-frame'` (`targetHandle: 'end_frame'` on the 2nd edge), using `alibaba/happywan/image-to-video` or `black-forest-labs/flux-3/first-last-frame-to-video` (quote live rates via `dryRun: true` before rendering).
   - For continuous 8–10s combo sequences, chain `alibaba/happywan/video-extend` (`mode: 'extend'`).
4. **Impact Foley Layer**:
   - Pair every strike shot with an `audio` node (`audioTrackKind: 'sfx'`, `elevenlabs/sfx-v3/text-to-sound-effects`) describing crisp metallic clangs, fabric whooshes, or footsteps.

## 3. Recommended OpenTV Graph Layout

- `col 0`: Beat breakdown `script` node + character turnaround reference `image`.
- `col 1`: Paired Start/End keyframe `image` nodes (`google/nano-banana-3/edit` wired from character ref).
- `col 2`: Action `video` nodes (`alibaba/happywan/image-to-video`, `sand-ai/magi-2/image-to-video`, or `black-forest-labs/flux-3/first-last-frame-to-video`).
- `col 3`: Foley `audio` nodes (`elevenlabs/sfx-v3/text-to-sound-effects`) + `editor` stitch node.

### 参考工艺来源：`stage3d-action-blocking.md`

# Stage 3D to action panels · 从三维走位到二维动作分镜

Use the stage to answer one visual question per cut. For a near miss, can the viewer see daylight between the reaching hand and the other actor? For a chase, which side of the doorway does the runner leave?

**Boundary** — `canvas-confirm`. Local blocking and draft setup use no generation credits. For a plan request, return the marks and prompts without writing to the canvas. Respect approvals for running the external Sculta tool. Leave the panels unrun and quote any proposed generation separately.

## Establish the axis

1. Read the project and canvas IDs with `opendesign_project_read`. Identify the characters, direction of travel, delivery ratio and a fixed landmark. Use the requested stage. If the canvas has an unrelated stage, add a separate rehearsal canvas via `opendesign_studio_action(studio="tv", action="canvas_author")` when authorized. Omitting `nodeId` in stage/camera layout notes in the shot plan can reuse the first stage.
2. Reuse the selected set's GLB. For a new set (after user confirmation), call `opendesign_capability_run` (quote with `dryRun: true` first; 3D asset generation when available) with the source or preset and a top view. Pass the returned `glbAsset.relativePath` as `glbRelativePath` to stage/camera layout notes in the shot plan. A top view from multi-angle camera keyframes via `opendesign_capability_run` shows the mesh alone. Actors and saved cameras live on the stage node.
3. Sculta is Z-up. Stage 3D centres the model horizontally, grounds its lowest point and uses Y for height. Measure the walkable surface above that base. Put both cameras on the same side of the line between actors. Pick a landmark that stays visible in both crops. If a reversal is intentional, plan a visible crossing or a neutral view along the axis.

## Rehearse a near miss

Try `interior-stage-room` in metres on a fresh canvas. The floor is 0.16 m thick. The sofa stays on the left, the lamp on the right. Use 16:9 for this example. For a portrait panel, switch the camera gate in 3D Director and check both silhouettes again.

| Beat | Cyan A · 1.78 m | Red B · 1.70 m | Camera position → target · vertical FOV |
| --- | --- | --- | --- |
| Wide · establish | `[-1.25, 0.16, 1.45]` | `[1.25, 0.16, 1.45]` | `[0, 1.35, 6.15]` → `[0, 1.03, 1.35]` · 35° |
| Slip · change depth | `[-0.46, 0.16, 1.45]` | `[0.68, 0.16, 0.72]` | `[0.35, 1.20, 4.55]` → `[0.10, 1.06, 1.20]` · 39° |

- On the new stage, supply both `cameras` with distinct IDs, labels, positions, targets and `fov`. Give each actor a stable ID, label, colour, position, height and `rotationY` in radians. A faces +X at 0, B faces −X at 3.142. Set `activeCameraId` to Wide. **Capture Wide before moving anyone.** A camera pin alone does not save the actor marks.
- For Slip, move A right and move B away from the lens. Use Action for A and Crouch for B in the actor inspector. Keep the hand short of B's silhouette. If the hand overlaps the face, adjust the depth or the camera and check the image again.
- For programmatic posing, read the stage with `opendesign_project_read` / `opendesign_asset_read`. Copy the full `node.data.stage3d`, change the two positions, `activeCameraId` and actor `posePreset` values (`action`, `crouch`). Submit that copy as `data.stage3d` via `opendesign_studio_action(studio="tv", action="canvas_author")` (`update_node` with the returned `canvasRevision` as `expectedRevision`). Preserve existing snapshots, props, camera pins and other actors. Re-read on conflict. The narrower stage/camera layout notes in the shot plan actor list replaces the list and does not accept joint poses.

## Pin each panel to its own capture

1. In 3D Director, select the intended camera in Camera mode, wait for the view to settle and use **Capture → Canvas** (截取当前视角 → 画布). With MCP alone, hand off this UI step and report which views still need captures. An isometric preview cannot verify actor placement.
2. Re-read the canvas. Match the new `stage3d.snapshots` entry by `cameraId` and capture time, then find the completed image node whose output `relativePath` matches its `assetPath`. Verify the actor order, negative space and ground contact. Save the beat, camera ID and path together. The stage's own output changes on the next capture.
3. For an editable redraw, use `opendesign_studio_action(studio="tv", action="canvas_author")` with `type: "image"`, `mode: "image-to-image"` and the target aspect ratio. Copy that capture's image asset object into `data.inputAssets` as a one-element array. Leave the draft independent of the live stage. Keep the original snapshot intact. On a retry, check for an existing draft with that path first.
4. With `opendesign_verify`, scope `nodeIds` to the new panels. Check model availability through `opendesign_discover` (target="models") before quoting a redraw. A structural check with `checkModels: false` only verifies the setup. If no compatible image editor is available, deliver the marked captures and prompts.

**Slip redraw prompt** — Keep the lens height, window edges and foot positions from this frame. Ink the cyan lead on the left reaching right. The red runner dips away in depth on the right. Leave a sliver of background between hand and face. Draw the jacket trailing the turn. Remove the rig markers and floor grid. Keep the lamp on the right.

Hand off the two captures and their draft IDs, the intended motion across the cut and any unresolved occlusion. When a panel fails the silhouette check, fix that beat on the stage before spending on a redraw.

### 参考工艺来源：`cinema-camera-director.md`

# Execution Steps
1. Inspect `{{heroStill}}` and anchor the subject face, wardrobe, color grading, and scene geometry as immutable invariants. If `{{heroStill}}` is absent, politely ask once for 1 clear still image.
2. Translate `{{cameraMove}}` into physically grounded cinema camera trajectory, optical lens breathing, realistic parallax between foreground/midground/background, and subtle secondary physics (raindrops, fabric sway, hair motion).
3. Render a 5-8 second high-stability clip in `{{aspectRatio}}` without face distortion, melting edges, or cheesy slideshow panning.
4. Present the clean watermark-free clip via `opendesign_present`.
