import { buildGameAudioBridgeScript } from '../../../../shared/preview-bridge';
import { readStorage, writeStorage } from '../../gameHostBoundary/storage';

const AUDIO_PREF_KEY = 'om.game-feed.audio.v1';

export interface GameAudioPref {
  muted: boolean;
  volume: number;
}

export const DEFAULT_GAME_AUDIO_PREF: GameAudioPref = {
  muted: false,
  volume: 0.7,
};

export function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_GAME_AUDIO_PREF.volume;
  return Math.max(0, Math.min(1, Math.round(value * 100) / 100));
}

export function readGameAudioPref(): GameAudioPref {
  try {
    const raw = readStorage('local', AUDIO_PREF_KEY);
    if (!raw) return DEFAULT_GAME_AUDIO_PREF;
    const parsed = JSON.parse(raw) as Partial<GameAudioPref> | null;
    if (!parsed || typeof parsed !== 'object') return DEFAULT_GAME_AUDIO_PREF;
    return {
      muted: Boolean(parsed.muted),
      volume:
        typeof parsed.volume === 'number'
          ? clampVolume(parsed.volume)
          : DEFAULT_GAME_AUDIO_PREF.volume,
    };
  } catch {
    return DEFAULT_GAME_AUDIO_PREF;
  }
}

export function writeGameAudioPref(pref: GameAudioPref): void {
  try {
    writeStorage(
      'local',
      AUDIO_PREF_KEY,
      JSON.stringify({
        muted: Boolean(pref.muted),
        volume: clampVolume(pref.volume),
      }),
    );
  } catch {
    /* Preference persistence is optional. */
  }
}

function resolveAudioPostTargetOrigin(
  frame: HTMLIFrameElement | null,
  explicitTargetOrigin?: string | null,
): string {
  if (explicitTargetOrigin && explicitTargetOrigin !== 'null') {
    return explicitTargetOrigin;
  }
  if (!frame) return '*';
  const sandboxAttr = frame.getAttribute('sandbox');
  if (sandboxAttr !== null && !/\ballow-same-origin\b/i.test(sandboxAttr)) {
    // Opaque sandboxed iframes without allow-same-origin have origin 'null' and require '*'.
    return '*';
  }
  const rawSrc = frame.getAttribute('src') || frame.src;
  if (rawSrc) {
    try {
      const parsed = new URL(rawSrc, typeof window !== 'undefined' ? window.location.href : undefined);
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.origin !== 'null') {
        return parsed.origin;
      }
    } catch {
      /* ignore unparseable src */
    }
  }
  return '*';
}

export function postGameAudioState(
  frame: HTMLIFrameElement | null,
  pref: GameAudioPref,
  explicitTargetOrigin?: string | null,
): void {
  const win = frame?.contentWindow;
  if (!win) return;
  const muted = Boolean(pref.muted) || pref.volume <= 0;
  const volume = clampVolume(pref.volume);
  const targetOrigin = resolveAudioPostTargetOrigin(frame, explicitTargetOrigin);
  try {
    win.postMessage({ type: 'vela:game-audio', muted, volume }, targetOrigin);
  } catch {
    /* Cross-origin or unloading frames may reject postMessage. */
  }
}

/** Browser-safe inline audio bridge injection for offline bundled blob URLs. */
export function injectGameAudioBridgeText(html: string): string {
  const script = buildGameAudioBridgeScript();
  if (/<head\b[^>]*>/i.test(html)) {
    return html.replace(/<head\b[^>]*>/i, match => `${match}\n${script}`);
  }
  if (/<body\b[^>]*>/i.test(html)) {
    return html.replace(/<body\b[^>]*>/i, match => `${match}\n${script}`);
  }
  if (/<html\b[^>]*>/i.test(html)) {
    return html.replace(/<html\b[^>]*>/i, match => `${match}\n${script}`);
  }
  return `${script}\n${html}`;
}
