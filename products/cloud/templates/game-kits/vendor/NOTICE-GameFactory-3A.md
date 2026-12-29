# Third-Party 3D Runtime Modules Notice

The Three.js runtime helper modules `VfxKit.js`, `CollisionProbe.js`, `GameFeel.js`, and `VisualKit.js` are adapted from [OpenDCAI/GameFactory-3A](https://github.com/OpenDCAI/GameFactory-3A), licensed under the Apache License 2.0 (see [LICENSE-GameFactory-3A.txt](LICENSE-GameFactory-3A.txt)).

- Pinned source revision: `889fcac0dd974cf8eab64a507ece3d5c6ecba7ff` (2026-11-24)
- Original source files:
  - `engine_adapters/three_js/plugin/A3GamePlayable/src/engine/vfx-kit.js` -> `VfxKit.js`
  - `engine_adapters/three_js/plugin/A3GamePlayable/src/engine/collision-probe.js` -> `CollisionProbe.js`
  - `engine_adapters/three_js/plugin/A3GamePlayable/src/engine/game-feel.js` -> `GameFeel.js`
  - `engine_adapters/three_js/plugin/A3GamePlayable/src/engine/visual-kit.js` -> `VisualKit.js`

OpenMotion adaptations:

- Rewrote `three` imports to the local vendored `./three.module.min.js` bundle for offline, zero-CDN browser execution.
- Standardized public export names (`VfxDirector`, `ParticleSystem`, `BeamEffect`, `TrailRibbon`, `VfxPreset`, `CollisionProbe`, `FeedbackController`, `CameraRig`, `MaterialPreset`, `ForwardAxis`, `SurfacePattern`, and helper functions) for direct use in generated OpenGame projects.
- Replaced the external `RoundedBoxGeometry` addon in `VisualKit.js` with a self-contained beveled box geometry builder over `THREE.BoxGeometry`, and made planar water reflection/refraction optional via injected constructors (`reflectorClass` / `refractorClass`) so zero external Three.js addon imports are required.
- Added non-zero base guards on GLSL `pow()` expressions in `VfxKit.js` and `VisualKit.js` to avoid `NaN` artifacts under Metal/ANGLE WebGL2 half-float bloom pipelines.
- Extended `resolveEntityId()` in `CollisionProbe.js` to read `userData.entityId` and `userData.game.entityId` directly.
