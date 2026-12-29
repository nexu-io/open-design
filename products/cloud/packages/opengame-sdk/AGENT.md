# `@opendesignai/game-sdk` Agent Integration Guide

Follow these hard rules whenever integrating `@opendesignai/game-sdk` (`window.OpenDesignGameSDK`) into a Web, Cocos Creator, or LayaAir game:

## 1. Quick Integration

```ts
import { sdk } from '@opendesignai/game-sdk';

await sdk.init?.();
sdk.lifecycle.firstFrameReady();
sdk.lifecycle.ready();

// Rewarded ad — NEVER reject; strictly gate reward on `res.rewarded === true`
let adInFlight = false;
async function revivePlayer(currentRoundId: number) {
  if (adInFlight) return;
  adInFlight = true;
  try {
    const res = await sdk.ads.showRewarded('revive');
    if (res.rewarded === true && currentRoundId === activeRoundId) {
      grantRevive();
    }
  } finally {
    adInFlight = false;
  }
}
```

### Cocos Creator 3.x / LayaAir 3.x Engine Pause & Audio Binding

```ts
// Cocos Creator 3.x
import { director, game } from 'cc';
import { getOrCreateGameBridge } from '@opendesignai/game-sdk';
import { bindCocosEngine } from '@opendesignai/game-sdk/cocos';

const sdk = getOrCreateGameBridge();
bindCocosEngine(sdk, { director, game, setMuted: (m) => audioManager.setMuted(m) });
```

```ts
// LayaAir 3.x
import { Laya } from 'Laya';
import { getOrCreateGameBridge } from '@opendesignai/game-sdk';
import { bindLayaEngine } from '@opendesignai/game-sdk/laya';

const sdk = getOrCreateGameBridge();
bindLayaEngine(sdk, { Laya });
```

## 2. Non-Negotiable Rules

1. **No direct channel SDK calls (`AD001`)**: Never call `wx.createRewardedVideoAd`, `tt.*`, `qq.*`, `ks.*`, `my.*`, `sud.*`, `PokiSDK.*`, `CrazyGames.*`, or `bridge.advertisement.*` in game source, and never add external ad `<script src>` tags to `index.html`.
2. **Double-file isolation**: Keep semantic ad placements in `game.json` (`id`, `kind`, `label`, `minIntervalSec`) and channel IDs strictly in `publish/ads-config.json`.
3. **Gate rewards on `res.rewarded === true` (`AD002`)**: Always guard with an `adInFlight` lock and stale-round check.
4. **Pair lifecycle hooks (`AD004`)**: Call `ready()` once after boot and pair `gameplayStart()` / `gameplayStop()` around active rounds.
5. **Verify before shipping**: Run `npx @opendesignai/game-sdk check` and test all 3 branches (`rewarded`, `dismissed`, `unavailable`) via `@opendesignai/game-sdk/mock`.
