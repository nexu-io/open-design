import { Pool } from 'pg';
import type { createDesignPilot } from '../auth/pilot.js';
import { createPgDatabase, type TransactionalDb } from '../db/types.js';
import type { ShelfClient } from '../shelf/client.js';
import { createPilotClient } from './client.js';
import { createPilotContext } from './context.js';
import { createPilotRuns } from './service.js';
import { createPilotRunStore } from './store.js';

export function pilotRuntime(env: NodeJS.ProcessEnv, db: TransactionalDb, shelf: ShelfClient,
  access: ReturnType<typeof createDesignPilot> | undefined, fetcher?: typeof fetch) {
  const { PILOT_URLS: origin, DESIGN_PILOT_SEAL_SECRET: sealSecret, OPENDESIGN_PILOT_SERVICE_TOKEN: token } = env;
  if (!access || !origin || !sealSecret || !token) return;
  if (Buffer.byteLength(token.trim()) < 32 || token === sealSecret || token === env.OPENGAME_INTERNAL_API_TOKEN ||
      token === (env.OPENDESIGN_INTERNAL_API_TOKEN || env.OPENDESIGN_S2S_API_KEY)) {
    throw new Error('Dedicated Pilot service credentials required');
  }
  const pool = new Pool({ connectionString: env.DATABASE_URL, max: 4, connectionTimeoutMillis: 5000 });
  pool.on('error', () => console.error('Pilot coordination database unavailable'));
  const { service, reconcile } = createPilotRuns({
    access, sealSecret, client: createPilotClient({ origin, ...(fetcher && { fetcher }) }), context: createPilotContext(db, shelf),
    store: createPilotRunStore(db), locks: createPgDatabase(pool),
  });
  let active: Promise<void> | undefined;
  const timer = setInterval(() => {
    active ??= reconcile().catch(() => console.error('Pilot recovery unavailable')).finally(() => { active = undefined; });
  }, 15000);
  timer.unref();
  return { service, reconcile, async close() { clearInterval(timer); await active; await pool.end(); } };
}
