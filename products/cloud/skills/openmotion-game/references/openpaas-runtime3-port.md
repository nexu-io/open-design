# Port a web game to SUD OpenPaaS Runtime 3

Use this guide when converting an OpenGame / OpenDesign browser H5 game into a self-contained **SUD OpenPaaS Runtime 3** MiniGame package ready for **PinK (`Project → Third-party build`)**, where no browser BOM or DOM exists.

## MCP tool names

Whichever namespace your session exposes can run this port.

- **Persist files under `openpaas-minigame/`** with `opendesign_file_write(action="write", studio="game", projectId, requestId, files)`. A session limited to legacy names reaches the same writer through the older `openmotion_game_write_files` tool.
- **Bring the game back to `ready`** — only when browser-game files outside `openpaas-minigame/` were touched — with `opendesign_project_write(action="set_status", studio="game", projectId, status="ready")`, or the older `openmotion_game_set_status` tool when the session has no Kernel v2 surface.

## Output

Write all ported files strictly under `openpaas-minigame/` so the original web game (`index.html`, web preview, and `ready`/`published` lifecycle status) stays untouched:

- `openpaas-minigame/main.js` — CommonJS Runtime 3 entry point (PinK `Project → Third-party build` validates `main.js` at the package root; Studio flattens `openpaas-minigame/` to the ZIP root on export and strips `index.html`).
- `openpaas-minigame/game-core.js` (optional) — zero-DOM gameplay modules required by `main.js` via CommonJS `require('./...')`.
- `openpaas-minigame/images/`, `openpaas-minigame/audio/` … — compressed local asset files referenced by the game.
- `openpaas-minigame/mock-sud-test.js` — Node smoke test described below (excluded from the exported ZIP).
- `openpaas-minigame/port-report.json` — written last, **only after** `mock-sud-test.js` passes (excluded from the exported ZIP).

Do **not** write `openpaas-ads-bridge.js` or `publish/ads-config.json` permanently as authoritative copies — both Studio's Publish panel (**SUD OpenPaaS**) and MCP `opendesign_studio_action(studio="game", projectId, action="export", params={ format: "openpaas", rewardedUnitId?, interstitialUnitId?, bannerUnitId? })` flatten `openpaas-minigame/` (writing `exports/<slug>-openpaas.zip` via MCP) and generate fresh copies at the ZIP root from configured `adUnitId` values (final `.sp` signing, upload, and review stay manual in PinK and the OpenPaaS console). Include exact `{ "path", "bytes" }` sizes for packaged files in `port-report.json` so exporters detect stale reports if ported files change afterward.

## Runtime 3 Rules

- **CommonJS entry & bridge order.** Use CommonJS `require(...)` only — **no ES module `import` / `export` statements** in `main.js` or files it requires. Execute `require('./openpaas-ads-bridge.js');` as the **very first statement** of `main.js` so `globalThis.OpenDesignGameSDK` (`ads`, `storage`, `device`, `share`, `ui`, `engagement`, mirrored to legacy aliases `OpenGameSDK`, `GameBridge`, and `OpenGamePlaygama`) is installed before gameplay boots.
- **No BOM / DOM & on-screen WebGL requirement.** Never rely on `document`, `HTMLElement`, CSS, `<button>`, or `localStorage` directly without guarding. Official SUD OpenPaaS `Canvas.getContext` keeps `2d` contexts strictly in memory — **only `webgl` / `webgl2` displays on screen and emits `FIRST_FRAME_VISIBLE`** (a raw `2d`-only entry hangs at 80% loading on HelloPinK), and the on-screen WebGL canvas's `width` / `height` cannot be modified. Calling `require('./openpaas-ads-bridge.js')` **before** `sud.createCanvas()` automatically installs a transparent 2D-to-WebGL presenter when the first canvas requests `'2d'` (and passes `'webgl'`/`'webgl2'` straight through for 3D games). To guard against frozen native `sud` objects on iOS JavaScriptCore, create the first canvas via `(globalThis.__OM_OPENPAAS_PRESENTER__ && globalThis.__OM_OPENPAAS_PRESENTER__.createCanvas) ? globalThis.__OM_OPENPAAS_PRESENTER__.createCanvas() : sud.createCanvas()`.
- **Input & physical-pixel coordinate scaling.** Bind `sud.onTouchStart`, `sud.onTouchMove`, and `sud.onTouchEnd` (and `sud.onTouchCancel` when dragging). Map keyboard/mouse controls to responsive on-canvas touch controls. Some hosts (observed on iOS HelloPinK Runtime 3) report `getWindowInfo()` / `getSystemInfoSync()`, `getMenuButtonBoundingClientRect()`, and touch `clientX`/`clientY` in **physical pixels** (e.g. `1179×2556` on 3x iPhone) instead of logical points (`393×852`). Divide incoming touch coordinates by `touchScale = (globalThis.__OM_OPENPAAS_PRESENTER__ && typeof globalThis.__OM_OPENPAAS_PRESENTER__.getTouchScale === 'function') ? globalThis.__OM_OPENPAAS_PRESENTER__.getTouchScale() : 1` so touches stay aligned with logical layout.
- **Viewport, DPR & capsule safe area.** Always obtain logical dimensions, `pixelRatio`, `safeArea`, and `menuButton` from `globalThis.OpenDesignGameSDK.device.getViewport()` (which prefers `sud.getContainerInfo()` and automatically normalizes physical-pixel hosts back to logical points). Size the 2D drawing canvas using `renderDpr = Math.max(1, Math.min(2, vp.pixelRatio))` (`canvas.width = Math.round(vp.width * renderDpr)`, `canvas.height = Math.round(vp.height * renderDpr)`) and apply `ctx.setTransform(renderDpr, 0, 0, renderDpr, 0, 0)` (capping `renderDpr` at `2` keeps per-frame WebGL texture upload fast on 3x phones). Keep top HUD and buttons strictly below `vp.safeArea.top` so the top-right capsule button never overlaps controls.
- **JSC / V8 & Canvas 2D compatibility.** Avoid `ctx.roundRect(...)` (use a small `quadraticCurveTo` helper instead). **Do not rely solely on `ctx.createLinearGradient(...)` / `ctx.createRadialGradient(...)` for backgrounds** — on iOS HelloPinK's off-screen 2D context, linear gradients can render solid white; always paint an opaque solid base color (or layered solid color bands) instead. Prefer ES5-safe syntax in Runtime 3 entries, and avoid `eval`, `new Function`, and external `http(s)://` resource URLs.
- **Ads & SDK modules.** Call `globalThis.OpenDesignGameSDK.ads.showRewarded(placementId)` / `showInterstitial(placementId)` / `showBanner(...)` — **never** call `sud.createRewardedVideoAd` / `sud.createInterstitialAd` / `sud.createBannerAd` directly in game code. Grant rewards **strictly** inside `if (res && res.rewarded === true)`. Use `OpenDesignGameSDK.storage` (or `sud.getStorageSync` / `sud.setStorageSync`), `OpenDesignGameSDK.device.vibrate`, and `OpenDesignGameSDK.ui.showToast`.
- **Audio.** Use `sud.createWebAudioContext?.()` or `sud.createInnerAudioContext?.()` when available; degrade silently when unavailable and pause/mute when `OpenDesignGameSDK.ads` audio lock is active or on `sud.onHide` (resume on `sud.onShow`).
- **Same game & error fallback.** Preserve the web game's rules, balance, palette, copy, and win/lose/restart loop. Wrap the main frame loop in `try / catch` and paint a readable error message on canvas instead of a blank screen if an unexpected error occurs.
- **Asset weight.** Keep package assets reasonably compressed (downscale oversized images, use JPEG for opaque backgrounds, mono MP3 for audio, drop genuinely unused dead files) to avoid HTTP `413` upload errors when uploading `.sp` in PinK. Never delete or replace actively used core gameplay art/sprites/models with crude placeholder shapes.

## Smoke test (required)

Create `openpaas-minigame/mock-sud-test.js` that:

1. Installs a minimal `globalThis.sud` stub in Node (`createCanvas()` returning a canvas with a fake 2D context recording draw calls, `getSystemInfoSync()`, `getContainerInfo()`, `getMenuButtonBoundingClientRect()`, `onTouchStart/Move/End`, `onShow/onHide`, `getStorageSync/setStorageSync`, `createRewardedVideoAd`, `createInterstitialAd`, `vibrateShort`, `showToast`) plus `requestAnimationFrame` / `cancelAnimationFrame`.
2. Intercepts `require('./openpaas-ads-bridge.js')` via Node's `Module._load` (or `require.cache`) to install a lightweight `globalThis.OpenDesignGameSDK` stub (mirrored to `GameBridge` if needed) and **asserts that `main.js` actually called `require('./openpaas-ads-bridge.js')` before booting**.
3. Loads `openpaas-minigame/main.js`, advances at least 3 animation frames, simulates a start tap and 3 gameplay touch events, triggers any rewarded-ad action if reachable (verifying no uncaught error), and asserts:
   - zero uncaught exceptions,
   - `bridgeRequired === true`,
   - canvas received draw calls (`drawCalls > 0`),
   - touch handlers were registered and responded cleanly.

Run `node openpaas-minigame/mock-sud-test.js`. The port is complete **only** when the smoke test exits with code `0`.

After it passes, write `openpaas-minigame/port-report.json` last:

```json
{
  "smokeTest": "passed",
  "output": "<last stdout line of mock-sud-test.js>",
  "files": [
    { "path": "main.js", "bytes": 12345 }
  ]
}
```

Never write `"smokeTest": "passed"` before `node openpaas-minigame/mock-sud-test.js` has actually run and passed. Do not modify playable files outside `openpaas-minigame/`, and never set game status to `building`.
