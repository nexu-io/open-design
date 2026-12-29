import { AMPHION_LIVE_MODEL_ID, modelAvailable } from './local-model-weights.ts';
import http from 'node:http';
import { homedir } from 'node:os';
import path from 'node:path';

export interface AmphionLiveStatus {
  amphionLiveReady: boolean;
  amphionLiveWsUrl?: string;
  amphionLiveCached: boolean;
  amphionLiveModel: string;
}

const AMPHION_MODEL_NAME = 'AmphionLive-1.0-9B-MLX';

export { AMPHION_LIVE_MODEL_ID };
export const AMPHION_LIVE_MODEL_DIR = path.join(homedir(), '.cache', 'amphionlive-mlx', 'mlx-v4.3-9b');

export const AMPHION_LIVE_MODEL_SPEC = {
  id: AMPHION_LIVE_MODEL_ID,
  name: 'AmphionLive-1.0-9B',
  nameEn: 'AmphionLive-1.0-9B',
  role: 'Full-duplex speak-while-acting speech model (Apple Silicon MLX 4-bit, with barge-in)',
  roleEn: 'Full-duplex speak-while-acting speech model (Apple Silicon MLX 4-bit, with barge-in)',
  tier: 'optional' as const,
  format: 'MLX 4-bit',
  localPath: AMPHION_LIVE_MODEL_DIR,
  deletable: true,
} as const;

export function hasCachedAmphionLiveWeights(): Promise<boolean> {
  return modelAvailable(AMPHION_LIVE_MODEL_SPEC);
}

export function amphionEndpoint(enabled: boolean, env: NodeJS.ProcessEnv) {
  if (!enabled) return;
  const url = URL.parse(env.OPENTV_VOICE_AMPHION_URL ?? 'http://127.0.0.1:8769');
  if (!url || url.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
      || url.username || url.password || url.search || url.hash) {
    console.warn('Rejected OPENTV_VOICE_AMPHION_URL: expected a loopback HTTP base URL');
    return;
  }
  const base = url.origin + url.pathname.replace(/\/+$/, '');
  return { health: base + '/healthz', ws: base.replace(/^http:/, 'ws:') + '/ws/amphionlive' };
}

type Endpoint = ReturnType<typeof amphionEndpoint>;

// A dedicated worker lets the user change engines without reloading a project.
// The document never grants this port. Only the worker can open this exact socket.
export function amphionWorker(endpoint: Endpoint) {
  if (!endpoint) return new Response(null, { status: 403 });
  return new Response(`
    const socket = new WebSocket(${JSON.stringify(endpoint.ws)});
    socket.binaryType = 'arraybuffer';
    socket.onopen = () => postMessage({type: 'open'});
    socket.onmessage = event => postMessage({type: 'message', data: event.data});
    socket.onclose = () => postMessage({type: 'close'});
    onmessage = event => socket.send(event.data);
  `, { headers: {
    'Content-Type': 'text/javascript',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; connect-src " + new URL(endpoint.ws).origin,
  } });
}

export async function amphionHealthy(endpoint: Endpoint, signal?: AbortSignal): Promise<boolean> {
  if (!endpoint || signal?.aborted) return false;
  return new Promise((resolve) => {
    const timeout = AbortSignal.timeout(500);
    const req = http.get(endpoint.health, {
      agent: false, signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    }, res => {
      if (res.statusCode !== 200) { res.destroy(); resolve(false); return; }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', chunk => {
        body += chunk;
        if (body.length > 65536) res.destroy();
      });
      res.on('close', () => resolve(false));
      res.on('error', () => resolve(false));
      res.on('end', () => {
        try {
          resolve(JSON.parse(body)?.ok === true);
        } catch {
          // fail-open: an invalid health response leaves duplex unavailable.
          resolve(false);
        }
      });
    });
    req.on('error', () => resolve(false));
  });
}

export async function probeAmphionLiveStatus(endpoint: Endpoint, signal?: AbortSignal, speechOnly = false): Promise<AmphionLiveStatus> {
  const [ready, cached] = await Promise.all([
    amphionHealthy(endpoint, signal), speechOnly ? false : hasCachedAmphionLiveWeights(),
  ]);
  return {
    amphionLiveReady: ready,
    amphionLiveWsUrl: endpoint?.ws,
    amphionLiveCached: cached,
    amphionLiveModel: AMPHION_MODEL_NAME,
  };
}
