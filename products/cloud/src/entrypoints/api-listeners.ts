import type { ServerOptions } from 'node:http';
import { serve, type ServerType } from '@hono/node-server';
import { TRAILER_REQUEST_TIMEOUT_MS } from '../contracts/trailer-recording.ts';
import type { AppConfig } from '../infra/config.ts';
import type { Logger } from '../infra/logger.ts';
import { closeHttpServerWithDrain } from '../infra/shutdown.ts';

type Fetch = Parameters<typeof serve>[0]['fetch'];

function listen(fetch: Fetch, hostname: string, port: number, serverOptions?: ServerOptions): Promise<ServerType> {
  return new Promise((resolve, reject) => {
    const server = serve({ fetch, hostname, port, serverOptions }, () => resolve(server));
    server.once('error', reject);
  });
}

/** Bind the private listener first so the public readiness probe cannot succeed after a failed bind. */
export async function listenApi(
  config: Pick<AppConfig, 'BIND_HOST' | 'PORT' | 'TRAILER_BROKER_PORT'>,
  api: Fetch, recording: Fetch | undefined, logger: Logger,
  { serverOptions, activeDrainTimeoutMs }: { serverOptions?: ServerOptions; activeDrainTimeoutMs?: number } = {},
) {
  const listeners: ServerType[] = [];
  let broker: ServerType | undefined;
  const close = async () => {
    await Promise.all(listeners.map(server => closeHttpServerWithDrain(server, {
      logger,
      activeDrainTimeoutMs: activeDrainTimeoutMs ?? (server === broker ? TRAILER_REQUEST_TIMEOUT_MS : undefined),
    })));
  };
  try {
    if (recording) {
      const port = config.TRAILER_BROKER_PORT;
      if (!port || port === config.PORT) throw new Error('Invalid TRAILER_BROKER_PORT: expected a dedicated port');
      const hostname = '127.0.0.1';
      try {
        broker = await listen(recording, hostname, port);
        listeners.push(broker);
      } catch (error) {
        logger.error('Failed to bind trailer recording listener', { hostname, port, error });
        throw error;
      }
      logger.info('Trailer recording listener started', { hostname, port });
    }
    const server = await listen(api, config.BIND_HOST, config.PORT, serverOptions);
    listeners.push(server);
    return { server, listeners, close };
  } catch (error) {
    if (broker) await close();
    throw error;
  }
}
