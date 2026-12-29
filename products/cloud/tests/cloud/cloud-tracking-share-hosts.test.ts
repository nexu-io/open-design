import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import { createCloudTracking } from '../../src/cloud-tracking.ts';
import { publicPreviewRoutes } from '../../src/routes/games/publication.ts';

interface CapturedPosthogEvent {
  event: string;
  uuid: string;
  timestamp: string;
  properties: Record<string, unknown>;
}

function createPosthogCapture() {
  const events: CapturedPosthogEvent[] = [];
  const fetchFn: typeof fetch = async (_input, init) => {
    const parsed = JSON.parse(String(init?.body ?? '{}')) as { batch?: CapturedPosthogEvent[] };
    events.push(...(parsed.batch ?? []));
    return Response.json({ status: 1 });
  };
  return { events, fetchFn };
}

describe('OpenDesign Tracking v2 — Production Share Host Allowlist (OPEND-7898)', () => {
  it('accepts preview.open-design.app share beacons under the default production host allowlist', async () => {
    const slug = randomUUID();
    const devId = randomUUID();
    const visId = randomUUID();
    const loadId = randomUUID();
    const appOrigin = 'https://app.open-design.ai';
    const rawHtml = Buffer.from(
      '<!doctype html><html><body><a data-od-share-cta href="https://app.open-design.ai/">Remix</a></body></html>',
    );
    const defaultProdCapture = createPosthogCapture();
    const defaultProdTracking = createCloudTracking(
      '2.2.0',
      {
        APP_TRACKING_ENABLED: '1',
        APP_POSTHOG_TOKEN: 'phc_prod_key_share_default',
        APP_POSTHOG_HOST: 'https://us.i.posthog.com',
        APP_TRACKING_ENV: 'production',
      },
      { posthogFetch: defaultProdCapture.fetchFn },
    );
    const defaultProdRoutes = publicPreviewRoutes(
      'game',
      {
        origin: 'https://preview.open-design.app',
        async readShare() {
          return rawHtml;
        },
        async getShareTrackingMeta(s) {
          return s === slug ? { workId: 'work_shared_42', ownerId: 'owner_1' } : null;
        },
      },
      appOrigin,
      { cloudTracking: defaultProdTracking },
    );
    const defaultProdApp = new Hono();
    defaultProdApp.route('/share/game', defaultProdRoutes);
    const previewAppRes = await defaultProdApp.request(`http://127.0.0.1:8787/share/game/${slug}/__od_track`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-forwarded-host': 'preview.open-design.app',
        'user-agent': 'Mozilla/5.0 Chrome/130.0.0.0',
      },
      body: JSON.stringify({
        device_id: devId,
        events: [
          {
            event_name: 'page_viewed',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visId,
            properties: { page: 'share' },
          },
          {
            event_name: 'work_load_finished',
            event_id: randomUUID(),
            occurred_at: new Date().toISOString(),
            visit_id: visId,
            trace_id: loadId,
            properties: {
              load_id: loadId,
              work_id: 'work_shared_42',
              load_scene: 'share_page',
              share_id: slug,
              is_owner_view: false,
              outcome: 'success',
              duration_ms: 320,
            },
          },
        ],
      }),
    });
    assert.equal(previewAppRes.status, 202);
    assert.equal(((await previewAppRes.json()) as { acceptedCount: number }).acceptedCount, 2);
    await defaultProdTracking.shutdown({ timeoutMs: 2000 });
    assert.equal(defaultProdCapture.events.length, 2);
    assert.equal(defaultProdCapture.events.find((e) => e.event === 'page_viewed')?.properties.page, 'share');
    assert.equal(
      defaultProdCapture.events.find((e) => e.event === 'work_load_finished')?.properties.load_scene,
      'share_page',
    );
  });
});
