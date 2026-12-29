---
name: opengame
description: Build, remix, validate, playtest, and publish playable 2D, 3D, and 9:16 browser games with OpenGame. Search for reusable 2D sprites and 3D models, or retrieve models from a local game. Preview existing game assets in Studio conversations, including models, animations, sprite atlases, maps and sounds. Set up the local OpenGame Studio and stdio MCP connection when missing. Repository development does not trigger game production.
---

# OpenGame

Turn a brief or built-in template into a verified, playable single-player browser game in the local OpenGame Studio, with headless playtesting, cover capture, trailers, and local or web publishing through the same workspace.

## Connect once

Discover the current host's OpenGame MCP tools first: by default both source checkouts and installed runtimes expose **OpenDesign Kernel v2** (15 `opendesign_*` tools, such as `opendesign_discover`, `opendesign_project_read`, `opendesign_project_write`, and `opendesign_publish`, passing `studio="game"`). Only connections explicitly configured with `OPENDESIGN_MCP_KERNEL=legacy` expose legacy `openmotion_game_*` tools. Preserve existing games, credentials, `APP_DATA_DIR`, and unrelated host settings. Do not reinstall a working connection.

If OpenGame is missing or disconnected, read the maintained [OpenGame setup guide](https://github.com/nexu-io/opengame/blob/main/docs/opengame-setup.md) and follow its local source-checkout and MCP instructions. Skip the guide's Skills CLI step when this `opengame` Skill is already installed from `nexu-io/opengame`.

Installing this Skill with Skills CLI installs instructions only. Complete the local source checkout, Studio build, MCP registration, and browser/media prerequisites in the setup guide before claiming production readiness. Local game authoring uses local stdio MCP or authenticated local HTTP MCP at the Studio server's `/mcp` endpoint. The local Studio URL is not a hosted cloud MCP endpoint. Verify native tools in the intended workspace. For hosted media generation, connect through Studio's MCP connection page and authorize the external client with OAuth. Hosted `/mcp` offers external clients `openmotion_media_use` and `openmotion_assets_use`. Pilot edits games through its own turn-scoped tools in the conversation.

With the default OpenDesign Kernel v2 (`opendesign_*`), use the 15 `opendesign_*` tools and `opendesign://workflow/*` resources (passing `studio="game"`), including `opendesign_publish(target="cloud_web", action="publish", studio="game", projectId, requestId)` whenever the user asks to share a playable link with teammates or friends. Legacy connections (`OPENDESIGN_MCP_KERNEL=legacy`) continue to support `openmotion_game_*`, the `openmotion-game` Skill, and `openmotion://workflow/*` URIs.

Installation alone does not request creating a game, editing a project, publishing, or paid media generation. If the user only asked to install or connect, finish setup, report the live Game Studio URL (`/game`), and wait. If they already supplied a game brief or template remix request, continue with it after setup.

## Continue with the matching workflow

Read the selected installed Skill, or its full MCP resource through `resources/read` (or `opendesign_catalog(kind="workflows", action="get", id="<domain>/<section>")` in Kernel v2). Resources remain available when only this entry Skill was installed; do not depend on sibling files in a standalone Skills CLI copy.

| User intent | Kernel v2 MCP resource (`opendesign_*`) | Legacy v1 Skill & URI (`openmotion_game_*`) |
| --- | --- | --- |
| Light and shade a 3D scene for Blender or an interactive Three.js page | `opendesign://workflow/game/rendering` | `openmotion://workflow/game/rendering` |
| Find or extract a model from an installed game or find 2D sprites, tiles, UI art and 3D models in the public catalog | `opendesign://workflow/game/sourcing` | `openmotion-game` / `openmotion://workflow/game/sourcing` |
| Show an existing game asset or link several files for the user to inspect in a Studio conversation | `opendesign://workflow/game/start` | `openmotion-game` / `openmotion://workflow/game/start` |
| Build, remix, re-style, validate, simulate, playtest, capture cover, export a playable ad, Playgama package, or WeChat Mini Game, or publish a playable browser game | `opendesign://workflow/game/start` | `openmotion-game` / `openmotion://workflow/game/start` |
| Integrate `window.OpenDesignGameSDK` (in-game ads, cross-platform saves, lifecycle hooks, haptics/safe-area, share, UI, or score hooks) in a regular game | `opendesign://workflow/game/sdk` | `openmotion-game` / `openmotion://workflow/game/sdk` |
| Rebuild a built-in template or reference genre from scratch for commercial release, store submission, software copyright preparation, or clean-room original remake | `opendesign://workflow/game/remake` | `openmotion-game` / `openmotion://workflow/game/remake` |
| Generate standalone game art, textures, sprites, 3D assets, BGM, SFX, or voice via configured BYOK providers or an OpenDesign account | `opendesign://workflow/media/start` | `openmotion-media` / `openmotion://workflow/media/start` |

Continue directly in that workflow, preserving the user's brief and existing decisions. These are instructions for the same Agent, not recursive tasks or a new intake. The selected workflow owns planning, 3C controls, asset generation, validation, playtesting, and delivery. Read its conditional references only as needed. Technical validation, automated playtesting, and human gameplay acceptance remain separate.
