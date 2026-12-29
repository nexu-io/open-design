import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import { standaloneApiPrefix } from '../../../packages/opentv-shared/api-prefix.ts';

export function listenerOrigin(host: string, port: number) {
  const address = host.includes(':') && !host.startsWith('[') ? '[' + host + ']' : host;
  return 'http://' + address + ':' + port;
}

export const sessionToken = () => randomBytes(32).toString('base64url');

export function matchesToken(value: string | null, token: string) {
  if (!value || value.length !== token.length) return false;
  const bytes = Buffer.from(value);
  return bytes.length === token.length && timingSafeEqual(bytes, Buffer.from(token));
}

export function apiSession(token: string): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.path === standaloneApiPrefix + '/health' && ['GET', 'HEAD'].includes(c.req.method)) return next();
    if (!matchesToken(c.req.raw.headers.get('X-OpenTV-Token'), token)) {
      return c.json({ error: 'Authentication required' }, 401, { 'Cache-Control': 'no-store' });
    }
    return next();
  };
}

export function mcpSession(token: string): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.method === 'OPTIONS') return next();
    if (!matchesToken(c.req.raw.headers.get('Authorization'), 'Bearer ' + (turns.get(c.req.url) ?? token))) {
      return c.json({ error: 'Authentication required' }, 401, {
        'WWW-Authenticate': 'Bearer', 'Cache-Control': 'no-store',
      });
    }
    return next();
  };
}

// External CLIs never need the unrestricted server bearer. The turn guard
// still enforces project, revision, permissions and cancellation on every tool.
const turns = new Map<string, string>();

export function registerTurn(url: string) {
  turns.set(url, sessionToken());
  return () => turns.delete(url);
}

export function turnEnvironment(url?: string): Record<string, string> {
  const token = url && turns.get(url);
  return token ? { OPENTV_MCP_TOKEN: token } : {};
}

export function turnHeaders(url?: string, expandEnv = false) {
  const token = url && turns.get(url);
  return token ? { headers: { Authorization: 'Bearer ' + (expandEnv ? '${OPENTV_MCP_TOKEN}' : token) } } : {};
}

export function codexBearer(url?: string) {
  return url && turns.has(url) ? ['-c', 'mcp_servers.opentv_session.bearer_token_env_var="OPENTV_MCP_TOKEN"'] : [];
}
