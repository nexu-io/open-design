# OpenGame Built-In Semantic White-Box 3D Props

This directory ships 42 lightweight, watertight, Y-up, grounded (`minY ≈ 0`) `.glb` props with parametric `.forma` blueprints and four-view PNG previews for 3D games in OpenGame Studio.

Search the asset catalog for `opengame-kits` to browse the collection across pages, or search by a prop's name or tags. Acquire the selected `opengame-kits:<category>/<name>` ID to use its GLB via a publish-safe asset URL.

| Category | Props |
| --- | --- |
| Characters | Scout drone, stone sentinel, training target |
| Environment | Brazier pillar, castle gate, harbor lighthouse, portal arch, rooftop module, street lamp, treasure chest |
| Mechanisms | Crystal cluster, gear pair, jump pad, trophy chalice |
| Nature | Alpine pine, basalt outcrop, island platform |
| Obstacles | Cargo crate, checkpoint gantry, industrial barrel, road barrier, track ramp |
| Pickups | Charge cell, credit coin, field medkit, relic gem, ward key |
| Towers | Arcane tower, prism obelisk, siege cannon, twin turret |
| Vehicles | Battle tank, cargo van, city bus, drift coupe, hover chopper, rescue speedboat, starfighter |
| Weapons | Aegis shield, battle axe, pulse rifle, runeblade |

## Semantic Material Slots

Every model maps its materials strictly onto these semantic slot names so `prepareModel(gltf.scene, { palette })` / `applySemanticPalette(gltf.scene, palette)` in `templates/game-kits/vendor/VisualKit.js` can restyle any prop at runtime to match a game's visual theme:

- `primary` — main body / hull / masonry surface
- `secondary` — secondary chassis / frame / structural base
- `trim` — metallic trim / stone moldings / hardware
- `accent` — racing stripes / heraldic crests / banners
- `emissive` — energy cores / thrusters / runes / lights
- `glass` — cockpit canopies / lenses / gems

`manifest.json` records the paths, bounds, triangle counts, search tags, parameter defaults and named movable parts. Forma blueprints use Z-up. The compiled GLBs use Y-up.

## Licensing

All `.glb`, `.png`, `.forma`, and `manifest.json` files in this directory are original OpenMotion / OpenGame repository assets licensed under the root repository Apache-2.0 license.
