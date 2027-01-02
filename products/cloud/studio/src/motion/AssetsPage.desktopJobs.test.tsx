// @vitest-environment happy-dom
// @vitest-environment-options {"url":"https://apps.open-design.ai/"}
import { simulateBrowserEvent } from '../utils/motionLaneTestUtils';
import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it, vi } from 'vitest';
import type { GenerationJob } from '../../../shared/gateway';
import { renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import { acquireMediaJobReporter, useMediaJobReporter } from './mediaJobReporter';
import { DesktopPreviewFrame } from '../components/DesktopPreviewFrame';
import { installPublicBaseRouting } from '../utils/publicBase';
import { WORKSPACE_LOCATION_CHANGED, writeWorkspaceHistory } from '../utils/workspaceHistory';
import { AssetsPage, preloadAssetsPageSubsurfaces } from './AssetsPage';
import { assetRequest } from './assetClient';
import { gatewayRequest } from './gatewayClient';
import { readWorkspacePage, workspacePageHref } from './workspacePageRouting';

vi.mock('./WorkspaceFrame', () => ({ useWorkspaceChrome: () => ({}) }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
beforeAll(() => preloadAssetsPageSubsurfaces());
vi.mock('./assetClient', () => ({ assetRequest: vi.fn(), uploadLibraryAsset: vi.fn() }));
vi.mock('./gatewayClient', () => ({ gatewayRequest: vi.fn(), peekCachedGateway: vi.fn(), loadGateway: vi.fn(async () => ({ models: [], status: { providers: [], routes: {} } })) }));
vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ t: (text: string) => text, formatDate: () => 'Today' }) }));

it.each(['', '/studio'].flatMap(prefix => ['/create/text-to-image', '/design/image-edit'].flatMap(path =>
  ['recover', 'pending', 'tracking', 'outside', 'late submission'].map(scenario => ({ prefix, path, scenario })),
)))('handles $scenario across the library transition from $prefix $path', async ({ prefix, path, scenario }) => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  const original = location.href;
  const originalState = history.state;
  const { happyDOM } = window as unknown as import('happy-dom').Window;
  if (prefix) {
    happyDOM.setURL('https://open-design.ai/');
    document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta({
      origin: location.origin, pagePrefix: prefix, apiPrefix: '/studio/_api/site', authPrefix: '/studio/_api/game', assetPrefix: prefix,
    }));
    resetPublicBaseCache();
  }
  const uninstall = installPublicBaseRouting();
  history.replaceState(null, '', prefix + path);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const queued = { id: 'edit', state: 'queued', modality: 'image', updatedAt: 1, createdAt: 1, prompt: 'A tree', assets: [] };
  const saved = { ...queued, updatedAt: 3, state: 'completed', libraryAssets: [{ assetId: 'a', versionId: 'v' }] };
  const model = { id: 'codex:image', provider: 'codex', modelId: 'image', label: 'Image', modality: 'image' as const,
    source: 'builtin' as const, mode: 'text-to-image', supportsImageReference: true };
  const catalog = { models: [model], status: { routes: {}, providers: [{ id: 'codex', label: 'Codex', available: true }] } };
  const first = Promise.withResolvers<{ ok: boolean; data?: null }>();
  const oldReport = vi.fn(() => first.promise);
  const report = vi.fn().mockResolvedValue({ ok: true, data: null });
  const generated = Promise.withResolvers<void>();
  vi.stubGlobal('odJobsV1', scenario === 'pending' ? undefined : { report: oldReport });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
  let listed = false;
  vi.mocked(assetRequest).mockImplementation(async args => {
    if (args.action === 'generate') {
      if (scenario === 'late submission') await generated.promise;
      return { job: { ...queued, model, parameters: {} } };
    }
    if (args.action === 'jobs') return { jobs: listed ? [saved] : [] };
    if (args.action === 'list') return { assets: [], total: 0, nextOffset: null };
    throw Error(String(args.action));
  });
  vi.mocked(gatewayRequest).mockImplementation(async route => route === 'phase1/call' ? { job: saved } : { conversations: [] });
  const renderPage = () => {
    const page = readWorkspacePage(location.search, '', location.pathname);
    if (!page.studio) return root.render(<AssetsPage active />);
    root.render(<AssetsPage active studio={{
      destination: page.studio!, initialTab: page.studioTab, chooseModel: vi.fn(), remember: vi.fn(),
      catalog: { catalog, failed: false, retry: vi.fn() },
      initialDraft: { modality: 'image', model: model.id, prompt: queued.prompt,
        references: path === '/design/image-edit' ? [{ name: 'Tree', reference: { assetId: 'source', versionId: 'v1' } }] : [] },
      onSelectStudioTab(studioTab, communityHub, replace) {
        writeWorkspaceHistory(workspacePageHref(location.href, { studioTab, communityHub }), replace);
        renderPage();
      },
    }} />);
  };
  try {
    await act(async () => renderPage());
    const submit = container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
    expect(submit.disabled).toBe(false);
    await act(async () => submit.click());
    if (scenario !== 'late submission') {
      expect(location.pathname + location.search).toBe(prefix + path.replace('/design/', '/create/') + '?tab=library');
    }
    if (scenario !== 'recover') {
      history.replaceState(null, '', scenario === 'outside' ? '/assets' : '/create/relight');
      await act(async () => renderPage());
      vi.stubGlobal('odJobsV1', { report });
      first.resolve({ ok: true, data: null });
      generated.resolve();
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      simulateBrowserEvent(window, new Event('od-jobs-v1-ready'));
      simulateBrowserEvent(window, new Event('od-jobs-v1-reconcile'));
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(report).not.toHaveBeenCalled();
      expect(vi.mocked(gatewayRequest).mock.calls.filter(([route]) => route === 'phase1/call')).toHaveLength(0);
      expect(vi.mocked(assetRequest).mock.calls.filter(([args]) => args.action === 'generate')).toHaveLength(1);
      return;
    }
    expect(oldReport).toHaveBeenCalledTimes(1);
    vi.stubGlobal('odJobsV1', undefined);
    first.resolve({ ok: false });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    vi.stubGlobal('odJobsV1', { report });
    simulateBrowserEvent(window, new Event('od-jobs-v1-ready'));
    simulateBrowserEvent(window, new Event('od-jobs-v1-ready'));
    await act(async () => { await vi.advanceTimersByTimeAsync(1200); });
    const lists = () => vi.mocked(assetRequest).mock.calls.filter(([args]) => args.action === 'list').length;
    const before = lists();
    expect(report).toHaveBeenCalledExactlyOnceWith({ jobId: 'opengame/image/edit', state: 'QUEUED', seq: 1 });
    simulateBrowserEvent(window, new Event('od-jobs-v1-reconcile'));
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(report).toHaveBeenCalledTimes(2);
    listed = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(lists()).toBe(before + 1);
    expect(report).toHaveBeenLastCalledWith({ jobId: 'opengame/image/edit', state: 'SUCCEEDED', seq: 2 });
    expect(vi.mocked(assetRequest).mock.calls.filter(([args]) => args.action === 'generate')).toHaveLength(1);
    expect(vi.mocked(gatewayRequest).mock.calls.filter(([route]) => route === 'phase1/call').map(([, , body]) => body))
      .toEqual([{ name: 'openmotion_assets_use', arguments: { action: 'status', jobId: 'edit' }, channel: 'gui' }]);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    uninstall();
    happyDOM.setURL(original);
    document.querySelector('meta[name="od-public-base"]')?.remove();
    resetPublicBaseCache();
    history.replaceState(originalState, '', original);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it.each([
  ['workspace', '/pricing#x'],
  ['render', '/auth/login'],
  ['pushState', '/pricing#x'],
  ['replaceState', '/studio/_api/game/auth/login'],
  ['in flight', '/pricing#x'],
] as const)('stops hidden reporting across %s navigation to %s', async (mode, target) => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  const original = location.href;
  const state = history.state;
  const path = '/studio/create/text-to-image';
  const { happyDOM } = window as unknown as import('happy-dom').Window;
  happyDOM.setURL('https://open-design.ai/');
  document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta({
    origin: location.origin, pagePrefix: '/studio', apiPrefix: '/studio/_api/site', authPrefix: '/studio/_api/game', assetPrefix: '/studio',
  }));
  resetPublicBaseCache();
  history.replaceState(null, '', path);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  const navigation = new EventTarget();
  vi.stubGlobal('navigation', navigation);
  const initial = { id: 'active', modality: 'image', state: 'running', updatedAt: 1 } as GenerationJob;
  const completed = { ...initial, state: 'failed' as const, updatedAt: 2 };
  const pending = Promise.withResolvers<{ ok: boolean }>();
  const report = vi.fn().mockResolvedValue({ ok: true, data: null })
    .mockResolvedValueOnce({ ok: true, data: null }).mockReturnValueOnce(pending.promise);
  vi.stubGlobal('odJobsV1', { report });
  vi.mocked(assetRequest).mockResolvedValue({ job: initial });
  const root = createRoot(document.createElement('div'));
  let session: ReturnType<typeof useMediaJobReporter>;
  function Page() {
    session = useMediaJobReporter(true, useRef<GenerationJob[]>([]));
    return null;
  }
  try {
    await act(async () => root.render(<Page />));
    const { job } = await assetRequest<{ job: GenerationJob }>({ action: 'generate' });
    session!.created(job);
    await vi.advanceTimersByTimeAsync(500);
    expect(session!.connected).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
    session!.beginPoll()!([completed]);
    if (mode !== 'in flight') pending.resolve({ ok: false });
    await vi.advanceTimersByTimeAsync(0);
    if (mode === 'pushState') history.pushState(null, '', target);
    else history.replaceState(null, '', target);
    if (mode === 'pushState' || mode === 'replaceState' || mode === 'in flight') navigation.dispatchEvent(new Event('currententrychange'));
    if (mode === 'workspace') simulateBrowserEvent(window, new Event(WORKSPACE_LOCATION_CHANGED));
    if (mode === 'render') await act(async () => root.render(<Page />));
    history.replaceState(null, '', path);
    if (mode === 'in flight') pending.resolve({ ok: false });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(vi.getTimerCount()).toBe(0);
    expect(session?.connected ?? false).toBe(false);
    simulateBrowserEvent(window, new Event('od-jobs-v1-ready'));
    simulateBrowserEvent(window, new Event('od-jobs-v1-reconcile'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(report).toHaveBeenCalledTimes(2);
    expect(gatewayRequest).not.toHaveBeenCalled();
    expect(assetRequest).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    // A fresh page may observe old history but only reports its own submissions.
    vi.stubGlobal('odJobsV1', { report });
    await act(async () => root.render(<Page key="new-document" />));
    session!.beginPoll()!([completed]);
    expect(report).toHaveBeenCalledTimes(2);
    session!.created({ ...initial, id: 'new' });
    expect(report).toHaveBeenLastCalledWith({ jobId: 'opengame/image/new', state: 'RUNNING', seq: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => root.render(null));
    expect(session!.connected).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    simulateBrowserEvent(window, new Event('od-jobs-v1-ready'));
    simulateBrowserEvent(window, new Event('od-jobs-v1-reconcile'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(report).toHaveBeenCalledTimes(3);
    expect(gatewayRequest).not.toHaveBeenCalled();
    expect(assetRequest).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    happyDOM.setURL(original);
    history.replaceState(state, '', original);
    document.querySelector('meta[name="od-public-base"]')?.remove();
    resetPublicBaseCache();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it.each([['Chrome/130 Safari/537.36', 0], ['Firefox/128', 0], ['unspecified', 1], ['Chrome/130 Electron/46.0', 1]] as const)(
  'adds only the shared readiness listener before admission in %s', async (ua, expected) => {
    const before = location.href;
    history.replaceState(null, '', '/create/text-to-image');
    const root = createRoot(document.createElement('div'));
    const nav = new EventTarget();
    vi.stubGlobal('navigation', nav);
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
    const listen = vi.spyOn(window, 'addEventListener');
    const navigation = vi.spyOn(nav, 'addEventListener');
    function Page() {
      useMediaJobReporter(true, useRef<GenerationJob[]>([]));
      return <>{[1, 2, 3].map(index => <DesktopPreviewFrame key={index} title="Preview" sandbox="allow-scripts" />)}</>;
    }
    try {
      await act(async () => root.render(<Page />));
      const names = listen.mock.calls.map(([event]) => event);
      expect(names.filter(event => event === 'od-jobs-v1-ready')).toHaveLength(expected);
      for (const name of [WORKSPACE_LOCATION_CHANGED, 'od-jobs-v1-reconcile', 'popstate', 'hashchange', 'online', 'offline', 'pageshow', 'focus']) {
        expect(names).not.toContain(name);
      }
      expect(navigation).not.toHaveBeenCalled();
      if (expected) {
        vi.stubGlobal('odJobsV1', { report: vi.fn() });
        await act(async () => { simulateBrowserEvent(window, new Event('od-jobs-v1-ready')); });
        expect(navigation).toHaveBeenCalledTimes(1);
        expect(listen.mock.calls.filter(([event]) => event === 'od-jobs-v1-reconcile')).toHaveLength(1);
      }
    } finally {
      await act(async () => root.unmount());
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      history.replaceState(null, '', before);
    }
  },
);

it.each([
  ['version editor', 'Close creator'],
  ['lightbox', 'Close'],
  ['rename', 'Enter'],
  ['rename', 'Escape'],
  ['IME rename', 'Enter'],
  ['IME rename', 'Escape'],
] as const)('waits for the user to close the %s with %s before returning to a generation', async (surface, action) => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  const original = location.href;
  const state = history.state;
  history.replaceState(null, '', '/create/text-to-image');
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const asset = { id: 'a', name: 'Tree', modality: 'image', createdAt: 1, updatedAt: 2, currentVersionId: 'v',
    versions: [{ id: 'v', createdAt: 1, source: 'generation', filename: 'tree.png', mimeType: 'image/png',
      bytes: 1024, sha256: 'v', references: [], prompt: 'A tree' }] };
  const job: GenerationJob = { id: 'tree', modality: 'image', state: 'running', prompt: 'A tree', createdAt: 1, updatedAt: 1,
    model: { id: 'codex:image', provider: 'codex', modelId: 'image', label: 'Image', modality: 'image', source: 'builtin', mode: 'text-to-image' },
    parameters: {}, requestHash: '', assets: [] };
  const saved: GenerationJob = { ...job, state: 'completed', updatedAt: 2, libraryAssets: [{ assetId: 'a', versionId: 'v' }] };
  const ime = surface === 'IME rename';
  const draft = ime ? '新的素材名称' : 'Renamed tree';
  const updates = () => vi.mocked(assetRequest).mock.calls.map(([args]) => args).filter(args => args.action === 'update');
  const onSelectStudioTab = vi.fn();
  vi.stubGlobal('odJobsV1', { report: vi.fn().mockResolvedValue({ ok: true, data: null }) });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
  vi.mocked(assetRequest).mockImplementation(async args => {
    if (args.action === 'jobs') return { jobs: [saved] };
    if (args.action === 'list') return { assets: [asset], total: 1, nextOffset: null };
    if (args.action === 'get') return { asset };
    if (args.action === 'update') return { asset: { ...asset, name: draft, updatedAt: 3 } };
    throw Error(String(args.action));
  });
  vi.mocked(gatewayRequest).mockImplementation(async route => route === 'phase1/call' ? { job: saved } : { conversations: [] });
  const lease = acquireMediaJobReporter()!;
  const click = async (label: string) => {
    const button = [...document.querySelectorAll('button')].find(node => node.textContent === label || node.getAttribute('aria-label') === label);
    await act(async () => button!.click());
  };
  const findLightbox = () => document.querySelector('.om-gen-lightbox-shell')?.closest('[role="dialog"]') ?? null;
  try {
    lease.reporter.created(job);
    await act(async () => root.render(<AssetsPage active studio={{
      destination: readWorkspacePage('', '', location.pathname).studio!, initialTab: 'library',
      chooseModel: vi.fn(), remember: vi.fn(), onSelectStudioTab,
      catalog: { catalog: { models: [], status: { providers: [], routes: {} } }, failed: false, retry: vi.fn() },
    }} />));
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    await act(async () => container.querySelector<HTMLButtonElement>('.om-gen-open')!.click());
    const lightbox = findLightbox();
    expect(lightbox).not.toBeNull();
    const notify = async () => {
      const target = container.querySelector('[data-od-job-id="opengame/image/tree"]')!;
      await act(async () => { simulateBrowserEvent(target, new Event('od-desktop-job-return', { bubbles: true })); });
      expect(onSelectStudioTab).not.toHaveBeenCalled();
    };
    if (surface !== 'lightbox') await click('Asset details');
    if (surface === 'lightbox') {
      await notify();
      expect(findLightbox()).toBe(lightbox);
      await click(action);
    } else if (surface === 'version editor') {
      await click('Edit as new version');
      const prompt = container.querySelector<HTMLTextAreaElement>('.om-asset-workspace textarea')!;
      await act(async () => {
        prompt.focus();
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(prompt, 'Unfinished edit');
        simulateBrowserEvent(prompt, new Event('input', { bubbles: true }));
      });
      await act(async () => prompt.blur());
      await notify();
      expect(container.querySelector<HTMLTextAreaElement>('.om-asset-workspace textarea')?.value).toBe('Unfinished edit');
      await click(action);
    } else {
      await click('Rename');
      const input = container.querySelector<HTMLInputElement>('input[aria-label="Asset name"]')!;
      await act(async () => {
        if (ime) simulateBrowserEvent(input, new Event('compositionstart', { bubbles: true }));
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, draft);
        simulateBrowserEvent(input, new Event('input', { bubbles: true }));
      });
      await notify();
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe(draft);
      if (ime) {
        await act(async () => { simulateBrowserEvent(input, new Event('compositionend', { bubbles: true })); });
        await act(async () => { await vi.advanceTimersByTimeAsync(0); });
        expect(onSelectStudioTab).not.toHaveBeenCalled();
        expect(document.activeElement).toBe(input);
        expect(input.value).toBe(draft);
      }
      expect(updates()).toEqual([]);
      await act(async () => { simulateBrowserEvent(input, new KeyboardEvent('keydown', { key: action, bubbles: true })); });
      expect(updates()).toEqual(action === 'Enter' ? [{ action: 'update', assetId: asset.id, changes: { name: draft } }] : []);
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(onSelectStudioTab).toHaveBeenCalledExactlyOnceWith('library', null, true);
    expect(container.querySelector('[aria-current="true"] > .om-creation-job')?.textContent).toContain('A tree');
  } finally {
    await act(async () => root.unmount());
    lease.release();
    container.remove();
    history.replaceState(state, '', original);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
