# REVIEW.md

High-signal review invariants for OpenGame pull requests (human or AI).
CI `standalone` (`npm run check`, `npm run security:check` +
`.security/semgrep-rules.yml`, `typecheck:studio`, `build:studio`, game/studio/cloud
regression suites) and `security-gate.yml` already enforce mechanical checks —
do not repeat what green checks prove. Consult `AGENTS.md` sections on demand
when verifying a module-specific contract.

## Blocking

1. **Cloud deployment and multi-instance state (`APP_DEPLOYMENT_MODE=cloud`).**
   <!-- 2026-12-24: AGENTS.md#cloud-deployment-guardrails -->
   Keep desktop/Electron IPC, BYOK forms, and local runtime assumptions out of
   cloud UI. Store rate limits, budgets, locks, turns, and sessions in Redis,
   Postgres, or Shelf — never in process-local `Map` instances or local disk.
   Preserve fail-closed production startup latches in `src/infra/config.ts`.
2. **Auth, workspace ownership and CSRF on every mutating route.**
   <!-- 2026-12-24: AGENTS.md; data/lp-opengame.json — 26.3% security/auth -->
   Require every mutating HTTP and MCP route to enforce authentication, scope,
   workspace membership or ownership, writable role, and CSRF `Origin` checks
   returning `403`.
3. **Untrusted media, preview and execution sandboxes.**
   <!-- 2026-12-24: AGENTS.md#repository-security-gate; data/lp-opengame.json — 47.5% media/canvas/preview -->
   Block `node:vm`, `shell: true`, `sql.raw()`, raw `error.message` in HTTP 500
   responses, and child processes inheriting `process.env`. Require
   `-protocol_whitelist file` for untrusted `ffmpeg`/`ffprobe`,
   `limitInputPixels` for untrusted `sharp()`, and `CSP: sandbox` or
   `Content-Disposition: attachment` for HTML/SVG/XML previews. Reject any PR
   that expands `.security/baseline.json`.
4. **Studio routing and shell isolation.**
   <!-- 2026-12-24: AGENTS.md#studio-routing-and-shell-boundaries -->
   Synchronize semantic path routes across all four registries
   (`shared/spa-routes.ts`, `createAppRouter.tsx`, `routeRegistry.ts`,
   `workspacePageRouting.ts`). Register Studio pages lazily in `lazyPages.ts`,
   keep `studio/src/main.tsx` and `WorkspaceFrame.tsx` free of static heavy or
   locale imports, forbid new `/?page=` routes, and avoid collisions with
   `/api`, `/motion-api`, `/cloud-api`, and `/design-api`.
5. **Shared design system and i18n parity.**
   <!-- 2026-12-24: AGENTS.md; data/lp-opengame.json — 39.4% docs/i18n -->
   Edit visual tokens in `packages/design-system/tokens.json` and regenerate via
   `npm run design:tokens`; verify icon names exist in
   `packages/design-system/react/RemixIcons.tsx`; keep Studio copy in i18n
   manifests without static locale JSON imports.
6. **Media, preview memory and error/retry lifecycle.**
   <!-- 2026-12-24: data/lp-opengame.json — 37.1% UI state, 37.1% error/retry; #1809 -->
   Verify bounded memory during project preview builds, proper abort and
   cleanup on route switch or game-trial close, and error propagation to callers
   without false successes.
7. **Strict severity discipline.**
   <!-- 2026-12-24: data/lp-opengame.json — historical P0 inflation audit (37 P0s) -->
   Reserve `P0` strictly for normal-use data loss, cross-user exposure, wrong
   billing, or universal outage; never inflate missing edge guards or UI polish
   to `P0`.
8. **Cloud monetization touchpoint consolidation and boundaries.**
   <!-- 2026-12-28: .agents/skills/od-monetization-ui/SKILL.md -->
   Reuse canonical monetization primitives (`MonetizationGateModal`,
   `ModelPickerMenu`/shared pickers, `BalanceGateActionCard`, `InlineUpgradeStrip`,
   `HighArpuInlineBar`) and reject reintroduction of retired patterns
   (`EntitlementPromoView`, inline failure-card gate buttons, duplicate top-bar
   or concurrency bars, heavy Settings promo cards). Require Team non-Owner
   guards, direct AMR Plans routing, Ultra pure top-up copy, paired OpenDesign
   2.0 `entry_id` attribution, synced campaign skin updates across Dark/Paper
   themes, and a matching catalog update in
   `.agents/skills/od-monetization-ui/references/touchpoint-catalog.md` when
   slots change.

## Not blocking

Formatting or naming that `oxlint` and CI accept, out-of-scope refactors, and
speculative edge cases without a reachable path.
