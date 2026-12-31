---
name: game-level-and-feel-polish
description: "Audit and polish game level pacing, traversal metrics, gating reachability, and combat feel with trauma shake, hit-stop, easing, and safety toggles."
---

# Game Level Pacing & Combat Feel Polish

> **Apache-2.0 Adaptation Notice**: Adapted by OpenDesign Contributors (2026) from `gamedev-skills/awesome-gamedev-agent-skills` (`level-design` and `game-feel`, Apache-2.0) for OpenDesign Game Studio workflows, Kernel v2 tool contracts, and live-quote gates; see bundled `NOTICE` and `../../LICENSE-open-design`.

Code audits, level-graph checks, pacing tuning, and game-feel edits are zero-spend code/text operations. If the user explicitly requests bespoke VFX sprites, SFX, or reference art, discover models first, obtain a live Studio / `dryRun: true` quote for exact quantity and settings, show the total, and wait for explicit approval before calling any paid tool.

## 1. User Inputs (1–3 Slots)

1. **Target Game or Level (Required)**: Workspace project (`opendesign_project_read` / `opendesign_file_read`) or playable mechanic/level brief.
2. **Polish Scope**: Level Pacing & Reachability, Combat / Action Feel ("Juice"), or Both.
3. **Engine / Runtime**: Web (`HTML5 Canvas`, `Phaser`, `PixiJS`, `three.js`), `Godot`, `Unity`, or engine-neutral specs.

## 2. Level Pacing, Metrics & Reachability Craft

Validate metrics, pacing, and gating on untextured blockouts *before* art dressing, and re-run after geometry edits.

1. **Measure Real Controller Metrics**: Never size gaps solely from formulas (`h = v^2 / 2g`). Fixed steps, fall gravity, air accel, and collider width alter real apex, reach, and airtime. Measure live full jump and short hop:
   - Critical-path gaps/ledges: `<= 0.70x` measured reach.
   - Optional challenges: `0.85x–0.95x` measured reach.
2. **Sawtooth Pacing & Teaching Loop**: Author rooms as beat data (`{ room, type: "teach"|"combat"|"rest"|"climax", intensity: 0..1 }`):
   - Introduce each mechanic in a low-cost `teach` beat before developing, twisting, and testing under pressure.
   - Cap consecutive high-intensity (`>= 0.7`) beats at 2; place a `rest` / save beat right before `climax`.
   - Guide navigation with sightlines, lighting contrast, leading lines, and landmarks rather than invisible walls.
3. **State-Aware Gating & Soft-Lock Check**: Model directed exits (`{ to, needs }`) and `grants`, then search `(room, sorted_held_keys)` states (flood-fill misses keys locked behind their own door). Confirm goal reachability in valid key order and verify every one-way drop room can reach an exit or save point.

## 3. Combat & Action Game Feel ("Juice") Craft

Add feedback strictly as a visual/audio layer over working mechanics — never shake collision bodies or stall gameplay logic.

### Event-Driven Feedback Tiers

Hook discrete events (`hit`, `landed`, `dashed`, `picked_up`, `died`) into one `feedback(tier, pos)` dispatcher instead of per-frame polling:

| Tier | Trauma | Hit-Stop | Particles | Extra | Examples |
| --- | --- | --- | --- | --- | --- |
| `small` | `0.10–0.20` | none | `0–4` | tick SFX | footstep, coin, hover |
| `medium` | `0.30–0.50` | `0.04–0.06s` | `6–12` | 1–3f white flash | normal hit, land, pickup |
| `large` | `0.70–1.00` | `0.10–0.15s` | `20–40` | flash, zoom, pop | crit, boss hit, death |

### Core Implementation Rules

- **Trauma Shake**: Accumulate `trauma` in `[0, 1]`, decay linearly on **real/unscaled time**, and drive `shake = trauma^2 * strength` with smooth noise or summed incommensurate sines (never per-frame random buzz) on camera offset or a visual child — never physics bodies.
- **Single-Owner Hit-Stop**: Keep one central time-scale owner tracking `until = max(until, now + duration)` in real time and saving `previousScale`. Restore only after the latest deadline expires so overlapping hits 30 ms apart never corrupt time scale. Keep freezes `<= 0.15s`, buffer input, and run UI tweens + shake decay unscaled.
- **Squash, Stretch & Easing**: Apply area-preserving squash/stretch (`1.25x, 0.80x`) to a visual child, killing active tweens first so rest scale never drifts (`Back Out` pop, `Cubic/Quad Out` settle, `Cubic In` anticipation).
- **Mandatory Accessibility**: Ship shake strength (`0–100%`), reduce camera motion (no roll/zoom), and reduce flashing (static tint; cap large flashes `<= 3/sec` per WCAG 2.3.1). Feedback must read with toggles reduced and audio muted.

## 4. OpenDesign Kernel v2 Workflow

1. **Inspect & Diagnose**: Inspect the game project (`opendesign_project_read(studio="game", ...)` and mounted workspace files), audit metrics, room graph, beat curve, and combat hooks, and report concrete issues first.
2. **Implement**: Create or open the Game Studio project (`opendesign_project_write(studio="game", ...)` / `opendesign_project_read`) and edit the mounted game project files directly in the workspace sandbox (using `opendesign_file_write` only in Motion Studio or local MCP sessions that support it for games) to wire beat/graph data, reachability + pacing checks, tiered feedback, real-time trauma shake, single-owner hit-stop, and safety toggles.
3. **Optional Media Polish**: Only on explicit request, discover models (`opendesign_discover`), confirm a live `dryRun: true` quote, run `opendesign_capability_run` + `opendesign_job_read`, and save via `opendesign_asset_write`.
4. **Verify & Present**: Run `opendesign_verify(studio="game", ...)` and workspace tests to confirm zero soft-locks, valid pacing, overlapping hit-stops restoring `1.0`, trauma decaying to `0`, and zero errors; deliver via `opendesign_present`.

## 5. Guardrails & QA Checklist

- [ ] Required jumps stay `<= 0.70x` measured reach; `(room, held_keys)` reachability passes with zero soft-locks.
- [ ] Pacing opens with `teach`, caps consecutive spikes, and places a `rest` beat before `climax`.
- [ ] Shake never alters collision hitboxes; overlapping hit-stops restore exact prior time scale; tweens settle to rest.
- [ ] Shake, camera-motion, and reduce-flashing (`<= 3` flashes/sec) toggles are wired and verified.

## Cost & Approval Gate

- Distinguish advisory planning from an explicit production request: deliver structured plans, specs, or audits first when the user asks for review.
- Before any paid media generation (`opendesign_capability_run`), inspect configured models via `opendesign_discover`, present the current quote (model, count, and estimated units) for explicit user approval, and never hardcode fixed dollar unit prices.
