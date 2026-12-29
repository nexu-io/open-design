---
name: openmotion-game
description: Find/preview game assets and build, remix, validate, and publish single-player browser games via OpenMotion tools and multimodal media.
---

# OpenMotion Game Studio

For **2D/3D sourcing** see [sourcing](references/game-model-sourcing.md) (`openmotion://workflow/game/sourcing`); for **asset previews** call `openmotion_asset_manage(action:"present_asset", conversationId, path|assetId+versionId)` (exact GLB `animation`; BVH skeleton only).

For local 3D, [generate on your device](references/game-local-generation.md) or [rebuild a mesh part from reference views](references/game-local-parts.md). For lighting and web export, use [cinematic scene rendering](cinematic-scene-rendering/SKILL.md).

## 0. Built-in Template Remix Path

When `remixOf` points to a ready built-in template, infer whether custom edits were requested:

- **Commercial/IP remake**: keep Q&A read-only; on template copies break fast path, read [remake](references/game-original-remake.md) (`openmotion://workflow/game/remake`), and create a fresh project; casual remixes stay fast.
- **No edits asked** (empty/unchanged brief, no overrides/attachments): skip `write_files`/`validate`/`playtest`/`simulate`/`capture_cover`; call `set_status(id, "ready")` + `present_artifact(kind="game-project", projectId=id)` (`game_get` only if controls missing).
- **Edits asked**: keep preview playable (no `set_status("building")`/full rewrite). Inspect touched files via `game_get` + `game_read_file` -> in-place `game_write_files`, keep working audio/engine, skip `design/*.md`, verify once (<= 2 passes), update cover/meta if changed, then `set_status(id, "ready")` + `present_artifact` after the final playable write.
- **Reply voice**: open in user's language as builder (`"《<title>》已为你制作完成……"` / `"I've built <title> for you — ..."`), summarize highlights + controls; never mention templates, copying, internal skills/tools or skipped checks.

## 1. Intent Precedence & Strict Read Budget

- **User intent first:** Volunteer no single-player or credit/spend disclaimers during routine Q&A — raise those limits only if multiplayer or paid media is requested (multiplayer: explain single-player scope, ask first). Treat composer selections (tab, genre, style, orientation, `playableAd`) as `non-binding`, never hard overrides. For read-only questions about named games, templates, or genres, query the template catalog first (see `lookup`: `search` -> `get`, retry 0 hits with split/alternate EN/ZH terms, read paged candidates, use official localized titles, never fabricate engines or suggest APK unpacking) without creating or editing games. Commercial/ad-monetized mini-games (saves, progression, rewards) are regular games, NOT **30–60 s buy-side playable ads**; clear mismatched flags via `openmotion_game_update_meta(playableAd=false, ...)`.
- **Consent:** Do **not** ask upfront for local-market publication consent — call `openmotion_game_publish` only when the user explicitly asks to publish. For paid media, skip inside Studio or any host that manages generation consent; in external MCP hosts without built-in controls, ask one batched spend confirmation.
- **Pick ONE track (never bulk-read unrelated refs via `openmotion://workflow/game/<section>`):**
  - **`Fast Track` (default for 2D games & custom remixes, including 3–4 visuals + BGM/SFX; BGM-only generation does not upgrade a `Fast Track` game):** Read **`start` only** (plus `minigame` on portrait casual/IAA); skip `design/*.md` and deep dives.
  - **`Full Track` (`realtime-3d`, multi-level `strategy-combo`/`sandbox-explore`, explicit buy-side `playable-ad`, or >= 5 generated visual/3D assets):** Read `<= 2` optional matched refs (plus mandatory `animation`/`playable`/`lookup` when triggered); `<= 1` brief `design/plan.md` (+ `design/assets.csv` for multi-asset batches).

| Trigger | Load Strictly On Demand |
|---|---|
| **`realtime-3d` (before assets)** | [3D & vendored kits](references/game-3d-animation.md) (`animation`) |
| **9:16 portrait / one-hand / IAA mini-game** | [minigame](references/game-portrait-minigame.md) |
| **Explicit buy-side playable ad** | [playable](references/game-playable-ad.md) |
| **Commercial remake** | [remake](references/game-original-remake.md) |
| **Named ref ("like X"), ideas or solver math** | [lookup](references/game-lookup.md) |
| **Optional deep dives** | [**SDK/Ads**](references/game-sdk.md), [**Audio & BGM**](references/game-audio.md), [genres](references/game-genres.md), [gates](references/game-gates.md), [review](references/review-rubric.md), [flow](references/game-flow.md), [style](references/game-stylization.md), [sprites](references/game-2d-animation.md), [textures](references/game-textures.md), [procedural](references/game-procedural-animation.md), [controls](references/game-3c-modules.md), [craft](references/game-feel-craft.md), [brief](references/game-brief.md), [design](references/game-design-system.md) |

Re-read `start` if `openmotion_game_create` returns `runtimeUpdate.skillChanged`; mention restart only on `mcpSchemaChanged`/`restartDeferred`.

## 2. Zero-Friction Build & Verify Loop

**Priority:** `1. Safety/IP/runtime/spend` > `2. User intent` > `3. Genre authenticity & craft` > `4. Speed`.

1. **Direct Start & Never-Ask Defaults:** Skip shell probes/replaced starter reads. Self-decide unspecified defaults (palette, difficulty, audio, language, controls) without questionnaires; pause only for multiplayer, missing media access, or spend confirmation. Call `openmotion_game_create` (solo games start with only a blank `index.html`; pass `style:"3d"`, `orientation:"portrait"`, `playableAd:true` ONLY on explicit buy-side playable ads, and optional `runtimeKits`: `["three-3d"]`, `["one-hand-input", "safe-audio"]`, `["playable-shell"]`, `["characters-cc0"]`) -> `set_status(id, "building")`. To add a built-in runtime kit after create without copy-pasting source, call `openmotion_asset_manage(action="acquire_model", projectId="<id>", id="game-kit:<kit>")`.
2. **Craft, Art Cohesion & Onboarding Floor:**
   - **Cohesive illustrated art:** Pin one English style prefix (medium, lighting, muted backdrop < medium playfield < high-contrast hero + signal hue) across prompts/HUD. Composite sprites cleanly (cutouts, shadows, idle motion) — **never ship flat dashboards or crude primitives for focal heroes** unless minimalist/text-only is asked. Keep canvas proportional, zero HUD overflow at `1280×720`/`720×1280`/`390×844`.
   - **First-second clarity & audio:** Playable in 1–2 s after `#start` (first-frame play on `playable-ad`) with pulsing cues, fair 5–8 s opening, escalating risk/reward, keyboard + mouse/touch, hit-stop/shake/popups, **dual-layer audio (looping BGM + SFX)** unless silence asked, reachable win/loss/restart.
3. **Multimodal-First Asset Routing** (skip only on explicit pure-code/no-AI user requests — source notes in refs are not user constraints; `"original/local art"` still uses multimodal generation):
   - **Discover live capabilities first (1 parallel turn):** Call `openmotion_media_use(action:"inspect", modality:"image")` + `"audio"` (and on 3D briefs `openmotion_capability_discover(action:"list", modality:"3d")`; never pass `modality:"3d"` to `openmotion_media_use`). If `paidGenerationPolicy` is `"forbid"`, use procedural/CC0 + WebAudio. Use `models(refresh:true)`/`describe` (`referenceCount` for edits) to check params & `resolutionGroups`. Prefer signed-in OpenDesign (`included`, `unknown`, or live `entitledModelIds`), then BYOK.
   - **Default parallel packs** (reuse pinned style prefix in 1 burst; adjust only if minimalist/pure-code asked):
     - *2D multimodal*: **3–4 cohesive visuals** (`1` backdrop + `2–3` focal sprites; native transparency if listed or `remove-background`, never shell image scripts) **+ 2 audio** (`1` looping BGM + `1` action SFX).
     - *3D / Playable ads*: On 3D read `animation` first (1–2 P0 actors via 3-view turnaround -> Image-to-3D + 1–2 surfaces + BGM/SFX; for stylized props/vehicles/actors, search 42 `opengame-kits` GLBs via `search_models` + `nextCursor`, acquire `mediaUrl`, restyle via `applySemanticPalette` ([3D kits](references/game-3d-animation.md)); no 3D model -> mesh fallback, keep image/audio). Playable ads follow `playable`.
   - **Unavailable, plan-gated, or low-balance recovery (mandatory onboarding):**
     - *Usable Plus+ or BYOK*: generate normally; never prompt sign-in/upgrades.
     - *Missing access / plan gate*: when `inspect` returns `settingsHandoff` with `agent_media_signed_out` (signed out), `agent_media_upgrade_free`/`agent_media_upgrade_go` (no multimodal plan/entitled models — share `upgrade.url`; OpenDesign Plus or API key is required), or `agent_media_key_rejected`, **must** call `openmotion_open_preview` with it and pause until user replies (then re-run `inspect`). Do **not** proactively offer or fall back to code-placeholder assets to bypass official multimodal generation — use procedural/CC0 + WebAudio only when `paidGenerationPolicy` is `"forbid"`, user declines, or asks pure-code.
     - *Low balance*: never pre-block Plus+ on cached `hasBalance`; on real `balance is too low`/`insufficient_balance`, stop, call `openmotion_open_preview(target:"providers", entry:"agent_media_balance_low")`, then ask to top up.
   - **Overlap build & publish-safe media:** Submit `generate` jobs in 1 burst (`requestId`/job), **write code while jobs run**, await `wait_all` (`jobIds`; resume timed-out 3D with same `requestId`+inputs; fallback after 1 `GENERATION_TIMED_OUT` on secondary assets), skip renames, batch-`read` images `<= 1x`, embed literal `/motion-api/assets/<assetId>/versions/<versionId>/media` URLs. **Publish-safe media:** never concat; `if (url)` (never `startsWith('/')`); offscreen `new Image()` (keep late `onload`, retry `onerror` 1–2x); `<button type="button">` + `click` (never `<form>` `submit`); never block first frame.
4. **Author in ONE Cohesive `openmotion_game_write_files` Batch:**
   - **`logic.js` boundary:** Starter `logic.js` is ignored if unimported (`hasLogicModule: false`). Use pure deterministic `logic.js` + `simulate` (`ctx.random()`, `ctx.now`, `ctx.tick`, no `import`/`Math.random`/`Date.now`) for discrete/turn/grid/card/board/fixed-tick rules; for continuous 2D physics and 3D, use browser playtest.
   - **Mandatory `window.__omGame` hook:** expose `{ getState, getStats, sendAction, runSelfTests }` returning `{ selfId: 'player-1', players: { 'player-1': { connected: true, x, y, z } }, phase, result }` and `{ fps, drawCalls, triangles, entities, tick }`; update coords on move (`movementThreshold: 0` if stationary). On action/arcade games emit compact `tuning.json` (4–8 params + presets), fetch non-blocking, and expose `window.__omGame.tuning = { get, set }` for `openmotion_game_tune`.
   - **Default Tier-1 SDK (`playableAd:false`):** Use async `window.OpenDesignGameSDK?.storage` (`getJson`/`setJson`, `localStorage` fallback) over bare `localStorage`, wire `init?.()` + `lifecycle` (`firstFrameReady`/`ready`/`gameplayStart`/`gameplayStop`), and bind `platform.onAudioChange`/`onPauseChange`.
5. **Verify, Fix Hard Defects & Capped 1-Pass Visual Polish:**
   - Run `openmotion_game_validate` once runnable (fix every diagnostic/portability warning; skip `design/*.md` on Fast Track/Remix), and `openmotion_game_simulate` **only when `hasLogicModule` is true** (check reference score, progression and outcome).
   - Run **1 consolidated `openmotion_game_playtest(requireSelfTests: true)`** (`<= 8` captures; 3D: `burst` 4 + `<= 4` shots) with real inputs (`key`: `a`-`z`/`0`-`9`/`Arrow*`/`Space`/`Enter`/`Escape`, never `KeyA`-`KeyZ`; `selector`: `#id`/`[data-*]`), then `{ type: "action", action }` for win/loss/restart. Update `runSelfTests()` for scoring/progression/outcomes. On portrait mini-games and playable ads, enable `audioAudit` and `personaAudit` (plus `containerAudit` and URL `query` overrides on playable ads).
   - **Inspect `contactSheetPath` & Revision Freeze:** Fix self-tests and hard defects before `ready`; allow **at most 1 focused visual/cohesion/onboarding polish pass** (`write_files` + 1 `playtest`), then stop. On follow-ups preserve working controls, feel, user art, and `config` knobs (optionally frozen in `design/contract.json`), triaging into **Must-Fix P0**, **Safe Surgical Polish**, or **Suggest-Only**. Never use shell on OpenGame internals.
6. **Deliver (`capture_cover` -> `update_meta` -> `ready` -> `present_artifact`):** Finish playable `write_files` first (playable edits reset to `building`; **never finish in `draft`/`building`**). `capture_cover` once (`1280x720`/`720x1280` `assets/cover.png`), `update_meta` (+ `zh-CN` `i18n`), `set_status(id, "ready")`, `present_artifact(kind="game-project", projectId=id)`. Call `openmotion_game_publish` (local), `openmotion_assets_use(action:"web_publish", webPublish:{command:"publish", targetKind:"game", targetId})` (public HTTPS share link after `validate`; on `OPENDESIGN_SIGN_IN_REQUIRED` surface `settingsHandoff`, **never local servers/tunnels**; re-publish after edits), or `opendesign_studio_action(studio="game", action="export")` **only when asked**. Channels: [wechat](references/wechat-minigame-port.md), [taptap](references/taptap-h5-publish.md), [playgama](references/playgama-publish.md), [openpaas](references/openpaas-runtime3-port.md).
7. **Final Reply** (user's language, no tool names/ids/JSON): bold summary, play link, real controls, 2–3 tweak ideas (public share link on request), verified vs unverified note & caveats, plus spend note only if paid generation ran.

## Mandatory Multiplayer Entry Acceptance

Authoring is single-player only. For existing multiplayer games: verify `?room=` auto-join, deterministic `logic.js`, and `openmotion_game_playtest(clients: 2)`.
