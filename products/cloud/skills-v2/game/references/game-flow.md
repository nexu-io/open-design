> See [source and execution notes](../PROVENANCE.md).

# Game Flow — Mounted Projects, Verification & Delivery

A game is an HTML/ESM project mounted read-write in its workspace project directory (`/workspace/projects/<id>/`) with `index.html` at the root. Edit project files directly on disk rather than through remote file-writing calls. Follow `SKILL.md` for multimodal asset discovery, spend consent, and routing — this reference covers the execution, verification, and delivery contracts.

## 1. Create & Project Layout

Create a new game project with a concise `prompt`, a supported `genre`, an optional `style`, and a unique `requestId` (reusing the exact `requestId` only on an identical retry):

- Supported `genre` values: `shooter`, `platformer`, `story` (visual novel), `casual`, `racing`, `horror` (defaults to `casual`). Preserve the exact sub-genre and concept in `prompt`.
- Leave `style` omitted or `null` unless the user requested one of `pixel`, `minimal`, `ascii`, `voxel`, `anime`, `3d`. Pass `style: "3d"` on 3D briefs for 3D metadata and kinematics checks.
- Every new single-player project starts with **only a blank `index.html`** (zero preloaded sample code or libraries). Opt into built-in runtime kits explicitly at project creation via `runtimeKits` — or install them directly onto an existing project on the server via catalog acquisition (`catalogId: "game-kit:<id>"` with `params.projectId`; never fetch or copy-paste kit source code):
  - `one-hand-input` (`kits/OneHandInput.js`): floating thumb joystick, swipe, tap, and keyboard/mouse fallback.
  - `safe-audio` (`kits/SafeAudioKit.js`): first-gesture Web Audio unlock, anti-clipping compressor, and hide/blur pause.
  - `playable-shell` (`kits/PlayableShell.js`): single-master config hydration, MRAID dual-gate lifecycle, and multi-network store CTA.
  - `three-3d` (`vendor/*`): offline Three.js (`three.module.min.js`, `GLTFLoader.js`, `SkeletonUtils.js`, `BufferGeometryUtils.js`) and 5 shared 3D kits (`VisualKit.js`, `VfxKit.js`, `GameFeel.js`, `CollisionProbe.js`, `HumanoidRigController.js`) with licenses.
  - `characters-cc0` (`characters/*`): offline CC0 rigged fantasy humanoids (`Knight.glb`, `Mage.glb`) with `LICENSE-KayKit.txt`.

| Path | Responsibility | Editable directly in mounted workspace? |
|---|---|---|
| `index.html`, `client.js`, `style.css`, `src/*.js` | Presentation, inputs, modular game code | Yes |
| `logic.js` | Optional deterministic 6-export rule module (`meta`, `setup`, `validateAction`, `applyAction`, `isGameOver`, `viewFor`, plus optional `referenceRoute`, `summarize`) | Yes |
| `design/plan.md`, `design/assets.csv` (optional `design/*.md`) | Compact Full Track brief/manifest (skipped on Fast Track; excluded from publish/export) | Yes |
| `assets/` | Generated or imported project media (images, audio, `.glb`, `assets/cover.png`) | Yes (real files on disk; never base64 binaries) |
| `kits/`, `vendor/`, `characters/` | Explicitly installed built-in runtime kits & bundled characters (preserve licenses) | Read/reuse (install server-side via `runtimeKits` or `game-kit:<id>`) |
| `assets-raw/` | Optional 4K raw masters/working files (excluded from publish/export) | Yes |
| `game.json`, `trailer/` | Service-owned metadata & trailer outputs | Never edit directly (managed via project metadata and trailer studio actions) |

**Media & `.glb` wiring:** Place generated or imported media under `assets/` inside the mounted project directory and reference files via project-relative paths (`./assets/hero.png`, `./assets/theme.mp3`, `./assets/models/boss.glb`). Submit independent reusable assets concurrently while authoring core playable code, await them in batch (`wait_all`), and never treat queued or running jobs as completed files. For 3D `.glb` assets, inspect catalog/generation metadata or parse the GLB header and bounds with Node in the sandbox before wiring.

## 2. Static Validation & Deterministic Logic Verification

- **Static validation (`validate` verifier):** Checks entry dependencies, CSP/host allowlists, SDK/ad diagnostics, and recursively inspects local relative ESM `import` graphs from `index.html`.
  - When a game uses `logic.js` (or is multiplayer), `validate` runs the deterministic 50-tick `GameRuntime` smoke check (`ctx.random()`, `ctx.now`, `ctx.tick`; no `import`/`require`/`Math.random`/`Date.now`).
  - Solo games authored with custom modular ESM entries that do not import `logic.js` validate cleanly via their ESM graph without false `logic.js` errors.
- **Deterministic `logic.js` verification (for games using `logic.js`):** Run seeded ticks of `logic.js` directly in sandbox Node (or the browser) to verify the skilled `referenceRoute` score, phase transitions, and terminal win outcome. For full rules engines, verify that a degraded/weak route struggles or loses and that idle play reaches a terminal loss (`over: true, winners: []`). Never build a fake stub `logic.js` for open sandbox or 3D worlds just to run rule sweeps; verify those through sandbox headless browser testing and `window.__omGame.runSelfTests()`.

## 3. Sandbox Browser Verification & Cover Capture

Serve the mounted project over local HTTP inside the sandbox and verify it with headless Chromium (`/usr/bin/chromium`) — never attempt to control a user's visible browser or desktop session. Keep diagnostic captures compact (at most 3 diagnostic JPEGs `<= 800 px` wide per check; never embed full-size screenshots or covers in chat).

### Client Hook Contract (`window.__omGame`)

```js
window.__omGame = {
  getState() { /* cloned snapshot: { selfId, players: { [id]: { connected: true, x, z } }, phase, result } */ },
  getStats() { /* { fps, drawCalls, triangles, entities, tick, kinematics? } */ },
  sendAction(action) { /* optional validated input helper */ },
  runSelfTests() { /* required for new and edited games: { [checkName]: { pass: true, detail: '...' } } */ },
};
```

- `phase` should be `'loading' | 'ready' | 'playing' | 'explore' | 'sandbox' | 'win' | 'loss'`.
- When `phase === 'loading'` (or `#start` is disabled during async GLB/media loading), wait for ready state before interacting or capturing frames; `capture_cover` likewise waits for the playable stage to settle before capturing.
- **Consolidated sandbox headless Chromium verification:** Drive real keyboard, pointer, or touch inputs matching the game's actual controls (or `window.__omGame.sendAction` to reach key gameplay states), check zero `console.error` / `pageerror` / HTTP 404 responses, verify zero horizontal overflow at `390×844` portrait under peak HUD density, inspect `getStats()` (including `kinematics` on rigged 3D humanoids), and capture at most 3 diagnostic JPEGs (`<= 800 px` wide) covering entry, active gameplay, and end/peak states.
- **Self-test binding via `validate`:** Await `window.__omGame.runSelfTests()` in headless Chromium and submit the named results to the `validate` verifier via `params.selfTestReport` (`{ outcome: "verified", checks: [{ name, pass, detail? }] }`) so the server binds the playable-source fingerprint. Fix every missing, empty, malformed, throwing, or failing check and rerun before marking the game `"ready"`. If the sandbox browser is genuinely unavailable, report degraded status (`unverified_env`) with the real reason — never claim unrun checks passed.
- **Cover capture & metadata:** Capture a clean gameplay cover (`1280×720` landscape or `720×1280` portrait) into `assets/cover.png` directly from the live rendered game (never run paid image generation solely for the cover) and register it with the `capture_cover` studio action. Metadata updates enforce `>= 960×540` (16:9 ±5%) covers for landscape games and `>= 540×960` (9:16 ±5%) or `>= 960×540` (16:9 ±5%) covers for portrait games, plus concise `title`, `description`, `controls`, and optional `i18n` keyed by BCP-47 locale objects such as `{"zh-CN": {"title": "...", "description": "...", "controls": "..."}}` (never include a `"default"` string key).

## 4. Workspace Publish, Public Share Status & Bundled Exclusions

- **Workspace publish (explicit request only):** Run static validation (with `params.selfTestReport`) → update metadata and register `assets/cover.png` → set project status to `"ready"` → publish to the workspace market **only** when explicitly requested (workspace catalog delivery never implies public internet hosting). Editing playable files demotes `ready`/`published` back to `building`, while updating non-playable auxiliary directories (`wechat-minigame/`, `design/`, `assets/playtests/`, `assets-raw/`) preserves existing status.
- **Public HTTPS share links (read-only status in agent tools):** Creating, updating, or stopping a public HTTPS share link requires user confirmation in Studio's **Publish / Share** panel. The agent publish capability supports read-only status checks (`status` / `deploy_status`) for cloud web shares; direct the user to Studio's Publish/Share panel whenever they want to create or take down a public link.
- **Studio packaging & excluded paths:** When Studio packages a game for online sharing or downloadable ZIP export, it excludes `game.json`, `design/`, `trailer/`, `assets/playtests/`, and `assets-raw/`, bundles relative `./assets/...` files, optimizes large PNG/JPEG rasters and embedded `.glb` textures to WebP while preserving geometry and animations, and includes local launchers for offline ZIP playback.

## 5. Optional Gameplay Trailer & Legacy Multiplayer Rooms

- **Trailer:** Only after the game is ready/published and when explicitly requested, invoke the game `trailer` studio action (`subAction: "start"`, then poll `subAction: "status"`). It records gameplay clips, builds an editable Motion project, and exports a silent MP4; report `projectId`, `status`, and `videoUrl` once ready.
- **Existing multiplayer rooms (read/verify only):** Existing legacy multiplayer games use same-origin WebSocket room endpoints, auto-join from `?room=` within 5 s, and store an opaque `reconnectToken` in `sessionStorage` (30 s seat reservation, in-process only). Static public share snapshots do not host live room servers. Apply [Mandatory Multiplayer Entry Acceptance](#mandatory-multiplayer-entry-acceptance).

### Mandatory Multiplayer Entry Acceptance

Authoring new online multiplayer games is out of scope (single-player or local same-screen only). When inspecting or verifying an existing multiplayer game project before marking it ready: verify `?room=` auto-join within 5 s, deterministic `logic.js` state transitions, and a two-tab sandbox headless browser check confirming synchronized state across two clients.
