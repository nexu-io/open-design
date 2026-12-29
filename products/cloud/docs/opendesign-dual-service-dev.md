# OpenDesign Dual-Service Local Development & Debugging Guide

OpenDesign Cloud runs inside this monorepo as an **isolated dual-service architecture** (`opengame-api` + `opendesign-api`) sharing one public app origin and one cookie-less preview origin via path-based routing:

| Host | Path Prefix | Target Service |
| --- | --- | --- |
| App origin (`APP_PUBLIC_ORIGIN`) | `/api/design/*` (including `/api/design/workspaces/:id/archives/*`) | `opendesign-api` (`services/opendesign-api/`) |
| App origin (`APP_PUBLIC_ORIGIN`) | All other paths (`/`, `/auth/*`, `/api/*`, `/motion-api/*`) | `opengame-api` (`src/` + `gateway/`) |
| Share shell origin (`SHARE_PUBLIC_ORIGIN`, optional — e.g. `https://open-design.app`) | `/s/*`, `/design-share/*`, `/api/design/shares/*`, `/api/design/share-auth/*` | `opendesign-api` (serves standalone 1:1 Share Web SPA + isolated `share-auth` + public comments; returns `403 SHARE_ORIGIN_ISOLATED` on main-site APIs) |
| Preview origin (`PREVIEW_PUBLIC_ORIGIN`) | `/s/*`, `/p/*`, `/private/*` | `opendesign-api` (zero `Set-Cookie`; opaque iframe sandbox; when `SHARE_PUBLIC_ORIGIN` is set, `/s/*` `302`-redirects to `SHARE_PUBLIC_ORIGIN/s/*`; returns `403 PREVIEW_ORIGIN_ISOLATED` on non-allowlisted paths) |
| Preview origin (`PREVIEW_PUBLIC_ORIGIN`) | All other preview paths | `opengame-api` |

> Legacy `/api/workspaces/:id/archives/*` paths are also accepted by `opendesign-api` and forwarded by the local Studio Vite dev proxy (`APP_DEV_OPENDESIGN_API_ORIGIN`) for backwards compatibility.

> Never commit internal hostnames, session cookies, or tokens. `.env.local` is already ignored by `.gitignore`.

---

## Prerequisites

- **Node.js**: `>= 24` (`26.11.1` matches CI and Dockerfiles).
- **Root dependencies**: run `npm install` at the repository root.
- **OpenDesign API dependencies** (only required for Mode B / Mode C):

```bash
npm --prefix services/opendesign-api install
npm --prefix services/opendesign-api run build
```

---

## Mode A · Frontend & Studio UI Development (Recommended, ~0.5s Startup, Zero Docker)

Use this mode for ~90% of day-to-day UI, copy, layout, and SuperAgent UX work across `studio/src/` and `packages/opendesign-studio/src/`.

1. Add one line to `.env.local` at the repository root pointing to a deployed dual-service lane (or fixed test environment):

```bash
APP_REMOTE_STUDIO_ORIGIN=https://<your-dual-service-lane-host>
```

2. Start Studio Vite HMR:

```bash
npm run dev
```

   - Or override the target lane / local port directly from the CLI without editing `.env.local` (useful if port `5173` is already in use):

```bash
npm run dev -- --target=https://<your-dual-service-lane-host> --port=5174
```

3. Open `http://127.0.0.1:5173/design/prototype` (or your chosen `--port`) in a standard desktop browser:
   - Edits in both `studio/src/` and `packages/opendesign-studio/src/` hot-reload immediately.
   - Sign in directly from the page (or open `/__dev-auth`) to complete the loopback OIDC handoff (`/auth/desktop/start` -> `/__dev-auth/callback` -> `POST /auth/desktop/exchange`) and use real OIDC sessions, SuperAgent (Pilot), AMR models, and `/api/design/*` on the target lane.
   - Vite automatically syncs `<meta name="cloud-features">` (including `opendesignCloud`) and rewrites `Origin`/`Referer` so cookie-authenticated writes pass CSRF checks.
   - **Quick verification**: after sign-in, confirm the model selector on `/design/prototype` is populated (or `GET /cloud-api/agent-runtimes` returns `status: "online"` with a non-empty `models` list).
   - **Troubleshooting local sign-in**:
     - Keep using `127.0.0.1` consistently (avoid mixing `localhost` and `127.0.0.1`), and sign in with a standard desktop browser (some sandboxed/automated browsers block cross-origin redirects from an HTTPS lane back to `127.0.0.1`).
     - If you switch target lanes, the remote Redis cache resets, or `GET /cloud-api/agent-runtimes` shows Pilot `offline` / empty `models` after sign-in, open `http://127.0.0.1:<port>/__dev-auth`, click **Clear & Use Guest Mode**, then click **Sign in with Studio and return to the local preview** to mint a fresh session with AMR Pilot identity cached.

---

## Mode B · Local `opendesign-api` + Studio HMR (Hybrid Backend Debugging)

Use this mode when modifying `services/opendesign-api/` while keeping Studio HMR local:

1. Start Postgres (and Redis/S3 if testing readiness probes or archive uploads), then run the independent `opendesign-api` migrations (**never rely on runtime lazy migrations**):

```bash
DATABASE_URL="postgres://<od_user>:<od_pass>@127.0.0.1:5432/opendesign_dev" \
  node services/opendesign-api/dist/db/migrate.js
```

2. Start `opendesign-api` on a local port (for example `4174`):

```bash
NODE_ENV=development \
AUTH_MODE=dev \
ALLOW_INSECURE_DEV_AUTH=true \
BIND_HOST=127.0.0.1 \
PORT=4174 \
METRICS_PORT=9091 \
APP_PUBLIC_ORIGIN=http://127.0.0.1:5173 \
PREVIEW_PUBLIC_ORIGIN=http://localhost:4175 \
DATABASE_URL="postgres://<od_user>:<od_pass>@127.0.0.1:5432/opendesign_dev" \
SHELF_BASE_URL=http://127.0.0.1:4180 \
OPENGAME_INTERNAL_BASE_URL=http://127.0.0.1:4173 \
OPENGAME_SESSION_RESOLVE_TOKEN="<dedicated-contract1-token-min-16-chars>" \
OPENDESIGN_SUPERAGENT_SERVICE_TOKEN="<dedicated-contract2-token-min-16-chars>" \
DESIGN_PRIVATE_PREVIEW_SECRET="<dedicated-secret-min-32-chars>" \
  node services/opendesign-api/dist/server.js
```

3. Launch Studio Vite with `APP_DEV_OPENDESIGN_API_ORIGIN` so `/api/design/*` routes to your local `opendesign-api`:

```bash
APP_DEV_OPENDESIGN_API_ORIGIN=http://127.0.0.1:4174 npm run dev
```

---

## Mode C · Full Local Dual-Service Stack (Isolated Dual DBs, Zero Remote Dependency)

Use this mode to verify cross-service contracts, DB role isolation, preview origin isolation, and `/agent/<conversationId>` E2E flows completely offline.

### 1. Provision Two Mutually Isolated PostgreSQL Databases & Roles

Start Docker Postgres + Redis + S3 (e.g. via `deploy/docker-compose.services.yml`) and create two separate databases whose roles cannot connect to each other's database:

```sql
CREATE ROLE opengame_dev LOGIN PASSWORD 'opengame_dev_pass';
CREATE ROLE opendesign_dev LOGIN PASSWORD 'opendesign_dev_pass';

CREATE DATABASE opengame_dev OWNER opengame_dev;
CREATE DATABASE opendesign_dev OWNER opendesign_dev;

REVOKE CONNECT ON DATABASE opengame_dev FROM PUBLIC;
GRANT  CONNECT ON DATABASE opengame_dev TO opengame_dev;

REVOKE CONNECT ON DATABASE opendesign_dev FROM PUBLIC;
GRANT  CONNECT ON DATABASE opendesign_dev TO opendesign_dev;
```

### 2. Run Both Independent Migration Jobs

```bash
# 1) opengame DB migrations
DATABASE_URL="postgres://opengame_dev:opengame_dev_pass@127.0.0.1:5432/opengame_dev" \
  node --experimental-strip-types src/db/migrate.ts

# 2) opendesign DB migrations (idempotent; exit 0)
npm --prefix services/opendesign-api run build
DATABASE_URL="postgres://opendesign_dev:opendesign_dev_pass@127.0.0.1:5432/opendesign_dev" \
  node services/opendesign-api/dist/db/migrate.js
```

### 3. Start Both Services with Distinct Internal Contract Tokens

Both internal tokens **must be independent** (`parseConfig` and `opendesign-api` startup reject token reuse):

- **Contract 1 (`opendesign-api` → `opengame-api`)**: `OPENGAME_INTERNAL_BASE_URL` + `OPENGAME_SESSION_RESOLVE_TOKEN` (`POST /api/internal/session/resolve` & `POST /api/internal/session/workspace`, Header `x-internal-service-token`).
- **Contract 2 (`opengame-api` → `opendesign-api`)**: `OPENDESIGN_INTERNAL_BASE_URL` + `OPENDESIGN_SUPERAGENT_SERVICE_TOKEN` (`POST /api/internal/design/*`, Header `x-internal-service-token`).

Example terminal 1 — **`opengame-api`** (port `18770`):

```bash
NODE_ENV=development \
APP_PRODUCT=opengame \
APP_DEPLOYMENT_MODE=cloud \
APP_TRACKING_ENV=test \
STUDIO_CSP_ENFORCE=false \
AUTH_MODE=dev \
ALLOW_INSECURE_DEV_AUTH=true \
MODEL_GATEWAY_MODE=mock \
BIND_HOST=127.0.0.1 \
PORT=18770 \
APP_PUBLIC_ORIGIN=http://127.0.0.1:5173 \
PREVIEW_PUBLIC_ORIGIN=http://localhost:18776 \
DATABASE_URL="postgres://opengame_dev:opengame_dev_pass@127.0.0.1:5432/opengame_dev" \
REDIS_URL="redis://127.0.0.1:6379" \
S3_ENDPOINT="http://127.0.0.1:9000" \
S3_BUCKET="opengame" \
S3_ACCESS_KEY_ID="openmotion" \
S3_SECRET_ACCESS_KEY="openmotion_local_dev" \
OPENGAME_SESSION_RESOLVE_TOKEN="local_contract1_session_token_012345" \
OPENDESIGN_INTERNAL_BASE_URL="http://127.0.0.1:18771" \
OPENDESIGN_SUPERAGENT_SERVICE_TOKEN="local_contract2_superagent_token_6789" \
  node --experimental-strip-types src/entrypoints/api.ts
```

Example terminal 2 — **`opendesign-api`** (port `18771`, requires a local or staging `SHELF_BASE_URL`):

```bash
NODE_ENV=development \
AUTH_MODE=dev \
ALLOW_INSECURE_DEV_AUTH=true \
BIND_HOST=127.0.0.1 \
PORT=18771 \
METRICS_PORT=18779 \
APP_PUBLIC_ORIGIN=http://127.0.0.1:5173 \
PREVIEW_PUBLIC_ORIGIN=http://localhost:18776 \
DATABASE_URL="postgres://opendesign_dev:opendesign_dev_pass@127.0.0.1:5432/opendesign_dev" \
REDIS_URL="redis://127.0.0.1:6379" \
SHELF_BASE_URL="http://127.0.0.1:18772" \
OPENGAME_INTERNAL_BASE_URL="http://127.0.0.1:18770" \
OPENGAME_SESSION_RESOLVE_TOKEN="local_contract1_session_token_012345" \
OPENDESIGN_SUPERAGENT_SERVICE_TOKEN="local_contract2_superagent_token_6789" \
DESIGN_PRIVATE_PREVIEW_SECRET="local_private_preview_secret_0123456789abcdef" \
  node services/opendesign-api/dist/server.js
```

Example terminal 3 — **Studio Vite HMR** (splits `/api/design/*` → `18771`, all other routes → `18770`):

```bash
APP_DEV_STUDIO_BACKEND=http://127.0.0.1:18770 \
APP_DEV_OPENDESIGN_API_ORIGIN=http://127.0.0.1:18771 \
  npx vite --config studio/vite.dev.config.ts --port 5173
```

---

## Architecture Boundaries & Verification Commands

All contributors must preserve the physical directory boundaries enforced by `.oxlintrc.json` and `scripts/check-service-boundaries.ts`:

- `src/**` and `gateway/**` **must not** import `services/opendesign-api/**`.
- `services/opendesign-api/**` **must not** import `src/**`, `gateway/**`, or `studio/**`.
- `packages/opendesign-studio/**` **must not** import `studio/**`, `src/**`, `gateway/**`, or `services/**` (inject host capabilities via `studio/src/opendesign/OpenDesignStudioSurface.tsx`).
- `packages/opendesign-share-web/**` **must not** import `studio/**`, `src/**`, `gateway/**`, or `services/**`; keep its dependencies isolated in `packages/opendesign-share-web/package.json`.
- `packages/opendesign-contracts/**` **must contain pure TypeScript types only** (zero runtime code, zero DB schema/ORM imports).
- Never modify root `package.json` / `package-lock.json` for `opendesign-api` or `opendesign-share-web` dependencies; keep them isolated inside their own `package.json` files.

### Pre-PR Verification Suite

```bash
# 1. Service boundaries, security, i18n, routing, skills & TS syntax checks
npm run check

# 2. Typechecks & Studio production build
npm run typecheck:cloud
npm run typecheck:studio
npm run build:studio

# 3. opengame-side Contract 1 / Contract 2 / boundary tests
node --experimental-strip-types --test tests/cloud/dual-service-opengame-contracts.test.ts

# 4. opendesign-share-web & opendesign-api build, typecheck & full test suite
npm --prefix packages/opendesign-share-web run typecheck
npm --prefix packages/opendesign-share-web test  # builds and verifies the production bundle
npm --prefix services/opendesign-api run build
npm --prefix services/opendesign-api run typecheck
npm --prefix services/opendesign-api test

#    (Optional: include real dual-PG Contract 2 & two-phase offline migration tests)
TEST_OPENDESIGN_DATABASE_URL="postgres://opendesign_dev:opendesign_dev_pass@127.0.0.1:5432/opendesign_dev" \
TEST_OPENGAME_DATABASE_URL="postgres://opengame_dev:opengame_dev_pass@127.0.0.1:5432/opengame_dev" \
  npm --prefix services/opendesign-api test

# 5. Studio navigation tests
npm run test:studio -- studio/src/motion/WorkspacePageNavigation.test.tsx

# 6. Independent opendesign-api Docker image build (read-only rootfs, non-root 1000:1000)
docker build --target api -f deploy/Dockerfile.opendesign -t opendesign-api:local .
```

### Public Share Shell (Three-Origin Online Commenting)

When `SHARE_PUBLIC_ORIGIN` is configured (must be a distinct hostname from both `APP_PUBLIC_ORIGIN` and `PREVIEW_PUBLIC_ORIGIN`), `opendesign-api` serves the standalone 1:1 Share Web SPA (`packages/opendesign-share-web/dist/`) on `SHARE_PUBLIC_ORIGIN`, embeds the untrusted artifact on `PREVIEW_PUBLIC_ORIGIN` in an opaque sandbox (`sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"`, zero `allow-same-origin`, zero `Set-Cookie`), and reads/writes public share comments directly to `design_project_comments` (`source = 'public_share'`). When `SHARE_PUBLIC_ORIGIN` is unset, `opendesign-api` stays backwards-compatible and serves the minimal share shell on `PREVIEW_PUBLIC_ORIGIN/s/:token`.

#### Environment Variables (`opendesign-api`)

| Variable | Required When `SHARE_PUBLIC_ORIGIN` Is Set | Purpose |
| --- | --- | --- |
| `SHARE_PUBLIC_ORIGIN` | Yes (to enable 3-origin Share Shell) | Public share shell origin, e.g. `https://open-design.app` (or `https://test-share.open-design.app`) |
| `SHARE_OIDC_ISSUER` | Production | OIDC issuer URL for isolated share-domain sign-in |
| `SHARE_OIDC_CLIENT_ID` | Production | OIDC client ID registered for the share shell callback |
| `SHARE_OIDC_CLIENT_SECRET` | Production | OIDC client secret for `client_secret_post` token exchange |
| `SHARE_OIDC_CALLBACK_URL` | Optional (defaults to `<SHARE_PUBLIC_ORIGIN>/api/design/share-auth/callback`) | Explicit OIDC redirect URI |
| `SHARE_OIDC_SCOPES` | Optional (defaults to `openid profile email`) | OIDC scopes |
| `SHARE_AUTHOR_KEY_SECRET` | Production (or `SESSION_SECRET` fallback) | HMAC-SHA256 secret for pseudonymous `authorKey` derivation |
| `SHARE_TRUST_PROXY_HOPS` | Optional (defaults to `TRUST_PROXY_HOPS`, else `0`) | Trusted reverse-proxy hop count specifically on `SHARE_PUBLIC_ORIGIN` (e.g. `3` when Share traffic traverses `Cloudflare -> ALB -> ingress-nginx -> opendesign-api` while direct-ALB routes stay on `TRUST_PROXY_HOPS=2`) |
| `SHARE_AUTH_DEV_LOGIN` | Local / non-prod only (`true`) | Enables `/api/design/share-auth/dev-callback` without live OIDC; unconditionally blocked when `NODE_ENV=production` |

#### Ingress / ALB Routing & Legacy Redirects

- On the shared `open-design.app` host, forward only the four share shell prefixes listed above to `opendesign-api` without rewriting paths. Keep all other paths with AMR. The shell uses `__Host-od_design_share_session` and `__Host-od_design_share_tx` over HTTPS. Register the new callback URL with the OIDC provider and update any explicit `SHARE_OIDC_CALLBACK_URL` override.
- Keep `PREVIEW_PUBLIC_ORIGIN` routed to `opendesign-api` for `/p/*`, `/s/*`, and `/private/*`; requests to `PREVIEW_PUBLIC_ORIGIN/s/:token` automatically `302`-redirect to `SHARE_PUBLIC_ORIGIN/s/:token`.
- On dedicated hosts that route legacy requests to `opendesign-api`, legacy URLs (`/artifact/:projectId/:slug` and `/cloud/artifact/:projectId/:slug`) automatically `302`-redirect to `/s/:publicToken` once `design_publications.legacy_project_id` and `legacy_slug` are populated during data migration (migration `0015_public_share_shell_and_legacy_redirects.sql`).

### Offline Two-Phase Legacy Data Migration CLI

The offline CLI copies legacy project and version metadata and reuses existing Shelf projects. Run both passes with `--include-comments --include-exports` to copy embedded comments and export records. Add `--dry-run` to preview a pass without writing to the target.

Provide `AMR_DATABASE_URL` for read-only access to `public.workspace_members` or pass `--member-map=/path/to/members.json` on each invocation. A file takes precedence and can contain either an array of rows with `workspace_id`, `app_user_id`, `id`, `status`, `removed_at`, `updated_at`, `created_at` or a JSON object mapping `workspace_id:app_user_id` to a member ID or `{ "memberId": "...", "status": "removed" }`. Refresh the export before Pass 2 to cover new owners.

A missing mapping or ambiguous active membership aborts the pass before any target writes. Check `removedMemberProjects` for projects attributed to the latest historical membership when no active one exists.

```bash
# Pass 1 (after dark release, before cutover) — save watermarkIso from the actual run as T1
OPENGAME_DATABASE_URL="..." OPENDESIGN_DATABASE_URL="..." AMR_DATABASE_URL="..." \
  node services/opendesign-api/dist/scripts/migrate-legacy-design-projects.js \
    --mode=full --include-comments --include-exports

# Pass 2 (immediately after closing legacy /motion-api/design/* writes)
OPENGAME_DATABASE_URL="..." OPENDESIGN_DATABASE_URL="..." AMR_DATABASE_URL="..." \
  node services/opendesign-api/dist/scripts/migrate-legacy-design-projects.js \
    --mode=incremental --since="<T1_ISO>" --include-comments --include-exports
```

---

## Coding Agent Quickstart Prompt

Paste this prompt directly into any coding agent (Codex, Claude Code, Antigravity, Cursor) when onboarding onto `cloud/opendesign`:

```text
You are working on the `cloud/opendesign` branch of `nexu-io/opengame`, which uses a single-repo dual-service architecture (`opengame-api` + `opendesign-api`).

Before making changes or launching local debugging, read:
1. `docs/opendesign-dual-service-dev.md`
2. `docs/local-studio-dev.md`
3. `scripts/check-service-boundaries.ts`

Hard rules you must follow:
- Keep `src/` + `gateway/` (`opengame-api`) and `services/opendesign-api/` (`opendesign-api`) physically isolated: zero cross-directory imports, zero shared DB/schema, zero lazy runtime migrations, zero cross-DB SQL, and zero direct Shelf writes for Design from `opengame-api`.
- Runtime communication between services goes exclusively over:
  - Contract 1 (`opendesign-api` -> `opengame-api`): `POST /api/internal/session/resolve` and `/workspace` (`OPENGAME_SESSION_RESOLVE_TOKEN`)
  - Contract 2 (`opengame-api` -> `opendesign-api`): `POST /api/internal/design/*` (`OPENDESIGN_SUPERAGENT_SERVICE_TOKEN`, strictly distinct from Contract 1)
- Keep `packages/opendesign-contracts/` pure TypeScript types only and keep `packages/opendesign-studio/` free of any imports from `studio/**` (inject host capabilities through `studio/src/opendesign/OpenDesignStudioSurface.tsx`).
- Keep `services/opendesign-api` dependencies strictly inside `services/opendesign-api/package.json` (do not modify root `package.json`).

Help me start local debugging using Mode A (against my remote lane URL) or Mode C (full local isolated dual-DB stack with mock Shelf if I have no lane URL), verify `/design/prototype` and `/agent/<conversationId>` end-to-end, and run `npm run check`, `npm run typecheck:cloud`, `npm run typecheck:studio`, and `npm --prefix services/opendesign-api test` after any edits.
```
