import { getHost, type ClientPlatform } from '../host.ts';
export type { ClientPlatform } from '../host.ts';
export type CanvasInputMode = 'auto' | 'trackpad' | 'mouse';
export type CanvasScrollbarMode = 'auto' | 'always' | 'hidden';
export type WheelAction = 'pan' | 'horizontal-pan' | 'zoom';

export function detectClientPlatform(): ClientPlatform {
  return getHost().platform;
}

export function getModKeyLabel(platform: ClientPlatform = detectClientPlatform()): string {
  return platform === 'darwin' ? '⌘' : 'Ctrl';
}

export function getAltKeyLabel(platform: ClientPlatform = detectClientPlatform()): string {
  return platform === 'darwin' ? '⌥' : 'Alt';
}

export function normalizeWheelDeltas(
  e: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode'>,
): { dx: number; dy: number } {
  const factor = e.deltaMode === 1 ? 24 : e.deltaMode === 2 ? 320 : 1;
  return {
    dx: (Number.isFinite(e.deltaX) ? e.deltaX : 0) * factor,
    dy: (Number.isFinite(e.deltaY) ? e.deltaY : 0) * factor,
  };
}

export function createWheelClassifier() {
  let lastKind: 'trackpad' | 'mouse' | null = null;
  let lastTimestamp = 0;

  return (
    e: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'timeStamp'>,
    mode: CanvasInputMode,
    platform: ClientPlatform,
  ): WheelAction => {
    if (e.ctrlKey || e.metaKey) return 'zoom';
    if (e.shiftKey && Math.abs(e.deltaY) > 0 && Math.abs(e.deltaX) < 1) {
      return 'horizontal-pan';
    }
    if (mode === 'trackpad') return 'pan';
    if (mode === 'mouse') return 'zoom';

    const now = typeof e.timeStamp === 'number' && e.timeStamp > 0 ? e.timeStamp : Date.now();
    const withinBurst = lastKind !== null && now - lastTimestamp < 220;
    const absY = Math.abs(e.deltaY);
    const absX = Math.abs(e.deltaX);

    const strongTrackpad =
      e.deltaMode === 0 &&
      (absX > 0 || !Number.isInteger(e.deltaY) || (absY > 0 && absY < 40));

    const strongMouse =
      e.deltaMode !== 0 ||
      (e.deltaX === 0 &&
        absY >= 40 &&
        (absY % 100 === 0 || absY % 120 === 0 || absY === 53 || absY === 106));

    if (strongTrackpad) {
      lastKind = 'trackpad';
      lastTimestamp = now;
      return 'pan';
    }

    if (strongMouse && !(withinBurst && lastKind === 'trackpad')) {
      lastKind = 'mouse';
      lastTimestamp = now;
      return 'zoom';
    }

    if (withinBurst && lastKind) {
      lastTimestamp = now;
      return lastKind === 'trackpad' ? 'pan' : 'zoom';
    }

    lastTimestamp = now;
    const fallbackKind = platform === 'darwin' ? 'trackpad' : 'mouse';
    lastKind = fallbackKind;
    return fallbackKind === 'trackpad' ? 'pan' : 'zoom';
  };
}
