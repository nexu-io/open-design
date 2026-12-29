> Written for OpenMotion; see [source and execution notes](../PROVENANCE.md).

# Portrait Mini-Games — 9:16 Casual & IAA Standalone Recipe

**Scope:** Load whenever the user wants a **portrait 9:16 casual, one-hand, or IAA standalone mini-game** (including WeChat/Douyin mini-games or general portrait arcade/merge/puzzle/casual briefs from any Studio entry tab — with progression, saves, replay loops, or optional rewarded-video hooks). Do **not** apply to landscape/desktop indie games (stay on `SKILL.md` defaults) or 30–60 s buy-side playable ad creatives (which disallow storage and end in an App Store CTA). If a pre-created draft has `playableAd: true` from UI defaults, clear it via the game metadata update action with `playableAd: false` and `orientation: "portrait"` before writing code. Self-contained: never bulk-read unrelated references.

## 1. Portrait Ergonomics & Platform Safe Zones

- **9:16 mobile-first framing (`720×1280` canvas / `390×844` CSS check):** Center the portrait stage over a cohesive full-bleed themed backdrop on wider desktop panes (`overflow: hidden`, zero horizontal scroll at `390×844`, never lock `<canvas>` with a narrow `max-width`).
- **Top capsule clearance (`>= 88 px` top-right reserve):** WeChat and Douyin float a permanent capsule button in the upper-right corner. Place HUD scores/currency on the top-left or compact top-center pill, keeping the top-right `110×88 px` zone unobstructed.
- **One-hand thumb ergonomics:** Keep primary controls inside the lower `58–88%` vertical band with `>= 48 px` touch targets and `1.3×` generous hit forgiveness. Support both touch drag/tap and keyboard/mouse fallback so desktop preview plays effortlessly.
- **Optional runtime helpers:** For thumb joystick/swipe/tap controls (`kits/OneHandInput.js`) or first-gesture audio unlock with hide/blur pause (`kits/SafeAudioKit.js`), opt in server-side via `runtimeKits: ["one-hand-input", "safe-audio"]` at project creation — or install them onto an existing project via catalog acquisition (`catalogId: "game-kit:one-hand-input"` / `"game-kit:safe-audio"` with `params.projectId`) without copy-pasting kit source. Expose gameplay tunables in a single top-level `export const config` object so Studio's native live-tuning controls work without injecting custom floating debug sliders.

## 2. 30-Second Dopamine Loop & IAA Meta-Retention

Design around instant mobile pickup and long-session replayability:

- **0–3 s immediate hook:** Title/start overlay shows the live animated playfield behind a single prominent `#start` button (no dense text walls); first tap enters gameplay immediately with an unmistakable visual target.
- **10–20 s first payoff:** Deliver an early combo, burst, or micro-upgrade within the first 15 seconds using crisp hit-stop, juicy popups, and ascending pitch feedback.
- **30–60 s cycle -> persistent meta:** Each quick round awards soft currency or stage stars saved via async `window.OpenDesignGameSDK?.storage?.getJson` / `setJson` (render defaults immediately, hydrate asynchronously without clobbering newer session state, and fall back to `try/catch` `localStorage` when SDK storage is absent) to unlock skins, power-ups, or higher chapters.
- **Offline-safe rewarded-ad hooks (optional, never blocking):** When the brief mentions revive, 2× coins, or IAA monetization, wire one clean optional button calling a local `requestRewardedBonus(reason)` helper that checks `window.__omRewardedAd?.show?.(reason)` and falls back cleanly to an instant simulated countdown/grant in local preview — never call external ad SDK URLs or crash offline.
- **Clean local feel benchmarks (inspiration only, never edit read-only templates):** Study pacing and thumb readability akin to compact portrait arcade loops (`drift-dash`, `merge-bakery`, `sort-stack`, `pin-rescue`, `sky-runner`) while building original mechanics and art for the user's brief.

## 3. Never-Ask Execution & Multi-Turn Revision Freeze

- **Self-decide defaults on Turn 1:** Never stall on upfront questionnaires for palette, default difficulty, BGM style, sound volume, or UI language — infer from the user's prompt language and ship a complete playable first build immediately.
- **Baseline freeze on follow-up iterations:** Once the first playable build reaches `ready`, record a lightweight `design/contract.json` (`coreVerb`, `controls`, `preservedAssets`, `configKeys`, `winLossInvariant`) on complex multi-turn projects. On later revision turns, triage every finding strictly into **Must-Fix P0** (broken rules, errors, overflow, asset failures), **Safe Surgical Polish** (targeted feel/visual tweak preserving working mechanics), or **Suggest-Only** (scope expansions surfaced in the reply rather than silently rewriting working systems).

## 4. Single-Pass Verification & Channel Delivery

1. **Static validation (`validate` verifier):** Confirm zero external URLs, valid local ESM graph, and zero cloud-publish portability hazards.
2. **Consolidated sandbox headless Chromium verification:** Drive portrait-appropriate touch/mouse/key inputs, confirm zero horizontal overflow at `390×844` under peak HUD density, verify audio stays silent before first gesture and clip-free during action, exercise hostile input edge cases (idle, rapid mash, edge sweeps, hesitant pauses), and await `window.__omGame.runSelfTests()` (submitting results to `validate` via `params.selfTestReport`) with zero console errors or `NaN` states (keeping diagnostic captures to at most 3 JPEGs `<= 800 px` wide).
3. **Deliver & optional publish:** Capture a native `720×1280` cover to `assets/cover.png` and register it with `capture_cover`, set concise `title`/`description`/`controls` + `zh-CN` `i18n`, set project status to `"ready"`, and present the game. Only when the user explicitly asks to package or publish, use workspace publish, route external platform ports through the `publish` skill, or direct them to Studio's Publish panel.
