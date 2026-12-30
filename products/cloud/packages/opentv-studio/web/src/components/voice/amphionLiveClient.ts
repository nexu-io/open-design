import { amphionWorkerUrl } from '../../api/voice';

// Local full-duplex AmphionLive-1.0-9B-MLX WebSocket client (Profile A tuned).
// Streams 16kHz mono PCM16 in exact 80ms binary frames (1280 samples / 2560 bytes)
// and receives native mid-utterance `delegate` tool calls + neural `yield` interrupts
// with zero regex sentence-splitting and zero tool-result echo blocking rapid combos.

export interface AmphionLiveSessionOptions {
  wsUrl: string;
  signal: AbortSignal;
  locale: string;
  sceneInstructions: string;
  onReady: () => void;
  onLevels: (levels: number[]) => void;
  onReplyText: (text: string, isFinal: boolean) => void;
  onDelegate: (instruction: string) => void;
  onYield: () => void;
  onFallback: (reason: string) => void;
}

export interface AmphionLiveHandle {
  stop: () => void;
}

const TARGET_SAMPLE_RATE = 16_000;
const FRAME_SAMPLES = 1280; // 80ms @ 16kHz
const PROMPT_LANGUAGE_BY_LOCALE: Record<string, 'zh' | 'en'> = {
  'zh-CN': 'zh',
  zh: 'zh',
};

// Profile A: empirically validated on 6 real-time streaming scenarios (3/3 mid-sentence split,
// 3/3 rapid combo, 0 false triggers on hesitation/chatter, and long-utterance support).
const PROFILE_A_DECODE = {
  force_reply_after: 0.48,
  force_result_after: 0.48,
  force_min_speech: 0.24,
  bias_window: [4, 240],
  start_pad_bias: -2.0,
} as const;

export function resampleToInt16(chunks: Float32Array[], sourceRate: number): Int16Array<ArrayBuffer> {
  let totalLength = 0;
  for (const c of chunks) totalLength += c.length;
  if (totalLength === 0) return new Int16Array(0);
  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  return resampleFloatToInt16(merged, sourceRate);
}

function resampleFloatToInt16(input: Float32Array, fromRate: number): Int16Array<ArrayBuffer> {
  if (input.length === 0) return new Int16Array(0);
  if (fromRate === TARGET_SAMPLE_RATE) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = fromRate / TARGET_SAMPLE_RATE;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = input[idx] ?? 0;
    const b = input[Math.min(idx + 1, input.length - 1)] ?? a;
    const s = Math.max(-1, Math.min(1, a + (b - a) * frac));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function isLoopbackWsUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'ws:' && !parsed.username && !parsed.password &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]')
    );
  } catch {
    // fail-open: invalid URL treated as non-loopback and rejected cleanly.
    return false;
  }
}

export interface DelegateQueue {
  enqueue: (text: string) => void;
  clear: () => void;
}

export function createDelegateQueue(runOne: (text: string) => Promise<void>): DelegateQueue {
  const pending: string[] = [];
  let running = false;

  const drain = async () => {
    if (running) return;
    running = true;
    try {
      while (pending.length > 0) {
        const next = pending.shift();
        if (!next) continue;
        try {
          await runOne(next);
        } catch {
          // fail-open: one failed delegated command must not jam subsequent voice commands.
        }
      }
    } finally {
      running = false;
    }
  };

  return {
    enqueue(text: string) {
      const cleaned = text.trim();
      if (!cleaned) return;
      pending.push(cleaned);
      void drain();
    },
    clear() {
      pending.length = 0;
    },
  };
}

export async function startAmphionLiveSession(opts: AmphionLiveSessionOptions): Promise<AmphionLiveHandle> {
  if (!isLoopbackWsUrl(opts.wsUrl)) {
    throw new Error('AmphionLive only connects to loopback ws://127.0.0.1');
  }

  let stopped = false;
  let ready = false;
  let ws: Worker | null = null;
  let cancelHandshake: (() => void) | undefined;
  let stream: MediaStream | null = null;
  let ctx: AudioContext | null = null;
  let processor: ScriptProcessorNode | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let pendingPcm = new Int16Array(0);
  let activeReplyText = '';

  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    if (processor) {
      processor.onaudioprocess = null;
      try { processor.disconnect(); } catch { /* fail-open: audio node cleanup */ }
      processor = null;
    }
    if (source) {
      try { source.disconnect(); } catch { /* fail-open: audio node cleanup */ }
      source = null;
    }
    if (ctx) {
      void ctx.close().catch(() => { /* fail-open: AudioContext may already be closed */ });
      ctx = null;
    }
    if (stream) {
      stream.getTracks().forEach((tr) => tr.stop());
      stream = null;
    }
    opts.signal.removeEventListener('abort', cleanup);
    cancelHandshake?.();
    ws?.terminate();
    ws = null;
  };

  try {
    opts.signal.throwIfAborted();
    opts.signal.addEventListener('abort', cleanup, { once: true });
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    if (stopped) {
      stream.getTracks().forEach(track => track.stop());
      return { stop: cleanup };
    }

    const socket = new Worker(amphionWorkerUrl());
    ws = socket;

    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error('AmphionLive handshake timeout')), 2500);
      cancelHandshake = () => { window.clearTimeout(timer); reject(opts.signal.reason); };
      const onOpen = () => {
        socket.postMessage(
          JSON.stringify({
            type: 'session.start',
            mode: 'delegation',
            prompt_language: PROMPT_LANGUAGE_BY_LOCALE[opts.locale] ?? 'en',
            scene_instructions: opts.sceneInstructions,
            decode: PROFILE_A_DECODE,
          }),
        );
      };
      socket.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('AmphionLive WebSocket connection failed'));
      };
      socket.onmessage = ({ data: ev }) => {
        if (stopped) return;
        if (ev.type === 'open') return onOpen();
        if (ev.type === 'close') return onClose();
        if (typeof ev.data !== 'string') return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(ev.data) as Record<string, unknown>;
        } catch {
          // fail-open: ignore malformed non-JSON control messages.
          return;
        }
        const mtype = String(msg.type || '');
        if (!ready) {
          if (mtype === 'session.ready') {
            ready = true;
            cancelHandshake = undefined;
            window.clearTimeout(timer);
            opts.onReady();
            resolve();
          } else if (mtype === 'error') {
            window.clearTimeout(timer);
            reject(new Error(String(msg.message || 'AmphionLive session rejected')));
          }
          return;
        }
        if (mtype === 'reply.started') {
          activeReplyText = '';
        } else if (mtype === 'reply.text') {
          const delta = typeof msg.text === 'string' ? msg.text : '';
          if (delta) {
            activeReplyText += delta;
            opts.onReplyText(activeReplyText, false);
          }
        } else if (mtype === 'reply.done') {
          const finalText = typeof msg.text === 'string' && msg.text ? msg.text : activeReplyText;
          if (finalText) opts.onReplyText(finalText, true);
          activeReplyText = '';
        } else if (mtype === 'tool_call') {
          const name = String(msg.name || '');
          const args = (msg.arguments && typeof msg.arguments === 'object' ? msg.arguments : {}) as Record<string, unknown>;
          const delegatedText = typeof args.text === 'string' ? args.text.trim() : '';
          if (name === 'delegate' && delegatedText) {
            // Profile A: intentionally do NOT echo role:"tool" back so rapid combos & mid-sentence
            // follow-up clauses are never swallowed by verbal completion replies.
            opts.onDelegate(delegatedText);
          }
        } else if (mtype === 'yield') {
          opts.onYield();
        }
      };
      const onClose = () => {
        if (!ready) {
          window.clearTimeout(timer);
          reject(new Error('AmphionLive closed before ready'));
        } else if (!stopped) {
          cleanup();
          opts.onFallback('disconnected');
        }
      };
    });

    if (stopped || !stream || !ws) {
      cleanup();
      return { stop: cleanup };
    }

    ctx = new AudioContext();
    source = ctx.createMediaStreamSource(stream);
    processor = ctx.createScriptProcessor(2048, 1, 1);
    processor.onaudioprocess = (ev) => {
      if (stopped || !ws || !ready) return;
      const input = ev.inputBuffer.getChannelData(0);
      let sumSq = 0;
      for (let i = 0; i < input.length; i++) sumSq += input[i] * input[i];
      const rms = Math.sqrt(sumSq / Math.max(1, input.length));
      const base = Math.min(20, Math.max(4, Math.round(rms * 220)));
      opts.onLevels([base * 0.65, base * 0.85, base, base * 1.1, base * 0.9, base * 0.75, base * 0.6]);

      const chunk = resampleFloatToInt16(input, ctx?.sampleRate || 48_000);
      if (chunk.length === 0) return;
      const merged = new Int16Array(pendingPcm.length + chunk.length);
      merged.set(pendingPcm, 0);
      merged.set(chunk, pendingPcm.length);

      let offset = 0;
      while (merged.length - offset >= FRAME_SAMPLES) {
        const frame = merged.slice(offset, offset + FRAME_SAMPLES);
        ws.postMessage(frame.buffer, [frame.buffer]);
        offset += FRAME_SAMPLES;
      }
      pendingPcm = merged.slice(offset);
    };
    source.connect(processor);
    processor.connect(ctx.destination);
    return { stop: cleanup };
  } catch (err) {
    cleanup();
    throw err;
  }
}
