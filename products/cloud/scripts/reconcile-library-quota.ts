/**
 * The default audit is read-only. Only --repair writes, in bounded transactions that are safe to repeat.
 * Stop between batches or interrupt at any time. Restart with the same scope and the last logged --resume token.
 * Run a fresh audit without a cursor after repair. A clean run reports zero differences and changes no rows.
 * Run with node scripts/reconcile-library-quota.ts [--workspace UUID] [--batch-size 200] [--delay-ms 100]
 * [--max-batches N] [--resume WORKSPACE:VERSION] [--repair]. Resume with the last committed progress token.
 * Keep hard blocking off until a subsequent full audit reports zero differences.
 */
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { isMain } from '../shared/entry.ts';
import { createDbHandle, type Database } from '../src/db/client.ts';
import { maintenanceDatabaseUrl } from '../src/infra/config.ts';
import { reconcileWorkspaceLibraryLedger } from '../src/services/library-quota-ledger.ts';

const options = z.object({
  repair: z.boolean().default(false),
  workspace: z.uuid().optional(),
  'batch-size': z.coerce.number().int().min(1).max(1000).default(200),
  'delay-ms': z.coerce.number().int().min(0).max(60000).default(100),
  'max-batches': z.coerce.number().int().positive().optional(),
  resume: z.string().optional(),
});

async function retry<T>(run: () => Promise<T>, log: (event: object) => void): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= 4) throw error;
      log({ event: 'retry', attempt });
      await delay(250 * 2 ** (attempt - 1));
    }
  }
}

async function reconcileLibraryQuota(db: Database, args: string[], log: (event: object) => void) {
  const { values } = parseArgs({ args, options: {
    repair: { type: 'boolean' }, workspace: { type: 'string' }, resume: { type: 'string' },
    'batch-size': { type: 'string' }, 'delay-ms': { type: 'string' }, 'max-batches': { type: 'string' },
  } });
  const config = options.parse(values);
  const { repair, workspace } = config;
  const [start, cursor] = config.resume
    ? z.tuple([z.uuid(), z.union([z.uuid(), z.literal('done')])]).parse(config.resume.split(':'))
    : [workspace, undefined];
  if (workspace && workspace !== start) throw new Error('Resume workspace mismatch');
  if (workspace) {
    const result = await retry(() => db.execute(sql`SELECT id FROM workspaces WHERE id = ${workspace}`), log);
    if (!result.rowCount) throw new Error('Workspace not found');
  }
  let current = cursor === 'done' ? undefined : start;
  let after = cursor === 'done' ? undefined : cursor;
  let previous = cursor === 'done' ? start : undefined;
  let batches = 0;
  let differences = 0;
  let resume = config.resume;
  while (!config['max-batches'] || batches < config['max-batches']) {
    if (!current) {
      if (workspace) break;
      const result = await retry(() => db.execute(sql`
        SELECT id FROM workspaces ${previous ? sql`WHERE id > ${previous}` : sql``} ORDER BY id LIMIT 1
      `), log);
      if (!result.rows.length) break;
      current = String(result.rows[0].id);
    }
    const workspaceId = current;
    const result = await retry(() => reconcileWorkspaceLibraryLedger(db, workspaceId, {
      repair, page: { limit: config['batch-size'], after },
    }), log);
    differences += result.missingRows + result.staleRows + result.mismatchedRows;
    batches++;
    after = result.next;
    resume = workspaceId + ':' + (after ?? 'done');
    log({ event: 'batch', batches, ...result, resume });
    if (!after) {
      previous = current;
      current = undefined;
    }
    await delay(config['delay-ms']);
  }
  log({ event: 'summary', repair, batches, differences, resume });
}

if (isMain(import.meta.url)) {
  const handle = createDbHandle({ connectionString: maintenanceDatabaseUrl(), max: 1 });
  try {
    await reconcileLibraryQuota(handle.db, process.argv.slice(2), event => console.log(JSON.stringify(event)));
  } catch {
    console.error('Quota reconciliation failed. Check options and database access. Resume from the last successful batch.');
    process.exitCode = 1;
  } finally {
    await handle.close();
  }
}
