> Written for OpenMotion; see [source and execution notes](../PROVENANCE.md).

# Adaptive Pipeline, Gates, and Stop-Loss

**Scope:** Optional deep reference for `Full Track` multi-pass builds. Track routing lives in `SKILL.md` (single owner). Gates block on broken rules, Hard Fail violations, or off-brief drift — never on minor polish.

## Track Selection (Mirrors `SKILL.md`)

| Track | When to Use | Workflow |
|---|---|---|
| **Fast Track** | Solo 2D builds and focused template edits with up to 4 visuals plus BGM/SFX (audio alone never escalates) | Inline style prefix + 3–5 invariants → build core + `config` + feel → single consolidated verification (`validate` + sandbox headless Chromium with `params.selfTestReport`, plus Node `logic.js` checks if applicable) + capped 1-pass visual polish → cover & deliver |
| **Full Track** | `realtime-3d`, multi-level `strategy-combo`/`sandbox-explore`, explicit `playable-ad`, or `>= 5` generated visual/3D assets | Brief `design/plan.md` (+ `design/assets.csv` for multi-asset batches) & concurrent asset launch → build chassis + integrate real assets in one pass → consolidated verification & fresh-eyes visual review → deliver |

## Full Track — Elastic Parallel Pipeline

Avoid writing the entire presentation layer twice (graybox then full rewrite) unless the core mechanic itself is highly experimental:

1. **Plan & Launch Assets Concurrently.** Write one brief `design/plan.md` (with pinned English style prefix) and `design/assets.csv` when batching multiple assets. If generating paid media, obtain one upfront spend confirmation when required (skip if already granted or managed by Studio/host generation consent settings) and **submit the independent asset batch concurrently** right away.
2. **Build Core & Integrate Once.** While cloud media jobs run, author the core rules/physics, input layer, `window.__omGame` (`getState`, `getStats`, `sendAction`, `runSelfTests`), and `config` block directly in the mounted project directory. Once jobs finish (`wait_all`), inspect saved outputs (and check 3D `.glb` metadata or bounds/bones via Node in the sandbox) and wire completed files into the live scene via project-relative `./assets/...` paths in one clean integration pass.
   - *Optional micro-prototype*: Only pause for a stripped-down graybox check first when the core mechanic or level generator is genuinely uncertain and needs early rule proof before investing in presentation.
3. **Consolidated Verification & Independent Visual Review.** Run static validation (`validate`) first, then the verification stack matched to your architecture (below), capture at most 3 diagnostic JPEGs (`<= 800 px` wide) in sandbox headless Chromium across entry, active gameplay, and peak/end states, and perform a fresh-eyes review against `design/plan.md`. Fix all P0 hard defects until passing; once playable with 0 errors, reserve at most **1 focused visual/cohesion/onboarding polish pass** (never multi-round cosmetic loops).
4. **Deliver.** Finish all edits in the mounted project directory first, capture `assets/cover.png` and register it with `capture_cover`, update project metadata, and set project status to `"ready"` (running workspace market publish only when the user explicitly asks to publish) cleanly inside the turn.

## Verification Boundaries (Match Harness to Architecture)

Reuse the production rules in browser play, self-tests, and deterministic verification. A template can replay the observations that reach its discrete rules when its renderer owns continuous physics. Verify that route's score, phase transitions, and outcome. Use real player inputs for full-run and balance claims.

- **Deterministic `logic.js` verification in sandbox Node (or browser) — for games with `logic.js`:** With a full rules engine, run a seeded 3-tier balance and solvability sweep directly against `logic.js` for discrete, turn-based, fixed-tick, and playable-ad games:
  1. **Skilled (`referenceRoute`):** Reaches terminal win (`{ over: true, winners: [...] }`). On endless score-chasers with `logic.js`, define a real player-facing win milestone in `config` (with optional post-win endless continue).
  2. **Weak (explicit degraded input sequence):** Progresses partway and struggles or loses.
  3. **Idle (zero/no-op input):** Reaches terminal loss (`over: true, winners: []`) within `< 2500` ticks (for untimed turn/puzzle games, use silent `config.idleLossTicks` / `config.idleAutoPassTicks` in `1200–2200` ticks).
- **Sandbox Headless Chromium + Self-Tests — for ALL games, primary for `realtime-3d` & `sandbox-explore`:**
  - Put your 3–5 highest-risk project invariants (including scoring, stage transitions, kinematics bounds on rigged 3D builds, and win/loss where applicable) into **`window.__omGame.runSelfTests()`** returning `{ [checkName]: { pass: boolean, detail?: string } }`. Execute the suite in headless Chromium and submit the results to `validate` via `params.selfTestReport` (`{ outcome: "verified", checks: [{ name, pass, detail? }] }`) so the server binds the playable-source fingerprint. Fix any missing, empty, malformed, throwing, or failing checks and rerun before marking the game `"ready"`.
  - Consolidate browser verification into **1 focused run** exercising real keyboard/pointer/touch inputs (plus `window.__omGame.sendAction` where helpful to reach specific states), verifying zero console/page/404 errors and zero horizontal overflow at `390×844`, and capturing at most **3 diagnostic JPEGs (`<= 800 px` wide)**.
- **Anti-reward-hacking:** Never weaken thresholds to force a green run or let `pilot`/`referenceRoute` cheat hidden state. If the sandbox browser environment is genuinely unavailable, run `validate` (and Node `logic.js` checks if applicable) and report degraded status (`unverified_env`) honestly.

## Stop-Loss Rules

- **Severity tiers:** **P0 blocking** (errors, freezes, Hard Fail violation, broken self-tests, collapsed FPS, broken asset loading); **P1 experience** (core feel/difficulty/readability/HUD clipping); **P2 polish** (minor details and rare edge cases). Fix every P0 before `ready`; cap visual/P1 polish on an already-playable build to **1 focused pass** (never multi-round cosmetic loops), then hand remaining P2 to the user. If a core loop P0 recurs across 2 rounds, pivot the mechanic instead of endlessly tweaking numbers.

## Reporting P2 to the User

Automated checks raise the floor; final feel belongs to human hands:
- Surface 3–5 highest-leverage `config` parameters in plain language for fast follow-up tuning.
- List at most **five numbered P2 items** (highest impact first, one sentence each) and distinguish verified automated checks from unverified human feel/GPU/audio/touch acceptance.
