---
name: opengame-prop-kit
description: >-
  Create, compile, validate, preview, and contribute parametric 3D white-box prop kits with Forma into OpenGame's built-in catalog (`templates/game-kits/props/`). Use when teammates or contributors want to author new `.forma` blueprints, compile semantic `.glb` props + 4-view previews, test parameter bounds, generate QA contact sheets, sync `manifest.json`, or open a catalog PR via `odc`.
---

# OpenGame 3D Prop Kit Production (`opengame-prop-kit`)

Standardize contributor-authored 3D white-box prop kits so any teammate can turn a plain-language prop idea into a verified, recolorable, publish-safe `.glb` asset in `templates/game-kits/props/` and submit it via PR (`Mode A`).

> **Licensing boundary:** This skill lives under `.agents/skills/` (source-checkout contributors only; excluded from OpenGame's distributed packages). The CLI runs `npx -y forma-3d mcp` locally on demand as an offline compiler so **zero GPL-3.0 code or binaries** ever enter OpenGame's shipped runtime or npm bundles.

## 1. Asset Contract (Mandatory for Every Kit)

1. **Original Apache-2.0 geometry only:** Zero copyrighted characters, game IP silhouettes, or real-world brand logos.
2. **Strict 6 semantic material slots:** Every mesh primitive must assign ONLY names from:
   - `primary` — main body / hull / armor
   - `secondary` — base / chassis / stone / dark structural frame
   - `trim` — metal brackets / rims / hinges / barrels
   - `accent` — highlight stripes / insignia / banners
   - `emissive` — glowing energy cores / headlights / runes / screens
   - `glass` — visors / windshields / canopies / lenses (keep opaque/metallic low-roughness, **zero `blendMaterials`**)
3. **Grounded & game-ready scale:**
   - Grounded at `minY = 0` (`|minY| <= 0.03`; in Forma scripts align bottoms with `z0=0` or `align_z0(0)`).
   - Centered around `X = 0, Z = 0`, facing `+X` or `+Z` consistently within its category, meter scale (`~0.4 m` pickups to `~4 m` landmarks).
   - Keep meshes lean: target **400–3,500 triangles** and **<= 150 KB** per `.glb` (hard gate: `<= 350 KB`, zero external URIs).
4. **Blueprint metadata headers (`.forma`):** Place at the top of `templates/game-kits/props/blueprints/<category>/<name>.forma`:
   ```python
   # @title: Cyber Street Lamp
   # @desc: Dual-arm futuristic street lamp with beveled base and glowing light heads
   # @movable: lamp_head
   # @param pole_h = 3.20 | 2.4..4.4 | Lamp post height (m)
   # @tags: city, urban, street, lamp, light, cyber, road
   ```
   - `<category>` and `<name>` must match `^[a-z0-9][a-z0-9_-]*$` (required by `server.ts`'s preview route allowlist).
   - Every node listed in `# @movable:` must match an actual top-level named variable/node in the compiled GLB.
   - Every `# @param` default, min, and max value must compile cleanly under `--strict`.
5. **Package-size hygiene:** Keep the repository's built-in catalog curated for high-reuse 3D game staples (~50–80 kits total). Larger long-tail collections belong in cloud/CDN catalog hosting rather than the npm/desktop installer.

## 2. Mode A Workflow (Compile → Visual QA → Sync Repo → Open PR)

### Step 1: Scaffold or author the `.forma` blueprint

Use `init` to scaffold a valid 6-slot starter blueprint (or write one directly under `templates/game-kits/props/blueprints/<category>/<name>.forma`):

```bash
node .agents/skills/opengame-prop-kit/scripts/prop-kit.mjs init \
  --category environment \
  --name cyber_lamp \
  --title "Cyber Street Lamp" \
  --desc "Sleek dual-arm city lamp with beveled base and emissive light bars" \
  --tags "city,urban,street,lamp,light,cyber,road"
```

Edit the generated `.forma` file to craft the silhouette, bevels, proportions, named movable parts, and numeric parameters.

### Step 2: Compile `.glb`, render 4-view preview, and test parameter bounds

```bash
node .agents/skills/opengame-prop-kit/scripts/prop-kit.mjs build \
  --id environment/cyber_lamp
```

This runs `npx -y forma-3d mcp` in strict mode, exports:
- `templates/game-kits/props/glb/<category>/<name>.glb`
- `templates/game-kits/props/previews/<category>/<name>.png` (`512×512` 4-view render)

It also compiles each declared `# @param` at its `default`, `min`, and `max` values and immediately validates grounding, semantic material slots, `movableNodes`, triangle count, and byte budget. A `# @param` whose range is missing or not written as `<min>..<max>` fails the build instead of skipping its bound checks; fix the range or pass `--skip-param-bounds` deliberately.

> For batch builds pass comma-separated IDs (`--id cat1/a,cat2/b`) or `--all`.

### Step 3: Mandatory visual QA (inspect the 4-view renders)

Generate a labeled contact sheet in `/tmp` (never commit temp images to the repo) and visually inspect every new prop:

```bash
node .agents/skills/opengame-prop-kit/scripts/prop-kit.mjs sheet \
  --ids environment/cyber_lamp \
  --out /tmp/prop-kit-qa.png
```

Verify before proceeding:
- [ ] Crisp, unmistakable silhouette from Front, Right, Top, and Isometric views
- [ ] Zero floating parts, accidental overlaps, or inside-out geometry
- [ ] Clear material slot separation so recoloring with `VisualKit.applySemanticPalette()` looks cohesive
- [ ] Movable sub-parts (turrets, rotors, lids, wheels) are cleanly separated

Iterate on the `.forma` script and re-run `build` + `sheet` until every check passes.

### Step 4: Sync `manifest.json` and run full catalog audit

```bash
node .agents/skills/opengame-prop-kit/scripts/prop-kit.mjs sync \
  --id environment/cyber_lamp

node .agents/skills/opengame-prop-kit/scripts/prop-kit.mjs check
```

`sync` deterministically updates `templates/game-kits/props/manifest.json` (`count`, `totalBytes`, `totalTriangles`, `bounds`, `nodes`, `movableNodes`, `materialSlots`, `params`, and merged `tags`) while preserving unrelated manifest metadata such as existing top-level keys and hand-added asset fields. `check` verifies every asset in the manifest offline with zero network calls, including that each asset's `params` metadata (`name`, `default`, `range`, `label`) still matches its blueprint, and treats GLB-embedded `data:` URIs as self-contained while rejecting external `http(s)` and file URIs.

### Step 5: Run targeted repo tests and open PR via `odc`

```bash
node --experimental-strip-types --test \
  tests/model-catalog.test.ts \
  tests/model-catalog-pagination.test.ts \
  tests/game-3d-vendor-kits.test.ts \
  tests/prop-kit-skill.test.ts

npm run typecheck:backend
npm run storage:check
```

Then confirm `git status` is clean (no temp files in the repo), commit with an **English** commit message, and open a PR targeting `main` via `odc` (never plain `git push` or `gh` on `nexu-io/opengame`):

```bash
odc gh pr create --repo nexu-io/opengame --base main --agent codex \
  --title "feat(catalog): add <name> built-in 3D prop kit" \
  --body "..."
```

Attach or link the rendered 4-view preview PNG(s) in the PR description for visual review.
