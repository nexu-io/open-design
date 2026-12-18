import { createHash, createPublicKey, verify } from 'node:crypto';
import { IncomingMessage } from 'node:http';
import { ARCHIVE_QUOTAS } from '../archive/policy.js';
import { AuthError } from './common.js';

const forbiddenHeader = /^(?:cookie|authorization|proxy-authorization|content-encoding|trailer|x-workspace-id|x-(?:http-)?method(?:-override)?|x-internal-.*|x-dev-.*|x-od-user-id|x-od-workspace-role)$/i;
const signedHeaders = ['content-type', 'x-od-workspace-id', 'x-od-workspace-member-id',
  'x-archive-upload-token', 'x-od-console-intent', 'range', 'if-match', 'if-none-match', 'idempotency-key'];
const fields = ['iss', 'aud', 'iat', 'exp', 'jti', 'sub', 'wid', 'mid', 'sid', 'role', 'scopes',
  'method', 'target', 'origin', 'body', 'headers'];
const id = /^[A-Za-z0-9_-]{1,128}$/;
const kidPattern = /^[A-Za-z0-9_-]{1,64}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export interface PlatformConfig {
  partition: 'fixed-test' | 'shared-test' | 'local';
  localOrigin?: string;
  keys: { kid: string; spki: string; start: number; end: number }[];
}

export interface PlatformClaims {
  iss: string;
  sub: string;
  wid: string;
  mid: string;
  sid: string;
  iat: number;
  role: 'viewer' | 'editor' | 'admin' | 'owner';
  writable: boolean;
}

type Consume = (key: string, seconds: number) => Promise<boolean>;

function reject(): never { throw new AuthError(401, 'INVALID_PLATFORM_ASSERTION'); }

function decode(value: string) {
  const bytes = Buffer.from(value, 'base64url');
  if (!bytes.length || bytes.toString('base64url') !== value) reject();
  return bytes;
}

function object(segment: string, names: string[]): Record<string, unknown> {
  const bytes = decode(segment);
  let value;
  try { value = JSON.parse(bytes.toString('utf8')); } catch { reject(); }
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== names.length || !names.every(key => Object.hasOwn(value, key)) ||
      !bytes.equals(Buffer.from(JSON.stringify(value)))) reject();
  return value;
}

function platformOrigin(config: PlatformConfig) {
  if (config.partition === 'fixed-test') return 'https://apps-test.powerformer.net';
  if (config.partition === 'shared-test') return 'https://apps.open-design.powerformer.net';
  const url = URL.parse(config.localOrigin ?? '');
  if (config.partition !== 'local' || !url || !['http:', 'https:'].includes(url.protocol) ||
      url.origin !== config.localOrigin || !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)) {
    throw new Error('Invalid Design platform partition or origin');
  }
  return url.origin;
}

function targetUrl(target: string) {
  if (!/^\/[!-~]+$/.test(target) || /[#\\]|%(?![0-9a-f]{2})/i.test(target)) reject();
  const path = target.split('?', 1)[0]!;
  if (path.includes('//')) reject();
  const url = URL.parse(target, 'http://localhost');
  if (!url || url.pathname !== path || url.pathname + url.search !== target || /%(?:2f|5c|25|00|3f|23)/i.test(path)) reject();
  const names = new Set<string>();
  for (const key of url.searchParams.keys()) {
    if (!key || names.has(key) || /^(?:_?method|x-http-method-override)$/i.test(key)) reject();
    names.add(key);
  }
  return url;
}

function single(req: IncomingMessage, name: string) {
  const values = req.headersDistinct[name];
  if (!values) return '';
  const value = values[0];
  if (values.length !== 1 || !value || value.trim() !== value || /[^ -~]/.test(value)) reject();
  return value;
}

function checkSelection(url: URL, req: IncomingMessage, claims: PlatformClaims, data: Buffer, blob: boolean): unknown {
  const pathId = /^\/api\/(?:design\/)?workspaces\/([^/]+)/.exec(url.pathname)?.[1];
  const workspace = req.headers['x-od-workspace-id'];
  const member = req.headers['x-od-workspace-member-id'];
  const queryWorkspace = url.searchParams.get('workspaceId');
  const queryMember = url.searchParams.get('workspaceMemberId');
  // The client mirrors selections in headers and navigation URLs. Each channel
  // must be single-valued and every representation must agree.
  if ((member !== undefined && queryMember !== null && member !== queryMember) ||
      queryMember === '' ||
      (member ?? queryMember ?? '') !== claims.mid ||
      [pathId, workspace, queryWorkspace].some(value => value != null && value !== claims.wid)) reject();
  if (!data.length || blob) return;
  let body;
  try { body = JSON.parse(data.toString('utf8')); } catch { throw new AuthError(400, 'INVALID_BODY'); }
  if (body && typeof body === 'object') {
    if (Object.hasOwn(body, '_method') ||
        ['workspaceId', 'destinationWorkspaceId'].some(key => Object.hasOwn(body, key) && body[key] !== claims.wid) ||
        (Object.hasOwn(body, 'workspaceMemberId') && (typeof body.workspaceMemberId !== 'string' ||
          !id.test(body.workspaceMemberId) || (claims.mid && body.workspaceMemberId !== claims.mid)))) {
      throw new AuthError(403, 'WORKSPACE_FORBIDDEN');
    }
    // PUT /api/workspace/active sends its selection only in the signed body.
    if (Object.hasOwn(body, 'workspaceMemberId')) claims.mid = body.workspaceMemberId;
    if (req.method === 'PUT' && url.pathname === '/api/workspace/active') {
      return body.expectedCredentialRevision;
    }
  }
}

export function platformVerifier(config: PlatformConfig, consume: Consume, now = Date.now) {
  const origin = platformOrigin(config);
  const iss = 'od-platform:' + config.partition + ':design';
  const aud = 'open-design:' + config.partition + ':cloud-api';
  if (!Array.isArray(config.keys) || !config.keys.length) throw new Error('Design verification keys required');
  const keys = new Map<string, { key: ReturnType<typeof createPublicKey>; start: number; end: number }>();
  for (const { kid, spki, start, end } of config.keys) {
    if (typeof kid !== 'string' || !kidPattern.test(kid) || keys.has(kid) || typeof spki !== 'string' ||
        !spki.startsWith('-----BEGIN PUBLIC KEY-----') || !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) || end <= start || end - start > 86400) throw new Error('Invalid Design key window');
    const key = createPublicKey(spki);
    if (key.asymmetricKeyType !== 'ed25519' ||
        key.export({ type: 'spki', format: 'pem' }).toString().trim() !== spki.replaceAll('\r\n', '\n').trim()) {
      throw new Error('Expected Design Ed25519 public key');
    }
    keys.set(kid, { key, start, end });
  }

  async function authenticate(req: IncomingMessage) {
    const token = single(req, 'x-od-design-assertion');
    if (token.length > 4096 || token.split('.').length !== 3) reject();
    const [header, payload, signature] = token.split('.') as [string, string, string];
    const { alg, typ, kid } = object(header, ['alg', 'typ', 'kid']);
    if (alg !== 'EdDSA' || typ !== 'od-design-test+jwt' || typeof kid !== 'string') reject();
    const pinned = keys.get(kid);
    if (!pinned || !verify(null, Buffer.from(header + '.' + payload), pinned.key, decode(signature))) reject();
    const p = object(payload, fields);
    const { sub, wid, mid, sid, iat, exp, jti, role, scopes, target, method } = p;
    if (p.iss !== iss || p.aud !== aud || typeof iat !== 'number' || !Number.isSafeInteger(iat) ||
        typeof exp !== 'number' || exp !== iat + 30 || typeof jti !== 'string' || !uuid.test(jti) ||
        typeof sub !== 'string' || !id.test(sub) || typeof wid !== 'string' || !id.test(wid) ||
        typeof mid !== 'string' || (mid !== '' && !id.test(mid)) || typeof sid !== 'string' || decode(sid).length !== 32 ||
        (role !== 'viewer' && role !== 'editor' && role !== 'admin' && role !== 'owner') ||
        !Array.isArray(scopes) || scopes[0] !== 'projects:read' ||
        !(scopes.length === 1 || (scopes.length === 2 && scopes[1] === 'projects:write')) ||
        typeof target !== 'string' || target !== req.url || typeof method !== 'string' || method !== req.method ||
        !['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) reject();
    const checkTime = () => {
      const seconds = now() / 1000;
      if (seconds < pinned.start || iat < pinned.start || iat > seconds + 2 || seconds >= exp || exp > pinned.end) reject();
      return Math.ceil(exp - seconds) + 5;
    };
    checkTime();
    const url = targetUrl(target);
    const read = method === 'GET' || method === 'HEAD';
    const writable = role !== 'viewer' && scopes.length === 2;
    // Match the gateway's two read-only exceptions. Both still require Origin.
    const readOnlyAction = (method === 'POST' && url.pathname === '/auth/logout') ||
      (method === 'PUT' && url.pathname === '/api/workspace/active');
    if (!read && !writable && !readOnlyAction) reject();
    if (p.origin !== (read ? '' : origin) || p.origin !== single(req, 'origin') ||
        Object.keys(req.headersDistinct).some(name => forbiddenHeader.test(name))) reject();
    const values = signedHeaders.map(name => single(req, name));
    if (p.headers !== createHash('sha256').update(JSON.stringify(values)).digest('base64url') ||
        (req.headers['x-archive-upload-token'] && !/^\/api\/workspaces\/[^/]+\/archives\//.test(url.pathname))) reject();

    const blob = method === 'PUT' && /^\/api\/workspaces\/[^/]+\/archives\/blobs\/[^/]+$/.test(url.pathname);
    const max = blob ? ARCHIVE_QUOTAS.maxFileBytes : 16 * 1024 * 1024;
    const chunks: Buffer[] = [];
    let total = 0;
    const hash = createHash('sha256');
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      total += chunk.length;
      if (read) reject();
      if (total > max) throw new AuthError(413, 'BODY_TOO_LARGE');
      chunks.push(chunk);
      hash.update(chunk);
    }
    if (hash.digest('base64url') !== p.body || req.rawTrailers.length) reject();
    const claims = { iss, sub, wid, mid, sid, iat, role, writable } satisfies PlatformClaims;
    const expectedCredentialRevision = checkSelection(url, req, claims,
      blob ? Buffer.alloc(0) : Buffer.concat(chunks, total), blob);
    const ttl = checkTime();
    const accepted = await consume('od:design:assertion:' + iss + ':' + kid + ':' + jti, ttl)
      .catch(() => { throw new AuthError(503, 'REPLAY_STORE_UNAVAILABLE'); });
    if (!accepted) reject();
    checkTime();

    // Only signed fields reach the existing handlers. No assertion, source cookie or ambient authority.
    const request = new IncomingMessage(req.socket);
    request.method = method;
    request.url = target;
    request.complete = true;
    signedHeaders.forEach((name, i) => { if (values[i]) request.headers[name] = values[i]; });
    if (!read) request.headers.origin = origin;
    request.headers['content-length'] = String(total);
    for (const chunk of chunks) request.push(chunk);
    request.push(null);
    return { request, claims, url, checkTime, expectedCredentialRevision };
  }
  return { origin, authenticate };
}
