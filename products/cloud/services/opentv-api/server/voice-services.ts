import { AsyncLocalStorage } from 'node:async_hooks';
import { loopbackFetch } from './loopback-fetch.ts';
import type { ChildProcess } from 'node:child_process';

export const voiceEnvironment = new AsyncLocalStorage<NodeJS.ProcessEnv>();

// Optional third-party servers are not owned by Studio. Never discover one
// by sending microphone audio, screen captures or transcripts to guessed ports.
export function voiceServices(env: NodeJS.ProcessEnv) {
  const endpoint = (key: string) => {
    const raw = (voiceEnvironment.getStore() ?? env)[key];
    const url = raw && URL.parse(raw);
    if (!url || url.username || url.password || url.hash) return;
    if (url.protocol === 'https:' || (url.protocol === 'http:' &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) return raw?.trim();
  };
  // Local env files are loaded after module imports. Resolve on access so
  // the UI CSP, speech routes and model inventory see the same settings.
  return {
    get streaming() {
      const raw = endpoint('OPENTV_VOICE_STREAMING_ASR_URL');
      const streaming = raw && new URL(raw);
      return streaming && streaming.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(streaming.hostname)
        ? raw : undefined;
    },
    get sensevoice() { return endpoint('OPENTV_VOICE_SENSEVOICE_URL'); },
    get whisper() { return endpoint('OPENTV_VOICE_WHISPER_URL'); },
    get dexter() { return endpoint('OPENTV_VOICE_DEXTER_URL')?.replace(/\/+$/, ''); },
    get livekit() { return endpoint('OPENTV_VOICE_LIVEKIT_EOU_URL')?.replace(/\/+$/, ''); },
    get mlx() { return endpoint('OPENTV_VOICE_LOCAL_MLX_URL'); },
  };
}

interface VisionSession { origin: string; headers: { Authorization: string } }
const sessions = new WeakMap<ChildProcess, VisionSession>();

// fd 3 is a private one-shot pipe. Credentials never enter argv, env or logs.
export function receiveVisionSession(child: ChildProcess) {
  const pipe = child.stdio[3];
  if (!pipe) throw new Error('Missing vision service pipe');
  let message = '';
  pipe.on('data', chunk => {
    message += chunk.toString('ascii');
    if (message.length > 256) pipe.destroy();
  });
  pipe.on('error', () => child.kill());
  pipe.once('end', () => {
    const match = /^(\d{1,5}) ([\w-]{43})$/.exec(message);
    if (!match || +match[1] < 1 || +match[1] > 65535) return;
    sessions.set(child, { origin: 'http://127.0.0.1:' + match[1], headers: { Authorization: 'Bearer ' + match[2] } });
  });
}

export function visionSession(child: ChildProcess | null) {
  return child && sessions.get(child);
}

export async function visionHealthy(child: ChildProcess | null) {
  const session = visionSession(child);
  if (!session) return false;
  try {
    return (await loopbackFetch(session.origin + '/v1/models', { headers: session.headers, signal: AbortSignal.timeout(500) })).ok;
  } catch {
    // fail-open: A stopped or still-loading model is reported as unavailable.
    return false;
  }
}
