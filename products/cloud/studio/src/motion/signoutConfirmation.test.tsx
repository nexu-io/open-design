// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { preloadAllWorkspacePages } from '../router/lazyPages';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { claimHostedPopup } from '../utils/hostedPopup';
import { navigateWorkspaceHistory } from '../utils/workspaceHistory';
import { isDesktopApp } from '../utils/platformHost';
import { localPreferences } from '../../../packages/opentv-studio/web/src/store/preferences';
import { findScenario } from '../../../shared/scenarios';
import { STUDIO_DRAFT_OWNER_KEY } from '../../../shared/draft-carry';
import { PRIVATE_SCOPE_STORAGE_KEY, STUDIO_LOGOUT_REVISION } from './privateAccountStorage';
import { armGuestStudioAutoSubmit, hasPendingGuestStudioAutoSubmit, ODI_LOGIN_INTENT_KEY, readPersistedStudioDrafts, savePersistedStudioDraft, STUDIO_DRAFTS_STORAGE_KEY } from './authRecoveryStore';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { $getRoot, getNearestEditorFromDOMNode } from 'lexical';
import { getHostedAccountState, markHostedAccountSignedOut, resetAccountSummaryCacheForTest, syncHostedAccountAfterSignIn } from './AccountSettings';
import { uploadLibraryAsset } from './assetClient';
import * as handoff from './superAgentHandoff';
import * as popupAuth from './popupAuth';
import { consumeSuperAgentHandoff, holdSuperAgentHandoff } from './superAgentHandoff';
import { consumeAdsHeroGuestDraft, consumeAdsStudioSeed, peekAdsStudioSeed, saveAdsHeroGuestDraft, saveRunVisualSeed, setAdsStudioSeed } from '../scenario/adsStudioSeed';
import { makeSnapshot } from './personalAgentFixtures';
import { findTechniqueStudio } from '../../../shared/studio-catalog';
import { MotionApp } from './MotionApp';
import { SignoutConfirmation } from './SignoutConfirmation';
import { SkillsPage } from './SkillsPage';
import { useRequestSignout } from './unsentContent';
import * as lane from './odSilentSignIn';
import { beginPrivateOwnerVerification, dispatchPrivateAccountChanged, setPrivateSwrIdentity } from './swrCache';
import { mockDraftUpload, uploadDraftAttachment } from './workspaceDraftTestHelpers';

vi.mock('./videoLastFrame', () => ({ captureVideoLastFrame: async () => new File(['frame'], 'frame.png') }));
vi.mock('./assetClient', async original => ({
  ...await original<typeof import('./assetClient')>(),
  uploadLibraryAsset: vi.fn(async () => ({ id: 'frame', currentVersionId: 'v1', name: 'Last frame' })),
}));

type RemoteListener = Parameters<typeof import('./swrCache').subscribeRemoteAccountChange>[0];
const remoteListeners = vi.hoisted(() => new Set<RemoteListener>());
vi.mock('./swrCache', async original => ({
  ...await original<typeof import('./swrCache')>(),
  subscribeRemoteAccountChange(listener: RemoteListener) {
    remoteListeners.add(listener);
    return () => remoteListeners.delete(listener);
  },
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const chat = {
  id: '22222222-2222-4222-8222-222222222222', title: 'Logo animation', state: 'idle', engine: 'pilot',
  createdAt: 1000, updatedAt: 2000, artifacts: [], approvals: [],
  messages: [{ id: 'one', role: 'user', text: 'Already sent', status: 'completed', createdAt: 1001 }],
};
const editors = [
  ['/explore', '.om-home-agent-input'],
  ['/agent', '.om-sa-composer-editor'],
  ['/agent/' + chat.id, '.om-sa-composer-editor'],
  ['/create/text-to-image', '.om-media-prompt'],
  ['/create/text-to-video', '.om-media-prompt'],
  ['/audio/music', '.om-sound-prompt-block textarea'],
] as const;
let root: Root, host: HTMLDivElement, pending: AbortController;
const logout = vi.fn((): Response | Promise<Response> => Response.json({ ok: true }));
const sendTurn = vi.fn((): Response | Promise<Response> => Response.json({ state: makeSnapshot() }));
const ada = { authenticated: true, user: { id: 'ada', name: 'Ada' }, activeWorkspace: { id: 'ws' } };
let account = ada;
const models = ['image', 'video', 'audio'].map(modality => ({
  id: 'opendesign:' + modality, provider: 'opendesign', modelId: modality, label: modality, modality,
  ...(modality === 'video' && { generationOptions: { fields: [
    { kind: 'text', key: 'negative_prompt', label: 'Negative prompt' },
    { kind: 'number', key: 'duration', label: 'Duration', default: 5, min: 1, max: 10 },
  ] } }),
  source: 'live', mode: 'text-to-' + modality, ...(modality === 'image' && { supportsImageReference: true, maxInputImages: 3 }),
}));
type GenerationInput = { modality: string; prompt: string };
function generation(args: GenerationInput, state: string) {
  return {
    id: 'new-job', state, modality: args.modality, prompt: args.prompt, parameters: {}, assets: [],
    model: models.find(model => model.modality === args.modality), createdAt: Date.now(), updatedAt: Date.now(),
  };
}
const generate = vi.fn((args: GenerationInput) => generation(args, 'completed'));
const jobs = vi.fn((): (ReturnType<typeof generation> & { saveToLibrary?: boolean })[] => []);
const api = vi.fn(async (input: string, init?: RequestInit) => {
  const { pathname } = new URL(input, location.origin);
  if (pathname.endsWith('/account/summary') || pathname === '/auth/session') return Response.json(account);
  if (pathname === '/auth/logout' && init?.method === 'POST') return logout();
  if (pathname.endsWith('/settings/account')) return Response.json({ state: 'signed-in', userId: account.user.id, authMode: 'oidc', name: account.user.name });
  if (pathname.endsWith('/personal-agent/turns') && init?.method === 'POST') return sendTurn();
  if (pathname.endsWith('/personal-agent')) return Response.json(makeSnapshot());
  if (pathname.endsWith('/models/status')) return Response.json({ providers: [{ id: 'opendesign', available: true }], routes: {} });
  if (pathname.endsWith('/models/catalog')) return Response.json({ models: [...models,
    { ...models[2], id: 'opendesign:second', modelId: 'second', label: 'Second' },
  ] });
  if (pathname.endsWith('/phase1/call')) {
    const args = JSON.parse(String(init?.body)).arguments;
    if (args?.action === 'scenario' && args.scenario.command === 'list') return Response.json({ runs: [] });
    if (args?.action === 'generate') return Response.json({ job: generate(args) });
    if (args?.action === 'jobs') return Response.json({ jobs: jobs() });
    if (args?.action === 'list' && ['/audio/music', '/create/text-to-video'].includes(location.pathname)) {
      const audio = location.pathname === '/audio/music';
      return Response.json({ total: 1, nextOffset: null, assets: [{
        id: 'recording', name: 'Recording', currentVersionId: 'v1', modality: audio ? 'audio' : 'video', createdAt: 1, updatedAt: 1,
        versions: [{ id: 'v1', source: 'generate', filename: audio ? 'sound.mp3' : 'clip.mp4', bytes: 1024, duration: 5,
          mimeType: audio ? 'audio/mpeg' : 'video/mp4', references: [], prompt: 'Old idea', model: audio ? models[2].id : models[1].id }],
      }] });
    }
    if (args?.action === 'list' && (location.pathname.startsWith('/assets') || ['/create/text-to-image', '/studios/3d'].includes(location.pathname))) return Response.json({ total: 1, nextOffset: null, assets: [{
      id: 'lake', name: 'Lake', currentVersionId: 'v1', modality: 'image', createdAt: 1, updatedAt: 1,
      versions: [{ id: 'v1', source: 'upload', filename: 'lake.png', mimeType: 'image/png', bytes: 1024, references: [] }],
    }] });
  }
  if (pathname.endsWith('/chats/' + chat.id)) return Response.json({ conversation: chat });
  return Response.json({ assets: [], items: [], total: 0, counts: {}, projects: [], sessions: [], agents: [], runtimes: [],
    providers: [], models: [], defaults: {}, conversations: [chat], games: [], jobs: [], preferences: {} });
});
beforeAll(() => preloadAllWorkspacePages());
beforeEach(() => {
  account = ada;
  // Show the standard Explore composer outside the seasonal takeover.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-02-01T12:00:00Z'));
  safeSessionStorage()?.clear();
  safeLocalStorage()?.clear();
  setPrivateSwrIdentity(null);
  resetAccountSummaryCacheForTest();
  setCachedCloudDisklessMode(true);
  setCloudFeatureOverridesForTest({ gameStudio: true });
  setCloudAuthHint('authenticated');
  vi.stubGlobal('fetch', api);
  vi.spyOn(location, 'replace').mockImplementation(() => {});
  vi.spyOn(lane, 'beginLaneLogout');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  pending = new AbortController();
});
afterEach(() => {
  pending.abort();
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  jobs.mockReset();
  logout.mockReset();
  sendTurn.mockReset();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  setCloudAuthHint(null);
  setCachedCloudDisklessMode(null);
  setCloudFeatureOverridesForTest(null);
  history.replaceState(null, '', '/');
});

async function waitFor<T>(get: () => T | null | undefined, name: string) {
  for (let i = 0; i < 100; i++) {
    const value = get();
    if (value) return value;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
  }
  throw new Error('Missing ' + name + ' on ' + location.pathname + ': ' + document.body.textContent?.slice(-350));
}
async function mount([path, selector]: readonly [string, string], desktop = false) {
  if (desktop) vi.stubGlobal('__OPENMOTION_HOST__', {
    info: async () => ({ platform: 'darwin' }), capabilities: async () => ({}),
    invoke: async () => ({}), subscribe: () => () => {},
  });
  expect(isDesktopApp()).toBe(desktop);
  history.replaceState(null, '', path);
  await act(async () => root.render(<I18nProvider initialLocale="en"><MotionApp /></I18nProvider>));
  if (path.endsWith(chat.id)) await waitFor(() => host.textContent?.includes('Already sent'), 'existing chat');
  return waitFor(() => host.querySelector<HTMLElement>(selector), selector);
}
async function type(editor: HTMLElement, value = 'Work in progress') {
  if (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(editor), 'value')!.set!.call(editor, value);
      editor.dispatchEvent(new Event('input', { bubbles: true }));
    });
  } else if (!getNearestEditorFromDOMNode(editor)) {
    await act(async () => {
      editor.textContent = value;
      editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }));
    });
    editor = await waitFor(() => host.querySelector<HTMLElement>('.om-sa-composer-editor[data-lexical-editor]'), 'active editor');
  } else {
    await act(async () => {
      getNearestEditorFromDOMNode(editor)!.update(() => { $getRoot().selectEnd().insertText(value); });
    });
  }
  expect(editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement ? editor.value : editor.textContent).toBe(value);
}
const find = (selector: string, text: string) => waitFor(() =>
  [...document.querySelectorAll<HTMLElement>(selector)].find(node => node.textContent?.trim() === text), text);
const click = (element: HTMLElement) => act(async () => { element.click(); });
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"].om-dialog');
async function entry(settings: boolean) {
  const avatar = await waitFor(() => host.querySelector<HTMLElement>('.om-account-trigger'), 'avatar');
  await click(avatar);
  const item = await find('.om-account-menu [role="menuitem"]', settings ? 'Settings' : 'Sign out');
  if (!settings) return { trigger: avatar, action: item };
  await click(item);
  await click(await find('.om-settings-sections button', 'Account'));
  const action = await find('.om-account-summary button', 'Sign out');
  return { trigger: action, action };
}

const routes = editors.flatMap(editor => [false, true].flatMap(desktop =>
  [false, true].map(settings => ({ editor, path: editor[0], desktop, settings }))));
it.each(routes)('guards $path (desktop=$desktop, settings=$settings)', async ({ editor, settings, desktop }) => {
  const input = await mount(editor, desktop);
  await type(input);
  const { action, trigger } = await entry(settings);
  const cancelPopup = vi.fn();
  const stillPending = claimHostedPopup(cancelPopup, pending.signal);
  await act(async () => { action.click(); action.click(); });
  expect(document.querySelectorAll('[role="dialog"].om-dialog')).toHaveLength(1);
  expect(dialog()?.textContent).toContain('Sign out with unsent content?');
  await click(await find('.om-dialog button', 'Cancel'));
  await waitFor(() => document.activeElement === trigger, 'restored focus');
  expect(dialog()).toBeNull();
  expect(getHostedAccountState()).toBe('signed-in');
  expect(cancelPopup).not.toHaveBeenCalled();
  expect(stillPending()).toBe(true);
  expect(lane.beginLaneLogout).not.toHaveBeenCalled();
  expect(logout).not.toHaveBeenCalled();
  if (settings) await click(await find('.om-settings-heading button', 'Go back'));
  const restored = await waitFor(() => host.querySelector<HTMLElement>(editor[1]), 'restored composer');
  expect(restored instanceof HTMLTextAreaElement ? restored.value : restored.textContent).toBe('Work in progress');
});

it.each([false, true])('runs the original logout once after confirmation (settings=%s)', async settings => {
  await type(await mount(editors[0], settings));
  const { action } = await entry(settings);
  await click(action);
  expect(logout).not.toHaveBeenCalled();
  const confirm = await find('.om-dialog button', 'Sign out');
  await act(async () => { confirm.click(); confirm.click(); });
  expect(lane.beginLaneLogout).toHaveBeenCalledTimes(1);
  expect(logout).toHaveBeenCalledTimes(1);
  expect(getHostedAccountState()).toBe('signed-out');
});

it.each(editors)('signs out directly with an empty composer on %s', async (path, selector) => {
  await mount([path, selector] as typeof editors[number]);
  await click((await entry(false)).action);
  expect(dialog()).toBeNull();
  expect(logout).toHaveBeenCalledTimes(1);
});

it.each(['Escape', 'outside'])('keeps an attachment-only draft on %s', async dismissal => {
  await mount(editors[1]);
  const fetcher = vi.fn(api);
  mockDraftUpload(fetcher);
  vi.stubGlobal('fetch', fetcher);
  await uploadDraftAttachment(host);
  const attachment = await waitFor(() => host.querySelector('.om-sa-inline-mention'), 'upload');
  const { action, trigger } = await entry(false);
  await click(action);
  expect(dialog()).toBeTruthy();
  await act(async () => {
    if (dismissal === 'Escape') {
      dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    } else {
      const backdrop = document.querySelector<HTMLElement>('.om-settings-backdrop')!;
      backdrop.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse' }));
      backdrop.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      backdrop.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      backdrop.click();
    }
  });
  await waitFor(() => document.activeElement === trigger, 'restored focus');
  expect(dialog()).toBeNull();
  expect(attachment.isConnected).toBe(true);
  expect(attachment.textContent).toContain('notes.txt');
  expect(logout).not.toHaveBeenCalled();
});

it('keeps an in-flight upload alive and lets the attachment finish after Cancel', async () => {
  await mount(editors[1], true);
  const upload = Promise.withResolvers<Response>();
  let signal: AbortSignal | null | undefined;
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
    if (!String(input).includes('/super-agent/uploads')) return api(input, init);
    signal = init?.signal;
    return upload.promise;
  });
  await uploadDraftAttachment(host);
  expect(signal?.aborted).toBe(false);
  await click((await entry(false)).action);
  await click(await find('.om-dialog button', 'Cancel'));
  expect(signal?.aborted).toBe(false);
  await act(async () => upload.resolve(Response.json({ attachment: {
    id: 'file', kind: 'file', title: 'notes.txt', rootKey: 'upload', filePath: 'notes.txt',
  } })));
  expect(host.querySelector('.om-sa-inline-mention')?.textContent).toContain('notes.txt');
  expect(logout).not.toHaveBeenCalled();
});

it('remembers a reference without prompt text in Settings, and stops asking after removal', async () => {
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  savePersistedStudioDraft('design/text-to-image', {
    modality: 'image', prompt: '', references: [{ reference: { assetId: 'asset', versionId: 'one' }, name: 'Lake' }],
  });
  await mount(editors[3]);
  const remove = () => host.querySelector<HTMLButtonElement>('[aria-label="Remove reference: Lake"]');
  await waitFor(remove, 'reference');
  await click((await entry(true)).action);
  await click(await find('.om-dialog button', 'Cancel'));
  expect(logout).not.toHaveBeenCalled();
  await click(await find('.om-settings-heading button', 'Go back'));
  await click(await waitFor(remove, 'restored reference'));
  await click((await entry(false)).action);
  expect(logout).toHaveBeenCalledTimes(1);
});

it('ignores cleared text and whitespace when signing out through Settings', async () => {
  const input = await mount(editors[3]);
  await type(input);
  await type(input, '  ');
  await click((await entry(true)).action);
  expect(dialog()).toBeNull();
  expect(logout).toHaveBeenCalledTimes(1);
});

it.each(['remote logout', 'expiry', 'account switch'])('does not ask for %s', async reason => {
  await type(await mount(editors[1], true));
  await act(async () => {
    if (reason === 'expiry') return markHostedAccountSignedOut();
    if (reason === 'account switch') {
      setPrivateSwrIdentity({ userId: 'other', workspaceId: 'other' });
      return;
    }
    for (const notify of remoteListeners) notify('signed-out');
  });
  if (reason === 'remote logout') expect(getHostedAccountState()).toBe('signed-out');
  expect(dialog()).toBeNull();
  expect(logout).not.toHaveBeenCalled();
  expect(lane.beginLaneLogout).not.toHaveBeenCalled();
});

it.each(['/create/text-to-image', '/create/text-to-video'])('marks the prompt on %s as reported to the desktop client', async path => {
  await mount([path, '.om-media-prompt']);
  expect((await element('.om-media-prompt')).hasAttribute('data-draft-tracked')).toBe(true);
});

it('dismisses a pending confirmation when the account changes', async () => {
  await type(await mount(editors[1]));
  await click((await entry(false)).action);
  expect(dialog()).toBeTruthy();
  await act(async () => { setPrivateSwrIdentity({ userId: 'other', workspaceId: 'other' }); });
  expect(dialog()).toBeNull();
  expect(logout).not.toHaveBeenCalled();
});

const mediaRoutes = editors.slice(3).flatMap(editor =>
  [false, true].map(settings => ({ editor, path: editor[0], settings })));
async function reloadAt(editor: typeof editors[number]) {
  await act(async () => root.unmount());
  root = createRoot(host);
  return mount(editor);
}

async function expectSignout(settings: boolean, guarded: boolean) {
  await click((await entry(settings)).action);
  expect(Boolean(dialog())).toBe(guarded);
  expect(logout).toHaveBeenCalledTimes(guarded ? 0 : 1);
}

async function openAssetsCreator() {
  await mount(['/assets', '[aria-label="Lake"], [data-asset-id="lake"] button']);
  await click(await element('[aria-label="Lake"], [data-asset-id="lake"] button'));
  await click(await find('button', 'Edit as new version'));
  await click(await element('[aria-label="New task"]'));
}

async function openLibraryComposer(desktop = false) {
  // Cloud opens the local editor when restoring a library draft.
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  savePersistedStudioDraft('assets/create', { modality: 'image', prompt: '', references: [], batchCount: 2 });
  return mount(['/assets', '.om-creation-prompt textarea'], desktop);
}

it.each([false, true])('guards library text (settings=%s)', async settings => {
  await openAssetsCreator();
  await type(await waitFor(() => host.querySelector<HTMLElement>('.om-creation-prompt textarea'), 'library prompt'));
  await expectSignout(settings, true);
});

it.each([false, true])('guards a library reference alone (settings=%s)', async settings => {
  await openAssetsCreator();
  await click(await find('button', 'Reference asset'));
  await click(await waitFor(() => document.querySelector<HTMLElement>('.om-asset-picker [aria-label="Lake"]'), 'Lake'));
  await click(await find('.om-asset-picker-selection button', 'Use selected version'));
  await waitFor(() => host.querySelector('[aria-label="Remove reference: Lake"]'), 'reference');
  await expectSignout(settings, true);
});

it.each(mediaRoutes)('guards a stored $path draft on a fresh page (settings=$settings)', async ({ editor, settings }) => {
  await type(await mount(editor));
  await reloadAt(editors[1]);
  expect(Object.values(readPersistedStudioDrafts()).some(draft => draft.prompt === 'Work in progress')).toBe(true);
  await expectSignout(settings, true);
});

async function generateDraft() {
  await click(await waitFor(() => host.querySelector<HTMLButtonElement>('.om-creation-submit-button:not([disabled])'), 'generate'));
}

const clearsPromptOnAcceptedSubmit = (path: string) => path.startsWith('/create/') && path !== '/create/text-to-video';

async function submit(editor: readonly [string, string], expectPromptKept = !clearsPromptOnAcceptedSubmit(editor[0])) {
  const input = await mount(editor);
  await type(input);
  await generateDraft();
  expect(generate).toHaveBeenCalledTimes(1);
  expect((input as HTMLTextAreaElement).value).toBe(expectPromptKept ? 'Work in progress' : '');
}

it.each(mediaRoutes)('ignores submitted $path content (settings=$settings)', async ({ editor, settings }) => {
  await submit(editor);
  await expectSignout(settings, false);
});

it.each(mediaRoutes)('remembers a successful $path submission across reload (settings=$settings)', async ({ editor, settings }) => {
  await submit(editor);
  const restored = await reloadAt(editor);
  expect((restored as HTMLTextAreaElement).value).toBe(clearsPromptOnAcceptedSubmit(editor[0]) ? '' : 'Work in progress');
  await expectSignout(settings, false);
});

it.each(mediaRoutes)('ignores submitted $path content after leaving (settings=$settings)', async ({ editor, settings }) => {
  await submit(editor);
  await act(async () => navigateWorkspaceHistory(editors[2][0]));
  await waitFor(() => host.textContent?.includes('Already sent'), 'existing chat');
  expect(host.querySelector(editor[1])).toBeNull();
  await expectSignout(settings, false);
});

it.each(mediaRoutes)('guards edits after submitting on $path (settings=$settings)', async ({ editor, settings }) => {
  await submit(editor);
  await type(await reloadAt(editor), 'Another idea');
  await reloadAt(editors[1]);
  await expectSignout(settings, true);
});

const outcomes = ['failed', 'cancelled', 'throws'].flatMap(state => [false, true].map(settings => ({ state, settings })));
function rejectGeneration(state: string) {
  generate.mockImplementationOnce(args => {
    if (state === 'throws') throw new Error('Submission rejected');
    return generation(args, state);
  });
}

it.each(outcomes)('guards a first submission that returns $state (settings=$settings)', async ({ state, settings }) => {
  rejectGeneration(state);
  await submit(editors[3], true);
  await expectSignout(settings, true);
});

it.each(outcomes)('keeps an accepted submission when retry returns $state (settings=$settings)', async ({ state, settings }) => {
  await submit(editors[4]);
  rejectGeneration(state);
  await generateDraft();
  expect(generate).toHaveBeenCalledTimes(2);
  const saved = readPersistedStudioDrafts()['cinema/text-to-video'];
  expect(saved.submittedContentKey).toEqual(expect.any(Number));
  expect(JSON.stringify(generate.mock.calls[1][0])).not.toContain('submittedContentKey');
  await reloadAt(editors[1]);
  await expectSignout(settings, false);
});

it.each(outcomes.filter(({ state }) => state !== 'throws'))('keeps queued content sent after a later $state status (settings=$settings)', async ({ state, settings }) => {
  generate.mockImplementationOnce(args => generation(args, 'queued'));
  await submit(editors[4]);
  jobs.mockReturnValueOnce([generation(generate.mock.calls[0][0], state)]);
  await reloadAt(editors[4]);
  await expectSignout(settings, false);
});

it.each([false, true])('recognizes a reverted prompt after reload (settings=%s)', async settings => {
  await submit(editors[4]);
  const input = host.querySelector<HTMLElement>(editors[4][1])!;
  await type(input, 'Another idea');
  await type(input);
  await reloadAt(editors[1]);
  await expectSignout(settings, false);
});

async function negativePrompt() {
  await click(await waitFor(() => host.querySelector<HTMLElement>('.om-video-param-strip'), 'video settings'));
  return waitFor(() => document.querySelector<HTMLInputElement>('#generation-negative_prompt'), 'negative prompt');
}

it.each([false, true])('guards a negative prompt alone (settings=%s)', async settings => {
  await mount(editors[4]);
  await type(await negativePrompt(), 'No fog');
  await reloadAt(editors[1]);
  await expectSignout(settings, true);
});

it.each([false, true])('guards an edited negative prompt after submission (settings=%s)', async settings => {
  await submit(editors[4]);
  await type(await negativePrompt(), 'No fog');
  await reloadAt(editors[1]);
  await expectSignout(settings, true);
});

const edits = [false, true].flatMap(settings => [false, true].map(reverted => ({ settings, reverted })));
it.each(edits)('checks duration against the submitted default (reverted=$reverted, settings=$settings)', async ({ settings, reverted }) => {
  await submit(editors[4]);
  expect(generate.mock.calls[0][0]).toMatchObject({ parameters: { duration: 5 } });
  await negativePrompt();
  const duration = document.querySelector<HTMLInputElement>('#generation-duration')!;
  await type(duration, '8');
  if (reverted) await type(duration, '5');
  await reloadAt(editors[1]);
  await expectSignout(settings, !reverted);
});

it.each([false, true])('guards a changed relight direction after submission (settings=%s)', async settings => {
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  savePersistedStudioDraft('design/relight', {
    modality: 'image', prompt: '', references: [{ reference: { assetId: 'asset', versionId: 'one' }, name: 'Lake' }],
  });
  await submit(['/create/relight', '.om-media-prompt']);
  await click(await waitFor(() => host.querySelector<HTMLElement>('.om-relight-trigger'), 'lighting'));
  await click(await find('.om-relight-popover button', 'Backlight'));
  await expectSignout(settings, true);
});

it.each([false, true])('ignores chosen options without text or references (settings=%s)', async settings => {
  await mount(['/create/relight', '.om-media-prompt']);
  await click(await waitFor(() => host.querySelector<HTMLElement>('.om-relight-trigger'), 'lighting'));
  await click(await find('.om-relight-popover button', 'Backlight'));
  await expectSignout(settings, false);
});

it.each([false, true])('ignores model and reference metadata refreshes (settings=%s)', async settings => {
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  const key = 'design/text-to-image';
  const reference = { assetId: 'asset', versionId: 'one' };
  savePersistedStudioDraft(key, { modality: 'image', prompt: '', references: [{ reference, name: 'Lake' }] });
  await submit(editors[3]);
  await reloadAt(editors[1]);
  const draft = readPersistedStudioDrafts()[key];
  savePersistedStudioDraft(key, {
    ...draft, model: 'refreshed', parameters: { seed: 17, resolution: '2K' },
    references: [{ name: 'Renamed', reference: { ...reference, url: '/refreshed' } }],
  });
  await expectSignout(settings, false);
});

it('ignores submitted content stored for another page', async () => {
  await submit(editors[4]);
  await reloadAt(editors[1]);
  await expectSignout(false, false);
});

it.each([false, true])('guards changed references even when the submitted prompt is unchanged (settings=%s)', async settings => {
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  savePersistedStudioDraft('design/text-to-image', {
    modality: 'image', prompt: '', references: [
      { reference: { assetId: 'asset', versionId: 'one' }, name: 'Lake' },
      { reference: { assetId: 'asset-2', versionId: 'two' }, name: 'Hill' },
    ],
  });
  await submit(editors[3]);
  await click(await waitFor(() => host.querySelector<HTMLElement>('[aria-label="Remove reference: Lake"]'), 'remove reference'));
  await expectSignout(settings, true);
});

it.each(['another owner', 'an expired session'])('ignores stored drafts from %s', async reason => {
  await mount(editors[1]);
  const storage = safeSessionStorage()!;
  savePersistedStudioDraft('design/text-to-image', { modality: 'image', prompt: 'Old', references: [] });
  expect(storage.getItem(STUDIO_DRAFTS_STORAGE_KEY)).toContain('Old');
  if (reason === 'another owner') storage.setItem(STUDIO_DRAFT_OWNER_KEY, JSON.stringify(['other', 'other', null]));
  else safeLocalStorage()!.setItem(STUDIO_LOGOUT_REVISION, 'new-login');
  await expectSignout(true, false);
});

it.each([false, true])('guards an edited new version of an existing asset only after a change (edited=%s)', async edited => {
  await mount(editors[3]);
  await click(await waitFor(() => host.querySelector<HTMLElement>('[aria-label="Lake"], [data-asset-id="lake"] button'), 'Lake'));
  await click(await find('button', 'Asset details'));
  await click(await find('button', 'Edit as new version'));
  const prompt = await waitFor(() => host.querySelector<HTMLElement>('.om-media-prompt, .om-creation-prompt textarea'), 'version prompt');
  if (edited) await type(prompt);
  await expectSignout(false, edited);
});

const createInputs = [
  ['/studios/motion', '.om-sa-composer-editor'],
  ['/design/prototype', '.om-design-composer-input'],
  ['/apps/drama-ad', '.od-wa-editor-body'],
  ['/apps/drama-ad', '.od-wa-editor-title'],
  ['/skills/manim', '.om-skill-form textarea'],
  ['/skills/three-js', '.om-skill-form textarea'],
  ['/studios/ads', '.om-sume-composer-input'],
] as const;

it.each(createInputs)('guards user text in %s %s from the avatar', async (path, selector) => {
  setCloudFeatureOverridesForTest({ designStudio: true });
  await type(await mount([path, selector]));
  await expectSignout(false, true);
});

it.each(createInputs)('ignores blank text and defaults in %s %s', async (path, selector) => {
  setCloudFeatureOverridesForTest({ designStudio: true });
  await type(await mount([path, selector]), '   ');
  await expectSignout(false, false);
});

it.each(createInputs.slice(5))('guards retained %s text from Settings', async (path, selector) => {
  await type(await mount([path, selector]));
  await expectSignout(true, true);
  await click(await find('.om-dialog button', 'Cancel'));
  await click(await find('.om-settings-heading button', 'Go back'));
  expect((await element(selector) as HTMLTextAreaElement).value).toBe('Work in progress');
});

function element(selector: string) {
  return waitFor(() => document.querySelector<HTMLElement>(selector), selector);
}

it('ignores a Design example before editing', async () => {
  setCloudFeatureOverridesForTest({ designStudio: true });
  const input = await mount(createInputs[1]) as HTMLTextAreaElement;
  await click(await element('.om-design-example-chip'));
  expect(input.value.trim()).toBeTruthy();
  await expectSignout(false, false);
});

async function openAssetConversation() {
  setCachedCloudDisklessMode(false);
  await openAssetsCreator();
  await click(await element('[aria-label="Agent conversation"]'));
}

it('ignores the unedited asset conversation suggestion', async () => {
  await openAssetConversation();
  await click(await element('.om-creation-suggestion'));
  expect((await element('.om-creation-chat-input textarea') as HTMLTextAreaElement).value.trim()).toBeTruthy();
  await expectSignout(false, false);
});

it.each([false, true])('guards a local asset conversation (settings=%s)', async settings => {
  await openAssetConversation();
  await type(await element('.om-creation-chat-input textarea'));
  await expectSignout(settings, true);
});

it.each([false, true])('guards a local conversation reference without text (settings=%s)', async settings => {
  await openAssetConversation();
  await click(await find('.om-creation-chat-input button', 'Reference asset'));
  await click(await element('.om-asset-picker [aria-label="Lake"]'));
  await click(await find('.om-asset-picker-selection button', 'Use selected version'));
  await element('.om-creation-chat-input [aria-label="Remove reference: Lake"]');
  await expectSignout(settings, true);
});

it('guards Use as reference inside Studio asset details', async () => {
  await mount(editors[3]);
  await click(await element('[aria-label="Lake"], [data-asset-id="lake"] button'));
  await click(await find('button', 'Asset details'));
  await click(await find('button', 'Use as reference'));
  await element('[aria-label="Remove reference: Lake"]');
  await expectSignout(false, true);
});

const changeCases = [false, true].flatMap(settings => [false, true].map(edited => ({ settings, edited })));
it.each(changeCases)('checks a selected task (edited=$edited, settings=$settings)', async ({ settings, edited }) => {
  jobs.mockReturnValue([{ ...generation({ modality: 'image', prompt: 'Old idea' }, 'completed'), saveToLibrary: true }]);
  await openAssetsCreator();
  await type(await element('.om-creation-prompt textarea'));
  await click(await element('[aria-label="Select task"]'));
  await click(await element('.om-task-item'));
  const input = await element('.om-creation-prompt textarea') as HTMLTextAreaElement;
  expect(input.value).toBe('Old idea');
  if (edited) await type(input);
  await expectSignout(settings, edited);
});

it.each(changeCases.flatMap(test => [true, false].map(detail => ({ ...test, detail }))))(
  'checks recreated audio (detail=$detail, edited=$edited, settings=$settings)', async ({ detail, settings, edited }) => {
    await type(await mount(editors[5]));
    if (detail) {
      await click(await element('.om-sound-row-info-btn'));
      await click(await find('button', 'Recreate'));
    } else {
      await click(await element('.om-sound-row-actions [aria-label="Recreate"]'));
    }
    const input = await element(editors[5][1]) as HTMLTextAreaElement;
    expect(input.value).toBe('Old idea');
    if (edited) await type(input);
    await expectSignout(settings, edited);
  },
);

it.each(changeCases)('checks an extracted last frame (edited=$edited, settings=$settings)', async ({ edited, settings }) => {
  const input = await mount(editors[4]);
  await click(await find('button', 'Generations'));
  await click(await element('[aria-label="Continue from last frame"]'));
  await waitFor(() => readPersistedStudioDrafts<{ references: unknown[] }>()['cinema/text-to-video']?.references.length, 'first frame');
  if (edited) await type(input);
  await expectSignout(settings, edited);
});

it.each([false, true])('keeps guarding typed text after a last frame is added (settings=%s)', async settings => {
  await type(await mount(editors[4]));
  await click(await find('button', 'Generations'));
  await click(await element('[aria-label="Continue from last frame"]'));
  await waitFor(() => readPersistedStudioDrafts<{ references: unknown[] }>()['cinema/text-to-video']?.references.length, 'first frame');
  await expectSignout(settings, true);
});

it.each([false, true])('clears explicit keys with unavailable model parameters (settings=%s)', async settings => {
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  const key = 'cinema/text-to-video';
  const model = 'opendesign:doubao-seedance-2-6-261215';
  savePersistedStudioDraft(key, { modality: 'video', prompt: 'Pending', model, references: [],
    parameters: { duration: 8 }, chosenParameterKeys: ['duration'] });
  await mount(['/create/text-to-video?model=' + encodeURIComponent(model), editors[4][1]]);
  await waitFor(() => readPersistedStudioDrafts()[key]?.preferredModel === 'hub:seedance-2-6', 'model fallback');
  const draft = readPersistedStudioDrafts()[key];
  expect(draft.parameters).toBeUndefined();
  expect(draft.chosenParameterKeys).toBeUndefined();
  await expectSignout(settings, true);
});

it.each([false, true])('accepts audio submitted immediately after switching models (settings=%s)', async settings => {
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  savePersistedStudioDraft('sound/music', { modality: 'audio', prompt: 'My track', references: [],
    model: models[2].id, parameters: { duration: 8 }, chosenParameterKeys: ['duration'] });
  const input = await mount(editors[5]) as HTMLTextAreaElement;
  expect(input.value).toBe('My track');
  await click(await element('button[aria-label="Generation model"]'));
  await click(await element('.om-picker-option[aria-selected="false"]'));
  await generateDraft();
  expect(generate).toHaveBeenCalledWith(expect.objectContaining({ model: 'opendesign:second', prompt: 'My track', parameters: {} }));
  expect(readPersistedStudioDrafts()['sound/music']).toMatchObject({ model: 'opendesign:second', parameters: {} });
  await expectSignout(settings, false);
});

it('guards a note without a script in the drama workbench', async () => {
  await click(await mount(['/apps/drama-ad', '.od-wa-note-toggle']));
  await type(await element('.od-wa-textarea-sm'));
  await expectSignout(false, true);
});

it('guards a product photo without an ad brief', async () => {
  const input = await mount(['/studios/ads', '.om-sume-composer input[type=file]']);
  Object.defineProperty(input, 'files', { value: [new File(['photo'], 'photo.png', { type: 'image/png' })] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
  await element('.om-sume-file-chip');
  await expectSignout(false, true);
});

it('guards a skill reference alone', async () => {
  const studio = findTechniqueStudio('3d')!;
  const briefs = new Map();
  let signOutRequested = false;
  function Trigger() {
    const requestSignout = useRequestSignout();
    return <button type="button" data-test-signout onClick={e => requestSignout(e.currentTarget, () => { signOutRequested = true; })}>Sign out</button>;
  }
  history.replaceState(null, '', '/assets');
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <SignoutConfirmation>
        <Trigger />
        <SkillsPage studio={studio} skillId="three-js" onSkillChange={() => {}} briefs={briefs} />
      </SignoutConfirmation>
    </I18nProvider>,
  ));
  await click(await find('button', 'Choose an asset'));
  await click(await element('.om-asset-picker [aria-label="Lake"]'));
  await click(await find('.om-asset-picker-selection button', 'Use selected version'));
  await element('[aria-label="Remove reference: Lake · V1"]');
  await click(await element('[data-test-signout]'));
  expect(Boolean(dialog())).toBe(true);
  expect(signOutRequested).toBe(false);
});

const allInputs = [
  ...editors, ...createInputs,
  ['/apps/drama-ad', '.od-wa-textarea-sm'],
  ['/motion', '.om-sa-composer-editor'],
  ['/create/text-to-video', '#generation-negative_prompt'],
  ['/skills/manim', '.om-skill-options input'],
  [createInputs[5][0], '.om-skill-options input'],
] as const;
const leakRoutes = allInputs.flatMap(editor => [false, true].map(desktop => ({ editor, path: editor[0], selector: editor[1], desktop })));
const valueOf = (node: HTMLElement) => node instanceof HTMLTextAreaElement || node instanceof HTMLInputElement ? node.value : node.textContent ?? '';
const storedText = () => [safeSessionStorage(), safeLocalStorage()].flatMap(store => store
  ? Array.from({ length: store.length }, (_, index) => store.key(index)!).filter(key => store.getItem(key)?.includes('Work in progress')) : []);
const shownText = () => document.body.textContent?.includes('Work in progress')
  || [...document.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>('textarea, input')].some(node => node.value.includes('Work in progress'));

async function signInAsGrace() {
  account = { authenticated: true, user: { id: 'grace', name: 'Grace' }, activeWorkspace: { id: 'other' } };
  await act(async () => { expect(await syncHostedAccountAfterSignIn()).toMatchObject({ userId: 'grace' }); });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 100)); });
}

async function mountInput(editor: typeof allInputs[number], desktop: boolean) {
  if (editor[0] === '/motion') {
    const input = await mount(editor, desktop);
    expect(location.pathname).toBe('/studios/motion');
    return input;
  }
  if (editor[1] === '#generation-negative_prompt') {
    await mount(editors[4], desktop);
    return negativePrompt();
  }
  if (editor[0] === editors[2][0]) {
    await mount(editors[1], desktop);
    await act(async () => navigateWorkspaceHistory(editor[0]));
    await waitFor(() => host.textContent?.includes('Already sent'), 'existing chat');
    return element(editor[1]);
  }
  if (editor[1] !== '.od-wa-textarea-sm') return mount(editor, desktop);
  await click(await mount([editor[0], '.od-wa-note-toggle'], desktop));
  return element(editor[1]);
}

it.each(leakRoutes)('leaves nothing behind after a confirmed sign-out on $path $selector (desktop=$desktop)', async ({ editor, desktop }) => {
  setCloudFeatureOverridesForTest({ designStudio: true, opendesignCloud: false });
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  await type(await mountInput(editor, desktop));
  await click((await entry(false)).action);
  expect(dialog()?.textContent).toContain('Sign out with unsent content?');
  await click(await find('.om-dialog button', 'Sign out'));
  expect(getHostedAccountState()).toBe('signed-out');
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 700)); });
  expect.soft(shownText(), 'guest view').toBe(false);
  expect.soft(storedText(), 'guest storage').toEqual([]);
  await signInAsGrace();
  expect.soft(shownText(), 'next account view').toBe(false);
  await act(async () => root.unmount());
  root = createRoot(host);
  const input = await mountInput(editor, desktop);
  expect.soft(valueOf(input), 'next account after reload').toBe('');
  expect.soft(storedText(), 'next account storage').toEqual([]);
});

const otherInputs = [
  ['/scenarios', '.om-sume-composer-input'],
  ['/scenarios/black-friday', '.om-ads-clean-textarea--core'],
  ['/odi', '.om-channels-page textarea'],
  ['/model-hub/nano-banana-3', '.om-nb3-text-input input'],
] as const;
it.each([editors[1], editors[2], editors[3], otherInputs[1], otherInputs[2]])(
  'resets the active composer on %s when verification hid the workspace switch', async (path, selector) => {
    setCloudFeatureOverridesForTest({ workflows: true });
    setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
    await type(await mount([path, selector]));
    await act(async () => beginPrivateOwnerVerification());
    account = { ...ada, activeWorkspace: { id: 'team' } };
    await act(async () => { setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'team' }); });
    expect(valueOf(await element(selector))).toBe('');
    // Chat offers the same user a manual copy, without inserting it in the new workspace.
    if (path.startsWith('/agent')) {
      expect(host.querySelector('[data-testid="workspace-recovered-draft-banner"]')?.textContent).toContain('Work in progress');
    } else expect(shownText()).toBe(false);
  },
);

it.each(otherInputs.flatMap(([path, selector]) => [false, true].map(desktop => ({ path, selector, desktop }))))(
  'clears the creation prompt on $path (desktop=$desktop)', async ({ path, selector, desktop }) => {
    setCloudFeatureOverridesForTest({ workflows: true });
    setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
    if (path.startsWith('/model-hub/')) {
      await mount([path, '.om-nb3-core'], desktop);
      await click(await find('.om-nb3-core [role=tab]', 'Color & Typography'));
    } else await mount([path, selector], desktop);
    const input = await element(selector);
    expect((input as HTMLTextAreaElement).disabled).toBe(false);
    await type(input);
    await expectSignout(false, true);
    expect(dialog()?.textContent).toContain('Sign out with unsent content?');
    await click(await find('.om-dialog button', 'Cancel'));
    expect(valueOf(await element(selector))).toBe('Work in progress');
    await expectSignout(false, true);
    await click(await find('.om-dialog button', 'Sign out'));
    expect(getHostedAccountState()).toBe('signed-out');
    expect.soft(shownText(), 'guest view').toBe(false);
    await signInAsGrace();
    if (path.startsWith('/model-hub/')) await click(await find('.om-nb3-core [role=tab]', 'Color & Typography'));
    if (path === '/scenarios/black-friday') {
      expect(api.mock.calls.some(([, init]) => String(init?.body).includes('"command":"create"'))).toBe(false);
    }
    expect.soft(shownText(), 'next account view').toBe(false);
    expect.soft(storedText(), 'next account storage').toEqual([]);
  },
);

const progressKey = 'homeDraft.interactive.story';
it.each([false, true])('asks about saved Film & Drama text and removes it after sign-out (desktop=%s)', async desktop => {
  setCloudFeatureOverridesForTest({ opentvCloud: true });
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  const drafts = localPreferences();
  drafts.set('homeDraft', 'Work in progress');
  drafts.set(progressKey, '{"scene":2}');
  await mount(editors[0], desktop);
  // Text typed before sign-in and playback progress are not this account's unsent content.
  await expectSignout(false, false);
  await act(async () => root.unmount());
  root = createRoot(host);
  logout.mockClear();
  account = ada;
  setCloudAuthHint('authenticated');
  resetAccountSummaryCacheForTest();
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  const key = 'homeDraft.' + JSON.stringify(['ada', 'ws']);
  drafts.set(key, 'Work in progress');
  await mount(editors[0], desktop);
  await expectSignout(false, true);
  await click(await find('.om-dialog button', 'Cancel'));
  expect(drafts.get(key)).toBe('Work in progress');
  await expectSignout(false, true);
  await click(await find('.om-dialog button', 'Sign out'));
  expect(getHostedAccountState()).toBe('signed-out');
  expect.soft(storedText()).toEqual([]);
  expect.soft(drafts.get(progressKey)).toBe('{"scene":2}');
});

it.each([false, true])('replaces the Film & Drama page after sign-out (desktop=%s)', async desktop => {
  setCloudFeatureOverridesForTest({ opentvCloud: true });
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  vi.spyOn(HTMLIFrameElement.prototype, 'src', 'set').mockImplementation(() => {});
  const frame = await mount(['/studios/tv', '.om-tv-studio-frame'], desktop) as HTMLIFrameElement;
  await act(async () => window.dispatchEvent(new MessageEvent('message', {
    source: frame.contentWindow, origin: location.origin, data: { type: 'opentv:draft', source: 'home', unsent: true },
  })));
  await expectSignout(false, true);
  await click(await find('.om-dialog button', 'Cancel'));
  expect(host.querySelector('.om-tv-studio-frame')).toBe(frame);
  await expectSignout(false, true);
  await click(await find('.om-dialog button', 'Sign out'));
  expect(getHostedAccountState()).toBe('signed-out');
  expect(frame.isConnected).toBe(false);
});

it('retires queued prompts, saved workflow inputs and login drafts even when their pages are closed', async () => {
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  await type(await mount(editors[0]));
  const text = 'Work in progress';
  holdSuperAgentHandoff({ prompt: text, newChat: true, autoSend: false });
  setAdsStudioSeed({ idea: text });
  saveRunVisualSeed('run', { brand: text });
  saveAdsHeroGuestDraft({ heroUrl: text, styleId: 'auto', channelId: 'all-channel' });
  safeSessionStorage()!.setItem(ODI_LOGIN_INTENT_KEY, JSON.stringify({ draft: text, returnTo: '/odi', expires: Date.now() + 60000 }));
  await click((await entry(false)).action);
  await click(await find('.om-dialog button', 'Sign out'));
  expect.soft(consumeSuperAgentHandoff()).toBeNull();
  expect.soft(peekAdsStudioSeed('black-friday')).toBeNull();
  expect.soft(storedText()).toEqual([]);
});

it('does not replay a consumed workflow prompt after leaving an account', () => {
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  setAdsStudioSeed({ idea: 'Work in progress' });
  expect(consumeAdsStudioSeed('black-friday')?.idea).toBe('Work in progress');
  setPrivateSwrIdentity(null);
  expect(peekAdsStudioSeed('black-friday')).toBeNull();
});

async function chooseFile(selector: string, file: File) {
  const input = await element(selector);
  Object.defineProperty(input, 'files', { value: [file] });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
}

function dramaPhoto(): Awaited<ReturnType<typeof uploadLibraryAsset>> {
  return {
    id: 'product', name: 'product', modality: 'image', currentVersionId: 'v1', createdAt: 0, updatedAt: 0,
    versions: [{ id: 'v1', createdAt: 0, source: 'upload', filename: 'private.png', mimeType: 'image/png', bytes: 32, sha256: '', references: [] }],
  };
}

it.each([false, true])('guards a drama product photo alone before and after upload (desktop=%s)', async desktop => {
  await mount(createInputs[2], desktop);
  const upload = Promise.withResolvers<ReturnType<typeof dramaPhoto>>();
  vi.mocked(uploadLibraryAsset).mockReturnValueOnce(upload.promise);
  await chooseFile('.od-wa-product-photo input', new File(['photo'], 'private.png', { type: 'image/png' }));
  expect(host.textContent).toContain('Uploading reference...');
  await expectSignout(false, true);
  await click(await find('.om-dialog button', 'Cancel'));
  await act(async () => upload.resolve(dramaPhoto()));
  await element('img[alt="private.png"]');
  await expectSignout(false, true);
  await click(await find('.om-dialog button', 'Cancel'));
  await click(await element('[aria-label="Remove product photo"]'));
  await expectSignout(false, false);
});

it.each([false, true].flatMap(desktop => [
  { desktop, photo: 'product', selector: '.od-wa-product-photo:not(.od-wa-scene) input' },
  { desktop, photo: 'scene', selector: '.od-wa-scene input' },
]))('guards a completed drama $photo photo alone (desktop=$desktop)', async ({ desktop, selector }) => {
  await mount(createInputs[2], desktop);
  vi.mocked(uploadLibraryAsset).mockResolvedValueOnce(dramaPhoto());
  await chooseFile(selector, new File(['photo'], 'private.png', { type: 'image/png' }));
  await element('img[alt="private.png"]');
  await expectSignout(false, true);
  await click(await find('.om-dialog button', 'Sign out'));
  expect(host.querySelector('img[alt="private.png"]')).toBeNull();
  await signInAsGrace();
  expect(host.querySelector('img[alt="private.png"]')).toBeNull();
});

it('keeps drama inputs on Cancel and isolates photos and delayed script imports after confirmation', async () => {
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  await type(await mount(createInputs[2]));
  await type(await element('.od-wa-editor-title'), 'Private title');
  await click(await element('.od-wa-note-toggle'));
  await type(await element('.od-wa-textarea-sm'), 'Private note');
  vi.mocked(uploadLibraryAsset).mockResolvedValueOnce(dramaPhoto());
  await chooseFile('.od-wa-product-photo input', new File(['photo'], 'private.png', { type: 'image/png' }));
  await click((await entry(false)).action);
  await click(await find('.om-dialog button', 'Cancel'));
  expect(valueOf(await element('.od-wa-editor-body'))).toBe('Work in progress');
  expect(valueOf(await element('.od-wa-editor-title'))).toBe('Private title');
  expect(valueOf(await element('.od-wa-textarea-sm'))).toBe('Private note');
  expect(host.querySelector('img[alt="private.png"]')).toBeTruthy();
  const file = new File(['Work in progress'], 'late.txt');
  const bytes = await file.arrayBuffer();
  const read = Promise.withResolvers<ArrayBuffer>();
  const importFile = vi.spyOn(file, 'arrayBuffer').mockReturnValue(read.promise);
  await chooseFile('input[accept*=".docx"]', file);
  expect(importFile).toHaveBeenCalledOnce();
  await click((await entry(false)).action);
  await click(await find('.om-dialog button', 'Sign out'));
  expect(getHostedAccountState()).toBe('signed-out');
  expect.soft(host.querySelector('[aria-label="Remove product photo"]')).toBeNull();
  expect.soft(valueOf(await element('.od-wa-editor-body'))).toBe('');
  await signInAsGrace();
  await act(async () => { read.resolve(bytes); });
  expect.soft(valueOf(await element('.od-wa-editor-body'))).toBe('');
  expect.soft(valueOf(await element('.od-wa-editor-title'))).toBe('');
  expect.soft(host.querySelector('[aria-label="Remove product photo"]')).toBeNull();
  expect(storedText()).toEqual([]);
});

it('keeps an unsigned guest’s drama inputs on first sign-in', async () => {
  setCloudAuthHint('guest');
  await type(await mount(createInputs[2]));
  expect(getHostedAccountState()).toBe('signed-out');
  await signInAsGrace();
  expect(valueOf(await element('.od-wa-editor-body'))).toBe('Work in progress');
});

it('keeps an Ads brief through a same-account refresh', async () => {
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  await type(await mount(createInputs[6]));
  await act(async () => dispatchPrivateAccountChanged(false));
  expect(valueOf(await element(createInputs[6][1]))).toBe('Work in progress');
  await expectSignout(false, true);
});

it.each([false, true])('restores a guest Ads brief only within the same logout revision (missedLogout=%s)', async missedLogout => {
  setCloudAuthHint('guest');
  await mount(createInputs[6]);
  saveAdsHeroGuestDraft({ heroUrl: 'Work in progress', styleId: 'auto', channelId: 'all-channel' });
  if (missedLogout) safeLocalStorage()!.setItem(STUDIO_LOGOUT_REVISION, 'another-login');
  await signInAsGrace();
  expect(valueOf(await element(createInputs[6][1]))).toBe(missedLogout ? '' : 'Work in progress');
  expect(storedText()).toEqual([]);
});

it('rejects an Ads brief from a previous logout revision before account hydration', () => {
  saveAdsHeroGuestDraft({ heroUrl: 'Work in progress', styleId: 'auto', channelId: 'all-channel' });
  safeLocalStorage()!.setItem(STUDIO_LOGOUT_REVISION, 'another-login');
  expect(consumeAdsHeroGuestDraft()).toBeNull();
  expect(storedText()).toEqual([]);
});

it.each([false, true])('removes hidden library input when signing out from Odi (desktop=%s)', async desktop => {
  await type(await openLibraryComposer(desktop));
  await act(async () => navigateWorkspaceHistory('/odi'));
  await element('.om-channels-page textarea');
  await expectSignout(false, true);
  await click(await find('.om-dialog button', 'Sign out'));
  expect(getHostedAccountState()).toBe('signed-out');
  expect.soft(shownText(), 'guest DOM').toBe(false);
  expect.soft(storedText()).toEqual([]);
  await signInAsGrace();
  expect.soft(shownText(), 'next account DOM').toBe(false);
  expect.soft(storedText()).toEqual([]);
});

it('allows another sign-out click while the first request hangs', async () => {
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  await mount(editors[0]);
  logout.mockReturnValueOnce(new Promise<Response>(() => {}));
  await expectSignout(false, false);
  await signInAsGrace();
  await click((await entry(false)).action);
  expect(logout).toHaveBeenCalledTimes(2);
  expect(getHostedAccountState()).toBe('signed-out');
});

it('retires an unclaimed guest submit on final signed-in MotionApp unmount', async () => {
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  await mount(editors[0]);
  expect(getHostedAccountState()).toBe('signed-in');
  armGuestStudioAutoSubmit('assets/create', models[0].id);
  expect(hasPendingGuestStudioAutoSubmit('assets/create')).toBe(true);
  await act(async () => root.unmount());
  expect(hasPendingGuestStudioAutoSubmit('assets/create')).toBe(false);
});

const odiEditor = ['/odi', '.om-channels-page textarea'] as const;
const mention = '@Launch Campaign Poster';
async function sendMention(text = '') {
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  await mount(odiEditor);
  await click(await element('[aria-label="Mention @ target"]'));
  await click(await find('.om-pa-slash-cmd', mention));
  expect((await element('.om-pa-attached-label')).textContent).toBe(mention);
  if (text) await type(await element(odiEditor[1]), text);
  const turn = Promise.withResolvers<Response>();
  sendTurn.mockReturnValueOnce(turn.promise);
  await click(await element('.om-pa-send-circle'));
  expect(sendTurn).toHaveBeenCalledOnce();
  expect(api.mock.calls.some(([, init]) => String(init?.body).includes('"activeWorkerChatId":"chat_active_1"'))).toBe(true);
  return turn;
}

it('does not restore a sent Odi mention after navigating away during the request', async () => {
  const turn = await sendMention();
  await act(async () => navigateWorkspaceHistory('/explore'));
  await element(editors[0][1]);
  expect(host.querySelector(odiEditor[1])).toBeNull();
  await act(async () => turn.resolve(Response.json({ state: makeSnapshot() })));
  await act(async () => navigateWorkspaceHistory('/odi'));
  expect(valueOf(await element(odiEditor[1]))).toBe('');
  expect.soft(host.querySelector('.om-pa-attached-label')).toBeNull();
  await expectSignout(false, false);
});

it.each(['unchanged', 'edited', 'cleared', 'switched'])('restores a failed Odi mention only for the original empty draft (%s)', async state => {
  const turn = await sendMention();
  expect.soft(host.querySelector('.om-pa-attached-label')).toBeNull();
  if (state === 'edited' || state === 'cleared') await type(await element(odiEditor[1]));
  if (state === 'cleared') await type(await element(odiEditor[1]), '');
  const restored = state === 'unchanged' || state === 'cleared';
  if (state === 'switched') await signInAsGrace();
  await act(async () => turn.resolve(Response.json({}, { status: 500 })));
  expect(valueOf(await element(odiEditor[1])).trim()).toBe(restored ? mention : state === 'edited' ? 'Work in progress' : '');
  expect(host.querySelector('.om-pa-attached-label')?.textContent).toBe(restored ? mention : undefined);
});

it.each(['HTTP 503', 'network error'].flatMap(failure => [true, false].map(sameOwner => ({ failure, sameOwner }))))(
  'restores an Odi message that fails with $failure during account verification only for its owner (same owner=$sameOwner)',
  async ({ failure, sameOwner }) => {
    const text = mention + ' ' + 'x'.repeat(3_000);
    const turn = await sendMention(text);
    await act(async () => beginPrivateOwnerVerification());
    await act(async () => {
      if (failure === 'HTTP 503') turn.resolve(Response.json({}, { status: 503 }));
      else turn.reject(new TypeError('Failed to fetch'));
    });
    if (sameOwner) await act(async () => setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' }));
    else await signInAsGrace();
    expect(valueOf(await element(odiEditor[1]))).toBe(sameOwner ? text : '');
    expect(host.querySelector('.om-pa-attached-label')?.textContent).toBe(sameOwner ? mention : undefined);
    if (!sameOwner) return;
    sendTurn.mockReturnValueOnce(new Promise<Response>(() => {}));
    api.mockClear();
    await click(await element('.om-pa-send-circle'));
    const retry = api.mock.calls.map(([, init]) => String(init?.body)).find(body => body.includes('"activeWorkerChatId"'));
    expect(JSON.parse(retry!)).toMatchObject({ text, activeWorkerChatId: 'chat_active_1' });
  },
);

it.each([
  { change: 'account', owner: 'grace:other', revision: null, restored: false },
  { change: 'sign-out and return', owner: 'ada:ws', revision: 'before', restored: false },
  { change: 'nothing', owner: 'ada:ws', revision: null, restored: true },
  { change: 'first guest sign-in', owner: null, revision: null, restored: true },
])('restores an Odi login draft only for its owner after a redirect ($change)', async ({ owner, revision, restored }) => {
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  safeLocalStorage()!.removeItem(STUDIO_LOGOUT_REVISION);
  safeSessionStorage()!.setItem(ODI_LOGIN_INTENT_KEY, JSON.stringify({
    action: 'send', draft: 'Private Odi text', returnTo: '/odi', expires: Date.now() + 60_000, owner, revision,
  }));
  sendTurn.mockClear();
  sendTurn.mockReturnValueOnce(Promise.resolve(Response.json({ state: makeSnapshot() })));
  await mount(odiEditor);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  expect(sendTurn).toHaveBeenCalledTimes(restored ? 1 : 0);
  expect(valueOf(await element(odiEditor[1]))).toBe('');
});

it.each([false, true])('retains a failed Odi mention across navigation (return before failure=%s)', async early => {
  const turn = await sendMention();
  await act(async () => navigateWorkspaceHistory('/explore'));
  await element(editors[0][1]);
  if (early) await act(async () => navigateWorkspaceHistory('/odi'));
  await act(async () => turn.resolve(Response.json({}, { status: 500 })));
  if (!early) await act(async () => navigateWorkspaceHistory('/odi'));
  expect(valueOf(await element(odiEditor[1])).trim()).toBe(mention);
  expect((await element('.om-pa-attached-label')).textContent).toBe(mention);
  await expectSignout(false, true);
});

it.each([false, true])('ignores the default Nano Banana headline (reverted=%s)', async reverted => {
  await mount([otherInputs[3][0], '.om-nb3-core']);
  await click(await find('.om-nb3-core [role=tab]', 'Color & Typography'));
  const title = await element(otherInputs[3][1]);
  const initial = valueOf(title);
  expect(initial).toBeTruthy();
  if (reverted) {
    await type(title);
    await type(title, initial);
  }
  await expectSignout(false, false);
});

it('guards an unapplied scenario URL', async () => {
  setCloudFeatureOverridesForTest({ workflows: true });
  await mount(otherInputs[1]);
  await type(await element('input[aria-label="Product URL"]'), 'https://example.com/new');
  await expectSignout(false, true);
});

function workflowRun() {
  const scenario = findScenario('black-friday')!;
  return {
    schemaVersion: 1, id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', scenarioId: scenario.id, title: 'Campaign', revision: 1,
    createdAt: 0, updatedAt: 0, archivedAt: null, locale: 'en', brief: {}, activeStepId: 'brief', pool: [],
    steps: Object.fromEntries(scenario.steps.map(step => [step.id, {
      stepId: step.id, status: 'todo', activeIterationId: null, iterations: [], bindings: {}, draft: {}, links: {},
    }])),
  };
}

it('guards scenario changes while saving and stops after the save succeeds', async () => {
  setCloudFeatureOverridesForTest({ workflows: true });
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  const run = workflowRun();
  const save = Promise.withResolvers<Response>();
  const update = vi.fn(() => save.promise);
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
    const body = String(init?.body);
    if (body.includes('"command":"get"')) return Response.json({ run });
    if (body.includes('"command":"update_brief"')) return update();
    return api(input, init);
  });
  const [path, selector] = otherInputs[1];
  await type(await mount([path + '?run=' + run.id, selector]));
  await waitFor(() => update.mock.calls.length, 'autosave');
  await expectSignout(false, true);
  await click(await find('.om-dialog button', 'Cancel'));
  await act(async () => save.resolve(Response.json({ run: { ...run, revision: 2, brief: { idea: 'Work in progress' } } })));
  expect(valueOf(await element(selector))).toBe('Work in progress');
  await expectSignout(false, false);
});

it.each(['edited draft', ''].flatMap(latest => [false, true].map(revisit => ({ latest, revisit }))))(
  'keeps the latest guest Ads text "$latest" after cancelling login and signing in (revisit=$revisit)', async ({ latest, revisit }) => {
    setCloudAuthHint('guest');
    const popup = vi.spyOn(popupAuth, 'openAuthPopup').mockResolvedValue({ kind: 'cancelled' });
    const input = await mount(createInputs[6]);
    await type(input, 'first draft');
    await click(await element('.om-sume-submit-btn'));
    expect(popup).toHaveBeenCalledOnce();
    expect(getHostedAccountState()).toBe('signed-out');
    await type(input, latest);
    if (revisit) {
      await act(async () => navigateWorkspaceHistory('/explore'));
      await element(editors[0][1]);
      await act(async () => navigateWorkspaceHistory('/studios/ads'));
      await element(createInputs[6][1]);
    }
    await signInAsGrace();
    expect(valueOf(await element(createInputs[6][1]))).toBe(latest);
    expect(consumeAdsHeroGuestDraft()).toBeNull();
  },
);

async function startPendingAdsRun(desktop: boolean, command = 'create') {
  setCloudFeatureOverridesForTest({ workflows: true });
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  const pendingRun = Promise.withResolvers<Response>();
  const queue = vi.spyOn(handoff, 'queueSuperAgentHandoff');
  const mutations: string[] = [];
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) => {
    if (String(input).endsWith('/phase1/call')) {
      const name = JSON.parse(String(init?.body)).arguments?.scenario?.command;
      if (['create', 'add_pool', 'update_step'].includes(name)) {
        mutations.push(name);
        return name === command && mutations.indexOf(name) === mutations.length - 1 ? pendingRun.promise : Response.json({ run: workflowRun() });
      }
    }
    return api(input, init);
  });
  await type(await mount(createInputs[6], desktop));
  if (command === 'add_pool') {
    await chooseFile('.om-sume-composer input[type=file]', new File(['photo'], 'private.png', { type: 'image/png' }));
  }
  await click(await element('.om-sume-submit-btn'));
  expect(mutations.at(-1)).toBe(command);
  return { pendingRun, queue, mutations };
}

it.each([false, true])('drops a late Ads run after logout and another sign-in (desktop=%s)', async desktop => {
  const { pendingRun, queue } = await startPendingAdsRun(desktop);
  await expectSignout(false, true);
  await click(await find('.om-dialog button', 'Sign out'));
  await signInAsGrace();
  await act(async () => pendingRun.resolve(Response.json({ run: workflowRun() })));
  expect(queue.mock.calls.map(([payload]) => [payload.prompt, payload.autoSend])).toEqual([]);
  expect(location.pathname).toBe('/studios/ads');
  expect(shownText()).toBe(false);
  expect(storedText()).toEqual([]);
});

it.each([false, true])('only falls back on Ads create failure in the original workspace (switch=%s)', async switched => {
  const { pendingRun, queue } = await startPendingAdsRun(false);
  if (switched) await act(async () => { setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'another' }); });
  await act(async () => pendingRun.reject(new Error('Offline')));
  expect(queue.mock.calls.map(([payload]) => [payload.prompt, payload.autoSend])).toEqual(switched ? [] : [['Work in progress', true]]);
  expect(location.pathname).toBe(switched ? '/studios/ads' : '/agent');
});

it('drops a late Ads result after another tab signs out and the same account returns', async () => {
  const { pendingRun, queue } = await startPendingAdsRun(false);
  const storage = safeLocalStorage()!;
  const previous = storage.getItem(STUDIO_LOGOUT_REVISION);
  storage.setItem(STUDIO_LOGOUT_REVISION, 'another-sign-out');
  await act(async () => pendingRun.resolve(Response.json({ run: workflowRun() })));
  expect(queue).not.toHaveBeenCalled();
  expect(location.pathname).toBe('/studios/ads');
  if (previous === null) storage.removeItem(STUDIO_LOGOUT_REVISION); else storage.setItem(STUDIO_LOGOUT_REVISION, previous);
});

it('does not create an Ads run after another tab switched the shared account', async () => {
  setCloudFeatureOverridesForTest({ workflows: true });
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  await type(await mount(createInputs[6]));
  safeLocalStorage()!.setItem(PRIVATE_SCOPE_STORAGE_KEY, 'grace:other');
  await click(await element('.om-sume-submit-btn'));
  expect(api.mock.calls.filter(([, init]) => String(init?.body).includes('"command":"create"'))).toEqual([]);
  expect(location.pathname).toBe('/studios/ads');
});

it.each(['add_pool', 'update_step'])('stops Ads provisioning after a workspace change during %s', async command => {
  const { pendingRun, queue, mutations } = await startPendingAdsRun(false, command);
  await act(async () => { setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'another' }); });
  await act(async () => pendingRun.resolve(Response.json({ run: workflowRun() })));
  expect(mutations).toEqual(['create', command]);
  expect(queue).not.toHaveBeenCalled();
  expect(location.pathname).toBe('/studios/ads');
});

it('drops a late Ads result before the other tab’s workspace change event arrives', async () => {
  const { pendingRun, queue } = await startPendingAdsRun(false);
  safeLocalStorage()!.setItem(PRIVATE_SCOPE_STORAGE_KEY, 'ada:another');
  await act(async () => pendingRun.resolve(Response.json({ run: workflowRun() })));
  expect(queue).not.toHaveBeenCalled();
  expect(location.pathname).toBe('/studios/ads');
});

it.each(['create', 'add_pool', 'update_step'])('hands off the original Ads run when %s finishes during verification', async command => {
  const { pendingRun, queue, mutations } = await startPendingAdsRun(false, command);
  await act(async () => beginPrivateOwnerVerification());
  await act(async () => pendingRun.resolve(Response.json({ run: workflowRun() })));
  expect(queue).not.toHaveBeenCalled();
  await act(async () => { setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' }); });
  expect(queue.mock.calls.map(([payload]) => [payload.prompt, payload.autoSend])).toEqual([['Work in progress', true]]);
  expect(mutations.filter(name => name === 'create')).toHaveLength(1);
});
