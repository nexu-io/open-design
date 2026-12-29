> Written for OpenMotion; see [source and execution notes](../PROVENANCE.md).

# Adaptive Pipeline, Gates, and Stop-Loss

**Scope:** Optional deep reference for `Full Track` multi-pass builds. Track routing lives in `openmotion://workflow/game/start` (single owner). Gates block on broken rules, Hard Fail violations, or off-brief drift — never on minor polish.

## Track Selection (Mirrors `start`)

| Track | When to Use | Workflow |
|---|---|---|
| **Fast Track** | Solo 2D builds and focused template edits with up to 4 visuals plus BGM/SFX (audio alone never escalates) | Inline style prefix + 3–5 invariants → build core + `config` + feel → single consolidated verification (`validate`, `playtest`, `simulate` if `logic.js`) + capped 1-pass visual polish → cover & deliver |
| **Full Track** | `realtime-3d`, multi-level `strategy-combo`/`sandbox-explore`, explicit `playable-ad`, or `>= 5` generated visual/3D assets | Brief `design/plan.md` (+ `design/assets.csv` for multi-asset batches) & concurrent asset launch → build chassis + integrate real assets in one pass → consolidated verification & fresh-eyes visual review → deliver |

## Full Track — Elastic Parallel Pipeline

Avoid writing the entire presentation layer twice (graybox then full rewrite) unless the core mechanic itself is highly experimental:

1. **Plan & Launch Assets Concurrently.** Write one brief `design/plan.md` (with pinned English style prefix) and `design/assets.csv` when batching multiple assets. If generating paid media, obtain one upfront spend confirmation when required (skip if already granted or managed by Studio/host generation consent settings) and **submit the independent asset batch concurrently** right away.
2. **Build Core & Integrate Once.** While cloud media jobs run, author the core rules/physics, input layer, `window.__omGame` (`getState`, `getStats`, `sendAction`, `runSelfTests`), and `config` block. Once jobs finish, inspect via batch contact-sheet `read` (and `scripts/game-glb-inspect.mjs` for 3D GLBs) and wire completed assets directly into the live scene in one clean integration pass (pass literal `/motion-api/...` URLs directly to loaders — never guard with `startsWith('/')`).
   - *Optional micro-prototype*: Only pause for a stripped-down graybox check first when the core mechanic or level generator is genuinely uncertain and needs early rule proof before investing in presentation.
3. **Consolidated Verification & Independent Visual Review.** Run the verification stack matched to your architecture (below), capture multi-point gameplay screenshots (`{ type: "action", action }` + `{ type: "screenshot", label }`), and perform a fresh-eyes review against `design/plan.md` and the contact sheet. Fix all P0 hard defects until passing; once playable with 0 errors, reserve at most **1 focused visual/cohesion/onboarding polish pass** (never 3+ cosmetic loops).
4. **Deliver.** Finish ALL `write_files` first, then run `capture_cover` → `update_meta` → `set_status("ready")` (plus `openmotion_game_publish` only when the user explicitly asks to publish) cleanly inside the turn.

## Verification Boundaries (Match Harness to Architecture)

Reuse the production rules in browser play, self-tests, and deterministic simulation. A template can replay the observations that reach its discrete rules when its renderer owns continuous physics. Verify that route’s score, phase transitions, and outcome. Use real player inputs for full-run and balance claims.

- **Deterministic logic simulation (`openmotion_game_simulate`) — for games with `logic.js`:** With a full rules engine, a balance/solvability harness for discrete/turn/fixed-tick rule games and playable ads. Runs on one fixed seed (`'game-simulation'`), max 100,000 scripted inputs, 32 KiB summary:
  1. **Skilled (`scripts: "reference"`):** Reaches terminal win (`{ over: true, winners: [...] }`). On endless score-chasers with `logic.js`, define a real player-facing win milestone in `config` (with optional post-win endless continue).
  2. **Weak (explicit degraded `GameSimulationStep[]` array):** Progresses partway and struggles or loses (never pass `"degraded"` as a string).
  3. **Idle (`scripts: "idle"`):** Reaches terminal loss (`over: true, winners: []`) within `< 2500` ticks (for untimed turn/puzzle games, use silent `config.idleLossTicks` / `config.idleAutoPassTicks` in `1200–2200` ticks).
- **Browser playtest + Self-Tests (`openmotion_game_playtest`) — for ALL games, primary for `realtime-3d` & `sandbox-explore`:**
  - Put your 3–5 highest-risk project invariants (including scoring, stage transitions, and win/loss where applicable) into **`window.__omGame.runSelfTests()`** returning `{ [checkName]: { pass: boolean, detail?: string } }`. Pass `requireSelfTests: true` for every new or edited game. `GAME_SELF_TEST_FAILED` identifies the missing or invalid suite, or names the failing checks and their details. Fix those rules and rerun the strict playtest before marking the game ready.
  - Consolidate checks into **1–2 focused playtest runs** using explicit per-client `scripts`, `waitForReadyMs` when loading async media/GLBs, `{ type: "action", action }` (dispatching `window.__omGame.sendAction` to reach key visual states directly), and `{ type: "screenshot", label }` (automatically composited into `contactSheetPath` when ≥2 captures exist).
- **Anti-reward-hacking:** Never weaken thresholds to force a green run or let `pilot`/`referenceRoute` cheat hidden state. If headless Chrome/loopback is unavailable, run `validate` (and `simulate` if applicable) and report skipped browser checks honestly.

## Stop-Loss Rules

- **Severity tiers:** **P0 blocking** (errors, freezes, Hard Fail violation, broken self-tests, collapsed FPS, broken cloud asset loading); **P1 experience** (core feel/difficulty/readability/HUD clipping); **P2 polish** (minor details and rare edge cases). Fix every P0 before `ready`; cap visual/P1 polish on an already-playable build to 1 focused pass (at most 3 rounds on complex `Full Track` builds), then hand remaining P2 to the user. If a core loop P0 recurs across 2 rounds, pivot the mechanic instead of endlessly tweaking numbers.

## Reporting P2 to the User

Automated checks raise the floor; final feel belongs to human hands:
- Surface 3–5 highest-leverage `config` parameters in plain language for fast follow-up tuning.
- List at most **five numbered P2 items** (highest impact first, one sentence each) and distinguish verified automated checks from unverified human feel/GPU/audio/touch acceptance.
