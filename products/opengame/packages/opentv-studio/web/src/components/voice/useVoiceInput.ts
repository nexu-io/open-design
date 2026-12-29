import { useCallback, useEffect, useRef, useState } from 'react';
import { getVoiceStatus, type VoiceStatus } from '../../api/voice';
import type { OpenSkydiveSttEngine } from './openSkydivePrefs';

// An HTTP health probe cannot rule out an upgrade-only server. Require a real
// WebSocket handshake before requesting microphone access in streaming mode.
export function canTryStreaming(status: VoiceStatus) {
  return Boolean(status.streamingAsrWsUrl);
}

export function useVoiceInput(engine: OpenSkydiveSttEngine, locale: string) {
  const [micNotice, setMicNotice] = useState<'checking' | 'model' | 'unreachable' | 'microphone' | null>(null);
  const micStartRef = useRef<AbortController | null>(null);
  const cancelStart = useCallback(() => {
    micStartRef.current?.abort();
    micStartRef.current = null;
  }, []);

  useEffect(() => {
    setMicNotice(null);
    return cancelStart;
  }, [cancelStart, engine]);

  // The drawer can be closed or its last poll stale. Check every local start.
  const checkVoiceInput = useCallback(async (start: (status: VoiceStatus, signal: AbortSignal) => Promise<void>) => {
    if (micStartRef.current) return;
    const controller = new AbortController();
    const { signal } = controller;
    micStartRef.current = controller;
    setMicNotice('checking');
    try {
      const status = await getVoiceStatus(locale, AbortSignal.any([signal, AbortSignal.timeout(12_000)]), true, engine === 'duplex');
      if (signal.aborted) return;
      if (!status) {
        setMicNotice('unreachable');
      } else if ((engine === 'duplex' && status.amphionLiveReady && status.amphionLiveWsUrl) ||
          ((engine === 'stream' || engine === 'duplex') && canTryStreaming(status)) || status.sensevoiceReady || status.whisperReady) {
        await start(status, signal);
      } else {
        setMicNotice(status.transcriptionConfigured ? 'unreachable' : 'model');
      }
    } catch {
      if (!signal.aborted) setMicNotice('unreachable');
    } finally {
      if (micStartRef.current === controller) {
        micStartRef.current = null;
        setMicNotice(current => current === 'checking' ? null : current);
      }
    }
  }, [engine, locale]);

  return { micNotice, setMicNotice, checkVoiceInput, cancelStart, pendingMic: micStartRef };
}

export async function openVoiceCapture(signal: AbortSignal, socket?: WebSocket) {
  if (signal.aborted) socket?.close();
  signal.throwIfAborted();
  // The browser can leave its permission prompt pending indefinitely.
  const closePendingSocket = () => socket?.close();
  if (socket) signal.addEventListener('abort', closePendingSocket, { once: true });
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  }).finally(() => signal.removeEventListener('abort', closePendingSocket));
  try {
    signal.throwIfAborted();
    if (socket && socket.readyState !== WebSocket.OPEN) throw new Error('ASR disconnected during microphone setup');
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    const source = ctx.createMediaStreamSource(stream);
    const processor = ctx.createScriptProcessor(2048, 1, 1);
    return { stream, ctx, source, processor };
  } catch (error) {
    stream.getTracks().forEach(track => track.stop());
    throw error;
  }
}

export function connectStreamingAsr(signal: AbortSignal, wsUrl?: string) {
  return new Promise<WebSocket>((resolve, reject) => {
    signal.throwIfAborted();
    if (!wsUrl) throw new Error('Streaming ASR is not configured');
    const sock = new WebSocket(wsUrl);
    const cleanup = () => {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      sock.onopen = sock.onerror = sock.onclose = null;
    };
    const cancel = () => {
      cleanup();
      sock.close();
      reject(signal.reason ?? new Error('Streaming ASR WebSocket unavailable'));
    };
    const timer = window.setTimeout(cancel, 1800);
    signal.addEventListener('abort', cancel, { once: true });
    sock.onopen = () => {
      cleanup();
      resolve(sock);
    };
    sock.onerror = sock.onclose = cancel;
  });
}

export const SAMPLE_RATE_TARGET = 16_000;

export function encodeWav16k(pcm: Int16Array): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);
  const writeStr = (off: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE_TARGET, true);
  view.setUint32(28, SAMPLE_RATE_TARGET * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcm.length * 2, true);
  let off = 44;
  for (let i = 0; i < pcm.length; i++, off += 2) {
    view.setInt16(off, pcm[i], true);
  }
  return buffer;
}
