import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { it } from 'node:test';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import { createDbHandle } from '../../src/db/client.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import { processMediaGenerateJob } from '../../src/workers/media-generate.ts';
import { FakeLibraryFileStore } from './fake-library-store.ts';
import { SILENT_LOGGER } from './media-queue-test-helpers.ts';

const connectionString = runtimeEnv.source.OPENMOTION_TEST_DATABASE_URL;

it('retains a paid receipt during cancellation only under the original claim', {
  skip: !connectionString, timeout: 30_000,
}, async t => {
  await runMigrations({ connectionString: connectionString! });
  const { db, pool, close } = createDbHandle({ connectionString: connectionString! });
  const workspaceId = randomUUID(), userId = randomUUID();
  try {
    await pool.query('INSERT INTO users(id,oidc_sub,display_name) VALUES ($1,$2,$2)', [userId, userId]);
    await pool.query('INSERT INTO workspaces(id,slug,name,owner_user_id) VALUES ($1,$2,$2,$3)', [workspaceId, workspaceId, userId]);
    for (const scenario of ['cancel', 'claim lost', 'different receipt'] as const) {
      await t.test(scenario, async () => {
        const jobId = randomUUID(), replacement = randomUUID();
        const input = {
          __velaRoute: 'sdk', __submitIdempotencyKey: jobId,
          modality: 'video', mode: 'text-to-video', modelId: 'clip', prompt: 'Sunrise',
          parameters: {}, assetName: 'Sunrise',
        };
        await pool.query(
          "INSERT INTO jobs(id,workspace_id,kind,state,input_payload) VALUES ($1,$2,'media_generate','queued',$3)",
          [jobId, workspaceId, input],
        );
        const calls: string[] = [];
        const gateway = new OpenDesignModelGateway({
          apiUrl: 'https://api.example.test', linkUrl: 'https://link.example.test',
          fetcher: async () => { calls.push('HTTP'); throw new Error('Unexpected fallback'); },
          velaClient: () => ({
            videos: {
              async recover(sent, options) {
                calls.push('GET');
                options.signal?.throwIfAborted();
                assert.equal(sent.idempotencyKey, jobId);
                return { status: 'queued', taskId: 'accepted' };
              },
            },
            async prepare(envelope) { return { ...envelope, rule_version: 'v1' }; },
            async submitPrepared(_prepared, controls) {
              await controls.onSubmissionKey!({ idempotencyKey: jobId, fingerprint: 'b'.repeat(64) });
              calls.push('POST');
              // Commit cancellation while the paid request is in flight. The worker has not seen the bus event.
              const changed = await pool.query(
                `UPDATE jobs SET state='cancelling', stage='cancelling',
                  claim_token=COALESCE($2::uuid,claim_token), remote_id=$3
                  WHERE id=$1 AND state='running' AND claim_token IS NOT NULL AND input_payload ? '__velaSubmission'`,
                [jobId, scenario === 'claim lost' ? replacement : null, scenario === 'different receipt' ? 'other' : null],
              );
              assert.equal(changed.rowCount, 1);
              return { status: 'queued', taskId: 'accepted' };
            },
          }),
        });
        const run = processMediaGenerateJob({
          db, storage: {} as never, gateway, workerId: 'worker', logger: SILENT_LOGGER, library: new FakeLibraryFileStore(),
          eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
        }, 'generate_media', { jobId, workspaceId });
        if (scenario === 'cancel') {
          assert.equal((await run).state, 'cancelled');
        } else {
          await assert.rejects(run, { name: 'ClaimTokenLostError' });
        }
        assert.deepEqual(calls, ['POST']);
        const { rows: [row] } = await pool.query('SELECT state, remote_id, claim_token FROM jobs WHERE id=$1', [jobId]);
        assert.equal(row.remote_id, scenario === 'cancel' ? 'accepted' : scenario === 'different receipt' ? 'other' : null);
        if (scenario === 'cancel') {
          assert.equal(row.state, 'cancelled');
          assert.equal(row.claim_token, null);
        } else {
          assert.equal(row.state, 'cancelling');
          if (scenario === 'claim lost') {
            assert.equal(row.claim_token, replacement);
            // The replacement also died before persisting the receipt. Use a
            // database timestamp with microseconds to exercise the stale fence.
            await pool.query(`UPDATE jobs SET updated_at=date_trunc('second', now()) - interval '2 minutes'
              + interval '123 microseconds' WHERE id=$1`, [jobId]);
            const result = await processMediaGenerateJob({
              db, storage: {} as never, gateway, workerId: 'recovery', logger: SILENT_LOGGER,
              staleClaimTimeoutMs: 60_000, library: new FakeLibraryFileStore(),
              eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
            }, 'generate_media', { jobId, workspaceId });
            assert.equal(result.state, 'cancelled');
            assert.deepEqual(calls, ['POST', 'GET']);
            const final = await pool.query('SELECT state, remote_id, claim_token FROM jobs WHERE id=$1', [jobId]);
            assert.deepEqual(final.rows, [{ state: 'cancelled', remote_id: 'accepted', claim_token: null }]);
          }
        }
      });
    }
  } finally {
    await pool.query('DELETE FROM workspaces WHERE id=$1', [workspaceId]);
    await pool.query('DELETE FROM users WHERE id=$1', [userId]);
    await close();
  }
});
