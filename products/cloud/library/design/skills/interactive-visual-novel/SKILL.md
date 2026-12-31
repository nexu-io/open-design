---
name: interactive-visual-novel
description: "Build branching visual novels and choice stories with validated route graphs, localization-ready dialogue data, exact-line saves, backlog, and skip."
---

# Branching Visual Novel & Choice Story Builder

> **Apache-2.0 Adaptation Notice**: Adapted by OpenDesign Contributors (2026) from `gamedev-skills/awesome-gamedev-agent-skills` (`visual-novel` and `dialogue-systems`, Apache-2.0) for OpenDesign Game Studio workflows, Kernel v2 tool contracts, and live-quote gates; see bundled `NOTICE` and `../../LICENSE-open-design`.

Designing route maps, branching dialogue graphs, localization tables, state runners, and playable web/engine VN code requires zero paid media spend. Generating character portraits, expression variants, backgrounds, BGM, or voice lines requires an explicit production request: first discover models, show a live Studio / `dryRun: true` quote for exact counts and settings, and wait for explicit confirmation before calling any paid generation tool.

## 1. User Inputs (1–3 Slots)

1. **Story Premise & Cast (Required)**: Setting, 2–4 core characters, central conflict, and ending scope (kinetic short, branch-and-merge mystery, or multi-route story).
2. **Delivery Format**: Playable Web Visual Novel in OpenDesign Studio (default), engine-ready script graph (`JSON`, `Ink`, or `Yarn Spinner`), or Route & State Architecture Plan.
3. **Optional Art & Length**: Visual style, existing portraits/backgrounds (`opendesign_asset_read`), or target runtime (~200–250 words/min reading speed; meaningful choice every 3–5 min in web shorts or 5–15 min in full chapters).

## 2. Route Architecture & Dialogue System Craft

### A. Route Design & Anti-Explosion Rules
- **Map Routes First**: Define common opening, lock-in branch point (~1/3 through), route endings, and gated true ending with required flags and thresholds.
- **Branch-and-Merge First**: Prevent branch explosion by using branch-and-merge plus flag-reactive lines for mid-story choices; save full diverging routes for major lock-ins and endings.
- **Pay Off Every Choice**: Every decision must trigger at least one visible later callback (line, expression, or option) — never write hollow fake choices.
- **Check Ending Math**: Sum max reachable points per route and set ending thresholds below that ceiling with fair slack.

### B. Data-Driven Graph & Localization
Keep narrative **content** separate from **stage direction** and UI code:
- **Node Contract**: Each node holds `speaker`, stable `lineId`, optional stage cues (`bg`, `chars`, `expression`, `bgm`), and either `choices` (`textId`, `to`, `if`, `set`), `next`, or `end: true` with `endingTag`.
- **Localization Day One**: Store display text in a per-locale string table keyed by `lineId`; leave `>= 30%` text-box expansion room, and never bake dialogue into images.
- **Transition-Safe State**: Keep booleans and counters in one centralized store outside UI widgets. Apply consumable costs (currency, items) on the **choice transition**, never on a revisitable node. Evaluate `if`/`set` with a whitelisted expression parser — never raw `eval()`.

### C. Required Visual Novel Reader Systems

| System | Required Behavior |
| --- | --- |
| **Typewriter Reveal** | Lay out full text first so wrapping never jumps, then reveal by visible character count; 1st press completes line, 2nd advances |
| **Exact-Line Saves** | Persist `{ version, nodeId, lineIndex, variables, scene: { bg, chars, music }, history }` in slots + autosave before choices |
| **Persistent Store** | Keep `seenLineIds` and unlocked endings/galleries in global persistent storage shared across all saves |
| **Skip & Auto** | Skip defaults to **seen lines only** and always stops at unseen lines and choices; auto scales delay by line length and pauses at choices |
| **Backlog** | Scrollable 100–200 line ring buffer showing speaker, text, and optional voice replay |

## 3. OpenDesign Kernel v2 Workflow

1. **Inspect Context**: Check existing game project files or assets via `opendesign_project_read(studio="game", ...)`, `opendesign_asset_read`, and mounted workspace file reads.
2. **Lock Route Spec**: Confirm the route diagram, cast list, flag thresholds, and ending tags before authoring full chapters or generating art.
3. **Author Script, Runner & UI**: Create or open the Game Studio project via `opendesign_project_write(studio="game", ...)` / `opendesign_project_read`, then author `story.json`, `strings.json`, sandboxed runner, stage presenter (left/center/right slots, expression swaps, background dissolves), reader HUD (saves, backlog, skip-read-only, auto, text speed), and a graph validator directly inside the mounted workspace project directory (using `opendesign_file_write` only in Motion Studio or local MCP sessions that support it for games).
4. **Optional Art / Audio**: Only on explicit request, discover models (`opendesign_discover`), confirm a live `dryRun: true` quote, run `opendesign_capability_run` + `opendesign_job_read`, and register assets (`opendesign_asset_write`).
5. **Verify & Present**: Run `opendesign_verify(studio="game", ...)` and workspace validator scripts to confirm zero dangling targets, zero dead ends, zero undeclared variables, breadth-first reachability of every planned `endingTag`, exact-line save/load at a choice, and skip halting at unseen lines; deliver via `opendesign_present`.

## 4. Guardrails & QA Checklist

- [ ] Automated graph walk verifies zero broken links, dead ends, undeclared flags, and 100% ending reachability.
- [ ] Typewriter reveal never jumps lines; all strings live in keyed locale tables (zero hardcoded UI prose or baked text).
- [ ] Save/load resumes exact line, flags, and stage; skip halts on unseen text in a fresh profile.
- [ ] Zero raw `eval()` usage; live quote approved before any paid portrait, background, or voice generation.

## Cost & Approval Gate

- Distinguish advisory planning from an explicit production request: deliver structured plans, specs, or audits first when the user asks for review.
- Before any paid media generation (`opendesign_capability_run`), inspect configured models via `opendesign_discover`, present the current quote (model, count, and estimated units) for explicit user approval, and never hardcode fixed dollar unit prices.
