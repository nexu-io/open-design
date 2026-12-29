# CrazyGames Publishing & SDK v3 Guide

Use this reference when preparing, adapting, validating, or packaging an OpenGame HTML5 project for **CrazyGames** (`developer.crazygames.com`), covering both **Basic Launch** (SDK-free soft launch) and **Full Launch** (CrazyGames SDK v3 monetization).

Official documentation (verified 2026-12-02):

- Technical requirements & upload limits: <https://docs.crazygames.com/requirements/technical/>
- Launch stages (Basic vs Full Launch): <https://docs.crazygames.com/publishing/launch-stages/>
- HTML5 SDK v3 guide: <https://docs.crazygames.com/sdk/html5-v3/>
- QA Preview Tool: <https://www.crazygames.com/preview>
- Developer Portal: <https://developer.crazygames.com/>

## Basic Launch vs Full Launch

| Dimension | Basic Launch (Mandatory First Stage) | Full Launch (Monetized Global Release) |
| --- | --- | --- |
| Purpose | 7–21 day soft launch test (auto-completes after ≥7 days and 500+ plays) | Permanent global catalog release after CrazyGames QA approval |
| CrazyGames SDK v3 | **Not required** (default fast path for brand-new titles) | **Mandatory** (`init`, lifecycle hooks, settings mute sync, video ads) |
| Monetization | **`Ads are not allowed in basic launch`** (zero SDK ad hooks, external ads, or external logins) | Midgame & rewarded video ads enabled (optional IAP via Xsolla) |
| Max build size | **≤ 50 MB** (pure HTML5 unzipped folder, no SDK) | **≤ 250 MB** total on CrazyGames (initial download **≤ 50 MB**, **≤ 20 MB** for mobile homepage); Studio `/export` caps single exports at **64 MiB** |
| Max file count | **≤ 1,500 files** | **≤ 1,500 files** |

**Official 2-Stage Launch Rule (Basic Launch FIRST for every new game):** CrazyGames requires every brand-new title to pass **Basic Launch** first (7–21 day soft launch test; no SDK required, **`Ads are not allowed in basic launch`**, pure HTML5 unzipped folder `≤ 50 MB`, zero external ads and zero external logins). Only add `crazygames-sdk-v3.js` + `requestAd('midgame' | 'rewarded')` when the user explicitly asks for **Full Launch / SDK v3 monetization** (or clicks an SDK v3 assist button) or is upgrading a game that has already graduated from Basic Launch. When the user picks CrazyGames on a brand-new title without explicitly asking for ads or Full Launch, default to the fast **Basic Launch** path: export a clean SDK-free, ad-free HTML5 build (`≤ 50 MB`) and upload the unzipped folder via `input[webkitdirectory]` without adding SDK ad hooks that could conflict with Basic Launch.

## Technical & Package Requirements

1. **Root `index.html` layout:** Place `index.html` directly at the unzipped build/archive root (not wrapped inside a top-level subdirectory).
2. **Relative paths only:** All HTML, CSS, JS, JSON, image, audio, and 3D asset references must resolve cleanly inside the unzipped root (`./_shared-assets/...`, `./assets/...`). Never leave leading-slash host paths (`/assets/...`) or Studio URLs (`/motion-api/assets/...`, `/motion-api/games/.../play/...`, `localhost`, `127.0.0.1`).
3. **Build from `/export`, never raw files (64 MiB Studio export cap vs 250 MB CrazyGames ceiling):** Studio's CrazyGames package builder (and manual CLI packaging) must fetch `/motion-api/games/:id/export` so workspace library media are bundled under `_shared-assets/` and Studio URLs are rewritten automatically. Studio's `/export` endpoint caps single bundles at **64 MiB** (returning HTTP `413` above 64 MiB even though CrazyGames Full Launch accepts up to 250 MB total with `≤ 50 MB` initial download); on `413`, compress large images, audio, or 3D models non-destructively to stay within 64 MiB, or package the project directory externally if a Full Launch build genuinely needs 64–250 MB. Remove export-injected local-run helpers (`serve.mjs`, `Start-Mac.command`, `Start-Windows.bat`, `PLAY-README.txt`) unless the game itself ships a file at that path in `/files`, and exclude Studio metadata (`game.json`, `publish/`, `design/`, `trailer/`, `wechat-minigame/`, `assets/playtests/`).
4. **No competing portal links, external ads/logins, or broken offline behavior:** Remove outbound links/logos pointing to other web portals, remove third-party ad scripts and external logins, avoid blocking alerts (`alert`/`confirm`/`prompt`), and ensure audio starts only after a player gesture.

## Official Store Cover Images & Preview Videos (Step 3 Details)

Keep every Step 3 store-media spec inline here so zero `webSearch` calls are needed:

- **3 Mandatory Cover Images:**
  - **Landscape (`16:9`):** **`1920 × 1080`**
  - **Portrait (`2:3`):** **`800 × 1200`**
  - **Square (`1:1`):** **`800 × 800`**
- **2 Preview Videos** (Landscape `16:9` 1080p + Portrait `2:3` 1080p):
  - **Duration:** **`15–20 seconds` max** (clips longer than 20 s get auto-trimmed by CrazyGames).
  - **File size:** **`≤ 50 MB`** each.
  - **Composition & audio rules:** **muted / zero audio track**, no black bars, no default mouse cursor, no promotional text like `"Play Now"`, and an opening frame matching the static cover image for a seamless hover-to-play transition.

## CrazyGames SDK v3 Integration Recipe (Full Launch Only)

Apply this recipe **only** when the user explicitly requests **Full Launch / SDK v3 monetization** (or clicked an SDK v3 assist button, or is upgrading a game that already passed Basic Launch). Skip SDK ad hooks for brand-new Basic Launch submissions.

Add the official v3 SDK script inside `<head>` of `index.html` (before game boot modules):

```html
<script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>
```

Notice SDK v3 method updates compared to legacy v2:

- Use `window.CrazyGames.SDK.game.loadingStart()` and `loadingStop()` (legacy `sdkGameLoadingStart` / `sdkGameLoadingStop` are retired).
- `await window.CrazyGames.SDK.init()` is asynchronous and **must resolve** before calling any SDK module.
- `window.CrazyGames.SDK.ad.requestAd(type, callbacks)` uses callback objects (`{ adStarted, adFinished, adError }`) rather than returning a Promise.
- Respect `window.CrazyGames.SDK.environment` (`'crazygames'`, `'local'`, `'disabled'`). When running inside OpenGame Studio preview or under `'disabled'`, wrap SDK calls defensively so the game stays playable without throwing.

### Copy-Paste Ready Wrapper (`cgSdk.js`)

Create a self-contained helper module and connect it to the game's audio mixer, pause state, and ad triggers:

```js
// cgSdk.js — Defensive CrazyGames HTML5 SDK v3 bridge
let initialized = false;
let platformMuted = false;
let userMuted = false;
let onAudioState = () => {};
let onPauseState = () => {};

function syncMute() {
  onAudioState(platformMuted || userMuted);
}

export function setUserMuted(muted) {
  userMuted = Boolean(muted);
  syncMute();
}

export function isEffectiveMuted() {
  return platformMuted || userMuted;
}

export function isPlatformMuteForced() {
  return platformMuted;
}

function getSdk() {
  return window.CrazyGames?.SDK ?? null;
}

function isSdkUsable() {
  const sdk = getSdk();
  return Boolean(sdk && initialized && sdk.environment !== 'disabled');
}

export async function initCrazyGames({ setMuted, setPaused } = {}) {
  if (typeof setMuted === 'function') onAudioState = setMuted;
  if (typeof setPaused === 'function') onPauseState = setPaused;

  const sdk = getSdk();
  if (!sdk || sdk.environment === 'disabled') {
    syncMute();
    return false;
  }
  try {
    await sdk.init();
    initialized = true;
    platformMuted = Boolean(sdk.game?.settings?.muteAudio);
    syncMute();
    sdk.game?.addSettingsChangeListener?.((next) => {
      platformMuted = Boolean(next?.muteAudio);
      syncMute();
    });
    return true;
  } catch {
    initialized = false;
    syncMute();
    return false;
  }
}

export function notifyLoadingStart() {
  if (!isSdkUsable()) return;
  try { getSdk().game.loadingStart(); } catch {}
}

export function notifyLoadingStop() {
  if (!isSdkUsable()) return;
  try { getSdk().game.loadingStop(); } catch {}
}

export function notifyGameplayStart() {
  if (!isSdkUsable()) return;
  try { getSdk().game.gameplayStart(); } catch {}
}

export function notifyGameplayStop() {
  if (!isSdkUsable()) return;
  try { getSdk().game.gameplayStop(); } catch {}
}

export function triggerHappyTime() {
  if (!isSdkUsable()) return;
  try { getSdk().game.happytime(); } catch {}
}

export async function checkAdblock() {
  if (!isSdkUsable()) return false;
  try {
    return Boolean(await getSdk().ad.hasAdblock());
  } catch {
    return false;
  }
}

export function showMidgameAd(onDone) {
  const sdk = getSdk();
  if (!isSdkUsable() || typeof sdk?.ad?.requestAd !== 'function') {
    onDone?.();
    return;
  }
  let finished = false;
  const resume = () => {
    if (finished) return;
    finished = true;
    onPauseState(false);
    syncMute();
    onDone?.();
  };
  try {
    sdk.ad.requestAd('midgame', {
      adStarted: () => {
        onPauseState(true);
        onAudioState(true);
      },
      adFinished: resume,
      adError: resume,
    });
  } catch {
    resume();
  }
}

export function showRewardedAd({ onReward, onUnavailable } = {}) {
  const sdk = getSdk();
  if (!isSdkUsable() || typeof sdk?.ad?.requestAd !== 'function') {
    onUnavailable?.('sdk_disabled');
    return;
  }
  let settled = false;
  const finish = (rewarded, reason) => {
    if (settled) return;
    settled = true;
    onPauseState(false);
    syncMute();
    if (rewarded) onReward?.();
    else onUnavailable?.(reason ?? 'ad_error');
  };
  try {
    sdk.ad.requestAd('rewarded', {
      adStarted: () => {
        onPauseState(true);
        onAudioState(true);
      },
      adFinished: () => finish(true),
      adError: (_err, data) => finish(false, data?.reason ?? 'unfilled'),
    });
  } catch {
    finish(false, 'exception');
  }
}
```

### Mandatory Lifecycle & QA Redlines

- **Mute priority:** `platformMuted` (`SDK.game.settings.muteAudio`) always overrides the game's internal sound toggle. If the portal sets `muteAudio = true`, the game stays silent even if the player taps an in-game unmute button.
- **Pause & silence during ads:** Inside `adStarted`, pause both game simulation/timers and all Web Audio / `<audio>` channels immediately; restore inside both `adFinished` and `adError`.
- **AdBlock graceful degradation:** Never lock gameplay, show blocking modals, or throw uncaught rejections when `hasAdblock()` is `true` or `requestAd` triggers `adError` (`reason: "unfilled"`). Rewarded ad buttons should fail softly (e.g., show a brief toast that ads are currently unavailable) while core gameplay continues.
- **Accurate `gameplayStart` / `gameplayStop`:** Fire `gameplayStart()` only when interactive play actually starts or resumes (not on splash logos or main menus), and fire `gameplayStop()` on pause, menus, level end screens, and game over. Keep `happytime()` reserved for major wins or high scores.

## Live Developer Portal Submission & QA Checklist (`developer.crazygames.com/submit`)

Live-verified portal rules (tested directly on `developer.crazygames.com/submit`, `www.crazygames.com/preview/...&qaTool=true`, and `developer.crazygames.com/qa-continue/...`):

1. **`Before you submit` 6-checkbox checklist gate:** Whenever the user opens `developer.crazygames.com/submit`, summarize the 6 checklist items concisely against the verified build — (a) Desktop Chrome, English copy, and clear onboarding verified ready; (b) mobile layout verified (or choose Desktop-only if keyboard-bound); (c) user confirms external playtester feedback & 100% original/licensed IP — so they can check the boxes immediately.
2. **CRITICAL — `/submit` REJECTS `.zip` archives; upload an UNZIPPED FOLDER:** `developer.crazygames.com/submit` explicitly blocks `.zip` uploads (*"Uploading compressed files is not supported, please drag and drop your files directly to the upload area"*). Instruct the user to unzip `<slug>-crazygames.zip` into a clean folder (`index.html` directly at folder root + `_shared-assets/` etc., zero offline launchers) and drag/drop or select that **unzipped folder** in the portal upload area.
3. **CRITICAL — Select `Game engine* = HTML5` BEFORE radios & checkboxes:** On `/submit`, enter `Game name*` (`≤ 35` chars matching the in-game title) and pick **`HTML5`** in the `Game engine*` dropdown **first** — switching `Game engine*` resets every lower radio and checkbox! Only after `HTML5` is active, set the save-progress radio (`NOTNEEDED` / `SDKPS` / `LOCALSTORAGE`) and checkboxes (`Mobile support`, `CrazyGames SDK mute`).
4. **Step 2 QA (`www.crazygames.com/preview/...&qaTool=true`), `QA Results`, and Step 3/4 Details → Finalize:**
   - Click `Preview` to launch Step 2 QA (`Basic Implementation` runs first for new submissions; query flags `?useLocalSdk=true` and `?muteAudio=true` remain useful during local QA at `https://www.crazygames.com/preview`).
   - Inside the QA preview page, click Play briefly so CrazyGames automatically flips **`First gameplay start`** to `Yes (automatic)` alongside **`Initial download size <50MB`** (`Yes (automatic)`), then click **`Continue`**.
   - **Hard Safety Boundaries:** Never request passwords, SMS codes, cookies, or tokens; never claim unverified portal actions; and always leave QA Results legal attestation (`I confirm that these results are correct...`), PEGI/developer terms checkboxes, and **`Submit for review`** / **`Submit for approval`** exclusively to the user.

## Agent Execution Workflow

When the user asks to integrate CrazyGames SDK v3, adapt packaging checks, or prepare a CrazyGames submission:

1. **Inspect & default to Basic Launch for brand-new titles:** Call `openmotion_game_get` and `openmotion_game_read_file` on `index.html` and JS entries. For a brand-new title where the user did not explicitly request ads or Full Launch (and did not click an SDK v3 assist button), default to the fast **Basic Launch** path: clean SDK-free, ad-free HTML5 build (`≤ 50 MB`, zero external ads or external logins; skip unnecessary SDK ad hooks since `Ads are not allowed in basic launch`). Wire `crazygames-sdk-v3.js` + defensive `cgSdk.js` **only** when the user explicitly requests **Full Launch / SDK v3 monetization**, clicked the SDK v3 assist button, or is upgrading a game that already passed Basic Launch. Keep `/motion-api/assets/.../media` literals intact, fix any leading-slash `/assets/...` paths to `./...`, run `openmotion_game_validate` + `openmotion_game_playtest`, update English metadata via `openmotion_game_update_meta`, and restore status via `openmotion_game_set_status("ready")`.
2. **Verify export constraints (64 MiB Studio export cap vs 250 MB CrazyGames ceiling):** Studio builds `<slug>-crazygames.zip` from `/motion-api/games/<gameId>/export` via HTTP **`GET`** (never `HEAD` / raw `/files`). Studio `/export` caps single exports at 64 MiB and returns `413` above that even though CrazyGames Full Launch accepts up to 250 MB externally — on `413`, compress media non-destructively or instruct the user how to package externally. Keep root `index.html`, `≤ 1,500` files, `≤ 50 MB` Basic (`≤ 50 MB` initial download for Full Launch), and zero offline launchers or Studio metadata folders.
3. **Deliver grounded English submission kit & clear portal steps:** Output concise, verified English copy (`Title ≤ 35 chars`, `Description`, `Tags`, `Controls`), Step 3 store media specs (`1920 × 1080` 16:9, `800 × 1200` 2:3, `800 × 800` 1:1 covers; muted 15–20 s `≤ 50 MB` 1080p landscape + portrait preview videos with zero audio track, no black bars/cursor/`"Play Now"`, opening frame matching static cover), the 3-line `"Before you submit"` 6-checkbox guide, and the exact upload reminders (unzip `<slug>-crazygames.zip` before uploading, select `Game engine = HTML5` before radios/checkboxes, click Play in Step 2 QA preview, then review `QA Results` and submit personally). Never fabricate unverified portal actions.
