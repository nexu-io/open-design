> Written for OpenMotion; see [source and execution notes](../PROVENANCE.md).

# Clean-Room Original Remake

Use this workflow whenever a creator wants to transform a built-in template or reference genre into an **independent, high-craft, store-ready original game** (such as WeChat Mini Game, Douyin, TapTap H5, or software-copyright filing preparation) while preserving full gameplay enjoyment and interactive polish.

## 1. Positioning & Non-Negotiable Red Lines

- **Official framing:** Always present this process as **Clean-Room Original Remake** — rebuilding an original title from abstract gameplay mechanics with freshly authored code, art, audio, and verifiable asset provenance.
- **Forbidden framing:** Never call, position, or describe this workflow as "copyright laundering", "anti-plagiarism", or "evading similarity checks".
- **No legal guarantee:** OpenGame is an AI authoring tool and does **not** provide legal advice, copyright clearance, or commercial compliance warranties. Every generated `COMMERCIAL_AUDIT.md` must state clearly that automated checks are technical pre-submission aids only and do not constitute legal assurance.
- **Mandatory Fast-Path Break (All Built-In Template Copies):** Built-in templates may ship compiled third-party engine exports (e.g., Cocos Creator `cocos-js/`, `src/settings.json`, sharded `.ttf.part*` fonts, or bundled SDKs) or unmodified shared starter code/art that triggers store reskin rejections. Whenever explicit commercial release, store submission, IP hygiene, de-templating, or original remake intent is expressed on a built-in template copy, **never** deliver the template copy as-is and **never** edit copied template files in place. Create a detached new game project with zero files carried over from the reference package.

## 1.5 Trigger Timing, Audit-First Triage & Platform Boundaries

- **Keep casual remix & 0→1 scratch games fast:** Do **not** force Clean-Room Original Remake on casual non-commercial template remixes or brand-new 0→1 scratch games (even when a user asks to build a new commercial/monetizable/TapTap game from scratch — those are already original and follow normal Fast Track).
- **Keep read-only Q&A read-only:** If the creator only asks whether a template carries copyright/review risk, answer honestly (optionally running the read-only `compliance` verifier with `triage: true` on an existing workspace project) without creating or editing game files, and offer Clean-Room Original Remake as an explicit opt-in.
- **Audit-first triage before rewriting existing workspace games (run the game `compliance` verifier with `triage: true` and `chinaStore` as needed):**
  - **Green (`status="clean"`, zero template/IP/font/store findings):** Do **not** rewrite; proceed directly to Studio's platform export/publish panel. (Triage mode skips failing solely on a missing `provenance.json` for already-clean scratch games, matching Studio's Publish panel.)
  - **Yellow (`status="needs-compliance"`, clean source and art, missing only lightweight store UI or technical hygiene such as opening China Health Gaming Advisory, CADPA `8+/12+/16+` modal, Simplified Chinese localization when targeting China stores, `raw-emoji-sprite-slop` icon replacement, or size/runtime hygiene):** Always run the `compliance` verifier FIRST (with `triage: true` and matching `chinaStore`) to inspect the exact failing rule IDs and file paths, patch surgically in place inside the mounted workspace **without** altering gameplay or replacing the creator's working art, re-run static validation (`validate`) AND the `compliance` verifier (with the same `triage: true` and `chinaStore`) until `passed: true` with zero remaining findings, and restore project status to `"ready"`.
  - **Red (`status="template-risk"`, compiled engine residue, high template overlap, unlicensed fonts, external CDNs, or protected IP):** Warn clearly with the specific audit `reasons`, **never silently overwrite the existing project**, and after explicit user confirmation detach into a brand-new game project while **preserving the creator's intentional theme/balance customizations and original user-uploaded art**.
- **Honest platform alignment scope:**
  - *Universal clean-room foundation (covered):* Independent modular code, original art/audio, `provenance.json`, 8-pillar (9-pillar with `chinaStore: true`) server-side automated self-audit, and Studio's built-in publish/export flows.
  - *WeChat Mini Game (partial — sandbox verified, real DevTools submission still required):* DOM-free `wechat-minigame/game.js`, capsule clearance, `wx.onHide`/`wx.onAudioInterruptionBegin` lifecycle, and `WXImage` readiness checks align with public WeChat developer docs; real device testing, official Game Deep Protection, WeChat DevTools upload, ICP filing, and human review remain mandatory via Game Studio's Publish → WeChat Mini Game flow.
  - *Douyin Mini Game (adapter not yet included):* Shares the universal clean-room base, but Douyin's `tt.*` runtime, mandatory sidebar revisit (`tt.navigateToScene`), exact-title software copyright registration, and strict manual anti-reskin review require dedicated Douyin adaptation beyond this base workflow.

## 2. Five-Stage Clean-Room Pipeline (Quality × Review Readiness)

### Stage 1 — Isolated Spec & Feel Parity Extraction (`design/gameplay-spec.md`)

Enforce a strict **Clean-Room Wall** between reference study and production **while ALWAYS completing all 5 stages end-to-end in the same run**:

1. **Continuous end-to-end execution (MANDATORY — never stop at Stage 1 or `draft`):** Never finish the turn after writing `design/gameplay-spec.md`, writing a plan, or creating the detached project. Execute Stages 1→5 continuously in one run until the new detached game is authored directly in its mounted project directory, validated (`validate`) and verified in sandbox headless Chromium (submitting `window.__omGame.runSelfTests()` via `params.selfTestReport`), covered (`assets/cover.png` saved and registered via `capture_cover`), audited via the server-side `compliance` verifier (with `provenance.json` and `COMMERCIAL_AUDIT.md` written into the mounted project directory), marked `"ready"`, and presented in the preview pane. Keep Stage 1's `design/gameplay-spec.md` strictly black-box and theme-agnostic (zero code snippets, identifiers, filenames, CSS rules, pixel coordinates, or reference theme/IP nouns) and never open reference scripts/configs/assets again once Stage 3 starts.
2. **Extract abstract rules, traceable math invariants (`INV-1..N`), AND a mandatory `Must-Preserve Feel & Interaction Parity Checklist` (`FEEL-1..8`):**
   - Core loop, 3C control responsiveness (e.g., floating virtual joystick deadzone, tap-to-tray arc speed, swipe feel, auto-aim cadence).
   - Entity archetypes, occlusion/collision boundaries, wave/stage pacing, economy, tools/upgrades/evolutions, and climax/boss phases.
   - **Solvability & fairness invariants (`INV-1..N`):** Assign stable IDs to genre-critical math rules so the remake never ships broken stages (layered tile-match solvability & match-size divisibility; 3D physics container bounds & post-merge wall-clamping; dual-phase grid placement & prep-vs-battle state transitions; action telegraph fairness).
   - **Must-Preserve Feel & Micro-Interaction Parity (`FEEL-1..8`):** List 5–8 concrete tactile feedback curves and signature moments with stable IDs. Tag items `[Observed Parity]`, `[Parity Upgrade]`, or `[Store-Safe Abstraction]` (replacing store-unsafe stubs like fake rewarded-ad alerts with clean self-contained mechanics). Stage 5 must verify every item.
3. **Strict prohibition:** Never copy, transpile, rename, or retain any script, minified bundle, JSON level table, sprite atlas, Spine rig, texture, audio clip, font file, CSS stylesheet, or SDK wrapper from the reference template.

### Stage 2 — Four-Axis Anti-Reskin Blueprint & Asset Plan (`design/remake-plan.md`, `design/style.md`, `design/assets.csv`)

To pass human platform review without looking like a thin reskin or clone, explicitly lock **all four divergence axes** in `design/remake-plan.md`:

1. **Cross-theme world & character silhouettes:** Reject near-clone swaps. Pick a visually unmistakable fantasy, cast, and enemy roster.
2. **Distinct palette & lighting hierarchy:** Write `design/style.md` with an unmistakably different color temperature, ground-to-signal contrast, and art medium.
3. **Re-architected HUD & modal language:** Redesign HUD placement, card styling, iconography, and title framing. Reserve **top-right capsule clearance (`104×48` logical px)** on portrait HUDs so later WeChat Mini Game porting never clips buttons behind the platform capsule.
4. **Playable Signature Twist (`≥ 1`):** Pair the preserved core loop with at least one genuine original mechanic and freshly tuned progression numbers.
5. **Clean naming & asset manifest:** Invent original English and Chinese titles, cast, and ability names verified against protected franchises and reference titles. Document every planned asset in `design/assets.csv` with explicit `source` (`original-authored`, `original-procedural`, `original-generated-ai`, `cc0-public-domain`, `system-safe`, `open-source-licensed`) and `license`.

### Stage 3 — Detached Scratch Implementation (Zero Downgrade, Studio-Compatible Architecture)

Build the playable game from scratch inside the newly created mounted game project, matching the reference template's **dimensionality and polish**:

1. **No dimension or visual-craft downgrade (`No-Emoji-Slop` & Mounted Asset Pipeline):**
   - **2D action / survivor / puzzle / casual:** Author crisp, commercial-grade Canvas 2D visuals. **Never** use raw system emoji glyphs (`🍎🐑⭐`) as primary game sprites or tile faces. Every icon/entity must combine a **distinct silhouette + distinct color coding**.
   - **Original AI Art & Sprite Pipeline (DEFAULT for character/action/survivor/strategy 2D remakes whenever image generation is authorized):** Generate a cohesive studio-grade painted pack: a seamless backdrop floor tile and isolated transparent sprites for hero, 3–4 enemy archetypes, and Boss (keep lime-green pigments off `#00FF00` chroma-keyed silhouettes). Save generated images directly under `assets/` in the mounted project directory and reference them via project-relative `./assets/...` paths so `provenance.json` covers every asset cleanly and Studio's export/publish bundlers package them deterministically. Record generated assets in `provenance.json` as `original-generated-ai`. Reserve pure procedural multi-layered vector Canvas drawing for graphic-icon tile puzzles or when no image model is available or paid generation is forbidden.
   - **Cover Aspect Ratio & Ordering (MUST match cover-size validation; capture BEFORE Stage 4 provenance hashing):** Save the live gameplay cover to `assets/cover.png` at **`720×1280` 9:16** for `orientation: "portrait"` or **`1280×720` 16:9** for `orientation: "landscape"`, and register it with `capture_cover` **before** finalizing `provenance.json` so the server's `fileDigests` covers `assets/cover.png`. Never set cover metadata to a non-matching ratio (such as 3:4) or to `assets/playtests/...`.
   - **Original Audio Pipeline:** Never reuse any source template audio. When live audio (`music`, `sound-effects`) is authorized, save generated audio under `assets/audio/` and load via relative `./assets/audio/...` paths, pairing it with zero-latency Web Audio synthesis for micro-UI/combo SFX (plus Web Audio fallback when audio generation is unavailable or declined), with mute toggle and `visibilitychange` auto-pause. Keep generated video strictly outside the 4 MB game client.
   - **3D templates:** Author in Three.js using OpenGame's offline vendored `vendor/three.module.min.js` (declared `origin: "open-source-licensed"`, `license: "MIT"` in `provenance.json`) plus sculpted PBR geometry, freshly generated 3-view→3D (`3d-asset`), or verified CC0 `.glb` meshes saved under `assets/`. Never downgrade a 3D reference into flat 2D.
2. **Port-friendly, testable, & soft-copyright-friendly modular code:**
   - Separate pure gameplay simulation, stage generators & balance (`src/config.js`, `src/game.js`) cleanly from Canvas rendering (`src/renderer.js`), audio synthesis (`src/audio.js`), and DOM/input wiring (`src/main.js`). Keep source clean and readable (never obfuscate workspace source files).
   - Encode Stage 1's mathematical & state invariants directly in `window.__omGame.runSelfTests()`.
   - Zero compiled engine leftovers (`cocos-js/`, `assets/*/import`, `assets/*/native`, `application.js`, `src/settings.json`, `*.part0`, large minified non-vendor bundles > 60 KB, or third-party SDKs).
3. **Store-safe technical hygiene:**
   - Keep total publishable bundle **≤ 4 MB** (WeChat Mini Game main package ceiling).
   - **Zero direct or indirect `eval()`, `(0, eval)()`, `new Function()`, or `document.write()`**.
   - **Zero dead/placeholder buttons:** Never leave fake store/leaderboard/share buttons or `"coming soon"` / `"TODO"` / localized placeholder / `alert()` stubs.
   - **Top-right capsule safe zone:** On portrait views, keep interactive HUD controls clear of the top-right `104×48` logical-px WeChat capsule area.
   - **Commercial-safe typography:** Default to OS system font stacks (`system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`). Only bundle custom font files if verified free-commercial open-source (e.g., SIL OFL 1.1 / Apache 2.0) with an included `LICENSE`/`OFL.txt` file and `provenance.json` declaration.
   - **Zero unauthorized external links:** No third-party CDNs, external font stylesheets, ad networks, or tracking beacons.
   - **China Store Splash & Lifecycle Compliance (mandatory when targeting WeChat / TapTap China / Douyin):**
     - Render the visible official **China Health Gaming Advisory** heading and exact statutory 48-character Simplified Chinese notice on the opening/title screen (both Web and WeChat Canvas).
     - Render a clickable **CADPA age-rating badge (`8+` / `12+` / `16+`)** on the opening screen that opens a modal displaying the official Simplified Chinese age-rating notice (with age-eligibility copy).
     - Localize primary UI, buttons, HUD, and settlement screens into **Simplified Chinese**; never use real currency symbols (`RMB`/`USD`/`$X.XX` or currency glyphs) or inducement-share / advertising-law superlative copy (such as "share to group", "cash out", "discounted build", or "best/top-tier").
     - In WeChat Mini Game ports (`wechat-minigame/game.js`), wire `wx.onHide`, `wx.onShow`, `wx.onAudioInterruptionBegin`, and `wx.onAudioInterruptionEnd`, and guard `wx.createImage()` draws with `(img.naturalWidth || img.width) > 0 && img.complete !== false`.

### Stage 4 — Cover Registration, Provenance Manifest & Server-Side Compliance Audit

Maintain `provenance.json` at project root covering **100% of publishable client files** (including `assets/cover.png` and all `assets/...` files) with valid 64-hex `sha256` digests:

```json
{
  "schemaVersion": 1,
  "project": { "id": "my-original-slug", "title": "Original Title", "titleZh": "<Original Simplified Chinese Title>", "remakeMethod": "clean-room-original-remake" },
  "fonts": [{ "family": "system-ui, sans-serif", "type": "system-safe", "license": "OS-provided system font stack" }],
  "files": [
    { "path": "index.html", "category": "code", "origin": "original-authored", "license": "Proprietary-Creator-Original", "authorOrTool": "Clean-room scratch authorship", "sha256": "<64-hex>", "notes": "9:16 entry shell" }
  ]
}
```

1. **Save `assets/cover.png` and register it with `capture_cover` BEFORE finalizing `provenance.json`:** Ensure the cover exists on disk at the matching aspect ratio (`720×1280` portrait or `1280×720` landscape) so server `fileDigests` includes `assets/cover.png` cleanly.
2. **Run the server-side `compliance` verifier:** Pass `chinaStore: true` for WeChat/TapTap/Douyin and optional `sourceGameId`. The backend runs all 8 pillars (or 9 with `chinaStore: true`) against the installed template library and returns `checks`, `reasons`, exact server-computed `fileDigests` (`{ [relPath]: sha256Hex }`), and a ready-to-save `markdownReport`.
3. **Write `provenance.json` and `COMMERCIAL_AUDIT.md` directly in the mounted project directory:** Populate every publishable file with its exact `fileDigests[path]`, write `markdownReport` to `COMMERCIAL_AUDIT.md`, and re-run the `compliance` verifier until **`passed: true`** with zero skipped pillars.

Require **8/8 PASS** (or **9/9 PASS** with `chinaStore: true`), zero blocking findings, and zero skipped checks:
1. **Engine compile residue (`engine-compile-residue`):** Zero Cocos/Unity/Laya/Egret build artifacts, sharded `.part0` blobs, giant minified non-vendor bundles, or third-party SDK bundles.
2. **SHA-256 deduplication (`sha256-dedup`):** Zero byte-identical matches against built-in game templates or the reference source (excluding matching open-source vendor libs like `vendor/three.module.min.js`).
3. **Fonts & external links (`fonts-and-externals`):** Zero unlicensed/sharded fonts and zero unauthorized external CDN/SDK URLs.
4. **Protected IP & source titles (`protected-ip-scan`):** Zero hits on high-risk commercial IPs or dynamic source template titles/IDs.
5. **Provenance coverage (`provenance-coverage`):** 100% publishable file coverage in `provenance.json` with valid clean origins, licenses, and matching 64-hex SHA-256 digests.
6. **JS AST / Token structural similarity (`ast-code-similarity`):** Normalized Acorn token-shingle check (< 20% structural overlap).
7. **Perceptual image similarity (`image-perceptual-dedup`):** 64-bit dHash perceptual check via local `sharp` (Hamming distance > 6/64).
8. **Platform & store review readiness (`platform-review-readiness`):** Publishable size ≤ 4 MB, valid `index.html`, zero `eval`/`new Function`/`document.write`, zero `"coming soon"`/`"TODO"`/localized placeholder/bare `alert()` UI stubs, and zero raw OS emoji sprite slop.
9. **China store compliance (`china-store-readiness`, when `chinaStore: true`):** Opening China Health Gaming Advisory heading + statutory 48-character notice, clickable CADPA badge/modal, Simplified Chinese title & UI (DOM + Canvas), zero real-currency/inducement copy, and WeChat lifecycle handlers.

### Stage 5 — Feel Parity Verification, Visual Polish & Delivery

1. Run standard game verification in the sandbox:
   - Static & ESM validation via the `validate` verifier;
   - One consolidated sandbox headless Chromium pass verifying real inputs, `window.__omGame.runSelfTests()` (submitted as `params.selfTestReport` to `validate`), zero `console.error` / `pageerror` / HTTP 404, zero horizontal overflow at `390×844`, and zero top-right `104×48` capsule HUD collision;
   - Check off every item in Stage 1's `FEEL-1..8` parity checklist.
2. **Focused Visual Polish Pass:** Inspect up to 3 diagnostic screenshots (`<= 800 px` wide) captured during sandbox browser verification; fix any clipped HUD pills, overlapping text, or rough polish in at most 1 focused pass, then re-run sandbox verification (`validate` with fresh `params.selfTestReport`). If playable source files or `assets/cover.png` changed during polish, re-register `capture_cover` if the cover changed and re-run the `compliance` verifier to refresh `provenance.json` digests and `COMMERCIAL_AUDIT.md` until `passed: true`.
3. Update localized metadata (`en` + `zh-CN`), set project status to `"ready"`, and present the finished game in the preview pane.
4. **Publishing & Platform Guidance:**
   - Direct the creator to Game Studio's right-hand **Publish** panel for platform packaging and submission (WeChat Mini Game, TapTap H5, Douyin Mini Game, or OpenDesign web share link).
   - Recommended China indie launch order: **WeChat Mini Game ≈ TapTap H5 → Douyin Mini Game** (Douyin requires exact-title software copyright registration before review, zero external traffic diversion, zero fake ad stubs). For WeChat uploads, recommend WeChat DevTools' official **Game Deep Protection**.
5. In the final handoff, summarize the original theme, preserved gameplay & Signature Twist, `COMMERCIAL_AUDIT.md` pass summary, and restate clearly that the audit assists technical pre-checks without constituting legal counsel or compliance guarantees.
