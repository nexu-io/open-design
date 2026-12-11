/**
 * Restricted product boundary for the fixed Test synthetic workspace. This is
 * deliberately not the standalone daemon proxy: only the rehearsal's small
 * project/files surface is exposed, and every mutation is reconstructed.
 */
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const prefix = '/api/design/';
const framePrefix = prefix + '__od_frame/';
const safeId = /^[A-Za-z0-9_-]{1,80}$/;
const scopeId = /^[A-Za-z0-9_-]{8,128}$/;
const safePart = /^[A-Za-z0-9_][A-Za-z0-9_. -]{0,127}$/;
const fileExtension = /\.(?:html?|css|txt|md|json|png|jpe?g|webp|gif)$/i;
const maxBody = 2 * 1024 * 1024;
const maxFile = 512 * 1024;
const maxProjectCount = 16;
const maxWriteBytes = 32 * 1024 * 1024;
const activeContent = /^(?:text\/html|application\/xhtml\+xml|image\/svg\+xml|application\/xml|text\/xml)(?:\s*;|$)/i;
const readMethods = new Set(['GET', 'HEAD']);
const globalReads = new Set([
  'health', 'version', 'app-config', 'agents', 'projects', 'skills',
  'design-systems', 'templates', 'plugins', 'integrations/vela/status',
  'amr/models', 'media/providers/vela/models',
]);
const projectReads = new Set(['', 'files', 'tabs', 'conversations', 'collab/status', 'share-state', 'genui', 'workspace-scope', 'folders']);
const requestHeaders = ['accept', 'range', 'if-range', 'if-none-match', 'if-modified-since'];
const responseHeaders = ['content-type', 'content-range', 'accept-ranges', 'etag', 'last-modified',
  'content-disposition', 'access-control-allow-origin', 'access-control-allow-methods', 'access-control-allow-headers'];
const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.avif': 'image/avif', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
  '.webm': 'video/webm', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
};

type Route = {
  path: string;
  project?: string;
  kind: 'read' | 'create' | 'rename' | 'delete' | 'tabs' | 'write-file' | 'upload' | 'file-delete' | 'renew';
  preview?: boolean;
};

function parts(path: string): string[] | null {
  if (!path || path.length > 1024) return null;
  try {
    const segments = path.split('/').map(decodeURIComponent);
    if (!segments.every((part) => safePart.test(part) && !part.endsWith('.') && part !== '.' && part !== '..')) return null;
    return segments;
  } catch { return null; }
}

function literalParts(path: string): string[] | null {
  if (!path || path.length > 1024) return null;
  const segments = path.split('/');
  return segments.every(part => safePart.test(part) && !part.endsWith('.') && part !== '.' && part !== '..') ? segments : null;
}

function projectFile(path: string): boolean {
  const segments = literalParts(path);
  return Boolean(segments?.length && fileExtension.test(segments.at(-1)!) && segments.length <= 8);
}

function encodedPath(segments: string[]): string {
  return segments.map(encodeURIComponent).join('/');
}

export function testRoute(method: string, rawUrl: string): Route | null {
  if (!rawUrl.startsWith(prefix + 'api/') || rawUrl.length > 2048 || rawUrl.includes('#')) return null;
  const [raw, query = ''] = rawUrl.slice(prefix.length + 4).split('?', 2);
  const segments = raw && parts(raw);
  if (!segments || segments.length === 0) return null;
  const [root, project, ...tail] = segments;
  const p = '/api/' + encodedPath(segments);
  const readonly = readMethods.has(method);
  if (readonly && globalReads.has(segments.join('/'))) return { path: p, kind: 'read' };
  if (root === 'projects' && segments.length === 1 && method === 'POST') return { path: p, kind: 'create' };
  if (root !== 'projects' || !project || !safeId.test(project)) return null;
  const rest = tail.join('/');
  if (readonly && projectReads.has(rest)) return { path: p, project, kind: 'read' };
  if (readonly && tail.length === 3 && tail[0] === 'conversations' && safeId.test(tail[1]!) && ['messages', 'comments'].includes(tail[2]!)) {
    return { path: p, project, kind: 'read' };
  }
  if (readonly && tail[0] === 'raw' && projectFile(tail.slice(1).join('/'))) {
    return { path: p, project, kind: 'read' };
  }
  if (readonly && rest === 'preview-url') {
    const file = new URLSearchParams(query).get('file');
    if (!file || !projectFile(file)) return null;
    return { path: p + '?file=' + encodeURIComponent(file), project, kind: 'read' };
  }
  if ((readonly || method === 'OPTIONS') && tail[0] === 'preview' && scopeId.test(tail[1] ?? '') && projectFile(tail.slice(2).join('/'))) {
    return { path: p, project, kind: 'read', preview: true };
  }
  if (method === 'POST' && tail.length === 3 && tail[0] === 'preview' && scopeId.test(tail[1]!) && tail[2] === 'renew') {
    return { path: p, project, kind: 'renew' };
  }
  if (method === 'PATCH' && !tail.length) return { path: p, project, kind: 'rename' };
  if (method === 'DELETE' && !tail.length) return { path: p, project, kind: 'delete' };
  if (method === 'PUT' && rest === 'tabs') return { path: p, project, kind: 'tabs' };
  if (method === 'POST' && rest === 'files') return { path: p, project, kind: 'write-file' };
  if (method === 'POST' && rest === 'upload') return { path: p, project, kind: 'upload' };
  if (method === 'DELETE' && tail[0] === 'raw' && projectFile(tail.slice(1).join('/'))) {
    return { path: p, project, kind: 'file-delete' };
  }
  return null;
}

class HttpError extends Error {
  constructor(readonly status: number) { super('Test request rejected'); }
}

async function bodyBytes(req: IncomingMessage): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(req.headers['content-length'] ?? 0) > maxBody) throw new HttpError(413);
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const item of req) {
    const chunk = Buffer.from(item);
    if ((size += chunk.length) > maxBody) throw new HttpError(413);
    chunks.push(chunk);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

function object(input: unknown): Record<string, unknown> {
  if (typeof input !== 'object' || !input || Array.isArray(input)) throw new HttpError(400);
  return input as Record<string, unknown>;
}

function name(input: unknown): string {
  if (typeof input !== 'string' || !input.trim() || input.length > 120) throw new HttpError(400);
  return input.trim();
}

function jsonInput(bytes: Uint8Array): Record<string, unknown> {
  try { return object(JSON.parse(new TextDecoder().decode(bytes))); }
  catch { throw new HttpError(400); }
}

function onlyKeys(value: Record<string, unknown>, keys: string[]) {
  if (Object.keys(value).some((key) => !keys.includes(key))) throw new HttpError(400);
}

async function mutationBody(route: Route, req: IncomingMessage): Promise<{ body?: string | FormData; size: number }> {
  const bytes = await bodyBytes(req);
  const size = bytes.length;
  if (route.kind === 'delete' || route.kind === 'file-delete' || route.kind === 'renew') {
    if (size && new TextDecoder().decode(bytes) !== '{}') throw new HttpError(400);
    return { size };
  }
  const contentType = req.headers['content-type'] ?? '';
  if (route.kind === 'upload') {
    if (!/^multipart\/form-data;/i.test(contentType)) throw new HttpError(415);
    const form = await new Response(bytes, { headers: { 'content-type': contentType } }).formData().catch(() => { throw new HttpError(400); });
    const out = new FormData();
    const dir = form.get('dir');
    if (dir !== null && (typeof dir !== 'string' || !literalParts(dir))) throw new HttpError(400);
    if (dir) out.append('dir', dir);
    let count = 0;
    for (const [key, value] of form) {
      if (key === 'dir') continue;
      if (key !== 'files' || typeof value === 'string' || !projectFile(value.name) || value.name.includes('/') || value.size > maxFile || ++count > 8) {
        throw new HttpError(400);
      }
      out.append('files', value, value.name);
    }
    if (!count) throw new HttpError(400);
    return { body: out, size };
  }
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) throw new HttpError(415);
  const input = jsonInput(bytes);
  let output: Record<string, unknown>;
  switch (route.kind) {
    case 'create': {
      onlyKeys(input, ['id', 'name', 'conversationId', 'skillId', 'designSystemId', 'metadata']);
      if (typeof input.id !== 'string' || !safeId.test(input.id) ||
        (input.conversationId !== undefined && (typeof input.conversationId !== 'string' || !safeId.test(input.conversationId))) ||
        (input.skillId != null || input.designSystemId != null)) throw new HttpError(400);
      if (input.metadata !== undefined) {
        const metadata = object(input.metadata);
        onlyKeys(metadata, ['kind', 'nameSource']);
      }
      output = { id: input.id, name: name(input.name), skillId: null, designSystemId: null,
        metadata: { kind: 'other', nameSource: 'generated' },
        ...(input.conversationId ? { conversationId: input.conversationId } : {}) };
      break;
    }
    case 'rename':
      onlyKeys(input, ['name']);
      output = { name: name(input.name) };
      break;
    case 'tabs': {
      onlyKeys(input, ['tabs', 'active', 'browserTabs', 'hasSavedState', 'updatedAt']);
      const tabs = input.tabs ?? [];
      if ((input.hasSavedState !== undefined && typeof input.hasSavedState !== 'boolean') ||
        (input.updatedAt !== undefined && (typeof input.updatedAt !== 'number' || !Number.isFinite(input.updatedAt))) ||
        !Array.isArray(tabs) || tabs.length > 20 || tabs.some(tab => typeof tab !== 'string' || !projectFile(tab)) ||
        (input.active != null && (typeof input.active !== 'string' || !projectFile(input.active))) ||
        (input.browserTabs !== undefined && (!Array.isArray(input.browserTabs) || input.browserTabs.length))) throw new HttpError(400);
      output = { tabs, active: input.active ?? null, browserTabs: [] };
      break;
    }
    case 'write-file':
      onlyKeys(input, ['name', 'content', 'encoding', 'versionSource', 'versionLabel', 'versionPrompt', 'parentVersionId']);
      for (const key of ['versionSource', 'versionLabel', 'versionPrompt', 'parentVersionId']) {
        const value = input[key];
        if (value != null && (typeof value !== 'string' || value.length > 1000)) throw new HttpError(400);
      }
      if (typeof input.name !== 'string' || !projectFile(input.name) ||
        typeof input.content !== 'string' || Buffer.byteLength(input.content) > maxFile ||
        (input.encoding !== undefined && input.encoding !== 'utf8')) throw new HttpError(400);
      output = { name: input.name, content: input.content, encoding: 'utf8' };
      break;
    default: throw new HttpError(405);
  }
  return { body: JSON.stringify(output), size };
}

export interface TestServiceOptions {
  daemonOrigin: string;
  daemonToken: string;
  shellOrigin: string;
  framesRoot: string;
}

export async function createTestService(options: TestServiceOptions) {
  const daemon = new URL(options.daemonOrigin);
  const shell = new URL(options.shellOrigin);
  if (daemon.hostname !== '127.0.0.1' || daemon.protocol !== 'http:' || daemon.origin !== options.daemonOrigin ||
      shell.origin !== options.shellOrigin || shell.protocol !== 'https:' || !options.daemonToken) {
    throw new Error('Test service requires a loopback daemon and exact HTTPS shell origin');
  }
  const root = await realpath(options.framesRoot);
  let inFlight = 0;
  let writing = false;
  let written = 0;
  const internalHeaders = () => new Headers({ Authorization: 'Bearer ' + options.daemonToken });
  const daemonFetch = (path: string, init: RequestInit = {}) => fetch(daemon.origin + path, {
    ...init, redirect: 'manual', headers: init.headers ?? internalHeaders(),
  });
  async function ready() {
    try {
      const result = await daemonFetch('/api/health', { signal: AbortSignal.timeout(3000) });
      return result.ok;
    } catch { return false; }
  }

  const server = createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, async (req, res) => {
    let acquired = false;
    let mutation = false;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 30_000);
    res.once('close', () => abort.abort());
    function reply(status: number) {
      if (!res.headersSent) res.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' }).end(JSON.stringify({ error: 'Test request rejected' }));
      else res.destroy();
    }
    try {
      if (inFlight >= 16) return reply(429);
      inFlight++;
      acquired = true;
      if (req.headers['x-forwarded-host'] !== shell.host || req.headers['x-forwarded-proto'] !== 'https') return reply(403);
      const method = req.method ?? '';
      const url = req.url ?? '';
      const route = testRoute(method, url);
      const opaque = route?.preview && (!req.headers.origin || req.headers.origin === 'null');
      if (req.headers.origin && req.headers.origin !== shell.origin && !opaque) return reply(403);
      if (req.headers['sec-fetch-site'] === 'cross-site' && !opaque) return reply(403);
      if (!readMethods.has(method) && method !== 'OPTIONS' && req.headers.origin !== shell.origin) return reply(403);
      if (url.startsWith(framePrefix)) {
        if (!readMethods.has(method)) return reply(405);
        const segments = parts(url.slice(framePrefix.length).split('?')[0]!);
        if (!segments || segments.length < 2 || !/^[a-f0-9]{64}$/.test(segments[0]!)) return reply(404);
        const revision = resolve(root, segments[0]!);
        if (await realpath(revision).catch(() => null) !== revision) return reply(404);
        const file = await realpath(resolve(revision, ...segments.slice(1))).catch(() => null);
        if (!file || !file.startsWith(revision + sep) || !(await stat(file)).isFile()) return reply(404);
        const type = mime[extname(file).toLowerCase()] ?? 'application/octet-stream';
        res.writeHead(200, {
          'Content-Type': type, 'X-Content-Type-Options': 'nosniff',
          'Cross-Origin-Resource-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN',
          'Cache-Control': 'private, no-store',
          // The trusted frame is local to the shell. Inline code is needed by
          // OD's existing opaque srcdoc preview bridge; foreign network is not.
          ...(type.startsWith('text/html') ? { 'Content-Security-Policy':
            "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob: data:; font-src 'self' data:; connect-src 'self'; frame-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; frame-ancestors 'self'; form-action 'none'; base-uri 'self'" } : {}),
        });
        if (method === 'HEAD') res.end();
        else await pipeline(createReadStream(file), res);
        return;
      }
      if (!route) return reply(404);
      let body: string | FormData | undefined;
      const headers = internalHeaders();
      for (const header of requestHeaders) {
        const value = req.headers[header];
        if (typeof value === 'string') headers.set(header, value);
      }
      // The daemon's own origin checks remain in place. The only browser
      // identity which reaches it is the already-admitted Test origin.
      if (req.headers.origin) headers.set('origin', req.headers.origin);
      if (route.kind === 'renew') {
        if (req.headers['x-od-preview-scope-renewal'] !== '1') return reply(403);
        headers.set('x-od-preview-scope-renewal', '1');
      }
      if (route.kind !== 'read') {
        if (writing) return reply(429);
        writing = mutation = true;
        const input = await mutationBody(route, req);
        if (written + input.size > maxWriteBytes) return reply(507);
        written += input.size;
        body = input.body;
        if (typeof body === 'string') headers.set('content-type', 'application/json');
        if (route.kind === 'create') {
          const response = await daemonFetch('/api/projects', { signal: abort.signal });
          if (!response.ok) return reply(503);
          const data = object(await response.json());
          if (!Array.isArray(data.projects) || data.projects.length >= maxProjectCount) return reply(409);
        } else if (route.project) {
          const response = await daemonFetch('/api/projects/' + encodeURIComponent(route.project), { signal: abort.signal });
          if (!response.ok) return reply(404);
          await response.body?.cancel();
        }
      }
      const result = await daemonFetch(route.path, { method, headers, body, signal: abort.signal });
      if (result.status >= 300 && result.status < 400 && result.status !== 304) {
        await result.body?.cancel();
        return reply(502);
      }
      const response = new Headers();
      for (const header of responseHeaders) {
        const value = result.headers.get(header);
        if (value) response.set(header, value);
      }
      response.set('Cache-Control', 'no-store');
      response.set('X-Content-Type-Options', 'nosniff');
      if (activeContent.test(response.get('Content-Type') ?? '')) {
        response.set('Content-Security-Policy', "sandbox allow-scripts allow-forms allow-downloads; default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'");
      }
      res.writeHead(result.status, Object.fromEntries(response));
      if (result.body) await pipeline(Readable.fromWeb(result.body as unknown as import('node:stream/web').ReadableStream), res);
      else res.end();
    } catch (error) {
      reply(error instanceof HttpError ? error.status : 502);
    } finally {
      clearTimeout(timer);
      if (mutation) writing = false;
      if (acquired) inFlight--;
    }
  });
  const health = createServer({ requestTimeout: 5000, headersTimeout: 3000 }, async (req, res) => {
    const ok = req.method === 'GET' && req.url === '/readyz' && await ready();
    res.writeHead(ok ? 200 : 503, { 'Cache-Control': 'no-store' }).end(ok ? 'ready' : 'not ready');
  });
  return { server, health, ready };
}
