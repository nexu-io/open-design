import type { Server, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import type { MiddlewareHandler } from 'hono';
import { hostedApiPrefix, standaloneApiPrefix } from '../../../packages/opentv-shared/api-prefix.ts';

const readGraceMs = 300;
const maxDrainMs = 3000; // Leave room before the desktop's 3.5 s forced stop.

function eventStream(path: string) {
  return path === '/mcp' || [standaloneApiPrefix, hostedApiPrefix].some(prefix =>
    path.startsWith(prefix + '/') && /^\/(?:projects\/[^/]+\/agent\/sessions\/[^/]+\/)?events$/.test(path.slice(prefix.length)));
}

// A socket closing only means the client went away. Keep the handler alive
// through the write and lock release even when there is no response to flush.
export function httpShutdown(server: Server) {
  const writes = new Set<Promise<void>>();
  type Requests = Map<ServerResponse, 'read' | 'write'>;
  const connections = new Map<Socket, Requests>();
  let graceExpired = false;

  function cancelStalledRead(socket: Socket, active: Requests) {
    // A read can become the head of a pipeline after a slow save finishes.
    // A later save may lose its response, but close still awaits its handler.
    if (active.values().next().value === 'read') socket.destroy();
  }

  let shutdown = new AbortController();
  let sweep: NodeJS.Immediate | undefined;

  const guard: MiddlewareHandler = async (c, next) => {
    const read = c.req.method === 'GET' || c.req.method === 'HEAD';
    if (shutdown.signal.aborted) {
      return c.body(null, read && eventStream(c.req.path) ? 204 : 503, { Connection: 'close' });
    }
    if (read) return next();
    const work = next();
    writes.add(work);
    try {
      await work;
    } finally {
      writes.delete(work);
    }
  };

  server.on('connection', socket => {
    connections.set(socket, new Map());
    socket.once('close', () => connections.delete(socket));
  });

  // Observe before the adaptor can send headers. Only the last response in
  // an HTTP/1 pipeline may close the socket, or Node drops its successors.
  server.prependListener('request', (req, res) => {
    const active = connections.get(req.socket);
    if (!active) return;
    if (shutdown.signal.aborted) {
      for (const previous of active.keys()) {
        if (!previous.headersSent) previous.removeHeader('Connection');
      }
      res.setHeader('Connection', 'close');
    }
    active.set(res, req.method === 'GET' || req.method === 'HEAD' ? 'read' : 'write');
    const complete = () => {
      if (!active.delete(res) || !shutdown.signal.aborted) return;
      // Let Node flush the previous response before cancelling the next read.
      if (graceExpired) setImmediate(cancelStalledRead, req.socket, active);
      if (sweep) return;
      // Node's close() only reaps sockets idle at the time of the call.
      sweep = setImmediate(() => {
        sweep = undefined;
        server.closeIdleConnections();
      });
    };
    res.once('finish', complete);
    res.once('close', complete);
  });

  return {
    guard,
    get signal() { return shutdown.signal; },
    reset() {
      graceExpired = false;
      if (shutdown.signal.aborted) shutdown = new AbortController();
    },
    async close() {
      const stopped = server.listening ? new Promise<void>((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
      }) : Promise.resolve();
      shutdown.abort();
      const deadline = performance.now() + maxDrainMs;
      const progress = new WeakMap<ServerResponse, number>();
      for (const [socket, active] of connections) {
        if (!active.size && !socket.bytesRead) socket.destroy();
        // Only the head response can be writing to an HTTP/1 socket. Never
        // credit its bytes to a later request on the same connection.
        const head = active.keys().next().value;
        if (head?.req.method === 'GET') progress.set(head, socket.bytesWritten);
        const last = [...active.keys()].at(-1);
        if (last && !last.headersSent) last.setHeader('Connection', 'close');
      }
      // Give partial headers and reads a short grace period. Destroying a
      // stalled response cancels the adaptor's reader, including file streams.
      const saved = Promise.allSettled(writes);
      let timer = setTimeout(checkReads, readGraceMs);
      function checkReads() {
        graceExpired = true;
        const remaining = deadline - performance.now();
        let draining = false;
        for (const [socket, active] of connections) {
          const head = active.keys().next().value;
          const previous = head && progress.get(head);
          if (remaining > 0 && head?.headersSent && previous !== undefined && socket.bytesWritten > previous) {
            progress.set(head, socket.bytesWritten);
            draining = true;
            continue;
          }
          if (!active.size) socket.destroy();
          else cancelStalledRead(socket, active);
        }
        if (draining) timer = setTimeout(checkReads, Math.min(readGraceMs, remaining));
      }
      try {
        await Promise.all([stopped, saved]);
      } finally {
        clearTimeout(timer);
        clearImmediate(sweep);
        sweep = undefined;
      }
    },
  };
}
