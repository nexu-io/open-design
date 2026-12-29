# OpenTV Local Development & Debugging Guide

This guide covers local development for **TV Studio** (`/studios/tv`) inside the unified `nexu-io/opengame` monorepo (`cloud/opentv` branch).

## Directory Map & Hard Boundaries

| Path | Ownership | What Lives Here |
| --- | --- | --- |
| `packages/opentv-studio/` | TV Frontend (Green) | Standalone OpenTV Vite SPA built to `/opentv-app/` and embedded via iframe. Never imports `studio/`, `src/`, `gateway/`, or `services/opentv-api/`. |
| `services/opentv-api/` | TV Backend (Red) | Independent Hono API (`:4173`), Prometheus metrics (`:9090`), dedicated `opentv` PostgreSQL migrations (`0001..0008`), `IdentityResolver` (Contract 1), SuperAgent internal routes (Contract 2), and media workers. Never imports `src/`, `gateway/`, `studio/`, or `packages/opentv-studio/`. |
| `packages/opentv-contracts/` | Shared Contracts (Yellow) | Pure TypeScript types & protocol constants shared across `opengame-api`, `studio/`, and `services/opentv-api`. Zero DB schema or runtime business logic. |
| `packages/opentv-shared/` | OpenTV Shared Domain | Pure OpenTV types/helpers shared only between `services/opentv-api/` and `packages/opentv-studio/`. |
| `studio/src/motion/TvStudioPage.tsx`<br>`studio/src/motion/tvStudioHost.ts`<br>`studio/src/super-agent/TvCanvasArtifactView.tsx` | Host Thin Adapter (Yellow) | Embeds `/opentv-app/` in `/studios/tv` and mounts TV canvases inside SuperAgent's `ArtifactBrowserPane`. |

> Full multi-service deployment & ingress handshake: see `docs/opentv-infra-handshake.md`.

---

## Mode 1: Frontend / Product / Ops Dual-HMR (Default — Zero Docker)

Use this mode when editing UI, CSS, copy, templates, or SuperAgent host integration under `packages/opentv-studio/web/src/` or `studio/src/`.

### 1. One-time setup

```bash
git checkout cloud/opentv
npm install --ignore-scripts
npm --prefix packages/opentv-studio install --ignore-scripts
```

Set your target cloud staging/lane origin in gitignored `.env.local` (never commit internal hostnames):

```bash
echo 'APP_REMOTE_STUDIO_ORIGIN=https://<your-lane-or-staging-host>' >> .env.local
```

### 2. Start dual HMR

```bash
npm run dev:tv
# Or pass a target explicitly for one run:
npm run dev:tv -- --target=https://<your-lane-or-staging-host>
```

This launches:
- **Unified Studio HMR**: `http://127.0.0.1:5173/studios/tv`
- **OpenTV Studio HMR**: `http://127.0.0.1:5174/opentv-app/` (proxied transparently behind `:5173/opentv-app/*`)
- `/api/opentv/*`, `/cloud-api/*`, SuperAgent (Pilot), and AMR models proxy directly to the target cloud/lane backend.

### 3. Sign in for authenticated / SuperAgent flows

1. Open `http://127.0.0.1:5173/__dev-auth`.
2. Click **Sign in with Studio and return to the local preview** (or paste your `om_session` cookie / Bearer token from the target environment).
3. Open `http://127.0.0.1:5173/studios/tv` — submitting a prompt from TV Home opens `/agent/:chatId` with live SuperAgent streaming on the left and the OpenTV canvas tab on the right.

---

## Mode 2: Hybrid Backend + Frontend Debugging (`services/opentv-api` Local)

Use this mode when editing TV backend routes, SQL migrations, `IdentityResolver`, or internal SuperAgent contracts under `services/opentv-api/`.

### 1. Install dependencies & prepare dedicated `opentv` database

`services/opentv-api` strictly enforces a dedicated database named `opentv` (never share the `opengame` DB or run lazy runtime migrations).

```bash
npm --prefix services/opentv-api install --ignore-scripts

# Example with a local PostgreSQL 16 + Redis + S3/MinIO instance:
createdb opentv  # or create database `opentv` inside your local Postgres container
```

### 2. Build & run the independent migration job

```bash
cd services/opentv-api
./node_modules/.bin/tsc -p deploy/tsconfig.json
cp -r server/db/migrations dist/services/opentv-api/server/db/
cp -r assets dist/services/opentv-api/
mkdir -p dist/db
printf "import { runMigrateCli } from '../services/opentv-api/server/db/migrate.js';\nawait runMigrateCli();\n" > dist/db/migrate.js

export DATABASE_URL="postgresql://<user>:<pass>@127.0.0.1:5432/opentv"
node dist/db/migrate.js
```

### 3. Start `opentv-api` locally (`:4173`)

Configure `services/opentv-api/.env` (gitignored, based on `services/opentv-api/.env.example`) with:
- `DATABASE_URL` (must end with `/opentv`)
- `REDIS_URL`, `S3_*`
- `APP_PUBLIC_ORIGIN=http://127.0.0.1:5173`
- `INTERACTIVE_PREVIEW_PUBLIC_ORIGIN=https://<separate-preview-host>`
- `OPENGAME_INTERNAL_BASE_URL` & `OPENGAME_SESSION_RESOLVE_TOKEN` (Contract 1, when resolving `om_session` via `opengame-api`)
- `OPENTV_SUPERAGENT_SERVICE_TOKEN` (Contract 2, when testing `/api/internal/opentv/*`)

```bash
BIND_HOST=127.0.0.1 PORT=4173 node services/opentv-api/dist/services/opentv-api/server/cloud/index.js
```

Verify health probes:

```bash
curl -fsS http://127.0.0.1:4173/api/health/live   # -> ok
curl -fsS http://127.0.0.1:4173/api/health/ready  # -> ok
```

### 4. Point `dev:tv` `/api/opentv/*` at local `opentv-api` while keeping remote Pilot/SuperAgent

```bash
APP_DEV_OPENTV_API_ORIGIN=http://127.0.0.1:4173 \
  npm run dev:tv -- --target=https://<your-staging-host>
```

---

## Pre-PR Verification Checklist

Run the commands matching your change zone before opening or updating a PR against `cloud/opentv`:

```bash
# 1. OpenTV frontend (packages/opentv-studio)
(cd packages/opentv-studio && ./node_modules/.bin/tsc -p web/tsconfig.json --noEmit && OPENTV_WEB_BASE=/opentv-app/ ./node_modules/.bin/vite build --config web/vite.config.ts)

# 2. OpenTV backend (services/opentv-api)
(cd services/opentv-api && ./node_modules/.bin/tsc -p deploy/tsconfig.json && node --experimental-strip-types --test server/cloud/auth/identityResolver.test.ts)

# 3. Unified Studio + Cloud + Architecture & Policy Gates
npm run typecheck:studio
npm run typecheck:cloud
npm run check
npm run verify -- --ci --base origin/main
node --experimental-strip-types --test tests/opentv-architecture-boundary.test.ts tests/ci-scope.test.mjs
```

> **CI Tip:** If you add any new root test file under `tests/*.test.{ts,mjs}`, register it in `.github/workflows/ci.yml` — otherwise `tests/ci-scope.test.mjs` will fail `Source policy checks`.

---

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Left SuperAgent composer shows orange `Cloud models` dot and `/cloud-api/agent-runtimes` returns `503 CLOUD_BRIDGE_UNAVAILABLE` | Target backend does not have Pilot enabled | Point `npm run dev:tv -- --target=https://<host>` at a staging/lane backend with Pilot enabled, then sign in at `http://127.0.0.1:5173/__dev-auth`. |
| `[dev] OpenTV Studio dependencies not found` | Sub-package deps not installed | Run `npm --prefix packages/opentv-studio install --ignore-scripts`. |
| `DATABASE_URL must select opentv` | `DATABASE_URL` points to `openmotion` / `opengame` instead of `opentv` | Create and select the dedicated `opentv` database (`.../opentv`). |
| `401` / `403` on `/api/opentv/*` writes | Missing browser session or cross-origin CSRF mismatch | Sign in via `/__dev-auth` and access the app via `http://127.0.0.1:5173` (matching `APP_PUBLIC_ORIGIN`). |
| `Source policy checks` fails with `internal-link` | Internal hostname or unpinned Feishu URL committed | Move hostnames into gitignored `.env.local`; never hardcode internal URLs in tracked files. |

---

## Copy-Paste Prompt for AI Coding Agents

Teammates using Claude Code, Codex, Cursor, or Antigravity can paste this prompt directly:

```text
Read docs/opentv-local-dev.md and .agents/skills/studio-local-dev/SKILL.md first.
1. Ensure we are on branch `cloud/opentv` and dependencies for root and `packages/opentv-studio` are installed (`--ignore-scripts`).
2. Check if `.env.local` has `APP_REMOTE_STUDIO_ORIGIN`; if missing, ask me for the staging/lane URL and write it to `.env.local` (never into tracked files).
3. Start local TV Studio dual-HMR with `npm run dev:tv`, verify `http://127.0.0.1:5173/studios/tv` and `http://127.0.0.1:5174/opentv-app/` respond 200, and remind me to sign in at `http://127.0.0.1:5173/__dev-auth` if SuperAgent/authenticated flows are needed.
4. Keep strict architecture boundaries (`services/opentv-api`, `packages/opentv-studio`, `packages/opentv-contracts`, `studio/` thin adapter) and run the Pre-PR Verification Checklist in `docs/opentv-local-dev.md` before committing.
```
