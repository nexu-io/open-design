// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';

const hooks = vi.hoisted(() => {
  // Node shares native channels across Vitest threads. Keep this console and Studio pair isolated.
  const prefix = crypto.randomUUID();
  vi.stubGlobal('BroadcastChannel', class extends BroadcastChannel {
    constructor(name: string) { super(prefix + ':' + name); }
  });
  // The merged host announces its public base before any module reads it.
  const meta = document.createElement('meta');
  meta.name = 'od-public-base';
  meta.content = '/studio';
  meta.dataset.origin = window.location.origin;
  meta.dataset.api = '/studio/_api/site';
  meta.dataset.auth = '/studio/_api/game';
  meta.dataset.assets = '/studio-assets/game/abc1234';
  meta.dataset.amrSignoutEnabled = '1';
  meta.dataset.amrSignoutOrigin = window.location.origin;
  document.head.appendChild(meta);
  return { request: vi.fn() };
});
vi.mock('./gatewayClient', () => ({ gatewayRequest: hooks.request }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: vi.fn() }));
vi.mock('./entitlementModalBus', async importOriginal => ({
  ...await importOriginal<typeof import('./entitlementModalBus')>(),
  isCloudWebMode: () => true,
}));

import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import {
  getHostedAccountState, readHostedAccountSummary, resetAccountSummaryCacheForTest,
  syncHostedAccountAfterSignIn, syncHostedActiveWorkspace, useAccountSummary,
} from './AccountSettings';
import { chatHeaders } from '../../../shared/chat-submission';
import { captureChatSubmission } from './chatOwner';
import { markOdSilentSignInResolved, resetOdSilentSignInForTest } from './odSilentSignIn';
import { readPersistedStudioDrafts, savePersistedStudioDraft } from './authRecoveryStore';
import { STUDIO_DRAFT_OWNER_KEY } from '../../../shared/draft-carry';
import {
  getPrivateSwrIdentity, readSwrCache, setPrivateSwrIdentity, setSwrCacheEnabledForTests, writeSwrCache,
} from './swrCache';
import { OD_AUTH_SESSION_CHANNEL_NAME, resetOdSessionChannelForTest } from './odSessionChannel';

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  setCachedCloudDisklessMode(true);
  setSwrCacheEnabledForTests(true);
  resetAccountSummaryCacheForTest();
  setPrivateSwrIdentity(null);
  markOdSilentSignInResolved();
  hooks.request.mockReset();
});

afterEach(() => {
  resetAccountSummaryCacheForTest();
  setPrivateSwrIdentity(null);
  resetOdSilentSignInForTest();
  setCachedCloudDisklessMode(null);
  setSwrCacheEnabledForTests(null);
  vi.restoreAllMocks();
});

afterAll(() => {
  resetOdSessionChannelForTest();
  vi.unstubAllGlobals();
});

function dispatchTabEvent(type: 'visibilitychange' | 'focus') {
  const target: EventTarget = type === 'visibilitychange' ? document : window;
  target.dispatchEvent(type === 'focus' ? new FocusEvent(type) : new Event(type));
}

const signedIn = { authenticated: true, user: { id: 'u1', email: 'a@example.test', displayName: 'A' } };
const summaryReads = () => hooks.request.mock.calls.filter(([route]) => String(route).startsWith('settings/account') || String(route).startsWith('account/summary')).length;

const switched = { authenticated: true, user: { id: 'u2', email: 'b@example.test', displayName: 'B' } };

it('ODSM-077 refreshes A to B when a sleeping Studio tab missed the console switch', async () => {
  const { ApplicationAccountMenu } = await import('./ApplicationChrome');
  hooks.request.mockResolvedValue(signedIn);
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.useFakeTimers();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    const menu = createElement(ApplicationAccountMenu, { settings: null, openSettings: vi.fn(), trackingPage: 'studio' });
    await act(async () => root.render(menu));
    expect(getPrivateSwrIdentity()).toBe('u1:default');
    const avatar = () => container.querySelector('[aria-label="Account menu"]')?.textContent;
    expect(avatar()).toBe('A');
    const catalog = { activeId: 'P', projects: [{ id: 'P', title: 'A private project' }] };
    writeSwrCache('private', 'workspace-catalog', catalog, 300_000);
    savePersistedStudioDraft('P', { prompt: 'A private prompt' });
    const before = summaryReads();
    visibility.mockReturnValue('hidden');
    await act(async () => { dispatchTabEvent('visibilitychange'); });
    // No channel messages arrive during suspension. The next visible read must stand alone.
    const next = Promise.withResolvers<typeof switched>();
    hooks.request.mockReturnValue(next.promise);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(summaryReads()).toBe(before);
    expect(getPrivateSwrIdentity()).toBe('u1:default');
    expect(readSwrCache('private', 'workspace-catalog')).toEqual(catalog);
    expect(readPersistedStudioDrafts().P?.prompt).toBe('A private prompt');
    visibility.mockReturnValue('visible');
    await act(async () => {
      dispatchTabEvent('visibilitychange');
      dispatchTabEvent('focus');
    });
    // Visibility and focus must share a single in-flight read on this baseline.
    expect(summaryReads()).toBe(before + 1);
    expect(avatar()).not.toBe('B');
    expect(getPrivateSwrIdentity()).not.toBe('u2:default');

    await act(async () => { next.resolve(switched); });
    expect(avatar()).toBe('B');
    expect(getPrivateSwrIdentity()).toBe('u2:default');

    expect(summaryReads()).toBe(before + 1);
    // A verified switch must settle even after the summary cache expires.
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(summaryReads()).toBe(before + 1);
    expect(avatar()).toBe('B');
    expect(getPrivateSwrIdentity()).toBe('u2:default');

    expect(readSwrCache('private', 'workspace-catalog')).toBeNull();
    expect(readPersistedStudioDrafts().P).toBeUndefined();

    // Remount on the stale project URL. Record every frame, including initial cache hydration.
    const { useWorkspace } = await import('./useWorkspace');
    const frames: string[][] = [];
    const Workspace = () => {
      const { projects, status } = useWorkspace(async () => {}, 'P');
      frames.push(projects.map(project => project.id));
      expect(status?.projectId).not.toBe('P');
      expect(readPersistedStudioDrafts().P).toBeUndefined();
      return null;
    };
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async input =>
      String(input).endsWith('/projects')
        ? Response.json({ activeId: 'Q', projects: [{ id: 'Q', title: 'B project' }] })
        : Response.json({ code: 'PROJECT_NOT_FOUND' }, { status: 404 }));
    await act(async () => root.render(createElement(Workspace)));
    const reads = fetcher.mock.calls.map(([input]) => new URL(String(input), location.origin));
    expect(reads.some(url => url.pathname.endsWith('/project/status') && url.searchParams.get('projectId') === 'P')).toBe(true);
    expect(frames[0]).toEqual([]);
    expect(frames.flat()).not.toContain('P');
    expect(frames.at(-1)).toEqual(['Q']);
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  }
});

it('ODSM-078 ignores a late login summary for A after the console switches to B', async () => {
  const { ApplicationAccountMenu } = await import('./ApplicationChrome');
  const { readAgentTask } = await import('../scenario/ScenarioStudioView');
  // A merged console can also verify each changed notice before rearming silent sign-in.
  let current = { appUserId: 'u1', sessionId: 'session-a' };
  const amr = await import('../api/amrSession');
  vi.spyOn(amr, 'resolveAmrSession').mockImplementation(async () => ({ target: current, failed: false }));
  const login = Promise.withResolvers<typeof signedIn>();
  const started = Promise.withResolvers<void>();
  const switchedRead = Promise.withResolvers<void>();
  hooks.request
    .mockResolvedValueOnce({ authenticated: false })
    .mockImplementationOnce(() => { started.resolve(); return login.promise; })
    .mockImplementationOnce(async () => { switchedRead.resolve(); return switched; });
  const ids: Array<string | undefined> = [];
  const Consumer = () => {
    ids.push(useAccountSummary({ eager: false }).account?.userId);
    return createElement(ApplicationAccountMenu, { settings: null, openSettings: vi.fn() });
  };
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const toggle = async () => {
    const trigger = container.querySelector<HTMLButtonElement>('[aria-label="Account menu"]')!;
    await act(async () => { trigger.click(); });
  };
  const menuName = () => document.querySelector('[role="menuitem"] strong')?.textContent;
  const site = new BroadcastChannel(OD_AUTH_SESSION_CHANNEL_NAME);
  try {
    await act(async () => root.render(createElement(Consumer)));
    expect(getHostedAccountState()).toBe('signed-out');
    await act(async () => {
      site.postMessage('changed');
      await started.promise;
    });
    current = { appUserId: 'u2', sessionId: 'session-b' };
    await act(async () => {
      site.postMessage('changed');
      await switchedRead.promise;
    });
    expect(ids.at(-1)).toBe('u2');
    expect(getPrivateSwrIdentity()).toBe('u2:default');
    await toggle();
    expect(menuName()).toBe('B');
    await toggle();
    expect(menuName()).toBeUndefined();
    const task = { runId: 'run-b', chatId: 'chat-b', state: 'running' };
    safeLocalStorage()!.setItem('om-studio-agent-task:' + task.runId, JSON.stringify(task));
    savePersistedStudioDraft('image', { prompt: 'B prompt' });
    await act(async () => { login.resolve(signedIn); await login.promise; });
    await toggle();
    expect(menuName()).toBe('B');
    expect(readAgentTask(task.runId)).toEqual(task);
    expect(readPersistedStudioDrafts().image?.prompt).toBe('B prompt');
    expect(JSON.parse(safeSessionStorage()!.getItem(STUDIO_DRAFT_OWNER_KEY)!)[0]).toBe('u2:default');
    expect(ids).not.toContain('u1');
    expect(ids.at(-1)).toBe('u2');
    expect(getPrivateSwrIdentity()).toBe('u2:default');
    expect(summaryReads()).toBe(3);

    // A genuine departure from B must retire both records.
    act(() => { setPrivateSwrIdentity({ userId: 'u1', workspaceId: 'default' }); });
    expect(readAgentTask(task.runId)).toBeNull();
    expect(readPersistedStudioDrafts().image).toBeUndefined();
  } finally {
    site.close();
    act(() => root.unmount());
    container.remove();
  }
});

function checkPrivateOwners() {
  const address = signedIn.user.email;
  const owners = [safeLocalStorage()?.getItem('om:swr:v1:private-scope'), safeSessionStorage()?.getItem(STUDIO_DRAFT_OWNER_KEY)];
  expect(owners.map(owner => Boolean(owner?.includes(address) || owner?.includes(encodeURIComponent(address))))).toEqual([false, false]);
  expect(getPrivateSwrIdentity() === null).toBe(true);
}

it('rejects an unbound exchange before publishing the account or claiming drafts', async () => {
  for (const id of [undefined, '  ', 99, signedIn.user.email, encodeURIComponent(signedIn.user.email)]) {
    hooks.request.mockResolvedValueOnce({ ...signedIn, user: { ...signedIn.user, id } });
    const result = await syncHostedAccountAfterSignIn(() => true);
    checkPrivateOwners();
    expect(result === null).toBe(true);
    expect(getHostedAccountState() === 'signed-in').toBe(false);
  }
});

it.each([false, true])('does not reuse a display-only summary for ownership (billing=%s)', async billing => {
  hooks.request.mockResolvedValueOnce({ ...signedIn, user: { id: '' } }).mockResolvedValueOnce(signedIn);
  expect((await readHostedAccountSummary(billing, true)).userId).toBeUndefined();
  expect((await readHostedAccountSummary(billing, true)).userId).toBe('u1');
});

it('keeps the saved owner when a popup returns an inconclusive legacy summary', async () => {
  setPrivateSwrIdentity({ userId: 'u1', workspaceId: 'ws' });
  hooks.request.mockResolvedValueOnce({ state: 'signed-in', user: { id: null } });
  expect(await syncHostedAccountAfterSignIn()).toBeNull();
  expect(getPrivateSwrIdentity()).toBe('u1:ws');
});

it.each([signedIn, switched])('restricts a rejected prompt to the new user while their workspace loads ($user.id)', async next => {
  const activeWorkspace = { id: 'ws' };
  hooks.request.mockResolvedValueOnce({ ...signedIn, activeWorkspace });
  await syncHostedAccountAfterSignIn();
  const original = captureChatSubmission(true)!;
  expect(original.binding.owner).toEqual({ user: 'u1', workspace: 'ws' });

  hooks.request.mockResolvedValueOnce(signedIn);
  await syncHostedAccountAfterSignIn();
  expect(captureChatSubmission(true)?.binding).toBe(original.binding);
  expect(captureChatSubmission(true)?.session).toBe(original.session);

  hooks.request.mockResolvedValueOnce({ ...switched, activeWorkspace: { id: ' ' } });
  await syncHostedAccountAfterSignIn();
  const draft = captureChatSubmission()!;
  expect(draft.binding.owner).toBeUndefined();
  expect(draft.binding).not.toBe(original.binding);
  expect(draft.session).not.toBe(original.session);
  await expect(chatHeaders(draft)).rejects.toThrow('Could not update account');
  expect(draft.canRestoreDraft?.()).toBe('pending');

  if (next === switched) {
    syncHostedActiveWorkspace({ ...activeWorkspace, slug: 'team', name: 'Team', role: 'owner' });
  } else {
    hooks.request.mockResolvedValueOnce({ ...next, activeWorkspace });
    await syncHostedAccountAfterSignIn();
  }
  expect(draft.canRestoreDraft?.()).toBe(next === switched);
});

it('does not bind a chat to an invalid workspace from a switch response', async () => {
  hooks.request.mockResolvedValueOnce(signedIn);
  await syncHostedAccountAfterSignIn();
  const workspace = { slug: 'team', name: 'Team', role: 'owner' } as const;
  syncHostedActiveWorkspace({ ...workspace, id: 'ws\0' });
  expect(getPrivateSwrIdentity()).toBe('u1:default');
  expect(captureChatSubmission(true)?.binding.owner).toBeUndefined();
  syncHostedActiveWorkspace({ ...workspace, id: 'ws' });
  expect(captureChatSubmission(true)?.binding.owner).toEqual({ user: 'u1', workspace: 'ws' });
});

it('keeps the signed-in menu on a full-page return without using the email as a private identity', async () => {
  const { ApplicationAccountMenu } = await import('./ApplicationChrome');
  hooks.request.mockResolvedValue({ ...signedIn, user: { ...signedIn.user, id: undefined } });
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(ApplicationAccountMenu, { settings: null, openSettings: vi.fn(), trackingPage: 'studio' })));
    expect(container.querySelector('[aria-label="Account menu"]')?.textContent === 'A').toBe(true);
    expect(getHostedAccountState()).toBe('signed-in');
    checkPrivateOwners();
  } finally {
    act(() => root.unmount());
  }
});
