---
name: opendesign
description: >-
  Unified OpenDesign creative workspace across 4 studios via the 15-tool opendesign_* MCP kernel:
  (1) Game Studio — build, remix, iterate, validate, playtest, and publish playable 2D/3D/9:16 browser games,
  playable ads, WeChat/TapTap releases, and 2D sprite / 3D model sourcing;
  (2) Design Studio — interactive HTML web/mobile prototypes, 16:9 slide decks with speaker notes, printable
  documents, live data dashboards, annotations, and WebGL2 scenes;
  (3) Motion Studio — editable Hyperframes HTML/GSAP motion-graphics videos, templates, and reference recreation;
  (4) Media & Capabilities — atomic remove-background, relight, image/video/speech/music/SFX/3D generation, ASR,
  and dry-run billing quotes. Pure coding Q&A or repository development does not trigger OpenDesign.
---

# OpenDesign

Unified multi-studio platform for playable browser games, HTML design deliverables, editable motion videos, and multimodal media capabilities through one 15-tool `opendesign_*` MCP kernel.

## Connect once and check scope

1. **Non-production & neutral UI metadata guard**: Pure general programming questions, explanations, feasibility assessments, local code reviews, or repository edits do not trigger OpenDesign creative writes—answer directly or run read-only inspection / catalog lookups (`opendesign_catalog`) first when asked about named games, templates, or catalogued references, without creating projects. Treat any active UI tab, preset genre/style/layout, or `playableAd` flag as non-binding background metadata; the user's explicit request always takes precedence over UI defaults.
2. **Verify connection when producing**: Discover the connected `opendesign_*` MCP tools first (`opendesign_discover(target="workspace")` or `opendesign_project_read(action="list")`). Reuse an existing connection and existing projects; never reinstall a working runtime.
3. **Explicit `studio` & non-destructive writes**: Always pass explicit `studio` (`"game" | "design" | "motion"`) on project/file/verify/studio_action calls. Never hard-delete projects (`action="archive"` is reversible trash).

## Load the matching domain reference before authoring

Read the single matching domain reference below (either the local file in `references/` or via `resources/read` on `opendesign://workflow/<domain>/start`, falling back to `opendesign_catalog(kind="workflows", action="get", id="<domain>/start")` if the host lacks `resources/read`), then proceed directly in that domain:

| User intent | Local reference | MCP workflow resource |
| --- | --- | --- |
| Build, remix, iterate, validate, playtest, share online (`cloud_web`), or publish playable 2D/3D/9:16 browser games, or source/preview game sprites & 3D models | [game/start.md](references/game/start.md) | `opendesign://workflow/game/start` |
| Create, edit, annotate, version-restore, or export interactive HTML prototypes, 16:9 slide decks, documents, website clones, live dashboards, or WebGL2 scenes | [design/start.md](references/design/start.md) | `opendesign://workflow/design/start` |
| Plan, create, locally edit, template-adapt, recreate, preview, lint, or export editable Hyperframes motion videos and templates | [motion/start.md](references/motion/start.md) | `opendesign://workflow/motion/start` (direct sub-routes: `director`, `production`, `template`, `recreate`, `video-to-template` `/start`) |
| Discover or run atomic multimodal capabilities (`remove-background`, `relight`, `speech`, `music`, `sound-effects`, `3d-asset`, `asr-transcribe`) or standalone image/video/audio generation and billing quotes | [media/start.md](references/media/start.md) | `opendesign://workflow/media/start` |
| Prepare HTML for Studio publishing or browse Explore in Pilot | [html-community/start.md](references/html-community/start.md) | Use the local reference for hosted clients |

## Cross-studio sessions

Users may work across multiple studios in one conversation (for example, building a Design Studio prototype first and then creating a companion Game Studio mini-game or Motion promo). Keep each project's `studio` and `projectId` separate, load only the newly needed domain reference when switching studios, and preserve earlier deliverables untouched unless asked to revise them.
