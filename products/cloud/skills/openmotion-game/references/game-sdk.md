# OpenDesign Game SDK (`@opendesignai/game-sdk` / `window.OpenDesignGameSDK`)

Integrate channel-agnostic lifecycle hooks, in-game ads (rewarded video, interstitial, banner), cross-platform storage, device safe-area/haptics, sharing, native-style UI feedback, and score reporting through **`@opendesignai/game-sdk`** (npm package) or **`window.OpenDesignGameSDK`** / **`GameGlobal.OpenDesignGameSDK`** (injected global) without coupling game source to any specific ad network or host portal.

## 1. Scope & Hard Rules

- **Regular games only (`playableAd: false`)**: Use this guide when building or monetizing a standalone game (saves, progression, optional ads, or portal/mini-game publishing). Buy-side 30–60 s playable ad creatives must **not** call `OpenDesignGameSDK.ads`.
- **Two authoring surfaces, one runtime contract (Host-First)**:
  - **Studio zero-build H5 games**: Call `window.OpenDesignGameSDK` via optional chaining (`?.`). Studio Preview, Playgama export, SUD OpenPaaS export, Douyin MiniGame export (`douyin_minigame`), WeChat MiniGame `preview`/`upload` (when `wechat-minigame/game.js` calls `require('./opengame-minigame-bridge.js')`), and Online Share auto-inject/generate the bridge (mirrored onto legacy aliases `OpenGameSDK`, `GameBridge`, `OpenGamePlaygama`).
  - **Standalone bundler / engine / MiniGame / QuickGame projects** (Vite, Cocos Creator 2.x/3.x, LayaAir 2.x/3.x, WeChat/Douyin/QQ/Kuaishou/Bilibili/Xiaohongshu/Alipay/Baidu MiniGames, OPPO/VIVO/Xiaomi/Huawei QuickGames): Install **`npm install @opendesignai/game-sdk`** and import `{ sdk, getOrCreateGameBridge }` from `'@opendesignai/game-sdk'`. It reuses any pre-injected host bridge (Host-First) and otherwise auto-detects the runtime driver (`GameGlobal` supported, zero DOM required). For Cocos/Laya 3.x, bind lifecycle/audio with `@opendesignai/game-sdk/cocos` (`bindCocosEngine`) or `@opendesignai/game-sdk/laya` (`bindLayaEngine`); for Cocos/Laya 2.x without ESM, drop in `node_modules/@opendesignai/game-sdk/dist/umd/opengame-sdk.min.js`.
- **No direct channel SDK calls (`AD001`)**: Never call platform SDKs directly in game source (`bridge.advertisement.*`, `playgamaBridge.advertisement.*`, `wx.createRewardedVideoAd`, `tt.*`, `sud.createRewardedVideoAd`, `my.*`, `qq.*`, `ks.*`, `bl.*`, `xhs.*`, `swan.*`, `qg.createRewardedVideoAd`, `hbs.createRewardedVideoAd`, `Adsgram.init`, `PokiSDK.*`, `CrazyGames.SDK.ad.requestAd`, `YaGames.init`, `ysdk.adv.*`, `ytgame.ads.*`, `adBreak`, `invokeApplixirVideoUnit`, `show_<zoneId>()`).
- **No external ad scripts in source `index.html` (`AD001`)**: Never add `<script src>` tags for `bridge.playgama.com`, `adsgram.ai`, `libtl.com`, `poki.com`, `crazygames.com`, `googlesyndication.com`, `applixir.com`, `gamemonetize.com`, `gamedistribution.com`, `games.s3.yandex.net`, or `yandex.ru`. OpenGame injects `MockAdapter` in Studio preview and the Playgama Bridge automatically on `format: "playgama"` export.
- **Double-file isolation**: Public `game.json` declares semantic ad placements only (`id`, `kind`, `label`, and optional `minIntervalSec` for `interstitial`). Never place channel names, AppIDs, `adUnitId`, `blockId`, or `zoneId` inside `game.json` or game source; channel bindings stay strictly in `publish/ads-config.json` (excluded from remix/export).
- **Never rejects; gate rewards on `res.rewarded === true` (`AD002`)**: `ads.showRewarded()`, `ads.showInterstitial()`, and `ads.showBanner()` always resolve to `{ ok, rewarded, status, provider, code?, message? }` (`status`: `'rewarded' | 'completed' | 'dismissed' | 'unavailable' | 'cooldown' | 'busy' | 'error'`). Grant rewards strictly when `res.rewarded === true`, guarded by an `adInFlight` lock and a `roundId` token so stale async responses never affect a new round.

## 2. Two-Tier Integration & Runtime Availability

Separate **authoring** (semantic `window.OpenDesignGameSDK` calls in source) from **distribution** (channel bridge injection or bundling at export time). Automatic runtime injection is implemented for **Studio local preview**, **Playgama export (`format: "playgama"`)**, **SUD OpenPaaS export (`format: "openpaas"`)**, **Douyin MiniGame export (`format: "douyin_minigame"`)**, **WeChat MiniGame `preview`/`upload`** (opt-in via `require('./opengame-minigame-bridge.js')`), and **OpenDesign Online Share (`web_publish`, silent Web Fallback SDK)**.

| Tier | When to wire | Modules & calls |
|---|---|---|
| **Tier 1 — Lightweight baseline** | Recommended for regular games targeting web portals, mini-games, or persistent play | `init?.()`, `lifecycle` (`firstFrameReady`, `ready`, `gameplayStart`, `gameplayStop`), `storage` (`get`, `set`, `remove`, `clear`, `getJson`, `setJson`), `device?.getViewport?.()` safe-area & capsule check |
| **Tier 2 — On-demand features** | Add when monetization, social sharing, haptics, or platform audio/pause hooks are needed | `ads` (`showRewarded`, `showInterstitial`, `showBanner`, `hideBanner`, `isAvailable`, `trackButtonShown`, `setPauseHandler`, `onEvent`), `platform` (`onAudioChange`, `onPauseChange`, `isAudioEnabled`, `isPaused`, `id`, `language`), `share` (`canShare`, `share`), `ui` (`showToast`, `showModal`), `device.vibrate('light' \| 'medium' \| 'heavy')`, `engagement` (`submitScore`, `celebrate`) |

**Environment availability (why optional chaining + fallbacks matter):**

- **Studio local preview (auto-injected)**: `injectGameAdsMockHtml` injects `init()`, `ads` (locked offline to `MockAdapter`), `storage` (`og_preview:<gameId>:` namespaced `localStorage` + in-memory fallback), `lifecycle` (`firstFrameReady`, `setLoadingProgress`, `isReadySent`, `ready`, `gameplayStart`, `gameplayStop`, `level*`), `platform` (`onAudioChange`, `onPauseChange`, `id`, `language`, `isAudioEnabled`, `isPaused`), and standard web modules (`device`, `share`, `ui`, `engagement`).
- **Playgama export (`format: "playgama"`, auto-injected)**: `injectPlaygamaBridgeHtml` injects Playgama Bridge CDN, `./playgama-opengame-bridge.js`, and `./playgama-bridge-config.json` (passing through the minimum declared interstitial `minIntervalSec`, defaulting to `60`, and stripping external `og:image`/`twitter:image` meta tags). Provides `init()`, `lifecycle`, `ads`, `storage` (with automatic local/journal fallback if host storage rejects), `platform`, detached `new Audio()` muting via shared `AudioGuard`, and standard `device`/`share`/`ui`/`engagement` modules.
- **SUD OpenPaaS export (`format: "openpaas"`, auto-injected)**: `injectOpenPaaSBridgeHtml` / `openpaas-ads-bridge.js` emits an ES5 Runtime 3 bridge exposing `init()`, `platform`, `ads`, `lifecycle`, `storage`, `device`, `share`, `ui`, and `engagement` backed by `sud.*`.
- **OpenDesign Online Share (`web_publish`, auto-injected silent Web Fallback)**: For non-`playableAd` game bundles, `buildPublishBundle({ injectWebSdk: true })` injects `<script data-om-game-sdk-fallback="1">` (`injectWebFallbackSdkHtml`) providing default web implementations for `init()`, `platform` (wired to `visibilitychange` + `AudioGuard`), `lifecycle`, `storage` (`og:<gameId>:` prefix), `device`, `share`, `ui`, and `engagement`, while silently disabling monetization (`ads.isAvailable() === false`, `showRewarded` / `showInterstitial` / `showBanner` resolve `{ ok: false, rewarded: false, status: 'unavailable', provider: 'web', code: 'AD_PLATFORM_UNSUPPORTED' }` with zero UI modals or network calls). Sandboxed snapshot iframes without `allow-same-origin` (such as `amr-api.open-design.ai` share snapshots) automatically degrade `storage` to in-memory without throwing. It never overwrites an existing host bridge (`playgama`, preview `mock`, `openpaas`, or any non-`'web'` `ads` provider).
- **Douyin MiniGame export (`format: "douyin_minigame"`, auto-injected)**: `exportPlayableBundle` injects `<script src="./opengame-minigame-bridge.js">` into `index.html`, bundles ES5-safe `opengame-minigame-bridge.js` backed by `tt.*` (with `GameGlobal` + DOM dual-mount, `1004`/`120002` no-fill backoff, single-use interstitial cleanup, load/show timeouts, and contract-conformant `AdEvent`s), and emits `publish/ads-config.json` (`{ version: 1, platform, placements, defaults }`) while respecting the 8 MB zip cap.
- **WeChat MiniGame `preview`/`upload` (opt-in auto-generated bridge)**: When `wechat-minigame/game.js` calls `require('./opengame-minigame-bridge.js')` (or `'./opengame-minigame-bridge'`), `WechatMinigame` regenerates and overwrites `wechat-minigame/opengame-minigame-bridge.js` on every `preview`/`upload` backed by `wx.*` and ad unit IDs supplied via `preview`/`upload` parameters (`rewardedUnitId`, `interstitialUnitId`, `bannerUnitId`, `adUnits`) or persisted in `publish/ads-config.json`. Minimal ports that do not `require` it are left untouched.
- **Other Chinese MiniGames & QuickGames (npm / UMD self-bundled)**: Projects targeting QQ/Kuaishou/Bilibili/Xiaohongshu/Alipay/Baidu MiniGames or OPPO/VIVO/Xiaomi/Huawei QuickGames (`qg`/`hbs`) can install `@opendesignai/game-sdk` (or copy `dist/umd/opengame-sdk.min.js`), which runs natively in pure `GameGlobal` runtimes without `window`/`document` and mounts `GameGlobal.OpenDesignGameSDK`.

### Optional npm / Engine Quickstart (Vite, Cocos 3.x, Laya 3.x)

```ts
// Web / Vite / MiniGame / QuickGame (Host-First: reuses Playgama/Mock/OpenPaaS if host-injected)
import { sdk } from '@opendesignai/game-sdk';
await sdk.init();
sdk.lifecycle.ready();

// Cocos Creator 3.x — wire pause/mute automatically (satisfies SDK002)
import { getOrCreateGameBridge } from '@opendesignai/game-sdk';
import { bindCocosEngine } from '@opendesignai/game-sdk/cocos';
const bridge = getOrCreateGameBridge();
bindCocosEngine(bridge, { director, game, setMuted: (muted) => setBgmMuted(muted) });

// LayaAir 3.x — wire timer.scale & SoundManager.muted automatically (satisfies SDK002)
import { bindLayaEngine } from '@opendesignai/game-sdk/laya';
bindLayaEngine(bridge, { Laya });
```

External projects can also run the standalone linter CLI (`npx @opendesignai/game-sdk check <dir> --target portal`) and test all 3 ad branches offline via `@opendesignai/game-sdk/mock`.

## 3. Declare Ad Placements in `game.json` First

Before calling `showRewarded`, `showInterstitial`, or `showBanner`, register every semantic placement via `opendesign_project_write` (validated by `shared/game-sdk/schema.ts`). Pass `ads` inside `params` in Kernel v2:

```json
{
  "action": "update_meta",
  "studio": "game",
  "projectId": "<projectId>",
  "params": {
    "ads": {
      "placements": [
        { "id": "revive", "kind": "rewarded", "label": "Continue run after defeat" },
        { "id": "double_coins", "kind": "rewarded", "label": "Double stage coins" },
        { "id": "level_clear", "kind": "interstitial", "label": "Interstitial between levels", "minIntervalSec": 90 }
      ]
    }
  }
}
```

Placement constraints:

- Up to **32** entries; allowed keys per entry are strictly `id`, `kind`, `label`, and optional `minIntervalSec`.
- `id`: unique, matches `^[a-z][a-z0-9_-]{0,47}$`, and must not resemble a channel unit ID or AppID (`adunit-*`, `ca-pub-*`, `ca-app-pub-*`, `int-<digits>`, `wx<16 hex>`, `tt<16 hex>`).
- `kind`: `'rewarded' | 'interstitial' | 'banner'`, matching `showRewarded` / `showInterstitial` / `showBanner`.
- `label`: non-empty string, `<= 80` characters, free of real ad unit IDs or AppIDs.
- `minIntervalSec`: allowed **only** on `interstitial` placements; integer `0..3600`.
- Pass `params: { ads: null }` only when explicitly removing all ad placements from a game.

## 4. Standard Integration Pattern

```js
const getSdk = () => window.OpenDesignGameSDK;

let roundId = 0;
let adInFlight = false;

async function initSdk() {
  const sdk = getSdk();
  try {
    await sdk?.init?.();
  } catch (_) {
    // Keep game playable even if an optional host init fails.
  }

  // Subscribe to host audio/pause events when exposed (e.g. Playgama export).
  sdk?.platform?.onAudioChange?.((enabled) => setGameMuted(!enabled));
  sdk?.platform?.onPauseChange?.((paused) => (paused ? pauseLoopAndTimers() : resumeLoopAndTimers()));

  // Optional central pause hook for fullscreen ads (SDK also mutes Studio AudioGuard).
  sdk?.ads?.setPauseHandler?.({
    onPause: () => pauseLoopAndTimers(),
    onResume: () => resumeLoopAndTimers(),
  });
}

// Call once after the first interactive frame renders.
function signalGameReady() {
  const lifecycle = getSdk()?.lifecycle;
  lifecycle?.firstFrameReady?.();
  lifecycle?.ready?.();
}

function startRound() {
  roundId += 1;
  getSdk()?.lifecycle?.gameplayStart?.();
}

function endRound() {
  getSdk()?.lifecycle?.gameplayStop?.();
}

// Cross-platform JSON persistence with quota-safe localStorage fallback.
async function loadSave(key, fallback) {
  const storage = getSdk()?.storage;
  if (storage?.getJson) return storage.getJson(key, fallback);
  try {
    const raw = window.localStorage?.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (_) {
    return fallback;
  }
}

async function writeSave(key, value) {
  const storage = getSdk()?.storage;
  if (storage?.setJson) return storage.setJson(key, value);
  try {
    window.localStorage?.setItem(key, JSON.stringify(value));
  } catch (_) {}
  return { ok: true, provider: 'local' };
}

// Reserve top HUD padding below safe area & mini-game host capsule when present.
function getTopHudInsetPx() {
  const vp = getSdk()?.device?.getViewport?.();
  if (!vp) return 12;
  const capsuleBottom = vp.menuButton ? vp.menuButton.bottom + 8 : 0;
  return Math.max(12, vp.safeArea?.top ?? 0, capsuleBottom);
}

// Explicit opt-in rewarded ad flow (never grant without res.rewarded === true).
async function requestRevive() {
  const ads = getSdk()?.ads;
  if (adInFlight || !ads) return false;
  adInFlight = true;
  const activeRound = roundId;
  try {
    const res = await ads.showRewarded('revive', {
      onPause: () => setInputLocked(true),
      onResume: () => setInputLocked(false),
    });
    if (res.rewarded === true && roundId === activeRound) {
      grantRevive();
      return true;
    }
    if (res.status === 'unavailable' || res.status === 'error') {
      showHint('No ad available right now');
    }
    return false;
  } finally {
    adInFlight = false;
  }
}
```

Usage guidelines:

- **Opt-in rewarded CTAs (portal moderation rule)**: Clearly tell the player an ad will play. Call `ads?.trackButtonShown?.('revive')` when showing the button, hide or disable optional ad CTAs when `ads?.isAvailable?.('revive') === false`, and **never** gate basic free restart/replay or normal progression behind rewarded ads — keep rewarded ads strictly optional enhancements (e.g. extra-life revive, bonus coins, hints) so Playgama and web-portal moderation always accept the build and players never hit a dead end when ads are unavailable.
- **Async storage hydration & persistence**: Render the first frame immediately using default in-memory state — never block boot awaiting `storage.get` / `getJson`. Guard async hydration so a late read never clobbers progress already earned during boot (for example `state.best = Math.max(state.best, savedBest)` or tracking a `dirty`/`hydrated` flag before writing back). Persist on explicit state transitions (round end, level clear, purchase, setting change) rather than relying on `beforeunload`, which mobile webviews and sandboxed iframes frequently skip.
- **Interstitials**: Call `await ads?.showInterstitial?.('level_clear')` strictly at natural breaks (level clear, before Play Again), never mid-action. Let `minIntervalSec` govern cooldown (`status: 'cooldown'`).
- **Banners**: Place semantic placement first and options second — `await ads?.showBanner?.('bottom_bar', { position: 'bottom' })` — only in non-interactive menu/HUD margins, and dismiss with `ads?.hideBanner?.('bottom_bar')` before active play if it encroaches on controls.
- **Haptics, share & UI**: Guard optional calls (`sdk?.device?.vibrate?.('light')`, `await sdk?.share?.share?.({ title, text })`, `await sdk?.ui?.showToast?.({ title, icon: 'none', durationMs: 2000 })`, `await sdk?.ui?.showModal?.({ title, content, showCancel: true })`, `await sdk?.engagement?.submitScore?.(bestScore)`).

## 5. Validate & Self-Heal (`AD001–AD004`, `SDK001–SDK002`)

Run `opendesign_verify(studio="game", projectId, verifier="validate")` immediately after wiring SDK/ad calls and resolve every diagnostic before marking the game ready:

| Code | Severity | Meaning & Fix |
|---|---|---|
| `AD001` | `error` | Direct platform ad SDK call or forbidden external ad `<script src>` found -> remove it and route through `window.OpenDesignGameSDK.ads`. |
| `AD002` | `error` | `showRewarded()` result does not guard a branch with `.rewarded` -> await the result and grant rewards strictly inside `if (res.rewarded === true)`. |
| `AD003` | `error` | Placement ID is empty, missing from `game.json` `ads.placements`, invalid, or its declared `kind` mismatches the called method -> update `params: { ads: { placements } }` via `opendesign_project_write(action="update_meta", studio="game", ...)`. |
| `AD004` | `warning` (`error` for `portal` target) | Missing paired `OpenDesignGameSDK.lifecycle.gameplayStart()` / `gameplayStop()` (plus `ready()` on portal validation) -> call `ready()` once after boot and pair `gameplayStart()` / `gameplayStop()` around active rounds. |
| `SDK001` | `warning` | Direct `localStorage` usage (`getItem`/`setItem`/`removeItem`/`clear`) in a regular game without `OpenDesignGameSDK.storage` as primary -> migrate to async `window.OpenDesignGameSDK?.storage?.getJson` / `setJson` (keeping `try/catch` `localStorage` strictly as a fallback alongside SDK storage). |
| `SDK002` | `warning` | Game calls `OpenDesignGameSDK.ads` without subscribing to `platform.onAudioChange` or `platform.onPauseChange` -> subscribe to both hooks so host mute/pause events silence loops and audio (including detached `new Audio()` instances). |

## 6. Mandatory 3-Branch Self-Test in Local Preview

Studio local preview locks `OpenDesignGameSDK.ads` to `MockAdapter` with zero external network calls:

- **Human preview**: Opens an opaque 3-second simulated ad modal (`Claim Reward & Continue`, `Close Early`, `Simulate No Fill`).
- **Automated browsers (`navigator.webdriver === true`)**: Without an explicit `?adsMock=` query parameter, defaults to `rewarded` with `0ms` delay so headless playtests do not stall on a modal.
- **URL overrides**: `?adsMock=interactive|rewarded|dismissed|unavailable|error&adsMockDelay=<0..10000>`.
- **Programmatic test controller (`window.__OM_ADS_TEST__`)**: `setMode(mode)`, `getMode()`, `setDelayMs(ms)`, `setNextResult({ status, rewarded?, ok?, code? }, placement?)`, `clearNextResults()`, `setAudioEnabled(enabled)`, `setPaused(paused)`, `getHistory()`, `getLifecycle()`, `reset()`.

When a game wires rewarded ads, cover all three branches inside `window.__omGame.runSelfTests()` (or scripted `opendesign_verify(studio="game", projectId, verifier="playtest")`):

1. **`rewarded`**: `res.rewarded === true` grants the reward exactly once, pauses/resumes cleanly, and leaves input responsive.
2. **`dismissed`**: `res.rewarded === false` grants zero reward, clears `adInFlight`, and keeps menus/replay usable.
3. **`unavailable`**: `res.status === 'unavailable'` never throws or soft-locks progression and leaves normal play/restart working.

```js
async function testRewardedBranches(triggerRevive, getLives) {
  const ctrl = window.__OM_ADS_TEST__;
  if (!ctrl) return { skipped: true };
  ctrl.setDelayMs(0);
  try {
    ctrl.setNextResult({ status: 'rewarded', rewarded: true, ok: true }, 'revive');
    const beforeGrant = getLives();
    await triggerRevive();
    if (getLives() !== beforeGrant + 1) throw new Error('Expected revive grant on rewarded');

    ctrl.setNextResult({ status: 'dismissed', rewarded: false, ok: false }, 'revive');
    const beforeDismiss = getLives();
    await triggerRevive();
    if (getLives() !== beforeDismiss) throw new Error('Must not grant on dismissed');

    ctrl.setNextResult({ status: 'unavailable', rewarded: false, ok: false }, 'revive');
    const beforeUnavail = getLives();
    await triggerRevive();
    if (getLives() !== beforeUnavail) throw new Error('Must not grant on unavailable');

    return { ok: true, calls: ctrl.getHistory().length };
  } finally {
    ctrl.reset();
  }
}
```

## 7. Current Runtime Injection Support

Automatic `window.OpenDesignGameSDK` injection varies by distribution target:

| Target | Auto-injected today? | Runtime behavior & packaging note |
|---|---|---|
| **Studio local preview** | **Yes** (`injectGameAdsMockHtml`) | Locks `ads` to offline `MockAdapter`, plus `init`, `platform`, `storage` (`og_preview:<gameId>:`), `lifecycle` (incl. `level*` & `setLoadingProgress`), `device`, `share`, `ui`, `engagement`; supports modal QA, `?adsMock=`, and `window.__OM_ADS_TEST__` (`setAudioEnabled`/`setPaused`) |
| **Playgama (`format: "playgama"`)** | **Yes** (`injectPlaygamaBridgeHtml`) | Injects Playgama Bridge v2 CDN + `playgama-opengame-bridge.js` + `playgama-bridge-config.json` (`init`, `lifecycle`, `ads`, `storage` with rejection fallback, `platform`, `device`, `share`, `ui`, `engagement`, shared `AudioGuard` covering detached `new Audio()`, interstitial `minIntervalSec` passthrough, and external `og:image`/`twitter:image` stripping) |
| **SUD OpenPaaS (`format: "openpaas"`)** | **Yes** (`injectOpenPaaSBridgeHtml`) | Bundles ES5 Runtime 3 `openpaas-ads-bridge.js` + `publish/ads-config.json` (`init`, `platform`, `ads`, `lifecycle`, `storage`, `device`, `share`, `ui`, `engagement` backed by `sud.*`) |
| **OpenDesign Online Share (`web_publish`)** | **Yes** (`injectWebFallbackSdkHtml`, non-`playableAd`) | Silent Web Fallback SDK (`init`, `platform` visibility/mute hooks, `lifecycle`, `og:<gameId>:` `storage`, `device`, `share`, `ui`, `engagement`); `ads` silently resolves `unavailable` (`AD_PLATFORM_UNSUPPORTED`) with zero modal/network calls. Sandboxed snapshots lacking `allow-same-origin` degrade `storage` to in-memory without throwing |
| **Douyin MiniGame (`format: "douyin_minigame"`)** | **Yes** (`injectMiniGameBridgeHtml`) | Bundles ES5-safe `opengame-minigame-bridge.js` + `publish/ads-config.json` (`tt.*`, `1004`/`120002` backoff, single-use interstitial cleanup, load/show timeouts, 8 MB zip cap) |
| **WeChat MiniGame (`preview` / `upload`)** | **Yes (opt-in via `require`)** | When `wechat-minigame/game.js` calls `require('./opengame-minigame-bridge.js')`, `preview`/`upload` regenerates (overwrites) `wechat-minigame/opengame-minigame-bridge.js` backed by `wx.*` and ad unit IDs passed via `preview`/`upload` (`rewardedUnitId`/`interstitialUnitId`/`bannerUnitId`/`adUnits`, persisted to `publish/ads-config.json`); ports without the `require` are left untouched |
| **Other CN MiniGames & QuickGames** | **Self-bundled via `@opendesignai/game-sdk`** | Bundle `@opendesignai/game-sdk` (ESM/CJS or single-file `dist/umd/opengame-sdk.min.js`) to get native `GameGlobal` drivers for QQ/Kuaishou/Bilibili/Xiaohongshu/Alipay/Baidu and OPPO/VIVO/Xiaomi/Huawei QuickGames (`qg`/`hbs`) |
| **Standalone ZIP / other hosts** | **No** (`exportZip` stays clean) | Relies on optional chaining (`?.`) and browser fallbacks so exports stay unpolluted across third-party portals |
