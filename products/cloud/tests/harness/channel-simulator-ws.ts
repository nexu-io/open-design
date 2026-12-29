/**
 * Minimal zero-dependency RFC 6455 WebSocket server & Node HTTP/HTTPS fetch
 * adapter for protocol-level channel simulators and L0 tests.
 */

import { createHash, randomUUID } from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import https from 'node:https';
import type { Socket } from 'node:net';

const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export interface SimWsConnection {
  readonly id: string;
  readonly url: string;
  readonly isOpen: boolean;
  sendText(text: string): void;
  sendBinary(data: Uint8Array): void;
  close(code?: number, reason?: string): void;
  terminate(): void;
  onMessage(handler: (data: string | Uint8Array) => void): void;
  onClose(handler: () => void): void;
}

function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function attachSimWsConnection(socket: Socket, reqUrl: string): SimWsConnection {
  const id = randomUUID().slice(0, 8);
  let open = true;
  let buffer = Buffer.alloc(0);
  let fragmentedOpcode: number | null = null;
  let fragmentedChunks: Buffer[] = [];
  const messageHandlers = new Set<(data: string | Uint8Array) => void>();
  const closeHandlers = new Set<() => void>();

  const emitClose = () => {
    if (!open) return;
    open = false;
    for (const h of closeHandlers) h();
  };

  const writeRaw = (frame: Buffer) => {
    if (!open || socket.destroyed) return;
    try {
      socket.write(frame);
    } catch (err) {
      // fail-open: socket may already be closed by peer
      void err;
      emitClose();
    }
  };

  const processBuffer = () => {
    while (buffer.length >= 2) {
      const b0 = buffer[0]!;
      const b1 = buffer[1]!;
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (buffer.length < offset + 2) return;
        payloadLen = buffer.readUInt16BE(offset);
        offset += 2;
      } else if (payloadLen === 127) {
        if (buffer.length < offset + 8) return;
        const bigLen = buffer.readBigUInt64BE(offset);
        if (bigLen > BigInt(64 * 1024 * 1024)) {
          socket.destroy();
          return;
        }
        payloadLen = Number(bigLen);
        offset += 8;
      }

      const maskLen = masked ? 4 : 0;
      if (buffer.length < offset + maskLen + payloadLen) return;

      const maskKey = masked ? buffer.subarray(offset, offset + 4) : null;
      offset += maskLen;

      const rawPayload = Buffer.from(buffer.subarray(offset, offset + payloadLen));
      buffer = buffer.subarray(offset + payloadLen);

      if (maskKey) {
        for (let i = 0; i < rawPayload.length; i += 1) {
          rawPayload[i] = rawPayload[i]! ^ maskKey[i % 4]!;
        }
      }

      if (opcode === 0x8) {
        if (open) {
          writeRaw(encodeWsFrame(0x8, rawPayload.subarray(0, 2)));
          socket.end();
          emitClose();
        }
        return;
      }
      if (opcode === 0x9) {
        writeRaw(encodeWsFrame(0x0a, rawPayload));
        continue;
      }
      if (opcode === 0x0a) {
        continue;
      }

      let finalOpcode = opcode;
      let finalPayload = rawPayload;

      if (opcode === 0x0) {
        if (fragmentedOpcode === null) continue;
        fragmentedChunks.push(rawPayload);
        if (!fin) continue;
        finalOpcode = fragmentedOpcode;
        finalPayload = Buffer.concat(fragmentedChunks);
        fragmentedOpcode = null;
        fragmentedChunks = [];
      } else if (!fin) {
        fragmentedOpcode = opcode;
        fragmentedChunks = [rawPayload];
        continue;
      }

      if (finalOpcode === 0x1) {
        const text = finalPayload.toString('utf8');
        for (const h of messageHandlers) h(text);
      } else if (finalOpcode === 0x2) {
        const bytes = new Uint8Array(finalPayload);
        for (const h of messageHandlers) h(bytes);
      }
    }
  };

  socket.on('data', (chunk) => {
    buffer = buffer.length === 0 ? Buffer.from(chunk) : Buffer.concat([buffer, chunk]);
    processBuffer();
  });
  socket.on('close', emitClose);
  socket.on('error', emitClose);

  return {
    id,
    url: reqUrl,
    get isOpen() {
      return open && !socket.destroyed;
    },
    sendText(text: string) {
      writeRaw(encodeWsFrame(0x1, Buffer.from(text, 'utf8')));
    },
    sendBinary(data: Uint8Array) {
      writeRaw(encodeWsFrame(0x2, Buffer.from(data)));
    },
    close(code = 1000, reason = '') {
      if (!open) return;
      const reasonBuf = Buffer.from(reason, 'utf8');
      const payload = Buffer.alloc(2 + reasonBuf.length);
      payload.writeUInt16BE(code, 0);
      reasonBuf.copy(payload, 2);
      writeRaw(encodeWsFrame(0x8, payload));
      socket.end();
      emitClose();
    },
    terminate() {
      open = false;
      socket.destroy();
      for (const h of closeHandlers) h();
    },
    onMessage(handler) {
      messageHandlers.add(handler);
    },
    onClose(handler) {
      closeHandlers.add(handler);
    },
  };
}

export function handleWsUpgrade(
  req: IncomingMessage,
  socket: Socket,
  head: Buffer,
  onConnection: (conn: SimWsConnection) => void,
): void {
  const key = req.headers['sec-websocket-key'];
  if (typeof key !== 'string' || !key) {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return;
  }
  const accept = createHash('sha1').update(`${key}${WS_MAGIC_GUID}`).digest('base64');
  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '',
      '',
    ].join('\r\n'),
  );
  const conn = attachSimWsConnection(socket, req.url ?? '/');
  onConnection(conn);
  if (head.length > 0) {
    socket.emit('data', head);
  }
}

export async function readBodyText(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: unknown,
  headers?: Record<string, string>,
): void {
  const raw = JSON.stringify(body);
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(raw)),
    ...headers,
  });
  res.end(raw);
}

function toAbortError(reason: unknown): Error {
  if (reason instanceof Error) return reason;
  return new DOMException(
    typeof reason === 'string' && reason ? reason : 'The operation was aborted.',
    'AbortError',
  );
}

async function executeNodeHttpHop(
  urlStr: string,
  method: string,
  outHeaders: Record<string, string>,
  bodyBytes: Buffer | null,
  redirectMode: RequestRedirect,
  signal: AbortSignal | undefined,
  hopsLeft: number,
): Promise<Response> {
  if (signal?.aborted) {
    throw toAbortError(signal.reason);
  }
  const parsedUrl = new URL(urlStr);
  const transport = parsedUrl.protocol === 'https:' ? https : http;

  return new Promise<Response>((resolve, reject) => {
    let activeRes: IncomingMessage | null = null;
    let settled = false;

    const cleanupAbort = () => {
      signal?.removeEventListener('abort', onAbort);
    };

    const fail = (err: Error) => {
      if (!settled) {
        settled = true;
        cleanupAbort();
        reject(err);
      }
    };

    const clientReq = transport.request(
      parsedUrl,
      {
        method,
        headers: outHeaders,
      },
      (res) => {
        activeRes = res;
        const status = res.statusCode ?? 200;
        const resHeaders = new Headers();
        for (const [key, val] of Object.entries(res.headers)) {
          if (Array.isArray(val)) {
            for (const item of val) resHeaders.append(key, item);
          } else if (typeof val === 'string') {
            resHeaders.set(key, val);
          }
        }

        const location = res.headers.location;
        const isRedirect = status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
        if (isRedirect && location && redirectMode !== 'manual') {
          res.resume();
          cleanupAbort();
          settled = true;
          if (redirectMode === 'error') {
            reject(new TypeError(`Unexpected redirect (${status}) to ${location}`));
            return;
          }
          if (hopsLeft <= 0) {
            reject(new TypeError('Maximum redirect hops exceeded'));
            return;
          }
          const nextUrl = new URL(location, parsedUrl).toString();
          const shouldDropBody = status === 303 || ((status === 301 || status === 302) && method === 'POST');
          const nextMethod = shouldDropBody ? 'GET' : method;
          const nextHeaders = { ...outHeaders };
          if (shouldDropBody) {
            delete nextHeaders['content-length'];
            delete nextHeaders['content-type'];
          }
          resolve(
            executeNodeHttpHop(
              nextUrl,
              nextMethod,
              nextHeaders,
              shouldDropBody ? null : bodyBytes,
              redirectMode,
              signal,
              hopsLeft - 1,
            ),
          );
          return;
        }

        if (status === 204 || status === 205 || status === 304 || method === 'HEAD') {
          res.resume();
          settled = true;
          cleanupAbort();
          resolve(new Response(null, { status, statusText: res.statusMessage ?? '', headers: resHeaders }));
          return;
        }

        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            res.on('data', (chunk: Buffer) => {
              controller.enqueue(new Uint8Array(chunk));
            });
            res.on('end', () => {
              cleanupAbort();
              try {
                controller.close();
              } catch (err) {
                // fail-open: stream already closed or cancelled by reader
                void err;
              }
            });
            res.on('error', (err) => {
              cleanupAbort();
              controller.error(err);
            });
          },
          cancel() {
            cleanupAbort();
            res.destroy();
            clientReq.destroy();
          },
        });

        settled = true;
        resolve(new Response(stream, { status, statusText: res.statusMessage ?? '', headers: resHeaders }));
      },
    );

    function onAbort() {
      const abortErr = toAbortError(signal?.reason);
      if (activeRes) {
        activeRes.destroy(abortErr);
      }
      clientReq.destroy(abortErr);
      fail(abortErr);
    }

    signal?.addEventListener('abort', onAbort, { once: true });
    clientReq.on('error', (err) => fail(err));

    if (bodyBytes && bodyBytes.byteLength > 0) {
      clientReq.write(bodyBytes);
    }
    clientReq.end();
  });
}

/**
 * Node `http`/`https` implementation of `typeof fetch` for test harnesses,
 * avoiding raw `fetch()` lint violations while preserving streaming body cancellation,
 * manual redirects, and `AbortSignal` timeouts.
 */
export const nodeHttpFetch: typeof fetch = async (
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> => {
  const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
  if (signal?.aborted) {
    throw toAbortError(signal.reason);
  }
  const reqObj = input instanceof Request
    ? new Request(input, init)
    : new Request(typeof input === 'string' ? input : input.toString(), init);
  const method = reqObj.method.toUpperCase();
  const bodyBytes = reqObj.body && method !== 'GET' && method !== 'HEAD'
    ? Buffer.from(await reqObj.arrayBuffer())
    : null;
  const outHeaders: Record<string, string> = {};
  reqObj.headers.forEach((value, key) => {
    outHeaders[key] = value;
  });
  if (bodyBytes && outHeaders['content-length'] === undefined) {
    outHeaders['content-length'] = String(bodyBytes.byteLength);
  }
  const redirectMode: RequestRedirect = init?.redirect ?? reqObj.redirect ?? 'follow';
  return executeNodeHttpHop(reqObj.url, method, outHeaders, bodyBytes, redirectMode, signal ?? undefined, 10);
};

export function createRewritingFetch(
  rewriteRules: ReadonlyArray<{ from: string; to: string }>,
): typeof fetch {
  return (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;
    let targetUrl = rawUrl;
    for (const rule of rewriteRules) {
      if (targetUrl.startsWith(rule.from)) {
        targetUrl = `${rule.to}${targetUrl.slice(rule.from.length)}`;
        break;
      }
    }
    if (typeof input === 'string' || input instanceof URL) {
      return nodeHttpFetch(targetUrl, init);
    }
    const cloned = new Request(targetUrl, input);
    return nodeHttpFetch(cloned, init);
  };
}

export type WebhookSignatureMode = 'valid' | 'bad_signature' | 'expired_replay';

export interface BuiltSignedWebhook {
  rawBody: string;
  headers: Record<string, string>;
  timestampSec: number;
}
