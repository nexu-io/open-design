import type { voiceServices } from './voice-services.ts';

export async function voiceReady(endpoint?: string, kind: 'speech' | 'stream' | 'base' = 'base', send: typeof fetch = fetch) {
  if (!endpoint) return false;
  try {
    const options = { redirect: 'error', signal: AbortSignal.timeout(800) } as const;
    const speech = kind === 'speech';
    const url = kind === 'stream' ? new URL('/', endpoint) : new URL(endpoint);
    if (kind === 'base' && !url.pathname.endsWith('/')) url.pathname += '/';
    const check = (method: string) => send(url, { ...options, method });
    const res = await check(speech ? 'HEAD' : 'GET');
    if (kind === 'stream' && res.status === 426) return true;
    if (speech && /text\/html|application\/xhtml/i.test(res.headers.get('content-type') ?? '')) return false;
    // Confirm POST-only routes without any audio before requesting microphone access.
    if (speech && [404, 405, 501].includes(res.status)) {
      if (res.status === 405 && res.headers.get('allow')?.split(',').some(method => method.trim() === 'POST')) return true;
      const probe = await check('POST');
      await probe.body?.cancel();
      return probe.ok || [400, 415, 422].includes(probe.status);
    }
    return res.ok;
  } catch {
    // fail-open: Optional external services are reported as unavailable.
    return false;
  }
}

export function voiceReadiness(voice: ReturnType<typeof voiceServices>, request: Request, speechOnly: boolean, send: typeof fetch = fetch) {
  const starting = request.method === 'POST';
  const speechReady = (endpoint: string | undefined, kind: 'whisper' | 'sensevoice') =>
    starting && endpoint ? probeVoiceService(endpoint, kind, send, request.signal)
      // fail-open: A failed optional service check leaves that recognizer unavailable.
      .catch(() => false) : voiceReady(endpoint, 'speech', send);
  return Promise.all([
    voiceReady(voice.streaming, 'stream', send), speechReady(voice.sensevoice, 'sensevoice'), speechReady(voice.whisper, 'whisper'),
    ...(speechOnly ? [] : [voiceReady(voice.livekit, 'base', send), voiceReady(voice.dexter, 'base', send)]),
  ]);
}

// Exercise the same audio decoders as /transcribe with generated mono PCM silence.
function silentWav(durationMs: number) {
  const sampleRate = 16_000;
  const byteRate = sampleRate * 2;
  const bytes = Buffer.alloc(44 + byteRate * durationMs / 1000);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sampleRate, 24);
  bytes.writeUInt32LE(byteRate, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(bytes.length - 44, 40);
  return bytes;
}

export async function probeVoiceService(endpoint: string, kind: 'sensevoice' | 'whisper', request: typeof fetch, parent?: AbortSignal) {
  const timeout = AbortSignal.timeout(kind === 'whisper' ? 10_000 : 8_000);
  const signal = parent ? AbortSignal.any([timeout, parent]) : timeout;
  const init: RequestInit = { method: 'POST', signal, redirect: 'error' };
  if (kind === 'whisper') {
    const form = new FormData();
    form.set('model', 'whisper-1');
    form.set('file', new Blob([silentWav(320)], { type: 'audio/wav' }), 'audio.wav');
    init.body = form;
  } else {
    init.headers = { 'Content-Type': 'audio/wav' };
    // Allow for SenseVoice servers that reject clips shorter than half a second.
    init.body = silentWav(1000);
  }
  const route = await postSpeech(endpoint, init, request);
  const html = /text\/html|application\/xhtml/i.test(route.headers.get('content-type') ?? '');
  if (html || !route.ok) return false;
  const data = await route.json() as { text?: unknown };
  return typeof data?.text === 'string';
}

// Accept a trailing slash on the configured route only. Never forward a
// recording or a probe to a different listener, path or query.
export async function postSpeech(endpoint: string, init: RequestInit, request: typeof fetch = fetch) {
  const response = await request(endpoint, { ...init, redirect: 'manual' });
  if (response.status !== 307 && response.status !== 308) return response;
  const location = response.headers.get('location');
  const target = new URL(endpoint);
  if (!location || target.pathname.endsWith('/')) return response;
  target.pathname += '/';
  if (new URL(location, endpoint).href !== target.href) return response;
  await response.body?.cancel();
  return request(target.href, { ...init, redirect: 'error' });
}
