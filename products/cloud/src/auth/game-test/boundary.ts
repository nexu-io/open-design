import { Readable } from 'node:stream';
import type { IncomingMessage } from 'node:http';
import type { HttpBindings } from '@hono/node-server';
import { RESPONSE_ALREADY_SENT } from '@hono/node-server/utils/response';
import type { Hono } from 'hono';
import { Redis } from 'ioredis';
import type { CloudBridgeRequestHandler } from '../../contracts/cloud-bridge-request.ts';
import type { GameTestConfig } from '../../infra/game-test-config.ts';
import type { AuthEnv } from '../middleware.ts';
import { checkTime, Denied, type Claims } from './assertion.ts';
import { authorizeGame } from './identity.ts';
import { assertionHeader, readSignedRequest } from './request.ts';

type ReplayStore = {
  set(key: string, value: string, mode: 'EX', ttl: number, condition: 'NX'): Promise<string | null>;
};
type Dependencies = {
  config?: GameTestConfig;
  redis?: ReplayStore;
  store: Parameters<typeof authorizeGame>[0];
  amr?: Parameters<typeof authorizeGame>[1];
  bridge?(): Promise<CloudBridgeRequestHandler>;
};

export async function connectReplayStore(url: string) {
  const redis = new Redis(url, {
    lazyConnect: true, enableOfflineQueue: false, autoResendUnfulfilledCommands: false,
    maxRetriesPerRequest: 0, connectTimeout: 3000, commandTimeout: 2000,
  });
  redis.on('error', () => { /* Report failures through the command result without logging connection details. */ });
  try {
    await redis.connect();
    if (await redis.ping() !== 'PONG') throw new Error('Unexpected Redis reply');
    return redis;
  } catch {
    redis.disconnect();
    throw new Error('Fixed Test replay store unavailable');
  }
}

async function consume(redis: ReplayStore, config: GameTestConfig, claims: Claims) {
  const ttl = checkTime(config, claims);
  const result = await redis.set('od:game-test:jti:' + config.kid + ':' + claims.jti, '1', 'EX', ttl, 'NX');
  if (result === null) throw new Denied(401);
  if (result !== 'OK') throw new Denied(503);
  checkTime(config, claims);
}

function replay(incoming: IncomingMessage, claims: Claims, bytes: Buffer, gameOrigin: string) {
  const headers = {
    host: new URL(gameOrigin).host, accept: 'application/json', 'content-length': String(bytes.length),
    ...(claims.method !== 'GET' && { origin: gameOrigin, 'content-type': 'application/json' }),
  };
  return Object.assign(Readable.from(bytes.length ? [bytes] : [], { objectMode: false }), {
    method: claims.method, url: claims.target, headers, rawHeaders: Object.entries(headers).flat(),
    socket: incoming.socket, httpVersion: incoming.httpVersion, httpVersionMajor: incoming.httpVersionMajor,
    httpVersionMinor: incoming.httpVersionMinor, complete: true, aborted: false,
  }) as IncomingMessage;
}

async function dispatch(deps: Dependencies, bindings: HttpBindings | undefined) {
  const { config, redis, amr } = deps;
  if (!config) throw new Denied(401);
  if (!bindings?.incoming?.headersDistinct || !bindings.outgoing) throw new Denied(400);
  if (!redis || !amr || !deps.bridge) throw new Denied(503);
  const { incoming, outgoing } = bindings;
  const { claims, bytes } = await readSignedRequest(incoming, config);
  await consume(redis, config, claims);
  const auth = await authorizeGame(deps.store, amr, claims);
  if (!auth.scopes.includes('projects:read') || (claims.method !== 'GET' &&
      (!auth.writable || auth.role === 'viewer' || !auth.scopes.includes('projects:write')))) throw new Denied(403);

  const bridge = await deps.bridge();
  const copy = replay(incoming, claims, bytes, config.gameOrigin);
  const cancel = () => {
    copy.aborted = true;
    copy.emit('aborted');
    copy.destroy();
  };
  if (incoming.aborted || outgoing.destroyed || incoming.socket.destroyed) throw new Denied(400);
  outgoing.once('close', cancel);
  try {
    checkTime(config, claims);
    await bridge.handleRequest(copy, outgoing, auth.owner, undefined, {
      accountId: auth.accountId, externalWorkspaceId: auth.externalWorkspaceId, workspaceType: auth.workspaceType,
    });
    return RESPONSE_ALREADY_SENT;
  } finally {
    outgoing.off('close', cancel);
    copy.destroy();
  }
}

const codes = {
  400: 'INVALID_REQUEST', 401: 'UNAUTHORIZED', 403: 'FORBIDDEN', 404: 'NOT_FOUND',
  413: 'PAYLOAD_TOO_LARGE', 415: 'UNSUPPORTED_MEDIA_TYPE', 503: 'AUTH_UNAVAILABLE',
};

// Intercept before Hono matches a normalized path or any optional auth runs.
export function installGameBoundary(app: Hono<AuthEnv>, deps: Dependencies) {
  if (deps.config && (!deps.amr || !deps.redis)) throw new Error('Fixed Test identity or Redis unavailable');
  const standalone = app.fetch;
  app.fetch = (request, ...args) => {
    const bindings = args[0] as HttpBindings | undefined;
    const incoming = bindings?.incoming;
    if (incoming?.headersDistinct?.[assertionHeader] === undefined && !request.headers.has(assertionHeader)) {
      return standalone(request, ...args);
    }
    return dispatch(deps, bindings).catch(error => {
      if (bindings?.outgoing?.headersSent) {
        bindings.outgoing.destroy();
        return RESPONSE_ALREADY_SENT;
      }
      const status = error instanceof Denied ? error.status : 503;
      return Response.json({ code: codes[status] }, { status, headers: {
        'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
      } });
    });
  };
}
