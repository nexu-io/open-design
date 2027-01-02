// @vitest-environment happy-dom
import { Activity, act, useRef, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GenerationJob } from '../../../shared/gateway';
import { useMediaThreads } from '../composer/mediaThreads';
import { I18nProvider } from '../i18n/I18n';
import { GameHeroPicker } from '../super-agent/GameHeroPicker';
import HomeMediaComposer from '../super-agent/HomeMediaComposer';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { resetAccountSummaryCacheForTest, useAccountSummary } from './AccountSettings';
import { AssetsPage } from './AssetsPage';
import { readPersistedStudioDrafts, savePersistedStudioDraft } from './authRecoveryStore';
import { AssetComposer, type AssetDraft } from './AssetComposer';
import { SoundComposer } from './SoundComposer';
import type { ParameterDraft } from './GenerationParameters';
import { HomeSoundComposer } from './HomeSoundComposer';
import { accountMusic, makeStudio } from './soundStudioTestFixtures';
import { WorkspaceChromeContext, type WorkspaceChrome } from './WorkspaceChromeContext';
import { assetRequest } from './assetClient';
import { bindChatAccount } from './chatOwner';
import { remixTemplateFor } from './game/gameSkinTemplates';
import { getRemixState, resetGameSkinsForTest } from './game/gameSkins';
import { PRIVATE_SCOPE_STORAGE_KEY, STUDIO_LOGOUT_REVISION } from './privateAccountStorage';
import { useGenerationSubmit, useOwnerVerification, useStudioDraftBoundary } from './useStudioDraftBoundary';
import { beginPrivateOwnerVerification, checkMissedLogout, dispatchPrivateAccountChanged, getPrivateSwrIdentity, setPrivateSwrIdentity } from './swrCache';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const summary = { authenticated: true, user: { id: 'first' }, activeWorkspace: { id: 'personal' } };
const job = { id: 'accepted', state: 'queued', updatedAt: 1, model: { provider: 'account', label: 'Test' }, prompt: 'Private forest' };
const models = ['image', 'video'].map(modality => ({
  id: 'account:' + modality, provider: 'account', modelId: modality, modality, mode: 'text-to-' + modality, label: modality, source: 'live',
}));
const delivered = vi.fn(), failed = vi.fn(), setDraft = vi.fn();
let root: Root;
let availableModels: (typeof models[number] & { maxInputImages?: number })[];
let account: typeof summary | { authenticated: false };
let lookup: PromiseWithResolvers<void>, accepted: PromiseWithResolvers<void>;
let actions: string[], owners: string[];
let historyJobs: GenerationJob[];
let catalog: Promise<void>, status: Promise<void>;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetGameSkinsForTest();
  resetAccountSummaryCacheForTest();
  setCachedCloudDisklessMode(true);
  delivered.mockClear();
  failed.mockClear();
  availableModels = models;
  account = summary;
  lookup = Promise.withResolvers();
  accepted = Promise.withResolvers();
  catalog = status = Promise.resolve();
  historyJobs = [];
  actions = [];
  owners = [];
  vi.stubGlobal('fetch', async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url);
    if (path.includes('account/summary')) {
      await lookup.promise;
      return Response.json(account);
    }
    if (path.includes('models/status')) return Response.json({ providers: [{ id: availableModels[0].provider, available: true }], routes: {} });
    if (path.includes('models/catalog')) {
      await catalog;
      return Response.json({ models: availableModels });
    }
    if (path.endsWith('/uploads/tickets')) return Response.json({ uploadId: 'clip', uploadUrl: '/put', method: 'PUT' });
    if (path.endsWith('/uploads/clip/confirm')) return Response.json({ state: 'committed', result: { assetId: 'clip', versionId: 'v1' } });
    if (path.includes('phase1/call')) {
      const { action } = JSON.parse(String(init?.body)).arguments;
      actions.push(action);
      if (action === 'jobs') return Response.json({ jobs: historyJobs });
      if (action === 'list') return Response.json({ assets: [], total: 0 });
      if (action === 'get') return Response.json({ asset: { id: 'clip', name: 'Clip', modality: 'video', currentVersionId: 'v1', versions: [{ id: 'v1' }] } });
      if (action === 'generate') {
        const headers = new Headers(init?.headers);
        owners.push(headers.get('x-studio-draft-user-id') + ':' + headers.get('x-studio-draft-workspace-id'));
        await accepted.promise;
        return Response.json({ job });
      }
      await status;
      return Response.json({ job: { ...job, state: 'completed', libraryAssets: [{ assetId: 'hero', versionId: 'v1' }] } });
    }
    return Response.json({});
  });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  resetAccountSummaryCacheForTest();
  setPrivateSwrIdentity(null);
  setCachedCloudDisklessMode(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function verify(userId = 'first', workspaceId = 'personal') {
  setPrivateSwrIdentity({ userId, workspaceId });
  bindChatAccount({ state: 'signed-in', userId, activeWorkspace: { id: workspaceId } } as Parameters<typeof bindChatAccount>[0]);
}

async function renderAsset(modality: 'image' | 'video') {
  await act(async () => root.render(<I18nProvider initialLocale="en">
    <WorkspaceChromeContext.Provider value={{} as WorkspaceChrome}>
      <AssetComposer active draft={{ modality, model: 'account:' + modality, prompt: 'Forest', references: [] }}
        setDraft={setDraft} agentReferences={[]} setAgentReferences={vi.fn()} jobs={[]} mode="direct" onMode={vi.fn()}
        taskIds={{}} history={{ tasks: [], loading: false, onRetry: vi.fn(), onSelect: vi.fn() }} selectingTask={false}
        onNew={vi.fn()} onChatChanged={vi.fn()} onChatStarted={vi.fn()} onCancel={vi.fn()} onView={vi.fn()}
        onReference={vi.fn()} onCreated={delivered} onError={failed} onClose={vi.fn()} />
    </WorkspaceChromeContext.Provider>
  </I18nProvider>));
  return document.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
}

it.each(['image', 'video'] as const)('delivers one accepted %s job through the initial account summary', async modality => {
  const submit = await renderAsset(modality);
  expect(getPrivateSwrIdentity()).toBeNull();
  expect(submit.disabled).toBe(false);
  await act(async () => submit.click());
  expect(actions).toEqual([]);
  await act(async () => lookup.resolve());
  expect(getPrivateSwrIdentity()).toBe('first:personal');
  await act(async () => accepted.resolve());
  expect(owners).toEqual(['first:personal']);
  expect(delivered).toHaveBeenCalledExactlyOnceWith(job);
  expect(failed).not.toHaveBeenCalled();
});

async function renderSound(home: boolean) {
  const studio = makeStudio('music', accountMusic.id);
  if (home) studio.homeMediaControls = { mode: 'Audio generation', feature: 'music', scrollRef: { current: null } };
  await act(async () => root.render(<I18nProvider initialLocale="en">
    <WorkspaceChromeContext.Provider value={{} as WorkspaceChrome}>
      <HomeSoundComposer active studio={studio} draft={{ modality: 'audio', prompt: 'Forest', references: [] }}
        setDraft={setDraft} onCreated={delivered} onError={failed} onPickReference={vi.fn()} onUploadReference={vi.fn()} />
    </WorkspaceChromeContext.Provider>
  </I18nProvider>));
  return document.querySelector<HTMLButtonElement>(home ? '.om-dock-actions button' : '.om-creation-submit-button')!;
}

it('delivers one Home sound job through the initial account summary', async () => {
  const submit = await renderSound(true);
  await act(async () => submit.click());
  await act(async () => lookup.resolve());
  await act(async () => accepted.resolve());
  expect(getPrivateSwrIdentity()).toBe('first:personal');
  expect(owners).toEqual(['first:personal']);
  expect(delivered).toHaveBeenCalledExactlyOnceWith(job);
  expect(failed).not.toHaveBeenCalled();
});

it.each([
  ['image', 'second', 'personal'], ['video', 'first', 'team'], ['sound', 'second', 'personal'], ['Home sound', 'first', 'team'],
] as const)('keeps the %s prompt for a fresh click if the first owner arrives during a failed lookup', async (kind, user, workspace) => {
  const submit = kind === 'image' || kind === 'video' ? await renderAsset(kind) : await renderSound(kind === 'Home sound');
  expect(getPrivateSwrIdentity()).toBeNull();
  setDraft.mockClear();
  await act(async () => submit.click());
  await act(async () => verify(user, workspace));
  await act(async () => lookup.reject(new TypeError('Offline')));
  expect(actions).toEqual([]);
  expect(failed).toHaveBeenCalledOnce();
  expect(setDraft).not.toHaveBeenCalled();
  expect(submit.disabled).toBe(false);
  expect(document.querySelector<HTMLTextAreaElement>('textarea:not([disabled])')?.value).toBe('Forest');
  await act(async () => submit.click());
  await act(async () => accepted.resolve());
  expect(owners).toEqual([user + ':' + workspace]);
  expect(delivered).toHaveBeenCalledOnce();
});

it('delivers one image when the same user’s default workspace finishes loading', async () => {
  setPrivateSwrIdentity({ userId: 'first', workspaceId: 'default' });
  const submit = await renderAsset('image');
  await act(async () => submit.click());
  await act(async () => lookup.resolve());
  await act(async () => accepted.resolve());
  expect(owners).toEqual(['first:personal']);
  expect(delivered).toHaveBeenCalledExactlyOnceWith(job);
});

it.each(['same workspace', 'account switch', 'workspace switch', 'different first workspace'])('keeps an in-flight generation only for its bound owner (%s)', async change => {
  setPrivateSwrIdentity({ userId: 'first', workspaceId: 'default' });
  // The chat binding already knows the workspace, so the click needs no lookup.
  bindChatAccount({ state: 'signed-in', userId: 'first', activeWorkspace: { id: 'personal' } } as Parameters<typeof bindChatAccount>[0]);
  const submit = await renderAsset('image');
  await act(async () => submit.click());
  expect(owners).toEqual(['first:personal']);
  expect(submit.disabled).toBe(true);
  await act(async () => verify('first', change === 'different first workspace' ? 'team' : 'personal'));
  expect(submit.disabled).toBe(change !== 'different first workspace');
  if (change === 'account switch' || change === 'workspace switch') {
    await act(async () => change === 'account switch' ? verify('second') : verify('first', 'team'));
    expect(submit.disabled).toBe(false);
  }
  await act(async () => accepted.resolve());
  if (change === 'same workspace') expect(delivered).toHaveBeenCalledExactlyOnceWith(job);
  else expect(delivered).not.toHaveBeenCalled();
  expect(submit.disabled).toBe(false);
});

it('keeps a pending media cancel busy through hydration without releasing its result', async () => {
  setPrivateSwrIdentity({ userId: 'first', workspaceId: 'default' });
  let submit!: ReturnType<typeof useGenerationSubmit>;
  function Media() { submit = useGenerationSubmit(true); return null; }
  await act(async () => root.render(<Media />));
  let cancel!: NonNullable<ReturnType<typeof submit.beginGeneration>>;
  await act(async () => { cancel = submit.beginGeneration()!; });
  await act(async () => verify());
  expect(submit.busy).toBe(true);
  expect(cancel.isCurrent()).toBe(false);
  await act(async () => verify('first', 'team'));
  expect(submit.busy).toBe(false);
  cancel.finish();
});

it('generates once if the page confirms the exact private identity present before a failed lookup', async () => {
  setPrivateSwrIdentity({ userId: 'first', workspaceId: 'personal' });
  const submit = await renderAsset('image');
  await act(async () => submit.click());
  await act(async () => verify());
  await act(async () => lookup.reject(new TypeError('Offline')));
  await act(async () => accepted.resolve());
  expect(owners).toEqual(['first:personal']);
  expect(delivered).toHaveBeenCalledExactlyOnceWith(job);
  expect(failed).not.toHaveBeenCalled();
});

it('does not generate after signing out during a failed lookup', async () => {
  const submit = await renderAsset('image');
  await act(async () => submit.click());
  await act(async () => {
    verify();
    bindChatAccount(null);
    dispatchPrivateAccountChanged(true);
    lookup.reject(new TypeError('Offline'));
  });
  expect(actions).toEqual([]);
  expect(submit.disabled).toBe(false);
  expect(document.querySelector<HTMLTextAreaElement>('textarea:not([disabled])')?.value).toBe('Forest');
});

it.each(['different first owner', 'account', 'workspace', 'sign-out', 'missed logout', 'logout during verification'])('rejects a late asset response after %s', async change => {
  if (change !== 'different first owner' && change !== 'logout during verification') verify();
  const result = assetRequest({ action: 'generate', modality: 'image' });
  lookup.resolve();
  await vi.waitFor(() => expect(owners).toEqual(['first:personal']));
  if (change === 'sign-out') dispatchPrivateAccountChanged(true);
  else if (change === 'missed logout' || change === 'logout during verification') {
    localStorage.setItem(STUDIO_LOGOUT_REVISION, 'new');
    if (change === 'missed logout') checkMissedLogout();
    else verify();
  } else if (change === 'workspace') verify('first', 'team');
  else verify('second');
  accepted.resolve();
  await expect(result).rejects.toMatchObject({ name: 'AbortError' });
});

const button = (id: string) => document.querySelector<HTMLButtonElement>(`[data-testid="remix-hero-${id}"]`)!;
function picker(gameId: string) {
  return <I18nProvider initialLocale="en">
    <GameHeroPicker gameId={gameId} template={remixTemplateFor('gold-miner')!} selection={{ skinId: 'original', params: {} }} onChange={delivered} game={null} />
  </I18nProvider>;
}

function installCanvas(decode = async () => ({ width: 1, height: 1 })) {
  // happy-dom lacks bitmap decoding and a 2D canvas.
  vi.stubGlobal('createImageBitmap', decode);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage() {}, getImageData: () => ({ width: 1, height: 1, data: new Uint8ClampedArray(4) }), putImageData() {},
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA');
}

async function draw() {
  await act(async () => root.render(picker('gold-miner')));
  await startDrawing();
}

async function startDrawing() {
  await act(async () => button('ai').click());
  await act(async () => button('example').click());
  await act(async () => button('generate').click());
}

async function waitForHeroDecode() {
  const bitmap = Promise.withResolvers<{ width: number; height: number }>();
  const decode = vi.fn(() => bitmap.promise);
  installCanvas(decode);
  vi.useFakeTimers();
  await act(async () => accepted.resolve());
  await act(async () => vi.advanceTimersByTimeAsync(1500));
  expect(decode).toHaveBeenCalledOnce();
  return bitmap;
}

it.each(['same owner', 'Stop', 'account', 'workspace', 'unmount', 'game change'])('holds a decoded hero during verification: %s', async change => {
  await draw();
  await act(async () => lookup.resolve());
  const bitmap = await waitForHeroDecode();

  // Storage publishes the identity before the page binds the verified summary.
  await act(async () => {
    setPrivateSwrIdentity({ userId: 'first', workspaceId: 'personal' });
    bitmap.resolve({ width: 1, height: 1 });
  });
  expect(delivered).not.toHaveBeenCalled();
  expect(getRemixState().heroLibrary['gold-miner']).toBeUndefined();
  expect(button('cancel')).toBeTruthy();
  expect(button('generate')).toBeNull();
  await act(async () => {
    if (change === 'Stop') button('cancel').click();
    if (change === 'unmount') root.render(null);
    if (change === 'game change') root.render(picker('another-game'));
  });
  await act(async () => verify(change === 'account' ? 'second' : 'first', change === 'workspace' ? 'team' : 'personal'));
  expect(actions).toEqual(['generate', 'status']);
  expect(getRemixState().heroLibrary['gold-miner'] ?? []).toHaveLength(change === 'same owner' ? 1 : 0);
  if (change === 'same owner') {
    expect(delivered).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ hero: 'data:image/png;base64,AAAA' }));
  } else expect(delivered).not.toHaveBeenCalled();
});

it.each(['eligibility', 'delayed binding', 'generation', 'polling', 'balance refresh'])('applies one drawing across an account update during %s', async phase => {
  if (phase === 'balance refresh') verify();
  const pending = Promise.withResolvers<void>();
  if (phase === 'eligibility' || phase === 'delayed binding') catalog = pending.promise;
  if (phase === 'polling') status = pending.promise;
  installCanvas();
  await draw();
  await act(async () => lookup.resolve());
  if (phase === 'delayed binding') {
    await act(async () => { setPrivateSwrIdentity({ userId: 'first', workspaceId: 'personal' }); });
    await act(async () => pending.resolve());
    expect(actions).toEqual([]);
    await act(async () => verify());
  }
  if (phase === 'eligibility') {
    await act(async () => verify());
    await act(async () => pending.resolve());
  }
  expect(owners).toEqual(['first:personal']);
  if (phase === 'generation') await act(async () => verify());
  vi.useFakeTimers();
  await act(async () => accepted.resolve());
  if (phase === 'balance refresh') await act(async () => dispatchPrivateAccountChanged(false));
  await act(async () => vi.advanceTimersByTimeAsync(1500));
  if (phase === 'polling') {
    expect(actions).toEqual(['generate', 'status']);
    await act(async () => verify());
    await act(async () => pending.resolve());
  }
  expect(delivered).toHaveBeenCalledOnce();
  expect(actions).toEqual(['generate', 'status']);
  expect(delivered).toHaveBeenCalledWith(expect.objectContaining({ hero: 'data:image/png;base64,AAAA' }));
});

it.each(['Stop', 'game change', 'unmount', 'account', 'workspace'])('cancels verification during eligibility on %s', async change => {
  const pending = Promise.withResolvers<void>();
  catalog = pending.promise;
  await draw();
  await act(async () => lookup.resolve());
  await act(async () => { setPrivateSwrIdentity({ userId: 'first', workspaceId: 'personal' }); });
  await act(async () => {
    if (change === 'Stop') button('cancel').click();
    if (change === 'game change') root.render(picker('another-game'));
    if (change === 'unmount') root.render(null);
    if (change === 'account') verify('second');
    if (change === 'workspace') verify('first', 'team');
  });
  if (change !== 'unmount') expect(button('generate').disabled).toBe(false);
  await act(async () => verify());
  await act(async () => pending.resolve());
  expect(actions).toEqual([]);
});

it.each(['Stop', 'game change', 'unmount', 'different first owner', 'sign-out'])('does not send a drawing after %s during owner lookup', async change => {
  await draw();
  expect(button('cancel')).toBeTruthy();
  await act(async () => {
    if (change === 'Stop') button('cancel').click();
    else if (change === 'game change') root.render(picker('another-game'));
    else if (change === 'unmount') root.render(null);
    else if (change === 'different first owner') verify('second');
    else dispatchPrivateAccountChanged(true);
  });
  await act(async () => lookup.resolve());
  expect(actions).toEqual([]);
  expect(delivered).not.toHaveBeenCalled();
});

it('stops polling an accepted drawing when the first summary names a different owner', async () => {
  await draw();
  await act(async () => lookup.resolve());
  expect(owners).toEqual(['first:personal']);
  await act(async () => accepted.resolve());
  await act(async () => verify('second'));
  expect(actions).toEqual(['generate', 'cancel']);
  expect(delivered).not.toHaveBeenCalled();
});

function Editor({ kind }: { kind: 'image' | 'video' | 'audio' }) {
  const [draft, setDraft] = useState<AssetDraft>({
    modality: kind, model: kind === 'audio' ? accountMusic.id : 'account:' + kind, prompt: '', references: [],
  });
  const [parameters, setParameters] = useState<Record<string, ParameterDraft>>({});
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const [jobs, setJobs] = useState<GenerationJob[]>([]);
  const onCreated = (next: GenerationJob) => {
    delivered(next);
    setJobs(previous => [...previous, next]);
  };
  if (kind === 'audio') {
    return <SoundComposer active studio={makeStudio('music', accountMusic.id)} tabId="music" draft={draft}
      setDraft={setDraft} onCreated={onCreated} onError={failed} parameterDrafts={parameters}
      setParameterDrafts={setParameters} promptRef={promptRef} />;
  }
  return <AssetComposer active draft={draft} setDraft={setDraft} agentReferences={[]} setAgentReferences={vi.fn()}
    jobs={jobs} mode="direct" onMode={vi.fn()} taskIds={{ direct: jobs[0]?.id }}
    history={{ tasks: [], loading: false, onRetry: vi.fn(), onSelect: vi.fn() }} selectingTask={false}
    onNew={vi.fn()} onChatChanged={vi.fn()} onChatStarted={vi.fn()} onCancel={vi.fn()} onView={vi.fn()}
    onReference={vi.fn()} onCreated={onCreated} onError={failed} onClose={vi.fn()} />;
}

function Workspace({ children }: { children: ReactNode }) {
  const { ownerEpoch } = useStudioDraftBoundary();
  const { refresh } = useAccountSummary();
  const checking = useOwnerVerification(refresh);
  return <Activity key={ownerEpoch} mode={checking ? 'hidden' : 'visible'}>
    <div id="editor">{children}</div>
  </Activity>;
}

async function mountEditor(children: ReactNode) {
  await act(async () => root.render(<I18nProvider initialLocale="en">
    <WorkspaceChromeContext.Provider value={{} as WorkspaceChrome}>
      <Workspace>{children}</Workspace>
    </WorkspaceChromeContext.Provider>
  </I18nProvider>));
  await act(async () => { await vi.dynamicImportSettled(); });
  return document.querySelector<HTMLElement>('#editor')!;
}

async function hideEditor() {
  lookup = Promise.withResolvers();
  await act(async () => {
    beginPrivateOwnerVerification();
    dispatchPrivateAccountChanged(false);
  });
  expect(document.querySelector<HTMLElement>('#editor')!.style.display).toBe('none');
}

it.each(['same owner', 'account', 'workspace', 'sign-out', 'unmount'])('finishes decoding a hero while Studio verifies the owner: %s', async change => {
  const editor = await mountEditor(picker('gold-miner'));
  await act(async () => lookup.resolve());
  await startDrawing();
  const bitmap = await waitForHeroDecode();

  await hideEditor();
  await act(async () => bitmap.resolve({ width: 1, height: 1 }));
  expect(delivered).not.toHaveBeenCalled();
  expect(getRemixState().heroLibrary['gold-miner']).toBeUndefined();
  if (change === 'unmount') await mountEditor(null);
  if (change === 'account') account = { ...summary, user: { id: 'second' } };
  if (change === 'workspace') account = { ...summary, activeWorkspace: { id: 'team' } };
  if (change === 'sign-out') account = { authenticated: false };
  await act(async () => lookup.resolve());
  expect(actions).toEqual(['generate', 'status']);
  expect(owners).toEqual(['first:personal']);
  expect(getRemixState().heroLibrary['gold-miner'] ?? []).toHaveLength(change === 'same owner' ? 1 : 0);
  if (change === 'same owner') {
    expect(document.querySelector('#editor')).toBe(editor);
    expect(delivered).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ hero: 'data:image/png;base64,AAAA' }));
  } else expect(delivered).not.toHaveBeenCalled();
});

it('lets Stop release a decoded hero before owner verification settles', async () => {
  verify();
  await draw();
  const bitmap = await waitForHeroDecode();
  beginPrivateOwnerVerification();
  await act(async () => bitmap.resolve({ width: 1, height: 1 }));
  expect(button('cancel')).toBeTruthy();
  await act(async () => button('cancel').click());
  expect(button('generate')).toBeTruthy();
  await act(async () => verify());
  expect(actions).toEqual(['generate', 'status']);
  expect(delivered).not.toHaveBeenCalled();
  expect(getRemixState().heroLibrary['gold-miner']).toBeUndefined();
});

it('stops a drawing when another page hides the picker outside owner verification', async () => {
  verify();
  const page = (mode: 'visible' | 'hidden') => <Activity mode={mode}>{picker('gold-miner')}</Activity>;
  await act(async () => root.render(page('visible')));
  await startDrawing();
  const bitmap = await waitForHeroDecode();
  await act(async () => root.render(page('hidden')));
  await act(async () => bitmap.resolve({ width: 1, height: 1 }));
  await act(async () => root.render(page('visible')));
  expect(delivered).not.toHaveBeenCalled();
  expect(getRemixState().heroLibrary['gold-miner']).toBeUndefined();
  expect(button('cancel')).toBeNull();
});

it.each(['before', 'during'])('stops a hidden picker unmounted %s a status request', async phase => {
  installCanvas();
  const pending = Promise.withResolvers<void>();
  status = pending.promise;
  await mountEditor(picker('gold-miner'));
  await act(async () => lookup.resolve());
  await startDrawing();
  vi.useFakeTimers();
  await act(async () => accepted.resolve());
  if (phase === 'during') await act(async () => vi.advanceTimersByTimeAsync(1500));
  await hideEditor();
  const requests = vi.spyOn(globalThis, 'fetch');
  await mountEditor(null);
  expect(button('ai')).toBeNull();
  await act(async () => pending.resolve());
  await act(async () => lookup.resolve());
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(document.querySelector<HTMLElement>('#editor')!.style.display).not.toBe('none');
  expect(actions).toEqual(phase === 'during' ? ['generate', 'status'] : ['generate']);
  expect(requests.mock.calls.map(([url]) => String(url)).filter(url => !url.includes('/tracking'))).toEqual([]);
  expect(delivered).not.toHaveBeenCalled();
  expect(getRemixState().heroLibrary['gold-miner']).toBeUndefined();
});

async function enterPrompt(prompt: HTMLTextAreaElement) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(prompt, 'Private forest');
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

for (const kind of ['image', 'video', 'audio', 'game'] as const) {
  it.each(['same owner', 'account switch', 'workspace switch', 'sign-out'])(`reconciles a pending ${kind} submission after verification (%s)`, async change => {
    const drawing = kind === 'game';
    if (drawing) installCanvas();
    const editor = await mountEditor(kind === 'game' ? picker('gold-miner') : <Editor kind={kind} />);
    if (drawing) await startDrawing();
    else {
      await enterPrompt(editor.querySelector('textarea')!);
      await act(async () => editor.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
    }
    expect(getPrivateSwrIdentity()).toBeNull();
    expect(actions).toEqual([]);
    await act(async () => lookup.resolve());
    expect(getPrivateSwrIdentity()).toBe('first:personal');
    expect(owners).toEqual(['first:personal']);

    await hideEditor();
    vi.useFakeTimers();
    await act(async () => accepted.resolve());
    expect(delivered).not.toHaveBeenCalled();
    if (change === 'account switch') account = { ...summary, user: { id: 'second' } };
    if (change === 'workspace switch') account = { ...summary, activeWorkspace: { id: 'team' } };
    if (change === 'sign-out') account = { authenticated: false };
    await act(async () => lookup.resolve());
    await act(async () => vi.advanceTimersByTimeAsync(1500));
    expect(owners).toEqual(['first:personal']);
    expect(failed).not.toHaveBeenCalled();
    const restored = document.querySelector<HTMLElement>('#editor')!;
    expect(restored.style.display).not.toBe('none');
    if (change !== 'same owner') {
      expect(restored).not.toBe(editor);
      expect(delivered).not.toHaveBeenCalled();
      expect(restored.querySelector('.om-creation-job')).toBeNull();
      expect(restored.querySelector('textarea')?.value).not.toBe('Private forest');
      return;
    }
    expect(restored).toBe(editor);
    expect(actions).toEqual(drawing ? ['generate', 'status'] : ['generate']);
    expect(delivered).toHaveBeenCalledExactlyOnceWith(drawing ? expect.objectContaining({ hero: 'data:image/png;base64,AAAA' }) : job);
    expect(restored.querySelector('.om-composer-submit-error')).toBeNull();
    expect(restored.textContent).not.toContain('Retry');
    if (kind === 'image' || kind === 'video') expect(restored.querySelectorAll('.om-creation-job')).toHaveLength(1);
  });
}

it('adds the first accepted Home job to the verified media thread', async () => {
  availableModels = [{ ...models[0], id: 'opendesign:gpt-image-2.6-flare', provider: 'opendesign', modelId: 'gpt-image-2.6-flare' }];
  function Home() {
    const media = useMediaThreads(false);
    return <>
      <HomeMediaComposer kind="image" scrollRef={{ current: null }} active guest={false} onChange={vi.fn()}
        onJobs={(jobs, tool) => {
          delivered(jobs);
          media.append(undefined, jobs, tool, { navigate: false });
        }} />
      <output>{media.threads.flatMap(thread => thread.turns.flatMap(turn => turn.ids)).join()}</output>
    </>;
  }
  const editor = await mountEditor(<Home />);
  await enterPrompt(editor.querySelector<HTMLTextAreaElement>('textarea.om-media-prompt')!);
  const send = document.querySelector<HTMLButtonElement>('.om-sa-send-btn')!;
  expect(send.disabled).toBe(false);
  await act(async () => send.click());
  await act(async () => lookup.resolve());
  expect(owners).toEqual(['first:personal']);
  await act(async () => accepted.resolve());
  expect(delivered).toHaveBeenCalledExactlyOnceWith([job]);
  expect(document.querySelector('output')?.textContent).toBe(job.id);
});

it('keeps the uploaded video reference when the first summary confirms its owner', async () => {
  vi.stubGlobal('XMLHttpRequest', undefined);
  const modelId = 'doubao-seedance-2-0-260128';
  availableModels = [{ ...models[1], id: 'opendesign:' + modelId, provider: 'opendesign', modelId, maxInputImages: 2 }];
  await mountEditor(<HomeMediaComposer kind="video" scrollRef={{ current: null }} active guest={false} onChange={vi.fn()} />);
  const input = document.querySelector<HTMLInputElement>('input[data-reference-upload="true"]')!;
  Object.defineProperty(input, 'files', { value: [new File(['clip'], 'ref.mp4', { type: 'video/mp4' })] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(actions).not.toContain('get');
  await act(async () => lookup.resolve());
  expect(actions.filter(action => action === 'get')).toHaveLength(1);
  expect(readPersistedStudioDrafts<AssetDraft>()['home-video/__shared__']?.references)
    .toMatchObject([{ reference: { assetId: 'clip' } }]);
});

it('never submits private history under the first account to arrive', async () => {
  historyJobs = [{ ...job, requestId: 'old', modality: 'image', model: models[0], state: 'completed',
    saveToLibrary: true, createdAt: 1 } as GenerationJob];
  await mountEditor(<AssetsPage active />);
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="View tasks"]')!.click());
  await act(async () => document.querySelector<HTMLButtonElement>('.om-task-item')!.click());
  await act(async () => { await vi.dynamicImportSettled(); });
  const send = document.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
  expect(document.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe(job.prompt);
  expect(send.disabled).toBe(true);
  await act(async () => send.click());
  historyJobs = [];
  account = { ...summary, user: { id: 'another' } };
  await act(async () => lookup.resolve());
  expect(send.isConnected).toBe(false);
  expect(owners).toEqual([]);
  expect(readPersistedStudioDrafts()['assets/create']).toBeUndefined();
});

it.each(['image', 'video'])('keeps the Assets creator open with one %s job after the first summary', async modality => {
  savePersistedStudioDraft('assets/create', { modality, prompt: 'Private forest', model: 'account:' + modality, references: [] });
  await mountEditor(<AssetsPage active />);
  const send = document.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
  expect(send.disabled).toBe(false);
  await act(async () => send.click());
  await act(async () => lookup.resolve());
  expect(owners).toEqual(['first:personal']);
  await hideEditor();
  await act(async () => accepted.resolve());
  expect(document.querySelector('.om-placeholder-stage')).toBeNull();
  await act(async () => lookup.resolve());
  expect(owners).toEqual(['first:personal']);
  expect(send.isConnected).toBe(true);
  expect(document.querySelectorAll('.om-placeholder-stage')).toHaveLength(1);
  expect(document.querySelector('.om-composer-submit-error')).toBeNull();
});

it('waits for verification when the next drawing poll falls inside the hidden interval', async () => {
  installCanvas();
  await mountEditor(picker('gold-miner'));
  await startDrawing();
  await act(async () => lookup.resolve());
  vi.useFakeTimers();
  await act(async () => accepted.resolve());
  await hideEditor();
  await act(async () => vi.advanceTimersByTimeAsync(1500));
  expect(actions).toEqual(['generate']);
  expect(delivered).not.toHaveBeenCalled();
  await act(async () => lookup.resolve());
  expect(actions).toEqual(['generate', 'status']);
  expect(delivered).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ hero: 'data:image/png;base64,AAAA' }));
});

it.each(['resume', 'retry_save'])('preserves %s through the first summary', async action => {
  await mountEditor(null);
  const request = assetRequest({ action, jobId: job.id });
  expect(actions).toEqual([]);
  await act(async () => lookup.resolve());
  await expect(request).resolves.toMatchObject({ job: { id: job.id, state: 'completed' } });
  expect(actions).toEqual([action]);
});

function fillStorage(previousUser?: string) {
  vi.stubGlobal('localStorage', new Storage());
  if (previousUser) verify(previousUser);
  const write = localStorage.setItem.bind(localStorage);
  vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    if (key === PRIVATE_SCOPE_STORAGE_KEY) throw new DOMException('Full', 'QuotaExceededError');
    write(key, value);
  });
  return write;
}

it.each(['generate', 'resume', 'retry_save'])('allows %s for the verified owner when the scope write exceeds quota', async action => {
  fillStorage();
  verify();
  const submit = await renderAsset('image');
  expect(localStorage.getItem(PRIVATE_SCOPE_STORAGE_KEY)).toBeNull();
  if (action === 'generate') {
    accepted.resolve();
    await act(async () => submit.click());
    expect(owners).toEqual(['first:personal']);
    expect(delivered).toHaveBeenCalledExactlyOnceWith(job);
  } else {
    await expect(assetRequest({ action, jobId: job.id })).resolves.toMatchObject({ job: { id: job.id } });
  }
  expect(actions).toContain(action);
});

it('uses the verified owner only until the old marker is removed from full storage', async () => {
  fillStorage('previous');
  verify();
  const submit = await renderAsset('image');
  expect(localStorage.getItem(PRIVATE_SCOPE_STORAGE_KEY)).toBe('previous:personal');
  await act(async () => submit.click());
  expect(owners).toEqual(['first:personal']);
  localStorage.removeItem(PRIVATE_SCOPE_STORAGE_KEY);
  await act(async () => accepted.resolve());
  expect(delivered).not.toHaveBeenCalled();
});

it.each(['scope', 'revision', 'sign-out'])('blocks requests when the %s marker changes before its storage event', async change => {
  const write = fillStorage();
  verify();
  const submit = await renderAsset('image');
  if (change === 'scope') write(PRIVATE_SCOPE_STORAGE_KEY, 'second:personal');
  if (change === 'revision') write(STUDIO_LOGOUT_REVISION, crypto.randomUUID());
  if (change === 'sign-out') write('om:account-change', JSON.stringify({ signedOut: true }));
  await act(async () => submit.click());
  await expect(assetRequest({ action: 'resume', jobId: job.id })).rejects.toMatchObject({ name: 'AbortError' });
  expect(actions).toEqual([]);
});

it.each(['account', 'workspace', 'sign-out'])('rejects a late generation on %s while storage is full', async change => {
  fillStorage();
  verify();
  const submit = await renderAsset('image');
  await act(async () => submit.click());
  expect(owners).toEqual(['first:personal']);
  await act(async () => {
    if (change === 'sign-out') dispatchPrivateAccountChanged(true);
    else if (change === 'workspace') verify('first', 'team');
    else verify('second');
    accepted.resolve();
  });
  expect(delivered).not.toHaveBeenCalled();
  if (change !== 'sign-out') {
    await expect(assetRequest({ action: 'resume', jobId: 'another' })).resolves.toMatchObject({ job: { state: 'completed' } });
  }
});
