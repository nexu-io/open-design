> See [source and execution notes](../PROVENANCE.md).

# 3D Assets, Rigging & Motion (Three.js + GLB)

**Scope:** Mandatory on `realtime-3d` before asset planning. Self-contained 3D owner — do not bulk-read other reference sections. Author modular 3D ESM directly in the mounted project directory (skip starter `logic.js` and rule-only sweeps), expose `{ selfId: 'player-1', players: { 'player-1': { connected: true, x, y, z } }, phase }` in `window.__omGame.getState()`, and verify controls, motion keyframes, kinematics telemetry, and win/loss/restart in **one consolidated sandbox headless Chromium pass** paired with `validate` (`params.selfTestReport`).

## 1. Vendored 3D Runtime Kits (Zero-CDN, Opt-In via `three-3d` — Use First)

**Opt in at create via `style: "3d"` + `runtimeKits: ["three-3d"]` (or install `game-kit:three-3d` onto an existing project via catalog acquisition with `params.projectId`)** so the server copies `./vendor/*` directly into the project with zero source copy-pasting. **Default to these bundled ESM helpers in `./vendor/` instead of hand-writing sky/water shaders, PBR defaults, particle pools, triangle collision, or camera shake** (unused modules are excluded when unimported). **Avoid reading large vendored files (`./vendor/VisualKit.js` is ~98 KB and `./vendor/VfxKit.js` is ~65 KB; only inspect a specific helper if debugging an unusual export); copy the exact exports and wiring below directly:**

- **Scene, PBR materials, water, sky & GLB normalization (`./vendor/VisualKit.js`) — use on every 3D scene:**
  ```js
  import {
    MaterialPreset, ForwardAxis, createMaterial, createRoundedBox,
    createSunLight, createFillLight, createSkyGradient, createWaterSurface,
    createDistantRange, createCloudLayer, createContactShadow, prepareModel, applySemanticPalette,
  } from './vendor/VisualKit.js';

  scene.add(createSkyGradient({ sunDirection: [0.3, 0.25, -1] }));
  scene.add(createDistantRange({ radius: 75 }), createCloudLayer({ count: 10 }));
  scene.add(createSunLight({ radius: 32 }), createFillLight({ intensity: 0.45 }));
  const stoneMat = createMaterial(MaterialPreset.STONE, { color: 0x9b7a5e });
  const pillar = createRoundedBox({ width: 1.4, height: 5.5, depth: 1.4, radius: 0.08, material: stoneMat });
  const pool = createWaterSurface({ size: [10, 10], quality: 'standard' }); // tick with pool.userData.update(dt) & addRipple(x, z, strength)
  prepareModel(importedGltf.scene, {
    height: 1.8, ground: true, forwardAxis: ForwardAxis.POSITIVE_Z,
    // Optional: restyle built-in semantic white-box props (`opengame-kits:*`) to match the game's theme
    palette: { primary: 0x1e293b, secondary: 0x334155, trim: 0xf59e0b, accent: 0xf43f5e, emissive: 0x38bdf8, glass: 0x0ea5e9 },
  });
  ```
- **Pooled single-draw-call combat VFX & trails (`./vendor/VfxKit.js`) — use instead of per-particle `THREE.Sprite` arrays or ad-hoc shaders:**
  ```js
  import { createVfxDirector, VfxPreset, TrailRibbon, BeamEffect } from './vendor/VfxKit.js';

  const vfx = createVfxDirector({
    presets: {
      sparks: VfxPreset.BULLET_IMPACT, slash: VfxPreset.MELEE_IMPACT,
      smoke: VfxPreset.IMPACT_DUST, block: VfxPreset.BLOCK_SPARK, ring: VfxPreset.SHOCK_RING,
    },
  });
  scene.add(vfx.container);
  const trail = new TrailRibbon({ segments: 18, width: 0.35, color: 0x7ce8ff });
  scene.add(trail.object3D);
  // On hit: vfx.play('sparks', { position: [x, y, z], count: 14 });
  // Each frame: vfx.update(dt, camera); trail.push(bladeTipVec3, camera);
  ```
- **Camera occlusion & reduced-motion hit feel (`./vendor/GameFeel.js`) — works even when gameplay runs in `logic.js`:**
  ```js
  import { FeedbackController, CameraRig } from './vendor/GameFeel.js';

  const feedback = new FeedbackController();
  const camRig = new CameraRig(camera, {
    offset: new THREE.Vector3(0, 4.2, 6.8), focusOffset: new THREE.Vector3(0, 1.3, 0),
    response: 9, fov: 52, occlusionTargets: solidObstacles, clearance: 0.35,
  });
  // On confirmed hit: feedback.trigger({ strength: 0.16, duration: 0.18, fovKick: 3.2 });
  // Each frame: const pulse = feedback.update(dt); camRig.update(dt, heroPosVec3, { ...pulse, reducedMotion: feedback.reducedMotion });
  // On pause: feedback.setSuspended(true); camRig.clear();
  ```
- **3D world collision & tangential wall sliding (`./vendor/CollisionProbe.js`) — default for `realtime-3d` games without a pure-Node `logic.js` VM** (also supports `InstancedMesh` and `resolveEntityId(obj)`):
  ```js
  import { CollisionProbe } from './vendor/CollisionProbe.js';

  const probe = new CollisionProbe({ targets: solidWorldMeshes, radius: 0.45, stepHeight: 0.35 });
  const { move, blocked } = probe.resolveMove(actorPosVec3, desiredDeltaVec3); // smooth tangential slide
  const ground = probe.sampleGround(actorPosVec3); // { hit, height, normal, object }
  const hit = probe.hitscan(originVec3, dirVec3);  // { hit, point, normal, distance, entityId }
  ```

## 2. Non-Negotiable 3D Humanoid & Kinematics Contract

Installing runtime kit `three-3d` (`runtimeKits: ["three-3d"]` at create or `game-kit:three-3d` via catalog acquisition) places `./vendor/HumanoidRigController.js` alongside Three.js (`GLTFLoader.js`, `SkeletonUtils.js`, `BufferGeometryUtils.js`). **Use it for every rigged humanoid actor** instead of hand-writing bone resets, raw `Math.hypot` walk toggles, or ad-hoc arm IK:

```js
import { createHumanoidRig, sampleActionCurve } from './vendor/HumanoidRigController.js';

const rig = createHumanoidRig(heroGltf, { height: 1.78, name: 'hero' });
rig.retargetClipsFrom(otherAnimatedGltf);                // optional: share clips across rigged humanoids
rig.attachToBone('RightHand', weaponMesh, { rotation: [0, 0, 0] }); // real hand socket + scale fix
scene.add(rig.root);

// Each render frame:
rig.syncTransform(actor.x, actor.y, actor.z, actor.yaw, dt, { speed01: moveIntent01 });
rig.playClip(isMoving ? 'run' : 'idle', { fade: 0.16 }); // loop clip; use rig.playOnce('slash' | 'hurt' | 'fall', { holdEnd }) for actions
rig.update(dt, optionalAimOverlayOrNull);                // persistent Quaternion.slerp + reach-clamped IK
```

**Five invariants (enforced by `HumanoidRigController.js`, checked by static validation and `window.__omGame.runSelfTests()`):**
1. **Default to multi-clip Mixamo animations for animated humanoids:** When live `3d-asset` is available, generate animated humanoid actors with **`operation:"rig_retarget"`** using multi-clip presets (**`rigPreset:"mixamo-combat"`** = `idle/run/slash/hurt/fall`, or **`"mixamo-locomotion"`** = `idle/walk/run/jump`, or mutually exclusive Tripo v3 `preset:*` `parameters.animation` / `parameters.animations` up to 5 presets in one retarget step) from a **front-facing symmetric empty-handed A-pose** concept. **If reusing an existing workspace rigged GLB with `animations: 0`**, do **not** hand-animate full-body actions via arm IK alone — upgrade it in 1 step with **`operation:"retarget"`** + `parameters.original_model_task_id` (`version.result.rigTaskId`) + a multi-clip `rigPreset`, or transfer clips from another animated humanoid via **`rig.retargetClipsFrom(sourceGltf)`**. Never apply DIY bounding-box `SkinnedMesh` skinning to unrigged humanoids.
2. **Zero 30 Hz square-wave leg flicker:** Never snap `root.position.set(actor.x, 0, actor.z)` or derive `walking = delta > 0.001` from adjacent render-frame displacement against a 20/30 Hz logic loop — non-tick frames drop `delta` to `0` on 60/120 Hz displays. Use `rig.syncTransform(...)` (exponential position/yaw damping + continuous `walk01`).
3. **Zero 1-frame joint snaps:** Never reset rigged bones to rest pose without slerping persistent `curQ` quaternions or using `AnimationMixer.crossFadeTo()`.
4. **Real bone sockets & reach-safe overlays:** Mount handheld weapons onto real `RightHand` / `LeftHand` bones via `rig.attachToBone(...)` and let the hand bone drive weapon swing orientation naturally (avoid overwriting weapon world quaternions every frame). Reserve manual IK (`rightHand`/`leftHand`) for light aim/reach overlays inside `rig.metrics.*.maxReach` — drive full-body swings, hit reactions, and defeat falls with real clips (`playOnce(..., { holdEnd: true })` for defeat) rather than stacking extreme spine/root pitch bends.
5. **Report kinematics telemetry & assert stability in self-tests:** Expose `kinematics: { hero: heroRig.getTelemetry(), boss: bossRig.getTelemetry() }` inside `window.__omGame.getStats()`, assert the stability bounds (`walkZeroFlips <= 1`, `maxBoneRadPerSec <= 22`, `maxYawRadPerSec <= 18`, `overExtendedIkCount / frames <= 0.35`) inside `window.__omGame.runSelfTests()`, and inspect motion keyframes during real movement/combat in sandbox headless Chromium (within the 3 diagnostic JPEG cap).

## 3. Screen-Dominance 3D Asset Budget

Check live capability discovery on `3d-asset` first to inspect each active 3D model's server-published `operations` and `parameters` schema, then allocate 3D budget strictly by **Screen-Dominance × Gameplay-Focus**:

- **Schema-driven polygon, PBR & GLB discipline (applies to every 3D model):** OpenGame's Three.js runtime (`GLTFLoader` + `HumanoidRigController.js`) imports binary **`.glb`** only and targets `<= 150k` total scene triangles. Whenever a 3D model's schema exposes polygon-count or PBR parameters (such as `face_count` / `face_limit`, `enable_pbr` / `pbr`) or defaults to industrial high-poly counts, explicitly pass browser-safe polygon budgets (`~10k–30k` faces, or chain a `retopology`/`decimate` pass via `parameters.original_model_task_id`) and enable PBR textures. For animated humanoids, pick a GLB-producing rig/retarget route (not an FBX-only rig endpoint).

- **P0 — Focal Interactive Subjects (first priority):** Near-camera player hero/vehicle, primary boss/rival, and signature handheld weapon. Never spend 3D calls on corner/background ornaments while P0 actors remain primitive stacks. Tag targets in `design/assets.csv` with `priority` (`P0-focal` / `P1-instanced`) and `reuse_count`.
- **P1 — Reusable Primary-Sightline Landmarks (1–2 instanced props):** High-reuse foreground props (`reuse_count >= 2`, e.g., braziers, pillars, gates, turrets) placed via clones or `InstancedMesh`.
- **P2 — Arenas, water reflectors, colliders & VFX:** Build playable floors, reflection planes, collision geometry, skyboxes, and particles in Three.js code + seamless 2D PBR textures so colliders match visuals 1:1.
- **Image-to-3D input preflight (Batch 1):** Generate one clean isolated studio concept per P0/P1 mesh (uniform plain background, full uncropped silhouette, no shadows/text/props; or split orthographic 3-view turnaround for multi-view endpoints). For humanoid rigging, enforce **straight front symmetric A-pose/T-pose, limbs separated from torso, empty hands, no fused cloak**. Never pass uncropped multi-panel sheets to single-image `image_to_model`.
- **Weapon & attachment PBR parity:** Never attach flat single-color extrusions to PBR characters — generate the signature weapon via `3d-asset` (`prop-low`) or build multi-part PBR metal with procedural normal/roughness maps and realistic proportions.

| Priority | Route | Best For | Notes |
| :---: | :--- | :--- | :--- |
| **1** | **Rigged & animated GLB** (`3d-asset` `operation:"rig_retarget"` + `retarget`, or user/CC0 `.glb`) | Humanoid heroes, bosses, NPCs | `rig_retarget` chains up to 3 paid tasks (base → Mixamo rig → clip); reuse `rigTaskId` via 1-step `retarget` for additional clips. Drive via `HumanoidRigController.js` |
| **2** | **Static PBR GLB** (`3d-asset` `image_to_model` / `text_to_model`, `rigPreset:"none"`) | Rigid objects: vehicles, weapons, instanced props/landmarks | Prefer `image_to_model` from 1 isolated concept. Never pass `quad:true` (returns FBX). Never use for articulated humanoids |
| **3** | **Built-in semantic white-box GLB kits** (search the built-in 3D catalog / game props for `opengame-kits` or prop keywords, follow pagination for more results, then acquire or import the selected `opengame-kits:*` ID into the target project) | 42 offline-ready props across vehicles, towers, weapons, environment, mechanisms, nature, obstacles, pickups, and characters | Acquiring or importing copies the `.glb` into the mounted project and returns a project-relative `./assets/...` path along with `semanticSlots` and `movableNodes`. Load that `./assets/...` path directly, restyle to match the game's theme via `prepareModel(gltf.scene, { palette: { primary, secondary, trim, accent, emissive, glass } })`, and animate named sub-nodes (`turret_head`, `chest_lid`, `rotor_1`–`rotor_4`, etc.) |
| **4** | **Procedural PBR Three.js + 2D textures/skybox** | Arenas, terrain, water, skyboxes, colliders, VFX | Note: `3d-world` (`worldlabs-atlas`) is a multi-step pipeline (`atlasTextToImage` → `atlasGenerate` → `splats2Mesh` `.glb`; no runtime `.spz` renderer) — do not rely on a single `3d-world` call alone |
| **5** | **Bundled CC0 fallback** (opt in via `runtimeKits: ["characters-cc0"]` or install `game-kit:characters-cc0` via catalog acquisition to copy `characters/Mage.glb`, `characters/Knight.glb`, and `characters/LICENSE-KayKit.txt` server-side) | Stylized fantasy humanoids when live `3d-asset` is unavailable | Keep `LICENSE-KayKit.txt`; retint materials and attach props via `HumanoidRigController.js` |

**Async job recovery & paths:** Await `3d-asset` / `3d-world` jobs in batch (`wait_all`) and inspect or recover long-running jobs with `status` / `resume` / `retry_save` without creating duplicate paid jobs; reuse the exact `requestId` only on an identical retry. Save completed or imported `.glb` files under `assets/` and load them via relative `./assets/...` paths (never base64).

## 4. Pre-Integration GLB Gate & Payload Discipline

Inspect generation or catalog metadata (`version.result.glb`, `version.result.boneNames`, or a quick Node script in the sandbox parsing the `.glb` JSON header for bounds, bones, clips, and material alpha modes):
- **Scale, grounding & `alphaMode: BLEND`:** Check `bounds`, `minY`, `boneNames`, and `materials.blendMaterials` (`HumanoidRigController.js` grounds feet to `y = 0`, orients `+Z`, and hardens misflagged opaque `BLEND` materials automatically).
- **Textures, not triangles, dominate size:** AI-generated GLBs are ~90% embedded PNG/JPEG bytes. Studio's publish and export bundler automatically transcodes embedded GLB textures to **`EXT_texture_webp`** while preserving geometry, skins, and clips (`vendor/GLTFLoader.js` decodes natively). Avoid worker-based Draco decoders (CSP sets `worker-src 'none'`). Archive raw masters in `assets-raw/`.

## 5. Lighting, Shaders & Performance Craft

- **Style-matched lighting & rear readability:** Match directional key, hemisphere fill (keep `HemisphereLight <= 0.35` in moody/night arenas so shadows hold depth), skybox/IBL (`PMREMGenerator`), rim light, and fog to your visual palette. Use `ACESFilmicToneMapping` + `SRGBColorSpace` on color/emissive maps only. In third-person cameras where the hero is viewed from behind, give the hero clear rear silhouette landmarks and a subtle rim/back fill so rear geometry stays legible.
- **GLSL `NaN` firewall & combat VFX:** On Metal/ANGLE WebGL2, `pow(<=0.0, k)` or reversed `smoothstep(hi, lo, x)` creates `NaN` black squares under `HalfFloatType` bloom. Always clamp `pow(max(0.001, base), k)` and sanitize float bloom taps. For melee/action VFX, prefer multi-segment additive ribbon trails, circular radial sparks (`if (dot(c, c) > 1.0) discard;`, `fog: false`), brief hit-stop (`50–75 ms`), and damped camera feedback.
- **Camera & pacing safety:** Smooth both camera position and `lookAt` target, keep third-person chase cameras clear of walls/arches/rocks (via `CameraRig` obstacle clearance or corridor bounds clamping so near-plane geometry never occludes the hero), use `shortestAngleDelta(cur, tgt)` for turns, call `camera.updateMatrixWorld()` before projecting HUD markers, hold lock-on yaw when fighters cross at very close range (`d < 1.8m`), and clamp `dt <= 1/30`.
- **Budget & rejection valve:** Merge static geometry (`BufferGeometryUtils.mergeGeometries`), use `InstancedMesh` for repeated props (never merge skinned meshes), cap DPR `<= 1.5`, target `<= 120` draw calls / `<= 150k` triangles (report real pre-postprocess counts in `getStats()`), and discard/replace any external or generated mesh that reads blurry or fused in live captures.
