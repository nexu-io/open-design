# Workflow Apps Standalone Service — Infra Handshake Contract

Aligned with `docs/opentv-infra-handshake.md` and `deploy/Dockerfile.opendesign` so **both backend and frontend** for `/apps/:slug` (starting with `/apps/drama-ad`) deploy independently of `opengame-api`.

## 1. Directory & Build Isolation

- `services/workflow-apps-api/` — independent Hono API + background worker + idempotent PostgreSQL migration CLI. Never imports `src/`, `gateway/`, `studio/`, or `packages/workflow-apps-web/`.
- `packages/workflow-apps-web/` — independent Vite React SPA (`base: '/workflow-apps-ui/'`) compiled inside `deploy/Dockerfile.workflow-apps` and served directly by `workflow-apps-api`. Never imports `studio/`, `src/`, `gateway/`, or `services/workflow-apps-api/`.
- `packages/workflow-apps-contracts/` — pure TypeScript types, local DOCX/TXT parser, AI Director Skill markdown, and iframe `postMessage` bridge contract.
- `packages/cloud-amr-kit/` — reusable shared Node package for Contract ① session resolution (`POST /api/internal/session/resolve` with singleflight coalescing & CSRF) and direct AMR LLM/media/upload HTTP calls.
- `studio/src/apps/WorkflowAppsHostPage.tsx` — thin iframe host shell mounted behind `WORKFLOW_APPS_STANDALONE_ENABLED=true` (`cloud-features: workflowAppsStandalone`).

## 2. Container Image & Commands (`deploy/Dockerfile.workflow-apps`)

Single `linux/amd64` non-root (`1000:1000`) read-only-rootfs image containing Node 24, `ffmpeg`, `fontconfig`, Noto CJK fonts, `workflow-apps-api/dist`, and `workflow-apps-web/dist`:

- **Pre-deploy Migration Job (idempotent, exit 0)**:
  ```bash
  node services/workflow-apps-api/dist/services/workflow-apps-api/src/db/migrate.js
  ```
- **API + Self-hosted UI Deployment**:
  ```bash
  node services/workflow-apps-api/dist/services/workflow-apps-api/src/server.js
  ```
- **Dedicated Worker Deployment** (recommended 2 vCPU / 2–4 GiB RAM for FFmpeg):
  ```bash
  node services/workflow-apps-api/dist/services/workflow-apps-api/src/worker.js
  ```

## 3. Ports, Probes & Ingress Routing

- HTTP listener: `BIND_HOST=0.0.0.0`, `PORT=4173`
- Prometheus metrics listener: `METRICS_HOST=0.0.0.0`, `METRICS_PORT=9090` (`GET /metrics`)
- `GET /api/health/live` -> `200` unconditionally
- `GET /api/health/ready` -> `200` when PostgreSQL (and optional Redis) are healthy; `503` otherwise
- Main host Ingress path split:
  - `/api/workflow-apps/*` -> `workflow-apps-api:4173` (`proxy-body-size >= 2m`)
  - `/workflow-apps-ui/*` -> `workflow-apps-api:4173`
  - `/apps/*` (Studio outer shell) and all other paths -> `opengame-api`

## 4. Required Environment & Cross-Service Contracts

| Env Var | Purpose |
| --- | --- |
| `DATABASE_URL` | Dedicated PostgreSQL database (`workflow_apps` / `open_design_workflow_apps`) |
| `REDIS_URL` | Optional Redis for readiness check |
| `S3_BUCKET`, `S3_REGION`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | S3 bucket scoped to `workflow-apps/*` prefix |
| `OPENGAME_INTERNAL_BASE_URL`, `OPENGAME_SESSION_RESOLVE_TOKEN` | Contract ① session resolution (`POST /api/internal/session/resolve`, header `x-internal-service-token`) |
| `APP_PUBLIC_ORIGIN` | Allowed same-origin CSRF origin (e.g. main Studio origin) |
| `AMR_API_INTERNAL_URL`, `AMR_LINK_INTERNAL_URL`, `AMR_INTERNAL_TOKEN` | Direct AMR media + `/v1/chat/completions` user-billed calls |
| `WORKFLOW_APPS_STANDALONE_ENABLED=true` *(on `opengame-api`)* | Enables `<WorkflowAppsHostPage />` iframe cutover in staging/preview lanes; keep `false` on production `/apps/drama-ad` until the Phase-2 parity checklist below is complete (flipping back to `false` reverts to legacy `/motion-api/apps/*` in < 1 minute) |

## 5. Phase-1 Rollout Gate & `#1965` Parity Checklist

This service ships in **Phase 1** behind `WORKFLOW_APPS_STANDALONE_ENABLED=false` (default off). Zero legacy `/apps/drama-ad` traffic changes until the flag is explicitly enabled.

### Included in Phase 1 (staging / infra bring-up ready)
- Contract ① host session resolution, same-origin CSRF, PAT scope guards, and workspace concurrency cap.
- Direct AMR LLM/image/video orchestration, turnaround checkpoint confirmation, per-shot reroll, FFmpeg stitch + Noto CJK subtitle burn-in, HTTP 206 Range streaming, and ZIP export.
- Independent PostgreSQL migration CLI, S3 storage, Prometheus `/metrics`, and self-hosted Vite SPA under `/workflow-apps-ui/`.

### Deferred to Phase-2 Parity PR (required before enabling `WORKFLOW_APPS_STANDALONE_ENABLED=true` in production)
`cloud/opendesign` (`#1965`) added advanced `/apps/drama-ad` features on the legacy host path that are **intentionally out of scope for Phase 1** and must be ported before production traffic cutover:
1. **Authored timeline & commerce-dialogue template planner**: `planDramaScript` / `templateTimeline`, `lockedTimeline`, `requiredOnScreenSpeakers`, `timingMode`, and per-beat `deliveryGuide` injection in `services/workflow-apps-api/src/orchestrator/planner.ts`.
2. **Product reference photo staging**: `POST /drama-ad/product-photo` route, runner `hasProductReference` wiring, `shared/drama-ad-video-options.ts` reference-role parity, and SPA upload UI.
3. **Paid/split retries & clip recovery**: `recover-clips` route, `expectedFailedClips` / `retrySplits` handling on shot reroll, and corresponding paid-retry confirmation & recovery controls in `packages/workflow-apps-web`.
4. **Validated Python finishing pipeline**: `prepareDramaFinish` / `finishDramaVideo`, `validateDramaClips` / `validateDramaDelivery`, `drama_caption_sync.py`, and Python 3 + NumPy runtime in `deploy/Dockerfile.workflow-apps`.

**Rollout rule**: Deploy `workflow-apps-api` and validate Infra/staging end-to-end with `WORKFLOW_APPS_STANDALONE_ENABLED=true` only in isolated staging/preview lanes; keep `WORKFLOW_APPS_STANDALONE_ENABLED=false` in production until all four Phase-2 parity items land and pass E2E parity sign-off.
