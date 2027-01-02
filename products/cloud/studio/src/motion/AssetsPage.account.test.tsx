// @vitest-environment happy-dom
import { Activity, act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { expect, it, vi } from 'vitest';
import { OPENTV_API_PREFIX, OPENTV_WORKSPACE_HEADER } from '../../../packages/opentv-contracts';
import { AssetsPage } from './AssetsPage';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { RouteViewport } from '../router/RouteViewport';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { readPersistedStudioDrafts, savePersistedStudioDraft } from './authRecoveryStore';
import { refreshPrivateSwrAfterSignIn, setPrivateSwrIdentity } from './swrCache';
import { useStudioDraftBoundary } from './useStudioDraftBoundary';
import { readWorkspacePage } from './workspacePageRouting';
import type { AssetComposer, AssetDraft } from './AssetComposer';

let activeWorkspace: { id: string; externalWorkspaceId: string } | undefined;

let currentDraft: AssetDraft;
vi.mock('./AssetComposer', () => ({
  AssetComposer: ({ draft }: ComponentProps<typeof AssetComposer>) => {
    currentDraft = draft;
    return <textarea readOnly value={draft.prompt} />;
  },
}));
vi.mock('./AccountSettings', async original => ({
  ...await original<typeof import('./AccountSettings')>(),
  useAccountSummary: () => ({ account: { state: 'signed-in', activeWorkspace }, refresh: vi.fn() }),
}));
let jobs: unknown[] = [];
vi.mock('./assetClient', () => ({ assetRequest: async () => ({ jobs, assets: [], total: 0, nextOffset: null }) }));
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
