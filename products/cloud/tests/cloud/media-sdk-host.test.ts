import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { Model } from '../../shared/gateway.ts';
import type { Database } from '../../src/db/client.ts';
import { runMediaGenerationPreflight } from '../../src/services/media-preflight-guidance.ts';
import { claimOrTakeOverMediaJob } from '../../src/workers/media-claim-lifecycle.ts';
import { JID, WID, makeJobRow, type MutableJobRow } from './media-queue-test-helpers.ts';

it('keeps explicit profile fields for SDK preparation while enforcing grant restrictions', () => {
  const model: Model = {
    id: 'opendesign:seedream-5.0-flash', provider: 'opendesign', modelId: 'seedream-5.0-flash',
    label: 'Seedream', modality: 'image', mode: 'text-to-image', source: 'live',
    nativeOptions: { profiles: { generations: {
      default: { aspect_ratio: '1:1', resolution: '2K' },
      profiles: [{ aspect_ratio: '1:1', resolution: '1K' }, { aspect_ratio: '1:1', resolution: '2K' }, { aspect_ratio: '16:9', resolution: '1K' }],
      legacyAliases: { '1024x1024': { aspect_ratio: '1:1', resolution: '1K' } },
    } } },
  };
  const input = {
    modelForValidation: model, matchedCatalogModel: model, catalogModels: [model],
    parameters: { aspect_ratio: '1:1' }, prompt: 'A flower', resolvedRefs: [],
  };
  assert.deepEqual(runMediaGenerationPreflight(input), { aspect_ratio: '1:1', resolution: '2K' });
  const sdk = { ...input, preserveExplicitParameters: true };
  assert.deepEqual(runMediaGenerationPreflight(sdk), { aspect_ratio: '1:1' });
  const alias = { ...sdk, parameters: { size: '1024x1024' } };
  assert.deepEqual(runMediaGenerationPreflight(alias), { size: '1024x1024' });
  const grant = {
    ...alias, requireSignupGrant: true,
    signup: {
      consoleUrl: 'https://example.test',
      rule: {
        publicModelId: model.modelId, requestKind: 'image_generations' as const,
        parameters: { size: { defaultValue: '1K', allowedValues: ['1K'] } },
      },
    },
  };
  assert.deepEqual(runMediaGenerationPreflight(grant), { aspect_ratio: '1:1', resolution: '1K' });
  assert.throws(() => runMediaGenerationPreflight({ ...grant, parameters: { resolution: '2K' } }), /size: 1K/);
});

for (const yielded of [true, false]) {
  it(`rereads a racing remote ID and ${yielded ? 'resumes an unlocked poll' : 'leaves a fresh owner alone'}`, async () => {
    const now = new Date();
    const stale = new Date(now.getTime() - 120_000);
    const row = makeJobRow({ state: 'running', stage: 'submitting', updatedAt: stale, claimToken: 'owner' });
    let reads = 0;
    const db = {
      select: () => ({ from: () => ({ where: () => ({ limit: async () => {
        reads++;
        return [{ ...row }];
      } }) }) }),
      update: () => ({ set: (patch: Partial<MutableJobRow>) => ({ where: (where: SQL) => ({
        returning: async () => {
          if (patch.stage === 'claiming') return [];
          if (patch.errorCode === 'request_state_unknown') {
            const query = new PgDialect().sqlToQuery(where);
            assert.match(query.sql, /"remote_id" is null/i);
            assert.match(query.sql, /"updated_at" = \$\d+/);
            assert.ok(query.params.includes(stale.toISOString()));
            row.remoteId = 'accepted';
            row.updatedAt = now;
            if (yielded) row.claimToken = null;
            return [];
          }
          Object.assign(row, patch);
          return [{ ...row }];
        },
      }) }) }),
    } as unknown as Database;
    const outcome = await claimOrTakeOverMediaJob({
      db, jobId: JID, workspaceId: WID, name: 'generate_media', workerId: 'new-worker',
      claimToken: 'new-claim', runningCap: 0, staleClaimTimeoutMs: 90_000, now,
    });
    assert.equal(reads, 2);
    assert.equal(row.state, 'running');
    assert.equal(row.claimToken, yielded ? 'new-claim' : 'owner');
    assert.equal(outcome.kind, yielded ? 'claimed' : 'skipped');
    if (outcome.kind === 'claimed') assert.equal(outcome.row.remoteId, 'accepted');
  });
}
