// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { account, loginRedirect } from '../../tests/guestLoginTestHarness';
import { GenerationSurface } from '../router/GenerationSurface';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import * as popup from '../utils/hostedPopup';
import { simulateBrowserEvent } from '../utils/motionLaneTestUtils';
import { safeSessionStorage } from '../utils/safeStorage';
import { resetAccountSummaryCacheForTest } from './AccountSettings';
import { armGuestStudioAutoSubmit, savePersistedStudioDraft } from './authRecoveryStore';
import { CreativeWorkspace } from './CreativeWorkspace';
import { setPrivateSwrIdentity } from './swrCache';
import { useStudioDraftBoundary } from './useStudioDraftBoundary';
import { readWorkspacePage } from './workspacePageRouting';

const { generate, summary } = vi.hoisted(() => ({ generate: vi.fn(), summary: vi.fn() }));
vi.mock('./WorkspaceFrame', () => ({ useWorkspaceChrome: () => ({}), useOptionalWorkspaceChrome: () => ({}) }));
vi.mock('./assetClient', () => ({
  assetRequest: async (request: { action: string }, ...args: unknown[]) => request.action === 'generate'
    ? generate(request, ...args) : { jobs: [], assets: [], total: 0, nextOffset: null },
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

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({})));
  vi.spyOn(popup, 'hostedPopupApi', 'get').mockReturnValue('https://login.example.test');
  resetAccountSummaryCacheForTest();
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('authenticated');
  summary.mockReset().mockResolvedValue({ ...account, state: 'signed-in', authenticated: true, plan: 'plus' });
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
    if (hosted) expect(generate.mock.calls[0][1].binding.owner).toEqual({ user: 'user-1', workspace: 'ws-1' });
  },
);

it('retries only the unfinished part of a resumed image batch in order with its original IDs', async () => {
  history.replaceState(null, '', image);
  const key = 'design/text-to-image';
  const model = 'opendesign:image';
  savePersistedStudioDraft(key, { prompt, modality: 'image', model, batchCount: 3, references: [] });
  armGuestStudioAutoSubmit(key, model);
  await loginRedirect(key);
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
