import { createHash } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { isClientRequestId } from '../../../gateway/request-uuid.ts';
import type { GameTestConfig } from '../../infra/game-test-config.ts';
import { Denied, verifyAssertion } from './assertion.ts';

export const assertionHeader = 'x-od-game-assertion';
const root = '/cloud-api/games';
const reserved = new Set([
  'external-feed', 'external-cover', 'import', 'random-trial', 'interactions', 'search',
  'community-feed', 'community-follows', 'market-trends', 'trend-board',
]);
const allowedHeaders = new Set([
  assertionHeader, 'host', 'accept', 'content-length', 'transfer-encoding', 'connection', 'origin',
  'content-type', 'content-encoding', 'sec-fetch-site', 'sec-fetch-mode', 'accept-encoding', 'accept-language', 'user-agent',
]);
const operations = new Set(['GET', 'GET/card', 'GET/tuning', 'POST/update-meta', 'PUT/tuning/draft', 'POST/tuning/commit']);

function queryNames(method: string, path: string) {
  if (path === root && method === 'GET') return ['limit', 'offset', 'cursor', 'locale', 'category', 'sort'];
  if (path === root && method === 'POST') return [];
  const match = /^\/cloud-api\/games\/([A-Za-z0-9_-]{1,128})(\/.*)?$/.exec(path);
  if (!match || reserved.has(match[1]) || !operations.has(method + (match[2] ?? ''))) throw new Denied(404);
  return match[2] === '/card' ? ['templatePublicationId', 'details'] : [];
}

function validateQuery(names: string[], raw: string | undefined) {
  if (raw === undefined) return;
  if (!raw || Buffer.byteLength(raw) > 2048) throw new Denied(400);
  const params = new URLSearchParams(raw);
  let last = -1;
  for (const [name, value] of params) {
    const index = names.indexOf(name);
    if (index <= last || !value.trim() || /[\p{Cc}\\]/u.test(value)) throw new Denied(400);
    last = index;
    if (name === 'details' && value !== 'play') throw new Denied(400);
    if (name === 'templatePublicationId' && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value)) throw new Denied(400);
    if (name === 'limit' && (!/^\d+$/.test(value) || +value < 1 || +value > 100)) throw new Denied(400);
    if (name === 'offset' && (!/^\d+$/.test(value) || !Number.isSafeInteger(+value))) throw new Denied(400);
  }
  if (params.toString() !== raw) throw new Denied(400);
}

function checkHeaders(req: IncomingMessage, write: boolean, shell: string) {
  const headers = req.headersDistinct;
  for (const [name, values] of Object.entries(headers)) {
    if (!allowedHeaders.has(name) || values?.length !== 1) throw new Denied(400);
  }
  if ((headers['sec-fetch-site'] && headers['sec-fetch-site'][0] !== 'same-origin') ||
      ((headers.origin || write) && headers.origin?.[0] !== shell)) throw new Denied(403);
  const type = headers['content-type'];
  if (headers['content-encoding'] || ((type || write) &&
      !/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(type?.[0] ?? ''))) throw new Denied(415);
  return headers[assertionHeader]?.[0] ?? '';
}

function validateBody(target: string, bytes: Buffer) {
  let body;
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    throw new Denied(400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      ['userId', 'workspaceId', 'appUserId', 'externalWorkspaceId', 'role', 'scopes', '_method']
        .some(name => Object.hasOwn(body, name))) throw new Denied(400);
  if (target === root && (!isClientRequestId(body.requestId) || typeof body.prompt !== 'string' ||
      !body.prompt.trim() || body.prompt.length > 20000 ||
      (body.multiplayer !== undefined && body.multiplayer !== false))) throw new Denied(400);
  if (target.endsWith('/update-meta')) {
    const fields = ['title', 'description', 'controls', 'cover', 'gameplayScreenshots', 'i18n',
      'genre', 'style', 'setting', 'orientation', 'playableAd', 'ads'];
    if (Object.keys(body).some(key => !fields.includes(key))) throw new Denied(400);
  }
  if (body.patch !== undefined && (!body.patch || typeof body.patch !== 'object' || Array.isArray(body.patch))) {
    throw new Denied(400);
  }
  if (target.endsWith('/tuning/commit') &&
      (typeof body.expectedRevision !== 'string' || !body.expectedRevision.trim())) throw new Denied(400);
}

async function readOnce(req: IncomingMessage, write: boolean, target: string) {
  const limit = target.endsWith('/tuning/draft') || target.endsWith('/tuning/commit') ? 65536 : 524288;
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      if (!Buffer.isBuffer(chunk) || !write) throw new Denied(400);
      total += chunk.length;
      if (total > limit) throw new Denied(413);
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  } catch (error) {
    throw error instanceof Denied ? error : new Denied(400);
  }
}

export async function readSignedRequest(req: IncomingMessage, config: GameTestConfig) {
  const { method, url } = req;
  if (!url || !method || /[^!-~]|[#\\]/.test(url)) throw new Denied(400);
  const [path, query, extra] = url.split('?');
  if (extra !== undefined || !path.startsWith('/') || /%|\.\.|\/\/|\/$|\/\.(?:\/|$)/.test(path)) throw new Denied(400);
  validateQuery(queryNames(method, path), query);
  const write = method !== 'GET';
  const claims = verifyAssertion(config, checkHeaders(req, write, config.shellOrigin), method, url, write ? config.shellOrigin : '');
  const bytes = await readOnce(req, write, url);
  if (createHash('sha256').update(bytes).digest('base64url') !== claims.body) throw new Denied(401);
  if (write) validateBody(url, bytes);
  if (!claims.scopes.includes('projects:read') ||
      (write && (claims.role === 'viewer' || !claims.scopes.includes('projects:write')))) throw new Denied(403);
  return { claims, bytes };
}
