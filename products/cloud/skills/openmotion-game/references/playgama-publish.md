# Playgama global web publishing

Follow this guide when exporting and distributing a playable build on **Playgama** (Playgama.com, Playgama Wrap, and Playgama's partner portals such as Telegram, MSN Games, Samsung, Xiaomi, YouTube Playables, etc.).

Official sources (checked 2026-12-05):

- SDK Getting Started & Required Steps: <https://wiki.playgama.com/playgama/bridge-sdk/getting-started>, <https://wiki.playgama.com/playgama/bridge-sdk/api>
- Game Requirements & Self-Check: <https://wiki.playgama.com/playgama/game-requirements/game-self-check>
- Advertising & Payments Rules: <https://wiki.playgama.com/playgama/game-requirements/advertising-requirements>
- Bridge SDK Repository (`LGPL-3.0-or-later`, consumed unmodified via CDN): <https://github.com/Playgama/bridge>
- Developer Console & QA Tool: <https://developer.playgama.com/>

## Architecture & compliance rules

1. **Keep source files external-URL-free:** Never hardcode `https://bridge.playgama.com/...` directly inside the source workspace `index.html`. OpenGame's `playgama` export target (`buildPlatformPackage(..., 'playgama')` and `buildChannelExportPackage(..., { format: 'playgama' })`) automatically injects `<script src="https://bridge.playgama.com/v2/stable/playgama-bridge.js"></script>`, `./playgama-opengame-bridge.js`, and `./playgama-bridge-config.json` into the zip root at export time. This keeps source games 100% self-contained for `scripts/audit-original-remake.mjs` and preserves `LGPL-3.0-or-later` CDN dynamic linking compliance.
2. **Write games against `window.OpenDesignGameSDK` (backwards-compatible aliases `OpenGameSDK`, `GameBridge`, `OpenGamePlaygama` are also mounted):**
   - Initialize on startup: `if (window.OpenDesignGameSDK?.init) await window.OpenDesignGameSDK.init();`
   - Signal readiness after the first interactive frame renders: `window.OpenDesignGameSDK?.lifecycle?.ready?.();`
   - Track active play sessions: `gameplayStart()` on run start, `gameplayStop()` on pause/game over.
   - Show **interstitial ads** at natural pauses (between levels or before Play Again; returns standard `AdResult` with `status: 'completed'` or `'error'`):
     `await window.OpenDesignGameSDK?.ads?.showInterstitial?.('game_over');`
   - Offer **rewarded ads** only via explicit opt-in UI that clearly tells the player an ad will play, and grant the reward **only** when `res.rewarded === true` (`status: 'rewarded' | 'dismissed' | 'unavailable' | 'busy' | 'error'`):
     `const res = await window.OpenDesignGameSDK?.ads?.showRewarded?.('revive');`
   - Show banners using semantic placement first and options second:
     `await window.OpenDesignGameSDK?.ads?.showBanner?.('bottom_bar', { position: 'bottom' });`
   - Subscribe to `window.OpenDesignGameSDK?.platform?.onAudioChange(fn)` and `onPauseChange(fn)` (or pass `{ onPause, onResume }`) so game sound and simulation always mute/pause cleanly when ads open or the tab hides.
   - Persist scores and settings via `window.OpenDesignGameSDK?.storage?.get(key)` / `set(key, value)` / `remove(key)` / `getJson(key, fallback)` / `setJson(key, value)` (falling back safely to `localStorage` in local Studio preview).

## Package & moderation checklist

- Root `index.html` and `playgama-bridge-config.json` placed directly at the zip root (no extra wrapper directory).
- All zip entry paths use pure ASCII characters (letters, digits, `.`, `-`, `_`, `/`).
- Archive size `<= 300 MB` (target `<= 30 MB` initial load for broad portal eligibility).
- Zero unapproved external CDNs, external fonts, or third-party analytics calls besides `bridge.playgama.com`.

## Verifying live ad triggers

1. Download `<slug>-playgama.zip` from the **Playgama** publish panel card (or export via `buildChannelExportPackage` with `format: 'playgama'`).
2. Sign in to <https://developer.playgama.com/>, click **Add Game**, and upload `<slug>-playgama.zip`.
3. Once Playgama's automated archive check passes, click **Test Game** to open Playgama's official **QA Tool**, start a run, and trigger both rewarded (`revive` / `double_coins`) and interstitial (`game_over`) placements to confirm simulated ad overlays, audio mute, gameplay pause, and reward delivery.
4. Complete metadata, covers (`square`, `portrait`, `landscape`), and distribution settings, then click **Submit Game**.
