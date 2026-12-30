# Cross-Platform MCP-First Architecture

> Interactive diagram: [Visual Architecture & System Boundaries Diagram (HTML)](architecture-map.html)

OpenMotion is built around a unified **MCP-first, five-layer architecture** so the same creative workspace, tools, Skills, and batch content optimization pipelines operate consistently across:

- **Web & Cloud deployments** (browsers connected to local, Docker, or hosted HTTPS instances)
- **Desktop applications** (macOS, Windows, and Linux Electron clients wrapping a local Node sidecar)
- **External Agents** (local stdio MCP clients such as Codex, Claude Code, Cursor, and DeepSeek Harness, plus remote/cloud MCP clients over Streamable HTTP `/mcp`)
- **Automated Triggers** (webhooks, interval schedules, and manual/API invocations)

```mermaid
flowchart TD
  subgraph L1["Layer 1: Experience Surface (Single React/Vite SPA + PlatformHost Bridge)"]
    WEB["Browser (Local / Docker / Cloud HTTPS)"]
    MAC["Desktop macOS (hiddenInset traffic lights)"]
    WIN["Desktop Windows (hiddenOverlay titlebar)"]
    LIN["Desktop Linux (AppImage / deb / rpm)"]
  end

  subgraph L2["Layer 2: Control Plane & HTTP/SSE/WS Gateway (server.ts)"]
    GW["HTTP API (/motion-api/*, /design-api/*) + Origin/Host Policy"]
    AUTH["Scoped Token Auth (om_mcp_*, om_brg_*, om_trg_*)"]
  end

  subgraph L3["Layer 3: Unified MCP Hub & Automation"]
    STDIO["Stdio MCP Transport (mcp.ts)"]
    HTTPMCP["Streamable HTTP MCP (/mcp, POST/GET/DELETE)"]
    TRG["Triggers Engine (Webhook / Schedule / Manual)"]
  end

  subgraph L4["Layer 4: Agent Orchestration & Compute Plane"]
    SA["Super Agent Orchestrator (gateway/super-agent.ts)"]
    LOCAL["local-direct (Eager local CLI warmup & execution)"]
    BRIDGE["local-bridge (Outbound SSE daemon + install.sh / install.ps1)"]
    REMOTE["remote-service (openmotion-agent-v1 cloud agents)"]
  end

  subgraph L5["Layer 5: Shared Domain Services & Batch Content Optimization"]
    P1["Phase1Service (34 registered openmotion_* tools)"]
    BATCH["Content Batch Engine (mcp-pipeline / agent-optimize / scenario-matrix)"]
    SCEN["Scenario Workflows + Design/Motion/Game/Asset/BrandKit/Media"]
  end

  WEB --> GW
  MAC --> GW
  WIN --> GW
  LIN --> GW

  GW --> HTTPMCP
  GW --> SA
  GW --> TRG
  GW --> BATCH

  STDIO --> P1
  HTTPMCP --> P1
  TRG --> P1
  TRG --> BATCH
  TRG --> SA

  SA --> LOCAL
  SA --> BRIDGE
  SA --> REMOTE
  LOCAL --> P1
  BRIDGE --> P1
  REMOTE --> P1

  BATCH --> P1
  BATCH --> SA
  BATCH --> SCEN
  P1 --> SCEN
```

---

## Core Call Chains

### 1. Internal Web & Desktop App -> Agent -> MCP -> Domain Services

1. **Unified Studio SPA (`studio/`)** renders inside Chrome/Safari/Edge on the web or inside Electron `BrowserWindow` on macOS, Windows, and Linux.
2. **`PlatformHost` (`shared/platform-host.ts` & `studio/src/utils/platformHost.ts`)** detects `window.openmotionDesktop`. On web, controls gracefully fall back to browser downloads and web links; on desktop, native window chrome insets, theme synchronization, auto-updates, log export, and menu commands bridge cleanly over IPC.
3. **Super Agent (`gateway/super-agent.ts`)** routes turns through the selected execution runtime in `gateway/agent-runtimes.ts`:
   - **`local-direct`** (local & desktop): eager warmup on startup (`LocalAgentDirectory.warmup()`) discovers installed local Agent CLIs (Codex, Claude Code, OpenCode, Cursor, Gemini CLI, etc.) and injects the live MCP tool connection (`local stdio` or loopback `http://127.0.0.1:<port>/mcp`).
   - **`local-bridge`** (web/cloud -> user workstation): user runs `install.sh` (macOS/Linux) or `install.ps1` (Windows) or connects from desktop. The bridge daemon keeps an outbound-only SSE connection to `/motion-api/agent-runtimes/bridge/stream`, runs the user's local Agent CLI behind NAT/firewalls, and posts MCP tool calls back to `/motion-api/agent-runtimes/bridge/tool-call`.
   - **`remote-service`** (cloud -> cloud): connects external Agent services speaking the `openmotion-agent-v1` HTTP+SSE protocol, returning `tool.call` frames executed on OpenMotion's shared domain tools.

### 2. External Agents -> Unified MCP Hub -> Domain Services

Both external transports support stateless MCP `2026-07-28`, including `server/discover` and per-request capabilities. Older clients use `initialize` for `2024-11-05`, `2025-03-26`, `2025-06-18`, or `2025-11-25`. Both transports share the same `mcpRegistry('phase1')` definitions, `Phase1Service` tool execution, `workflowResources()`, and `validateInput()` guards:

- **Local Stdio MCP (`mcp.ts`)**: Used by desktop Agent hosts (Codex, Claude Code, Cursor, DeepSeek Harness) and Docker `docker exec`.
- **Streamable HTTP MCP (`POST / GET / DELETE /mcp`, `gateway/mcp-http.ts`)**:
  - Stateless requests use `POST /mcp` with the protocol version and method headers, plus the name header where applicable. See [the protocol details](mcp-phase1-tools.md#mcp-transports-and-versions).
  - Legacy sessions use `Mcp-Session-Id`, optional SSE framing on `POST`, server-push SSE on `GET /mcp`, and session termination on `DELETE /mcp`.
  - Uses SHA-256 hashed scoped Bearer tokens managed in **Settings → Local Agents → Runtimes & Cloud Bridge**. Direct loopback is the only token-free mode. Reverse proxy installations must enable `APP_MCP_REQUIRE_AUTH=1`. The [HTTP authorization contract](mcp-phase1-tools.md#local-gateway-http-authorization) describes discovery and the `read`, `write` and `admin` scopes.

### 3. Batch Content Optimization & Triggers

Batch content optimization exposes one shared capability (`gateway/content-batch.ts`, `shared/content-batch.ts`) across **REST API** (`/motion-api/content-batches`), **MCP** (`openmotion_assets_use` with `action="batch"`), **Super Agent**, and **Triggers** (`openmotion_assets_use` with `action="trigger"`):

- **`mcp-pipeline` mode**: Runs deterministic multi-step MCP tool pipelines across up to 50 items with bounded concurrency (`1..8`), template variable interpolation (`{{item.*}}`, `{{shared.*}}`, `{{steps.<id>.*}}`), per-item fault isolation, `retry_failed`, cancellation, and ZIP bundle export.
- **`agent-optimize` mode**: Dispatches each item through Super Agent (`local-direct`, `local-bridge`, or `remote-service`) with structured optimization rubrics so an AI Agent evaluates, edits, and produces artifacts in parallel.
- **`scenario-matrix` mode**: Executes full multi-step Scenario Workflows (`gateway/scenario-runs.ts`) across a matrix of products, audiences, or locales.
- **Triggers (`gateway/triggers.ts`)**: Fires an MCP tool, Content Batch, or Super Agent turn via authenticated incoming webhooks (`Bearer om_trg_...` or HMAC `X-OpenMotion-Signature: sha256=...`), interval schedules (`>= 60s`), or manual runs. See [Webhook and manual trigger migration](#webhook-and-manual-trigger-migration).
- **Open Design Cloud Web Publishing (`gateway/web-publish.ts`, `gateway/web-publish-bundle.ts`, `gateway/web-publish-ops.ts`, `gateway/design-deploy.ts`)**: Reuses the shared Open Design sign-in (`gateway/account.ts`) to automatically stage and bundle referenced local workspace media (`_shared-assets/`), track SHA-256 content `freshness`, and publish any HTML-expressed OpenMotion deliverable — **Design Studio** pages, **Game Studio** playable HTML games, **Motion** HTML bundles, or standalone `.html`/static folders — via one unified `WebPublishPopover` across Design Studio, Game Studio, and Super Agent's `ArtifactBrowserPane`, as well as `openmotion_assets_use(action="web_publish")`, `openmotion_design_project(action="deploy|deploy_status|unpublish")`, or `/motion-api/web-publish/:kind/:id`, minting stable HTTPS share URLs.

#### Webhook and manual trigger migration

Send webhook requests to `POST /motion-api/triggers/<id>/fire` using the `webhookPath` returned at creation. Choose one authentication method.

- **Bearer authentication is unchanged.** Keep the existing URL and send `Authorization: Bearer <webhookSecret>`.
- **Signed webhooks require migration.** Signatures made with the stored `secretHash` stop working immediately on upgrade. Recreate each signed webhook with the same target, save the new `webhookSecret` shown once at creation, and update the sender with the new callback URL and signing procedure below. Verify delivery before disabling or removing the old trigger. Move any Bearer clients sharing that trigger before retiring it.

To sign a request, use HMAC-SHA256 twice.

1. Use the full webhook secret as the key and the literal string `openmotion/webhook/v2` as the message, both encoded as UTF-8. Keep the raw 32-byte digest as the signing key.
2. Use that binary key to sign the exact request body bytes. Serialize the JSON once and send those same bytes, preserving whitespace and encoding.
3. Encode the second digest as 64 hexadecimal characters and send `X-OpenMotion-Signature: sha256=<hex digest>`.

If you manage the installation, protect and back up `triggers/<id>.hmac` with the registry. Signed delivery requires this per-trigger key file.

**Manual runs** now use `POST /motion-api/triggers/<id>/manual` with editor or management credentials. Reserve `/fire` for webhook delivery. In Studio, **Fire now** uses the manual route even for webhook triggers. Studio handles the scoped manual token automatically when local management is enabled on a direct same-origin loopback connection.

---

## Desktop Client

The desktop client is not part of this project. It lives at the repository root in `apps/desktop`, `packages/` and `packaging`; start from the root `AGENTS.md`. The earlier Electron wrapper that lived in `desktop/` has been removed.

Studio keeps its host detection (`shared/platform-host.ts`, `studio/src/utils/platformHost.ts`) and the server keeps `/auth/desktop/*`, so copies of the earlier wrapper that are already installed continue to load Studio.

---

## Deployment Modes & Unified Development

- **Web dev with HMR**: `npm run dev:web` starts `server.ts` + Vite dev server (`studio/vite.dev.config.ts`) with `/mcp`, `/motion-api`, and WS proxies.
- **Cloud / Self-Hosted Docker**: `docker compose -f deploy/docker-compose.cloud.yml up -d` runs OpenMotion in `APP_DEPLOYMENT_MODE=cloud` behind your TLS reverse proxy, exposing `/mcp` with mandatory Bearer token auth and accepting `local-bridge` workers from macOS, Windows, and Linux workstations.

---

## Reference Architecture Patterns & Acknowledgements

The cross-platform, runtime-bridge, and desktop architecture draws on proven engineering patterns from the following open-source projects:

- **[Multica](https://github.com/multica-ai/multica)**: Control-plane vs compute-plane separation and outbound-only local runtime bridge daemon enabling cloud workspaces to drive local CLI Agents safely without inbound firewall ports.
- **[LobeHub](https://github.com/lobehub/lobehub)**: Single React/Vite web and Electron desktop application sharing UI modules through a thin platform-capability abstraction, supporting both local stdio and remote Streamable HTTP MCP connections alongside channel-based updates.
- **[T3 Code](https://github.com/pingdotgg/t3code)**: Lightweight Electron shell managing a local Node backend, strict `contextBridge` preload APIs (`fullscreenchange` synchronization), OS-aware hidden titlebars/caption overlays, and multi-architecture macOS/Windows/Linux packaging.
- **[Open Design](https://github.com/nexu-io/open-design)**: Sidecar health handoff, frameless branded startup splash window, structured segmented desktop log files with crash-marker detection, native support menus, and safe updater handoff that closes child sidecars prior to relaunch.
- **[Paradev](https://github.com/paradevai/paradev)**: Multi-agent parallel orchestration and programmatic/MCP-accessible task automation across isolated creative workspaces.
