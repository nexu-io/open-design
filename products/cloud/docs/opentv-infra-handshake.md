# OpenTV Cloud Architecture & Infra Handshake Contract

Aligned 1:1 with the monorepo multi-service architecture (`opengame-api` + independent `opendesign-api` + independent `opentv-api`).

## 1. Directory & Build Isolation

- `services/opentv-api/` — independent TV backend sub-project (standalone dependencies, DB migrations `0001..0010`, migrate job, Hono HTTP API, generation and media workers). Never imports `src/`, `gateway/`, `studio/`, or `packages/opentv-studio/`.
- `packages/opentv-contracts/` — pure TypeScript cross-service contracts only (no DB schemas, no ORM, no business logic).
- `packages/opentv-shared/` — pure OpenTV domain helpers/types shared only between `services/opentv-api/` and `packages/opentv-studio/`.
- `packages/opentv-studio/` — independent TV frontend SPA built to `/opentv-app/` and hosted alongside `studio/` by `opengame-api`. Never imports `studio/`, `src/`, `gateway/`, or `services/opentv-api/`.
- `deploy/Dockerfile.opentv` — builds `api` and `worker-media` targets (`linux/amd64`, `--secret id=npm_registry`, non-root `1000:1000`, read-only rootfs with `HOME=/tmp`, `TMPDIR=/tmp`).
- Database migration Job command:
  ```bash
  node services/opentv-api/dist/db/migrate.js
  ```
  The idempotent job exits `0` on success. Set `DATABASE_URL` to the dedicated PostgreSQL database for the environment (`open_design_tv` in Fixed Test, `opentv` in Lane and Prod). The runtime validates URL syntax only. Lazy runtime migration is prohibited.
- `opentv-worker-gen` reuses the `opentv-api` image (Docker target `api`) with the following command override.
  ```bash
  node services/opentv-api/dist/services/opentv-api/server/cloud/workers/gen/index.js
  ```
- For browser uploads and downloads, set `S3_PUBLIC_ENDPOINT` to the browser-accessible origin. Presigned multipart PUT and GET URLs default to `S3_ENDPOINT`. Server-side S3 operations always use the internal client.

## 2. Ports, Probes & Ingress Routing

- HTTP listener: `BIND_HOST=0.0.0.0`, `PORT=4173`
- Prometheus metrics listener: `METRICS_HOST=0.0.0.0`, `METRICS_PORT=9090` (`GET /metrics`)
- `GET /api/health/live` returns `200` independently of PostgreSQL and Redis.
- `GET /api/health/ready` returns `200` after a successful PostgreSQL query and, when `REDIS_URL` is configured, a Redis `PING`. Either failure returns `503`.
- Main host path split:
  - `/api/opentv/*` -> `opentv-api`
  - `/opentv-app/*` and all other SPA/platform paths -> `opengame-api`
- Cookie-free preview host path split:
  - `/r/*` -> `opentv-api` (no path conflict with Game/Motion `/play/*` or Design `/s/*`, `/p/*`, `/private/*`; non-`/r/*` requests on the preview host return `403 PREVIEW_ORIGIN_ISOLATED` with no `Set-Cookie`).

## 3. Cross-Service Internal HTTP Contracts

| Contract | Env Vars | Target | Endpoint & Header |
| --- | --- | --- | --- |
| **Contract ① · Session Resolve** (`opentv-api` -> `opengame-api`) | `OPENGAME_INTERNAL_BASE_URL`, `OPENGAME_SESSION_RESOLVE_TOKEN` | `opentv-api` & `opengame-api` | `POST /api/internal/session/resolve`, header `x-internal-service-token` |
| **Contract ② · SuperAgent Internal API** (`opengame-api` -> `opentv-api`) | `OPENTV_INTERNAL_BASE_URL`, `OPENTV_SUPERAGENT_SERVICE_TOKEN` | `opengame-api` & `opentv-api` | Prefix `/api/internal/opentv/*`, header `x-internal-service-token` |

Both tokens must be generated independently and restricted to internal `NetworkPolicy` traffic (never exposed on public ALB/Ingress).
