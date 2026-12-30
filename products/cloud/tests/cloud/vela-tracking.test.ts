import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mediaReliability } from '../../scripts/media-reliability.ts';
import { createCloudTracking } from '../../src/cloud-tracking.ts';
import { readAmrValidation } from '../../src/services/amr-validation.ts';
import { GatewayError } from '../../src/services/model-gateway.ts';
import { prepareVelaRequest } from '../../src/services/vela-prepare.ts';
import { blockedPreflight } from '../../src/services/vela-preflight.ts';
import { classifyMediaGenerationFailure, processMediaGenerateJob } from '../../src/workers/media-generate.ts';
import { FakeLibraryFileStore } from './fake-library-store.ts';
import { createStatefulJobDb, JID, makeJobRow, SILENT_LOGGER, WID } from './media-queue-test-helpers.ts';

test('a tier exclusion in SDK preflight is attributed to user entitlement, not upstream availability', () => {
  const blocked = blockedPreflight({ action: 'upgrade', code: 'media_tier_not_included', alternatives: [] });
  assert.deepEqual(classifyMediaGenerationFailure(blocked.code, 'upstream', false, {
    upstreamCode: blocked.upstreamCode,
  }), { failureStage: 'upstream', failureCode: 'entitlement_required', failureCategory: 'user' });
});

test('HTTP and SDK paths use the same closed set of fields and reasons', () => {
  for (const path of [['request', 'output', 'resolution'], 'output.resolution', 'resolution']) {
    assert.deepEqual(readAmrValidation({ issues: [{ path, message: 'blank or conflicting output setting' }] }), {
      invalidParams: ['resolution'], invalidReason: 'blank_or_conflicting_output',
    });
  }
  assert.deepEqual(readAmrValidation({
    invalidParam: 'output', issues: [{ path: 'output.resolution' }, { path: 'output.aspect_ratio' }],
  }), { invalidParams: ['resolution', 'aspect_ratio'] });
  assert.deepEqual(readAmrValidation({ invalidParam: 'user_secret', invalidReason: 'user_secret',
    issues: [{ path: 'private_path', message: 'user_secret' }] }), {});
  assert.deepEqual(readAmrValidation({ issues: [{ path: 'duration', message: 'user_secret' }] }), { invalidParams: ['duration'] });
  assert.deepEqual(readAmrValidation({ invalidParam: 'model', invalidReason: 'model_unavailable' }),
    { invalidParams: ['model'], invalidReason: 'model_unavailable' });
});

for (const code of ['invalid_request', 'request_state_unknown', 'server_busy', 'idempotency_key_reused', 'request_in_progress']) {
  test('one safe terminal event for ' + code, async (t) => {
    const events: { event: string; properties: Record<string, unknown> }[] = [];
    const dropped: string[] = [];
    const cloudTracking = createCloudTracking('2.2.0', {
      APP_TRACKING_ENABLED: '1', APP_TRACKING_ENV: 'test', APP_POSTHOG_TOKEN: ['phc', 's'.repeat(16)].join('_'),
    }, {
      posthogFetch: async (_url, init) => {
        events.push(...JSON.parse(String(init?.body)).batch);
        return Response.json({ status: 1 });
      },
      onDroppedEvent: reason => dropped.push(reason),
    });
    t.after(() => cloudTracking.shutdown());
    const row = makeJobRow();
    await assert.rejects(processMediaGenerateJob({
      db: createStatefulJobDb({ row }),
      storage: {} as never,
      library: new FakeLibraryFileStore(),
      eventBus: { publish: async () => 1, subscribe: async () => async () => {} },
      workerId: 'tracking-worker',
      logger: SILENT_LOGGER,
      gateway: {
        providerId: 'opendesign',
        async listMediaModels() { return []; },
        async submitTask() {
          if (code === 'invalid_request') {
            await prepareVelaRequest({
              async prepare() {
                throw { code, status: 400, message: 'user_secret',
                  issues: [{ path: 'request.size', message: 'size conflicts with structured output' }] };
              },
            }, '/images/generations', { prompt: 'user_secret' }, { headers: {} });
          }
          throw new GatewayError(code, 'user_secret', { status: code === 'server_busy' ? 503 : 409 });
        },
        async uploadReference() { throw new Error('unexpected upload'); },
        async pollTask() { throw new Error('unexpected poll'); },
        async downloadOutput() { throw new Error('unexpected download'); },
      },
      cloudTracking,
    }, 'generate_media', { jobId: JID, workspaceId: WID }));
    await cloudTracking.flush();
    assert.deepEqual(dropped, []);
    assert.equal(events.length, 1);
    const stats = mediaReliability();
    stats.add(events[0]!);
    assert.equal(stats.report().failures[0]?.code, code);
    const event = events[0]!.properties;
    assert.equal(event.generation_id, JID);
    assert.equal(event.attempt_no, 1);
    assert.equal(event.outcome, 'failure');
    assert.equal(event.error_code, code);
    if (code === 'request_state_unknown' || code === 'server_busy') {
      assert.equal(event.failure_code, code);
      assert.equal(event.upstream_error_code, code);
      assert.equal(event.failure_category, code === 'server_busy' ? 'upstream' : 'infra');
      assert.equal(stats.report().failures[0]?.upstream, code);
    }
    assert.equal(event.invalid_field, code === 'invalid_request' ? 'size' : undefined);
    assert.equal(event.error_reason, code === 'invalid_request' ? 'size_conflicts_with_output' : undefined);
    assert.doesNotMatch(JSON.stringify(events), /user_secret|Cinematic cyberpunk|structured output/);
  });
}
