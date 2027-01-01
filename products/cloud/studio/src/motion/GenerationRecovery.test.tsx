// @vitest-environment happy-dom
import { Activity, act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { GenerationJob } from '../../../shared/gateway';
import { account, loginRedirect, signedIn } from '../../tests/guestLoginTestHarness';
import { useMediaThreads } from '../composer/mediaThreads';
import MediaConversation from '../super-agent/MediaConversation';
import { GenerationSurface } from '../router/GenerationSurface';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import * as popup from '../utils/hostedPopup';
import { simulateBrowserEvent } from '../utils/motionLaneTestUtils';
import { safeSessionStorage } from '../utils/safeStorage';
import { resetAccountSummaryCacheForTest } from './AccountSettings';
import { preloadAssetsPageSubsurfaces } from './AssetsPage';
import { armGuestStudioAutoSubmit, savePersistedStudioDraft } from './authRecoveryStore';
import { CreativeWorkspace } from './CreativeWorkspace';
import { generationSubmission } from './chatOwner';
import { closeMonetizationGate, getMonetizationGateSnapshot } from './monetization/monetizationGateBus';
import { beginPrivateOwnerVerification, getPrivateStorageEpoch, setPrivateSwrIdentity } from './swrCache';
import { useStudioDraftBoundary } from './useStudioDraftBoundary';
import { readWorkspacePage } from './workspacePageRouting';

const { generate, save, jobs, summary } = vi.hoisted(() => ({ generate: vi.fn(), save: vi.fn(), jobs: vi.fn(), summary: vi.fn() }));
vi.mock('./WorkspaceFrame', () => ({ useWorkspaceChrome: () => ({}), useOptionalWorkspaceChrome: () => ({}) }));
vi.mock('./assetClient', () => ({
  assetRequest: async (request: { action: string }, ...args: unknown[]) => {
    if (request.action === 'generate') return generate(request, ...args);
    if (request.action === 'retry_save') return save(request);
    if (request.action === 'jobs') return jobs();
    return { assets: [], total: 0, nextOffset: null };
  },
}));
vi.mock('./gatewayClient', () => ({
  gatewayRequest: async (route: string) => route.startsWith('account/summary') ? summary() : {},
  loadGateway: async () => ({
    models: [
      { id: 'opendesign:image', modelId: 'image', provider: 'opendesign', modality: 'image', label: 'Image', source: 'live', mode: 'text-to-image' },
      { id: 'opendesign:elevenlabs-music-v2', modelId: 'elevenlabs-music-v2', provider: 'opendesign', modality: 'audio', label: 'Music', source: 'live', mode: 'text-to-audio' },
    ],
    status: { providers: [{ id: 'opendesign', available: true, mediaEntitlement: 'included' }], routes: {} },
  }),
}));

const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
const image = '/create/text-to-image';
const music = '/sound/music';
const prompt = 'Late summer rain';
const submit = () => host.querySelector<HTMLButtonElement>('.om-creation-submit-button')!;
function Workspace() {
  const { studioDrafts, studioVisit } = useStudioDraftBoundary();
  const page = readWorkspacePage('', '', location.pathname);
  return <GenerationSurface><CreativeWorkspace active destination={page.studio} soundTab={page.soundTab}
    drafts={studioDrafts} visit={studioVisit} skill={null} hasProject={false} onNavigate={vi.fn()}
    onOpenStudio={vi.fn()} onCollection={vi.fn()} onExplore={vi.fn()} /></GenerationSurface>;
}

beforeAll(() => preloadAssetsPageSubsurfaces());

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  vi.spyOn(popup, 'hostedPopupApi', 'get').mockReturnValue('https://login.example.test');
  resetAccountSummaryCacheForTest();
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('authenticated');
  summary.mockReset().mockResolvedValue({ ...account, state: 'signed-in', authenticated: true, plan: 'plus' });
  jobs.mockReset().mockResolvedValue({ jobs: [] });
  save.mockReset();
  generate.mockReset().mockResolvedValue({ job: { id: 'new-job' } });
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  resetAccountSummaryCacheForTest();
  setPrivateSwrIdentity(null);
  setCachedCloudDisklessMode(null);
  safeSessionStorage()?.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([[image, true], [music, true], [image, false], [music, false]] as const)(
  'keeps text and sends once after the first account read fails on %s (popup: %s)', async (path, hosted) => {
    if (!hosted) vi.spyOn(popup, 'hostedPopupApi', 'get').mockReturnValue(null);
    history.replaceState(null, '', path);
    summary.mockRejectedValueOnce(Object.assign(new Error('Unavailable'), { status: 503 }));
    await act(async () => root.render(<Workspace />));
    expect(summary).toHaveBeenCalledOnce();
    const field = host.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, prompt);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(submit().disabled).toBe(hosted);
    await act(async () => {
      if (path === image) simulateBrowserEvent(window, new Event('focus'));
      else simulateBrowserEvent(document, new Event('visibilitychange'));
    });
    expect(host.querySelector('textarea')?.value).toBe(prompt);
    expect(submit().disabled).toBe(false);
    expect(summary).toHaveBeenCalledTimes(hosted ? 2 : 1);
    expect(generate).not.toHaveBeenCalled();
    await act(async () => submit().click());
    expect(generate).toHaveBeenCalledOnce();
    expect(generate.mock.calls[0][0]).toMatchObject({ prompt, modality: path === image ? 'image' : 'audio' });
    if (hosted) {
      const [request, workbench] = generate.mock.calls[0];
      expect(workbench).toBe(path === image ? 'design' : 'sound');
      expect(request.draftEpoch).toBe(getPrivateStorageEpoch());
      expect(request[generationSubmission].binding.owner).toEqual({ user: 'user-1', workspace: 'ws-1' });
    }
  },
);

async function prepareBatch(batchCount = 3, key = 'design/text-to-image') {
  history.replaceState(null, '', image);
  const model = 'opendesign:image';
  savePersistedStudioDraft(key, { prompt, modality: 'image', model, batchCount, references: [] });
  armGuestStudioAutoSubmit(key, model);
  await loginRedirect(key);
}

it('retries only the unfinished part of a resumed image batch in order with its original IDs', async () => {
  await prepareBatch();
  const uuid = vi.spyOn(crypto, 'randomUUID');
  const conflict = Object.assign(new Error('Conflict'), { status: 409 });
  generate.mockRejectedValueOnce(conflict).mockRejectedValueOnce(conflict)
    .mockResolvedValueOnce({ job: { id: 'first' } }).mockRejectedValueOnce(conflict);
  const retry = () => act(async () => Array.from(host.querySelectorAll('button')).find(b => b.textContent === 'Retry')!.click());
  const ids = () => generate.mock.calls.map(([request]) => request.requestId);
  await act(async () => root.render(<Workspace />));
  expect(generate).toHaveBeenCalledOnce();
  const [first] = ids();
  const originalIds = uuid.mock.results.map(result => result.value);
  await retry();
  expect(ids()).toEqual([first, first]);
  await retry();
  const second = ids()[3];
  expect(ids()).toEqual([first, first, first, second]);
  await retry();
  const third = ids()[5];
  expect(ids()).toEqual([first, first, first, second, second, third]);
  expect(new Set(ids()).size).toBe(3);
  expect(originalIds).toEqual(expect.arrayContaining([first, second, third]));
  // Cloud clears a fully accepted image prompt. A new batch requires a new prompt.
  const field = host.querySelector('textarea')!;
  expect(field.value).toBe('');
  expect(submit().disabled).toBe(true);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'New summer rain');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => submit().click());
  expect(ids()).toHaveLength(9);
  expect(new Set(ids()).size).toBe(6);
});

const renderBatch = (hidden = false) => act(async () => root.render(
  <Activity mode={hidden ? 'hidden' : 'visible'}><Workspace /></Activity>,
));

const button = (label: string) => Array.from(host.querySelectorAll('button')).find(b => b.textContent === label);
const click = (label: string) => act(async () => button(label)!.click());
const requestIds = () => generate.mock.calls.map(([request]) => request.requestId);
const recovered: GenerationJob = {
  id: 'second', state: 'failed', savePending: true, modality: 'image', prompt, parameters: {},
  model: { id: 'opendesign:image', provider: 'opendesign', modelId: 'image', label: 'Image', modality: 'image', source: 'live', mode: 'text-to-image' },
  createdAt: 1, updatedAt: 2, saveToLibrary: true, phase: 'save_failed', assets: [], requestHash: '',
};
const saved: GenerationJob = { ...recovered, state: 'completed', phase: 'completed', savePending: false, updatedAt: 4, libraryAssets: [{ assetId: 'asset', versionId: 'version' }] };

function HomeThread() {
  const media = useMediaThreads(false);
  useEffect(() => {
    if (!media.threads.length) media.append(undefined, [{ ...saved, id: 'thread' }],
      { kind: 'image', scene: 'text-to-image' }, { navigate: false });
  }, [media]);
  return media.threads[0] && <MediaConversation thread={media.threads[0]} media={media} active renderAgent={() => null} />;
}

async function recoverSecond(count: number, { job = recovered, home = false } = {}) {
  await prepareBatch(count, home ? 'media-thread/image/text-to-image' : undefined);
  const uuid = vi.spyOn(crypto, 'randomUUID');
  generate.mockResolvedValueOnce({ job: { ...saved, id: 'first' } }).mockRejectedValueOnce(new Error('Response lost'))
    .mockResolvedValueOnce({ job });
  if (home) await act(async () => root.render(<GenerationSurface><HomeThread /></GenerationSurface>));
  else await renderBatch();
  const ids = uuid.mock.results.map(result => result.value);
  const first = ids.indexOf(requestIds()[0]);
  const batch = ids.slice(first, first + count);
  expect(requestIds()).toEqual(batch.slice(0, 2));
  await click('Retry');
  expect(requestIds()).toEqual([batch[0], batch[1], batch[1]]);
  return batch;
}

it.each([false, true])('only generates the two remaining images after saving the recovered second job (save fails once: %s)', async fails => {
  const [first, second, third, fourth] = await recoverSecond(4);
  if (fails) {
    save.mockRejectedValueOnce(new Error('Save unavailable'));
    await click('Retry saving');
    await act(async () => submit().click());
    expect(requestIds()).toEqual([first, second, second]);
  }
  save.mockResolvedValueOnce({ job: saved });
  await click('Retry saving');
  expect(save).toHaveBeenLastCalledWith({ action: 'retry_save', jobId: 'second', requestId: 'save-second' });
  await click('Retry');
  expect(requestIds()).toEqual([first, second, second, third, fourth]);
  expect(new Set(requestIds()).size).toBe(4);
  expect(button('Retry')).toBeUndefined();
});

it('counts a recovered job saved from the Home media thread', async () => {
  const [first, second, third] = await recoverSecond(3, { home: true });
  save.mockResolvedValueOnce({ job: saved });
  await click('Retry save');
  await click('Retry');
  expect(requestIds()).toEqual([first, second, second, third]);
});

it('finishes a resumed batch when its last image is saved', async () => {
  const [first, second] = await recoverSecond(2);
  save.mockResolvedValueOnce({ job: { ...recovered, state: 'queued', phase: 'saving', updatedAt: 3 } });
  await click('Retry saving');
  expect(button('Retry')?.disabled).toBe(true);
  jobs.mockResolvedValue({ jobs: [saved] });
  await act(async () => simulateBrowserEvent(document, new Event('visibilitychange')));
  expect(button('Retry')).toBeUndefined();
  expect(host.querySelector('textarea')?.value).toBe('');
  expect(requestIds()).toEqual([first, second, second]);
});

it.each(['failed', 'cancelled'] as const)('replaces only the recovered %s job ID when there is nothing to save', async state => {
  const [first, second, third] = await recoverSecond(3, { job: { ...recovered, state, savePending: false } });
  await click('Retry');
  const ids = requestIds();
  expect(ids).toEqual([first, second, second, ids[3], third]);
  expect(new Set(ids).size).toBe(4);
});

it('drops the interrupted batch if the account changes while saving', async () => {
  await recoverSecond(4);
  const pending = Promise.withResolvers<unknown>();
  save.mockReturnValueOnce(pending.promise);
  await click('Retry saving');
  await act(async () => { setPrivateSwrIdentity({ ...signedIn, userId: 'other' }); });
  await act(async () => pending.resolve({ job: saved }));
  expect(button('Retry')).toBeUndefined();
  expect(generate).toHaveBeenCalledTimes(3);
});

it.each(['same', 'different'])('resumes a pending batch only for the same workspace (%s)', async workspace => {
  await prepareBatch();
  const second = Promise.withResolvers<unknown>();
  generate.mockResolvedValueOnce({ job: { id: 'first', state: 'queued' } }).mockReturnValueOnce(second.promise);
  await renderBatch();
  expect(generate).toHaveBeenCalledTimes(2);
  await act(async () => beginPrivateOwnerVerification());
  await renderBatch(true);
  await act(async () => second.resolve({ job: { id: 'second', state: 'queued' } }));
  expect(generate).toHaveBeenCalledTimes(2);
  await act(async () => { setPrivateSwrIdentity(workspace === 'same' ? signedIn : { ...signedIn, workspaceId: 'other' }); });
  await renderBatch();
  expect(generate).toHaveBeenCalledTimes(workspace === 'same' ? 3 : 2);
  if (workspace === 'same') {
    expect(host.querySelector('textarea')?.value).toBe('');
    expect(generate.mock.calls[2][0][generationSubmission]).toBe(generate.mock.calls[0][0][generationSubmission]);
  }
});

it.each(['verification', 'billing', 'failed', 'cancelled'])(
  'keeps the unfinished image IDs when Generate follows %s', async interruption => {
    await prepareBatch();
    generate.mockResolvedValueOnce({ job: { id: 'first', state: 'queued' } });
    if (interruption === 'verification') generate.mockRejectedValueOnce(new Error('Response lost'));
    else if (interruption === 'billing') generate.mockRejectedValueOnce(Object.assign(new Error('Insufficient balance'), { status: 402 }));
    else generate.mockResolvedValueOnce({ job: { id: 'second', state: interruption } });
    const uuid = vi.spyOn(crypto, 'randomUUID');
    await renderBatch();
    const originalIds = uuid.mock.results.map(result => result.value);
    expect(generate).toHaveBeenCalledTimes(2);
    if (interruption === 'verification') {
      await act(async () => beginPrivateOwnerVerification());
      await renderBatch(true);
      await act(async () => { setPrivateSwrIdentity(signedIn); });
      await renderBatch();
    } else if (interruption === 'billing') {
      expect(getMonetizationGateSnapshot()?.kind).toBe('balance');
      closeMonetizationGate();
    }
    expect(host.querySelector('textarea')?.value).toBe(prompt);
    await act(async () => submit().click());
    const ids = generate.mock.calls.map(([request]) => request.requestId);
    if (interruption === 'failed' || interruption === 'cancelled') {
      // The gateway returns the ended job again for its old ID. Only that item gets a new one.
      expect(new Set(ids).size).toBe(4);
      expect(ids).toHaveLength(4);
    } else {
      expect(ids).toEqual([ids[0], ids[1], ids[1], ids[3]]);
      expect(new Set(ids).size).toBe(3);
      expect(originalIds).toEqual(expect.arrayContaining(ids));
    }
    expect(host.querySelector('textarea')?.value).toBe('');
  },
);
