// @vitest-environment happy-dom
import { act, Activity } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { installPrivateSession, readPrivateView, verifyPrivateSession } from '../motion/privateSession';
import { acceptVerifiedSession, resetAccountSummaryCacheForTest } from '../motion/AccountSettings';
import { beginPrivateOwnerVerification, setPrivateSwrIdentity } from '../motion/swrCache';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import * as assetClient from '../motion/assetClient';
import * as productStore from './productStore';
import { AssetPoolPanel } from './AssetPoolPanel';
import { ScenarioStudioView } from './ScenarioStudioView';
import { MediaStep } from './steps/MediaStep';
import { createStepProps } from './steps/stepTestHelpers';
import { ScenarioWorkspace } from './ScenarioWorkspace';
import { StudioProductPicker } from './StudioProductPicker';
import { makeRun, RUN_ID } from './scenarioWorkspaceTestFixtures';

vi.mock('../motion/useMediaCatalog', () => ({
  useMediaCatalog: () => ({ catalog: { status: { providers: [], agents: [], routes: [], capabilities: [] }, models: [] } }),
}));

it.each(['manual', 'studio', 'product'] as const)('ends the %s selection when the first ticket is aborted by an account switch', async mode => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const run = makeRun();
  let owner = 'a';
  const tickets: string[] = [];
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path.endsWith('/tickets')) {
      tickets.push(JSON.parse(String(init?.body)).filename);
      if (tickets.length > 1) return new Response(null, { status: 403 });
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true });
      });
    }
    const data = path === '/auth/me'
      ? { authenticated: true, user: { id: owner }, activeWorkspace: { id: 'one' } }
      : { run, runs: [run], assets: [], products: [] };
    return Response.json(data, { headers: { 'X-Studio-Owner': owner } });
  });
  setCachedCloudDisklessMode(true);
  const dispose = installPrivateSession(acceptVerifiedSession);
  try {
    await act(async () => verifyPrivateSession());
    await act(async () => root.render(<I18nProvider initialLocale="en">
      {mode === 'product' ? <StudioProductPicker selected={null} onSelect={vi.fn()} toast={{ showToast: vi.fn() }} /> :
        <ScenarioWorkspace scenarioId="black-friday" runId={RUN_ID} stepId="product-images" mode={mode} active
          onRoute={vi.fn()} onExplore={vi.fn()} onOpenHub={vi.fn()} onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()} onOpenModelHub={vi.fn()} onOpenBlackFriday={vi.fn()}
          onOpenTemplateLibrary={vi.fn()} onOpenStudioScene={vi.fn()} onOpenProviders={vi.fn()} onOpenMcp={vi.fn()} />}
    </I18nProvider>));
    await act(async () => { await vi.dynamicImportSettled(); });
    if (mode === 'product') {
      await act(async () => document.querySelector<HTMLButtonElement>('[data-product-state=empty]')!.click());
      await act(async () => document.querySelector<HTMLButtonElement>('[data-product-add]')!.click());
    }
    const input = document.querySelector<HTMLInputElement>('input[type=file][multiple]:not(.om-scenario-hidden-file-input)')!;
    const files = ['one.png', 'two.png'].map(name => new File(['fixture'], name, { type: 'image/png' }));
    Object.defineProperty(input, 'files', { value: files });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(tickets).toEqual(['one.png']);
    owner = 'b';
    await act(async () => verifyPrivateSession(true));
    expect(readPrivateView()).toMatchObject({ owner: 'b', revision: 1 });
    expect(tickets).toEqual(['one.png']);
  } finally {
    await act(async () => root.unmount());
    dispose();
    resetAccountSummaryCacheForTest();
    setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
    container.remove();
  }
});

it.each(['pool', 'drop', 'media', 'product'] as const)('binds %s tickets and asset creation to the retained workflow', async source => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('XMLHttpRequest', undefined);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  let workspace = 'personal';
  const tickets: string[] = [];
  const assets: string[] = [];
  const asset = { id: 'photo', currentVersionId: 'v1', versions: [{ id: 'v1' }] };
  const transfer = Promise.withResolvers<Response>();
  let pause = false;
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    const owner = new Headers(init?.headers).get('X-Studio-Owner')!;
    if (path.endsWith('/tickets')) {
      const headers = new Headers(init?.headers);
      expect(headers.get('x-studio-draft-user-id')).toBe('one');
      expect(headers.get('x-studio-draft-workspace-id')).toBe(owner);
      tickets.push(owner);
      return Response.json({ uploadId: 'up', uploadUrl: 'https://storage.test/put' });
    }
    if (path === 'https://storage.test/put') return pause ? transfer.promise : new Response();
    if (path.endsWith('/confirm')) {
      assets.push(owner);
      return Response.json({ state: 'committed', result: { assetId: asset.id, versionId: asset.currentVersionId } });
    }
    const args = JSON.parse(String(init?.body ?? '{}')).arguments?.scenario;
    const run = makeRun({ id: args?.runId ?? RUN_ID });
    const data = path === '/auth/me'
      ? { authenticated: true, user: { id: 'one' }, activeWorkspace: { id: workspace } }
      : { run, runs: [run], asset, poolItemIds: ['photo'], assets: [], products: [] };
    return Response.json(data, { headers: { 'X-Studio-Owner': workspace } });
  });
  setCachedCloudDisklessMode(true);
  const dispose = installPrivateSession(acceptVerifiedSession);
  const verify = async (next: string) => {
    workspace = next;
    await act(async () => verifyPrivateSession(true));
    expect(readPrivateView().owner).toBe(next);
  };
  let runWorkspace: string;
  const open = async (runId: string) => {
    runWorkspace = workspace;
    await act(async () => root.render(<I18nProvider initialLocale="en">
      <ScenarioWorkspace scenarioId="black-friday" runId={runId} stepId="product-images" mode={source === 'product' ? 'studio' : 'manual'} active
        onRoute={vi.fn()} onExplore={vi.fn()} onOpenHub={vi.fn()} onOpenDesignProject={vi.fn()}
        onOpenMotionProject={vi.fn()} onOpenModelHub={vi.fn()} onOpenBlackFriday={vi.fn()}
        onOpenTemplateLibrary={vi.fn()} onOpenStudioScene={vi.fn()} onOpenProviders={vi.fn()} onOpenMcp={vi.fn()} />
    </I18nProvider>));
    await act(async () => { await vi.dynamicImportSettled(); });
  };
  const add = async (count = 1) => {
    const files = Array.from({ length: count }, (_, i) => new File(['fixture'], i + '.png', { type: 'image/png' }));
    if (source === 'drop') {
      const event = new Event('drop', { bubbles: true });
      Object.defineProperty(event, 'dataTransfer', { value: { files } });
      await act(async () => { container.querySelector('.om-scenario-pool-inner')!.dispatchEvent(event); });
      return;
    }
    if (source === 'product') {
      await act(async () => document.querySelector<HTMLButtonElement>('[data-product-state]')!.click());
      const item = document.querySelector('[data-product-item]');
      expect.soft(item?.getAttribute('data-product-item')).toBe(runWorkspace === workspace ? workspace : undefined);
      await act(async () => document.querySelector<HTMLButtonElement>('[data-product-add]')!.click());
    }
    const selector = source === 'pool' ? 'input.om-scenario-hidden-file-input' :
      source === 'media' ? '[data-step-body=image] input[type=file]' : '[role=dialog] input[type=file]';
    const input = document.querySelector<HTMLInputElement>(selector)!;
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  };
  try {
    vi.spyOn(productStore, 'refreshStudioProducts').mockImplementation(async () => [
      { id: workspace, name: workspace, url: '', description: '', images: [], createdAt: 1 },
    ]);
    await verify('personal');
    await open(RUN_ID);
    const openMediaPicker = async () => {
      const choose = [...container.querySelectorAll('button')].find(button => button.textContent === 'Choose from workspace');
      await act(async () => choose!.click());
    };
    if (source === 'media') {
      await openMediaPicker();
      expect(document.querySelector('.om-asset-picker-dialog')).not.toBeNull();
    }
    await verify('team');
    if (source === 'pool') {
      const pick = [...container.querySelectorAll('button')].find(button => button.textContent === 'Pick from workspace');
      await act(async () => pick!.click());
      expect.soft(document.querySelector('.om-asset-picker-dialog')).toBeNull();
    }
    if (source === 'media') {
      expect.soft(document.querySelector('.om-asset-picker-dialog')).toBeNull();
      await openMediaPicker();
      expect.soft(document.querySelector('.om-asset-picker-dialog')).toBeNull();
    }
    await add();
    expect.soft(tickets).toEqual([]);
    expect.soft(assets).toEqual([]);
    await verify('personal');
    await add();
    expect.soft(tickets).toEqual(['personal']);
    expect.soft(assets).toEqual(['personal']);
    if (source === 'pool' || source === 'media') {
      pause = true;
      await add(2);
      expect.soft(tickets).toEqual(['personal', 'personal']);
    }
    await verify('team');
    pause = false;
    await act(async () => transfer.resolve(new Response()));
    expect.soft(assets).toEqual(['personal']);
    await open('team-run');
    await add();
    expect(tickets).toEqual(source === 'pool' || source === 'media' ? ['personal', 'personal', 'team'] : ['personal', 'team']);
    expect(assets).toEqual(['personal', 'team']);
  } finally {
    await act(async () => root.unmount());
    dispose();
    resetAccountSummaryCacheForTest();
    setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    container.remove();
  }
});

it('retires the product dialog when verification hides the workflow during a workspace switch', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const render = (hidden: boolean) => act(async () => root.render(
    <Activity mode={hidden ? 'hidden' : 'visible'}>
      <I18nProvider initialLocale="en">
        <StudioProductPicker selected={null} onSelect={vi.fn()} toast={{ showToast: vi.fn() }} />
      </I18nProvider>
    </Activity>,
  ));
  vi.stubGlobal('fetch', async () => Response.json({ products: [] }));
  try {
    await act(async () => { setPrivateSwrIdentity({ userId: 'one', workspaceId: 'personal' }); });
    await render(false);
    await act(async () => container.querySelector<HTMLButtonElement>('[data-product-state=empty]')!.click());
    expect(document.querySelector('[data-product-add]')).not.toBeNull();
    await render(true);
    await act(async () => { setPrivateSwrIdentity({ userId: 'one', workspaceId: 'team' }); });
    await render(false);
    expect(document.querySelector('[data-product-add]')).toBeNull();
  } finally {
    act(() => root.unmount());
    container.remove();
    setPrivateSwrIdentity(null);
    vi.unstubAllGlobals();
  }
});

const batches = ['pool', 'drop', 'media', 'product'].flatMap(kind =>
  ['same owner', 'workspace switch', 'failed upload after switch', 'guest sign-in'].map(outcome => ({ kind, outcome })));
it.each(batches)('resumes a $kind upload batch only in its verified workspace ($outcome)', async ({ kind, outcome }) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const guest = outcome === 'guest sign-in';
  const same = outcome === 'same owner';
  const failed = outcome === 'failed upload after switch';
  const { props, mocks } = createStepProps('black-friday', 'product-images', { active: false });
  const { scenario, step, run, api, toast } = props;
  mocks.mutate.mockResolvedValue({ run, poolItemIds: ['one', 'two'] });
  const add = vi.fn(async () => []);
  const first = Promise.withResolvers<void>();
  const upload = vi.spyOn(assetClient, 'uploadLibraryAsset').mockImplementation(async file => {
    await first.promise;
    if (failed) throw new Error('Upload failed');
    return { id: file.name, currentVersionId: 'v1', name: file.name, modality: 'image', createdAt: 1, updatedAt: 1, versions: [] };
  });
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  vi.stubGlobal('fetch', async () => Response.json({ products: [] }));
  try {
    if (guest) {
      setCachedCloudDisklessMode(true);
      setCloudAuthHint('guest');
    } else setPrivateSwrIdentity({ userId: 'one', workspaceId: 'personal' });
    await act(async () => root.render(<I18nProvider initialLocale="en">
      {kind === 'pool' && <AssetPoolPanel scenario={scenario} run={run} currentStep={step} items={[]} highlightedIds={new Set()}
        open onOpenChange={vi.fn()} pickRequest={null} onConfirmPick={vi.fn()} onCancelPick={vi.fn()} onAddItems={add}
        onUpdateItem={vi.fn()} onRemoveItem={vi.fn()} onUseInCurrentStep={vi.fn()} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} toast={toast} />}
      {kind === 'drop' && <ScenarioStudioView scenario={scenario} run={run} api={api} toast={toast} poolItems={[]}
        onAddPoolItems={add} onRemovePoolItem={vi.fn()} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()}
        onCopyAgentPrompt={vi.fn()} onExportBundle={vi.fn()} exportingBundle={false} onOpenMcp={vi.fn()} />}
      {kind === 'media' && <MediaStep {...props} />}
      {kind === 'product' && <StudioProductPicker selected={null} onSelect={vi.fn()} toast={toast} />}
    </I18nProvider>));
    const files = ['one.png', 'two.png'].map(name => new File(['png'], name, { type: 'image/png' }));
    if (kind === 'drop') {
      await act(async () => container.querySelector<HTMLButtonElement>('[data-source-tab=upload]')!.click());
      await act(async () => {
        const event = new Event('drop', { bubbles: true });
        Object.defineProperty(event, 'dataTransfer', { value: { files } });
        container.querySelector('.om-ads-upload-entry-card')!.dispatchEvent(event);
      });
    } else {
      if (kind === 'product') {
        await act(async () => container.querySelector<HTMLButtonElement>('[data-product-state=empty]')!.click());
        await act(async () => document.querySelector<HTMLButtonElement>('[data-product-add]')!.click());
      }
      const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
      Object.defineProperty(input, 'files', { value: files });
      await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    }
    expect(upload).toHaveBeenCalledOnce();
    await act(async () => {
      if (guest) {
        acceptVerifiedSession({ authenticated: true, user: { id: 'one' },
          activeWorkspace: { id: 'team', slug: 'team', name: 'Team', role: 'editor' } }, true);
      } else if (failed) setPrivateSwrIdentity({ userId: 'one', workspaceId: 'team' });
      else beginPrivateOwnerVerification();
      first.resolve();
    });
    expect(upload).toHaveBeenCalledOnce();
    expect(add).not.toHaveBeenCalled();
    expect(mocks.mutate).not.toHaveBeenCalled();
    await act(async () => {
      setPrivateSwrIdentity({ userId: 'one', workspaceId: same ? 'personal' : 'team' });
    });
    if (failed) expect(toast.showToast).not.toHaveBeenCalled();
    expect(upload).toHaveBeenCalledTimes(same ? 2 : 1);
    expect(add).toHaveBeenCalledTimes(same && (kind === 'drop' || kind === 'pool') ? 1 : 0);
    expect(mocks.mutate).toHaveBeenCalledTimes(same && kind === 'media' ? 2 : 0);
    if (kind === 'product') expect(document.querySelectorAll('.om-studio-product-strip-item')).toHaveLength(same ? 2 : 0);
  } finally {
    act(() => root.unmount());
    container.remove();
    if (guest) {
      resetAccountSummaryCacheForTest();
      setCloudAuthHint(null);
      setCachedCloudDisklessMode(null);
    }
    setPrivateSwrIdentity(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
