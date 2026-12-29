// @vitest-environment happy-dom
import { act } from 'react';
import { $getRoot, getNearestEditorFromDOMNode } from 'lexical';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { preloadAllWorkspacePages } from '../router/lazyPages';
import { setCloudFeatureOverridesForTest } from '../utils/cloudFeatures';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { isDesktopApp } from '../utils/platformHost';
import { navigateWorkspaceHistory } from '../utils/workspaceHistory';
import { resetAccountSummaryCacheForTest, signOutHostedAccount, syncHostedAccountAfterSignIn } from './AccountSettings';
import { readPersistedStudioDrafts, savePersistedStudioDraft } from './authRecoveryStore';
import { MotionApp } from './MotionApp';
import { setNativeValue } from './personalAgent.test-utils';
import { makeSnapshot } from './personalAgentFixtures';
import { STUDIO_LOGOUT_REVISION } from './privateAccountStorage';
import { getPrivateCacheEpoch, getPrivateStorageEpoch, getPrivateSwrIdentity, setPrivateSwrIdentity } from './swrCache';
import { uploadDraftAttachment } from './workspaceDraftTestHelpers';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const chat = {
  id: '22222222-2222-4222-8222-222222222222', title: 'A quiet game', engine: 'pilot', state: 'idle',
  interactionTrack: 'creative-align', supportsChoiceCard: true, createdAt: 1, updatedAt: 2, artifacts: [], approvals: [],
  messages: [
    { id: 'u', role: 'user', text: 'Build a game', createdAt: 1, interactionTrack: 'creative-align', supportsChoiceCard: true },
    { id: 'a', role: 'assistant', text: 'Pick a setting', status: 'completed', createdAt: 2, choiceCard: {
      id: 'setting', title: 'Choose', groups: [{ id: 'place', label: 'Place', selectionMode: 'single',
        options: [{ id: 'lake', label: 'Lake' }, { id: 'forest', label: 'Forest' }], defaultOptionIds: ['lake'] }],
    } },
  ],
};
let host: HTMLDivElement;
let root: Root;
const logout = vi.fn(() => Response.json({ ok: true }));
const account = { authenticated: true, user: { id: 'ada', name: 'Ada' }, activeWorkspace: { id: 'ws' } };
const api = async (input: string, init?: RequestInit) => {
  const { pathname } = new URL(input, location.origin);
  if (pathname.endsWith('/account/summary') || pathname === '/auth/session') return Response.json(account);
  if (pathname === '/auth/logout' && init?.method === 'POST') return logout();
  if (pathname.endsWith('/settings/account')) return Response.json({ state: 'signed-in', userId: 'ada', authMode: 'oidc', name: 'Ada' });
  if (pathname.endsWith('/models/status')) return Response.json({ providers: [{ id: 'opendesign', available: true }], routes: {} });
  if (pathname.endsWith('/models/catalog')) return Response.json({ models: [{
    id: 'opendesign:image', provider: 'opendesign', modelId: 'image', label: 'Image', modality: 'image',
    source: 'live', mode: 'text-to-image', supportsImageReference: true, maxInputImages: 3,
  }] });
  if (pathname.endsWith('/personal-agent')) return Response.json(makeSnapshot());
  if (pathname.endsWith('/catalog/templates')) return Response.json({ items: [{ id: 'poster', title: 'Poster', scenario: 'prototype' }] });
  if (pathname.endsWith('/catalog/skills')) return Response.json({ skills: [{ id: 'layout', title: 'Layout' }] });
  if (pathname.endsWith('/chats/' + chat.id)) return Response.json({ conversation: chat });
  return Response.json({ assets: [], items: [], total: 0, counts: {}, projects: [], sessions: [], agents: [], runtimes: [],
    providers: [], models: [], defaults: {}, conversations: [chat], games: [], jobs: [], preferences: {} });
};

beforeAll(() => preloadAllWorkspacePages());
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-02-01T12:00:00Z'));
  sessionStorage.clear();
  localStorage.clear();
  setPrivateSwrIdentity(null);
  resetAccountSummaryCacheForTest();
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('authenticated');
  setCloudFeatureOverridesForTest({ designStudio: true, gameStudio: true });
  vi.stubGlobal('fetch', api);
  vi.spyOn(location, 'replace').mockImplementation(() => {});
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  setCloudAuthHint(null);
  setCachedCloudDisklessMode(null);
  setCloudFeatureOverridesForTest(null);
  history.replaceState(null, '', '/');
});

async function mount(path: string, desktop = false) {
  if (desktop) vi.stubGlobal('__OPENMOTION_HOST__', {
    info: async () => ({ platform: 'darwin' }), capabilities: async () => ({}),
    invoke: async () => ({}), subscribe: () => () => {},
  });
  expect(isDesktopApp()).toBe(desktop);
  history.replaceState(null, '', path);
  await act(async () => root.render(<I18nProvider initialLocale="en"><MotionApp /></I18nProvider>));
}

async function find(selector: string, label?: string) {
  for (let i = 0; i < 100; i++) {
    const element = [...document.querySelectorAll<HTMLElement>(selector)].find(node => !label || node.textContent?.trim() === label);
    if (element) return element;
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 15)); });
  }
  throw new Error(`Missing ${selector} ${label ?? ''} on ${location.pathname}`);
}
const click = (element: HTMLElement) => act(async () => { element.click(); });
const twice = (element: HTMLElement) => act(async () => { element.click(); element.click(); });
const type = (element: HTMLElement, value: string) => act(async () => setNativeValue(element as HTMLTextAreaElement, value));
const menuItem = (label: string) => find('.om-account-menu [role="menuitem"]', label);
async function request(settings = false, selector = '.om-account-trigger') {
  const avatar = await find(selector);
  await click(avatar);
  if (!settings) {
    await twice(await menuItem('Sign out'));
    return avatar;
  }
  await click(await menuItem('Settings'));
  await click(await find('.om-settings-sections button', 'Account'));
  const action = await find('.om-account-summary button', 'Sign out');
  await twice(action);
  return action;
}

async function cancel(trigger: HTMLElement) {
  expect(logout).not.toHaveBeenCalled();
  expect(document.querySelectorAll('[role="dialog"].om-dialog')).toHaveLength(1);
  await click(await find('.om-dialog button', 'Cancel'));
  await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  expect(logout).not.toHaveBeenCalled();
}

it.each([false, true])('guards Odi in the collapsed account menu (desktop=%s)', async desktop => {
  localStorage.setItem('openmotion.app-sidebar.open', '0');
  await mount('/odi', desktop);
  const field = await find('.om-pa-composer textarea');
  await type(field, 'Unsent message');
  const selector = '.om-app-collapsed-bar-right .om-account-trigger';
  await cancel(await request(false, selector));
  expect((field as HTMLTextAreaElement).value).toBe('Unsent message');
  await request(false, selector);
  await twice(await find('.om-dialog button', 'Sign out'));
  expect(logout).toHaveBeenCalledTimes(1);
});

it('guards pending and completed attachments from the mobile header without text', async () => {
  vi.stubGlobal('innerWidth', 390);
  const upload = Promise.withResolvers<Response>();
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) =>
    String(input).includes('/super-agent/uploads') ? upload.promise : api(input, init));
  await mount('/agent');
  await find('.om-sa-stream input[type="file"]');
  await uploadDraftAttachment(host);
  await cancel(await request(false, '.om-app-collapsed-bar-right .om-account-trigger'));
  await act(async () => upload.resolve(Response.json({ attachment: {
    id: 'file', kind: 'file', title: 'notes.txt', rootKey: 'upload', filePath: 'notes.txt',
  } })));
  expect((await find('.om-sa-inline-mention')).textContent).toContain('notes.txt');
  await cancel(await request(true));
});

it.each([
  ['/explore', '.om-home-agent-input'],
  ['/skills/manim', '.om-skill-form textarea'],
  ['/odi', '.om-pa-composer textarea'],
])('keeps an unsent %s brief through navigation and Settings cancellation', async (path, selector) => {
  await mount(path);
  await type(await find(selector), 'Unsent brief');
  await act(async () => navigateWorkspaceHistory('/agent'));
  await find('.om-sa-composer-editor');
  await cancel(await request(true));
  await act(async () => navigateWorkspaceHistory(path));
  expect((await find(selector) as HTMLTextAreaElement).value).toBe('Unsent brief');
  await type(await find(selector), '   ');
  await request();
  expect(logout).toHaveBeenCalledTimes(1);
});

it.each(['template', 'skill'])('guards a Design %s chip with no text from the avatar', async kind => {
  await mount('/design/prototype');
  const field = await find('.om-design-composer-input');
  await type(field, '@');
  await click(await find(`.om-design-mention-item[data-kind="${kind}"]`));
  await type(field, '');
  expect((await find('.om-design-attached-chips')).textContent).toContain('@' + kind);
  await cancel(await request());
  expect((await find('.om-design-attached-chips')).textContent).toContain('@' + kind);
});

it.each([false, true])('checks restored references but ignores empty options on a fresh Settings page (reference=%s)', async reference => {
  setPrivateSwrIdentity({ userId: 'ada', workspaceId: 'ws' });
  savePersistedStudioDraft('assets/create', {
    modality: 'image', prompt: '', batchCount: 2,
    references: reference ? [{ name: 'Lake', reference: { assetId: 'lake', versionId: 'v1' } }] : [],
  });
  await mount('/settings/account', true);
  const trigger = await find('.om-account-summary button', 'Sign out');
  await click(trigger);
  if (reference) await cancel(trigger);
  else expect(logout).toHaveBeenCalledTimes(1);
});

it('guards only changed choices in the existing chat header', async () => {
  await mount('/agent/' + chat.id);
  await click(await find('[data-choice-option-id="forest"]'));
  await cancel(await request(false, '.om-session-actions .om-account-trigger'));
  await click(await find('[data-choice-action="reset"]'));
  await request();
  expect(logout).toHaveBeenCalledTimes(1);
});

it.each([
  ['/explore', '.om-home-agent-input'],
  ['/skills/manim', '.om-skill-form textarea'],
  ['/odi', '.om-pa-composer textarea'],
])('drops parked %s checks when the account changes in Settings', async (path, selector) => {
  await mount(path);
  await type(await find(selector), 'Old private text');
  await request(true);
  expect(document.querySelector('.om-dialog')).toBeTruthy();
  await act(async () => { setPrivateSwrIdentity({ userId: 'other', workspaceId: 'other' }); });
  expect(document.querySelector('.om-dialog')).toBeNull();
  await click(await find('.om-settings-heading button', 'Go back'));
  expect((await find(selector) as HTMLTextAreaElement).value).toBe('');
  expect(logout).not.toHaveBeenCalled();
});

it('ignores sample workflow inputs, warns for edits, then ignores a restored default', async () => {
  await mount('/apps/christmas-avatar');
  const field = await find('#od-wa-field-subject') as HTMLTextAreaElement;
  const sample = field.value;
  expect(sample.trim()).toBeTruthy();
  await type(field, 'A new unsent subject');
  await cancel(await request());
  expect(field.value).toBe('A new unsent subject');
  await type(field, sample);
  await request();
  expect(logout).toHaveBeenCalledTimes(1);
});

it('keeps the Motion template page prompt while in Settings', async () => {
  await mount('/motion');
  const editor = await find('.om-sa-composer-editor');
  expect(location.pathname).toBe('/studios/motion');
  await act(async () => {
    getNearestEditorFromDOMNode(editor)!.update(() => { $getRoot().selectEnd().insertText('Motion brief'); });
  });
  await cancel(await request(true));
  await click(await find('.om-settings-heading button', 'Go back'));
  expect((await find('.om-sa-composer-editor')).textContent).toBe('Motion brief');
});

const syncEditors = [
  ['/explore', '.om-home-agent-input'],
  ['/skills/manim', '.om-skill-form textarea'],
  ['/studios/ads?skill=openmotion-flat-lay-product', '.om-skill-form textarea'],
  ['/create/text-to-image', '.om-media-prompt'],
] as const;

it.each(syncEditors)('refreshes private caches without retiring %s on same-account sign-in', async (path, selector) => {
  await mount(path);
  await type(await find(selector), 'Keep this draft');
  expect(getPrivateSwrIdentity()).toBe('ada:ws');
  const storage = getPrivateStorageEpoch();
  const cache = getPrivateCacheEpoch();
  const revision = localStorage.getItem(STUDIO_LOGOUT_REVISION);
  await act(async () => { expect((await syncHostedAccountAfterSignIn())?.state).toBe('signed-in'); });
  expect((await find(selector) as HTMLTextAreaElement).value).toBe('Keep this draft');
  expect(getPrivateStorageEpoch()).toBe(storage);
  expect(localStorage.getItem(STUDIO_LOGOUT_REVISION)).toBe(revision);
  expect(getPrivateCacheEpoch()).toBeGreaterThan(cache);
  await cancel(await request());
});

it.each(['sign out', 'other user', 'other workspace', 'missed logout'])('retires live and stored drafts on %s', async reason => {
  const [path, selector] = syncEditors[3];
  await mount(path);
  await type(await find(selector), 'Private image');
  expect(getPrivateSwrIdentity()).toBe('ada:ws');
  expect(Object.values(readPersistedStudioDrafts()).some(draft => draft.prompt === 'Private image')).toBe(true);
  const storage = getPrivateStorageEpoch();
  if (reason === 'missed logout') localStorage.setItem(STUDIO_LOGOUT_REVISION, 'another-login');
  const next = {
    ...account,
    user: reason === 'other user' ? { id: 'bob', name: 'Bob' } : account.user,
    activeWorkspace: reason === 'other workspace' ? { id: 'ws2' } : account.activeWorkspace,
  };
  vi.stubGlobal('fetch', (input: string, init?: RequestInit) => String(input).includes('/account/summary')
    ? Promise.resolve(Response.json(next)) : api(input, init));
  await act(async () => {
    if (reason === 'sign out') await signOutHostedAccount();
    else expect((await syncHostedAccountAfterSignIn())?.state).toBe('signed-in');
  });
  expect(getPrivateStorageEpoch()).toBeGreaterThan(storage);
  expect(getPrivateSwrIdentity()).toBe(reason === 'sign out' ? null : next.user.id + ':' + next.activeWorkspace.id);
  expect((await find(selector) as HTMLTextAreaElement).value).toBe('');
  expect(Object.values(readPersistedStudioDrafts()).some(draft => draft.prompt === 'Private image')).toBe(false);
  expect(document.querySelector('.om-dialog')).toBeNull();
});

it('keeps a custom workflow subject while signing out through Settings', async () => {
  await mount('/apps/christmas-avatar');
  const selector = '#od-wa-field-subject';
  const field = await find(selector) as HTMLTextAreaElement;
  const sample = field.value;
  await type(field, 'Unsent character');
  await cancel(await request(true));
  await click(await find('.om-settings-heading button', 'Go back'));
  expect((await find(selector) as HTMLTextAreaElement).value).toBe('Unsent character');
  await type(await find(selector), sample);
  await request(true);
  expect(logout).toHaveBeenCalledTimes(1);
});
