// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config.ts';
import { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests, trackV2ElementClicked } from '../motion/trackingV2';

afterEach(() => {
  resetTrackingV2ForTests();
  vi.unstubAllGlobals();
});

function v2RuntimeConfig() {
  return buildBrowserTrackingRuntimeConfig({
    posthogEnabled: true, allowlistEnabled: true, protocol: 'v2', env: 'test', surface: 'cloud_web',
    appVersion: '2.0.0', appCommit: '1234567', testRunId: '55555555-5555-4555-8555-555555555555',
  });
}

it('deduplicates Motion cards per visit and new media per selection, excluding disabled routes', async () => {
  const { motionComposerTracking, newMotionSelection, restoreMotionSelection } = await import('./motionComposerTracking');
  const { motionCards } = await import('./motionStarterCards');
  const sent: Array<{ trace_id: string; properties: Record<string, unknown> }> = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    sent.push(...JSON.parse(String(init?.body)).events);
    return Response.json({ ok: true });
  }));
  configureTrackingV2(v2RuntimeConfig());
  const traceIds = new Set<string>();
  for (const [index, category] of (['explain', 'launch', 'social', 'logo', 'type'] as const).entries()) {
    const selection = newMotionSelection(category);
    traceIds.add(selection.traceId);
    expect(restoreMotionSelection(selection)).toEqual(selection);
    expect(restoreMotionSelection({ ...selection, traceId: 'invalid' })).toBeUndefined();
    const tracker = motionComposerTracking(selection, true);
    tracker.select(undefined, index + 1);
    const cards = motionCards.filter(card => card.motionScene === category)
      .map(card => ({ ...card, label: 'label', hint: 'hint', prompt: 'prompt' }));
    tracker.landing(cards);
    tracker.landing(cards);
    tracker.preview('paste');
    tracker.preview('paste');
    motionComposerTracking(selection, false).openMedia();
    await flushTrackingV2();
  }
  motionComposerTracking(newMotionSelection(), true).select('type', 5);
  await flushTrackingV2();
  const rows = (element: string) => sent.filter(e => e.properties.element === element);
  expect(traceIds.size).toBe(5);
  expect(rows('category_select').map(e => e.properties.position)).toEqual([1, 2, 3, 4, 5]);
  expect(rows('category_clear')[0].properties.option_value).toBe('type');
  expect(rows('motion_scene_tabs')).toHaveLength(1);
  expect(rows('motion_media_add')).toHaveLength(5);
  expect(new Set(rows('prompt').map(e => e.properties.template_id)).size).toBe(20);
  expect(rows('prompt')).toHaveLength(20);
  expect(new Set(rows('motion_media_preview').map(e => e.trace_id))).toEqual(traceIds);
  expect(rows('motion_media_preview')).toHaveLength(5);
});

it('keeps the unique Motion send request separate from the selection trace', async () => {
  const sent: Array<{ event_id: string; trace_id: string }> = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    sent.push(...JSON.parse(String(init?.body)).events);
    return Response.json({ ok: true });
  }));
  configureTrackingV2(v2RuntimeConfig());
  const clickId = crypto.randomUUID();
  const traceId = crypto.randomUUID();
  const props = { page: 'studio', scene: 'video', area: 'motion_without_media', element: 'motion_submit', option_value: 'launch' } as const;
  expect(trackV2ElementClicked(props, { clickId, traceId, studio: 'motion' })).toBe('queued');
  expect(trackV2ElementClicked(props, { clickId: 'bad', traceId })).toBe('queued');
  await flushTrackingV2();
  expect(sent[0]).toMatchObject({ event_id: clickId, trace_id: traceId, properties: props });
  expect(sent[1].event_id).not.toBe('bad');
});
