# Xiaohongshu Mini Tool publishing

Use this guide when packaging, adapting, troubleshooting, or preparing a Game Studio project for Xiaohongshu Mini Tools (小红书 · 小工具 / Builder Hub).

Official references (verified 2026-12-02):

- Builder Hub portal: <https://creator.xiaohongshu.com/new/red-app>
- Mini Tool container & capability docs: <https://miniapp-sandbox.xiaohongshu.com/minitool/doc>

## Platform specifications & sandbox redlines

Xiaohongshu Mini Tools run inside an isolated, completely offline WebView container embedded under Xiaohongshu notes. Packages uploaded to Builder Hub are checked statically before review and tested on iOS and Android clients (down to Android WebView 61 / Chrome 61).

| Area | Requirement | OpenGame enforcement & notes |
| --- | --- | --- |
| Account & upload | Real-name verified Xiaohongshu creator account (`Builder Hub → 小工具`). The user signs in on Builder Hub, uploads `<slug>-xiaohongshu.zip`, reviews materials, ticks `《小工具发布安全规范》`, and clicks **`发布小工具`**. | Never request passwords, SMS codes, cookies, or personal tokens in chat, and never submit for review on the user's behalf. |
| ZIP layout | Exactly **one** `.html` entry (`index.html`) directly at the ZIP root (no outer folder), using forward slashes `/` only. | Strip Studio offline helpers (`serve.mjs`, `Start-Mac.command`, `Start-Windows.bat`, `PLAY-README.txt`), `game.json`, `.map`, `.DS_Store`, and `__MACOSX`. |
| Package size & text/Base64 budget | Builder Hub hard cap (`minitool-zip-builder-1.11.1`): **≤ 10 MiB compressed ZIP**, **≤ 30 MiB uncompressed**, **≤ 2 MiB** recommended for fast cold start. Individual `.html`/`.css`/`.js`/`.json` text file **≤ 2 MiB** and total uncompressed text files **≤ 5 MiB**. Single Base64 payload warns above **100 KiB** and is rejected if decoded size exceeds **1 MiB**. | OpenGame enforces a conservative **≤ 8 MB** compressed ZIP cap, **≤ 30 MB** uncompressed cap, **≤ 2 MB** per text file, **≤ 5 MB** total text files, plus a cold-start advisory above 2 MB. Keep images as standalone `.png`/`.jpg`/`.webp` files rather than Base64 inside `.js`, and keep any Base64 audio clip strictly **< 1 MiB** decoded. |
| JS syntax baseline | **ES2017 / Chrome 61** compatibility (`minitool-zip-builder-1.11.1` `js-compatibility.md`). Optional chaining (`?.`), nullish coalescing (`??`), optional `catch {}`, object spread (`{...a}`), class fields (`#x`), logical assignment (`??=`), RegExp lookbehind (`(?<=...)` / `(?<!...)`), and Unicode property escapes (`\p{...}` / `\P{...}`) fail upload or throw parse errors in Android WebView 61. | `/motion-api/games/:id/export?bundle=es2017` transpiles all scripts to ES2017 and Studio AST-parses every `.js` entry as classic ES2017 (`ecmaVersion: 2017, sourceType: 'script'`), which also catches RegExp lookbehind and `\p{...}` / `\P{...}` literals. |
| No ES modules | `<script type="module">`, `<script type="importmap">`, `<link rel="modulepreload">`, `import`/`export` statements, `import.meta`, and top-level `await` are rejected or fail in offline containers. | Bundle ESM graphs (including local `importmap` mappings such as Three.js) via `esbuild` (`format: "iife"`, `target: "es2017"`) into external classic `.js` files loaded with `<script defer src="./...">`. |
| Strict CSP (no inline JS) | **Zero inline `<script>` blocks** and **zero inline `on*=` attributes** (`onclick`, `onload`, `onerror`, `href="javascript:..."`). `eval`, `new Function`, `Worker`, `WebAssembly`, `iframe`, and `<audio src="data:...">` / `blob:` media are blocked by container CSP. | Externalize all executable `<script>` tags to relative `.js` files; refactor any inline `on*=` attributes to `addEventListener` inside `.js`. CSS `<style>` and external `.css` are both permitted. |
| Offline-only resources | Zero remote `http(s)://` fetches (`fetch`, `XHR`, `WebSocket`), zero external CDN scripts/styles/fonts/images, zero root-relative `/...` paths, and zero leftover `/motion-api/...` Studio URLs. | Omit external social `https://` `<meta property="og:image">` / `twitter:image` tags in Xiaohongshu exports so static URL scanners find zero external hosts. |
| Strict file-extension whitelist & VFS | **Verified live Builder Hub whitelist** (`zip-artifact-spec.md` §2): ONLY `.html` (single root `index.html`), `.css`, `.js`, `.png`/`.jpg`/`.jpeg`/`.gif`/`.webp`/`.svg`, `.woff`/`.woff2`, `.json`. Standalone **`.wav` / `.mp3` / `.ogg` / `.m4a` / `.glb`** and `.ompack` VFS packs are **REJECTED on upload**. | Disable `.ompack` VFS packing (`fileCount <= 500`). Before uploading, replace standalone `.wav`/`.mp3`/`.ogg`/`.m4a` files with procedural Web Audio synthesis or an external `.js` Base64 module decoded via `AudioContext.decodeAudioData()` (never `<audio src="data:...">`), keeping each decoded clip strictly **`< 1 MiB`** and each `.js` file `≤ 2 MiB`. |
| Store materials & required fields | 1:1 icon (PNG/JPEG, **≤ 5 MB**), 3:4 real-UI cover (**≤ 10 MB**, Builder Hub opens a crop modal on upload), **`小工具名称 *`** (≤ 14 chars), **`简介 *`** (≤ 14 chars), **`版本号 *`** (`1.0.0`), **`所需权限 *`** (**must explicitly select `不需要权限`** even when no permissions are needed — leaving it unselected keeps `发布小工具` grayed out!), **`场景标签 *`** (`休闲玩法` etc.). | Pad the 3:4 cover with ~8–10% matching background margin around all 4 edges so Builder Hub's cropper never clips top HUD text; confirm every crop confirmation modal (`确认裁剪并上传` / `确定`) after uploading the icon and cover. |

## Real-device container & Chrome 61 compatibility rules

Even when Builder Hub accepts a ZIP archive, real Xiaohongshu App containers enforce extra runtime constraints:

1. **Chrome / WebView 61 standard library, RegExp & Web API gaps (`minitool-zip-builder-1.11.1`):**
   - Syntax transpilation (`esbuild target: "es2017"`) does not polyfill missing built-in methods from ES2019–ES2022. `/export?bundle=es2017` injects `_om_es2017_polyfill.js` in `<head>` covering `globalThis` (Chrome 71), `Array.prototype.flat` / `flatMap` (Chrome 69), `Object.fromEntries` (Chrome 73), `Promise.prototype.finally` (Chrome 63), `Promise.allSettled` (Chrome 76), `String.prototype.replaceAll` (Chrome 85), and `Object.hasOwn` (Chrome 93).
   - **Chrome 61 RegExp syntax rule:** Avoid RegExp lookbehind (`(?<=...)` / `(?<!...)`) and Unicode property escapes (`\p{...}` / `\P{...}`), which fail at script parse time in Android WebView 61.
   - **Text & Base64 size budgets:** Keep every individual `.html` / `.css` / `.js` / `.json` file **`≤ 2 MiB`** and total uncompressed text files **`≤ 5 MiB`**; keep every single Base64 payload decoding **`< 1 MiB`** (warnings trigger above `100 KiB`, hard rejection above `1 MiB`).
   - Avoid `DecompressionStream` (Chrome 80), `structuredClone` (Chrome 98), `ResizeObserver` (Chrome 64), and CSS `aspect-ratio` / flex `gap` (Chrome 84+); use percentage/padding-bottom boxes or margin spacing for layout.
2. **Top-right capsule & safe-area clearance:**
   - The Mini Tool container overlays a native close/menu capsule in the top-right corner and respects device notches. Pad the top HUD with `env(safe-area-inset-top)` (or query `window.xhs?.miniTool?.getMenuButtonBoundingClientRect?.()` when available) and reserve at least `64 px` clearance on the top-right edge so mute/pause buttons stay clickable.
3. **Storage & disabled browser APIs:**
   - `navigator.clipboard`, `<a download>`, `window.open`, `alert`, `confirm`, and `prompt` are disabled or suppressed inside the Xiaohongshu WebView. Replace alerts with in-canvas / DOM toast overlays, and offer saving generated images via `window.xhs?.miniTool?.saveImageToPhotosAlbum` (gated by feature detection) instead of `<a download>`.
   - `localStorage` may throw `SecurityError` or hit strict sandbox limits. Wrap every read/write in `try { ... } catch (err) { ... }` with an in-memory fallback, or use `window.xhs?.miniTool` storage APIs (capped at **1 MB per key** and **10 MB total**; always verify `window.xhs && window.xhs.miniTool` before calling and never crash if storage fails).
4. **Content & review hygiene:**
   - Ensure first-touch audio unlocking for Web Audio, portrait/mobile touch responsiveness at `390×844` with zero horizontal overflow, no external QR codes or off-platform links, no unrequested permissions (camera, album, location), and original/licensed art & audio.

### Tool mapping (Kernel v2 and Legacy)

Use whichever MCP tool names your active host exposes:

| Operation | Kernel v2 (`opendesign_*`) | Legacy (`openmotion_*`) |
| --- | --- | --- |
| Inspect project metadata & file list | `opendesign_project_read(action="get", studio="game", projectId)` | `openmotion_game_get(id)` |
| Read or edit game source files | `opendesign_file_read(studio="game", projectId, path)` / `opendesign_file_write(action="write", studio="game", projectId, requestId, files)` | `openmotion_game_read_file` / `openmotion_game_write_files` |
| Static portability & runtime check | `opendesign_verify(studio="game", projectId, verifier="validate")` | `openmotion_game_validate(id)` |
| Mobile viewport & input check | `opendesign_verify(studio="game", projectId, verifier="playtest")` | `openmotion_game_playtest(id, ...)` |
| Capture cover / restore ready state | `opendesign_studio_action(studio="game", projectId, action="capture_cover")` / `opendesign_project_write(action="set_status", studio="game", projectId, status="ready")` | `openmotion_game_capture_cover` / `openmotion_game_set_status` |

## What the Studio Publish panel automates

When the user selects **Xiaohongshu Mini Tool** in the right-hand Publish panel:

1. **Build (`<slug>-xiaohongshu.zip`)**: Studio fetches `/motion-api/games/:id/export?bundle=es2017` via HTTP **`GET`** (never `HEAD`), which materializes `/motion-api/assets/.../media` into `_shared-assets/`, rewrites project play URLs to relative paths, disables `.ompack` VFS packing, omits external social meta URLs, bundles ESM/importmap scripts into classic ES2017 IIFE `.js` files, externalizes and transpiles remaining classic `<script>` blocks, injects `_om_es2017_polyfill.js`, and strips offline launch helpers.
2. **Client preflight**: Studio parses every `.js` file with `acorn` (`ecmaVersion: 2017, sourceType: 'script'`) and checks `index.html` and the ZIP contents for inline `<script>`, `type="module"`, `importmap`, `modulepreload`, inline `on*=` / `javascript:` attributes, `eval`/`new Function`, external `http(s)://` / `<meta content="https://...">` / `fetch` / `WebSocket` hosts, leftover `/motion-api/` URLs, `.ompack` files, unsupported file extensions (such as standalone `.wav`/`.mp3`/`.ogg`/`.m4a`/`.glb`), per-file `<= 2 MiB` & total `<= 5 MiB` text budgets, `<= 500` file count, `<= 8 MB` compressed ZIP, and `<= 30 MB` uncompressed size (emitting a non-blocking cold-start notice above `2 MB`).
3. **Auto-adaptation & on-demand Agent help**: If any blocking check fails in Step 1, Studio runs background adaptation using this guide and rebuilds the ZIP; clicking **Ask Agent for help** opens the conversation Agent to resolve stubborn issues and prepare Builder Hub submission materials.

## Agent adaptation & submission prep workflow

When invoked to fix Xiaohongshu packaging failures or help prepare Builder Hub submission:

1. **Inspect source & package failures first.** Read `index.html` and referenced `.js`/`.css` files using your active game read tools. Never manually zip raw workspace files (raw `/files` skips `/export?bundle=es2017` asset materialization, URL rewrites, and ES2017 transpilation).
2. **Resolve blocking code & CSP violations with minimal diffs:**
   - **Inline event handlers (`onclick=`, `onload=`, `onerror=`):** Replace inline attributes with element IDs or `data-*` selectors and attach listeners via `addEventListener` inside an external `.js` file.
   - **External CDN links / remote fonts / API calls:** Replace CDN libraries with local vendored files inside the project (or small self-contained ES2017 modules), drop remote Google Fonts in favor of system font stacks (`-apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif`), and remove `fetch('https://...')` / `WebSocket` / `window.open(...)`.
   - **Dynamic code execution (`eval`, `new Function`):** Refactor to static dispatch tables or JSON configuration.
   - **Chrome 61 / WebView compatibility:** Replace RegExp lookbehind / `\p{...}`, `DecompressionStream`, `structuredClone`, and `ResizeObserver` with lightweight ES2017 alternatives, wrap `localStorage` in `try/catch` with in-memory fallback, and reserve top-right `64 px` safe-area margin for the container capsule.
3. **Handle size limits and strict extension whitelists non-destructively:**
   - Never delete core sprites, hero art, levels, or sound effects just to shrink the package.
   - Check file sizes first: downscale oversized textures to actual rendered bounds, convert large opaque PNG backdrops to JPEG/WebP (`quality: 80–82`), keep images as standalone files (never Base64 inside `.js`), and remove genuinely unreferenced dead assets.
   - **Standalone audio (`.wav` / `.mp3` / `.ogg` / `.m4a`)**: Because Builder Hub strictly rejects standalone audio extensions, convert needed audio to procedural Web Audio synthesis or compact mono clips stored as Base64 inside an external `.js` module decoded via `AudioContext.decodeAudioData()` (never `<audio src="data:...">`), keeping every decoded Base64 item strictly **`< 1 MiB`** and each `.js` file **`≤ 2 MiB`**.
   - If the project has `> 500` loose files (without VFS), merge small JSON/level payloads into a single `.js` or `.json` file so total files stay `≤ 500` without `.ompack`.
4. **Verify after edits:**
   - Run `opendesign_verify(studio="game", verifier="validate")`, then run one `opendesign_verify(studio="game", verifier="playtest")` at portrait mobile dimensions (`390×844` or `720×1280` matching orientation) to confirm zero console errors, responsive touch controls, non-overlapping top-right HUD, and functioning audio after first touch.
   - Restore ready state with `opendesign_project_write(action="set_status", studio="game", status="ready")` after final playable writes so Studio re-exports cleanly.
5. **Grounded Chinese Builder Hub submission kit:**
   - Ground every field strictly in real gameplay (never invent unimplemented mechanics) and give the user paste-ready copy + exact upload reminders:
     - **小工具名称 ***（≤ 14 字，简洁易记，无违禁词/外链）
     - **简介 ***（≤ 14 字，一句话突出玩法亮点）
     - **版本号 ***（如 `1.0.0`）
     - **所需权限 ***（无额外能力时**必须手动点选 `不需要权限`**，否则底部 `发布小工具` 按钮会一直置灰！）
     - **图标 ***（1:1 PNG/JPEG，≤ 5 MB，上传后点击裁剪弹窗的 `确定` / `确认裁剪并上传`）
     - **封面 ***（3:4 实机图，≤ 10 MB，四周留 8–10% 背景安全边距避免顶部 HUD 被裁切，上传后点击 `确定`）
     - **场景标签 ***（如 `休闲玩法`）
   - Direct the user to upload `<slug>-xiaohongshu.zip` at <https://creator.xiaohongshu.com/new/red-app> → wait for **`部署成功`** → scan the phone preview QR on iOS/Android → tick `《小工具发布安全规范》` → click **`发布小工具`** personally.

## Quick error-to-fix table

| Symptom / Builder Hub error | Root cause | Fix |
| --- | --- | --- |
| `ES2017` / Chrome 61 syntax error or blank white screen on older Android | Unconverted `?.`, `??`, `catch {}`, RegExp lookbehind (`(?<=...)` / `(?<!...)`), Unicode property escapes (`\p{...}` / `\P{...}`), or missing Chrome 61 built-ins (`Object.fromEntries`, `flat`, `replaceAll`, `Object.hasOwn`) | Rebuild via `/export?bundle=es2017` with `_om_es2017_polyfill.js`, and replace lookbehind / `\p{...}` RegExp syntax with Chrome 61-safe patterns |
| Script blocked by CSP / `Refused to execute inline script` | Inline `<script>`, `onclick="..."`, `eval()`, or `new Function()` | Move JS to external `.js` files, use `addEventListener`, remove dynamic `eval` |
| Module load failure or blank screen on offline container | `<script type="module">`, `<script type="importmap">`, or `import`/`export` syntax left in bundle | Bundle with `esbuild` (`format: "iife"`, `target: "es2017"`) and `<script defer src="...">` |
| `DecompressionStream is not defined` or `.ompack` rejected | Default Cloud VFS packing (`> 40` files) ran in Xiaohongshu export | Disable VFS in `/export?bundle=es2017` and keep flat files `≤ 500` |
| Upload rejected for external links / unauthorized network call | `https://` in `<script>`, `<link>`, `fetch`, `WebSocket`, or injected `<meta property="og:image">` | Remove all remote URLs and omit social `https://` meta tags in Xiaohongshu export |
| Upload rejected for unsupported file extension (`.wav` / `.mp3` / `.ogg` / `.glb` / `.ompack` / `.map`) | Builder Hub strictly accepts ONLY `.html` (1 root `index.html`), `.css`, `.js`, images, `.woff`/`.woff2`, `.json` | Replace standalone audio with Web Audio synthesis or Base64 bytes inside an external `.js` module decoded via `AudioContext.decodeAudioData()` (never `<audio src="data:...">`), keeping each decoded clip `< 1 MiB` |
| Base64 or text file budget exceeded (`minitool-zip-builder-1.11.1`) | Single Base64 string decodes `> 1 MiB` (warns `> 100 KiB`), an individual `.html`/`.css`/`.js`/`.json` exceeds `2 MiB`, or total text files exceed `5 MiB` | Transcode heavy audio clips to short low-bitrate mono or Web Audio synthesis, keep images as standalone `.png`/`.jpg`/`.webp` files instead of Base64 in `.js`, and trim bloated text bundles |
| Top HUD text clipped in Builder Hub preview | Builder Hub tightly crops unpadded 3:4 covers and overlays a native top-right capsule | Pad the 3:4 cover with ~8–10% matching background margin, and add `env(safe-area-inset-top)` + `64 px` top-right HUD clearance |
| `发布小工具` button stays grayed out even after ticking `《小工具发布安全规范》` | `所需权限 *` (`不需要权限` pill), `场景标签 *`, crop confirmation `确定`, or `部署成功` state is missing | Click `不需要权限` under `所需权限 *`, confirm icon/cover crop modals, verify `场景标签 *` is selected and code shows `部署成功` |
