# Open Design Desktop (`next` · 1.0 Foundation)

Unified Electron 46 desktop infrastructure for Open Design (`>= 1.0.0`).

> Legacy `0.27.x` desktop/daemon maintenance lives on `main` (one-way isolated; never merge `main -> next`).

## Quick Start

```bash
pnpm install && pnpm test
pnpm guard --json
pnpm dev:demo
```

## Project previews

Project file links (`raw` and `powered`) open in the system browser and leave the editor and its draft in place. The browser uses its own sign-in. If the website asks you to sign in or denies access, check that the browser is signed in to the account that owns the project.

## Workspace Topology (4 Real Boundaries)

- `packages/bridge-contract` (T0): Cross-boundary Zod v4 schemas, 10 algebraic error families + 7 `WellKnownSubcode`s, `jobs.v1` (`NEEDS_RESOLUTION`), `CallerPrincipal`, `DistributionManifest`, and `defineCapability()`.
- `packages/desktop-core` (T1): 100% pure Node 26 control plane (0 Electron, 0 OS I/O): 5 orthogonal slice reducers + `coordinateKernel`, dual-envelope TUF policy core, `AuthorizedCall` Type-State, `DisposableScope`, and 5,000-seed Deterministic Simulation Testing (DST) + symbolic trace replay.
- `packages/desktop-adapters` (T2): OS/SQLite/network adapters with a strict 3-band internal DAG (`Band 0 os-security/redaction -> Band 1 storage -> Band 2 transfer/updater/legacy/telemetry`).
- `apps/desktop` (T3): Thin shell composition root (`src/main.ts < 80L`), single `ipcMain` chokepoint (`src/ipc-transport.ts`), preload bridge, `distributions/opendesign.json`, and zero-account `pnpm dev:demo` sandbox.

## Contracts & Governance

- `contracts/legacy-handoff-v1.json`: Pure JSON hard-migration identity contract frozen from `main@10d14120` (`0.27.4`).
- `scripts/guard.ts`: Zero-dependency standalone architecture/security guard (`--json`), tagging every rule as `PERMANENT_PHYSICS` or `TEMPORARY_SCAFFOLD`.
- `e2e/quarantine.json`: Non-renewable quarantine ledger (`<= 3` entries, blocks stable releases).
