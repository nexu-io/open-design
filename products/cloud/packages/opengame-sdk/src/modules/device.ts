/**
 * Device, haptics, and safe-area capsule geometry module (`GameBridge.device`).
 * Delegates platform-native queries to `ctx.driver?.device` and falls back cleanly
 * to standard browser viewport and `navigator.vibrate` APIs.
 */
import type { SdkModule, SdkModuleContext, SdkResult } from '../core/types.ts';

export type HapticStyle = 'light' | 'medium' | 'heavy';

export interface SafeAreaInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

export interface CapsuleMenuRect {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

export interface DeviceViewportInfo {
  readonly width: number;
  readonly height: number;
  readonly pixelRatio: number;
  readonly safeArea: SafeAreaInsets;
  readonly menuButton: CapsuleMenuRect | null;
}

export interface GameBridgeDevice {
  readonly provider: string;
  vibrate(style?: HapticStyle): SdkResult;
  getViewport(): DeviceViewportInfo;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function createDeviceModule(): SdkModule<'device', GameBridgeDevice> {
  return {
    name: 'device',
    version: '1.0.0',
    setup(ctx: SdkModuleContext) {
      const host = ctx.host;
      const provider = ctx.env.host;
      const driverDevice = ctx.driver?.device ?? null;

      const api: GameBridgeDevice = {
        get provider() {
          return provider;
        },

        vibrate(style: HapticStyle = 'light'): SdkResult {
          if (driverDevice?.vibrate) {
            const res = driverDevice.vibrate(style);
            if (res.ok) {
              ctx.emit('device', 'vibrate', { style, provider });
              return res;
            }
            if (res.code !== 'VIBRATE_UNAVAILABLE') return res;
          }

          const nav = host.navigator;
          if (isObject(nav) && typeof nav.vibrate === 'function') {
            try {
              const duration = style === 'heavy' ? 80 : style === 'medium' ? 35 : 15;
              const ok = Boolean((nav.vibrate as (ms: number) => boolean)(duration));
              ctx.emit('device', 'vibrate', { style, provider });
              return { ok, provider };
            } catch {
              return { ok: false, provider, code: 'VIBRATE_FAILED' };
            }
          }

          return { ok: false, provider, code: 'VIBRATE_UNAVAILABLE' };
        },

        getViewport(): DeviceViewportInfo {
          if (driverDevice?.getViewport) {
            return driverDevice.getViewport();
          }

          const win = isObject(host.window) ? host.window : host;
          const width = Math.max(1, finiteNumber(win.innerWidth, 390));
          const height = Math.max(1, finiteNumber(win.innerHeight, 844));
          const pixelRatio = Math.max(1, finiteNumber(win.devicePixelRatio, 1));
          return {
            width,
            height,
            pixelRatio,
            safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
            menuButton: null,
          };
        },
      };

      return { api };
    },
  };
}
