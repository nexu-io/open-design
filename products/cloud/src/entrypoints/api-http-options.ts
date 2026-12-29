import type { ServerOptions } from 'node:http';

// Outlast the load balancer's 3,600-second idle window while preserving Node's request deadlines.
const GAME_KEEP_ALIVE_TIMEOUT_MS = 3_660_000;

export function apiHttpServerOptions(isGame: boolean): ServerOptions {
  return isGame ? { keepAliveTimeout: GAME_KEEP_ALIVE_TIMEOUT_MS } : {};
}
