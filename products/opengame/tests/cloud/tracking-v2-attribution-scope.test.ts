import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { createCloudTracking } from '../../src/cloud-tracking.ts';
import { metricsRegistry, resetMetricsForTests } from '../../src/observability/metrics.ts';
import { isV2AttributionGap, resolveV2AttributionScope } from '../../tracking/v2/attribution.ts';
import { V2_COMMON_FIELD_SPECS, validateV2Event } from '../../tracking/v2/contract.ts';
import { V2_PAGES } from '../../tracking/v2/enums.ts';

type Captured = { event: string; properties: Record<string, unknown> };

function capturingTracking() {
  const events: Captured[] = [];
  const dropped: Array<{ reason: string; detail?: unknown }> = [];
  const fetchFn: typeof fetch = async (_input, init) => {
    const parsed = JSON.parse(String(init?.body ?? '{}')) as { batch?: Captured[] };
    events.push(...(parsed.batch ?? []));
    return Response.json({ status: 1 });
  };
  const handle = createCloudTracking(
    '2.2.0',
    {
      APP_TRACKING_ENABLED: '1',
      APP_POSTHOG_TOKEN: 'phc_test_v2_token',
      APP_POSTHOG_HOST: 'https://us.i.posthog.com',
      APP_TRACKING_ENV: 'test',
      APP_TRACKING_TEST_RUN_ID: '44444444-4444-4444-8444-444444444444',
    },
    { posthogFetch: fetchFn, onDroppedEvent: (reason, detail) => dropped.push({ reason, detail }) },
  );
  return { handle, events, dropped };
}

const PLATFORM_PAGES_WITHOUT_SCENE = ['explore', 'account', 'settings', 'pricing', 'library'];

describe('Tracking v2 attribution_scope contract', () => {
  it('declares attribution_scope as an optional enum with the single value platform', () => {
    assert.deepEqual(V2_COMMON_FIELD_SPECS.attribution_scope, {
      type: 'enum',
      required: false,
      enumValues: ['platform'],
      enumGroup: 'attribution_scope',
    });
  });

  it('applies the attribution order: work_type, then studio, then explicit platform', () => {
    const base = { event_name: 'element_clicked', page: 'explore' } as const;
    assert.equal(resolveV2AttributionScope({ ...base, studio: 'none', work_type: 'game' }), undefined);
    assert.equal(resolveV2AttributionScope({ ...base, studio: 'motion', work_type: 'none' }), undefined);
    assert.equal(resolveV2AttributionScope({ ...base, studio: 'none', work_type: 'none' }), 'platform');
    for (const page of V2_PAGES) {
      const scope = resolveV2AttributionScope({ event_name: 'page_viewed', studio: 'none', work_type: 'none', page });
      assert.equal(scope, PLATFORM_PAGES_WITHOUT_SCENE.includes(page) ? 'platform' : undefined, page);
    }
    // Studio routes that share a platform page name stay unattributed without a studio.
    for (const [page, scene] of [['explore', 'templates'], ['settings', 'design'], ['home', 'composer'], ['home', 'video']]) {
      assert.equal(
        resolveV2AttributionScope({ event_name: 'element_viewed', studio: 'none', work_type: 'none', page, scene }),
        undefined,
        `${page}/${scene}`,
      );
    }
    for (const eventName of ['signin_finished', 'checkout_finished']) {
      assert.equal(resolveV2AttributionScope({ event_name: eventName, studio: 'none', work_type: 'none' }), 'platform');
    }
    assert.equal(resolveV2AttributionScope({ event_name: 'search_finished', studio: 'none', work_type: 'none' }), undefined);
    assert.equal(
      resolveV2AttributionScope({
        event_name: 'page_viewed', studio: 'none', work_type: 'none', page: 'work_detail', scene: 'my_works',
      }),
      'platform',
    );
    assert.equal(
      resolveV2AttributionScope({ event_name: 'generation_finished', studio: 'none', work_type: 'none' }),
      'platform',
    );
    assert.equal(
      resolveV2AttributionScope({ event_name: 'generation_finished', studio: 'none', work_type: 'none', work_id: 'w1' }),
      undefined,
    );
  });

  it('rejects a platform marker on events that already belong to a studio or work', () => {
    const result = validateV2Event({ event_name: 'page_viewed', studio: 'game', work_type: 'none', attribution_scope: 'platform' });
    assert.ok(result.errors.includes('attribution_scope=platform requires studio=none and work_type=none'));
  });

  it('every ingested work_type=none event carries a studio or attribution_scope=platform', async () => {
    const { handle, events, dropped } = capturingTracking();
    const deviceId = randomUUID();
    const visitId = randomUUID();
    const packet = (properties: Record<string, unknown>, studio?: string, eventName = 'element_clicked') => ({
      event_name: eventName,
      event_id: randomUUID(),
      occurred_at: new Date().toISOString(),
      visit_id: visitId,
      ...(studio ? { studio } : {}),
      work_type: 'none',
      properties,
    });
    const browserEvents = [
      packet({ page: 'explore', scene: 'gallery' }, undefined, 'page_viewed'),
      packet({ page: 'settings' }, undefined, 'page_viewed'),
      packet({ page: 'account' }, undefined, 'page_viewed'),
      packet({ page: 'home', scene: 'my_works' }, undefined, 'page_viewed'),
      packet({ page: 'work_detail', scene: 'my_works', work_id: 'asset_1' }, undefined, 'page_viewed'),
      packet({ page: 'explore', area: 'header', element: 'pricing_entry' }),
      packet({ page: 'settings', area: 'header', element: 'nav_item' }),
      packet({ page: 'explore', area: 'header', element: 'nav_item' }, 'game'),
      packet({ page: 'studio', area: 'studio_toolbar', element: 'export' }, 'motion'),
      packet({ page: 'chat', area: 'header', element: 'nav_item' }, 'super_agent'),
    ];
    assert.equal(
      handle.acceptBrowserBatch(
        { device_id: deviceId, events: browserEvents },
        { host: 'localhost', userAgent: 'Mozilla/5.0 Chrome/130.0.0.0' },
      ),
      browserEvents.length,
    );
    assert.equal(
      handle.trackGenerationFinished(
        { accountId: 'acct_1', workspaceId: 'ws_1', studio: 'none', workType: 'none', surface: 'cloud_web' },
        {
          generation_id: 'gen_standalone_1',
          attempt_no: 1,
          modality: 'image',
          model_id: 'model_a',
          model_provider: 'opendesign_gateway',
          billing_route: 'platform',
          caller: 'user',
          outcome: 'success',
          duration_ms: 1200,
        } as never,
        ),
      true,
      JSON.stringify(dropped),
    );
    await handle.shutdown({ timeoutMs: 2000 });

    assert.equal(events.length, browserEvents.length + 1);
    for (const event of events) {
      const props = event.properties;
      assert.equal(props.work_type, 'none');
      assert.equal(isV2AttributionGap(props), false, `${event.event} on ${String(props.page)} is unattributed`);
      if (props.studio !== 'none') assert.equal(props.attribution_scope, undefined);
    }
  });

  it('leaves work-scoped pages without a studio visible as attribution gaps instead of platform', async () => {
    const { handle, events } = capturingTracking();
    assert.equal(
      handle.acceptBrowserBatch(
        {
          device_id: randomUUID(),
          events: [{
            event_name: 'element_clicked',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: randomUUID(),
            work_type: 'none',
            properties: { page: 'studio', area: 'studio_toolbar', element: 'export' },
          }],
        },
        { host: 'localhost', userAgent: 'Mozilla/5.0 Chrome/130.0.0.0' },
      ),
      1,
    );
    await handle.shutdown({ timeoutMs: 2000 });
    assert.equal(events[0]?.properties.attribution_scope, undefined);
    assert.equal(isV2AttributionGap(events[0]!.properties), true);
  });

  it('strips a client-supplied attribution_scope, keeps the event and counts it', async () => {
    resetMetricsForTests();
    const { handle, events } = capturingTracking();
    const baseline = { device_id: randomUUID(), visit_id: randomUUID() };
    const accepted = handle.acceptBrowserBatch(
      {
        device_id: baseline.device_id,
        events: [
          {
            // Forged platform marker on a studio page: stripped, event kept, still a visible gap.
            event_name: 'element_clicked',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: baseline.visit_id,
            app_version: '1.4.0',
            app_commit: 'abcdef1',
            studio: 'none',
            work_type: 'none',
            attribution_scope: 'platform',
            properties: { page: 'studio', area: 'studio_toolbar', element: 'export' },
          },
          {
            // Stale marker on a real platform page: stripped, then re-derived by the server.
            event_name: 'page_viewed',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: baseline.visit_id,
            app_version: '1.4.0',
            app_commit: 'abcdef1',
            work_type: 'none',
            properties: { page: 'settings', attribution_scope: 'platform' },
          },
        ],
      },
      { host: 'localhost', userAgent: 'Mozilla/5.0 Chrome/130.0.0.0' },
    );
    assert.equal(accepted, 2);
    await handle.shutdown({ timeoutMs: 2000 });

    const byEvent = new Map(events.map(event => [event.event, event.properties]));
    assert.equal(byEvent.get('element_clicked')?.attribution_scope, undefined);
    assert.equal(isV2AttributionGap(byEvent.get('element_clicked')!), true);
    assert.equal(byEvent.get('page_viewed')?.attribution_scope, 'platform');

    const metric = await metricsRegistry.getSingleMetric('opengame_tracking_client_fields_stripped_total')!.get();
    const count = (event: string) =>
      metric.values.find(v => v.labels.event === event && v.labels.field === 'attribution_scope')?.value ?? 0;
    assert.equal(count('element_clicked'), 1);
    assert.equal(count('page_viewed'), 1);
  });
});
