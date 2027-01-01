// @vitest-environment happy-dom
import { Activity, act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { GenerationJob } from '../../../shared/gateway';
import { account, loginRedirect, signedIn } from '../../tests/guestLoginTestHarness';
import { useMediaThreads } from '../composer/mediaThreads';
import HomeMediaComposer from '../super-agent/HomeMediaComposer';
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
import { beginGuestAction } from './guestAction';
import { closeMonetizationGate, getMonetizationGateSnapshot } from './monetization/monetizationGateBus';
import { beginPrivateOwnerVerification, dispatchPrivateAccountChanged, getPrivateStorageEpoch, setPrivateSwrIdentity } from './swrCache';
import { useStudioDraftBoundary } from './useStudioDraftBoundary';
import { readWorkspacePage } from './workspacePageRouting';

const { generate, resume, save, jobs, summary, mediaThreads } = vi.hoisted(() => ({ generate: vi.fn(), resume: vi.fn(), save: vi.fn(), jobs: vi.fn(), summary: vi.fn(), mediaThreads: vi.fn() }));
vi.mock('./WorkspaceFrame', () => ({ useWorkspaceChrome: () => ({}), useOptionalWorkspaceChrome: () => ({}) }));
vi.mock('./assetClient', () => ({
  assetRequest: async (request: { action: string }, ...args: unknown[]) => {
    if (request.action === 'generate') return generate(request, ...args);
    if (request.action === 'resume') return resume(request);
    if (request.action === 'retry_save') return save(request);
    if (request.action === 'jobs') return jobs();
    return { assets: [], total: 0, nextOffset: null };
  },
}));
vi.mock('./gatewayClient', () => ({
  gatewayRequest: async (route: string, method: string, body: unknown) => {
    if (route === 'media-threads') return mediaThreads(method, body);
    return route.startsWith('account/summary') ? summary() : {};
  },
  loadGateway: async () => ({
    models: [
      { id: 'opendesign:image', modelId: 'image', provider: 'opendesign', modality: 'image', label: 'Image', source: 'live', mode: 'text-to-image',
        generationOptions: { delivery: 'provider', fields: [
          { key: 'quality', label: 'Quality', kind: 'choice', default: 'medium', choices: [{ value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }] },
        ] } },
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
  mediaThreads.mockReset();
  resume.mockReset();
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
const remote: GenerationJob = { ...recovered, phase: 'failed', savePending: false, remoteId: 'original' };
const saved: GenerationJob = { ...recovered, state: 'completed', phase: 'completed', savePending: false, updatedAt: 4, libraryAssets: [{ assetId: 'asset', versionId: 'version' }] };

function HomeThread() {
  const media = useMediaThreads(false);
  useEffect(() => {
    if (!media.threads.length) media.append(undefined, [{ ...saved, id: 'thread' }],
      { kind: 'image', scene: 'text-to-image' }, { navigate: false });
  }, [media]);
  return media.threads[0] && <MediaConversation thread={media.threads[0]} media={media} active renderAgent={() => null} />;
}

async function recoverSecond(count: number, { job = recovered, home = false, direct = false } = {}) {
  await prepareBatch(count, home ? 'media-thread/image/text-to-image' : undefined);
  const uuid = vi.spyOn(crypto, 'randomUUID');
  generate.mockResolvedValueOnce({ job: { ...saved, id: 'first' } });
  if (!direct) generate.mockRejectedValueOnce(new Error('Response lost'));
  generate.mockResolvedValueOnce({ job });
  if (home) await act(async () => root.render(<GenerationSurface><HomeThread /></GenerationSurface>));
  else await renderBatch();
  const ids = uuid.mock.results.map(result => result.value);
  const first = ids.indexOf(requestIds()[0]);
  const batch = ids.slice(first, first + count);
  expect(requestIds()).toEqual(batch.slice(0, 2));
  if (direct) return batch;
  await click('Retry');
  expect(requestIds()).toEqual([batch[0], batch[1], batch[1]]);
  return batch;
}

it.each([[false, false], [false, true], [true, false], [true, true]] as const)(
  'counts a successful original task check toward the batch (Home thread: %s, direct: %s)', async (home, direct) => {
    const [first, second, third, fourth] = await recoverSecond(4, { job: remote, home, direct });
    resume.mockResolvedValueOnce({ job: saved });
    await click('Check original task');
    await click('Retry');
    expect(new Set(requestIds()).size).toBe(4);
    expect(requestIds()).toEqual([first, second, ...(direct ? [] : [second]), third, fourth]);
    expect(button('Retry')).toBeUndefined();
  },
);

it.each([false, true])('waits for a final failure before replacing the original task (Home thread: %s)', async home => {
  const [first, second, third, fourth] = await recoverSecond(4, { job: remote, home, direct: true });
  const check = Promise.withResolvers<unknown>();
  resume.mockReturnValueOnce(check.promise);
  await click('Check original task');
  const generateButton = home ? host.querySelector<HTMLButtonElement>('.om-sa-send-btn')! : submit();
  expect(generateButton.disabled).toBe(true);
  expect(button('Retry')?.disabled).toBe(true);
  await act(async () => generateButton.click());
  await click('Retry');
  expect(requestIds()).toEqual([first, second]);
  await act(async () => check.resolve({ job: { ...remote, remoteTerminal: true, updatedAt: 3 } }));
  await click('Retry');
  expect(requestIds()).toEqual([first, second, requestIds()[2], third, fourth]);
  expect(new Set(requestIds()).size).toBe(5);
});

async function renderHomeBatch(count: number) {
  await prepareBatch(count, 'home-image/text-to-image');
  const onJobs = vi.fn();
  generate.mockImplementation(({ requestId }) => ({ job: { ...saved, id: requestId } }));
  await act(async () => root.render(<GenerationSurface>
    <HomeMediaComposer kind="image" active guest={false} scrollRef={{ current: null }} onJobs={onJobs} onChange={vi.fn()} />
  </GenerationSurface>));
  return onJobs;
}

for (const home of [false, true]) {
  const surface = home ? 'Home' : 'Studio';
  const key = home ? 'home-image/text-to-image' : 'design/text-to-image';
  const onJobs = vi.fn();
  const render = (hidden = false) => act(async () => root.render(
    <Activity mode={hidden ? 'hidden' : 'visible'}>{home ? <GenerationSurface>
      <HomeMediaComposer kind="image" active guest={false} scrollRef={{ current: null }} onJobs={onJobs} onChange={vi.fn()} />
    </GenerationSurface> : <Workspace />}</Activity>,
  ));
  const start = async () => {
    onJobs.mockClear();
    await prepareBatch(4, key);
    const uuid = vi.spyOn(crypto, 'randomUUID');
    generate.mockImplementation(({ requestId }) => ({ job: { ...saved, id: requestId } }));
    await render();
    const ids = uuid.mock.results.map(result => result.value);
    const first = ids.indexOf(requestIds()[0]);
    return ids.slice(first, first + 4);
  };

  it.each([false, true])(`keeps ${surface} recovery available through a balance refresh (remote: %s)`, async check => {
    generate.mockResolvedValueOnce({ job: { ...saved, id: 'first' } }).mockResolvedValueOnce({ job: check ? remote : recovered });
    const ids = await start();
    await act(async () => dispatchPrivateAccountChanged(false));
    const action = check ? 'Check original task' : 'Retry saving';
    expect(button(action)).toBeDefined();
    expect(button('Retry')?.disabled).toBe(true);
    (check ? resume : save).mockResolvedValueOnce({ job: saved });
    await click(action);
    await click('Retry');
    expect(requestIds()).toEqual(ids);
    expect(new Set(requestIds()).size).toBe(4);
    if (home) {
      expect(onJobs).toHaveBeenCalledOnce();
      expect(onJobs.mock.calls[0][0].map((job: GenerationJob) => job.id)).toEqual(['first', 'second', ...ids.slice(2)]);
    }
  });

  it.each(['hide', 'unmount', 'return before response'])(`keeps the original ${surface} batch when leaving during the first request (%s)`, async change => {
    const first = Promise.withResolvers<unknown>();
    generate.mockReturnValueOnce(first.promise);
    const ids = await start();
    expect(requestIds()).toEqual(ids.slice(0, 1));
    if (change === 'hide') await render(true);
    else await act(async () => root.render(null));
    for (const id of ids) {
      expect(JSON.stringify(sessionStorage)).not.toContain(id);
      expect(JSON.stringify(localStorage)).not.toContain(id);
    }
    const finish = () => act(async () => first.resolve({ job: { ...saved, id: ids[0] } }));
    if (change !== 'return before response') await finish();
    if (change !== 'hide') expect(generate).toHaveBeenCalledOnce();
    await render();
    if (change !== 'hide') {
      expect(button('Retry')?.disabled).toBe(false);
      await click('Retry');
    }
    if (change === 'return before response') await finish();
    expect([...new Set(requestIds())]).toEqual(ids);
    expect(requestIds()).toHaveLength(change === 'return before response' ? 5 : 4);
    expect(host.querySelector<HTMLTextAreaElement>('textarea:not([disabled])')?.value).toBe('');
    if (home) {
      expect(onJobs).toHaveBeenCalledOnce();
      expect(onJobs.mock.calls[0][0].map((job: GenerationJob) => job.id)).toEqual(ids);
    }
  });

  it.each([false, true])(`reuses IDs only for unchanged settings after reopening ${surface} (edit: %s)`, async edit => {
    history.replaceState(null, '', image);
    setPrivateSwrIdentity(signedIn);
    const model = 'opendesign:image';
    savePersistedStudioDraft(key, { prompt, modality: 'image', model, batchCount: 4, references: [] });
    await render();
    const settings = () => host.querySelector<HTMLButtonElement>('.om-image-settings-trigger')!;
    await act(async () => settings().click());
    const quality = () => document.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Quality"] button');
    await act(async () => quality()[1].click());
    const second = Promise.withResolvers<unknown>();
    generate.mockResolvedValueOnce({ job: { ...saved, id: 'first' } }).mockReturnValueOnce(second.promise)
      .mockImplementation(({ requestId }) => ({ job: { ...saved, id: requestId } }));
    armGuestStudioAutoSubmit(key, model);
    const confirm = beginGuestAction(key, 'image');
    await act(async () => { expect(confirm()).toBe(true); });
    expect(requestIds()).toHaveLength(2);
    await act(async () => root.render(null));
    await render();
    expect(host.querySelector<HTMLTextAreaElement>('textarea:not([disabled])')?.value).toBe(prompt);
    await act(async () => settings().click());
    expect(quality()[1].getAttribute('aria-pressed')).toBe('true');
    expect(button('Retry')?.disabled).toBe(false);
    if (edit) {
      await act(async () => quality()[0].click());
      expect(button('Retry')).toBeUndefined();
      await act(async () => (home ? host.querySelector<HTMLButtonElement>('.om-sa-send-btn')! : submit()).click());
    } else await click('Retry');
    await act(async () => second.resolve({ job: saved }));
    expect(new Set(requestIds()).size).toBe(edit ? 6 : 4);
    if (!edit) expect(requestIds()[2]).toBe(requestIds()[1]);
    for (const [request] of generate.mock.calls.slice(2)) expect(request.parameters.quality).toBe(edit ? 'medium' : 'high');
  });

  it(`does not replay accepted ${surface} images when returning during the second response`, async () => {
    const second = Promise.withResolvers<unknown>();
    generate.mockResolvedValueOnce({ job: { ...saved, id: 'first' } }).mockReturnValueOnce(second.promise);
    const ids = await start();
    await act(async () => root.render(null));
    await render();
    if (home) expect(host.querySelectorAll('.om-creation-job[data-state="completed"]')).toHaveLength(1);
    const replay = Promise.withResolvers<unknown>();
    generate.mockReturnValueOnce(replay.promise);
    await click('Retry');
    await act(async () => second.resolve({ job: saved }));
    expect(requestIds()).toEqual([ids[0], ids[1], ids[1]]);
    await act(async () => replay.resolve({ job: { ...saved, id: ids[1] } }));
    expect(requestIds()).toEqual([ids[0], ids[1], ...ids.slice(1)]);
    expect(new Set(requestIds()).size).toBe(4);
    if (home) expect(onJobs.mock.calls[0][0].map((job: GenerationJob) => job.id)).toEqual(['first', ...ids.slice(1)]);
  });

  it(`delivers the accepted ${surface} image after leaving during the next request`, async () => {
    const second = Promise.withResolvers<unknown>();
    generate.mockResolvedValueOnce({ job: { ...saved, id: 'first', state: 'queued', phase: 'queued', libraryAssets: [] } })
      .mockReturnValueOnce(second.promise);
    const ids = await start();
    await act(async () => root.render(null));
    await act(async () => second.reject(new Error('Response lost')));
    await render();
    if (home) expect(onJobs.mock.calls[0][0]).toMatchObject([{ id: 'first' }]);
    else expect(host.querySelectorAll('.om-placeholder-tile[data-state="queued"]')).toHaveLength(1);
    await click('Retry');
    expect(new Set(requestIds()).size).toBe(4);
    if (home) expect(onJobs.mock.calls.flatMap(([jobs]) => jobs.map((job: GenerationJob) => job.id))).toEqual(['first', ...ids.slice(1)]);
    else expect(host.querySelectorAll('.om-placeholder-tile[data-state="queued"]')).toHaveLength(1);
  });

  it(`can check a missing ${surface} recovery job with its original request ID`, async () => {
    generate.mockResolvedValueOnce({ job: remote });
    const ids = await start();
    expect(button('Retry')?.disabled).toBe(true);
    await act(async () => root.render(null));
    await render();
    expect(button('Retry')?.disabled).toBe(false);
    await click('Retry');
    expect(requestIds()).toEqual([ids[0], ...ids]);
    expect(new Set(requestIds()).size).toBe(4);
    if (home) expect(onJobs.mock.calls[0][0]).toHaveLength(4);
  });

  it(`does not offer a detached ${surface} batch for an edited draft`, async () => {
    generate.mockRejectedValueOnce(new Error('Response lost'));
    const ids = await start();
    expect(button('Retry')).toBeDefined();
    const field = host.querySelector<HTMLTextAreaElement>('textarea:not([disabled])')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'New prompt');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => root.render(null));
    await render();
    expect(host.querySelector<HTMLTextAreaElement>('textarea:not([disabled])')?.value).toBe('New prompt');
    expect(button('Retry')).toBeUndefined();
    expect(requestIds()).toEqual(ids.slice(0, 1));
  });

  it.each(['account', 'workspace', 'sign-out'])(`discards a detached ${surface} batch on %s even if the owner returns`, async change => {
    const first = Promise.withResolvers<unknown>();
    generate.mockReturnValueOnce(first.promise);
    const ids = await start();
    await act(async () => root.render(null));
    if (change === 'sign-out') setPrivateSwrIdentity(null, true);
    else setPrivateSwrIdentity({ ...signedIn, [change === 'account' ? 'userId' : 'workspaceId']: 'other' });
    setPrivateSwrIdentity(signedIn);
    savePersistedStudioDraft(key, { prompt, modality: 'image', model: 'opendesign:image', batchCount: 4, references: [] });
    await render();
    await act(async () => first.resolve({ job: saved }));
    expect(button('Retry')).toBeUndefined();
    expect(requestIds()).toEqual(ids.slice(0, 1));
    expect(onJobs).not.toHaveBeenCalled();
  });
}

function HomeWithConversation() {
  const media = useMediaThreads(false);
  return <>
    <output>{media.threads.length}</output>
    {media.active
      ? <MediaConversation thread={media.active} media={media} active renderAgent={() => null} />
      : <HomeMediaComposer kind="image" active guest={false} scrollRef={{ current: null }} onChange={vi.fn()}
          onJobs={(batch, tool) => media.append(undefined, batch, tool)} />}
  </>;
}

const acceptedImage = ({ requestId }: { requestId: string }) => ({
  job: { ...saved, id: 'job-' + requestId, libraryAssets: [{ assetId: requestId, versionId: 'v1' }] },
});
const images = () => [...host.querySelectorAll<HTMLAnchorElement>('.mc-download')].map(link => link.href);

it.each([402, 503, undefined])('shows accepted Home images and extends the same turn after Retry (status %s)', async status => {
  summary.mockResolvedValue({ ...account, userId: signedIn.userId, state: 'signed-in', authenticated: true, plan: 'plus' });
  await prepareBatch(4, 'home-image/text-to-image');
  const error = Object.assign(new Error(status === 402 ? 'Insufficient balance' : 'Unavailable'), { status });
  generate.mockImplementationOnce(acceptedImage).mockRejectedValueOnce(error).mockImplementation(acceptedImage);
  await act(async () => root.render(<GenerationSurface><HomeWithConversation /></GenerationSurface>));
  expect(requestIds()).toHaveLength(2);
  if (status === 402) {
    expect(getMonetizationGateSnapshot()?.kind).toBe('balance');
    closeMonetizationGate();
  }
  expect(images()).toEqual([expect.stringContaining(requestIds()[0])]);
  expect(host.querySelector<HTMLTextAreaElement>('textarea:not([disabled])')?.value).toBe(prompt);
  await click('Retry');
  const ids = [...new Set(requestIds())];
  expect(ids).toHaveLength(4);
  expect(requestIds()).toEqual([ids[0], ids[1], ...ids.slice(1)]);
  expect(host.querySelector('output')?.textContent).toBe('1');
  expect(host.querySelectorAll('.mc-feed article')).toHaveLength(1);
  expect(images()).toEqual(ids.map(id => expect.stringContaining(id)));
  expect(button('Retry')).toBeUndefined();
});

it('delivers only newly accepted images on successive Home retries', async () => {
  const lost = new Error('Response lost');
  generate.mockImplementationOnce(acceptedImage).mockRejectedValueOnce(lost)
    .mockImplementationOnce(acceptedImage).mockRejectedValueOnce(lost);
  const onJobs = await renderHomeBatch(4);
  expect(onJobs.mock.calls[0][0]).toHaveLength(1);
  await click('Retry');
  expect(onJobs.mock.calls[1][0]).toHaveLength(1);
  await click('Retry');
  const ids = [...new Set(requestIds())];
  expect(ids).toHaveLength(4);
  expect(onJobs.mock.calls.map(([batch]) => batch.map((job: GenerationJob) => job.id)))
    .toEqual([['job-' + ids[0]], ['job-' + ids[1]], ids.slice(2)]);
});

it('restores accepted images to their original media turn when leaving during a follow-up', async () => {
  await prepareBatch(4, 'media-thread/image/text-to-image');
  const second = Promise.withResolvers<unknown>();
  generate.mockImplementationOnce(acceptedImage).mockReturnValueOnce(second.promise).mockImplementation(acceptedImage);
  const render = () => act(async () => root.render(<GenerationSurface><HomeThread /></GenerationSurface>));
  await render();
  expect(requestIds()).toHaveLength(2);
  await act(async () => root.render(null));
  await act(async () => second.resolve(acceptedImage({ requestId: requestIds()[1] })));
  await render();
  expect(images().slice(1)).toEqual(requestIds().map(id => expect.stringContaining(id)));
  await click('Retry');
  expect(new Set(requestIds()).size).toBe(4);
  expect(host.querySelectorAll('.mc-feed article')).toHaveLength(2);
  expect(images().slice(1)).toEqual(requestIds().map(id => expect.stringContaining(id)));
});

function ReopenedThread() {
  const media = useMediaThreads();
  return media.active && <MediaConversation thread={media.active} media={media} active renderAgent={() => null} />;
}

it.each([[false, false], [true, false], [false, true], [true, true]] as const)(
  'delivers a recovered thread image once when Retry precedes job details (save pending: %s, details first: %s)', async (pending, detailsFirst) => {
    summary.mockResolvedValue({ ...account, userId: signedIn.userId, state: 'signed-in', authenticated: true, plan: 'plus' });
    const [one, two] = await recoverSecond(2, { home: true, direct: true, job: remote });
    const first = { ...saved, id: 'first', libraryAssets: [{ assetId: 'first', versionId: 'v1' }] };
    const turns = () => mediaThreads.mock.calls.flatMap(([method, body]) => method === 'POST' && body.id === 'thread' ? [body.turn] : []);
    expect(turns().map(turn => turn.ids)).toEqual([['first', 'second']]);

    await act(async () => root.render(null));
    dispatchPrivateAccountChanged(false);
    history.replaceState(null, '', '#media-thread');
    mediaThreads.mockResolvedValue({ threads: [{ id: 'thread', turns: turns() }] });
    const details = Promise.withResolvers<unknown>();
    jobs.mockReturnValue(details.promise);
    const retry = Promise.withResolvers<unknown>();
    generate.mockReturnValueOnce(retry.promise);
    await act(async () => root.render(<GenerationSurface><ReopenedThread /></GenerationSurface>));
    await click('Retry');
    expect(requestIds()).toEqual([one, two, two]);
    const load = () => act(async () => details.resolve({ jobs: [first, remote] }));
    if (detailsFirst) await load();
    await act(async () => retry.resolve({ job: pending ? { ...recovered, updatedAt: 3 } : saved }));
    if (!detailsFirst) await load();
    if (pending) {
      expect(button('Retry')?.disabled).toBe(true);
      save.mockResolvedValueOnce({ job: saved });
      await click('Retry save');
    }
    expect(turns().map(turn => turn.ids)).toEqual([['first', 'second']]);
    expect(images()).toEqual([expect.stringContaining('first'), expect.stringContaining('asset')]);
    expect(button('Retry')).toBeUndefined();
  },
);

it('offers Retry saving on Home when replay recovers the first image', async () => {
  generate.mockRejectedValueOnce(new Error('Response lost')).mockResolvedValueOnce({ job: { ...recovered, id: 'first' } });
  const onJobs = await renderHomeBatch(4);
  const [first] = requestIds();
  await click('Retry');
  expect(requestIds()).toEqual([first, first]);
  expect(onJobs).not.toHaveBeenCalled();
  expect(button('Retry saving')).toBeDefined();
  save.mockResolvedValueOnce({ job: { ...saved, id: 'first' } });
  await click('Retry saving');
  expect(save).toHaveBeenCalledWith({ action: 'retry_save', jobId: 'first', requestId: 'save-first' });
  await click('Retry');
  expect(requestIds()).toHaveLength(5);
  expect(new Set(requestIds()).size).toBe(4);
  expect(onJobs).toHaveBeenCalledOnce();
  expect(onJobs.mock.calls[0][0].map((job: GenerationJob) => job.id)).toEqual(['first', ...requestIds().slice(2)]);
  expect(button('Retry')).toBeUndefined();
});

it.each([2, 4])('keeps all %i images together when checking the second job on Home', async count => {
  const first = { ...saved, id: 'first' };
  generate.mockResolvedValueOnce({ job: first }).mockResolvedValueOnce({ job: remote });
  const onJobs = await renderHomeBatch(count);
  expect(onJobs).not.toHaveBeenCalled();
  resume.mockResolvedValueOnce({ job: saved });
  await click('Check original task');
  if (count > 2) await click('Retry');
  expect(new Set(requestIds()).size).toBe(count);
  expect(onJobs).toHaveBeenCalledOnce();
  expect(onJobs.mock.calls[0][0]).toHaveLength(count);
  expect(onJobs.mock.calls[0][0].slice(0, 2)).toEqual([first, saved]);
  expect(host.querySelector('textarea')?.value).toBe('');
  expect(button('Retry')).toBeUndefined();
});

it.each(['account', 'workspace', 'sign-out'])('drops a pending Home check after a change of %s', async change => {
  generate.mockResolvedValueOnce({ job: { ...saved, id: 'first' } }).mockResolvedValueOnce({ job: remote });
  const onJobs = await renderHomeBatch(2);
  const check = Promise.withResolvers<unknown>();
  resume.mockReturnValueOnce(check.promise);
  await click('Check original task');
  await act(async () => {
    if (change === 'sign-out') setPrivateSwrIdentity(null, true);
    else setPrivateSwrIdentity({ ...signedIn, [change === 'account' ? 'userId' : 'workspaceId']: 'other' });
  });
  await act(async () => check.resolve({ job: saved }));
  expect(onJobs).not.toHaveBeenCalled();
  expect(button('Retry')).toBeUndefined();
  expect(new Set(requestIds()).size).toBe(2);
});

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
