# Run OpenGame from source

This guide installs the `nexu-io/opengame` checkout and connects its game tools to a local agent. Use the source checkout for the game workflow described in this repository.

## Prerequisites

- Git, Git LFS, npm and Node.js **26.11.1** (the CI version). `package.json` declares Node.js 22.18.0 or later.
- A local agent with stdio MCP support for AI-assisted creation. Browsing and playing bundled games does not require an agent connection.
- Chrome/Chromium for automated game screenshots and play-tests. Video trailers additionally require FFmpeg/ffprobe and the prepared export runtime.
- Media-provider credentials or an OpenDesign account only when using the corresponding generation or hosting services.

## Install the main OpenGame Skill

When an agent will drive OpenGame, install the official `opengame` Skill in its scope before the agent clones the application, starts Studio, or configures MCP. Browsing and playing bundled games without an agent can skip this section. If the selected agent already has `opengame` installed from `nexu-io/opengame` in the intended profile or project, reuse that installation and continue to [Install and build](#install-and-build). If a different source owns the same Skill name in that scope, stop and report the conflict before running the install command.

For a fresh setup, install the Skill from the lightweight `skills` branch:

```sh
npx --yes skills@1.9.0 add https://github.com/nexu-io/opengame/tree/skills --skill opengame --global --agent AGENT --copy --yes
```

> **Using the unified 15-tool OpenDesign Kernel v2 (`opendesign_*`)?** Source checkouts (`mcp.ts` and `/mcp`) and package-managed installations (`openmotion setup`) both default to the 15-tool `opendesign_*` kernel automatically. You can also install the unified top-level `opendesign` Skill (`--skill opendesign`, covering Game, Design, Motion, and Media Studios), or set `"OPENDESIGN_MCP_KERNEL": "legacy"` in `env` only if an older client requires legacy `openmotion_game_*` tool names.

Use `codex` for Codex and `claude-code` for Claude Code. For DeepSeek Harness (DSH) or any host without a dedicated Skills CLI target, use `universal`. Select only the intended host; for custom or isolated profiles, omit `--global` and run inside that profile or project directory instead of the daily global profile.

If installation fails or times out, stop setup and report the CLI error. Resume only after the official Skill is installed for the selected agent. Respect the CLI's telemetry opt-outs (`DISABLE_TELEMETRY`, `DO_NOT_TRACK`) throughout setup.

## Install and build

### Public main checkout

```sh
git -c filter.lfs.process= -c filter.lfs.smudge= -c filter.lfs.required=false clone --depth 1 --single-branch --branch main https://github.com/nexu-io/opengame.git
cd opengame
git lfs install --local --skip-smudge
npm ci --include=optional
npm run build:studio
```

The shallow clone includes catalog metadata, covers, Tidebreaker, and the featured showcase templates. The full catalog of additional templates is pinned by SHA-256 in `templates/game-downloads.json` and downloaded on demand from immutable R2 bundles into your workspace cache the first time you play or remix a title. Any remaining in-repo template with Git LFS assets also fetches on demand (or manually via `git lfs pull --include="templates/games/<game-id>/**" --exclude=""`). Do not bulk-download unselected templates during setup; fetch a game's assets only when the user plays or remixes it. Optional videos have separate [storage instructions](repository-storage.md).

### Cloud checkout with private SDKs

From the root of your cloud checkout, export the credential-free HTTPS registry URL supplied by the cloud maintainer as `OPENGAME_NPM_REGISTRY`. Run these commands in a shell with registry access (Git Bash on Windows). The helper configures the `@powerformer-internal` scope for this install. Docker and Compose use the same variable. See the [cloud build prerequisites](../deploy/services.md#prerequisites).

```sh
sh scripts/cloud-npm-ci.sh --include=optional && npm run build:studio
```

If you also run npm directly in this checkout, you can save the scope in your npm user configuration. Pass `--no-audit` on those installs.

```sh
npm config set --location=user '@powerformer-internal:registry' "${OPENGAME_NPM_REGISTRY:?Set the cloud SDK registry URL}"
```

## Start a separate workspace

Keep project data outside the checkout. Use the same absolute data directory for Studio and MCP so the agent edits the games you see.

macOS / Linux:

```sh
export APP_DATA_DIR="$HOME/.opengame/workspace"
npm run prepare:account
npm start
```

Windows PowerShell:

```powershell
$env:APP_DATA_DIR = Join-Path $env:USERPROFILE '.opengame\workspace'
npm run prepare:account
npm start
```

Open the exact `previewUrl` returned by startup with `/game` appended (or select **Game Studio**) so the user can browse the template gallery and choose a game. Do not assume a fixed port: the runtime may reuse a compatible service or select another free port.

Browse a template and play it. **Remix** creates an independent editable draft in the chosen workspace. In the integrated Studio, this action can immediately hand the task to the selected local Agent; ensure that the intended Agent and model are selected before starting. The service's draft-creation operation alone does not finish the game. An external-client handoff may instead provide instructions to continue in that client.

## Connect your local agent

Use your client's local stdio MCP configuration. The example below is the JSON format used by clients that support an `mcpServers` object; translate it into the native format for other clients. Replace all placeholder paths with absolute paths, including the Node executable returned by `command -v node` (macOS / Linux) or `(Get-Command node).Source` (PowerShell).

```json
{
  "mcpServers": {
    "opengame": {
      "command": "/absolute/path/to/node",
      "args": [
        "--experimental-strip-types",
        "/absolute/path/to/opengame/mcp.ts"
      ],
      "env": {
        "APP_DATA_DIR": "/absolute/path/to/.opengame/workspace"
      }
    }
  }
}
```

For Windows JSON, escape backslashes (`C:\\Users\\name\\...`) or use forward slashes. In this example, `opengame` is only the client-side connection label. By default, `mcp.ts` exposes the unified 15-tool **OpenDesign Kernel v2** (`opendesign_*`) and `opendesign://workflow/game/start` (matching `/mcp` and `openmotion setup`), while still accepting legacy `openmotion_*` calls server-side for backward compatibility. Verify with `opendesign_discover` (`{"target": "workspace"}`) and `opendesign://workflow/game/start`. Only add `"OPENDESIGN_MCP_KERNEL": "legacy"` to `env` if an older host explicitly requires legacy `openmotion_game_*` tool names in `tools/list`.

Refresh MCP in the selected client. Ask the agent to discover its tools, read the game workflow resource and inspect the draft you selected. A saved configuration is not proof of an active connection; verify that `opendesign_discover` (`{"target": "workspace"}`) — or `openmotion_game_get` when using `OPENDESIGN_MCP_KERNEL=legacy` — can read the intended workspace and draft ID.

Both the [entry Skill](../skills/opengame/SKILL.md) and the [game workflow Skill](../skills/openmotion-game/SKILL.md) are also available directly in the checkout. Installing Skill instructions does not install the application or connect MCP. A cloud-only client cannot reach a local stdio process through this configuration.

## Create and remix

Start from a template's **Remix** action or ask your connected agent to create a single-player game. Supply the target device, core action and visual direction. The agent should read the existing project before editing, implement the game, validate it and play-test the controls.

```text
Use the game workflow to create a portrait puzzle with five short levels.
The player sorts colored rings between poles. Add undo, a restart button
and clear touch controls. Use procedural graphics for this first version.
Validate and play-test it, then give me its local play link.
```

The game service exposes creation, reading, file edits, metadata, validation, simulation, play-testing, cover capture, status, local publication and gameplay trailers. See the current [tool schemas](../shared/game-tools.ts) for exact names and inputs.

## Staying up to date

When running from a clean Git checkout on `main`, creation and generation calls across OpenDesign, OpenGame, and OpenMotion (`opendesign_project_write` with `action: "create"`, `opendesign_capability_run` without `dryRun`, `openmotion_game_create`, `openmotion_create_project`, `openmotion_design_project` with `action: "create"`, `openmotion_capability_run` without `dryRun`, and `openmotion_assets_use` / `openmotion_media_use` with `action: "generate"`) share a single 24-hour check window in `APP_DATA_DIR/.update-check.json` and silently apply newer `origin/main` commits before running. Dependencies and Studio assets are rebuilt only when their input fingerprints change, local copies of installed Skills (including `opendesign`) are refreshed, an idle local backend is restarted cleanly on macOS, Linux and Windows (if active work or an unmanaged backend defers restart, `restartDeferred: true` is returned so the updated backend takes effect on the next restart), and any build failure rolls back automatically to the previous commit.

- **Manual update anytime:** run `npm run update` (or `node --experimental-strip-types scripts/update.ts --apply`) from the checkout root. Use `--check` to inspect status without applying changes.
- **Disable automatic checks:** set `APP_AUTO_UPDATE=0` in the MCP server's `env` block. Local edits or non-`main` branches are never overwritten automatically.

## Generation and sharing

Configure only the providers you intend to use. Available models are discovered from the connected environment; paid image, music or voice generation uses the selected provider or account balance. See the [media workflow](../skills/openmotion-media/SKILL.md).

- **Local publication:** `opendesign_publish` with `target: "local_market"` and `studio: "game"` (or legacy `openmotion_game_publish`) lists the game in this workspace's catalog. Game tools return an absolute link to this OpenGame instance. A localhost URL is only reachable on the machine running it.
- **Public sharing:** `opendesign_publish` with `target: "cloud_web"`, `action: "publish"`, and `studio: "game"` (or legacy `openmotion_assets_use` with `action: "web_publish"` and `targetKind: "game"`) publishes a compressed static snapshot to a live HTTPS link through an authenticated OpenDesign account. Follow the [game sharing guide](../skills/openmotion-game/references/game-flow.md). Check the returned status and final URL; later local edits do not automatically update a published snapshot until you republish.
- **Multiplayer:** new creation is single-player. Existing local room-based projects keep their local server requirement; static hosting does not deploy that server.
- **Trailers:** gameplay capture and video export have additional Chrome/FFmpeg/runtime prerequisites. Automated captures do not establish sound quality, real-device performance or human gameplay acceptance.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| The agent cannot find the game | Match `APP_DATA_DIR` between Studio and the MCP process; use the selected draft's ID. |
| MCP has no game tools | Verify the source path points to this checkout's `mcp.ts`, then refresh discovery in the client. |
| A template cannot be edited | Use **Remix** to create an owned draft first. |
| Play works but automated capture fails | Check Chrome/Chromium availability and loopback access; ordinary play and server-side capture have different requirements. |
| A shared link still shows the previous version | Publish a new static snapshot through the sharing flow. |

If you or your agent reproduce a bug in setup, template downloads or Studio, we welcome a fix via pull request against `main` in [nexu-io/opengame](https://github.com/nexu-io/opengame). Include the steps to reproduce and how you verified the fix. See the [contribution guide](../CONTRIBUTING.md).

[Back to OpenGame](../README.md)
