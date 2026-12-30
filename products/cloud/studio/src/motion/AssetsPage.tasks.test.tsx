// @vitest-environment happy-dom
// @vitest-environment-options {"url":"https://apps.open-design.ai/"}
import { simulateBrowserEvent } from '../utils/motionLaneTestUtils';
import { act, type ComponentProps, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { AssetsPage, preloadAssetsPageSubsurfaces } from './AssetsPage';
import { mediaEditorDestination } from './studioDestinations';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import type { AssetComposer } from './AssetComposer';
import { assetRequest } from './assetClient';
import { gatewayRequest, loadGateway } from './gatewayClient';
import type { LibraryAsset } from '../../../shared/asset-library';
import type { GenerationJob } from '../../../shared/gateway';
import type { AssetChatSummary } from './assetTasks';

vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ t: (text: string, values?: { count: number }) => text.replace('{count}', String(values?.count)), formatDate: () => 'Nov 15' }) }));
vi.mock('./ResizablePane', () => ({ ResizablePane: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock('./assetClient', () => ({ assetRequest: vi.fn(), uploadLibraryAsset: vi.fn() }));
vi.mock('./gatewayClient', () => ({ gatewayRequest: vi.fn(), loadGateway: vi.fn() }));
vi.mock('./game/gameCatalogRuntime', async importOriginal => {
  const actual = await importOriginal<typeof import('./game/gameCatalogRuntime')>();
  return { ...actual, gameApi: { ...actual.gameApi, catalog: async () => ({ games: [] }) } };
});
vi.mock('./AssetComposer', () => ({ AssetComposer: (props: ComponentProps<typeof AssetComposer>) => {
  composer = props;
  return <aside data-testid="composer"><span>{props.mode}:{props.taskIds[props.mode]}</span>
    <button onClick={() => props.onCreated(submitted)}>Submit fixture task</button>
    <button onClick={props.onClose}>Close creator</button>
  </aside>;
} }));

const asset: LibraryAsset = { id: 'picture', name: 'Selected picture', modality: 'image', createdAt: 1, updatedAt: 2, currentVersionId: 'v2', versions: ['v1', 'v2'].map((id, index) => ({ id, createdAt: index + 1, source: 'upload', filename: id + '.png', mimeType: 'image/png', bytes: 1024, sha256: id, references: [] })) };
function job(id = 'edit', updatedAt = 20, state: GenerationJob['state'] = 'running'): GenerationJob {
  return { id, state, modality: 'image', prompt: 'Add a warm glow', model: { id: 'codex:image', provider: 'codex', modelId: 'image', label: 'Codex Image', modality: 'image', source: 'builtin', mode: 'text-to-image' }, parameters: { quality: 'high' }, requestHash: '', createdAt: 10, updatedAt, assets: [], library: { assetId: asset.id, parentVersionId: 'v1', references: [{ assetId: asset.id, versionId: 'v1' }] } };
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; }
let root: Root, container: HTMLDivElement, composer: ComponentProps<typeof AssetComposer>, submitted: GenerationJob;
let jobs: GenerationJob[], chats: AssetChatSummary[], offline: boolean;
let delayedJobs: ReturnType<typeof deferred<{ jobs: GenerationJob[] }>> | undefined;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => preloadAssetsPageSubsurfaces());
beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks(); jobs = []; chats = []; offline = false; delayedJobs = undefined; submitted = job();
  // Keep page and billing CTA telemetry inside the DOM test.
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}'));
  vi.mocked(assetRequest).mockImplementation(async args => {
    if (args.action === 'jobs') {
      if (delayedJobs) { const pending = delayedJobs; delayedJobs = undefined; return pending.promise; }
      if (offline) throw new Error('offline');
      return { jobs: structuredClone(jobs) };
    }
    if (args.action === 'list') return { assets: [structuredClone(asset)], total: 1, nextOffset: null };
    if (args.action === 'get') return { asset: structuredClone(asset) };
    if (args.action === 'resume') return { job: { ...jobs.find(job => job.id === args.jobId), state: 'queued', phase: 'resuming', updatedAt: 50 } };
    if (args.action === 'retry_save') return { job: { ...structuredClone(jobs.find(job => job.id === args.jobId)!), state: 'queued', phase: 'saving', updatedAt: 50 } };
    throw new Error(`Unexpected action ${args.action}`);
  });
  vi.mocked(gatewayRequest).mockImplementation(async () => ({ conversations: structuredClone(chats) }));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.useRealTimers(); });
async function flush() { await act(async () => { await vi.advanceTimersByTimeAsync(0); }); }
async function render() { await act(async () => root.render(<AssetsPage active />)); await flush(); }
async function click(name: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent === name || node.getAttribute('aria-label') === name);
  expect(button, name).toBeDefined(); await act(async () => button!.click()); await flush();
}
async function tick() { await act(async () => { await vi.advanceTimersByTimeAsync(2500); }); await flush(); }
const trigger = () => container.querySelector<HTMLButtonElement>('[aria-label="View tasks"]')!;
const preview = () => container.querySelector('.om-asset-viewer img')?.getAttribute('src');
async function selectTask(title: string) {
  await click('View tasks');
  const row = [...document.querySelectorAll<HTMLButtonElement>('.om-task-item')].find(node => node.textContent?.includes(title));
  expect(row).toBeDefined(); await act(async () => row!.click()); await flush();
}

it('keeps the Design route while editing a selected asset with the library form', async () => {
  const destination = mediaEditorDestination('text-to-image');
  await act(async () => root.render(<AssetsPage active routeId="picture" onAssetRoute={vi.fn()} studio={{
    destination, initialTab: 'library', remember: vi.fn(), chooseModel: vi.fn(),
    catalog: { catalog: undefined, failed: false, retry: vi.fn() },
  }} />));
  await flush();
  await flush();
  await click('Edit as new version');
  expect(composer.studio).toBeUndefined();
  expect(composer.generationStudio?.destination).toBe(destination);
});

it('retries a failed image from the active cloud Design studio without trusting historical parameters', async () => {
  setCachedCloudDisklessMode(true);
  try {
    const failed = { ...job('failed-image', 20, 'failed'), parameters: { mediaWorkbench: 'game' } };
    const request = vi.mocked(assetRequest).getMockImplementation()!;
    vi.mocked(assetRequest).mockImplementation(async args => args.action === 'generate'
      ? { job: job('retry', 30, 'queued') } : request(args));
    await act(async () => root.render(<AssetsPage active studio={{
      destination: mediaEditorDestination('text-to-image'), remember: vi.fn(), chooseModel: vi.fn(),
      catalog: { catalog: undefined, failed: false, retry: vi.fn() },
    }} />));
    await flush();
    await act(async () => composer.onRetryJob!(failed));
    expect(assetRequest).toHaveBeenCalledWith(expect.objectContaining({ action: 'generate', modality: 'image' }), 'design');
  } finally {
    setCachedCloudDisklessMode(null);
  }
});

it('shows the settled audio explanation after loading history without offering another check', async () => {
  const failed = job('audio', 20, 'failed');
  jobs = [{ ...failed, modality: 'audio', model: { ...failed.model, provider: 'opendesign', modality: 'audio' },
    remoteId: 'original', errorCode: 'audio_outcome_unknown', remoteTerminal: false }];
  await render();
  await tick();
  expect(container.textContent).toContain('The original task has ended');
  expect(container.textContent).not.toContain('Check original task');
  expect(assetRequest).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'resume' }));
});

it.each(['request_state_unknown', 'media_execution_unknown'])('offers to check the original audio task after %s', async errorCode => {
  const failed = job('audio', 20, 'failed');
  jobs = [{ ...failed, modality: 'audio', model: { ...failed.model, provider: 'opendesign', modality: 'audio' },
    remoteId: 'original', errorCode, remoteTerminal: false, retryable: true }];
  await render();
  await click('Check original task');
  expect(assetRequest).toHaveBeenCalledWith({ action: 'resume', jobId: failed.id, requestId: 'resume-audio' });
});

it('reports an unchanged check outcome once and only checks the original job', async () => {
  const failed = job('picture-check', 20, 'failed');
  jobs = [{ ...failed, model: { ...failed.model, provider: 'opendesign' }, remoteId: 'original' }];
  await render();
  await click('Check original task');
  expect(container.textContent).toContain('Checking original task…');
  jobs[0].updatedAt = 60;
  await tick();
  expect(document.body.textContent).toContain('Its result is still not confirmed');
  await tick();
  await tick();
  expect(document.body.textContent).not.toContain('Its result is still not confirmed');
  expect(vi.mocked(assetRequest).mock.calls.filter(([args]) => args.action === 'resume')).toEqual([
    [{ action: 'resume', jobId: failed.id, requestId: 'resume-picture-check' }],
  ]);
});

it('fills missing displayed video defaults when replaying historical failed jobs without overriding explicit parameters', async () => {
  const { generationOptions } = await import('../../../shared/generation-options');
  const { saveCachedGateway, clearGatewayCacheState, getGatewayCacheGeneration } = await import('./gatewayCache');
  const { setClientCacheOverrideForTest } = await import('../utils/clientCacheMode');
  setClientCacheOverrideForTest(true);
  const happywanBase = {
    id: 'opendesign:happywan',
    provider: 'opendesign',
    modelId: 'happywan',
    label: 'HappyWan',
    modality: 'video' as const,
    mode: 'text-to-video',
    source: 'live' as const,
    nativeOptions: {
      supports_auto_duration: true,
      durations: [5, -1, 2, 3, 4, 6, 7, 8, 9, 10],
      resolutions: ['720p', '480p', '1080p'],
      ratios: ['16:9', '9:16'],
    },
  };
  const happywanFull = { ...happywanBase, generationOptions: generationOptions(happywanBase) };
  const seedanceBase = {
    id: 'opendesign:doubao-seedance-2-6-261215',
    provider: 'opendesign',
    modelId: 'doubao-seedance-2-6-261215',
    label: 'Seedance 2.6',
    modality: 'video' as const,
    mode: 'text-to-video',
    source: 'live' as const,
    nativeOptions: {
      ratios: ['16:9', '9:16', 'adaptive'],
      resolutions: ['720p', '1080p', '4K'],
      durations: { values: [4, 5, 6, 7, 8, 9, 10], default: 5 },
      supports_auto_duration: false,
    },
  };
  const seedanceFull = { ...seedanceBase, generationOptions: generationOptions(seedanceBase) };
  const flaggedBase = {
    id: 'opendesign:doubao-seedance-2-6-flash-261215',
    provider: 'opendesign',
    modelId: 'doubao-seedance-2-6-flash-261215',
    label: 'Seedance 2.6 Flash',
    modality: 'video' as const,
    mode: 'text-to-video',
    source: 'live' as const,
    nativeOptions: {
      first_frame_requires_adaptive_ratio: true,
      ratios: ['16:9', '9:16', 'adaptive'],
      resolutions: ['720p', '1080p'],
      durations: [5, 10],
    },
  };
  const flaggedFull = { ...flaggedBase, generationOptions: generationOptions(flaggedBase) };

  saveCachedGateway({
    status: { providers: [{ id: 'opendesign', available: true }], agents: [], routes: {}, capabilities: [] },
    models: [happywanFull, seedanceFull, flaggedFull],
  }, getGatewayCacheGeneration());

  const generateCalls: Record<string, unknown>[] = [];
  vi.mocked(assetRequest).mockImplementation(async args => {
    if (args.action === 'jobs') return { jobs: structuredClone(jobs) };
    if (args.action === 'list') return { assets: [structuredClone(asset)], total: 1, nextOffset: null };
    if (args.action === 'get') return { asset: structuredClone(asset) };
    if (args.action === 'generate') {
      generateCalls.push(args);
      return { job: { ...job('retried-' + generateCalls.length, 60, 'queued'), modality: 'video' } };
    }
    throw new Error(`Unexpected action ${args.action}`);
  });

  // Historical pre-fix jobs: stripped job.model without nativeOptions, plus explicit partial overrides & first_frame reference.
  const preFixHappywan: GenerationJob = {
    ...job('old-happywan', 20, 'failed'),
    modality: 'video',
    prompt: 'Sunset ocean',
    model: { id: 'opendesign:happywan', provider: 'opendesign', modelId: 'happywan', label: 'HappyWan', modality: 'video', mode: 'text-to-video', source: 'live' },
    parameters: {},
    library: undefined,
    saveToLibrary: true,
  };
  const preFixSeedancePartial: GenerationJob = {
    ...job('old-seedance', 21, 'failed'),
    modality: 'video',
    prompt: 'Neon city',
    model: seedanceFull,
    parameters: { duration: 10 },
    library: undefined,
    saveToLibrary: true,
  };
  const preFixFlaggedFirstFrame: GenerationJob = {
    ...job('old-flagged', 22, 'failed'),
    modality: 'video',
    prompt: 'Animate still',
    model: flaggedFull,
    parameters: {},
    library: { assetId: asset.id, parentVersionId: 'v1', createNew: true, references: [{ assetId: asset.id, versionId: 'v1', role: 'first_frame' }] },
  };
  const preFixAutoRefVideo: GenerationJob = {
    ...job('old-auto-ref', 23, 'failed'),
    modality: 'video',
    prompt: 'Extend clip',
    model: happywanFull,
    parameters: { duration: -1, videos: [{ asset_id: 'vid_ref_1' }] },
    library: undefined,
    saveToLibrary: true,
  };

  jobs = [preFixHappywan, preFixSeedancePartial, preFixFlaggedFirstFrame, preFixAutoRefVideo];
  try {
    await render();
    await selectTask('Sunset ocean');
    await act(async () => composer.onRetryJob!(preFixHappywan));
    await act(async () => composer.onRetryJob!(preFixSeedancePartial));
    await act(async () => composer.onRetryJob!(preFixFlaggedFirstFrame));
    await act(async () => composer.onRetryJob!(preFixAutoRefVideo));

    expect(generateCalls[0]?.parameters).toEqual({
      ratio: '16:9',
      resolution: '720p',
      duration: 5,
    });
    expect(generateCalls[1]?.parameters).toEqual({
      duration: 10,
      ratio: '16:9',
      resolution: '720p',
      generate_audio: true,
    });
    expect(generateCalls[2]?.parameters).toEqual({
      resolution: '720p',
      duration: 5,
    });
    expect(generateCalls[3]?.parameters).toEqual({
      duration: -1,
      videos: [{ asset_id: 'vid_ref_1' }],
      ratio: '16:9',
      resolution: '720p',
    });
  } finally {
    clearGatewayCacheState();
    setClientCacheOverrideForTest(null);
  }
});

it('propagates AbortError and blocks incomplete retries on non-Abort catalog failure while allowing complete explicit historical retries', async () => {
  const { clearGatewayCacheState } = await import('./gatewayCache');
  const { setPrivateSwrIdentity } = await import('./swrCache');
  clearGatewayCacheState();
  setPrivateSwrIdentity({ userId: 'u1', workspaceId: 'ws-1' });

  const generateCalls: Record<string, unknown>[] = [];
  vi.mocked(assetRequest).mockImplementation(async args => {
    if (args.action === 'jobs') return { jobs: structuredClone(jobs) };
    if (args.action === 'list') return { assets: [structuredClone(asset)], total: 1, nextOffset: null };
    if (args.action === 'get') return { asset: structuredClone(asset) };
    if (args.action === 'generate') {
      generateCalls.push(args);
      return { job: { ...job('retried-' + generateCalls.length, 60, 'queued'), modality: 'video' } };
    }
    throw new Error(`Unexpected action ${args.action}`);
  });

  const strippedIncompleteJob: GenerationJob = {
    ...job('old-stripped-incomplete', 20, 'failed'),
    modality: 'video',
    prompt: 'Incomplete historical job',
    model: { id: 'opendesign:happywan', provider: 'opendesign', modelId: 'happywan', label: 'HappyWan', modality: 'video', mode: 'text-to-video', source: 'live' },
    parameters: {},
    library: undefined,
    saveToLibrary: true,
  };
  const strippedCompleteJob: GenerationJob = {
    ...strippedIncompleteJob,
    id: 'old-stripped-complete',
    prompt: 'Complete historical job',
    parameters: { duration: 10, resolution: '720p', ratio: '16:9' },
  };
  jobs = [strippedIncompleteJob, strippedCompleteJob];

  try {
    await render();
    await selectTask('Incomplete historical job');

    // 1) Workspace-switch AbortError during catalog hydration must abort and never call assetRequest(generate).
    vi.mocked(loadGateway).mockRejectedValueOnce(new DOMException('The active workspace changed.', 'AbortError'));
    await expect(composer.onRetryJob!(strippedIncompleteJob)).rejects.toMatchObject({ name: 'AbortError' });
    expect(generateCalls).toHaveLength(0);

    // 2) Non-Abort hydration failure (503) blocks incomplete historical retry instead of sending missing defaults.
    vi.mocked(loadGateway).mockRejectedValueOnce(new Error('Catalog temporarily unavailable'));
    await expect(composer.onRetryJob!(strippedIncompleteJob)).rejects.toThrow(/Catalog temporarily unavailable/);
    expect(generateCalls).toHaveLength(0);

    // 3) Non-Abort hydration failure does NOT block a historical job that already has complete explicit video parameters.
    vi.mocked(loadGateway).mockRejectedValueOnce(new Error('Catalog temporarily unavailable'));
    await act(async () => composer.onRetryJob!(strippedCompleteJob));
    expect(generateCalls).toHaveLength(1);
    expect(generateCalls[0]?.parameters).toEqual({ duration: 10, resolution: '720p', ratio: '16:9' });

    // 4) Catalog HTTP 200 missing the target model rejects incomplete retries, while allowing complete explicit retries.
    vi.mocked(loadGateway).mockResolvedValueOnce({
      status: { providers: [{ id: 'opendesign', available: true }], agents: [], routes: {}, capabilities: [] },
      models: [],
    });
    await expect(composer.onRetryJob!(strippedIncompleteJob)).rejects.toThrow(/metadata is unavailable/);
    expect(generateCalls).toHaveLength(1);

    vi.mocked(loadGateway).mockResolvedValueOnce({
      status: { providers: [{ id: 'opendesign', available: true }], agents: [], routes: {}, capabilities: [] },
      models: [],
    });
    await act(async () => composer.onRetryJob!(strippedCompleteJob));
    expect(generateCalls).toHaveLength(2);
    expect(generateCalls[1]?.parameters).toEqual({ duration: 10, resolution: '720p', ratio: '16:9' });

    // 5) Workspace switch during cached/async retry helper continuation must abort and never call assetRequest(generate).
    const cachedHydratedJob: GenerationJob = {
      ...strippedCompleteJob,
      id: 'cached-hydrated-retry',
      model: {
        ...strippedCompleteJob.model,
        nativeOptions: {
          durations: { values: [5, 10], default: 5 },
          resolutions: { values: ['720p', '1080p'], default: '720p' },
          ratios: { values: ['16:9', '9:16'], default: '16:9' },
        },
      },
    };
    const callsBeforeSwitch = generateCalls.length;
    const retryPending = composer.onRetryJob!(cachedHydratedJob);
    setPrivateSwrIdentity({ userId: 'u2', workspaceId: 'ws-2' });
    await expect(retryPending).rejects.toMatchObject({ name: 'AbortError' });
    expect(generateCalls).toHaveLength(callsBeforeSwitch);
  } finally {
    clearGatewayCacheState();
    setPrivateSwrIdentity(null);
  }
});

it('keeps a submitted task visible after closing the editor and resumes it beside the exact selected version', async () => {
  await render(); await click('Selected picture');
  await act(async () => container.querySelectorAll<HTMLButtonElement>('.om-asset-version')[1].click());
  expect(preview()).toContain('/versions/v1/');
  await click('Edit as new version'); await click('Submit fixture task'); await click('Close creator');
  expect(container.querySelector('[data-testid=composer]')).toBeNull();
  expect(trigger().textContent).toContain('1 in progress');
  expect(trigger().closest('.om-asset-workspace-header')).not.toBeNull();
  await selectTask('Add a warm glow');
  expect(preview()).toContain('/versions/v1/');
  expect(composer.taskIds.direct).toBe('edit');
  expect(composer.draft).toMatchObject({ model: 'codex:image', parameters: { quality: 'high' }, target: { versionId: 'v1' }, references: [{ reference: { assetId: 'picture', versionId: 'v1' } }] });
  expect(vi.mocked(assetRequest).mock.calls.some(([args]) => args.action === 'generate')).toBe(false);
});

it('loads persisted Agent approvals before opening a creator and resumes the exact conversation', async () => {
  chats = [{ id: 'chat-1', title: 'Polish the poster', state: 'waiting', updatedAt: 30 }];
  jobs = [job('child', 20)]; jobs[0].library!.conversationId = 'chat-1';
  await render();
  expect(trigger().textContent).toContain('1 awaiting approval');
  await click('Selected picture'); await selectTask('Polish the poster');
  expect(composer.mode).toBe('agent'); expect(composer.taskIds.agent).toBe('chat-1');
  expect(preview()).toContain('/versions/v2/');
  await click('Close creator');
  expect(trigger().dataset.state).toBe('waiting');
  chats = [{ ...chats[0], state: 'idle', updatedAt: 40 }]; await tick();
  expect(trigger().textContent).toContain('1 in progress');
  await act(async () => composer.onChatChanged({ ...chats[0], state: 'waiting', updatedAt: 30 }));
  expect(trigger().textContent).toContain('1 in progress');
});

it('updates task state without refreshing the asset list until new output arrives', async () => {
  jobs = [job()]; await render(); await click('Selected picture');
  const lists = () => vi.mocked(assetRequest).mock.calls.filter(([args]) => args.action === 'list').length;
  const initialLists = lists();
  jobs = [{ ...job('edit', 30), phase: 'saving' }]; await tick();
  expect(lists()).toBe(initialLists);
  jobs = [{ ...job('edit', 40, 'completed'), libraryAssets: [{ assetId: 'picture', versionId: 'v2' }] }]; await tick();
  expect(trigger().dataset.state).toBe('idle'); expect(trigger().textContent).toContain('1');
  expect(lists()).toBe(initialLists + 1);
  await click('View tasks'); expect(document.querySelector('.om-task-item')?.textContent).toContain('completed');
});

it('retains known tasks through polling failure and recovers from the dropdown', async () => {
  jobs = [job()]; await render(); await click('Selected picture');
  offline = true; await tick();
  expect(trigger().textContent).toContain('Task status unavailable');
  await click('View tasks'); expect(document.querySelectorAll('.om-task-item')).toHaveLength(1);
  offline = false; jobs = [job('edit', 40, 'failed')]; await click('Retry');
  expect(trigger().dataset.state).toBe('idle');
  expect(document.querySelector('.om-task-item')?.textContent).toContain('failed');
});

it('does not lose a new submission when an older empty poll resolves after the creator closes', async () => {
  await render(); await click('Selected picture'); await click('Edit as new version');
  const pending = deferred<{ jobs: GenerationJob[] }>(); delayedJobs = pending; await tick();
  await click('Submit fixture task'); await click('Close creator');
  await act(async () => pending.resolve({ jobs: [] })); await flush();
  expect(trigger().textContent).toContain('1 in progress');
  await selectTask('Add a warm glow'); expect(composer.taskIds.direct).toBe('edit');
});

it('opens a recoverable project task and retries local saving through the shared asset operation', async () => {
  jobs = [{ ...job('project-save', 40, 'failed'), library: undefined, projectId: 'project', saveToLibrary: true, savePending: true }];
  await render(); await selectTask('Add a warm glow');
  expect(composer.taskIds.direct).toBe('project-save');
  await act(async () => composer.onRetrySave!(jobs[0]));
  expect(vi.mocked(assetRequest).mock.calls.some(([args]) => args.action === 'retry_save' && args.jobId === 'project-save' && args.requestId === 'save-project-save')).toBe(true);
  expect(composer.jobs.find(job => job.id === 'project-save')?.state).toBe('queued');
  expect(vi.mocked(assetRequest).mock.calls.some(([args]) => args.action === 'generate')).toBe(false);
});

it('does not trigger a duplicate asset list fetch on initial cold hydration of historical completed jobs', async () => {
  jobs = [
    { ...job('hist-1', 20, 'completed'), libraryAssets: [{ assetId: asset.id, versionId: 'v2' }] },
  ];
  await render();
  const listCalls = () => vi.mocked(assetRequest).mock.calls.filter(([args]) => args.action === 'list').length;
  expect(listCalls()).toBe(1);

  // A subsequent live job completion still triggers a list refresh.
  jobs = [
    ...jobs,
    { ...job('live-2', 40, 'completed'), libraryAssets: [{ assetId: 'new-asset', versionId: 'new-v1' }] },
  ];
  await tick();
  expect(listCalls()).toBe(2);
});

it('still refreshes on initial hydration when a delayed or retried first jobs poll discovers an unseen newer output', async () => {
  const listCalls = () => vi.mocked(assetRequest).mock.calls.filter(([args]) => args.action === 'list').length;

  // Case A: delayed first jobs poll settles after the initial list fetch with a newer unseen completion.
  const pending = deferred<{ jobs: GenerationJob[] }>();
  delayedJobs = pending;
  await render();
  expect(listCalls()).toBe(1);
  await act(async () => pending.resolve({
    jobs: [{ ...job('raced-1', 20, 'completed'), libraryAssets: [{ assetId: 'raced-asset', versionId: 'raced-v1' }] }],
  }));
  await flush();
  expect(listCalls()).toBe(2);

  // Case B: first jobs poll fails transiently and recovers on retry with an unseen completion.
  await act(async () => root.unmount());
  vi.clearAllMocks();
  offline = true;
  jobs = [{ ...job('recovered-1', 1, 'completed'), libraryAssets: [{ assetId: 'recovered-asset', versionId: 'recovered-v1' }] }];
  root = createRoot(container);
  await render();
  expect(listCalls()).toBe(1);
  offline = false;
  await tick();
  expect(listCalls()).toBe(2);
});

function mcpVideo(id: string, createdAt: number, own = true) {
  return {
    ...job(id, createdAt + 1, 'failed'),
    createdAt,
    ownExternalMcpJob: own,
    library: undefined,
    saveToLibrary: true,
    errorCode: 'insufficient_balance',
    error: 'Your OpenDesign balance is too low for this request.',
    modality: 'video' as const,
    model: { ...job().model, provider: 'opendesign' as const, id: 'opendesign:magi-2', modelId: 'magi-2', modality: 'video' as const },
  };
}

it('shows one failure card for fast external balance failures without replaying history or resubmitting', async () => {
  const { getMonetizationGateSnapshot } = await import('./monetization/monetizationGateBus');
  const cards = () => container.querySelectorAll('.om-placeholder-tile[data-state="failed"]');
  jobs = [mcpVideo('history', 10)];
  await render();
  expect(cards()).toHaveLength(0);
  jobs = [{ ...mcpVideo('other-account', 15, false), state: 'running', errorCode: undefined, error: undefined }, ...jobs];
  await tick();
  jobs = [mcpVideo('other-account', 15, false), ...jobs.slice(1)];
  await tick();
  expect(cards()).toHaveLength(0);
  jobs = [...[1, 2, 3, 4].map(i => mcpVideo('batch-' + i, 20 + i)), ...jobs];
  await tick();
  expect(cards()).toHaveLength(1);
  expect(container.textContent).toContain('Your OpenDesign balance is too low');
  expect(container.querySelector('[data-monetization-gate]')).toBeNull();
  await tick();
  expect(cards()).toHaveLength(1);
  expect(getMonetizationGateSnapshot()).toBeNull();
  await click('Dismiss');
  jobs = [mcpVideo('next-batch', 28), ...jobs];
  await tick();
  expect(cards()).toHaveLength(0);
  jobs = [{ ...mcpVideo('recovered', 30), state: 'completed', errorCode: undefined, error: undefined }, ...jobs];
  await tick();
  expect(cards()).toHaveLength(0);
  jobs = [mcpVideo('new-failure', 40), ...jobs];
  await tick();
  expect(cards()).toHaveLength(1);
  expect(vi.mocked(assetRequest).mock.calls.some(([args]) => args.action === 'generate')).toBe(false);
});

it('clears live external failures on account or workspace change and ignores in-flight responses', async () => {
  const { setPrivateSwrIdentity } = await import('./swrCache');
  setPrivateSwrIdentity({ userId: 'a', workspaceId: 'one' });
  try {
    await render();
    jobs = [mcpVideo('a-only', 20)];
    await tick();
    expect(container.querySelector('.om-placeholder-tile[data-state="failed"]')).not.toBeNull();
    const pending = deferred<{ jobs: GenerationJob[] }>();
    delayedJobs = pending;
    await tick();
    jobs = [mcpVideo('historical', 30)];
    await act(async () => { setPrivateSwrIdentity({ userId: 'b', workspaceId: 'two' }); });
    await flush();
    await act(async () => pending.resolve({ jobs: [mcpVideo('delayed-a', 40)] }));
    await tick();
    expect(container.querySelector('.om-placeholder-tile[data-state="failed"]')).toBeNull();
    jobs = [mcpVideo('b-only', 50), ...jobs];
    await tick();
    expect(container.querySelectorAll('.om-placeholder-tile[data-state="failed"]')).toHaveLength(1);
  } finally { await act(async () => { setPrivateSwrIdentity(null); }); }
});

it('groups new external audio failures in Sound Studio even when no running job was observed', async () => {
  const { sceneDestination } = await import('./creativeStudios');
  const { studioScenes } = await import('../../../shared/studio-catalog');
  const { WorkspaceChromeContext } = await import('./WorkspaceChromeContext');
  const model = {
    id: 'opendesign:music', provider: 'opendesign', modelId: 'music', label: 'Music',
    modality: 'audio' as const, mode: 'text-to-audio' as const, source: 'live' as const,
  };
  const audio = (id: string, time: number, own = true) => ({
    ...mcpVideo(id, time, own), prompt: id, modality: 'audio' as const, model,
  });
  const studio = {
    destination: sceneDestination(studioScenes.find(scene => scene.id === 'music')!),
    soundTab: 'music' as const, draftKey: 'sound/music', chooseModel: vi.fn(), remember: vi.fn(),
    catalog: {
      catalog: { models: [model], status: { routes: { audio: model.id }, providers: [{ id: 'opendesign', label: 'OpenDesign', available: true }] } },
      failed: false, retry: vi.fn(),
    },
  };
  const cards = () => container.querySelectorAll('.om-sound-failed-row');
  jobs = [audio('historical', 1)];
  await act(async () => root.render(
    <WorkspaceChromeContext.Provider value={{ openModelSettings: vi.fn() } as never}>
      <AssetsPage active studio={studio} />
    </WorkspaceChromeContext.Provider>,
  ));
  await flush();
  expect(cards()).toHaveLength(0);
  jobs = [audio('other-user', 2, false), ...jobs];
  await tick();
  expect(cards()).toHaveLength(0);
  jobs = [audio('second', 4), audio('first', 3), ...jobs];
  await tick();
  expect(cards()).toHaveLength(1);
  expect(container.querySelector('.om-sound-failed-row')?.textContent).toContain('first');
  jobs = [{ ...audio('recovered', 5), state: 'completed', errorCode: undefined, error: undefined }, ...jobs];
  await tick();
  expect(cards()).toHaveLength(0);
});

async function renderJobPage() {
  const original = location.href;
  const state = history.state;
  history.replaceState(null, '', '/create/image-edit');
  onTestFinished(() => history.replaceState(state, '', original));
  await render();
}

it('reports the submitted execution and its fresh merged result without adopting workspace history', async () => {
  const report = vi.fn().mockResolvedValue({ ok: true, data: null });
  vi.stubGlobal('odJobsV1', { report });
  try {
    jobs = [job('other')];
    await renderJobPage();
    expect(report).not.toHaveBeenCalled();
    await click('Selected picture');
    await click('Edit as new version');
    await click('Submit fixture task');
    expect(report).toHaveBeenCalledWith({ jobId: 'opengame/image/edit', state: 'RUNNING', seq: 0 });
    jobs = [job('other', 50, 'failed'), job('edit', 10, 'failed')];
    await tick();
    expect(report).toHaveBeenCalledTimes(1);
    jobs = [{ ...job('edit', 60, 'completed'), libraryAssets: [{ assetId: asset.id, versionId: 'v2' }] }];
    await tick();
    expect(report).toHaveBeenLastCalledWith({ jobId: 'opengame/image/edit', state: 'SUCCEEDED', seq: 1 });
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(['browser', 'legacy', 'supported'])('does not submit on return in a %s host', async host => {
  const report = vi.fn().mockResolvedValue({ ok: true, data: null });
  vi.stubGlobal('odJobsV1', host === 'browser' ? undefined : host === 'legacy' ? {} : { report });
  try {
    await renderJobPage();
    await click('Selected picture');
    await click('Edit as new version');
    await click('Submit fixture task');
    vi.mocked(assetRequest).mockClear();
    const gateway = vi.mocked(gatewayRequest).mockClear();
    gateway.mockResolvedValue({ job: job('edit', 60, 'failed') });
    await act(async () => {
      simulateBrowserEvent(window, new Event('offline'));
      simulateBrowserEvent(window, new Event('od-jobs-v1-ready'));
      simulateBrowserEvent(window, new Event('online'));
      simulateBrowserEvent(window, new Event('od-jobs-v1-reconcile'));
      simulateBrowserEvent(window, new Event('focus'));
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(assetRequest).not.toHaveBeenCalled();
    expect(gateway.mock.calls.map(([, , body]) => body)).toEqual(host === 'supported' ? [
      { name: 'openmotion_assets_use', channel: 'gui', arguments: { action: 'status', jobId: 'edit' } },
    ] : []);
    if (host === 'supported') {
      expect(report).toHaveBeenLastCalledWith({ jobId: 'opengame/image/edit', state: 'FAILED', seq: 1 });
    } else {
      expect(report).not.toHaveBeenCalled();
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each(['late', 'present'])('registers once and reconciles only by ID with a %s bridge', async arrival => {
  const report = vi.fn().mockResolvedValue({ ok: true, data: null });
  vi.stubGlobal('odJobsV1', arrival === 'late' ? undefined : { report });
  try {
    const listen = vi.spyOn(window, 'addEventListener');
    await renderJobPage();
    vi.stubGlobal('odJobsV1', { report });
    const ready = () => simulateBrowserEvent(window, new Event('od-jobs-v1-ready'));
    ready();
    ready();
    await click('Selected picture');
    await click('Edit as new version');
    await click('Submit fixture task');
    ready();
    expect(report).toHaveBeenCalledTimes(1);
    vi.mocked(assetRequest).mockClear();
    const gateway = vi.mocked(gatewayRequest).mockClear();
    gateway.mockResolvedValue({ job: job('edit', 60, 'failed') });
    await act(async () => {
      simulateBrowserEvent(window, new Event('od-jobs-v1-reconcile'));
      simulateBrowserEvent(window, new Event('od-jobs-v1-reconcile'));
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(assetRequest).not.toHaveBeenCalled();
    expect(gateway.mock.calls.map(([, , body]) => body)).toEqual([
      { name: 'openmotion_assets_use', channel: 'gui', arguments: { action: 'status', jobId: 'edit' } },
    ]);
    expect(report).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenLastCalledWith({ jobId: 'opengame/image/edit', state: 'FAILED', seq: 1 });
    const remove = vi.spyOn(window, 'removeEventListener');
    await act(async () => root.render(<AssetsPage active={false} />));
    for (const name of ['od-jobs-v1-ready', 'od-jobs-v1-reconcile']) {
      const registrations = listen.mock.calls.filter(([event]) => event === name);
      expect(registrations).toHaveLength(1);
      expect(remove).toHaveBeenCalledWith(name, registrations[0][1]);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

it('ignores event payloads without a bridge and registers again after returning', async () => {
  const report = vi.fn().mockResolvedValue({ ok: true, data: null });
  vi.stubGlobal('odJobsV1', undefined);
  try {
    await renderJobPage();
    const gateway = vi.mocked(gatewayRequest).mockClear();
    vi.mocked(assetRequest).mockClear();
    const detail = vi.fn(() => ({ report }));
    for (const name of ['od-jobs-v1-ready', 'od-jobs-v1-reconcile']) {
      simulateBrowserEvent(window, Object.defineProperty(new Event(name), 'detail', { get: detail }));
    }
    expect(detail).not.toHaveBeenCalled();
    expect(gateway).not.toHaveBeenCalled();
    expect(assetRequest).not.toHaveBeenCalled();
    await act(async () => root.render(<AssetsPage active={false} />));
    vi.stubGlobal('odJobsV1', { report });
    const listen = vi.spyOn(window, 'addEventListener');
    simulateBrowserEvent(window, new Event('od-jobs-v1-ready'));
    expect(listen).not.toHaveBeenCalledWith('od-jobs-v1-reconcile', expect.any(Function));
    vi.stubGlobal('odJobsV1', undefined);
    await render();
    vi.stubGlobal('odJobsV1', { report });
    simulateBrowserEvent(window, new Event('od-jobs-v1-ready'));
    expect(report).not.toHaveBeenCalled();
    await click('Selected picture');
    await click('Edit as new version');
    await click('Submit fixture task');
    expect(report).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([false, true])('keeps pre-bridge submissions only for the active page (left: %s)', async left => {
  vi.stubGlobal('odJobsV1', undefined);
  const report = vi.fn().mockResolvedValue({ ok: true, data: null });
  try {
    jobs = [job('history')];
    await renderJobPage();
    await click('Selected picture');
    await click('Edit as new version');
    await click('Submit fixture task');
    jobs = [job('history'), job('edit', 40, 'failed')];
    await tick();
    if (left) {
      await act(async () => root.render(<AssetsPage active={false} />));
      await render();
    }
    vi.stubGlobal('odJobsV1', { report });
    simulateBrowserEvent(window, new Event('od-jobs-v1-ready'));
    await tick();
    expect(report.mock.calls).toEqual(left ? [] : [
      [{ jobId: 'opengame/image/edit', state: 'RUNNING', seq: 0 }],
      [{ jobId: 'opengame/image/edit', state: 'FAILED', seq: 1 }],
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

const identityChanges = (['userId', 'workspaceId'] as const).flatMap(key => [true, false].map(late => ({ key, late })));
it.each(identityChanges)('discards submissions from the previous $key (late bridge: $late)', async ({ key, late }) => {
  const { setPrivateSwrIdentity } = await import('./swrCache');
  const identity = { userId: 'one', workspaceId: 'space' };
  setPrivateSwrIdentity(identity);
  const report = vi.fn().mockResolvedValue({ ok: true, data: null });
  vi.stubGlobal('odJobsV1', late ? undefined : { report });
  try {
    await renderJobPage();
    await click('Selected picture');
    await click('Edit as new version');
    await click('Submit fixture task');
    expect(report).toHaveBeenCalledTimes(late ? 0 : 1);
    report.mockClear();
    vi.mocked(gatewayRequest).mockClear();
    await act(async () => { setPrivateSwrIdentity({ ...identity, [key]: 'other' }); });
    vi.stubGlobal('odJobsV1', { report });
    simulateBrowserEvent(window, new Event('od-jobs-v1-ready'));
    simulateBrowserEvent(window, new Event('od-jobs-v1-reconcile'));
    await tick();
    expect(report).not.toHaveBeenCalled();
    expect(vi.mocked(gatewayRequest).mock.calls.some(([route]) => route === 'phase1/call')).toBe(false);
  } finally {
    await act(async () => { setPrivateSwrIdentity(null); });
    vi.unstubAllGlobals();
  }
});

it('admits the seventeenth pre-bridge submission only when a reporting slot opens', async () => {
  vi.stubGlobal('odJobsV1', undefined);
  const report = vi.fn().mockResolvedValue({ ok: true, data: null });
  try {
    await renderJobPage();
    await click('Selected picture');
    await click('Edit as new version');
    jobs = Array.from({ length: 17 }, (_, index) => job(String(index + 1)));
    await act(async () => { for (const submittedJob of jobs) composer.onCreated(submittedJob); });
    vi.stubGlobal('odJobsV1', { report });
    simulateBrowserEvent(window, new Event('od-jobs-v1-ready'));
    await flush();
    expect(report.mock.calls.map(([input]) => input.jobId)).toEqual(jobs.slice(0, 16).map(item => 'opengame/image/' + item.id));
    jobs[0] = job('1', 40, 'failed');
    await tick();
    expect(report).toHaveBeenNthCalledWith(17, { jobId: 'opengame/image/1', state: 'FAILED', seq: 1 });
    expect(report).toHaveBeenNthCalledWith(18, { jobId: 'opengame/image/17', state: 'RUNNING', seq: 0 });
    simulateBrowserEvent(window, new Event('od-jobs-v1-ready'));
    jobs[16] = job('17', 50, 'failed');
    await tick();
    expect(report).toHaveBeenCalledTimes(19);
    expect(report).toHaveBeenLastCalledWith({ jobId: 'opengame/image/17', state: 'FAILED', seq: 1 });
  } finally {
    vi.unstubAllGlobals();
  }
});

it.each([
  ['image', 'completed', 'library'],
  ['video', 'completed', 'library'],
  ['image', 'failed', 'library'],
  ['image', 'completed', 'guide'],
  ['image', 'completed', 'library', 'editing'],
  ['image', 'completed', 'guide', 'modal'],
  ['video', 'failed', 'guide', 'composition'],
  ['image', 'completed', 'library', 'dialog'],
  ['video', 'completed', 'library', 'button'],
  ['image', 'completed', 'guide', 'timeout'],
  ['image', 'completed', 'guide', 'deleted'],
] as const)('returns to a reported %s execution after %s from %s', async (modality, state, tab, scenario) => {
  const { sceneDestination } = await import('./creativeStudios');
  const { studioScenes } = await import('../../../shared/studio-catalog');
  const { WorkspaceChromeContext } = await import('./WorkspaceChromeContext');
  const original = location.href;
  const scene = modality === 'image' ? 'text-to-image' : 'text-to-video';
  history.replaceState(null, '', '/create/' + scene);
  const report = vi.fn().mockResolvedValue({ ok: true, data: null });
  if (scenario === 'timeout') {
    report.mockResolvedValueOnce({ ok: true, data: null })
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: false, error: { retryable: false } });
  }
  vi.stubGlobal('odJobsV1', { report });
  const onSelectStudioTab = vi.fn();
  const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
  const studio = {
    destination: sceneDestination(studioScenes.find(item => item.id === scene)!),
    chooseModel: vi.fn(), remember: vi.fn(), onSelectStudioTab,
    catalog: { catalog: { models: [], status: { routes: {}, providers: [] } }, failed: false, retry: vi.fn() },
  };
  const show = async (initialTab: 'library' | 'guide') => {
    await act(async () => root.render(
      <WorkspaceChromeContext.Provider value={{ openModelSettings: vi.fn() } as never}>
        <AssetsPage active studio={{ ...studio, initialTab }} />
      </WorkspaceChromeContext.Provider>,
    ));
    await flush();
  };
  try {
    submitted = { ...job(), modality, model: { ...job().model, modality }, library: undefined };
    jobs = [job('historical')];
    await show('library');
    await click('Submit fixture task');
    jobs = [{ ...submitted, state, updatedAt: 40, ...(state === 'failed'
      ? { error: 'Fixture failure' } : { libraryAssets: [{ assetId: asset.id, versionId: 'v2' }] }) }];
    await tick();
    await show(tab);
    const page = container.querySelector('.om-assets-page')!;
    expect(page.getAttribute('data-studio-tab')).toBe(tab);
    const targets = page.querySelectorAll<HTMLElement>('[data-od-job-id]');
    expect(targets).toHaveLength(1);
    expect(targets[0].dataset.odJobId).toBe('opengame/' + modality + '/edit');
    expect(targets[0].hasAttribute('tabindex')).toBe(false);
    expect(targets[0].textContent).toBe('');
    expect(report).toHaveBeenLastCalledWith({ jobId: targets[0].dataset.odJobId, state: state === 'failed' ? 'FAILED' : 'SUCCEEDED', seq: 1 });
    if (scenario === 'timeout') {
      await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
      expect(report).toHaveBeenLastCalledWith({ jobId: targets[0].dataset.odJobId, state: 'SUCCEEDED', seq: 2 });
      expect(page.querySelector('[data-od-job-id]')).toBe(targets[0]);
    }
    onSelectStudioTab.mockClear();
    const preserve = scenario === 'editing' || scenario === 'modal' || scenario === 'composition';
    const input = document.createElement(scenario === 'editing' ? 'textarea' : 'button');
    const blur = vi.fn();
    if (preserve) {
      if (scenario === 'modal') input.setAttribute('role', 'dialog');
      document.body.appendChild(input);
      onTestFinished(() => input.remove());
      input.focus();
      input.addEventListener('blur', blur);
      if (scenario === 'composition') simulateBrowserEvent(input, new Event('compositionstart', { bubbles: true }));
    }
    const gateway = vi.mocked(gatewayRequest);
    const delayed = deferred<{ job: GenerationJob }>();
    if (scenario === 'dialog' || scenario === 'button') gateway.mockReturnValueOnce(delayed.promise);
    else if (scenario === 'deleted') {
      jobs = [];
      await tick();
      gateway.mockRejectedValueOnce({ status: 404 }).mockRejectedValueOnce({ status: 404 });
    } else gateway.mockResolvedValue({ job: jobs[0] });
    gateway.mockClear();
    const notify = (target: Element) => simulateBrowserEvent(target, new Event('od-desktop-job-return', { bubbles: true }));
    const clone = page.appendChild(targets[0].cloneNode() as Element);
    notify(clone);
    clone.remove();
    expect(onSelectStudioTab).not.toHaveBeenCalled();
    await act(async () => { notify(targets[0]); });
    if (preserve && scenario !== 'editing') {
      expect(onSelectStudioTab).not.toHaveBeenCalled();
      expect(page.getAttribute('data-studio-tab')).toBe(tab);
      expect(page.querySelector('[aria-current="true"] > .om-creation-job')).toBeNull();
      expect(gateway).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(input);
      expect(blur).not.toHaveBeenCalled();
      await act(async () => {
        if (scenario === 'composition') simulateBrowserEvent(input, new Event('compositionend', { bubbles: true }));
        else input.removeAttribute('role');
      });
      await flush();
    }
    if (scenario === 'dialog' || scenario === 'button') {
      expect(document.activeElement).toBe(page.querySelector('[aria-current="true"]'));
      const panel = document.body.appendChild(document.createElement('div'));
      if (scenario === 'dialog') { panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); }
      const button = panel.appendChild(document.createElement('button'));
      try {
        button.focus();
        await act(async () => delayed.resolve({ job: jobs[0] }));
        expect(document.activeElement).toBe(button);
      } finally { panel.remove(); }
      return;
    }
    expect(onSelectStudioTab).toHaveBeenCalledExactlyOnceWith('library', null, true);
    expect(page.getAttribute('data-studio-tab')).toBe('library');
    expect(composer.taskIds.direct).toBe('edit');
    expect(gateway.mock.calls.filter(([route]) => route === 'phase1/call')).toHaveLength(1);
    if (scenario === 'deleted') {
      expect(page.querySelector('[data-od-job-id]')).not.toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
      expect(gateway.mock.calls.filter(([route]) => route === 'phase1/call')).toHaveLength(2);
      expect(page.querySelector('[aria-current="true"] > .om-creation-job')).toBeNull();
      expect(page.querySelector('[data-od-job-id]')).toBeNull();
      expect(document.body.textContent).toContain('Task status unavailable');
      return;
    }
    const card = page.querySelector('[aria-current="true"] > .om-creation-job')!;
    expect(card.getAttribute('data-state')).toBe(state);
    expect(card.getAttribute('data-modality')).toBe(modality);
    if (preserve) {
      expect(document.activeElement).toBe(input);
      expect(blur).not.toHaveBeenCalled();
      await act(async () => input.blur());
      expect(document.activeElement).not.toBe(card.parentElement);
    } else {
      expect(document.activeElement).toBe(card.parentElement);
      expect(scroll.mock.instances).toContain(card.parentElement);
    }
    expect(page.querySelector('.om-gen-card-pending[data-state="failed"]')).toBeNull();
    if (state === 'completed') expect(page.querySelector('.om-gen-open[aria-label="Selected picture"]')).toBeNull();
    expect(vi.mocked(assetRequest).mock.calls.some(([args]) => args.action === 'generate')).toBe(false);
    await act(async () => root.render(<AssetsPage active={false} />));
    expect(container.querySelector('[data-od-job-id]')).toBeNull();
  } finally {
    history.replaceState(null, '', original);
    vi.unstubAllGlobals();
  }
});

async function renderCompletedGeneration() {
  const { readWorkspacePage } = await import('./workspacePageRouting');
  const { WorkspaceChromeContext } = await import('./WorkspaceChromeContext');
  const original = location.href;
  const state = history.state;
  history.replaceState(null, '', '/create/text-to-image');
  vi.stubGlobal('odJobsV1', { report: vi.fn().mockResolvedValue({ ok: true, data: null }) });
  onTestFinished(() => { history.replaceState(state, '', original); vi.unstubAllGlobals(); });
  submitted = { ...job(), library: undefined, saveToLibrary: true };
  await act(async () => root.render(
    <WorkspaceChromeContext.Provider value={{ openModelSettings: vi.fn() } as never}>
      <AssetsPage active studio={{
        destination: readWorkspacePage('', '', location.pathname).studio!, initialTab: 'library',
        chooseModel: vi.fn(), remember: vi.fn(),
        catalog: { catalog: { models: [], status: { routes: {}, providers: [] } }, failed: false, retry: vi.fn() },
      }} />
    </WorkspaceChromeContext.Provider>,
  ));
  await click('Submit fixture task');
  jobs = [{ ...submitted, state: 'completed', updatedAt: 40, libraryAssets: [{ assetId: asset.id, versionId: 'v2' }] }];
  await tick();
  vi.mocked(gatewayRequest).mockResolvedValue({ job: jobs[0] });
  return async () => {
    const target = container.querySelector('[data-od-job-id="opengame/image/edit"]')!;
    await act(async () => { simulateBrowserEvent(target, new Event('od-desktop-job-return', { bubbles: true })); });
    const card = container.querySelector('[aria-current="true"] > .om-creation-job')!;
    expect(card.getAttribute('data-state')).toBe('completed');
    return card.parentElement!;
  };
}

it('hides the empty state when the only generation is shown in the returned card', async () => {
  const notify = await renderCompletedGeneration();
  await notify();
  expect(container.querySelector('.om-gen-open')).toBeNull();
  expect(container.textContent).not.toContain('No assets yet');
  await click('Close');
  expect(container.querySelector('.om-gen-open')).not.toBeNull();
});

it('scrolls to and focuses the returned card when the focused gallery button unmounts', async () => {
  const notify = await renderCompletedGeneration();
  const button = container.querySelector<HTMLButtonElement>('.om-gen-open')!;
  button.focus();
  expect(document.activeElement).toBe(button);
  const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView');
  const card = await notify();
  expect(button.isConnected).toBe(false);
  expect(document.activeElement).toBe(card);
  expect(scroll.mock.instances).toContain(card);
});

it('keeps focus on a gallery control that survives the return', async () => {
  const notify = await renderCompletedGeneration();
  const search = container.querySelector<HTMLButtonElement>('[aria-label="Search assets"]')!;
  search.focus();
  await notify();
  expect(document.activeElement).toBe(search);
});

it.each(['submission', 'task selection'])('requires another desktop return after a new %s', async action => {
  const notify = await renderCompletedGeneration();
  await notify();
  const select = async (id: string) => {
    await act(async () => composer.history.onSelect(composer.history.tasks.find(task => task.id === id)!));
    expect(composer.taskIds.direct).toBe(id);
  };
  submitted = { ...submitted, id: 'another' };
  if (action === 'submission') await click('Submit fixture task');
  else {
    jobs.push(submitted);
    await tick();
    await select('another');
  }
  expect(container.querySelector('[aria-current="true"] > .om-creation-job')).toBeNull();
  await select('edit');
  expect(container.querySelector('[aria-current="true"] > .om-creation-job')).toBeNull();
  expect(container.querySelector('.om-gen-open')).not.toBeNull();
  await notify();
});

it('clears task loading offline and retries without sending desktop status requests', async () => {
  const report = vi.fn();
  vi.stubGlobal('odJobsV1', { report });
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  try {
    await renderJobPage();
    expect(trigger().textContent).toContain('Task status unavailable');
    expect(vi.mocked(assetRequest).mock.calls.some(([args]) => args.action === 'jobs')).toBe(false);
    await click('View tasks');
    online.mockReturnValue(true);
    await click('Retry');
    await flush();
    expect(trigger().textContent).not.toContain('Task status unavailable');
    expect(report).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
