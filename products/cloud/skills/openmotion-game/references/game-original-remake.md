> Written for OpenMotion; see [source and execution notes](../PROVENANCE.md).

# Clean-Room Original Remake (`原创商业重制`)

Use this workflow whenever a creator wants to transform a built-in template or reference genre into an **independent, high-craft, store-ready original game** (such as WeChat Mini Game, Douyin, TapTap H5, or software-copyright filing preparation) while preserving full gameplay enjoyment and interactive polish.

## 1. Positioning & Non-Negotiable Red Lines

- **Official framing:** Always present this process as **Clean-Room Original Remake (`原创商业重制`)** — rebuilding an original title from abstract gameplay mechanics with freshly authored code, art, audio, and verifiable asset provenance.
- **Forbidden framing:** Never call, position, or describe this workflow as "copyright laundering", "anti-plagiarism", "evading similarity checks", or `洗版权 / 防查重`.
- **No legal guarantee:** OpenGame is an AI authoring tool and does **not** provide legal advice, copyright clearance, or commercial compliance warranties. Every generated `COMMERCIAL_AUDIT.md` must state clearly that automated checks are technical pre-submission aids only and do not constitute legal assurance.
- **Mandatory Fast-Path Break (All Built-In Template Copies):** Built-in templates may ship compiled third-party engine exports (e.g., Cocos Creator `cocos-js/`, `src/settings.json`, sharded `.ttf.part*` fonts, or bundled SDKs) or unmodified shared starter code/art that triggers store reskin rejections. Whenever explicit commercial release, store submission, IP hygiene, de-templating, or original remake intent is expressed on a built-in template copy, **never** deliver the template copy as-is and **never** edit copied template files in place. Start a detached project via `openmotion_game_create` with zero files carried over from the reference package.

## 1.5 Trigger Timing, Audit-First Triage & Platform Boundaries

- **Keep casual remix & 0→1 scratch games fast:** Do **not** force Clean-Room Original Remake on casual non-commercial template remixes or brand-new 0→1 scratch games (even when a user asks to build a new commercial/monetizable/TapTap game from scratch — those are already original and follow normal Fast Track).
- **Keep read-only Q&A read-only:** If the creator only asks whether a template carries copyright/review risk, answer honestly (optionally running read-only `openmotion_game_compliance_audit` with `triage: true` on an existing workspace project) without creating or editing game files, and offer Clean-Room Original Remake as an explicit opt-in.
- **Audit-first triage before rewriting existing workspace games (run `openmotion_game_compliance_audit` with `triage: true` and `chinaStore` as needed):**
  - **Green (`status="clean"`, zero template/IP/font/store findings):** Do **not** rewrite; proceed directly to Studio's platform export/publish panel. (Triage mode skips failing solely on a missing `provenance.json` for already-clean scratch games, matching Studio's Publish panel.)
  - **Yellow (`status="needs-compliance"`, clean source and art, missing only lightweight store UI or technical hygiene such as opening `健康游戏忠告`, CADPA `8+/12+/16+` modal, Simplified Chinese strings, `raw-emoji-sprite-slop` icon replacement, or size/runtime hygiene):** Always call `openmotion_game_compliance_audit` FIRST (with `triage: true` and matching `chinaStore`) to inspect the exact failing rule IDs and file paths, patch surgically in place **without** altering gameplay or replacing the creator's working art, re-run `openmotion_game_validate` and `openmotion_game_compliance_audit` (with the same `triage: true` and `chinaStore`) until `passed: true` with zero remaining findings, and restore status via `openmotion_game_set_status` (`status: "ready"`).
  - **Red (`status="template-risk"`, compiled engine residue, high template overlap, unlicensed fonts, external CDNs, or protected IP):** Warn clearly with the specific audit `reasons`, **never silently overwrite the existing project**, and after explicit user confirmation detach into a new project via `openmotion_game_create` while **preserving the creator's intentional theme/balance customizations and original user-uploaded art**.
- **Honest platform alignment scope:**
  - *Universal clean-room foundation (covered):* Independent modular code, original art/audio, `provenance.json`, 8-pillar (9-pillar with `chinaStore: true`) server-side automated self-audit, and Studio's built-in publish/export flows.
  - *WeChat Mini Game (partial — sandbox verified, real DevTools submission still required):* DOM-free `wechat-minigame/game.js`, capsule clearance, `wx.onHide`/`wx.onAudioInterruptionBegin` lifecycle, and `WXImage` readiness checks align with public WeChat developer docs; real device testing, official `游戏深度保护`, WeChat DevTools upload, ICP filing, and human review remain mandatory via Game Studio's Publish → WeChat Mini Game flow.
  - *Douyin Mini Game (adapter not yet included):* Shares the universal clean-room base, but Douyin's `tt.*` runtime, mandatory sidebar revisit (`tt.navigateToScene`), exact-title software copyright (`软著`), and strict manual anti-reskin review require dedicated Douyin adaptation beyond this base workflow.

## 2. Five-Stage Clean-Room Pipeline (Quality × Review Readiness)

### Stage 1 — Isolated Spec & Feel Parity Extraction (`design/gameplay-spec.md`)

Enforce a strict **Clean-Room Wall** between reference study and production **while ALWAYS completing all 5 stages end-to-end in the same run**:

1. **Continuous end-to-end execution (MANDATORY — never stop at Stage 1 or `draft`):** Never finish the turn after writing `design/gameplay-spec.md`, writing a plan, or calling `openmotion_game_create`. Inside Studio Super Agent (Codex/Claude), execute Stages 1→5 continuously in one run until the new detached game is built (`openmotion_game_write_files`), verified (`openmotion_game_validate` + `openmotion_game_playtest` + `openmotion_game_capture_cover`), audited via server-side `openmotion_game_compliance_audit` (writing `provenance.json` and `COMMERCIAL_AUDIT.md` via `openmotion_game_write_files`), marked `ready` (`openmotion_game_set_status`), and presented (`openmotion_open_preview`). Keep Stage 1's `design/gameplay-spec.md` strictly black-box and theme-agnostic (zero code snippets, identifiers, filenames, CSS rules, pixel coordinates, or reference theme/IP nouns) and never open reference scripts/configs/assets again once Stage 3 starts.
2. **Extract abstract rules, traceable math invariants (`INV-1..N`), AND a mandatory `Must-Preserve Feel & Interaction Parity Checklist` (`FEEL-1..8`):**
   - Core loop, 3C control responsiveness (e.g., floating virtual joystick deadzone, tap-to-tray arc speed, swipe feel, auto-aim cadence).
   - Entity archetypes, occlusion/collision boundaries, wave/stage pacing, economy, tools/upgrades/evolutions, and climax/boss phases.
   - **Solvability & fairness invariants (`INV-1..N`):** Assign stable IDs to genre-critical math rules so the remake never ships broken stages (layered tile-match solvability & match-size divisibility; 3D physics container bounds & post-merge wall-clamping; dual-phase grid placement & prep-vs-battle state transitions; action telegraph fairness).
   - **Must-Preserve Feel & Micro-Interaction Parity (`FEEL-1..8`):** List 5–8 concrete tactile feedback curves and signature moments with stable IDs. Tag items `[Observed Parity]`, `[Parity Upgrade]`, or `[Store-Safe Abstraction]` (replacing store-unsafe stubs like fake rewarded-ad alerts with clean self-contained mechanics). Stage 5 must verify every item.
3. **Strict prohibition:** Never copy, transpile, rename, or retain any script, minified bundle, JSON level table, sprite atlas, Spine rig, texture, audio clip, font file, CSS stylesheet, or SDK wrapper from the reference template.

### Stage 2 — Four-Axis Anti-Reskin Blueprint & Asset Plan (`design/remake-plan.md`, `design/style.md`, `design/assets.csv`)

To pass human platform review without looking like a thin reskin ("同质化/换皮"), explicitly lock **all four divergence axes** in `design/remake-plan.md`:

1. **Cross-theme world & character silhouettes:** Reject near-clone swaps. Pick a visually unmistakable fantasy, cast, and enemy roster.
2. **Distinct palette & lighting hierarchy:** Write `design/style.md` with an unmistakably different color temperature, ground-to-signal contrast, and art medium.
3. **Re-architected HUD & modal language:** Redesign HUD placement, card styling, iconography, and title framing. Reserve **top-right capsule clearance (`104×48` logical px)** on portrait HUDs so later WeChat Mini Game porting never clips buttons behind the platform capsule.
4. **Playable Signature Twist (`≥ 1`):** Pair the preserved core loop with at least one genuine original mechanic and freshly tuned progression numbers.
5. **Clean naming & asset manifest:** Invent original English and Chinese titles, cast, and ability names verified against protected franchises and reference titles. Document every planned asset in `design/assets.csv` with explicit `source` (`original-authored`, `original-procedural`, `original-generated-ai`, `cc0-public-domain`, `system-safe`, `open-source-licensed`) and `license`.

### Stage 3 — Detached Scratch Implementation (Zero Downgrade, Studio-Compatible Architecture)

Build the playable game from scratch inside a newly created workspace project (`openmotion_game_create`), matching the reference template's **dimensionality and polish**:

1. **No dimension or visual-craft downgrade (`No-Emoji-Slop` & Studio-Native Asset Pipeline):**
   - **2D action / survivor / puzzle / casual:** Author crisp, commercial-grade Canvas 2D visuals. **Never** use raw system emoji glyphs (`🍎🐑⭐`) as primary game sprites or tile faces. Every icon/entity must combine a **distinct silhouette + distinct color coding**.
   - **Original AI Art & Sprite Pipeline (DEFAULT for character/action/survivor/strategy 2D remakes whenever image generation is authorized):** Generate a cohesive studio-grade painted pack: a seamless backdrop floor tile and isolated transparent sprites for hero, 3–4 enemy archetypes, and Boss (stagger image generation to `<= 2` concurrent requests; keep lime-green pigments off `#00FF00` chroma-keyed silhouettes). **In Game Studio (read-only sandbox, UTF-8 `openmotion_game_write_files`), reference generated images directly via their literal same-origin `/motion-api/assets/...` URLs** — Studio's export/publish bundlers automatically materialize same-origin `/motion-api/assets/...` files into local package paths at publish time! Record generated asset references in `provenance.json` notes/inventory as `original-generated-ai`. For standalone offline CLI projects outside Studio, materialize rasters as compact local WebP files under `assets/`. Reserve pure procedural multi-layered vector Canvas drawing for graphic-icon tile puzzles or when no image model is available.
   - **Cover Aspect Ratio (MUST match `assertGameCoverSize`):** Capture the live gameplay cover via `openmotion_game_capture_cover` (writes `assets/cover.png` at **`720×1280` 9:16** for `orientation="portrait"` or **`1280×720` 16:9** for `orientation="landscape"`). Never set `update_meta.cover` to a non-matching ratio (such as 3:4) or to `assets/playtests/...`.
   - **Original Audio Pipeline:** Never reuse any source template audio. When live audio (`music`, `sound-effects`) is authorized, reference generated audio via literal `/motion-api/assets/...` URLs in Studio (or local `assets/audio/` files offline) and pair with zero-latency Web Audio synthesis for micro-UI/combo SFX (plus Web Audio fallback when audio generation is unavailable or declined), with mute toggle and `visibilitychange` auto-pause. Keep generated video strictly outside the 4 MB game client.
   - **3D templates:** Author in Three.js using OpenGame's offline vendored `vendor/three.module.min.js` (declared `origin: "open-source-licensed"`, `license: "MIT"` in `provenance.json`) plus sculpted PBR geometry, freshly generated 3-view→3D (`3d-asset`), or verified CC0 `.glb` meshes. Never downgrade a 3D reference into flat 2D.
2. **Port-friendly, testable, & soft-copyright-friendly modular code:**
   - Separate pure gameplay simulation, stage generators & balance (`src/config.js`, `src/game.js`) cleanly from Canvas rendering (`src/renderer.js`), audio synthesis (`src/audio.js`), and DOM/input wiring (`src/main.js`). Keep source clean and readable (never obfuscate workspace source files).
   - Encode Stage 1's mathematical & state invariants directly in `window.__omGame.runSelfTests()`.
   - Zero compiled engine leftovers (`cocos-js/`, `assets/*/import`, `assets/*/native`, `application.js`, `src/settings.json`, `*.part0`, large minified non-vendor bundles > 60 KB, or third-party SDKs).
3. **Store-safe technical hygiene:**
   - Keep total publishable bundle **≤ 4 MB** (WeChat Mini Game main package ceiling).
   - **Zero direct or indirect `eval()`, `(0, eval)()`, `new Function()`, or `document.write()`**.
   - **Zero dead/placeholder buttons:** Never leave fake store/leaderboard/share buttons or `敬请期待` / `coming soon` / `TODO` / `alert()` stubs.
   - **Top-right capsule safe zone:** On portrait views, keep interactive HUD controls clear of the top-right `104×48` logical-px WeChat capsule area.
   - **Commercial-safe typography:** Default to OS system font stacks (`system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`). Only bundle custom font files if verified free-commercial open-source (e.g., SIL OFL 1.1 / Apache 2.0) with an included `LICENSE`/`OFL.txt` file and `provenance.json` declaration.
   - **Zero unauthorized external links:** No third-party CDNs, external font stylesheets, ad networks, or tracking beacons.
   - **China Store Splash & Lifecycle Compliance (mandatory when targeting WeChat / TapTap China / Douyin):**
     - Render visible heading `健康游戏忠告` + exact 48-character notice (`抵制不良游戏，拒绝盗版游戏。注意自我保护，谨防受骗上当。适度游戏益脑，沉迷游戏伤身。合理安排时间，享受健康生活。`) on the opening/title screen (both Web and WeChat Canvas).
     - Render a clickable **CADPA age-rating badge (`8+` / `12+` / `16+`)** on the opening screen that opens a modal displaying the official age-rating notice (`适龄提示说明` + `周岁` copy).
     - Localize primary UI, buttons, HUD, and settlement screens into **Simplified Chinese**; never use real currency symbols (`￥`/`¥`/`RMB`/`USD`/`$X.XX`) or inducement-share / advertising-law superlative copy (`分享到群`, `提现`, `折版`, `最高级`).
     - In WeChat Mini Game ports (`wechat-minigame/game.js`), wire `wx.onHide`, `wx.onShow`, `wx.onAudioInterruptionBegin`, and `wx.onAudioInterruptionEnd`, and guard `wx.createImage()` draws with `(img.naturalWidth || img.width) > 0 && img.complete !== false`.

### Stage 4 — Provenance Manifest & Server-Side Automated Compliance Audit

Maintain `provenance.json` at project root covering **100% of publishable client files** with valid 64-hex `sha256` digests:

```json
{
  "schemaVersion": 1,
  "project": { "id": "my-original-slug", "title": "Original Title", "titleZh": "原创中文名", "remakeMethod": "clean-room-original-remake" },
  "fonts": [{ "family": "system-ui, sans-serif", "type": "system-safe", "license": "OS-provided system font stack" }],
  "files": [
    { "path": "index.html", "category": "code", "origin": "original-authored", "license": "Proprietary-Creator-Original", "authorOrTool": "Clean-room scratch authorship", "sha256": "<64-hex>", "notes": "9:16 entry shell" }
  ]
}
```

1. **Inside Game Studio (PRIMARY — works in `read-only` sandboxes with zero shell access):**
   - Call `openmotion_game_compliance_audit` (pass `chinaStore: true` for WeChat/TapTap/Douyin and optional `sourceGameId`) — the backend runs all 8 pillars (or 9 with `chinaStore: true`) against the installed template library and returns `checks`, `reasons`, exact server-computed `fileDigests` (`{ [relPath]: sha256Hex }`), and ready-to-save `markdownReport`.
   - Write `provenance.json` (populating every publishable file with its exact `fileDigests[path]`) and `COMMERCIAL_AUDIT.md` (with `markdownReport`) via `openmotion_game_write_files`, then re-call `openmotion_game_compliance_audit` to verify **`passed: true`** with zero skipped pillars.
2. **Standalone CLI fallback (ONLY when working directly in a local source checkout outside Studio):**
   - `node scripts/audit-original-remake.mjs <project-dir> [--source-dir <dir> | --source-zip <zip>] [--china-store] [--triage] [--refresh-hashes] --out-md <project-dir>/COMMERCIAL_AUDIT.md`

Require **8/8 PASS** (or **9/9 PASS** with `chinaStore: true`), zero blocking findings, and zero skipped checks:
1. **Engine compile residue (`engine-compile-residue`):** Zero Cocos/Unity/Laya/Egret build artifacts, sharded `.part0` blobs, giant minified non-vendor bundles, or third-party SDK bundles.
2. **SHA-256 deduplication (`sha256-dedup`):** Zero byte-identical matches against `templates/games/` or the reference source (excluding matching open-source vendor libs like `vendor/three.module.min.js`).
3. **Fonts & external links (`fonts-and-externals`):** Zero unlicensed/sharded fonts and zero unauthorized external CDN/SDK URLs.
4. **Protected IP & source titles (`protected-ip-scan`):** Zero hits on high-risk commercial IPs or dynamic source template titles/IDs.
5. **Provenance coverage (`provenance-coverage`):** 100% publishable file coverage in `provenance.json` with valid clean origins, licenses, and matching 64-hex SHA-256 digests.
6. **JS AST / Token structural similarity (`ast-code-similarity`):** Normalized Acorn token-shingle check (< 20% structural overlap).
7. **Perceptual image similarity (`image-perceptual-dedup`):** 64-bit dHash perceptual check via local `sharp` (Hamming distance > 6/64).
8. **Platform & store review readiness (`platform-review-readiness`):** Publishable size ≤ 4 MB, valid `index.html`, zero `eval`/`new Function`/`document.write`, zero `敬请期待`/`coming soon`/`TODO`/bare `alert()` UI stubs, and zero raw OS emoji sprite slop.
9. **China store compliance (`china-store-readiness`, when `chinaStore: true`):** Opening `健康游戏忠告` + 48 chars, clickable CADPA badge/modal, Simplified Chinese title & UI (DOM + Canvas), zero real-currency/inducement copy, and WeChat lifecycle handlers.

### Stage 5 — Feel Parity Verification, Visual Polish & Delivery

1. Run standard Game Studio verification:
   - Static & ESM validation (`openmotion_game_validate`);
   - Headless browser playtest (`openmotion_game_playtest`) verifying `window.__omGame.runSelfTests()`, zero `console.error` / `pageerror` / HTTP 404, zero horizontal overflow at `390×844`, and zero top-right `104×48` capsule HUD collision;
   - Check off every item in Stage 1's `FEEL-1..8` parity checklist.
2. **Focused Visual Polish Pass:** Inspect captured gameplay screenshots from playtest; fix any clipped HUD pills, overlapping text, or rough polish in at most 1 focused pass, then re-verify `openmotion_game_playtest` and `openmotion_game_compliance_audit` (updating `provenance.json` digests & `COMMERCIAL_AUDIT.md` if source changed).
3. Capture the game-only cover via `openmotion_game_capture_cover`, update localized metadata (`en` + `zh-CN`) via `openmotion_game_update_meta`, call `openmotion_game_set_status` (`status: "ready"`), and present the finished game via `openmotion_open_preview`.
4. **Publishing & Platform Guidance:**
   - Direct the creator to Game Studio's right-hand **Publish** panel for platform packaging and submission (WeChat Mini Game, TapTap H5, Douyin Mini Game, or OpenDesign web share link).
   - Recommended China indie launch order: **WeChat Mini Game ≈ TapTap H5 → Douyin Mini Game** (Douyin requires exact-title software copyright `软著` before review, zero external traffic diversion, zero fake ad stubs). For WeChat uploads, recommend WeChat DevTools' official **Game Deep Protection (`游戏深度保护`)**.
5. In the final handoff, summarize the original theme, preserved gameplay & Signature Twist, `COMMERCIAL_AUDIT.md` pass summary, and restate clearly that the audit assists technical pre-checks without constituting legal counsel or compliance guarantees.
