import type { Hono, MiddlewareHandler } from 'hono';
import type { Redis } from 'ioredis';
import { LEGACY_API_PREFIX } from '../../shared/api-paths.ts';
import type { AuthEnv } from '../auth/index.ts';
import { gameChatUploads } from './game-chat-uploads.ts';

const CLOUD_BRIDGE_ROUTES = [
  // Platform-neutral prefix (OPEND-5964); Studio calls these. The `/motion-api` forms stay for older clients.
  '/cloud-api/super-agent',
  '/cloud-api/super-agent/*',
  '/cloud-api/agent-runtimes',
  '/cloud-api/agent-runtimes/*',
  '/cloud-api/settings/agents',
  '/cloud-api/settings/agents/*',
  '/cloud-api/games',
  '/cloud-api/games/*',
  LEGACY_API_PREFIX + '/super-agent',
  LEGACY_API_PREFIX + '/super-agent/*',
  LEGACY_API_PREFIX + '/games',
  LEGACY_API_PREFIX + '/games/*',
  LEGACY_API_PREFIX + '/agent-runtimes',
  LEGACY_API_PREFIX + '/agent-runtimes/*',
] as const;

type ChatUploads = Omit<Parameters<typeof gameChatUploads>[0], 'auth' | 'reserve' | 'consume'> & {
  tickets: Pick<Redis, 'set' | 'getdel'>;
};

export function mountCloudBridgeRoutes(
  app: Hono<AuthEnv>,
  auth: MiddlewareHandler<AuthEnv>,
  bridge: MiddlewareHandler<AuthEnv>,
  uploads?: ChatUploads,
) {
  // Match only the two ticket endpoints before the existing raw upload and attachment readers.
  if (uploads) {
    const { tickets, ...deps } = uploads;
    app.route('/cloud-api/super-agent/uploads', gameChatUploads({
      ...deps, auth,
      reserve: (key, value, ttl) => tickets.set(key, value, 'EX', ttl),
      consume: key => tickets.getdel(key),
    }));
  }
  for (const route of CLOUD_BRIDGE_ROUTES) app.all(route, auth, bridge);
}
