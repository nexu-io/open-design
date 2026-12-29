# Publish a game as a WeChat Mini Game

## Publish coordination & Studio panel

In OpenDesign Studio, the right-hand **Publish → WeChat Mini Game** panel runs a self-contained 3-step wizard (**Config → Port → Preview & upload**): it handles AppID entry, selecting the local `.key` file (saved directly to `~/.config/opendesign-wechat/`, never entering chat), IP allowlist verification, silent background porting, preview QR display, and uploading.

When a user asks in chat or via an external MCP host to publish, check progress, troubleshoot a port, or prepare review copy, coordinate from live local-service state instead of guessing UI widgets. Never tell the user to look for a button or QR code under chat messages.

### Tool mapping (Kernel v2 and Legacy)

Use the tools exposed by your active MCP connection:

| Operation | Kernel v2 (`opendesign_*`) | Legacy (`openmotion_*`) |
| --- | --- | --- |
| WeChat publish actions (`status`, `set_appid`, `ip_check`, `preview`, `upload`, `confirm`, `confirm_upload`) | `opendesign_publish(target="wechat_minigame", studio="game", projectId, action, ...)` | `openmotion_game_wechat(id, action, ...)` |
| Write ported files under `wechat-minigame/` | `opendesign_file_write(action="write", studio="game", projectId, requestId, files)` | `openmotion_game_write_files(id, files)` |
| Restore web game lifecycle status (only if web files outside `wechat-minigame/` were edited) | `opendesign_project_write(action="set_status", studio="game", projectId, status="ready")` | `openmotion_game_set_status(id, status="ready")` |
| Open the game in Studio (external MCP hosts) | `opendesign_present(target="artifact", studio="game", projectId)` | Share the Studio game URL from `openmotion_game_get(id)` |

### Rules

- **Read live state and follow `status.guidance`.** Start with `action:"status"`. Every action returns the latest progress plus `guidance` (`nextStep`, `owner`, `nextToolAction`, `requiresUserAuthorization`, `workspaceRelativePaths`, `summary`). Report a step done only when `steps` marks it `done`. Use `set_appid` to store an AppID; `confirm` accepts only the 6 console milestones (`account`, `testers`, `category`, `review`, `filing`, `release`).
- **One step per message.** Explain where the user is, where to go (WeChat Console link or Studio's right-hand **Publish → WeChat Mini Game** panel), numbered clicks, expected output, and one concise line on why. Then wait.
- **Who does what.** Only the user, in the Mini Program console (`https://mp.weixin.qq.com/`, Mini Program console rather than Official Account console): register, copy AppID, download the upload key, edit the IP allowlist, add testers, add the service category, submit for review, complete filing, and release. Studio's right-hand Publish panel saves the `.key` file locally and displays the preview QR. The Agent reads status, runs checks/porting/preview/authorized upload, and drafts review copy.
- **Never ask for, read, or print the upload key.** Never inspect a local `.key` path the user mentions or ask them to paste PEM content. If they share key text or a key path in chat, tell them not to send keys in conversation and direct them to select the `.key` file in Studio's right-hand **Publish → WeChat Mini Game** panel (in an external MCP host, open the game in Studio first).
- **Quote WeChat, do not paraphrase results.** Report exact returned values (egress IP, version, timestamp, or error text) and concrete next actions. When a user asks for the project directory, report `workspaceRelativePaths` relative to the OpenDesign workspace data directory rather than any temporary chat work folder.

### The steps

1. **Account** (`account`). Registration: `https://mp.weixin.qq.com/wxopen/waregister?action=step1` — choose Mini Program → **Games** (account type and category are permanent). When confirmed, call `confirm` (`step:"account"`).
2. **AppID** (`appid`). Console → Management → Development management → Development settings → copy AppID (`wx` + 16 hex chars). When provided, call `set_appid` (never `confirm`).
3. **Upload key** (`key`). Same Console page → Mini Program code upload → Generate (admin scans) → **Download the key before clicking Done** (limit: 3 downloads/day). Direct the user to select the `.key` file in Studio's right-hand **Publish → WeChat Mini Game** panel. Verify via `status` that `hasKey` is `true` and `keyRejected` is `false`. If `keyRejected` becomes `true`, tell the user WeChat refused the key for this AppID and have them replace it in the right-hand Publish panel.
4. **IP allowlist** (`ip`). Call `ip_check` first. If `allowed: true`, proceed. If blocked, give the exact `result.ip` WeChat saw: Console → IP allowlist → Edit (admin scans) → add that address on its own line without removing existing entries → Save. Re-run `ip_check` after they confirm.
5. **Port** (`port`). Port the web game per the porting section below (note the web game stays unchanged).
6. **Preview code** (`preview`). Call `preview`. Tell the user the preview QR is ready in Studio's right-hand **Publish → WeChat Mini Game** panel (Step 3 · Preview & upload), expires shortly, and only admins/developers/testers can scan it.
7. **Upload** (`upload`). Propose `nextVersion` and a one-line description and ask the user to confirm or edit both before calling `upload` (preview/build never authorize upload).
   - `outcome:"done"`: the version is now a development version visible to project members.
   - `outcome:"failed"`: report the exact error and fix (key/AppID mismatch → replace `.key` in Publish panel; `-10008` → step 4; version conflict → bump version).
   - `outcome:"unknown"`: WeChat did not answer in time, so the version **may already exist**. Do not retry yet. Ask the user to check Console → Management → Version management → Development versions for that version/time, then call `confirm_upload` (`present: true` or `false`). Retry only after `present: false` (or `confirmMissing: true` if they cannot verify).
8. **Trial version and testers** (`testers`). Console → Version management → Development versions → Set as trial version; Member management → Testers → Add testers' WeChat IDs and share the trial QR. Call `confirm` (`step:"testers"`). Then ask whether they want to launch publicly to all WeChat users (going-live steps below).

Going live (only if publishing publicly to all WeChat users):

9. **Service category** (`category`). Settings → Basic settings → Service category → Add → Games (matching sub-category), and check name, icon, and description. Call `confirm` (`step:"category"`).
10. **Review** (`review`). Draft paste-ready review copy in the user's language grounded strictly in `status.game` and actual game files: a one-line intro (≤ 30 characters), gameplay summary, version notes, and content self-check (login/payment/UGC/external links). Console → Version management → Submit for review next to the trial version. Call `confirm` (`step:"review"`).
11. **Filing** (`filing`). Account owner completes ID card + WeChat face verification under Home page → Mini Program filing (can run in parallel with review). Call `confirm` (`step:"filing"`).
12. **Release** (`release`). After both review and filing pass: Version management → Release. Call `confirm` (`step:"release"`).

For subsequent updates, start from step 6 with the next patch version; category and filing do not repeat.

## Port a web game to a WeChat Mini Game

Use this when porting an OpenDesign / OpenMotion web game into a WeChat Mini Game package uploaded via `miniprogram-ci`, where no browser DOM exists.

## Output

Write the ported text files into the game under `wechat-minigame/` using your active game file-write tool (see the Tool mapping table above):

- `wechat-minigame/game.js` — the game code (boot + main loop).
- `wechat-minigame/opengame-minigame-bridge.js` *(auto-generated on `preview`/`upload` when required)* — do **not** hand-author a permanent copy if the game uses `OpenDesignGameSDK` ads/storage/lifecycle; instead put `require('./opengame-minigame-bridge.js');` at the top of `wechat-minigame/game.js` (and keep a minimal stub or guard during local `mock-wx-test.js` if needed). Every `preview` and `upload` call detects that `require('./opengame-minigame-bridge.js')` (or `'./opengame-minigame-bridge'`) and regenerates/overwrites `wechat-minigame/opengame-minigame-bridge.js` backed by `wx.*`. Minimal ports that do not `require` it stay completely untouched.
- `wechat-minigame/images/`, `wechat-minigame/audio/` … — compressed asset files, and subpackage folders when the assets exceed the main-package budget (see Package size).
- `wechat-minigame/game.json` — `{"deviceOrientation":"portrait"}` (or `"landscape"` for a landscape game).
- `wechat-minigame/project.config.json` — `{"appid":"touristappid","compileType":"game","projectname":"<ascii-slug>","setting":{"es6":true,"minified":true}}`. The local service supplies the real AppID at upload time.
- `wechat-minigame/mock-wx-test.js` — the Node smoke test below (excluded from upload).
- `wechat-minigame/port-report.json` — written last, only after the smoke test passes (excluded from upload).

No network requests, no `eval` / `new Function`, no external resources.

## Package size (check before porting)

WeChat caps the **main package at 4 MB** and **all packages together at 30 MB**. Most hosted templates ship more than 4 MB of assets, so a single `game.js` with everything inlined does not fit. Budget first:

1. **Measure.** Add up the web game's images, audio, models and fonts. Code-drawn games (no or few asset files) stay single-package: `game.js` + small images, nothing else to do.
2. **Compress before splitting.** Downscale images to the largest size actually drawn on screen (rarely above 1024 px), re-encode PNG photos/backgrounds as JPEG (quality 80), keep PNG only where transparency is needed, re-encode audio as mono MP3 at 64–96 kbps and cut silence, drop assets the game never loads. Keep PNG/JPEG for images (WebP is not reliably supported on older iOS WeChat).
3. **Split what still does not fit.** Keep boot code, the title screen and the first level in the main package. Move the rest into folders declared in `game.json`, e.g. `{"deviceOrientation":"portrait","subpackages":[{"name":"assets","root":"assets/"}]}`, give every folder subpackage its own entry file (`wechat-minigame/assets/game.js`; an empty file is fine for an asset-only subpackage), and load them with `wx.loadSubpackage({ name: 'assets', success, fail })` before first use — show a loading state on the canvas meanwhile, and the 「哎呀，出错了，请重启试试吧~」 screen on `fail`.
4. **Stop if it still exceeds 30 MB** after compression: tell the user which assets are largest and that the game needs lighter assets for WeChat; do not drop gameplay content silently.

The local service measures the main package without declared subpackage roots, `mock-*.js`, `port-report.json` and `packOptions.ignore` entries in `project.config.json`, and reports an estimate over either limit as `status.project.sizeWarning` — treat it as a must-fix before handing off. `preview` / `upload` are refused (`PORT_NOT_READY`) until the smoke test has passed and each folder subpackage has its `game.js`; WeChat itself enforces the size limits on the built package. Report the main-package and total sizes from `status.project` (`mainPackageBytes`, `totalBytes`).

## Rules

- **No DOM.** Draw everything on the main canvas from `wx.createCanvas()`: HUD, title, score, buttons, start/end panels and hints. Buttons are hit rectangles on the canvas.
- **Input:** `wx.onTouchStart` (and `wx.onTouchEnd` / `wx.onTouchMove` when the game needs them). Map keyboard controls to on-canvas touch controls.
- **Size:** `wx.getSystemInfoSync()` windowWidth / windowHeight and pixelRatio; scale the canvas by pixelRatio.
- **Safe area:** read `wx.getMenuButtonBoundingClientRect()` and keep the HUD below the capsule button in the top-right corner.
- **Storage & Ads (`OpenDesignGameSDK`):** Use `wx.getStorageSync` / `wx.setStorageSync` for minimal ports. When the game integrates cross-platform `OpenDesignGameSDK` ads, storage, lifecycle, or device hooks, either:
  1. Add `require('./opengame-minigame-bridge.js');` at the top of `wechat-minigame/game.js` so `preview` / `upload` auto-generates (and overwrites on each run) `wechat-minigame/opengame-minigame-bridge.js` mounted on `GameGlobal.OpenDesignGameSDK` — pass ad unit IDs via `preview`/`upload` parameters (`rewardedUnitId`, `interstitialUnitId`, `bannerUnitId`, or per-placement `adUnits` map, which are persisted to `publish/ads-config.json` as `{ version: 1, platform: "wechat", placements, defaults }`), never inside `game.json` or `wechat-minigame/` source; or
  2. Bundle `@opendesignai/game-sdk` (or `dist/umd/opengame-sdk.min.js`) directly for custom/standalone builds.
- **Audio:** `wx.createWebAudioContext()` when available; stay silent when it is not.
- **Images:** `wx.createImage()` with files under `wechat-minigame/images/` (or a subpackage folder), compressed as in Package size; draw simple shapes in code instead of shipping them as images.
- **Same game:** keep rules, numbers, colors, copy and win/lose/restart exactly as in the web game.
- **Errors:** catch errors in the main loop and draw 「哎呀，出错了，请重启试试吧~」 instead of a blank screen.

## Smoke test (required)

`wechat-minigame/mock-wx-test.js` builds a minimal `wx` stub in Node (a fake 2D context recording draw calls, triggerable touch handlers, and in-memory storage), loads `game.js`, simulates start and three taps, and asserts: no exception, score or state changed, and storage was written. Run `node wechat-minigame/mock-wx-test.js`; the port is complete only when it passes.

When it passes, write `wechat-minigame/port-report.json` last: `{"smokeTest":"passed","runId":"<run id from the request, if given>","output":"<the test's last output line>","files":[{"path":"game.js","bytes":12345},{"path":"game.json","bytes":678}]}`. Include exact byte sizes for every ported code and config file exercised by the smoke test (e.g., `game.js`, `game.json`, and any required helper modules)—only files listed in `files` are freshness-checked before preview/upload, while unlisted files are not verified for post-test edits. Never write it before the test passes.

Writing files strictly under `wechat-minigame/` preserves the web game's existing `ready` or `published` lifecycle status without hiding the web preview. Never set status to `building` during a port; only restore status if you also edited web-game files outside `wechat-minigame/` and re-verified them.

## Report

End with three short lines: written files and byte sizes (main package and total vs. 4 MB / 30 MB), smoke-test output, and what still needs real-device verification (touch feel, audio, safe area on notched phones).

The reference port of 「叠月亮」 followed these exact rules.
