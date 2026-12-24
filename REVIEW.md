# REVIEW.md

High-signal review invariants for OpenDesign pull requests (human or AI).
CI (`Validate workspace`, `pnpm guard` in `scripts/guard.ts`, unit/e2e suites)
and `quality/plane` already verify mechanical lint, guard rules, and build
checks — do not repeat what green checks prove. Follow the top-down flow in
[docs/code-review-guidelines.md](docs/code-review-guidelines.md); consult
directory-level `AGENTS.md` files on demand when checking a module-specific
contract.

## Blocking

1. **Product relevance and public seams.**
   <!-- 2026-12-24: docs/code-review-guidelines.md -->
   Require every PR to map to an OpenDesign-owned feature, command, protocol,
   package, or first-party fixture exercised through real routes, daemon
   HTTP/SSE APIs, or `pnpm tools-dev` / `pnpm tools-pack` seams. Block domain
   demos without a documented capability, hard-coded standalone URLs, and
   tautological assertions.
2. **Package and module boundaries.**
   <!-- 2026-12-24: AGENTS.md — workspace & placement invariants -->
   Keep `apps/web/**` free of `apps/daemon/src/**` imports and keep
   `packages/contracts` pure TypeScript (no Next, Express, Node `fs`, browser,
   SQLite, or sidecar dependencies). Place tests under sibling `tests/` or
   `e2e/ui/` rather than `src/`, avoid ad-hoc `.js/.mjs/.cjs` files, and change
   shared contracts before wiring app consumers.
3. **Dual prompt-composition parity.**
   <!-- 2026-12-24: AGENTS.md#prompt-variants — evaluateOdNextRollout mid-session switching -->
   Keep prompt and host-runtime contract changes (such as `<question-form>` and
   the deck framework) synchronized across both legacy
   (`apps/daemon/src/prompts/` + `packages/contracts/src/prompts/`) and OD Next
   (`plugins/_official/scenarios/od-next-strategy/assets/**` +
   `packages/contracts/src/prompts/od-next-strategy.ts`), because
   `evaluateOdNextRollout` can switch paths mid-session.
4. **Sidecar, daemon storage and release-pipeline invariants.**
   <!-- 2026-12-24: AGENTS.md — lifecycle, data dir & release-channel boundaries -->
   Confine sidecar awareness to `apps/<app>/sidecar` or desktop wrappers;
   preserve daemon data-directory and persisted-config compatibility; keep
   `pnpm tools-dev`/`tools-pack` as the lifecycle surface (no root `dev`/`start`
   aliases or recreating `tools/pr`). Never gate `release-prerelease.yml`'s
   `build_*`/`publish` jobs on test suites or introduce a second prerelease
   Feishu notifier alongside `release-prerelease-card.yml`.
5. **UI/React state, preview cache and async lifecycle.**
   <!-- 2026-12-24: data/lp-open-design.json — 83.9% UI/React, 38.7% media/preview -->
   Trace late or out-of-order responses after route switches or unmounts,
   preview/asset cache invalidation, optimistic state rollback on error, and
   concurrent daemon run or SSE stream updates.
6. **Security and local-runtime authorization.**
   <!-- 2026-12-24: data/lp-open-design.json — 38.7% security/auth; #10102/#10104 -->
   Verify daemon/desktop authorization checks, scoped-handle revocation and
   local-storage isolation across account transitions, secret redaction in logs
   and telemetry, and IPC privilege boundaries.
7. **Falsifiable tests and cross-surface parity.**
   <!-- 2026-12-24: AGENTS.md#bug-follow-up-workflow; data/lp-open-design.json 45.2% contracts, 41.9% i18n/docs -->
   Require bug fixes to include a pre-fix red test exercising real public seams
   without deleting or loosening assertions without justification. Keep i18n
   keys, CLI/UI dual-track capabilities, and linked documentation aligned when
   contracts or commands change.

## Not blocking

Formatting or naming that `pnpm guard` and linters accept, out-of-scope
refactors, and speculative edge cases without a reachable path.
