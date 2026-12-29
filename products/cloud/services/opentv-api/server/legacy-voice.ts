import { loopbackFetch } from './loopback-fetch.ts';
import { readConfigBytes, writePrivateConfig } from './providers/private-config.ts';

const defaults = [
  ['whisper', 'Whisper', 'WHISPER', '8080/v1/audio/transcriptions'],
  ['sensevoice', 'SenseVoice', 'SENSEVOICE', '8081/v1/audio/transcriptions'],
  ['streaming', 'Streaming ASR', 'STREAMING_ASR', '8082'],
  ['mlx', 'MLX', 'LOCAL_MLX', '8083/v1/chat/completions'],
  ['dexter', 'Dexter', 'DEXTER', '8084'],
  ['livekit', 'LiveKit EOU', 'LIVEKIT_EOU', '8085'],
].map(([id, name, key, path]) => ({ id, name, key: 'OPENTV_VOICE_' + key + '_URL', url: 'http://127.0.0.1:' + path }));

// Scope approvals to this desktop profile. A file can opt in only to the
// original addresses, never inject arbitrary URLs or override explicit settings.
export async function legacyVoice(configPath: string, explicit: NodeJS.ProcessEnv, probe = loopbackFetch) {
  const file = configPath + '.voice.json';
  const env: NodeJS.ProcessEnv = Object.fromEntries(defaults.map(({ key }) => [key, explicit[key]]));
  const services = defaults.filter(s => !explicit[s.key]);
  let saved: unknown;
  try {
    saved = JSON.parse((await readConfigBytes(file))?.toString() ?? '[]');
  } catch {
    console.warn('Could not read local voice approvals');
  }
  const approved = new Set(defaults.filter(s => Array.isArray(saved) && saved.includes(s.url)).map(s => s.url));
  for (const s of services) if (approved.has(s.url)) env[s.key] = s.url;
  async function available(url: string) {
    try {
      const response = await probe(new URL(url).href, { method: 'HEAD', signal: AbortSignal.timeout(800) });
      return !/text\/html/i.test(response.headers.get('content-type') ?? '') &&
        (response.ok || response.status === 405 || response.status === 426);
    } catch {
      // fail-open: No listener or an unexpected redirect is not a candidate.
      return false;
    }
  }
  let busy = false;
  async function update(input: { action?: string; id?: string } | null) {
    if (!input || busy) return null;
    const { action, id } = input;
    const service = services.find(s => s.id === id);
    if (action !== 'check' && (!service || (action !== 'enable' && action !== 'disable'))) return null;
    busy = true;
    try {
      const online = await Promise.all(services.map(s => available(s.url)));
      if (service && action !== 'check') {
        const { url, key } = service;
        if (action === 'enable' && !online[services.indexOf(service)]) return null;
        const next = new Set(approved);
        if (action === 'enable') next.add(url);
        else next.delete(url);
        await writePrivateConfig(file, JSON.stringify([...next]), false);
        if (action === 'enable') approved.add(url);
        else {
          approved.delete(url);
          delete env[key];
        }
      }
      return services.flatMap(({ id, name, url, key }, i) => online[i] || approved.has(url)
        ? [{ id, name, url, online: online[i], enabled: approved.has(url), pending: approved.has(url) && !env[key] }] : []);
    } finally {
      busy = false;
    }
  }
  return { env, update };
}
