// @vitest-environment happy-dom
import { Activity, act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { expect, it, vi } from 'vitest';
import { OPENTV_API_PREFIX, OPENTV_WORKSPACE_HEADER } from '../../../packages/opentv-contracts';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { apiUrl } from '../../../shared/api-paths';
import { studioApiFetch } from '../utils/studioApiFetch';
import { RouteViewport } from '../router/RouteViewport';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { readPersistedStudioDrafts, savePersistedStudioDraft } from './authRecoveryStore';
import { assetRequest, uploadLibraryAsset } from './assetClient';
import { safeLocalStorage } from '../utils/safeStorage';
import { PRIVATE_SCOPE_STORAGE_KEY } from './privateAccountStorage';
import { acceptVerifiedSession, resetAccountSummaryCacheForTest } from './AccountSettings';
import { installPrivateSession, readPrivateView } from './privateSession';
import { AssetsPage } from './AssetsPage';
import { refreshPrivateSwrAfterSignIn, setPrivateSwrIdentity } from './swrCache';
import { usePrivateDraftReady, useStudioDraftBoundary } from './useStudioDraftBoundary';
import { readWorkspacePage } from './workspacePageRouting';
import type { AssetComposer, AssetDraft } from './AssetComposer';

let activeWorkspace: { id: string; externalWorkspaceId: string } | undefined;

let currentDraft: AssetDraft;
vi.mock('./AssetComposer', () => ({
  AssetComposer: ({ draft }: ComponentProps<typeof AssetComposer>) => {
    currentDraft = draft;
    return <textarea readOnly disabled={!usePrivateDraftReady(true, draft.privateEpoch)} value={draft.prompt} />;
  },
}));
vi.mock('./AccountSettings', async original => ({
  ...await original<typeof import('./AccountSettings')>(),
  useAccountSummary: () => ({ account: { state: 'signed-in', activeWorkspace }, refresh: vi.fn() }),
}));
let jobs: unknown[] = [];
vi.mock('./assetClient', () => ({ uploadLibraryAsset: vi.fn(), assetRequest: vi.fn(async () => ({ jobs, assets: [], total: 0, nextOffset: null })) }));
vi.mock('./gatewayClient', () => ({ gatewayRequest: async () => ({}) }));
vi.mock('../super-agent/GameBuildReadyNotice', () => ({ GameBuildReadyNotice: () => null }));

it.each([false, true])('gates the cloud TV tab, shelf, and requests including bookmarked tabs (enabled: %s)', async enabled => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const render = (active = true) => act(async () => root.render(<AssetsPage active={active} />));
  const button = (text: string) => [...container.querySelectorAll('.om-asset-tabs button')].find(node => node.textContent === text);
  const originalUrl = location.href;
  const projectsPath = `${OPENTV_API_PREFIX}/projects`;
  const assetsPath = `${OPENTV_API_PREFIX}/assets`;
  const requests: { path: string; workspace: string | null }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(input instanceof Request ? input.url : input, location.href).pathname;
    if (path.startsWith(`${OPENTV_API_PREFIX}/`)) {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      requests.push({ path, workspace: headers.get(OPENTV_WORKSPACE_HEADER) });
    }
    return Response.json({ projects: path === projectsPath ? [{ id: 'p', title: 'TV pilot' }] : [], assets: [] });
  }));
  setCachedCloudDisklessMode(true);
  setCloudFeatureOverridesForTest({ opentvCloud: enabled });
  try {
    await render();
    expect(Boolean(button('Short Drama'))).toBe(enabled);
    expect(requests).toEqual([]);
    expect(container.querySelector('[aria-label="Short Drama projects"]')).toBeNull();

    activeWorkspace = { id: 'ws-internal-1', externalWorkspaceId: 'ws_ext_123' };
    await render();
    expect(Boolean(container.querySelector('[aria-label="Short Drama projects"]'))).toBe(enabled);
    expect(requests.map(request => request.path).sort()).toEqual(enabled ? [assetsPath, projectsPath] : []);
    for (const request of requests) expect(request.workspace).toBe(activeWorkspace.externalWorkspaceId);
    await render(false);
    history.replaceState(null, '', '/assets?tab=tv');
    await render();
    expect(button('Short Drama')?.getAttribute('aria-current')).toBe(enabled ? 'page' : undefined);
    if (!enabled) expect(requests).toEqual([]);
  } finally {
    activeWorkspace = undefined;
    history.replaceState(null, '', originalUrl);
    setCloudFeatureOverridesForTest(null);
    await act(async () => root.unmount());
    container.remove();
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
  }
});

it.each([false, true])('retires the kept-alive /assets composer on account change (hidden: %s)', async hidden => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const props = {
    page: readWorkspacePage('', '', '/assets'),
    lastExplore: { community: null, medium: null },
    skillBriefs: { current: new Map() },
    libraryTrigger: { current: null },
  } as unknown as ComponentProps<typeof RouteViewport>;
  let refresh!: () => void;
  function Workspace() {
    const { setStudioVisit, ...boundary } = useStudioDraftBoundary();
    refresh = () => setStudioVisit(n => n + 1);
    return <RouteViewport {...props} {...boundary} />;
  }
  const router = createMemoryRouter([{ path: '*', element: <Workspace /> }], { initialEntries: ['/assets'] });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  setCachedCloudDisklessMode(true);
  setPrivateSwrIdentity({ userId: 'a', workspaceId: 'one' });
  savePersistedStudioDraft('assets/create', { modality: 'image', prompt: 'private A', references: [] });
  try {
    await act(async () => root.render(<RouterProvider router={router} />));
    await act(async () => { await vi.dynamicImportSettled(); });
    const library = container.querySelector('.om-assets-page')!;
    const field = container.querySelector('.om-assets-host textarea');
    expect(field?.textContent).toBe('private A');
    props.templatesPage = hidden;
    await act(async () => refresh());
    expect(container.querySelector('.om-assets-host textarea')).toBe(field);
    expect(container.querySelector<HTMLElement>('.om-assets-host')?.hidden).toBe(hidden);
    await act(async () => { setPrivateSwrIdentity({ userId: 'b', workspaceId: 'two' }); });
    expect(readPersistedStudioDrafts()['assets/create']).toBeUndefined();
    expect(library.isConnected).toBe(false);
    expect(field?.isConnected).toBe(false);
    props.templatesPage = false;
    await act(async () => refresh());
    expect(container.querySelector('.om-assets-page')).not.toBeNull();
    expect(container.querySelector('.om-assets-host textarea')).toBeNull();
    expect(container.textContent).not.toContain('private A');
  } finally {
    await act(async () => root.unmount());
    router.dispose();
    setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
    container.remove();
  }
});

it.each(['account', 'workspace', 'logout', 'same', 'initial', 'quota'])('checks the library batch owner before uploading another file after %s', async change => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const first = { userId: 'a', workspaceId: 'one' };
  const pending = Promise.withResolvers<never>();
  vi.mocked(uploadLibraryAsset).mockReset().mockRejectedValue(new Error('Not uploaded')).mockReturnValueOnce(pending.promise);
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  const storage = safeLocalStorage()!;
  const write = storage.setItem.bind(storage);
  const quota = change === 'quota' ? vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
    if (key === PRIVATE_SCOPE_STORAGE_KEY) throw new DOMException('Full', 'QuotaExceededError');
    write(key, value);
  }) : null;
  setPrivateSwrIdentity(change === 'initial' ? null : first);
  try {
    await act(async () => root.render(<AssetsPage active />));
    const input = container.querySelector<HTMLInputElement>('input[type=file][multiple]')!;
    Object.defineProperty(input, 'files', { value: ['one', 'two'].map(name => new File(['data'], name)) });
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
    expect(uploadLibraryAsset).toHaveBeenCalledOnce();
    if (change === 'quota') expect(storage.getItem(PRIVATE_SCOPE_STORAGE_KEY)).toBeNull();
    quota?.mockRestore();
    await act(async () => {
      setPrivateSwrIdentity(change === 'logout' ? null : {
        userId: change === 'account' ? 'b' : first.userId,
        workspaceId: change === 'workspace' ? 'two' : first.workspaceId,
      });
      pending.reject(new Error('Interrupted'));
    });
    expect(uploadLibraryAsset).toHaveBeenCalledTimes(['same', 'initial', 'quota'].includes(change) ? 2 : 1);
    if (change === 'quota') expect(storage.getItem(PRIVATE_SCOPE_STORAGE_KEY)).toBe('a:one');
  } finally {
    quota?.mockRestore();
    await act(async () => root.unmount());
    setPrivateSwrIdentity(null);
    vi.unstubAllGlobals();
    container.remove();
  }
});

it('reports a blocked upload when another tab removes the marker before its event arrives', async () => {
  const storage = safeLocalStorage()!;
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  vi.mocked(uploadLibraryAsset).mockClear();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  setPrivateSwrIdentity({ userId: 'a', workspaceId: 'one' });
  try {
    await act(async () => root.render(<AssetsPage active />));
    storage.removeItem(PRIVATE_SCOPE_STORAGE_KEY);
    const input = container.querySelector<HTMLInputElement>('input[type=file][multiple]')!;
    Object.defineProperty(input, 'files', { value: [new File(['data'], 'one')] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(uploadLibraryAsset).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain('Uploaded 0, not uploaded 1.');
  } finally {
    await act(async () => root.unmount());
    setPrivateSwrIdentity(null);
    vi.unstubAllGlobals();
    container.remove();
  }
});

it('stops a mounted library batch when a labelled list precedes a different first summary', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const props = {
    page: readWorkspacePage('', '', '/assets'), lastExplore: { community: null, medium: null },
    skillBriefs: { current: new Map() }, libraryTrigger: { current: null },
  } as unknown as ComponentProps<typeof RouteViewport>;
  function Workspace() {
    const boundary = useStudioDraftBoundary();
    return <RouteViewport {...props} {...boundary} />;
  }
  const router = createMemoryRouter([{ path: '*', element: <Workspace /> }], { initialEntries: ['/assets'] });
  const summary = Promise.withResolvers<Response>();
  const first = Promise.withResolvers<never>();
  vi.mocked(uploadLibraryAsset).mockReset().mockRejectedValue(new Error('Unexpected upload')).mockReturnValueOnce(first.promise);
  vi.stubGlobal('fetch', async (path: string) => path.endsWith('/account/summary') ? summary.promise
    : Response.json({}, { headers: path.endsWith('/projects') ? { 'X-Studio-Owner': 'a' } : {} }));
  setPrivateSwrIdentity(null);
  setCachedCloudDisklessMode(true);
  const dispose = installPrivateSession(acceptVerifiedSession);
  try {
    const loading = studioApiFetch(apiUrl('account/summary'));
    await studioApiFetch(apiUrl('design/projects'));
    expect(readPrivateView().owner).toBe('a');
    await act(async () => root.render(<RouterProvider router={router} />));
    await act(async () => { await vi.dynamicImportSettled(); });
    const input = container.querySelector<HTMLInputElement>('input[type=file][multiple]')!;
    Object.defineProperty(input, 'files', { value: ['one', 'two'].map(name => new File(['data'], name)) });
    await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
    expect(uploadLibraryAsset).toHaveBeenCalledOnce();
    await act(async () => {
      summary.resolve(Response.json({ authenticated: true, user: { id: 'b' }, activeWorkspaceId: 'one' },
        { headers: { 'X-Studio-Owner': 'b' } }));
      await loading;
    });
    expect(readPrivateView()).toMatchObject({ owner: 'b', revision: 1 });
    await act(async () => first.reject(new DOMException('Interrupted', 'AbortError')));
    expect(uploadLibraryAsset).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    router.dispose();
    dispose();
    setPrivateSwrIdentity(null);
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
    container.remove();
  }
});

it.each(['same', 'different', 'workspace', 'guest'])('isolates the library creator on the first signed-in summary (%s)', async source => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  let boundary!: ReturnType<typeof useStudioDraftBoundary>;
  function Workspace() {
    boundary = useStudioDraftBoundary();
    return <AssetsPage active />;
  }
  const user = source === 'same' || source === 'workspace' ? 'a' : 'b';
  const workspace = source === 'workspace' ? 'two' : 'one';
  const prompt = source === 'guest' ? 'Guest idea' : 'Private drawing';
  const job = { id: 'old', state: 'completed', modality: 'image', model: { id: 'image', label: 'Image' },
    saveToLibrary: true, prompt, createdAt: 1, updatedAt: 1 };
  let verified = false;
  vi.stubGlobal('fetch', async (path: string) => {
    if (path.endsWith('/account/summary')) {
      if (!verified) return Response.json({ authenticated: false });
      return Response.json({ authenticated: true, user: { id: user }, activeWorkspaceId: workspace },
        { headers: { 'X-Studio-Owner': user + workspace } });
    }
    if (path.endsWith('/phase1/call') && !verified && source !== 'guest') {
      return Response.json({ jobs: [job] }, { headers: { 'X-Studio-Owner': 'aone' } });
    }
    return Response.json({ jobs: [] });
  });
  const original = vi.mocked(assetRequest).getMockImplementation()!;
  vi.mocked(assetRequest).mockImplementation(async args => args.action === 'jobs'
    ? (await studioApiFetch(apiUrl('phase1/call'), {
      method: 'POST', body: JSON.stringify({ name: 'openmotion_assets_use', arguments: args }),
    })).json() : original(args));
  setPrivateSwrIdentity(null);
  setCachedCloudDisklessMode(true);
  const dispose = installPrivateSession(acceptVerifiedSession);
  const summary = () => studioApiFetch(apiUrl('account/summary'));
  const creator = () => container.querySelector('textarea');
  try {
    if (source === 'guest') {
      await summary();
      savePersistedStudioDraft('assets/create', { modality: 'image', prompt, references: [] });
    }
    await act(async () => root.render(<Workspace />));
    if (source !== 'guest') {
      expect(readPrivateView().owner).toBe('aone');
      await act(async () => container.querySelector<HTMLButtonElement>('.om-task-history-trigger')!.click());
      await act(async () => document.querySelector<HTMLButtonElement>('.om-task-item')!.click());
    }
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(creator()?.value).toBe(prompt);
    expect(creator()?.disabled).toBe(source !== 'guest');
    savePersistedStudioDraft('assets/create', currentDraft);
    if (source !== 'guest') expect(readPersistedStudioDrafts()['assets/create']).toBeUndefined();
    const { studioDrafts, skillBriefs } = boundary;
    studioDrafts.current.set('image', currentDraft);
    skillBriefs.current.set('skill', { privateEpoch: currentDraft.privateEpoch, subject: prompt, style: 'ink', aspect: '16:9', duration: 10 });
    verified = true;
    await act(async () => { await summary(); });
    const keep = source === 'same' || source === 'guest';
    expect(boundary.studioDrafts.current.has('image')).toBe(keep);
    expect(boundary.skillBriefs.current.has('skill')).toBe(keep);
    if (!keep) {
      expect(creator()).toBeNull();
      expect(readPersistedStudioDrafts()['assets/create']).toBeUndefined();
    } else {
      expect(creator()?.value).toBe(prompt);
      expect(creator()?.disabled).toBe(false);
      if (source === 'same') savePersistedStudioDraft('assets/create', currentDraft);
      expect(readPersistedStudioDrafts()['assets/create']).toMatchObject({ prompt });
    }
  } finally {
    await act(async () => root.unmount());
    vi.mocked(assetRequest).mockImplementation(original);
    dispose();
    setPrivateSwrIdentity(null);
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
    container.remove();
  }
});

it.each(['unknown owner', 'hidden', 'same owner', 'guest'])('isolates the standalone creator on account publication (%s)', async source => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const owner = { userId: 'first', workspaceId: 'one' };
  const prompt = source === 'guest' ? 'Guest drawing' : 'Private drawing';
  const field = () => container.querySelector('textarea');
  let boundary!: ReturnType<typeof useStudioDraftBoundary>;
  function Library({ hidden }: { hidden: boolean }) {
    boundary = useStudioDraftBoundary();
    return <Activity mode={hidden ? 'hidden' : 'visible'}><AssetsPage active /></Activity>;
  }
  const show = (hidden = false) => act(async () => root.render(<Library hidden={hidden} />));
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  setCachedCloudDisklessMode(true);
  if (source === 'same owner') setPrivateSwrIdentity(owner);
  if (source === 'guest') savePersistedStudioDraft('assets/create', { modality: 'image', prompt, references: [] });
  else jobs = [{ id: 'job', prompt, modality: 'image', model: { id: 'fixture', label: 'Fixture' },
    saveToLibrary: true, state: 'completed', createdAt: 1, updatedAt: 1 }];
  try {
    await show();
    if (source !== 'guest') {
      await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="View tasks"]')!.click());
      await act(async () => document.querySelector<HTMLButtonElement>('.om-task-item')!.click());
      await act(async () => { await vi.dynamicImportSettled(); });
    }
    expect(field()?.value).toBe(prompt);
    savePersistedStudioDraft('assets/create', currentDraft);
    boundary.studioDrafts.current.set('parked', currentDraft);
    savePersistedStudioDraft('parked', currentDraft);
    if (source === 'hidden') await show(true);
    jobs = [];
    await act(async () => {
      if (source === 'same owner') refreshPrivateSwrAfterSignIn(owner);
      else setPrivateSwrIdentity({ userId: 'second', workspaceId: 'two' });
    });
    if (source === 'hidden') await show();
    const keep = source === 'guest' || source === 'same owner';
    expect(field()?.value).toBe(keep ? prompt : undefined);
    expect(readPersistedStudioDrafts()['assets/create']?.prompt).toBe(keep ? prompt : undefined);
    expect(readPersistedStudioDrafts().parked?.prompt).toBe(keep ? prompt : undefined);
    expect(boundary.studioDrafts.current.get('parked')?.prompt).toBe(keep ? prompt : undefined);
  } finally {
    jobs = [];
    await act(async () => root.unmount());
    setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
    container.remove();
  }
});
