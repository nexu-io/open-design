# OpenMotion Cloud & Container Deployment

OpenMotion runs as a container-first, stateless cloud stack backed by **PostgreSQL 17**, **Redis 7** (`noeviction` for BullMQ), and **S3-compatible object storage** (RustFS locally, S3/R2 in cloud).

## Container Architecture

A single multi-target [Dockerfile.services](Dockerfile.services) (`node:26.11.1-bookworm-slim`, matching CI) produces four role-specific images from a shared build cache:

| Target | Contents | Responsibility |
| --- | --- | --- |
| `api` | Node.js + Studio SPA + `/app/fonts/` (**no Chromium, no FFmpeg**) | Stateless HTTP/SSE Studio server, Motion API, and Streamable HTTP `/mcp` endpoint (`read_only` rootfs). |
| `worker-media` | Node.js + `ffmpeg` / `ffprobe` (**no Chromium**) | BullMQ `media-ingest`, `media-generate`, and two-phase `blob-gc` worker (`WORKER_ROLE=media`). |
| `worker-render` | Node.js + `chromium` + `ffmpeg` + Noto fonts + `/app/fonts/` | Isolated BullMQ `render-export` worker (`WORKER_ROLE=render`) with ephemeral `/tmp` hydration and strict env stripping. |
| `catalog-sync` | Node.js + `template-library/` + `library/templates/catalog/` | One-shot Job syncing built-in and repository templates into S3 CAS (`catalog/blobs/{sha256}`) and PostgreSQL. |

Both `api` and `worker-render` bake the exact same `/app/fonts/` catalog (bundled Studio/template fonts and Noto Core/CJK/Color Emoji) so preview typography matches headless Chromium exports without placing browser or media binaries on `api`.

Service images built from this repository default to `APP_PRODUCT=opengame`. The Docker build argument selects the product for both the Vite Studio bundle and the Node service environment. To build OpenMotion, pass `--build-arg APP_PRODUCT=openmotion` to each target, including `studio-sourcemaps` when exporting matching source maps. The OpenMotion-only container publishing workflow passes this argument explicitly.

### Private Vela SDK installation and runtime switch

Run the commands in this guide from `products/cloud`. Use that directory as the BuildKit context so the service Dockerfile can mount the installer from `scripts/`.

The standard Compose build always installs `@powerformer-internal/vela-sdk` in the `api` and `worker-media` images. Their shared build stage uses the `npm_registry` secret supplied by `OPENGAME_NPM_REGISTRY`. Update the exact version and SHA-512 digest together in [the installer](../scripts/install-vela-sdk.sh) and rebuild both images. A missing package or mismatched digest fails the build. Render and catalog images do not inherit the SDK.

AMR Admin owns the rollout under Models → Multimodal. Deploy the AMR decision endpoint and both SDK-equipped images before enabling it. In OpenDesign mode the API resolves the authenticated AMR workspace once before admission and stores the choice on the job. Missing or unavailable decisions select the original path. Turning the master switch off affects new requests. Existing jobs retain their route and recover remote receipts without another submission.

## Local Docker Compose Quick Start (`AUTH_MODE=dev`)

### Prerequisites

- Docker Engine + Docker Compose v2+.
- A builder with network access to the internal SDK registry. Export `OPENGAME_NPM_REGISTRY` with the credential-free HTTPS URL supplied by the cloud maintainer. Compose passes it to BuildKit for dependency installation. For GitHub Actions, set the repository variable of the same name under **Settings → Secrets and variables → Actions → Variables**.
- The Pilot and Shelf SDKs (`@powerformer-internal/*`) are optional dependencies: a public source checkout installs, builds and runs in local mode without them, and npm skips them when the private registry is unreachable. `scripts/cloud-npm-ci.sh` and `scripts/warp-npm-ci.mjs` fail if either SDK is missing after installation, and a cloud process that configures Pilot or Shelf (or any production cloud process) refuses to start without them.
- **Memory recommendation (Colima / Docker Desktop):** Allocate at least **8 GiB RAM** to your Linux VM for smooth 1080p Chromium + FFmpeg exports (e.g., `colima start --cpu 4 --memory 8`). On smaller 3.8 GiB Colima dev VMs, the default Compose limits (`RENDER_SHM_SIZE=512m`, `RENDER_MEM_LIMIT=2g`) remain bootable; raise them to `RENDER_SHM_SIZE=1g` and `RENDER_MEM_LIMIT=4g` on `>= 8 GiB` hosts.

Full CI for same-repository PRs targeting `cloud/main` automatically reads the Pilot and Shelf SDK archives. Configure the `opengame-ci-npm` environment with the `refs/pull/*/merge` branch policy and no required reviewers. Set `OPENGAME_WARP_NPM_BASE_URL` to the gateway rule URL and `OPENGAME_WARP_NPM_TOKEN` to its rule token. The rule permits only GET requests from GitHub Actions for those two SDKs. CI uses `deployment: false` and verifies the archives against the versions and integrity hashes in the lockfile. The source update publisher (`.github/workflows/publish-source-update.yml`) uses the same environment and Warp rule on `main` and for its same-repository PR dry runs, so the environment also needs the `main` branch policy. Rotate the environment secret before its Warp token expires.

### Start the Local Stack

```bash
cp deploy/services.env.example deploy/.env.services
docker compose --env-file deploy/.env.services -f deploy/docker-compose.services.yml up -d --build
```

Startup runs three one-shot bootstrap services automatically before `api` starts:

1. `s3-init` (`scripts/init-s3.ts`): Creates the `openmotion` bucket in RustFS and applies the canonical S3 CORS policy via `PutBucketCorsCommand` (`GET`, `HEAD`, `PUT` + `Range`/`ETag`/`Content-Range` headers) required for direct browser uploads and `302` presigned media playback.
2. `db-migrate` (`src/db/migrate.ts`): Applies Drizzle SQL migrations under a PostgreSQL advisory lock.
3. `catalog-sync` (`scripts/sync-catalog-cas.ts`): Ingests template blobs into `catalog/blobs/{sha256}` and upserts `catalog_templates` metadata.

### Local Endpoints

| Service | Loopback URL | Notes |
| --- | --- | --- |
| OpenMotion Studio & API | `http://127.0.0.1:4173` | Runs with `AUTH_MODE=dev`, `MODEL_GATEWAY_MODE=mock`, and a read-only root filesystem (`tmpfs: /tmp:size=64m`). |
| Remote MCP (Streamable HTTP) | `http://127.0.0.1:4173/mcp` | Authenticate with `Authorization: Bearer <DEV_PAT>` in local dev mode. |
| RustFS S3 API | `http://127.0.0.1:9000` | Signed into browser presigned URLs via `S3_PUBLIC_ENDPOINT`. Internal containers talk to `http://s3:9000`. |
| RustFS Console | `http://127.0.0.1:9001` | Sign in with `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` from `deploy/.env.services`. |
| PostgreSQL 17 | `127.0.0.1:5432` | Database `openmotion` (credentials in `deploy/.env.services`). |

Stop containers while keeping volumes (`pg_data`, `redis_data`, `s3_data`):

```bash
docker compose --env-file deploy/.env.services -f deploy/docker-compose.services.yml down
```

Remove all local state and volumes:

```bash
docker compose --env-file deploy/.env.services -f deploy/docker-compose.services.yml down -v
```

## Connect an AI Agent (Streamable HTTP MCP)

OpenMotion exposes MCP directly over **Streamable HTTP** at `/mcp` without any local stdio process or container-exec wrapper.

Install the OpenMotion product Skill in your host Agent:

```sh
npx skills add nexu-io/openmotion --skill openmotion
```

Point your MCP client at the Streamable HTTP endpoint using the `DEV_PAT` from `deploy/.env.services` (default `om_pat_devlocal_000000000000000000000000`):

```json
{
  "mcpServers": {
    "openmotion": {
      "type": "http",
      "url": "http://127.0.0.1:4173/mcp",
      "headers": {
        "Authorization": "Bearer om_pat_devlocal_000000000000000000000000"
      }
    }
  }
}
```

In production (`AUTH_MODE=oidc`), remote MCP clients authenticate via **OAuth 2.1 + PKCE** (`/.well-known/oauth-protected-resource`) or workspace-scoped **Personal Access Tokens (PATs)** created in Studio.

For embedded sign-in, explicit game reactions and favorites can resume after a confirmed session, including a hosted-provider return on the original route. An existing authoring draft takes precedence over redirecting a game interaction; in that case, the player repeats the click after returning. Creation drafts are preserved for manual submission, never automatically sent.

An embedded email result may carry an AMR Motion session proof (`sessionProof` with an ISO-8601 `sessionProofExpiresAt`, the same shape as the One Tap exchange). When it does, the new session stores it with the One Tap expiry rules and billing opens directly. Results without a proof still establish the local Studio session. When a signed-in session has no usable proof (an embedded result without one, an older OIDC login without `motion_session_proof`, an expired or rejected One Tap proof), the upgrade handoff first tries a top-level `prompt=none` sign-in that stores a fresh proof on the same session. If no OpenDesign browser session exists, it opens the hosted sign-in once. Both paths return to the requested billing page in the workspace that was selected, and a sign-in that still yields no proof ends at a notice instead of repeating. Never synthesize a proof from the email result.

## Key Environment Variables

All runtime variables are validated strictly by [`src/infra/config.ts`](../src/infra/config.ts):

| Variable | Default (Compose) | Purpose |
| --- | --- | --- |
| `APP_PUBLIC_ORIGIN` | `http://127.0.0.1:4173` | Canonical external origin for OAuth metadata, MCP URLs, S3 CORS, and CSRF checks. |
| `PREVIEW_PUBLIC_ORIGIN` | *(empty)* | Optional cookie-less preview origin (e.g. `https://preview.openmotion.example.com`). When configured on a distinct host, `api` isolates preview iframes from session cookies and blocks `/motion-api/*`, `/auth/*`, `/oauth/*`, `/mcp`, and mutations with `403 PREVIEW_ORIGIN_ISOLATED`. Leave empty for single-host local Compose dev. |
| `APP_MERGED_SITE_ORIGIN` | *(empty)* | Optional comma-separated list of exact public origins on distinct hosts (for example `https://studio.example.org,https://preview.example.org`). Register the callback for every origin. With passthrough unset or disabled, a validated multi-origin list has no effect. A single origin still enables split-prefix mounting. Passthrough logout requires an exact match when Origin is present. Without Origin, only `Sec-Fetch-Site: same-origin` is accepted. For multiple origins this fallback also requires Host to match the selected public host while the trusted X-Forwarded-Host identifies the gateway. With `APP_MERGED_SITE_PASSTHROUGH=true`, set `APP_MERGED_SITE_GATEWAY_HOST` to the trusted gateway host and register `<origin>/studio/auth/callback` for the default page prefix. Empty turns every merged-site switch off and keeps responses unchanged. Each origin must differ from `APP_PUBLIC_ORIGIN`, must use HTTPS in production cloud mode, and requires `TRUST_PROXY_HOPS > 0`. Only requests whose `X-OD-Public-Origin` header (set by the gateway, which strips client copies) matches one listed origin exactly receive the `od-public-base` document element and public paths, cookie paths and redirects; see [`shared/public-base.ts`](../shared/public-base.ts). Sign-in started there uses `<origin><auth prefix>/auth/callback` (by default `https://open-design.ai/studio/_api/game/auth/callback`) as its redirect URI, which must be registered with the identity provider; transactions started on `APP_PUBLIC_ORIGIN` keep `OIDC_CALLBACK_URL`. It also enables the sign-in hand-off that carries an `APP_PUBLIC_ORIGIN` session to the merged host without a new sign-in (see [`src/auth/legacy-host-handoff.ts`](../src/auth/legacy-host-handoff.ts)): the gateway must route `APP_PUBLIC_ORIGIN/auth/legacy-handoff` and `<origin><auth prefix>/auth/legacy-handoff/*` to the API, keep them out of redirects to the merged host, forward the `Sec-Fetch-*` headers and keep the `code` query parameter out of access logs. The handed-off session and its original share `auth_sessions.lineage_root` (migration `0030_auth_session_lineage`) and sign out together. While set, every Studio document on either host also carries the `od-product-library` element and the `/motion-api/products` API is mounted, so signed-in users keep "My products" in the `studio_products` table instead of the browser (guests keep the browser list); see [`shared/studio-products.ts`](../shared/studio-products.ts). |
| `APP_MERGED_SITE_PAGE_PREFIX`, `APP_MERGED_SITE_API_PREFIX`, `APP_MERGED_SITE_AUTH_PREFIX`, `APP_MERGED_SITE_ASSET_PREFIX`, `APP_MERGED_SITE_SESSION_PATH` | `/studio`, `/studio/_api/site`, `/studio/_api/game`, `/studio-assets/game`, `/studio` | Public prefixes for pages, application APIs, sign-in routes and static files (the build segment is appended), and the session cookie path on the merged host. They take effect only with `APP_MERGED_SITE_ORIGIN`. The Compose and Kubernetes `api` manifests forward `APP_MERGED_SITE_ORIGIN` (Kubernetes reads the optional `openmotion-config` key); add these overrides to the `api` service environment only when a non-default prefix is needed. |
| `APP_MERGED_SITE_AMR_SIGNOUT` | `false` | When `true`, trusted passthrough Studio pages call the configured `OPENDESIGN_API_URL` browser session endpoints after local logout. The call is best-effort and failures are logged without surfacing an error or changing local logout. |
| `STUDIO_CSP_ENFORCE` | Test cloud deployments: true; otherwise false | Enforce the existing Studio document CSP. Requires HTTPS app, preview and public share origins, with all executable content on hostnames distinct from the app. Anti-framing is enforced even in report-only mode. Enable in production only after reviewing CSP violation counts and testing the relevant browser journeys. Reports go to the same-origin `/api/security/csp-report`, which logs only the normalized directive and blocked resource origin (bounded and rate-limited). |
| `STUDIO_CSP_ENFORCE_ORIGIN` | unset | Enforce the full Studio CSP only on one exact HTTPS origin from `APP_PUBLIC_ORIGIN` or the validated passthrough origins. Omit paths and trailing slashes. Set `STUDIO_CSP_ENFORCE=false` or omit it. Explicit global enforcement conflicts with this setting. Other recognized origins retain reporting and anti-framing. Embedded login requires global enforcement. Remove this setting to restore the global defaults. A change of document policy invalidates cached HTML on revalidation. |
| `STUDIO_HOSTED_POPUP_ORIGIN` | unset | Opt one exact HTTPS merged-site origin into the Studio sign-in dialog. Requires passthrough, enforced CSP on that origin, isolated preview and share hosts, OIDC, and a separate HTTPS `OPENDESIGN_API_URL` matching the issuer origin. Leave `AMR_EMBEDDED_AUTH_ENABLED` off. Eligible documents allow the challenge script and frame. Email credentials go directly to the configured identity API. A missing, insecure or nonmatching API origin leaves the dialog disabled and uses hosted navigation. The dialog confirms the account through silent sign-in. Remove this setting to restore hosted navigation on the next document load. |
| `AMR_EMBEDDED_AUTH_ENABLED` | false | Enables the first-party AMR embedded login modal and fixed BFF routes only after enforcing CSP, HTTPS content isolation, approved ingress, AMR identity/Pilot configuration, and enrollment are available. Keep disabled until the security and browser acceptance gates are complete. |
| `AMR_SESSION_SYNC_ENABLED` | true | Lets a Google One Tap sign-in restore the AMR browser session through a hidden same-origin iframe (`/auth/amr-session/sync`), so mounted Motion silent sign-in succeeds. Each session may sync at most twice within 10 minutes of sign-in. Set to `false` to turn the sync off without a code rollback; signed-in users then see the existing Motion sign-in prompt. |
| `AMR_EMBEDDED_AUTH_ORIGIN` | *(empty)* | Exact enrolled HTTPS AMR service origin for the dedicated embedded authentication protocol, not a generic proxy target. |
| `AMR_EMBEDDED_AUTH_CLIENT_ID`, `AMR_EMBEDDED_AUTH_CLIENT_SECRET` | *(empty)* | Dedicated first-party AMR enrollment credentials, managed server-side and separate from OAuth clients. Never expose these in Studio or deployment logs. |
| `PREVIEW_TOKEN_TTL_SEC` | `900` | Lifetime (seconds) of HS256 project-scoped preview tokens minted by `POST /api/projects/:id/preview-token`. |
| `AUTH_MODE` | `dev` | `dev` for local Compose; `oidc` required in production (`NODE_ENV=production` refuses `AUTH_MODE=dev` unless `ALLOW_INSECURE_DEV_AUTH=true`). |
| `DEV_PAT` | `om_pat_devlocal_...` | Synthetic local Bearer token for `/mcp` when `AUTH_MODE=dev`. |
| `MCP_MAX_BODY_BYTES` | `10485760` | 10 MiB JSON-RPC body cap for large project edits on `/mcp`. |
| `MODEL_GATEWAY_MODE` | `mock` | `mock` returns deterministic media fixtures locally; set `opendesign` + `OPENDESIGN_S2S_API_KEY` for live media generation. |
| `S3_ENDPOINT` / `S3_PUBLIC_ENDPOINT` | `http://s3:9000` / `http://127.0.0.1:9000` | Dual S3 clients: internal container I/O vs browser-reachable presigned URLs. |
| `S3_PRESIGN_CACHE_WINDOW_SEC` | `3600` | UTC time-window alignment (seconds) for cacheable `immutable` Presigned GET URLs on content-addressed blobs/proxies/thumbnails. |
| `BLOB_GC_GRACE_SECONDS` | `604800` | 7-day grace period (seconds) before Mark-and-Sweep CAS GC physically deletes verified-unreferenced blobs. |
| `HISTORY_COALESCE_WINDOW_MS` | `4000` | Edit-window duration (ms) for coalescing rapid interactive Studio edits into the head unpinned version (`0` disables coalescing). |
| `SENTRY_WEB_DSN` | *(empty)* | Optional Sentry public DSN injected into Studio `index.html` at runtime by `api` (via `@openmotion/observability`). Leave empty to disable web Sentry completely. |
| `SENTRY_ENVIRONMENT` / `SENTRY_RELEASE` | `NODE_ENV` / `openmotion@<version>` | Runtime Sentry environment and release labels injected alongside `SENTRY_WEB_DSN`. |
| `SENTRY_TRACES_SAMPLE_RATE` | `0` | Browser performance tracing sample rate in `[0, 1]` (default `0`: Sentry performance traces disabled while keeping error capture and `traceparent` propagation; backend OTLP/Tempo resamples browser `-00` traces per `OTEL_TRACES_SAMPLE_RATE`). |
| `SENTRY_ERROR_SAMPLE_RATE` | *(empty → `0.1` prod / `1` non-prod)* | Non-fatal browser error sample rate in `[0, 1]` (fatal render crashes stay `100%` whenever `> 0`; `0` disables error capture). |
| `APP_TRACERT_SPM_A` | *(empty)* | Optional Tracert site identifier injected into Studio `index.html` at runtime by `api`. Leave empty to keep browser Tracert reporting disabled (zero SDK download, zero requests for self-hosted deployments). |
| `APP_TRACERT_ENDPOINT` | *(empty)* | Optional Tracert collector endpoint override (HTTPS URL or same-origin reverse-proxy path such as `/t/events`). Omit to use the SDK default collector when `APP_TRACERT_SPM_A` is set. |
| `GAME_RUNTIME_TRACERT_SPM_A` | *(empty)* | Optional Tracert site for player-runtime events from published games (`opengame-sdk`, relayed through `/t/events` on the share host). Production uses `5`. It must differ from the creator site (`APP_TRACERT_SPM_A`, built-in `3`); startup fails otherwise so player and creator events never share a site. Leave empty to disable game runtime analytics. |
| `PUBLIC_CLARITY_PROJECT_ID` | *(empty)* | Optional Microsoft Clarity project ID (6–32 ASCII alphanumeric characters, or `off` to disable) injected into Studio `index.html` at runtime by `api` and loaded **only** on Cloud Explore routes (Plan A: deferred after `load` + idle, `ad_Storage: 'denied'`, immediately calls `clarity('stop')` on leaving Explore into Studio/Settings). Leave empty to keep Clarity completely disabled and Studio CSP unchanged (strict opt-in for self-hosted and non-production deployments). |
| `RENDER_SHM_SIZE` / `RENDER_MEM_LIMIT` | `512m` / `2g` | Chromium `/dev/shm` and container memory limit on `worker-render`. Raise to `1g`–`2g` / `4g` on `>= 8 GiB` hosts. |

### Web Sentry SourceMaps & Observability Guide

Production images never ship `.map` files (`deploy/Dockerfile.services` strips `*.map` from `prod-base`, and `api` returns `404` for `*.map` when `NODE_ENV=production`). To build `api` with embedded deterministic Debug IDs, export matching hidden `.js.map` files from the shared BuildKit cache, and upload them externally via `sentry-cli`:

```bash
SHA="$(git rev-parse --short HEAD)"
IMAGE_TAG="openmotion-${SHA}"
SENTRY_RELEASE="openmotion@${SHA}"

docker buildx build -f deploy/Dockerfile.services --target api --secret id=npm_registry,env=OPENGAME_NPM_REGISTRY --build-arg STUDIO_SOURCEMAP=hidden -t "openmotion-api:${IMAGE_TAG}" .
docker buildx build -f deploy/Dockerfile.services --target studio-sourcemaps --secret id=npm_registry,env=OPENGAME_NPM_REGISTRY --build-arg STUDIO_SOURCEMAP=hidden --output type=local,dest=./dist/studio-sourcemaps .

sentry-cli sourcemaps upload --org "$SENTRY_ORG" --project "$SENTRY_PROJECT" --release "$SENTRY_RELEASE" --url-prefix "~/editor-assets" ./dist/studio-sourcemaps
rm -rf ./dist/studio-sourcemaps
```

See the full configuration, privacy, metrics, and troubleshooting guide in [`docs/sentry-observability.md`](../docs/sentry-observability.md).

## Kubernetes + KEDA Deployment (`deploy/k8s/`)

Production manifests live under [`deploy/k8s/`](k8s/kustomization.yaml) and target Kubernetes with an Ingress controller (such as NGINX) and **KEDA v2** installed.

### 1. Provision Secrets & Config

1. Review [`deploy/k8s/configmap.yaml`](k8s/configmap.yaml) and update `APP_PUBLIC_ORIGIN`, `PREVIEW_PUBLIC_ORIGIN`, `OIDC_ISSUER` (OpenMotion supports both asymmetric JWKS IdPs and HS256 ID tokens issued by OpenDesign / Vela Better Auth with `disableJwtPlugin: true`; pair with `MCP_OAUTH_MODE=proxy`), `OIDC_CLIENT_ID`, `OIDC_CALLBACK_URL`, `MCP_OAUTH_ISSUER`, `S3_ENDPOINT`, `S3_PUBLIC_ENDPOINT`, and `S3_BUCKET` for your cluster.
2. Provision both `openmotion-secrets` and `openmotion-keda-redis-auth` in namespace `openmotion` using [`deploy/k8s/secret.example.yaml`](k8s/secret.example.yaml) as a template (via External Secrets Operator, Sealed Secrets, or SOPS — never commit live credentials).
3. Ensure your S3/R2 bucket has the canonical CORS policy applied for both `APP_PUBLIC_ORIGIN` and `PREVIEW_PUBLIC_ORIGIN` (run `scripts/init-s3.ts` with both origin settings or configure the same `GET`/`HEAD`/`PUT` + `Range`/`ETag`/`Content-Range` rules via Terraform).
4. Update `deploy/k8s/ingress.yaml` with both your main Studio domain (`motion.example.com`) and dedicated cookie-less preview domain (`preview.openmotion.example.com`) plus TLS certificate secret, and update `deploy/k8s/networkpolicy.yaml` if PostgreSQL, Redis, or S3 run outside the cluster (pin exact PrivateLink / VPC endpoint CIDRs rather than opening `0.0.0.0/0` to `worker-render`).

### 2. Render & Apply Manifests

Preview the rendered Kustomize output:

```bash
kubectl kustomize deploy/k8s
```

Apply the stack:

```bash
kubectl apply -k deploy/k8s
```

Wait for pre-release schema migration and template catalog sync jobs:

```bash
kubectl -n openmotion wait --for=condition=complete job/openmotion-db-migrate --timeout=300s
kubectl -n openmotion wait --for=condition=complete job/openmotion-catalog-sync --timeout=900s
```

#### Cloud Motion templates

The hosted OpenGame API uses its configured `APP_PRISM_ENV` and the matching Prism delivery origin for Motion templates by default. To select Motion content separately, configure the API with `PRISM_CONTENT_ENV=dev` for test and `prod` for production. Set `PRISM_PUBLIC_ORIGIN` to the public dev delivery origin in the test environment. Production defaults to the public Prism origin. Disable the repository catalog import job for this mode. Contributor checkouts, hosted npm template catalogs and the main-branch publishing workflow retain their existing source selection.

Every catalog read serves the current in-memory snapshot immediately. A new API instance initially serves only the packaged built-ins. Exact published-template requests return HTTP 503 until this instance has a validated directory. After that, an unknown ID returns HTTP 404. The first catalog read that includes Prism triggers a background load, and later reads see the published entries once the complete directory passes validation. At most once per five minutes of activity, one background request per API process checks the manifest. An unchanged publication keeps the current snapshot. A failed refresh keeps serving it and allows a retry after 30 seconds. Studio requests a page of localized cards. Covers and reference media use the published CDN URLs.

The directory does not use PostgreSQL template rows. The four built-in templates are packaged with the API. On an editable template's first clone, its verified files are copied to content-addressed storage and the usual project/version rows are created. Existing projects keep the files they were created from. When `CATALOG_FILMSTRIP_AUTO_BAKE=true` (the default in Prism mode), newly observed editable publications also enqueue low-priority (`priority=10`) `bake_catalog_filmstrips` jobs on `render-export`, deduplicated by content-addressed template hash and S3 `HEAD`, to populate shared read-only `catalog/filmstrips/v1/{fileSha}/{depsSha}/strip.jpg` sprites in `worker-render` (with a 6-hour per-hash failure cooldown, strict `render-env.ts` Chromium env isolation, and cooperative yielding between compositions whenever user export or thumbnail jobs are waiting). Set `CATALOG_FILMSTRIP_AUTO_BAKE=false` to disable automatic baking without affecting Studio fallback capture. To roll back to the database-backed catalog, restore its import job and clear the API's Prism settings.

While an API instance waits for its first validated Prism publication, lists that include published templates return `catalogReady: false` and `Cache-Control: no-store`. The count and `next` cursor then describe only the templates currently available. Clients can retry the first page and keep any complete snapshot they already have. An explicit built-in-only request is complete even while Prism is loading.

### 3. Autoscaling & Graceful Export Drain

- **`api`**: Managed by `HorizontalPodAutoscaler` (`api-hpa.yaml`, 2–20 replicas) and `PodDisruptionBudget` (`minAvailable: 1`). Ingress disables proxy buffering (`proxy-buffering: "off"`) with 3600s read/send timeouts for SSE (`/api/events`, `/api/render/:id/progress`) and Streamable HTTP `/mcp`.
- **`worker-render`**: Managed by KEDA `ScaledObject` (`worker-render-keda.yaml`) targeting BullMQ `render-export` (`minReplicaCount: 1`, `maxReplicaCount: 30`, `cooldownPeriod: 300`, scale-down stabilization `300s`), paired with `terminationGracePeriodSeconds: 1800` so in-flight video renders complete and upload cleanly before pod termination.
  - *Prioritized BullMQ v5 note:* Because `QueueService.enqueueRenderExport` assigns BullMQ priorities (`export_render=1`, `render_thumbnail=5`, `bake_catalog_filmstrips=10`), waiting jobs enter the `bull:render-export:prioritized` ZSET before transitioning to `bull:render-export:active`. KEDA's native `redis` scaler evaluates Redis Lists (`wait`/`active`), so `minReplicaCount` defaults to `1` (warm pool) to prevent prioritized jobs from deadlocking at zero replicas; lower `minReplicaCount` to `0` only after pairing with a Prometheus/BullMQ ZSET queue-depth trigger.

### 4. Security Hardening Summary

- **Cookie-less Preview Subdomain Isolation:** Setting `PREVIEW_PUBLIC_ORIGIN` (e.g. `https://preview.openmotion.example.com`) alongside the dedicated Ingress rule isolates rendered project HTML/JS previews onto a separate cookie-less origin. The `api` Preview Host Isolation middleware ignores all session cookies, authenticates preview documents via short-lived project-scoped HS256 preview tokens (`POST /api/projects/:id/preview-token`) and serves their assets through scoped URLs with the same TTL. Studio renews the asset lease through the main origin. Configure the Ingress access log to redact the `pt` query value and the credential after `/preview/~assets/`. The API applies `Content-Security-Policy: frame-ancestors 'self' <APP_PUBLIC_ORIGIN>;`, `Referrer-Policy: no-referrer`, and `X-Content-Type-Options: nosniff`, and immediately rejects `/motion-api/*`, `/auth/*`, `/oauth/*`, `/mcp`, and any mutating HTTP method with `403 PREVIEW_ORIGIN_ISOLATED`.
- **Pod Security `restricted`:** All pods run non-root (`runAsUser: 1000`), drop `ALL` Linux capabilities, enforce `seccompProfile: RuntimeDefault`, disable `automountServiceAccountToken`, and mount `readOnlyRootFilesystem: true` with bounded `emptyDir` scratch mounts (`/tmp`, plus memory-backed `/dev/shm` on `worker-render`).
- **Least-Privilege Secret Projection:** `worker-render` NEVER receives `OPENDESIGN_*`, `OIDC_*`, `SESSION_SECRET`, or `DEV_PAT` environment variables, and strips all remaining infrastructure credentials (`DATABASE_URL`, `REDIS_URL`, `S3_*`) before spawning Chromium/FFmpeg.
- **Strict Default-Deny `NetworkPolicy` & Internal-Only Prometheus Metrics:** `deploy/k8s/networkpolicy.yaml` denies all ingress and egress by default across `openmotion`. `api` serves `/metrics` on port `4173` only to direct internal/loopback scrapes without proxy forwarding headers (or authenticated via optional `METRICS_AUTH_TOKEN`), rejecting public Ingress requests with `403`. `worker-media` and `worker-render` expose read-only `/metrics` and `/healthz` on port `9090` (via `WORKER_METRICS_PORT` and headless Services in `deploy/k8s/worker-metrics-services.yaml`), with NetworkPolicy ingress strictly limited to the `refly-observability` namespace on port `9090`. `worker-render` egress remains limited **only** to cluster DNS and PostgreSQL, Redis, and S3 endpoints — blocking all public internet egress, cloud metadata (`169.254.169.254/32`), and the Kubernetes API server.
  - *BullMQ queue metrics:* workers export queue depth (`opengame_bullmq_queue_jobs`, including `state="prioritized"`), oldest waiting age (`opengame_bullmq_oldest_waiting_seconds`), execution duration (`opengame_bullmq_job_duration_seconds`) and queue wait (`opengame_bullmq_job_wait_seconds`, labelled only by `queue`). Queue wait measures each job's first claim, from enqueue plus any requested delay; retries and cooperative yields are excluded. Compute P95 with `histogram_quantile(0.95, sum by (queue, le) (rate(opengame_bullmq_job_wait_seconds_bucket[5m])))`, and read it with the oldest-waiting gauge because unclaimed backlog is not in the histogram yet.

### Game Studio catalog

On the cloud API with the game bridge enabled, set `APP_PRISM_ENV` to the game catalog environment (`dev` for integration or `prod` for production) and `APP_PRISM_INTERNAL_ORIGIN` to the internal HTTPS file origin for that publication. With Shelf configured (`SHELF_BASE_URL`), the API needs no persistent disk: games are kept in Shelf and PostgreSQL, playtest screenshots and trailer videos in Shelf media projects per game, and trailer jobs in the `jobs` table. `APP_DATA_DIR` is then a pod-local working directory under `ws/<workspace-id>/u/<user-id>/` and may be left unset, which uses `opengame-cloud` under the system temporary directory; mount a writable volume there when the root filesystem is read-only. Without Shelf, mount the persistent `APP_DATA_DIR`; drafts and remixes are then stored on that disk. Members of a team share quota and have separate game and conversation directories. Set `APP_PRISM_CACHE_DIR` to a writable, pod-local volume sized for the archives and overlapping extracted releases. The hosted gallery reads card metadata from the Prism publication. Search, pagination and hover previews reuse the card index. A cover request fetches only its digest-checked image. Playing or copying a game materializes the selected archive, which all workspaces on the API pod can reuse. Keep each pod’s cache separate because the sync lock tracks local processes. Replicas record each publication’s version file in Redis, so a pod can restore a game pinned by a peer’s gallery after the catalog moves on; a pin whose version address was republished stays unavailable. The default is `opengame-prism-games` under the system temporary directory. Allow outbound access to the catalog delivery host and the internal archive origin. The API image includes the starter kits for new projects.

**Availability of a selected publication.** On a cache miss, the API checks the trusted channel manifest for the selected publication. Concurrent requests share the refresh and repeated misses are rate-limited. Each replica serves historical pins from releases it has already materialized in its own cache. An existing replica may still have publication A after the channel advances to B. A replacement pod starting on B may have only B. The retirement grace period applies to the local cache and gives no cluster-wide retention guarantee. To keep historical previews and Remix available across requests, route the catalog, pinned preview (including its relative assets), and Remix requests to the same cache-bearing replica, including across the isolated preview origin. If your ingress cannot provide that affinity or the pod is replaced, a missing historical pin returns HTTP 404. Refresh the catalog and explicitly select the desired card again. A completed Remix uses its workspace receipt and Shelf project independently of the template cache.

### Private game trailers

Use the returned `videoUrl` and `clips` with the owner's credentials. Preserve the `run` query on the video URL. A new recording invalidates the previous links, so refresh the trailer status for the current URLs.

Configure the CDN to bypass caching for `/motion-api/games/*/trailer/*` and `/motion-api/games/*/play/trailer/*`, including their `/cloud-api` equivalents. Apply the bypass to all query strings and methods. Check that no later static-file or TTL rule overrides it. On rollout, purge old trailer and clip entries, including URLs with a `run` query. A cached response can bypass the API entirely.

After deployment, play a newly recorded trailer as its owner. Repeat GET and HEAD against the identical URL at the same edge without credentials and verify HTTP 401. A different account must receive 403 or 404. Repeat with the old MP4 path and a clip. Only an authenticated owner should receive a redirect from a legacy MP4 URL to the private playback route.

### Cloud conversation turns

With the game bridge enabled, the API keeps which replica runs each conversation turn, and the Pilot grant of each running cloud turn, in the `agent_turns` table (migration `0014_agent_turns`). Set the same `PILOT_GRANT_ENCRYPTION_KEY` on every API replica using a secret generated from at least 32 random bytes; without development authentication the API does not start without it. A deterministic fallback is available outside production with development authentication enabled. Replace the key only while no cloud turn is running: a replica cannot open a grant sealed with another key, so a turn running at that moment cannot be picked up and fails once its grant expires. The API logs a warning for each grant it cannot open.

### Shelf-backed game Remix

Configure `SHELF_BASE_URL` and either `SHELF_SERVICE_TOKEN_FILE` or `SHELF_SERVICE_TOKEN` on the OpenGame API service for first-send games, Prism template copies and preview. During rotation, put the current token first in the comma-separated list. The existing pair `APP_SHELF_URL` and `APP_SHELF_SERVICE_TOKEN` also works. Supply the token through the deployment's secret store. The authenticated cloud bridge scopes Shelf creation keys and receipts to the workspace and user. The browser can browse and select templates before Shelf is available. A cloud Prism copy requires a confirmed Shelf create receipt. Local standalone copies use the workspace game directory.

The pinned Shelf HTTP client (`@powerformer-internal/shelf-sdk@0.1.0-test.4`) sends small files inline. For a file of at least 1 MiB, or a batch totaling at least 4 MiB, it uploads missing content-addressed blobs and sends their hashes in the create request. The integration service accepts up to 2,000 files, 64 MiB per file, and 256 MiB per project. The OpenGame ZIP export limit is 64 MiB. Pilot must accept the Shelf project binding on session creation and return the same binding on session lookup.

For upgrades from the original cloud first-send implementation, check for existing games whose `game.json` only records a `shelfProjectId`. Such a record lacks the workspace creation receipt used to authorize Shelf access. Verify the workspace-to-project mapping against Shelf's durable create records before migrating these games. A missing receipt causes a binding conflict. Local games with no Shelf binding and games with intact workspace receipts can be opened directly.

## Studio feedback delivery

Apply the additive database migration before rolling out the API. Both Studio
clients use `POST /motion-api/user-feedback`. A successful response means that
PostgreSQL accepted the submission. A retry of the same payload with the same
request UUID returns the original receipt. Changing the payload requires a new
UUID. The existing rating endpoint is independent.

Configure the media worker through the environment's secret store. Set
`FEISHU_APP_ID`, `FEISHU_APP_SECRET`, `FEISHU_FEEDBACK_APP_TOKEN` and
`FEISHU_FEEDBACK_TABLE_ID` together. Grant the application permission to create
records in the intended table. Verify this as the application since personal
access does not establish worker access. Keep test and production destinations
separate. Without these settings the API still accepts feedback. Enabling
delivery also drains the existing backlog, so check the destination and the
pending records' environment before enabling it.

The worker claims one due row at a time with a two-minute lease. It passes the
feedback UUID as the Bitable create token and stores the returned record ID.
It never edits follow-up status or notes after creation. Check delivery health
without logging user content or contact details.

```sql
SELECT sync_status, count(*), min(created_at) AS oldest
FROM user_feedback
WHERE sync_status <> 'synced'
GROUP BY sync_status;
```

After five attempts, inspect the worker's error code and feedback ID. For
`unknown`, reconcile the destination before retrying because a previous create
may have succeeded. For `failed`, correct the configuration or field mapping
before replaying a verified missing record. To pause delivery, remove the four
settings and roll the media workers. Keep the table during a rollback.
