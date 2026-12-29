import { Readable, Writable } from 'node:stream';
import { finished } from 'node:stream/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { handler, type Service } from '../server.ts';
import type { WorkspaceStore } from '../workspace.ts';

class Capture extends Writable {
  statusCode = 200; headersSent = false;
  headers: Record<string, string> = {}; chunks: Buffer[] = [];
  setHeader(name: string, value: unknown) { this.headers[name] = String(value); }
  writeHead(status: number, headers: Record<string, unknown> = {}) { this.statusCode = status; for (const [key, value] of Object.entries(headers)) this.setHeader(key, value); this.headersSent = true; return this; }
  _write(chunk: Buffer, _: string, done: () => void) { this.chunks.push(Buffer.from(chunk)); done(); }
}
// Simulates direct loopback transport without binding a socket.
export function transport(store: WorkspaceStore, context?: Service, handle = handler): (url: string, init?: RequestInit) => Promise<Response> {
  return async (url, init = {}) => {
    const headers = Object.fromEntries(new Headers(init.headers));
    headers.host = 'localhost:4173'; headers.origin = 'http://localhost:4173';
    const input = typeof init.body === 'string' ? Buffer.from(init.body) : init.body instanceof Blob ? Buffer.from(await init.body.arrayBuffer()) : Buffer.alloc(0);
    const socket = { localAddress: '127.0.0.1', remoteAddress: '127.0.0.1' };
    const req = Object.assign(Readable.from([input]), { url, method: init.method || 'GET', headers, socket });
    const res = new Capture(); const complete = finished(res);
    await handle(req as unknown as IncomingMessage, res as unknown as ServerResponse, store, context);
    await complete;
    const body = res.statusCode === 204 || res.statusCode === 205 || res.statusCode === 304 ? null : Buffer.concat(res.chunks);
    return new Response(body, { status: res.statusCode, headers: res.headers });
  };
}
