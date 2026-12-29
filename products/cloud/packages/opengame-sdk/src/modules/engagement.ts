/**
 * Cross-platform engagement & score submission module (`GameBridge.engagement`).
 * Delegates platform-native score persistence to `ctx.driver?.engagement` and emits
 * structured SDK events across all platforms.
 */
import type { SdkModule, SdkModuleContext, SdkResult } from '../core/types.ts';

export interface GameBridgeEngagement {
  readonly provider: string;
  submitScore(score: number): Promise<SdkResult<{ score: number }>>;
  celebrate(): void;
}

export function createEngagementModule(): SdkModule<'engagement', GameBridgeEngagement> {
  return {
    name: 'engagement',
    version: '1.0.0',
    setup(ctx: SdkModuleContext) {
      const provider = ctx.env.host;
      const driverEngagement = ctx.driver?.engagement ?? null;

      const api: GameBridgeEngagement = {
        get provider() {
          return provider;
        },

        async submitScore(rawScore: number): Promise<SdkResult<{ score: number }>> {
          if (typeof rawScore !== 'number' || !Number.isFinite(rawScore) || rawScore < 0) {
            return { ok: false, provider, code: 'INVALID_SCORE' };
          }
          const score = Math.floor(rawScore);

          if (driverEngagement?.submitScore) {
            const res = await driverEngagement.submitScore(score);
            if (res.ok) ctx.emit('engagement', 'score_submitted', { score, provider });
            return res;
          }

          ctx.emit('engagement', 'score_submitted', { score, provider });
          return { ok: true, provider, data: { score } };
        },

        celebrate(): void {
          ctx.emit('engagement', 'celebrate', { provider });
        },
      };

      return { api };
    },
  };
}
