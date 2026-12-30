# AGENTS.md — Open Design `next` (v4.1 Foundation)

## Scope & Branch Hygiene

- Branch `next` is the unified `>= 1.0.0` desktop foundation. NEVER merge `main` (`0.27.x`) into `next`.
- `contracts/legacy-handoff-v1.json` is the ONLY shared artifact between `main` and `next` (pure JSON, zero `.ts`).
- `products/**` is excluded from `pnpm-workspace.yaml` (`B48`). Product source may land there before `1.0.0`, starting with `products/cloud/`. Each product keeps its own toolchain and lockfile, and desktop code never imports from it.

## 4-Package DAG (Tier 0 -> Tier 3)

1. `packages/bridge-contract` (T0): Zero runtime deps beyond `zod`. Exports 10 error families, 7 `WellKnownSubcode`s, `jobs.v1`, `CallerPrincipal`, `DistributionManifest`, `HostInfo`, `defineCapability()`.
2. `packages/desktop-core` (T1): Imports T0 ONLY. 100% pure Node 26: ZERO `electron`, `node:fs`, `node:sqlite`, `node:net`, `node:child_process`. Contains 5 zero-cross-import slice reducers (`boot`, `session`, `quit`, `outbox`, `updater`) + `coordinateKernel`, dual-envelope policy core, `AuthorizedCall`, `DisposableScope`, 5,000-seed DST, and symbolic trace replay.
3. `packages/desktop-adapters` (T2): Imports T0 + T1. Enforces 3-band internal DAG:
   - Band 0 (`os-security/`, `redaction/`): Zero sibling band imports.
   - Band 1 (`storage/`): Imports Band 0 ONLY (NEVER `telemetry/`).
   - Band 2 (`transfer/`, `updater/`, `legacy/`, `telemetry/`): Imports Band 0 + Band 1 ONLY (no Band 2 cross-imports).
4. `apps/desktop` (T3): Thin shell (`src/main.ts < 80L`), single `ipcMain` chokepoint (`src/ipc-transport.ts`), `src/preload.ts` (no dead `openPort`), `distributions/opendesign.json`, `pnpm dev:demo`.

## Non-Negotiable Chokepoints & Anti-Cheat Locks

- `ipcMain`: ONLY `apps/desktop/src/ipc-transport.ts`.
- `node:sqlite`: ONLY `packages/desktop-adapters/src/storage/`.
- `safeStorage`: ONLY `packages/desktop-adapters/src/os-security/` using async APIs (`*Async`); sync APIs are banned.
- `AUTHORIZED_BRAND`: ONLY `packages/desktop-core/src/auth/authorize.ts`.
- `*.real.test.ts`: NEVER mock `node:fs`, `node:sqlite`, or `node:child_process`. Assert real disk/SQLite side effects.
- `CODEOWNERS` anchors: `contracts/legacy-handoff-v1.json`, `packages/desktop-core/src/dst/invariants.ts`, `e2e/quarantine.json`.
- `Y -> Z -> W -> X`: Keep Phase 1 changes focused on pure core (`Y`) + DST/real-adapter oracles (`Z`) before fanning out parallel adapters (`X`).

## Changing the Client

Before editing `apps/desktop`, `packages/`, `packaging` or `contracts`, read `.agents/skills/desktop-client/SKILL.md`: which layer a change belongs in, quit and account-switch pitfalls, and which checks to run.

## Changing Cloud Web UI (`products/cloud/`)

Before editing UI or styles under `products/cloud/`, read `products/cloud/AGENTS.md` together with `.agents/skills/odui-apply/SKILL.md` and `.agents/skills/odui-check/SKILL.md`. Shared controls and design tokens come from `open-design-ui` and are enforced by `open-design-ui-lint` (`odui-lint`) and `design:check`:

```bash
npm --prefix products/cloud run design:check
npm --prefix products/cloud run design:lint
npm --prefix products/cloud/packages/opentv-studio run lint:ui
npm --prefix products/cloud/packages/workflow-apps-web run lint:ui
```

## Commands

```bash
pnpm install        # Install deps with pnpm 12 supply-chain locks
pnpm typecheck      # tsc -b across all 4 project references
pnpm test           # Build + unit tests + 5,000-seed DST + real node:sqlite tests
pnpm guard --json   # Standalone architecture/security/hygiene guard (exit 0 = pass)
pnpm dev:demo       # Zero-account local sandbox smoke run
```

## Scaffolding Discipline

Every rule in `scripts/guard.ts` declares `{ id, tier, addedAt, reviewDueAt, exitOracle }`. First Quarterly Scaffolding Deletion Day: `2027-04-01`.
