import { Hono } from 'hono';
import type { Pool } from 'pg';
import type { CloudEnv } from '../../auth/session.ts';

export function sculta(db: Pool) {
  return new Hono<CloudEnv>().get('/health', async c => {
    await db.query('SELECT 1');
    return c.json({ ok: true, mode: 'worker-media-offline' });
  });
}
