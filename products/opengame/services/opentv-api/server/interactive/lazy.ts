import { Hono, type Context } from 'hono';
import { hostedApiPrefix, standaloneApiPrefix } from '../../../../packages/opentv-shared/api-prefix.ts';
import type { RegisterInteractiveRoutesOptions } from './routes.ts';

// One interactive router per server, shared even on concurrent first requests.
export function lazyInteractive(options: RegisterInteractiveRoutesOptions) {
  async function create() {
    const { registerInteractiveRoutes } = await import('./routes.ts');
    const app = new Hono();
    registerInteractiveRoutes(app, options);
    return { app };
  }
  let router: ReturnType<typeof create> | undefined;
  return () => router ??= create().catch(error => {
    router = undefined;
    throw error;
  });
}

export function mountLazyInteractive(app: Hono, load: ReturnType<typeof lazyInteractive>) {
  const dispatch = async (c: Context) => (await load()).app.fetch(c.req.raw, c.env);
  for (const prefix of [standaloneApiPrefix, hostedApiPrefix]) {
    app.all(`${prefix}/interactive/*`, dispatch);
    app.all(`${prefix}/projects/:projectId/interactive`, dispatch);
    app.all(`${prefix}/projects/:projectId/interactive/*`, dispatch);
  }
}
