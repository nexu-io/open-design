import { IncomingMessage, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { Duplex } from 'node:stream';
import type { Express } from 'express';

// Run Express routing, middleware, and HTTP response serialization in memory.
export function requestExpress(app: Express, url: string, init: {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
} = {}): Promise<Response> {
  const target = new URL(url);
  const headers = new Headers(init.headers);
  if (!headers.has('host')) headers.set('host', target.host);
  const body = init.body === undefined ? undefined : Buffer.from(init.body);
  if (body) headers.set('content-length', String(body.byteLength));

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const socket = new Duplex({
      read() {},
      write(chunk, _encoding, done) {
        chunks.push(Buffer.from(chunk));
        done();
      },
    }) as Socket;
    const req = new IncomingMessage(socket);
    req.method = init.method ?? 'GET';
    req.url = `${target.pathname}${target.search}`;
    req.headers = Object.fromEntries(headers);
    const res = new ServerResponse(req);
    res.assignSocket(socket);
    res.once('finish', () => {
      try {
        const wire = Buffer.concat(chunks).toString('utf8');
        resolve(new Response(wire.slice(wire.indexOf('\r\n\r\n') + 4), { status: res.statusCode }));
      } catch (error) {
        reject(error);
      } finally {
        socket.destroy();
      }
    });
    res.once('error', (error) => {
      socket.destroy();
      reject(error);
    });
    app(req, res);
    if (body) req.push(body);
    req.complete = true;
    req.push(null);
  });
}
