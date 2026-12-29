// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { MediaGatewayProvider, useMediaGateway } from './MediaGatewayContext';
import { MotionTimelineMedia } from './MotionTimelineMedia';
import { usePlayerStore } from '../player/store/playerStore';
import { I18nProvider } from '../i18n/I18n';
import { generateAsset, invalidateGatewayCache, type GenerationJob, type Model } from './gatewayClient';
import { MediaGenerator, generationParameters } from './MediaGenerator';
import { generationOptions } from '../../../shared/generation-options';
import { ArtifactViewActive } from './ArtifactViewState';
import { Timeline } from '../player/components/Timeline';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
afterEach(() => { act(() => root?.unmount()); root = undefined; document.body.innerHTML = ''; usePlayerStore.getState().reset(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });
const model: Model = { id: 'codex:image-generation', provider: 'codex', modelId: 'image-generation', label: 'Codex Image', modality: 'image', source: 'builtin', mode: 'text-to-image' };
function Trigger() { const gateway = useMediaGateway(); return <button onClick={() => gateway?.openGenerator()}>Open generator</button>; }
function button(text: string) { const found = Array.from(document.querySelectorAll('button')).find(el => el.textContent === text); if (!found) throw new Error('Missing ' + text); return found; }
function type(selector: string, value: string) { const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!; Object.getOwnPropertyDescriptor(el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value')!.set!.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); }

it('reports file picker failures via the shared floating Toast', async () => {
  usePlayerStore.setState({ timelineProjectId: 'project' });
  const fileDrop = vi.fn().mockRejectedValue(new Error('This file format is not supported.'));
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<I18nProvider initialLocale="en"><MediaGatewayProvider>
    <MotionTimelineMedia projectId="project" compositionId="main" disabled={false} onFileDrop={fileDrop} />
  </MediaGatewayProvider></I18nProvider>));
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: [new File(['test'], 'invalid.png', { type: 'image/png' })] });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
  expect(fileDrop).toHaveBeenCalledOnce();
  expect(document.querySelector('.hf-toast-viewport [role="alert"]')?.textContent).toBe('This file format is not supported.');
});

it('hides the empty guide during generation, restores it on close, and removes it after placement until undo', async () => {
  usePlayerStore.setState({ timelineProjectId: 'project', timelineReady: true, duration: 6 });
  const job = { id: 'completed', projectId: 'project', state: 'completed', prompt: 'a forest', model,
    assets: [{ path: 'assets/generated/one.png', bytes: 1000, mimeType: 'image/png' }] } as GenerationJob;
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('models/capabilities')) return Response.json({ providers: [{ id: 'codex', available: true }], routes: {} });
    if (url.includes('/models?')) return Response.json({ models: [model], nextOffset: null });
    if (url.includes('project/status')) return Response.json({ projectId: 'project' });
    if (url.includes('/generations?')) return Response.json({ jobs: [job] });
    throw new Error('Unexpected request ' + url);
  }));
  const place = vi.fn(async () => { usePlayerStore.setState({ elements: [{ id: 'image', tag: 'img', src: job.assets[0].path, start: 0, duration: 3, track: 0 }] }); });
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root!.render(<I18nProvider initialLocale="en"><MediaGatewayProvider>
    <MotionTimelineMedia projectId="project" compositionId="main" disabled={false} onAssetDrop={place} />
    <Timeline onFileDrop={() => {}} />
  </MediaGatewayProvider></I18nProvider>));
  const guide = () => document.querySelector<HTMLElement>('[data-motion-empty-media]');
  const open = () => guide()!.querySelector<HTMLButtonElement>('.motion-media-primary')!.click();
  expect(guide()!.style.visibility).toBe('');
  const opener = guide()!.querySelector<HTMLButtonElement>('.motion-media-primary')!;
  vi.spyOn(opener, 'getBoundingClientRect').mockReturnValue(new DOMRect(800, 700, 80, 32));
  await act(async () => open());
  expect(guide()!.style.visibility).toBe('hidden');
  expect(guide()!.hasAttribute('inert')).toBe(true);
  const generator = document.querySelector<HTMLElement>('.motion-generator')!;
  expect(Number.parseFloat(generator.style.left)).toBeGreaterThan(12);
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Close media generator"]')!.click());
  expect(guide()!.style.visibility).toBe('');
  await act(async () => open());
  await act(async () => button('Place on timeline').click());
  expect(place).toHaveBeenCalledTimes(1);
  expect(guide()).toBeNull();
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Close media generator"]')!.click());
  expect(guide()).toBeNull();
  await act(async () => usePlayerStore.setState({ elements: [] }));
  expect(guide()!.style.visibility).toBe('');
});

it('generates for its own project while another project is globally active, then places at its selected range', async () => {
  vi.useFakeTimers(); usePlayerStore.setState({ timelineProjectId: 'native-project', rangeSelection: { t0: 2, t1: 7 } });
  const place = vi.fn().mockResolvedValue(undefined);
  const jobs: GenerationJob[] = []; let submitted: Record<string, unknown> | undefined;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('models/capabilities')) return Response.json({ providers: [{ id: 'codex', available: true }], agents: [], routes: {}, capabilities: [] });
    if (url.includes('/models?')) return Response.json({ models: [model], nextOffset: null });
    if (url.includes('project/status')) return Response.json({ projectId: url.includes('projectId=native-project') ? 'native-project' : 'workspace-project' });
    if ((url.endsWith('/generations') || url.endsWith('/models/generate')) && init?.method === 'POST') {
      submitted = JSON.parse(init.body as string);
      const job = { id: 'job-1', projectId: 'native-project', state: 'queued', prompt: 'a forest', model, modality: 'image', parameters: {}, createdAt: 1, updatedAt: 1, requestHash: 'hash', assets: [] } as GenerationJob;
      jobs.push(job); return Response.json({ job });
    }
    if (url.includes('/generations?')) return Response.json({ jobs });
    throw new Error('Unexpected request ' + url);
  }));
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  const render = (timeline: boolean) => <I18nProvider initialLocale="en"><MediaGatewayProvider><Trigger />{timeline && <MotionTimelineMedia projectId="native-project" compositionId="main" disabled={false} onAssetDrop={place} />}</MediaGatewayProvider></I18nProvider>;
  await act(async () => root!.render(render(true)));
  await act(async () => button('Open generator').click());
  await act(async () => type('textarea[aria-label="Describe your media"]', 'a forest'));
  await act(async () => button('Generate').click());
  expect(submitted).toMatchObject({ projectId: 'native-project', model: model.id, modality: 'image', parameters: { aspect_ratio: '16:9' }, usage: { compositionId: 'main' } });
  expect(String(submitted?.idempotencyKey)).toMatch(/-0$/);
  expect(document.body.textContent).not.toContain('Place on timeline');
  jobs[0] = { ...jobs[0], state: 'completed', assets: [{ path: 'assets/generated/one.png', bytes: 1000, mimeType: 'image/png' }, { path: 'assets/generated/two.png', bytes: 1000, mimeType: 'image/png' }] };
  await act(async () => { await vi.advanceTimersByTimeAsync(1600); });
  await act(async () => button('Place on timeline').click());
  expect(place).toHaveBeenCalledWith('assets/generated/one.png', { start: 2, track: 0 }, 5, true);
  await act(async () => root!.render(render(false)));
  await act(async () => button('Place on timeline').click());
  expect(place).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).toContain('Could not place the asset on the timeline.');
});

it('edits a reference with a supported model, preserves placement and applies only the explicitly chosen result', async () => {
  usePlayerStore.setState({ timelineProjectId: 'native' });
  vi.useFakeTimers(); const replace = vi.fn().mockResolvedValue(undefined); const place = vi.fn();
  const reference = { key: 'image', elementId: 'image', path: 'assets/original.png', src: 'assets/original.png', modality: 'image' as const, label: 'Forest' };
  let submitted: Record<string, unknown> | undefined;
  const jobs: GenerationJob[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('models/capabilities')) return Response.json({ providers: [{ id: 'codex', available: true }, { id: 'fal', available: true }], routes: { image: 'fal:flux' } });
    if (url.includes('/models?')) return Response.json({ models: [{ ...model, supportsImageReference: true }, { ...model, id: 'fal:flux', provider: 'fal', label: 'Flux' }], nextOffset: null });
    if (url.includes('project/status')) return Response.json({ projectId: 'native' });
    if ((url.endsWith('/generations') || url.endsWith('/models/generate')) && init?.method === 'POST') {
      submitted = JSON.parse(init.body as string);
      const job = { id: 'edited-image', projectId: 'native', state: 'completed', model, prompt: 'golden sunset', reference: { path: reference.path, sha256: 'test', mimeType: 'image/png', bytes: 20 }, assets: [{ path: 'assets/generated/sunset.png', mimeType: 'image/png', bytes: 20 }] } as GenerationJob;
      jobs.push(job); return Response.json({ job });
    }
    if (url.includes('/generations?')) return Response.json({ jobs });
    throw new Error(url);
  }));
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root!.render(<I18nProvider initialLocale="en"><MediaGenerator request={{ id: 'edit', intent: 'edit', selection: reference, prompt: 'golden sunset', placement: { start: 2, duration: 6, track: 1 }, target: { projectId: 'native', compositionId: 'main', place, replace, currentPlacement: () => ({ start: 2, duration: 6, track: 1 }), importFiles: async () => {} } }} onClose={() => {}} onSettings={() => {}} /></I18nProvider>));
  const modelTrigger = document.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!;
  await act(async () => modelTrigger.click());
  expect([...document.querySelectorAll('[role="option"]')].map(node => node.textContent).join(' ')).not.toContain('Flux');
  await act(async () => modelTrigger.click());
  expect(document.querySelector('input[type="number"]')?.hasAttribute('disabled')).toBe(true);
  await act(async () => button('Generate').click());
  expect(submitted).toMatchObject({ referenceAsset: 'assets/original.png', model: model.id, usage: { compositionId: 'main', elementId: 'image', property: 'src' } });
  expect(place).not.toHaveBeenCalled(); expect(replace).not.toHaveBeenCalled();
  await act(async () => button('Replace selected image').click());
  expect(replace).toHaveBeenCalledExactlyOnceWith('assets/generated/sunset.png', reference);
  expect(place).not.toHaveBeenCalled(); expect(document.body.textContent).toContain('Replaced · undo in timeline');
});

it('hides generation controls with the owning Viewer without losing the unsent prompt or submitting a request', async () => {
  const fetcher = vi.fn(async (url: string) => {
    if (url.includes('models/capabilities')) return Response.json({ providers: [{ id: 'codex', available: true }], routes: {} });
    if (url.includes('/models?')) return Response.json({ models: [model], nextOffset: null });
    if (url.endsWith('project/status')) return Response.json({ projectId: 'project' });
    if (url.includes('/generations?')) return Response.json({ jobs: [] });
    throw new Error('Unexpected request ' + url);
  });
  vi.stubGlobal('fetch', fetcher);
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  const renderActive = async (active: boolean) => act(async () => root!.render(<I18nProvider initialLocale="en"><ArtifactViewActive.Provider value={active}><MediaGatewayProvider><Trigger /></MediaGatewayProvider></ArtifactViewActive.Provider></I18nProvider>));
  await renderActive(true); await act(async () => button('Open generator').click());
  await act(async () => type('textarea[aria-label="Describe your media"]', 'keep this draft'));
  const generator = document.querySelector('.motion-generator')!;
  await renderActive(false);
  expect(generator.closest('[hidden][inert]')).not.toBeNull();
  await renderActive(true);
  expect(generator.closest('[hidden]')).toBeNull();
  expect(document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Describe your media"]')!.value).toBe('keep this draft');
  expect(fetcher.mock.calls.every(([url]) => !url.endsWith('/generations'))).toBe(true);
});

it('fills displayed video defaults for OpenDesign and Account models in MediaGenerator while preserving manual edits, saved defaults, and auto duration (-1)', async () => {
  invalidateGatewayCache();
  const makeVideo = (provider: 'opendesign' | 'account', modelId: string, label: string, nativeOptions: Record<string, unknown>, defaults?: Record<string, unknown>): Model => {
    const base: Model = {
      id: `${provider}:${modelId}`,
      provider,
      modelId,
      label,
      modality: 'video',
      mode: 'text-to-video',
      source: 'live',
      nativeOptions,
      ...(defaults ? { defaults } : {}),
    };
    return { ...base, generationOptions: generationOptions(base) };
  };

  const happywan = makeVideo('opendesign', 'happywan', 'HappyWan', {
    supports_auto_duration: true,
    durations: [5, -1, 2, 3, 4, ...Array.from({ length: 40 }, (_, i) => i + 6)],
    resolutions: ['720p', '480p', '1080p'],
    ratios: ['16:9', '9:16', '1:1'],
  });
  const seedance26 = makeVideo('account', 'doubao-seedance-2-6-261215', 'Seedance 2.6', {
    ratios: ['16:9', '9:16', 'adaptive'],
    resolutions: ['720p', '1080p', '4K'],
    durations: { default: 5, values: Array.from({ length: 27 }, (_, i) => i + 4) },
    supports_auto_duration: false,
  });
  const happywanSaved = makeVideo('opendesign', 'happywan', 'HappyWan', happywan.nativeOptions!, {
    ratio: '9:16',
    duration: 8,
    resolution: '1080p',
  });
  const flaggedAdaptive = makeVideo('opendesign', 'doubao-seedance-2-6-flash-261215', 'Seedance 2.6 Flash', {
    first_frame_requires_adaptive_ratio: true,
    ratios: ['16:9', '9:16', 'adaptive'],
    resolutions: ['720p', '1080p'],
    durations: [5, 10],
  });

  // Direct helper coverage: OpenDesign & Account defaults, explicit unsupported duration rejection (no silent substitution), user overrides, auto duration -1, and first-frame adaptive ratio.
  expect(generationParameters(happywan, '16:9', 5, {})).toEqual({
    ratio: '16:9',
    duration: 5,
    resolution: '720p',
  });
  expect(() => generationParameters(seedance26, '16:9', 3, {})).toThrow(/Invalid Duration/);
  const only5s = makeVideo('opendesign', 'only-5s-video', 'Only 5s Video', {
    ratios: ['16:9'],
    resolutions: ['720p'],
    durations: [5],
  });
  expect(() => generationParameters(only5s, '16:9', 6, {})).toThrow(/Invalid Duration/);
  expect(generationParameters(seedance26, '9:16', 10, {})).toEqual({
    ratio: '9:16',
    duration: 10,
    resolution: '720p',
    generate_audio: true,
  });
  expect(generationParameters(happywan, '16:9', 5, { duration: -1, videos: [{ asset_id: 'vid_ref_1' }] })).toEqual({
    duration: -1,
    videos: [{ asset_id: 'vid_ref_1' }],
    ratio: '16:9',
    resolution: '720p',
  });
  expect(generationParameters(flaggedAdaptive, '16:9', 5, { images: [{ asset_id: 'img_1', role: 'first_frame' }] })).toEqual({
    images: [{ asset_id: 'img_1', role: 'first_frame' }],
    duration: 5,
    resolution: '720p',
  });

  // End-to-end Timeline/MediaGenerator WYSIWYS: displayed controls match submitted JSON for saved model.defaults, constrained 5s-only model, and retry button.
  usePlayerStore.setState({ timelineProjectId: 'native-project', rangeSelection: { t0: 0, t1: 3 } });
  const submittedPayloads: Record<string, unknown>[] = [];
  const failedPreFixJob: GenerationJob = {
    id: 'failed-pre-fix-1',
    projectId: 'native-project',
    state: 'failed',
    error: 'Your OpenDesign balance is too low for this request.',
    errorCode: 'insufficient_balance',
    prompt: 'Retry me with defaults',
    model: { id: happywan.id, provider: 'opendesign', modelId: 'happywan', label: 'HappyWan', modality: 'video', mode: 'text-to-video', source: 'live' },
    modality: 'video',
    parameters: {},
    createdAt: 1,
    updatedAt: 2,
    requestHash: 'old-hash',
    assets: [],
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('models/capabilities')) {
      return Response.json({
        providers: [
          { id: 'opendesign', available: true },
          { id: 'account', available: true },
        ],
        agents: [],
        routes: { video: happywanSaved.id },
        capabilities: [],
      });
    }
    if (url.includes('/models?')) return Response.json({ models: [happywanSaved, seedance26, only5s], nextOffset: null });
    if (url.includes('project/status')) return Response.json({ projectId: 'native-project' });
    if (url.endsWith('/models/generate') && init?.method === 'POST') {
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      submittedPayloads.push(body);
      return Response.json({
        job: {
          id: `job-${submittedPayloads.length}`,
          projectId: 'native-project',
          state: 'queued',
          prompt: String(body.prompt ?? ''),
          model: body.model === only5s.id ? only5s : body.model === seedance26.id ? seedance26 : happywanSaved,
          modality: 'video',
          parameters: (body.parameters as Record<string, unknown>) ?? {},
          createdAt: 10,
          updatedAt: 10,
          requestHash: 'hash',
          assets: [],
        } as GenerationJob,
      });
    }
    if (url.includes('/generations?')) return Response.json({ jobs: [failedPreFixJob] });
    throw new Error('Unexpected request ' + url);
  }));

  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<I18nProvider initialLocale="en"><MediaGatewayProvider>
    <MotionTimelineMedia projectId="native-project" compositionId="main" disabled={false} />
  </MediaGatewayProvider></I18nProvider>));
  await act(async () => button('Generate media').click());
  await act(async () => button('Video').click());

  // 1) Saved model.defaults (9:16 / 8s / 1080p) must be visibly shown in the Shape & Duration controls AND submitted identically.
  const shapeSelect = () => document.querySelector<HTMLSelectElement>('select[aria-label="Shape"]')
    ?? [...document.querySelectorAll<HTMLLabelElement>('.motion-generator label')].find(l => l.textContent?.includes('Shape'))!.querySelector('select')!;
  const durationControl = () => [...document.querySelectorAll<HTMLLabelElement>('.motion-generator label')].find(l => l.textContent?.includes('Duration'))!.querySelector<HTMLInputElement | HTMLSelectElement>('input, select')!;
  expect(shapeSelect().value).toBe('9:16');
  expect(durationControl().value).toBe('8');
  await act(async () => type('textarea[aria-label="Describe your media"]', 'Coastal drone shot'));
  await act(async () => button('Generate').click());
  expect(submittedPayloads[0]).toMatchObject({
    modality: 'video',
    model: happywanSaved.id,
    parameters: {
      ratio: '9:16',
      duration: 8,
      resolution: '1080p',
    },
  });

  // 2) Switching to a 5s-only model constrains the displayed Duration control to 5 and submits 5 (never shows 6s while submitting 5s).
  const modelTrigger = document.querySelector<HTMLButtonElement>('button[aria-label="Generation model"]')!;
  await act(async () => modelTrigger.click());
  const only5sOption = [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')].find(el => el.textContent?.includes(only5s.label))!;
  await act(async () => only5sOption.click());
  expect(shapeSelect().value).toBe('16:9');
  expect(durationControl().value).toBe('5');
  await act(async () => button('Generate').click());
  expect(submittedPayloads[1]).toMatchObject({
    modality: 'video',
    model: only5s.id,
    parameters: {
      ratio: '16:9',
      duration: 5,
      resolution: '720p',
    },
  });

  // Inline failure-card Top up credits button is retired; MediaGenerator failures rely on blocking MonetizationGateModal.
  expect(document.querySelector('[data-monetization-gate]')).toBeNull();

  // 3) Direct gatewayClient.generateAsset call omitting video defaults fills missing displayed defaults from catalog.
  await generateAsset({
    modality: 'video',
    model: seedance26.id,
    prompt: 'Direct gateway submit',
    projectId: 'native-project',
    parameters: {},
  });
  expect(submittedPayloads[2]).toMatchObject({
    modality: 'video',
    model: seedance26.id,
    parameters: {
      ratio: '16:9',
      duration: 5,
      resolution: '720p',
      generate_audio: true,
    },
  });
});

it('propagates workspace-switch AbortError, allows model-less auto-route, and guards non-Abort catalog failure in gatewayClient.generateAsset', async () => {
  const { setPrivateSwrIdentity } = await import('./swrCache');
  invalidateGatewayCache();
  setPrivateSwrIdentity({ userId: 'u1', workspaceId: 'ws-1' });
  let postCount = 0;

  try {
    // 1) Workspace switch during catalog hydration must reject with AbortError and NEVER issue POST /models/generate.
    let releaseCatalog!: (response: Response) => void;
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/models/generate') && init?.method === 'POST') {
        postCount++;
        return Promise.resolve(Response.json({ job: { id: 'unexpected-post' } }));
      }
      if (url.includes('models/capabilities')) {
        return new Promise<Response>(resolve => { releaseCatalog = resolve; });
      }
      if (url.includes('/models?')) return Promise.resolve(Response.json({ models: [], nextOffset: null }));
      if (url.includes('capabilities?action=catalog')) return Promise.resolve(Response.json({ capabilities: [] }));
      throw new Error('Unexpected request ' + url);
    }));
    const pending = generateAsset({
      modality: 'video',
      model: 'opendesign:happywan',
      prompt: 'Abort on workspace switch',
      parameters: {},
    });
    await Promise.resolve();
    setPrivateSwrIdentity({ userId: 'u2', workspaceId: 'ws-2' });
    releaseCatalog(Response.json({ providers: [], routes: {} }));
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(postCount).toBe(0);

    // 2) Legitimate model-less auto-route passes straight through even when catalog fetch fails.
    const autoRoutePayloads: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/models/generate') && init?.method === 'POST') {
        postCount++;
        const body = JSON.parse(init.body as string) as Record<string, unknown>;
        autoRoutePayloads.push(body);
        return Response.json({ job: { id: `job-${postCount}` } });
      }
      return new Response(JSON.stringify({ error: 'Catalog temporarily unavailable' }), { status: 503 });
    }));
    await generateAsset({
      modality: 'video',
      prompt: 'Auto routed video',
      parameters: {},
    });
    expect(autoRoutePayloads).toHaveLength(1);
    expect(autoRoutePayloads[0]).toEqual({
      modality: 'video',
      prompt: 'Auto routed video',
      parameters: {},
    });

    // 3) Non-Abort catalog failure (503) rejects incomplete explicit-model video requests instead of silently sending broken params,
    //    while still allowing requests that already carry complete explicit video parameters.
    const postsBeforeIncomplete = postCount;
    await expect(generateAsset({
      modality: 'video',
      model: 'opendesign:happywan',
      prompt: 'Missing defaults during outage',
      parameters: {},
    })).rejects.toThrow(/Catalog temporarily unavailable/);
    expect(postCount).toBe(postsBeforeIncomplete);

    await generateAsset({
      modality: 'video',
      model: 'opendesign:happywan',
      prompt: 'Complete explicit params during outage',
      parameters: { duration: 5, resolution: '720p', ratio: '16:9' },
    });
    expect(postCount).toBe(postsBeforeIncomplete + 1);
    expect(autoRoutePayloads[1]).toMatchObject({
      model: 'opendesign:happywan',
      parameters: { duration: 5, resolution: '720p', ratio: '16:9' },
    });

    // 4) Catalog HTTP 200 missing target model still rejects incomplete explicit-model video requests,
    //    while allowing complete explicit parameters and model-less auto-routes.
    invalidateGatewayCache();
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/models/generate') && init?.method === 'POST') {
        postCount++;
        const body = JSON.parse(init.body as string) as Record<string, unknown>;
        autoRoutePayloads.push(body);
        return Response.json({ job: { id: `job-${postCount}` } });
      }
      if (url.includes('models/capabilities')) return Response.json({ providers: [{ id: 'opendesign', available: true }], routes: {} });
      if (url.includes('/models?')) return Response.json({ models: [{ id: 'opendesign:other-video', provider: 'opendesign', modelId: 'other-video', label: 'Other', modality: 'video', mode: 'text-to-video', source: 'live' }], nextOffset: null });
      if (url.includes('capabilities?action=catalog')) return Response.json({ capabilities: [] });
      throw new Error('Unexpected request ' + url);
    }));
    const postsBeforeMiss = postCount;
    await expect(generateAsset({
      modality: 'video',
      model: 'opendesign:happywan',
      prompt: 'Missing target model in 200 catalog',
      parameters: {},
    })).rejects.toThrow(/metadata is unavailable/);
    expect(postCount).toBe(postsBeforeMiss);

    await generateAsset({
      modality: 'video',
      model: 'opendesign:happywan',
      prompt: 'Complete params despite 200 catalog miss',
      parameters: { duration: 5, resolution: '720p', ratio: '16:9' },
    });
    expect(postCount).toBe(postsBeforeMiss + 1);

    await generateAsset({
      modality: 'video',
      prompt: 'Model-less auto-route with 200 catalog',
      parameters: {},
    });
    expect(postCount).toBe(postsBeforeMiss + 2);

    // 5) Workspace switch during the catalog-failure catch's dynamic import await must abort and never POST.
    invalidateGatewayCache();
    setPrivateSwrIdentity({ userId: 'u3', workspaceId: 'ws-3' });
    let switchedDuringCatchImport = false;
    const catalogOutageError = new Error('Catalog outage during fallback');
    Object.defineProperty(catalogOutageError, 'name', {
      get() {
        const caller = new Error().stack?.split('\n')[2] ?? '';
        if (!switchedDuringCatchImport && caller.includes('generateAsset')) {
          switchedDuringCatchImport = true;
          queueMicrotask(() => setPrivateSwrIdentity({ userId: 'u4', workspaceId: 'ws-4' }));
        }
        return 'Error';
      },
    });
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/models/generate') && init?.method === 'POST') {
        postCount++;
        return Response.json({ job: { id: `unexpected-${postCount}` } });
      }
      if (url.includes('models/capabilities')) throw catalogOutageError;
      if (url.includes('/models?')) return Response.json({ models: [], nextOffset: null });
      if (url.includes('capabilities?action=catalog')) return Response.json({ capabilities: [] });
      throw new Error('Unexpected request ' + url);
    }));
    const postsBeforeCatchSwitch = postCount;
    await expect(generateAsset({
      modality: 'video',
      model: 'opendesign:happywan',
      prompt: 'Complete params switched during catch import',
      parameters: { duration: 5, resolution: '720p', ratio: '16:9' },
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(switchedDuringCatchImport).toBe(true);
    expect(postCount).toBe(postsBeforeCatchSwitch);

    // 6) Workspace switch during cache-hit dynamic import in generateAsset must also abort with zero POST.
    const { saveCachedGateway, getGatewayCacheGeneration, getGatewayAuthScope } = await import('./gatewayCache');
    const { setClientCacheOverrideForTest } = await import('../utils/clientCacheMode');
    setClientCacheOverrideForTest(true);
    try {
      setPrivateSwrIdentity({ userId: 'u5', workspaceId: 'ws-5' });
      const cachedHappywan: Model = {
        id: 'opendesign:happywan',
        provider: 'opendesign',
        modelId: 'happywan',
        label: 'HappyWan',
        modality: 'video',
        mode: 'text-to-video',
        source: 'live',
        nativeOptions: {
          durations: { values: [5, 10], default: 5 },
          resolutions: { values: ['720p', '1080p'], default: '720p' },
          ratios: { values: ['16:9', '9:16'], default: '16:9' },
        },
      };
      saveCachedGateway(
        { status: { providers: [{ id: 'opendesign', available: true }], agents: [], routes: { video: cachedHappywan.id }, capabilities: [] }, models: [cachedHappywan] },
        getGatewayCacheGeneration(),
        getGatewayAuthScope(),
      );
      const postsBeforeCacheHitSwitch = postCount;
      const cacheHitPending = generateAsset({
        modality: 'video',
        model: cachedHappywan.id,
        prompt: 'Cache hit switched during dynamic import',
        parameters: {},
      });
      setPrivateSwrIdentity({ userId: 'u6', workspaceId: 'ws-6' });
      await expect(cacheHitPending).rejects.toMatchObject({ name: 'AbortError' });
      expect(postCount).toBe(postsBeforeCacheHitSwitch);
    } finally {
      setClientCacheOverrideForTest(null);
      invalidateGatewayCache();
    }
  } finally {
    setPrivateSwrIdentity(null);
    invalidateGatewayCache();
  }
});

it('handles saved model.defaults.duration=-1, reflects Advanced JSON overrides in controls/footer/timeline, and aborts remaining batch POSTs on workspace switch', async () => {
  const { setPrivateSwrIdentity } = await import('./swrCache');
  invalidateGatewayCache();
  setPrivateSwrIdentity({ userId: 'u1', workspaceId: 'ws-1' });
  const autoDefaultBase: Model = {
    id: 'opendesign:happywan',
    provider: 'opendesign',
    modelId: 'happywan',
    label: 'HappyWan',
    modality: 'video',
    mode: 'text-to-video',
    source: 'live',
    defaults: { duration: -1 },
    nativeOptions: {
      supports_auto_duration: true,
      durations: [5, -1, 2, 3, 4, 6, 7, 8, 9, 10],
      resolutions: ['720p', '1080p'],
      ratios: ['16:9', '9:16'],
    },
  };
  const autoDefaultModel: Model = { ...autoDefaultBase, generationOptions: generationOptions(autoDefaultBase) };

  usePlayerStore.setState({ timelineProjectId: 'native-project', rangeSelection: { t0: 0, t1: 3 } });
  const submittedPayloads: Record<string, unknown>[] = [];
  let holdNextPost: ((response: Response) => void) | undefined;
  let holdBatch = false;

  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('models/capabilities')) {
      return Response.json({ providers: [{ id: 'opendesign', available: true }], agents: [], routes: { video: autoDefaultModel.id }, capabilities: [] });
    }
    if (url.includes('/models?')) return Response.json({ models: [autoDefaultModel], nextOffset: null });
    if (url.includes('project/status')) return Response.json({ projectId: 'native-project' });
    if (url.endsWith('/models/generate') && init?.method === 'POST') {
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      submittedPayloads.push(body);
      const makeRes = () => Response.json({
        job: {
          id: `job-${submittedPayloads.length}`,
          projectId: 'native-project',
          state: 'queued',
          prompt: String(body.prompt ?? ''),
          model: autoDefaultModel,
          modality: 'video',
          parameters: (body.parameters as Record<string, unknown>) ?? {},
          createdAt: 1,
          updatedAt: 1,
          requestHash: 'hash',
          assets: [],
        } as GenerationJob,
      });
      if (holdBatch) {
        holdBatch = false;
        return new Promise<Response>(resolve => { holdNextPost = resolve; });
      }
      return makeRes();
    }
    if (url.includes('/generations?')) return Response.json({ jobs: [] });
    throw new Error('Unexpected request ' + url);
  }));

  try {
    const host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(<I18nProvider initialLocale="en"><MediaGatewayProvider>
      <MotionTimelineMedia projectId="native-project" compositionId="main" disabled={false} />
    </MediaGatewayProvider></I18nProvider>));
    await act(async () => button('Generate media').click());
    await act(async () => button('Video').click());

    const shapeSelect = () => [...document.querySelectorAll<HTMLLabelElement>('.motion-generator label')].find(l => l.textContent?.includes('Shape'))!.querySelector('select')!;
    const durationControl = () => [...document.querySelectorAll<HTMLLabelElement>('.motion-generator label')].find(l => l.textContent?.includes('Duration'))!.querySelector<HTMLInputElement | HTMLSelectElement>('input, select')!;
    const countSelect = () => [...document.querySelectorAll<HTMLLabelElement>('.motion-generator label')].find(l => l.textContent?.includes('How many'))!.querySelector('select')!;
    const footerText = () => document.querySelector('.motion-generator footer')?.textContent ?? '';

    // 1) Saved model.defaults.duration=-1 falls back to valid positive duration (5s) without blocking submission.
    expect(durationControl().value).toBe('5');
    expect(footerText()).toContain('0.0–5.0s');
    await act(async () => type('textarea[aria-label="Describe your media"]', 'Ocean breeze'));
    await act(async () => button('Generate').click());
    expect(document.querySelector('.motion-media-error')).toBeNull();
    expect(submittedPayloads[0]).toMatchObject({
      parameters: { ratio: '16:9', duration: 5, resolution: '720p' },
    });

    // 2) Advanced JSON overriding ratio & duration keeps controls, footer, timeline rangeSelection, and submitted JSON strictly in sync,
    //    and disables overridden controls with a clear tooltip without mutating user JSON.
    await act(async () => type('textarea[aria-label="Advanced parameters (JSON)"]', '{"ratio":"9:16","duration":10}'));
    expect(shapeSelect().value).toBe('9:16');
    expect(shapeSelect().disabled).toBe(true);
    expect(shapeSelect().title).toBe('Overridden by advanced parameters (JSON)');
    expect(durationControl().value).toBe('10');
    expect(durationControl().disabled).toBe(true);
    expect(durationControl().title).toBe('Overridden by advanced parameters (JSON)');
    expect(footerText()).toContain('0.0–10.0s');
    expect(usePlayerStore.getState().rangeSelection).toEqual({ t0: 0, t1: 10 });
    await act(async () => button('Generate').click());
    expect(submittedPayloads[1]).toMatchObject({
      parameters: { ratio: '9:16', duration: 10, resolution: '720p' },
    });

    // 3) Reference video with duration=-1 in Advanced JSON still submits duration=-1 without failing the positive placement guard.
    await act(async () => type('textarea[aria-label="Advanced parameters (JSON)"]', '{"duration":-1,"videos":[{"asset_id":"vid_ref_1"}]}'));
    expect(shapeSelect().disabled).toBe(false);
    expect(durationControl().disabled).toBe(false);
    await act(async () => button('Generate').click());
    expect(submittedPayloads[2]).toMatchObject({
      parameters: { duration: -1, videos: [{ asset_id: 'vid_ref_1' }], ratio: '16:9', resolution: '720p' },
    });

    // 4) Switching workspace mid-batch aborts remaining batch POSTs.
    await act(async () => type('textarea[aria-label="Advanced parameters (JSON)"]', '{}'));
    expect(shapeSelect().disabled).toBe(false);
    expect(shapeSelect().title).toBe('');
    expect(durationControl().disabled).toBe(false);
    expect(durationControl().title).toBe('');
    await act(async () => {
      countSelect().value = '2';
      countSelect().dispatchEvent(new Event('change', { bubbles: true }));
    });
    const postsBeforeBatch = submittedPayloads.length;
    holdBatch = true;
    await act(async () => { button('Generate').click(); await Promise.resolve(); });
    expect(submittedPayloads.length).toBe(postsBeforeBatch + 1);
    setPrivateSwrIdentity({ userId: 'u2', workspaceId: 'ws-2' });
    await act(async () => {
      holdNextPost!(Response.json({
        job: { id: 'job-batch-0', projectId: 'native-project', state: 'queued', prompt: 'Ocean breeze', model: autoDefaultModel, modality: 'video', parameters: { ratio: '16:9', duration: 5, resolution: '720p' }, createdAt: 1, updatedAt: 1, requestHash: 'h', assets: [] },
      }));
      await Promise.resolve();
    });
    expect(submittedPayloads.length).toBe(postsBeforeBatch + 1);
  } finally {
    setPrivateSwrIdentity(null);
    invalidateGatewayCache();
  }
});

it('MediaGenerator keeps non-video timeline placement independent from Advanced JSON duration', async () => {
  invalidateGatewayCache();
  const musicModel: Model = {
    id: 'opendesign:elevenlabs-music',
    provider: 'opendesign',
    modelId: 'elevenlabs-music',
    label: 'ElevenLabs Music',
    modality: 'audio',
    mode: 'text-to-music',
    supportsImageReference: false,
  };
  usePlayerStore.setState({ timelineProjectId: 'native-project', rangeSelection: { t0: 0, t1: 3 } });
  const submittedPayloads: Record<string, unknown>[] = [];
  const placedCalls: { path: string; placement: { start: number; duration: number; track?: number } }[] = [];

  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.includes('models/capabilities')) {
      return Response.json({ providers: [{ id: 'opendesign', available: true }], agents: [], routes: { audio: musicModel.id }, capabilities: [] });
    }
    if (url.includes('/models?')) return Response.json({ models: [musicModel], nextOffset: null });
    if (url.includes('project/status')) return Response.json({ projectId: 'native-project' });
    if (url.endsWith('/models/generate') && init?.method === 'POST') {
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      submittedPayloads.push(body);
      return Response.json({
        job: {
          id: 'job-music-1',
          projectId: 'native-project',
          state: 'completed',
          prompt: String(body.prompt ?? ''),
          model: musicModel,
          modality: 'audio',
          parameters: (body.parameters as Record<string, unknown>) ?? {},
          createdAt: 1,
          updatedAt: 2,
          requestHash: 'hash',
          assets: [{ path: 'assets/music-1.mp3', mimeType: 'audio/mpeg', available: true }],
        } as GenerationJob,
      });
    }
    if (url.includes('/generations?')) return Response.json({ jobs: [] });
    throw new Error('Unexpected request ' + url);
  }));

  function MusicHarness() {
    const gateway = useMediaGateway();
    return <button type="button" onClick={() => gateway?.openGenerator({
      modality: 'audio',
      placement: { start: 0, duration: 3, track: 1 },
      target: {
        projectId: 'native-project',
        compositionId: 'main',
        place: async (path, placement) => { placedCalls.push({ path, placement }); },
      },
    })}>Open music generator</button>;
  }

  try {
    const host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(<I18nProvider initialLocale="en"><MediaGatewayProvider>
      <MusicHarness />
    </MediaGatewayProvider></I18nProvider>));
    await act(async () => button('Open music generator').click());

    const durationControl = () => [...document.querySelectorAll<HTMLLabelElement>('.motion-generator label')].find(l => l.textContent?.includes('Duration'))!.querySelector<HTMLInputElement>('input')!;
    const footerText = () => document.querySelector('.motion-generator footer')?.textContent ?? '';

    await act(async () => type('textarea[aria-label="Describe your media"]', 'Ambient synth pad'));
    await act(async () => type('textarea[aria-label="Advanced parameters (JSON)"]', '{"duration":60}'));

    expect(durationControl().value).toBe('3');
    expect(durationControl().disabled).toBe(false);
    expect(durationControl().title).toBe('');
    expect(footerText()).toContain('0.0–3.0s');
    expect(usePlayerStore.getState().rangeSelection).toEqual({ t0: 0, t1: 3 });

    await act(async () => button('Generate').click());
    expect(submittedPayloads[0]).toMatchObject({
      modality: 'audio',
      model: musicModel.id,
      parameters: { duration: 60 },
    });

    await act(async () => button('Place on timeline').click());
    expect(placedCalls).toEqual([{ path: 'assets/music-1.mp3', placement: { start: 0, duration: 3, track: 1 } }]);
  } finally {
    invalidateGatewayCache();
  }
});
