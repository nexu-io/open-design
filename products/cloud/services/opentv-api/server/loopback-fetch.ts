import { request } from 'node:http';
import { Readable } from 'node:stream';

// Bare JSON and ZIP requests to our own sidecar. A shell may enable Node's
// environment proxy without a NO_PROXY exception for localhost.
export async function loopbackFetch(url: string, init: RequestInit = {}) {
  const target = new URL(url);
  if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1' || target.username || target.password) {
    throw new Error('Invalid Studio loopback address');
  }
  const { body, method, signal } = init;
  if (body != null && typeof body !== 'string' && !(body instanceof Uint8Array)) throw new Error('Invalid Studio request body');
  const outgoing: Record<string, string> = {};
  new Headers(init.headers).forEach((value, key) => { outgoing[key] = value; });
  return new Promise<Response>((resolve, reject) => {
    const req = request(target, {
      agent: false, method, signal: signal ?? undefined, headers: outgoing,
    }, res => {
      const status = res.statusCode ?? 500;
      if (status >= 300 && status < 400) {
        res.destroy();
        return reject(new Error('Unexpected Studio redirect'));
      }
      const headers = new Headers();
      for (let i = 0; i < res.rawHeaders.length; i += 2) headers.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
      const empty = status === 204 || status === 205 || method === 'HEAD';
      if (empty) res.resume();
      resolve(new Response(empty ? null : Readable.toWeb(res) as ReadableStream<Uint8Array>, { status, headers }));
    });
    req.on('error', reject);
    req.end(body ?? undefined);
  });
}
