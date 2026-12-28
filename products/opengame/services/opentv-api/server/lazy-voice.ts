import type { legacyVoice } from './legacy-voice.ts';
import { voiceEnvironment, voiceServices } from './voice-services.ts';
import { Hono, type Context } from 'hono';
import { standaloneApiPrefix } from '../../../packages/opentv-shared/api-prefix.ts';
import type { ProviderService } from './providers/store.ts';

export function mountLazyVoice(app: Hono, providers: ProviderService, env: NodeJS.ProcessEnv, legacy?: Awaited<ReturnType<typeof legacyVoice>>) {
  const prefix = standaloneApiPrefix + '/voice-companion';
  if (legacy) app.post(prefix + '/legacy-services', async c => {
    // fail-open: malformed input gets the same 400 as an unknown service.
    const input = await c.req.json<{ action?: string; id?: string }>().catch(() => null);
    try {
      const result = await legacy.update(input);
      return result ? c.json(result) : c.json({ error: 'Check the local service and retry' }, 400);
    } catch {
      console.warn('Could not save local voice setting');
      return c.json({ error: 'Could not save local voice setting' }, 500);
    }
  });
  async function load() {
    const [{ voiceCompanionRoutes }, { stopLocalModelProcesses }] = await Promise.all([
      import('./voice-companion.ts'), import('./local-models.ts'),
    ]);
    const routes = new Hono().route(prefix, voiceCompanionRoutes(providers));
    routes.onError(error => { throw error; });
    return { routes, stopLocalModelProcesses };
  }
  let pending: ReturnType<typeof load> | undefined;
  const dispatch = async (c: Context) => {
    pending ??= load().catch(error => {
      pending = undefined;
      throw error;
    });
    const { routes } = await pending;
    return voiceEnvironment.run(legacy?.env ?? env, () => routes.fetch(c.req.raw, c.env));
  };
  app.all(prefix + '/*', dispatch);
  // guardApiRequests checks the last registered pattern before dispatch.
  app.post(prefix + '/transcribe', dispatch);
  return {
    // Keep the CSP in sync with voice-companion without importing the engine.
    asrWsUrl: voiceServices(legacy?.env ?? env).streaming?.replace(/^http/, 'ws'),
    async stopLocalModelProcesses() {
      // fail-open: a failed import already rejects its request and never starts a model.
      if (pending) await pending.then(voice => voice.stopLocalModelProcesses(), () => undefined);
    },
  };
}
