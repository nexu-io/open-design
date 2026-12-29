# `@opendesignai/game-sdk` Subpackage & Subpath Development Guide

This document defines how new capabilities, engine adapters, platform drivers, and presets are designed, built, tested, integrated, and released under `@opendesignai/game-sdk`.

---

## 1. Subpath Export vs. Separate npm Package

### Default: In-Package Subpath (`@opendesignai/game-sdk/<name>`)

Always prefer adding a subpath export inside `@opendesignai/game-sdk` when the new capability:

- Is pure TypeScript/JavaScript with **zero heavy runtime dependencies**;
- Works directly with `SdkKernel` / `GameBridge` / `PlatformDriver` (e.g., `/analytics`, `/cocos`, `/laya`, `/preset-minigame`, future `/cloud` thin client, future `/godot` or `/phaser` adapters).

Why: game developers install **one package** (`npm install @opendesignai/game-sdk`), versions never drift between core and adapters, and bundlers tree-shake unused subpaths automatically (`"sideEffects": false`).

### Exception: Separate npm Package (`@opendesignai/game-sdk-<name>`)

Split out a standalone npm package under the `@opendesignai/*` scope **only if at least one** of the following holds:

1. **Heavy third-party or binary/WASM dependencies** (e.g., WebRTC SDK, protobuf runtime, lockstep/multiplayer sync engine);
2. **Engine-native package layout required** (e.g., Unity UPM package with C# + `.jslib`, Cocos Store extension bundle);
3. **Independent release cadence or different runtime target** (e.g., Node.js server-side verification / admin SDK).

Any standalone package must declare `"@opendesignai/game-sdk": "^0.1.0"` as a `peerDependency` so it shares the host game's SDK instance instead of bundling a duplicate copy.

---

## 2. Current Subpath Map

| Category | Subpath | Source | Purpose |
| --- | --- | --- | --- |
| Main entry | `@opendesignai/game-sdk` | `src/index.ts` | Host-First lazy `sdk` / `getOrCreateGameBridge` + core + drivers |
| Engine adapters | `/cocos`, `/laya` | `src/engines/*.ts` | Thin pause/mute/visibility adapters (~100–150 LOC, zero engine pkg deps) |
| Testing & presets | `/mock`, `/preset-minigame`, `/types` | `src/mock.ts`, `src/presets/minigame.ts`, `src/types-only.ts` | Local 3-branch mock, CN MiniGame/QuickGame one-call preset, zero-runtime `.d.ts` |
| Fine-grained modules | `/core`, `/ads`, `/storage`, `/device`, `/share`, `/ui`, `/engagement`, `/analytics`, `/bridges` | `src/core/`, `src/modules/`, `src/bridges/` | Opt-in individual modules for strict bundle-size budgets |

The same package also ships a single-file UMD build (`dist/umd/opengame-sdk.min.js`) and CLI (`game-sdk` / `opendesign-game-sdk` / `opengame-sdk`).

---

## 3. Directory & Naming Conventions

| Kind | File / Directory | Export Style | Subpath Pattern |
| --- | --- | --- | --- |
| Business capability module | `src/modules/<name>/index.ts` (or `src/modules/<name>.ts`) | `create<Name>Module(...)` + public TS types | `./<name>` |
| Engine adapter | `src/engines/<engine>.ts` | `bind<Engine>Engine(bridge, refs, opts?) => () => void` | `./<engine>` |
| Platform driver | `src/drivers/<family>/driver.ts` | `create<Family>Driver(...)` implementing `PlatformDriver` | Registered in `src/core/detector.ts` + exported from main/preset |
| Channel preset | `src/presets/<preset>.ts` | `install<Preset>Bridge(options?)` | `./preset-<preset>` |

---

## 4. Runtime & Architecture Guardrails

Every new subpath **must** satisfy all of the following rules:

1. **Zero Node.js & zero server imports**: Never import `node:*`, `gateway/*`, or Studio-only code under `src/**`.
2. **Non-DOM / `GameGlobal` safe**: MiniGame and QuickGame runtimes (`wx`, `tt`, `qg`, `hbs`) have no `window` or `document`. Always read globals via `resolveGlobalScope()` from `src/core/global-scope.ts`, and guard every DOM access (`typeof document !== 'undefined'`).
3. **Zero hard engine dependencies**: Engine adapters (`src/engines/*`) must accept engine instances as plain structural parameters (e.g., `{ director, game }` or `{ Laya }`) instead of `import ... from 'cc'` or `'Laya'`, so the adapter works across engine minor versions and installs cleanly in plain web projects.
4. **Host-First compatibility**: Never overwrite an already-installed host/exporter bridge on `globalThis.OpenDesignGameSDK` / `window.OpenGameSDK` unless explicitly requested (`force: true`).
5. **Reversible lifecycle (`dispose`)**: Listeners, timers, and engine hooks must return a clean `dispose()` / unsubscribe callback to prevent leaks on hot reload or scene switch.
6. **ES2019 build target & zero main-entry bloat**:
   - All `dist/*.mjs` and `dist/*.cjs` outputs target `es2019` (`platform: 'neutral'`).
   - Keep `"sideEffects": false` strictly true — no top-level mutation on import.
   - Heavy or optional capabilities (e.g., future `/cloud`) must **not** be pulled into `src/facade.ts` by default; importing `@opendesignai/game-sdk` must not grow when a game does not import the optional subpath.

---

## 5. Checklist for Adding a New Subpath

Follow these steps in order (you can use `src/modules/analytics/` or `src/engines/cocos.ts` as a reference template):

### Step 1 — Implement the Subpath

- Place source files under `src/modules/<name>/`, `src/engines/<name>.ts`, or `src/presets/<name>.ts`.
- Export explicit TypeScript types alongside factory/binding functions.
- If it is a new capability module meant for the unified `GameBridge`, declare its optional/required surface in `src/core/types.ts` and wire default fallback cleanly in `src/bridges/common.ts` (if applicable).

### Step 2 — Register Build & Package Exports

1. **`packages/opengame-sdk/scripts/build.mjs`**: Add the subpath key and source entry to `ENTRY_POINTS`.
2. **`packages/opengame-sdk/package.json`**: Add the matching entry under `"exports"` with `"types"`, `"import"` (`.mjs`), and `"require"` (`.cjs`):
   ```json
   "./<name>": {
     "types": "./dist/modules/<name>/index.d.ts",
     "import": "./dist/<name>.mjs",
     "require": "./dist/<name>.cjs"
   }
   ```
   Verify that the `"types"` path matches the exact `.d.ts` file emitted by `tsc -p tsconfig.build.json` (`rootDir: "./src"`, `outDir: "./dist"`).
3. **`packages/opengame-sdk/src/umd.ts`** *(optional)*: If Cocos 2.x / Laya 2.x UMD users need the helper, re-export it on `OpenGameSdkHelpers`.

### Step 3 — Add Tests & Register in CI

- Create `tests/opengame-sdk-<name>.test.ts` covering:
  - Happy path & edge/error cases;
  - Non-DOM `GameGlobal`-only sandbox execution;
  - Host-First passthrough (when a host bridge is already present);
  - `dispose()` / teardown cleanup;
  - Built artifact import smoke test (`dist/<name>.mjs` / `dist/<name>.cjs`) when relevant.
- Register the new test file in `.github/workflows/ci.yml` (`tests/ci-scope.test.mjs` enforces that new `tests/*.test.ts` files are wired into CI).

### Step 4 — Sync Docs, Skills & Capability Matrix

- Update `packages/opengame-sdk/README.md` and `packages/opengame-sdk/AGENT.md`.
- Update `skills/openmotion-game/references/game-sdk.md` if agents should know how to integrate the new subpath.
- If the change adds or modifies channel capabilities, update `docs-site/data/capabilities.json` and verify zero drift:
  ```bash
  node docs-site/scripts/check.mjs --drift
  ```

### Step 5 — Local Verification

```bash
node packages/opengame-sdk/scripts/build.mjs
npx tsc -p tsconfig.backend.json --noEmit
node --test tests/opengame-sdk.test.ts tests/opengame-sdk-multiplatform.test.ts tests/opengame-sdk-<name>.test.ts tests/ci-scope.test.mjs
node docs-site/scripts/check.mjs --drift
```

Also verify the printed gzip metrics from `build.mjs` to ensure the Core Host-First facade size did not regress unexpectedly.

---

## 6. Game-Side Integration Pattern

Games always install one package and import only what they need:

```ts
import { sdk, getOrCreateGameBridge } from '@opendesignai/game-sdk';
import { bindCocosEngine } from '@opendesignai/game-sdk/cocos';
import { createAnalyticsModule } from '@opendesignai/game-sdk/analytics';
```

Never tell game projects to import internal paths like `@opendesignai/game-sdk/dist/...` or `packages/opengame-sdk/src/...`; every public API must be reachable through a declared `exports` subpath.

---

## 7. Versioning & Release Rules

- All in-package subpaths share the single version of `@opendesignai/game-sdk`.
- When bumping the SDK version, keep all version references aligned (enforced by `tests/opengame-sdk.test.ts` and `docs-site/scripts/check.mjs --drift`):
  1. `packages/opengame-sdk/package.json` (`version`)
  2. `packages/opengame-sdk/src/core/bridge.ts` (`OPENGAME_SDK_VERSION`)
  3. `packages/opengame-sdk/src/bridges/common.ts` (`sdkVersion`)
  4. `docs-site/data/capabilities.json` (`meta.version` + notes)
  5. `tests/opengame-sdk.test.ts` & `tests/opengame-sdk-multiplatform.test.ts`
- Publish exclusively via GitHub Actions workflow `.github/workflows/publish-game-sdk.yml` (npm OIDC Trusted Publishing with Sigstore provenance) after merging into `main`.
