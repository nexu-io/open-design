/**
 * Pure runtime host environment detector for `@opengame/sdk`.
 * Delegates platform detection to the priority-ordered registry across
 * `globalThis`, `GameGlobal`, `window`, and `self`.
 */
import { detectPlatformWithRegistry, type PlatformDetector } from './detector.ts';
import { readGlobalProp } from './global-scope.ts';
import type { SdkEnvironment, SdkHostPlatform, SdkRuntimeMode } from './types.ts';

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object';
}

export function detectSdkHostPlatform(
  scope?: Record<string, unknown>,
  detectors?: readonly PlatformDetector[],
): SdkHostPlatform {
  return detectPlatformWithRegistry(scope, detectors);
}

export function detectSdkEnvironment(options: {
  mode?: SdkRuntimeMode;
  host?: SdkHostPlatform;
  globalScope?: Record<string, unknown>;
  detectors?: readonly PlatformDetector[];
} = {}): SdkEnvironment {
  const doc = readGlobalProp<Record<string, unknown>>('document', options.globalScope);
  const hasDom = isObject(doc) && typeof doc.createElement === 'function';
  const host = options.host ?? detectSdkHostPlatform(options.globalScope, options.detectors);
  const mockInstalled = readGlobalProp<boolean>('__omGameAdsMockInstalled', options.globalScope) === true;
  const adsTest = readGlobalProp<Record<string, unknown>>('__OM_ADS_TEST__', options.globalScope);
  const hasPreviewMock = mockInstalled || (isObject(adsTest) && typeof adsTest.getMode === 'function');
  const mode: SdkRuntimeMode = options.mode ?? (hasPreviewMock ? 'preview' : 'production');
  return Object.freeze({ mode, host, hasDom });
}
