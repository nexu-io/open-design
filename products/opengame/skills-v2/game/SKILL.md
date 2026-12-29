---
name: game
description: >-
  Build, remix, tune, verify, and deliver playable 2D, 3D, portrait, visual-novel, or playable-ad HTML5 browser games,
  clean-room original remakes, or named game/template consultations and free game asset catalog lookups. For
  video-driven interactive branching dramas, use tv; for game-themed promo films, standalone posters, or individual
  images, use video, poster, or media respectively.
---

# Playable Browser Game Production

Build, iterate, and verify playable HTML5 browser games using the active host's file, browser, and verification capabilities (use the operations advertised by the current host). Keep all user-facing copy in the user's language without exposing internal skill, tool, or file-path mechanics.

## 1. Classify intent before touching files

1. **Pure consultation or catalog lookup only:** If the user asks about a named game, template choice, architecture, copyright/compliance, or free 2D/3D asset candidates without asking to build a game, do **not** create a game project or trigger paid media generation. For named games or template/genre references, search the game template catalog first, inspect matched details, and ground answers about the original in the catalog card and attributed source notes (never fabricate unverified tech stacks or suggest reverse-engineering/APK unpacking). On 0 hits, retry once with split or alternate English/Chinese terms before claiming none exist; when results are paged/incomplete, fetch the remaining relevant candidates before summarizing. Use each entry's official localized title when replying in the user's language.
   - **Original-game evidence:** On the game template detail lookup, pass `referencePath="original"` for original-game questions. Use the catalog card for identity and the creator’s description of the original. Attribute historical observations in `historicalSourceNotes` (or `sourceNotes` in legacy details) to their author or dated record. If asked whether you played it, answer from this turn’s actual actions. Opening a page or reading a catalog entry does not establish that you played the game.
   - **Remix guidance:** Goals, controls, rules, assets, and acceptance criteria in `remixBrief` describe a proposed remake. Describe them as original features only when independently supported by evidence about the original. If source notes mark a detail unverified, leave it unknown. For a question about the original, omit proposed mechanics unless the user asks for remix ideas.
2. **Online multiplayer / remote server boundary:** Browser games here are single-player or local same-screen (hotseat/local AI). Mention single-player or paid-generation boundaries only when the user actually asks for multiplayer or paid generation (never volunteer internal limits in ordinary Q&A); if real-time online multiplayer or backend accounts/leaderboards are requested, explain the single-player/local-same-screen boundary first and confirm their preferred fallback before editing files.
3. **Built-in template copy — 3 distinct paths:**
   - **Unmodified fast-path:** If the user simply opens/tries a ready template with no custom modification requested, verify metadata and present immediately—zero file rewrites, zero redundant playtests, zero paid generation.
   - **Scoped remix / local iteration:** Keep working controls, artwork, and tuning intact; inspect only touched files and make minimal in-place edits—never rebuild a working game from scratch.
   - **Clean-room original remake / commercial IP cleanup:** Break fast-path immediately and follow the hard pre-read rule below.
4. **No-spend, pure-code, or minimal fast-path requests:** When the user forbids paid generation, requests pure code/procedural visuals/audio, or explicitly asks for a tiny/minimal/single-file/fast geometric or neon arcade game, execute **zero** paid media discovery or generation calls; rely on procedural Canvas/SVG/Three.js, Web Audio synthesis, and free catalog assets, and capture `assets/cover.png` from the live headless browser instead of generating a separate cover image.
5. **High-leverage clarification slots (slot dictionary only — trigger rules live in L1):** Only when L1 triggers a clarifying turn, ask at most 2–3 missing dimensions from: core gameplay loop, view/dimension (2D/3D/portrait), and visual tone (never re-ask details already stated or in composer options).

## 2. Core 0-to-1 & iteration workflow (80% path)

1. **Create or inspect & open waiting stage immediately:** If no game project is currently mounted in the conversation, create and mount a real game project first—never write game files into a conversation outputs folder (`_outputs`) or pass an outputs folder ID as the game `projectId`. Read project metadata and existing files in the mounted workspace before writing. For edits to an existing game or its cover, reuse that project. Use the tuning action to read or commit changes to `tuning.json`. For new builds or substantive gameplay edits, set project status to `"building"` right away so the waiting preview opens immediately. Keep `index.html` at the project root, reference all local assets via relative URLs (zero external unverified CDN scripts), and place generated or imported media under `assets/`.
2. **Discover live media capabilities & launch reusable assets concurrently (skip on pure-code / minimal fast-path):** Unless the user requested pure-code output, asked for a minimal/single-file/fast procedural game, or paid generation is forbidden, discover live image, audio (`music`, `sound-effects`, `speech`), video, and 3D capabilities/models first (using dry-run quotes when needed), then concurrently submit independent reusable assets with stable unique request IDs targeting `assets/` (reusing a request ID only on an identical retry). Never run paid image generation solely to produce `assets/cover.png`—capture the cover from the live rendered game in step 7.
3. **Build the playable loop in parallel while media generates:** While submitted media jobs run in the background, author responsive controls, clear objective, immediate hit/score feedback, win/loss state, clean restart, and local auto-save when progression is requested.
4. **Await media in batch & wire completed files:** Wait for submitted media jobs together in batch (`wait_all`) rather than polling one-by-one; cancel or resume/retry-save without re-billing when recovering. Never treat queued or running jobs as completed assets. Wire completed `./assets/...` files cleanly and confirm every referenced asset exists on disk.
5. **Expose deterministic self-test hook:** Every new or gameplay-modified game MUST expose `window.__omGame.runSelfTests()` returning a non-empty map of named `{ pass: boolean, detail?: string }` checks covering startup/ready state, core input/rule transitions, win/loss/restart, and finite state (zero `NaN`, zero console errors).
6. **Verify before marking ready (validate first, cap visual loops):**
   - Run static validation **first**, immediately after writing the runnable build and before launching any browser or visual polish pass; fix every validation diagnostic before continuing.
   - Run **one consolidated** headless browser verification pass: exercise real inputs, inspect viewport fit (no horizontal/vertical clipping), execute `window.__omGame.runSelfTests()`, and inspect a single contact sheet or at most 3 diagnostic screenshots. Treat missing, malformed, or failing assertions as failed verification—fix all hard defects before delivery.
   - Once playable with zero hard defects, allow **at most 1 focused visual polish pass** (then stop; never run multi-round screenshot-read-tweak loops).
   - Await the browser hook in headless Chromium and submit the named checks as `params.selfTestReport` with `{ outcome: "verified", checks: [{ name, pass, detail? }] }` to the validate verifier so the server binds the playable-source fingerprint. For games with deterministic `logic.js`, exercise its ticks in Node or the browser. Fix and rerun any missing, empty, malformed, timed-out, throwing, or failing suite before marking ready. If the sandbox browser environment is genuinely unavailable, explicitly report degraded status (`unverified_env`) with the real reason—never claim unrun checks passed.
   - Pure copy, title, tuning, or cover-only edits skip redundant gameplay re-testing when playable source files did not change.
7. **Cover, present & delivery:**
   - Capture a clean gameplay cover (`1280×720` landscape or `720×1280` portrait) into `assets/cover.png` and register it with `capture_cover` (skip gracefully only if screenshot capture fails).
   - Update metadata (`title`, `description`, `controls`, `genre`, `orientation`, verified `gameplayScreenshots`, and optional `i18n` keyed strictly by BCP-47 locale objects such as `{"zh-CN": {"title": "...", "description": "...", "controls": "..."}}`—never a `"default"` string key) for downstream cross-artifact reuse, present the playable artifact preview, and set status `"ready"`.
   - Publish to workspace market or public channels **only** when explicitly requested (and route external platform ports through the `publish` skill).

## 3. Hard pre-read triggers for Tier-3 references (20% specialized branches)

Read the matching reference **before authoring** whenever a condition below applies (read multiple in parallel when needed):

| Trigger condition | Mandatory reference to read first |
| --- | --- |
| Commercial IP cleanup, de-templating, or store-ready original remake | [Original Remake & Provenance](references/game-original-remake.md) |
| AI-drawn Remix theme skin or hero customization on an owned template copy | [Remix Theme & Hero Customization](references/game-remix-customize.md) |
| 9:16 portrait minigame (WeChat/Douyin/mobile single-thumb) | [Portrait Minigames](references/game-portrait-minigame.md) |
| 9:16 Playable Ad (instant hook, CTA end-card, ad-network constraints) | [Playable Ads](references/game-playable-ad.md) |
| In-game ads, rewarded video, or cross-platform Game SDK integration | [Game SDK Integration](references/game-sdk.md) |
| 3D game, skeletal characters, camera/movement/combat feel (3C) | [3D Animation](references/game-3d-animation.md), [3C Modules](references/game-3c-modules.md), [Model Sourcing](references/game-model-sourcing.md) |
| Deep 2D sprite animation, procedural motion, textures, or art stylization | [2D Animation](references/game-2d-animation.md), [Procedural Animation](references/game-procedural-animation.md), [Textures](references/game-textures.md), [Stylization](references/game-stylization.md) |
| Game feel polish (hitstop, juice, tuning parameters) or custom audio design | [Feel & Craft](references/game-feel-craft.md), [Game Audio](references/game-audio.md), [Design System](references/game-design-system.md) |
| Complex genre architecture (roguelike deckbuilder, auto-battler, simulation, deterministic `logic.js`) | [Genres](references/game-genres.md), [Game Brief](references/game-brief.md), [Game Flow](references/game-flow.md) |
| Strict acceptance checklist, verification gates, or pre-delivery quality audit | [Game Gates](references/game-gates.md), [Review Rubric](references/review-rubric.md) |
