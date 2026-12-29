# Publish a game as a WeChat Mini Game

## Cloud scope & security redline

In OpenDesign Cloud, the Agent handles the full code port inside the game's mounted project directory under `wechat-minigame/`: browser-to-WeChat runtime adaptation, package-size budgeting (`≤ 4 MB` main package / `≤ 30 MB` total), the Node smoke test (`node wechat-minigame/mock-wx-test.js`), `wechat-minigame/port-report.json`, grounded review copy, and the manual handoff checklist below. WeChat preview QR generation and code upload require **WeChat DevTools** (or Desktop Studio) on the user's machine — never claim a WeChat preview QR or upload succeeded from the cloud sandbox.

- **Never ask for, read, or print an upload key.** Never inspect a local `.key` path the user mentions or ask them to paste PEM content. If the user shares key text or a key path in chat, tell them not to send keys in conversation and direct them to use **WeChat DevTools** or Desktop Studio's right-hand **Publish → WeChat Mini Game** panel locally.

## Port a web game to a WeChat Mini Game

Use this when porting an OpenDesign web game into a standalone WeChat Mini Game package (for WeChat DevTools or Desktop Studio upload), where no browser DOM exists.

## Output

Write the ported files directly under `wechat-minigame/` in the game's mounted workspace directory:

- `wechat-minigame/game.js` — the game code (boot + main loop).
- `wechat-minigame/images/`, `wechat-minigame/audio/` … — compressed asset files, and subpackage folders when the assets exceed the main-package budget (see Package size).
- `wechat-minigame/game.json` — `{"deviceOrientation":"portrait"}` (or `"landscape"` for a landscape game).
- `wechat-minigame/project.config.json` — `{"appid":"touristappid","compileType":"game","projectname":"<ascii-slug>","setting":{"es6":true,"minified":true}}`. The user sets the real AppID in WeChat DevTools or Desktop Studio before uploading.
- `wechat-minigame/mock-wx-test.js` — the Node smoke test below (excluded from upload).
- `wechat-minigame/port-report.json` — written last, only after the smoke test passes (excluded from upload).

No network requests, no `eval` / `new Function`, no external resources.

## Package size (check before porting)

WeChat caps the **main package at 4 MB** and **all packages together at 30 MB**. Most hosted templates ship more than 4 MB of assets, so a single `game.js` with everything inlined does not fit. Budget first:

1. **Measure.** Add up the web game's images, audio, models and fonts. Code-drawn games (no or few asset files) stay single-package: `game.js` + small images, nothing else to do.
2. **Compress before splitting.** Downscale images to the largest size actually drawn on screen (rarely above 1024 px), re-encode PNG photos/backgrounds as JPEG (quality 80), keep PNG only where transparency is needed, re-encode audio as mono MP3 at 64–96 kbps and cut silence, drop assets the game never loads. Keep PNG/JPEG for images (WebP is not reliably supported on older iOS WeChat).
3. **Split what still does not fit.** Keep boot code, the title screen and the first level in the main package. Move the rest into folders declared in `game.json`, e.g. `{"deviceOrientation":"portrait","subpackages":[{"name":"assets","root":"assets/"}]}`, give every folder subpackage its own entry file (`wechat-minigame/assets/game.js`; an empty file is fine for an asset-only subpackage), and load them with `wx.loadSubpackage({ name: 'assets', success, fail })` before first use — show a loading state on the canvas meanwhile, and a friendly restart-error screen (e.g., `"Something went wrong — please restart and try again."` in the target language) on `fail`.
4. **Stop if it still exceeds 30 MB** after compression: tell the user which assets are largest and that the game needs lighter assets for WeChat; do not drop gameplay content silently.

Measure the main-package size directly from `wechat-minigame/` excluding declared subpackage roots, `mock-*.js`, `port-report.json`, and `packOptions.ignore` entries in `project.config.json`, alongside the total packaged size across all subpackages. Treat any estimate over 4 MB (main) or 30 MB (total) as a must-fix before handing off, and confirm every declared folder subpackage contains its own `game.js`.

## Rules

- **No DOM.** Draw everything on the main canvas from `wx.createCanvas()`: HUD, title, score, buttons, start/end panels and hints. Buttons are hit rectangles on the canvas.
- **Input:** `wx.onTouchStart` (and `wx.onTouchEnd` / `wx.onTouchMove` when the game needs them). Map keyboard controls to on-canvas touch controls.
- **Size:** `wx.getSystemInfoSync()` windowWidth / windowHeight and pixelRatio; scale the canvas by pixelRatio.
- **Safe area:** read `wx.getMenuButtonBoundingClientRect()` and keep the HUD below the capsule button in the top-right corner.
- **Storage:** `wx.getStorageSync` / `wx.setStorageSync` for best score and settings (same keys as the web game).
- **Audio:** `wx.createWebAudioContext()` when available; stay silent when it is not.
- **Images:** `wx.createImage()` with files under `wechat-minigame/images/` (or a subpackage folder), compressed as in Package size; draw simple shapes in code instead of shipping them as images.
- **Same game:** keep rules, numbers, colors, copy and win/lose/restart exactly as in the web game.
- **Errors:** catch errors in the main loop and draw a friendly restart-error screen (in the game's target language) instead of a blank screen.

## Smoke test (required)

`wechat-minigame/mock-wx-test.js` builds a minimal `wx` stub in Node (a fake 2D context recording draw calls, triggerable touch handlers, and in-memory storage), loads `game.js`, simulates start and three taps, and asserts: no exception, score or state changed, and storage was written. Run `node wechat-minigame/mock-wx-test.js`; the port is complete only when it passes.

When it passes, write `wechat-minigame/port-report.json` last: `{"smokeTest":"passed","runId":"<run id from the request, if given>","output":"<the test's last output line>","files":[{"path":"game.js","bytes":12345},{"path":"game.json","bytes":678}]}`. Include exact byte sizes for every ported code and config file exercised by the smoke test (e.g., `game.js`, `game.json`, and any required helper modules)—only files listed in `files` are freshness-checked before preview/upload, while unlisted files are not verified for post-test edits. Never write it before the test passes.

Writing files strictly under `wechat-minigame/` preserves the web game's existing `ready` or `published` lifecycle status without hiding the web preview. Never set status to `building` during a port; only restore `ready` status if you also edited web-game files outside `wechat-minigame/` and re-verified them.

## Review copy & manual WeChat handoff

After the smoke test and size check pass, deliver grounded review copy and a concise manual checklist for the user:

1. **Grounded review copy** (in the user's language, strictly matching actual game files): a one-line intro (`≤ 30` characters), a short gameplay summary, version notes, and a content self-check (login, payment, UGC, external links).
2. **WeChat Mini Program Console** (`https://mp.weixin.qq.com/`, Mini Program console rather than Official Account console):
   - Register a **Mini Program → Games** account (account type and category are permanent) if needed, then copy the **AppID** (`wx` + 16 hex chars) from **Management → Development management → Development settings**.
   - If using CI/Desktop Studio upload instead of DevTools, generate and download the upload key locally (never paste it into chat) and add the machine's egress IP under **IP allowlist**.
3. **WeChat DevTools preview & upload:** Export/download `wechat-minigame/`, import it into **WeChat DevTools** with the real AppID, scan the preview QR on a real phone, upload a development version, set it as the **Trial version**, and add testers under **Member management → Testers**.
4. **Public launch (optional):** Add the matching **Games** service category (**Settings → Basic settings → Service category**), submit the trial version for review (**Version management → Submit for review**), complete **Mini Program filing** (ID card + WeChat face verification; can run in parallel with review), and click **Release** after both pass.

## Report

End with three short lines: written files and byte sizes (main package and total vs. 4 MB / 30 MB), smoke-test output, and what still needs real-device verification (touch feel, audio, safe area on notched phones).

The reference port of Moon Stack followed these exact rules.
