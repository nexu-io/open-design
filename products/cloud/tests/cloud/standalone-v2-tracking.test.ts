import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildStandaloneV2EventRecord,
  trackStandaloneV2Event,
  type StandaloneV2Actor,
  type StandaloneV2ServerEvent,
} from '../../tracking/standalone-v2-node.ts';
import { validateV2Event } from '../../tracking/v2/contract.ts';
import {
  setOpenTvTrackingV2TestSink,
  trackOpenTvExportFinished,
  trackOpenTvShareCreated,
  trackOpenTvWorkCreated,
  trackOpenTvWorkUsableReached,
} from '../../services/opentv-api/server/cloud/tracking-v2.ts';

test('buildStandaloneV2EventRecord validates tv and marketing server events against v2 contract', () => {
  const tvActor: StandaloneV2Actor = {
    accountId: 'acc_tv_user_1',
    workspaceId: 'ws_tv_1',
    workspaceType: 'team',
    studio: 'tv',
    workType: 'motion',
    traceId: 'trace-tv-1',
  };

  const workCreated = buildStandaloneV2EventRecord(
    tvActor,
    {
      eventName: 'work_created',
      props: { work_id: 'tv-proj-1', create_mode: 'brief', caller: 'user' },
    },
    { envName: 'test', testRunId: '11111111-1111-4111-8111-111111111111', appVersion: '2.0.0' },
  );
  assert.equal(workCreated.ok, true);
  if (workCreated.ok) {
    assert.equal(workCreated.record.studio, 'tv');
    assert.equal(workCreated.record.work_type, 'motion');
    assert.equal(workCreated.record.distinct_id, 'acc_tv_user_1');
    assert.deepEqual(validateV2Event(workCreated.record), { ok: true, errors: [] });
  }

  const usable = buildStandaloneV2EventRecord(
    tvActor,
    {
      eventName: 'work_usable_reached',
      props: {
        work_id: 'tv-proj-1',
        usable_seq: 1,
        verification: 'export_completed',
        has_manual_edit: false,
        since_created_ms: 4200,
      },
    },
    { envName: 'production', appVersion: '2.0.0' },
  );
  assert.equal(usable.ok, true);
  if (usable.ok) {
    assert.equal(usable.record.studio, 'tv');
    assert.equal(usable.record.test_run_id, undefined);
    assert.deepEqual(validateV2Event(usable.record), { ok: true, errors: [] });
  }

  const exported = buildStandaloneV2EventRecord(
    { ...tvActor, studio: 'marketing', workType: 'other' },
    {
      eventName: 'export_finished',
      props: {
        export_id: 'exp-1',
        attempt_no: 1,
        work_id: 'mkt-run-1',
        format: 'source_zip',
        caller: 'user',
        outcome: 'success',
        duration_ms: 250,
      },
    },
    { envName: 'production', appVersion: '2.0.0' },
  );
  assert.equal(exported.ok, true);
  if (exported.ok) {
    assert.equal(exported.record.studio, 'marketing');
    assert.equal(exported.record.work_type, 'other');
    assert.deepEqual(validateV2Event(exported.record), { ok: true, errors: [] });
  }

  const shared = buildStandaloneV2EventRecord(
    tvActor,
    {
      eventName: 'share_created',
      props: {
        share_id: 'rel-1',
        work_id: 'story-1',
        share_target: 'cloud_link',
        is_regenerated: false,
        caller: 'user',
      },
    },
    { envName: 'production', appVersion: '2.0.0' },
  );
  assert.equal(shared.ok, true);
  if (shared.ok) {
    assert.equal(shared.record.studio, 'tv');
    assert.deepEqual(validateV2Event(shared.record), { ok: true, errors: [] });
  }
});

test('trackStandaloneV2Event dual-writes valid events to Tracert and PostHog and honors env gates', async () => {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    calls.push({ url, body });
    if (url.includes('/batch/')) {
      return new Response(JSON.stringify({ status: 1 }), { status: 200 });
    }
    return new Response(JSON.stringify({ results: [{ status: 'accepted' }] }), { status: 200 });
  };

  const actor: StandaloneV2Actor = {
    accountId: 'acc_dual_1',
    workspaceId: 'ws_dual_1',
    workspaceType: 'personal',
    studio: 'tv',
    workType: 'motion',
  };
  const event: StandaloneV2ServerEvent = {
    eventName: 'work_created',
    props: { work_id: 'proj-dual-1', create_mode: 'brief', caller: 'user' },
  };

  // Skips during automated test runtime when no test_run_id is supplied
  const skippedNoRun = await trackStandaloneV2Event(actor, event, {
    env: {
      NODE_TEST_CONTEXT: 'child-v8',
      TRACERT_ENDPOINT: 'https://tracert.example.test/t/events',
      APP_TRACKING_ENV: 'test',
    },
    fetch: fakeFetch,
  });
  assert.equal(skippedNoRun, 'skipped');
  assert.equal(calls.length, 0);

  // Skips when DO_NOT_TRACK=1
  const skippedDnt = await trackStandaloneV2Event(actor, event, {
    env: {
      DO_NOT_TRACK: '1',
      TRACERT_ENDPOINT: 'https://tracert.example.test/t/events',
      APP_TRACKING_ENV: 'test',
      APP_TRACKING_TEST_RUN_ID: '22222222-2222-4222-8222-222222222222',
    },
    fetch: fakeFetch,
  });
  assert.equal(skippedDnt, 'skipped');
  assert.equal(calls.length, 0);

  // Local dev (NODE_ENV != production and APP_TRACKING_ENV unset) defaults OFF even if Tracert endpoint is present
  const skippedLocalDev = await trackStandaloneV2Event(actor, event, {
    env: {
      TRACERT_ENDPOINT: 'https://tracert.example.test/t/events',
      TRACERT_SPMA: '12',
    },
    fetch: fakeFetch,
  });
  assert.equal(skippedLocalDev, 'skipped');
  assert.equal(calls.length, 0);

  // Explicit production env with non-allowlisted APP_PUBLIC_ORIGIN is rejected by host gate
  const skippedBadOrigin = await trackStandaloneV2Event(actor, event, {
    env: {
      NODE_ENV: 'production',
      APP_TRACKING_ENV: 'production',
      APP_PUBLIC_ORIGIN: 'https://staging.not-allowed.test',
      TRACERT_ENDPOINT: 'https://tracert.example.test/t/events',
      TRACERT_SPMA: '12',
    },
    fetch: fakeFetch,
  });
  assert.equal(skippedBadOrigin, 'skipped');
  assert.equal(calls.length, 0);

  // Explicit production env with allowlisted production origin delivers cleanly
  const sentProd = await trackStandaloneV2Event(actor, event, {
    env: {
      NODE_ENV: 'production',
      APP_TRACKING_ENV: 'production',
      APP_PUBLIC_ORIGIN: 'https://open-design.ai',
      TRACERT_ENDPOINT: 'https://tracert.example.test/t/events',
      TRACERT_SPMA: '12',
    },
    fetch: fakeFetch,
  });
  assert.equal(sentProd, 'sent');
  assert.equal(calls.length, 1);
  calls.length = 0;

  // Dual-writes cleanly when both Tracert and PostHog are configured with valid test_run_id
  const sent = await trackStandaloneV2Event(actor, event, {
    env: {
      NODE_TEST_CONTEXT: 'child-v8',
      APP_TRACKING_ENV: 'test',
      APP_TRACKING_TEST_RUN_ID: '22222222-2222-4222-8222-222222222222',
      TRACERT_ENDPOINT: 'https://tracert.example.test/t/events',
      TRACERT_SPMA: '12',
      APP_TRACKING_ENABLED: '1',
      APP_POSTHOG_TOKEN: 'phc_test_standalone_token_123',
      APP_POSTHOG_HOST: 'https://posthog.example.test',
    },
    fetch: fakeFetch,
  });
  assert.equal(sent, 'sent');
  assert.equal(calls.length, 2);

  const tracertCall = calls.find((c) => c.url.includes('tracert.example.test'));
  const posthogCall = calls.find((c) => c.url.includes('posthog.example.test/batch/'));
  assert.ok(tracertCall);
  assert.ok(posthogCall);
  assert.equal(tracertCall.body.spmA, 12);
  const phBatch = posthogCall.body.batch as Array<{ event: string; distinct_id: string; properties: Record<string, unknown> }>;
  assert.equal(phBatch[0].event, 'work_created');
  assert.equal(phBatch[0].distinct_id, 'acc_dual_1');
  assert.equal(phBatch[0].properties.studio, 'tv');
  assert.equal(phBatch[0].properties.$geoip_disable, true);
  assert.equal(phBatch[0].properties.test_run_id, '22222222-2222-4222-8222-222222222222');
});

test('OpenTV cloud tracking-v2 helpers emit schema-valid studio=tv events and isolate sink errors', () => {
  const captured: Array<{ actor: StandaloneV2Actor; event: StandaloneV2ServerEvent }> = [];
  setOpenTvTrackingV2TestSink((actor, event) => {
    captured.push({ actor, event });
  });

  try {
    const actor = { accountId: 'acc_otv_1', workspaceId: 'ws_otv_1', workspaceType: 'personal' as const };
    // Missing templateId on template mode falls back to brief so v2 contract validation still passes
    trackOpenTvWorkCreated(actor, { workId: 'tv-1', createMode: 'template', caller: 'user' });
    trackOpenTvWorkCreated(actor, { workId: 'tv-2', createMode: 'template', templateId: 'tpl-drama', caller: 'own_agent' });
    trackOpenTvWorkUsableReached(actor, { workId: 'tv-2', usableSeq: 1, verification: 'export_completed', sinceCreatedMs: 1200 });
    trackOpenTvExportFinished(actor, { exportId: 'exp-tv-1', workId: 'tv-2', format: 'mp4', outcome: 'success', durationMs: 850 });
    trackOpenTvShareCreated(actor, { shareId: 'share-tv-1', workId: 'story-tv-1', isRegenerated: true });

    assert.equal(captured.length, 5);
    assert.equal(captured[0].event.eventName, 'work_created');
    if (captured[0].event.eventName === 'work_created') {
      assert.equal(captured[0].event.props.create_mode, 'brief');
    }
    for (const item of captured) {
      assert.equal(item.actor.studio, 'tv');
      assert.equal(item.actor.workType, 'motion');
      const built = buildStandaloneV2EventRecord(item.actor, item.event, { envName: 'production', appVersion: '2.0.0' });
      assert.equal(built.ok, true, `Expected valid v2 event for ${item.event.eventName}`);
    }

    // Throwing sink must never propagate to callers
    setOpenTvTrackingV2TestSink(() => {
      throw new Error('sink exploded');
    });
    assert.doesNotThrow(() => {
      trackOpenTvExportFinished(actor, { workId: 'tv-2', format: 'source_zip', outcome: 'failure', durationMs: 10 });
    });
  } finally {
    setOpenTvTrackingV2TestSink(null);
  }
});
