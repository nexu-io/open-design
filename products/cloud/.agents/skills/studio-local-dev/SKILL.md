---
name: studio-local-dev
description: Guide local Studio startup, cloud-parity UI debugging, and cloud-safe PR verification using the unified `npm run dev` workflow. Use when a contributor or product/ops teammate asks to start the app locally, debug UI against a staging/test environment, or make frontend edits safely for cloud deployment.
---

# Studio Local Development (Cloud-Parity)

Follow this workflow whenever starting Studio locally or guiding UI edits destined for cloud deployment.

## 1. Always Use the Unified `npm run dev` Workflow

- **Default (frontend UI / copy / style / asset edits — zero Docker):**
  1. Check if gitignored `.env.local` defines `APP_REMOTE_STUDIO_ORIGIN`.
  2. If missing, ask the user for their staging/test cloud origin (`https://<host>`) and write `APP_REMOTE_STUDIO_ORIGIN=https://<host>` into `.env.local` (never into tracked files).
  3. Run `npm run dev` (starts Vite HMR on `http://127.0.0.1:5173/explore` proxied to the staging cloud backend with automatic cloud shell `<meta>` sync). When editing OpenTV pages under `packages/opentv-studio/web/src/` or backend under `services/opentv-api/`, follow `docs/opentv-local-dev.md`: ensure `packages/opentv-studio/node_modules` is installed (`npm --prefix packages/opentv-studio install --ignore-scripts`) and run `npm run dev:tv` (dual HMR for Studio + OpenTV at `http://127.0.0.1:5173/studios/tv`, zero Docker, with `/api/opentv/*`, SuperAgent, and AMR proxied to the target cloud/lane backend).
  4. If the user needs signed-in views or write actions, direct them to `http://127.0.0.1:5173/__dev-auth` to apply their staging `om_session` cookie or Bearer token.
- **Full-stack backend edits (`src/` routes, services, DB migrations):**
  - Follow the host environment and backing service setup in `docs/local-studio-dev.md`, then run `npm run dev -- --local-backend`.
- **Never** tell contributors to run legacy standalone `server.ts` when verifying cloud UI—that diverges from the deployed cloud shell.

## 2. Enforce Cloud Safety & Load Guardrails Before Editing

1. **Check the change zone first:**
   - **Green** (`studio/src/` UI/CSS/i18n/art, `packages/opentv-studio/web/src/`, `templates/games/`): safe for direct UI iteration.
   - **Yellow** (`studio/vite*.ts`, `studio/src/router/`, `studio/src/utils/cloudRuntime.ts`, `shared/`): check route bundle weight and perf budget tests.
   - **Red** (`src/`, `src/db/migrations/`, `gateway/`, `server.ts`, `deploy/`, `package.json`): flag clearly to the user that backend owner review and full cloud tests are required before proceeding.
2. **Prevent frontend load amplification & regressions:**
   - Do not add raw `setInterval` polling; use `useVisibilityPolling` with bounded intervals.
   - Do not append random cache-busting query params to public GET endpoints.
   - Convert new static showcase/hero images to WebP (≤ 150 KB), keep heavy below-the-fold or tab-only modules lazy-loaded, and never statically import `playerStore`, `GameStudio`, or eager `gameBundledCatalog` into unrelated routes.
3. **Keep internal URLs and secrets out of git:**
   - Never commit internal hostnames, cookies, or tokens in code, tests, docs, or PR descriptions.

## 3. Pre-PR Verification

- For Studio UI changes: run `npm run typecheck:studio`, `npm run check`, `npm run test:studio -- studio/src/motion/explorePerfBudget.test.ts studio/src/motion/mediaPerfBudget.test.ts` (plus affected tests), and `npm run build:studio` when imports/config changed.
- For Red-zone backend changes: also run `npm run typecheck:cloud`, `npm run typecheck:backend`, and `npm run test:cloud`.
