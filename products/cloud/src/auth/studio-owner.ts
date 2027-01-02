import { createHash } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response';
import type { AuthEnv } from './middleware.ts';
import type { AuthContext } from '../contracts/auth.ts';

/** A comparison key only. Never accept this value as authentication or as a workspace selector. */
export function studioOwnerLabel(auth: AuthContext) {
  return createHash('sha256').update(JSON.stringify([auth.userId, auth.workspaceId])).digest('hex');
}

export function studioOwnerHeaders(auth: AuthContext | undefined, set: (name: string, value: string) => void) {
  if (!auth || auth.authMethod !== 'session_cookie' && auth.authMethod !== 'dev_bypass') return;
  set('X-Studio-Owner', studioOwnerLabel(auth));
  set('Cache-Control', 'private, no-store');
  set('CDN-Cache-Control', 'no-store');
  set('Cloudflare-CDN-Cache-Control', 'no-store');
}

// Run outside the route guards so both the account router and workspace routers have resolved their own auth.
export const studioOwner: MiddlewareHandler<AuthEnv> = async (c, next) => {
  await next();
  if (c.res === RESPONSE_ALREADY_SENT || !c.res.ok) return;
  if (c.req.path === '/auth/me' || /^\/(?:motion-api|cloud-api|api)\//.test(c.req.path)) {
    studioOwnerHeaders(c.get('auth'), (name, value) => {
      if (name === 'Cache-Control' && c.res.headers.get(name) === 'no-store') return;
      c.header(name, value);
    });
  }
};
