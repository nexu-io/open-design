import { Hono, type Context } from 'hono';
import { multipartRoutes } from '../request-guard.ts';
import type { RegisterRemakeRoutesOptions } from './routes.ts';

// One service pair per server, shared by Studio and MCP even on concurrent first requests.
export function lazyRemake(options: RegisterRemakeRoutesOptions) {
  async function create() {
    const [{ registerRemakeRoutes }, { RemakeService }, { AdaptService }, { LinkPreviews }] = await Promise.all([
      import('./routes.ts'), import('./service.ts'), import('./adapt.ts'), import('./link-preview.ts'),
    ]);
    const { store, providers, tracker } = options;
    const remakeService = new RemakeService(store, providers, tracker);
    const adaptService = new AdaptService(store, providers, remakeService, { tracker });
    const app = new Hono();
    const previews = options.hosted ? undefined : new LinkPreviews();
    registerRemakeRoutes(app, { ...options, previews, remakeService, adaptService });
    return { app, adaptService, previews };
  }
  let services: ReturnType<typeof create> | undefined;
  const load = () => services ??= create().catch(error => {
    services = undefined;
    throw error;
  });
  return Object.assign(load, {
    async close() { await (await services)?.previews?.close(); },
  });
}

export function mountLazyRemake(app: Hono, load: ReturnType<typeof lazyRemake>) {
  const dispatch = async (c: Context) => (await load()).app.fetch(c.req.raw, c.env);
  app.all('/api/remake/*', dispatch);
  // guardApiRequests checks the last matched pattern before dispatch. Preserve
  // the specific upload patterns even while the inner router is still cold.
  for (const entry of multipartRoutes) {
    const [method, route] = entry.split(' ');
    if (route.startsWith('/remake/')) app.on(method, '/api' + route, dispatch);
  }
}
