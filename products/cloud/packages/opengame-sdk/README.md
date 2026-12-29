# `@opendesignai/game-sdk` (`OpenDesignGameSDK`)

Zero-dependency modular client SDK, multi-platform MiniGame/QuickGame drivers, and thin engine adapters for OpenGame projects.

## Install & Usage

```bash
npm install @opendesignai/game-sdk
```

### Web / Three.js / Phaser / Vite

```ts
import { sdk } from '@opendesignai/game-sdk';

await sdk.init?.();
sdk.lifecycle.firstFrameReady();
sdk.lifecycle.ready();

const res = await sdk.ads.showRewarded('revive');
if (res.rewarded === true) {
  // Grant reward strictly on rewarded === true
}
```

### Cocos Creator 3.x / LayaAir 3.x

```ts
// Cocos Creator 3.x
import { director, game } from 'cc';
import { getOrCreateGameBridge } from '@opendesignai/game-sdk';
import { bindCocosEngine } from '@opendesignai/game-sdk/cocos';

export const sdk = getOrCreateGameBridge();
bindCocosEngine(sdk, { director, game, setMuted: (m) => AudioManager.setMuted(m) });
```

```ts
// LayaAir 3.x
import { Laya } from 'Laya';
import { getOrCreateGameBridge } from '@opendesignai/game-sdk';
import { bindLayaEngine } from '@opendesignai/game-sdk/laya';

export const sdk = getOrCreateGameBridge();
bindLayaEngine(sdk, { Laya });
```

### Cocos 2.x / Laya 2.x (Single-file UMD)

Copy `dist/umd/opengame-sdk.min.js` into `assets/plugins/` (Cocos 2.x, mark **Import As Plugin**) or `bin/libs/` (Laya 2.x), and call `window.OpenDesignGameSDK` plus `window.OpenGameSdkHelpers.bindCocosEngine` / `bindLayaEngine`.

## Architecture

- **`src/core/`**:
  - `global-scope.ts`: Unified `globalThis` / `GameGlobal` / `window` / `self` resolution and dual-mounting.
  - `detector.ts`: Priority-ordered platform detection registry (OpenPaaS > Playgama > Douyin/QQ/Kuaishou/Bilibili/Xiaohongshu/Alipay/Baidu > QuickGame OPPO/VIVO/Xiaomi/Huawei > WeChat > Web) with `__OPENGAME_PLATFORM__` override.
  - `driver.ts`: `PlatformDriver` capability contract decoupling modules from platform globals.
  - `bridge.ts` (`SdkKernel`): Plugin registration (`use()`), lifecycle dispatching, ref-counted `AudioGuard`, and structured event bus.
- **`src/facade.ts`**: Host-First proxy (`getOrCreateGameBridge` / lazy `sdk`) — reuses any pre-installed host/exporter bridge (Studio preview mock, Playgama, SUD OpenPaaS, Web fallback) before falling back to local initialization.
- **`src/drivers/`**:
  - `wx-like/`: Shared `createWxLikeDriver` + declarative profiles (`sud`, `tt`, `qq`, `ks`, `bl`, `xhs`, `my`, `swan`, `wx`).
  - `quickgame/`: `createQuickGameDriver` + brand disambiguation for `qg` / `hbs` (OPPO, VIVO, Xiaomi, Huawei).
- **`src/engines/`**: Zero-engine-dependency adapters (`@opendesignai/game-sdk/cocos`, `@opendesignai/game-sdk/laya`).
- **`src/modules/`**: Opt-in modules (`ads`, `storage`, `device`, `share`, `ui`, `engagement`, `analytics`).
- **`bin/cli.ts` (`dist/cli.mjs`)**: Standalone CLI (`npx @opendesignai/game-sdk check` for `AD001–AD004` & `SDK001–SDK002` compliance; `npx @opendesignai/game-sdk init --engine <engine>`).

## Contributing & Adding Subpaths

See [CONTRIBUTING.md](./CONTRIBUTING.md) for the decision rules on subpath exports vs. separate npm packages, runtime guardrails, and the step-by-step checklist for adding and integrating new subpaths.

## Build

```bash
node packages/opengame-sdk/scripts/build.mjs
```

Outputs `dist/*.mjs` (ESM), `dist/*.cjs` (CJS), `dist/**/*.d.ts`, `dist/umd/opengame-sdk.min.js`, and `dist/cli.mjs`.

## Boundaries

- Zero Node.js built-in imports in `src/**`.
- Zero Studio/Gateway imports in `src/**`.
- Safe in non-DOM pure-JS runtimes, opaque-origin sandboxed iframes, and standard browsers.
