// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config';
import { validProperties } from '../../../tracking/core';
import { studioEvents } from '../../../tracking/events';
import { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests } from './trackingV2';
import { reportHubClick } from './exploreTracking';
import { MODEL_HUB_MATCHERS } from './modelHubMeta';
import { communityDraftSource, generationSource, reportSeedanceRequests, useSeedanceImpression } from './seedanceTracking';

type Event = { event_name: string; trace_id?: string; properties: Record<string, unknown> };
const events: Event[] = [];
const hubId = 'seedance-2-6';
const templateId = 'sd26-w1-ap-sd687';

beforeEach(() => {
  resetTrackingV2ForTests();
  events.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    events.push(...JSON.parse(String(init.body)).events);
    return Response.json({ ok: true });
  }));
  configureTrackingV2(buildBrowserTrackingRuntimeConfig({
    protocol: 'v2', posthogEnabled: true, allowlistEnabled: true, env: 'test', surface: 'cloud_web',
  }));
});

afterEach(() => {
  resetTrackingV2ForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('counts a visible rail card once, including with no video playback, and ignores inactive and interrupted views', async () => {
  vi.useFakeTimers();
  let update: IntersectionObserverCallback;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { update = callback; }
    observe() {}
    disconnect() {}
  });
  function Rail({ active }: { active: boolean }) {
    const ref = useSeedanceImpression('rail', active, 1);
    return <div ref={ref}><div data-hub={hubId} /><div data-hub="seedance-2-5" /></div>;
  }
  const host = document.createElement('div');
  const root = createRoot(host);
  const show = (ratio: number) => update([...host.querySelectorAll('[data-hub]')].map(target => ({
    isIntersecting: true, intersectionRatio: ratio, target,
  }) as IntersectionObserverEntry), {} as IntersectionObserver);
  try {
    await act(async () => root.render(<Rail active />));
    show(0.6);
    vi.advanceTimersByTime(900);
    show(0.4);
    vi.advanceTimersByTime(1100);
    expect(events).toHaveLength(0);
    await act(async () => root.render(<Rail active={false} />));
    await act(async () => root.render(<Rail active />));
    show(0.5);
    vi.advanceTimersByTime(1000);
    show(0.9);
    vi.advanceTimersByTime(1200);
    await flushTrackingV2();
    expect(events.map(event => event.properties)).toEqual([
      expect.objectContaining({ page: 'explore', area: 'home_model_rail', element: 'seedance_2_6', position: 1 }),
    ]);
  } finally {
    await act(async () => root.unmount());
  }
});

it('distinguishes tab, website and template actions using the real v2 transport', async () => {
  reportHubClick(hubId, 'hub_header', 'community_tab');
  reportHubClick(hubId, 'hub_header', 'open_detail');
  reportHubClick(hubId, 'hub_videos', 'start_use', { template: templateId, remixSource: 'campaign_link' });
  await flushTrackingV2();
  expect(events.map(event => event.properties)).toMatchObject([
    { area: 'hub_header', element: 'community_tab', option_value: 'seedance_2_6' },
    { area: 'hub_header', element: 'open_detail', option_value: 'seedance_2_6' },
    { area: 'hub_videos', element: 'start_use', option_value: 'campaign_link', template_id: templateId },
  ]);
});

it('only attributes resolved 2.6 handoffs to the campaign and preserves prior edits', () => {
  const handoff = communityDraftSource(hubId, templateId, 'original', 'original');
  expect(handoff.remixSource).toBe('campaign_link');
  expect(generationSource(handoff, ' original ')).toMatchObject({ promptEdited: false });
  const edited = communityDraftSource(hubId, templateId, 'edited', 'original', { area: 'detail', position: 3, promptEdited: true });
  expect(generationSource(edited, 'edited')).toMatchObject({ remixSource: 'detail', promptEdited: true });
  expect(communityDraftSource('seedance-2-5', 'old', 'a', 'a')).not.toHaveProperty('remixSource');
});

it('links each batch request to its server trace with a shared action ID and no prompt content', async () => {
  const source = generationSource({ hubId, templateId, initialPrompt: 'private source', remixSource: 'detail' }, 'private edit');
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  reportSeedanceRequests(ids, 'doubao-seedance-2-6', source, 'studio', 'video', { studio: 'motion' });
  await flushTrackingV2();
  expect(events.map(event => event.trace_id)).toEqual(ids);
  expect(events.map(event => event.properties)).toEqual(ids.map((_, i) => expect.objectContaining({
    area: 'media_generator', element: 'generate', template_id: templateId, position: i + 1,
    option_value: 'seedance_2_6_detail_edited', entry_id: ids[0],
  })));
  expect(JSON.stringify(events)).not.toContain('private');
});

it('recognizes a direct Flash request only when the model is in the registry', async () => {
  // The feature and telemetry can be reviewed and shipped independently.
  const registry: Record<string, { modelPattern: RegExp }> = MODEL_HUB_MATCHERS;
  const original = registry[hubId];
  try {
    registry[hubId] ??= { modelPattern: /seedance-2-6(?!\d)/i };
    const submit = (modelId: string) => reportSeedanceRequests([crypto.randomUUID()], modelId, undefined, 'studio', 'video', {});
    submit('doubao-seedance-2-6-flash');
    submit('doubao-seedance-2-60');
    await flushTrackingV2();
    expect(events.map(event => event.properties)).toMatchObject([
      { element: 'generate', option_value: 'seedance_2_6_direct', position: 1 },
    ]);
    expect(events[0].properties).not.toHaveProperty('template_id');
  } finally {
    if (!original) delete registry[hubId];
  }
});

it('honors opt-out and ignores unrelated model submissions', async () => {
  const ids = [crypto.randomUUID()];
  reportSeedanceRequests(ids, 'doubao-seedance-2-5', undefined, 'studio', 'video', {});
  configureTrackingV2(buildBrowserTrackingRuntimeConfig({ protocol: 'v2', posthogEnabled: false, allowlistEnabled: false, env: 'test', surface: 'cloud_web' }));
  reportSeedanceRequests(ids, 'doubao-seedance-2-6', { hubId, templateId, remixSource: 'card', promptEdited: false }, 'studio', 'video', {});
  await flushTrackingV2();
  expect(events).toHaveLength(0);
});

it('admits only bounded legacy remix attribution and rejects extra private fields', () => {
  const props = { modality: 'video', outcome: 'failure', reference_count: 0, new_version: false, hub_id: hubId, template_id: templateId, remix_source: 'card' };
  expect(validProperties(studioEvents, 'asset_generation_submit_result', props)).toBe(true);
  expect(validProperties(studioEvents, 'asset_generation_submit_result', { ...props, remix_source: 'https://example.org' })).toBe(false);
  expect(validProperties(studioEvents, 'asset_generation_submit_result', { ...props, prompt: 'private' })).toBe(false);
});
