// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { setPrivateSwrIdentity } from '../motion/swrCache';
import { safeSessionStorage } from '../utils/safeStorage';
import { buildHandoffDraftSeed, type LandingEntry } from './optimisticHandoff';
import { flush, LandingHarness, type HandoffHarnessControls } from './landingHandoff.testHarness';

const mocks = vi.hoisted(() => ({
  href: '', account: vi.fn(), hold: vi.fn(), read: vi.fn(), claim: vi.fn(), remove: vi.fn(),
}));
vi.mock('../gameHostBoundary/chrome', () => ({
  currentGameUrl: () => new URL(mocks.href),
  replaceGameUrl: (next: string) => { mocks.href = new URL(next, mocks.href).href; },
}));
vi.mock('../motion/superAgentHandoff', () => ({ holdSuperAgentHandoff: mocks.hold }));
vi.mock('../motion/AccountSettings', () => ({ readHostedAccountSummary: mocks.account }));
vi.mock('../utils/cloudRuntime', () => ({ getCachedCloudDisklessMode: () => true }));
vi.mock('./landingHomeHandoff', async importOriginal => ({
  ...await importOriginal<typeof import('./landingHomeHandoff')>(),
  readLandingHomeHandoff: mocks.read, claimLandingHomeHandoff: mocks.claim, deleteLandingHomeHandoff: mocks.remove,
}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  safeSessionStorage()?.clear();
});

function setup(autoSend = false) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const storage = safeSessionStorage()!;
  storage.clear();
  const id = 'homepage';
  const workspace = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  mocks.href = 'https://example.test/agent?home_handoff=' + id;
  const record = { id, ownerKind: 'authenticated', ownerAccountId: 'app-A', ownerWorkspaceId: workspace,
    prompt: 'original', createdAt: Date.now(), media: { ratio: '16:9' }, rolloutAutoSend: true };
  mocks.read.mockResolvedValue(record);
  mocks.claim.mockResolvedValue({ status: 'claimed', record, canAutoSend: autoSend });
  mocks.account.mockResolvedValue({ state: 'signed-in', appUserId: 'app-A', userId: 'A', activeWorkspace: { id: workspace } });
  const root = createRoot(document.createElement('div'));
  const controls = {} as HandoffHarnessControls;
  const notice = vi.fn();
  const mount = async (key: number) => {
    await act(async () => root.render(<LandingHarness key={key} controls={controls} onNotice={notice} applyPendingHandoff={vi.fn()} />));
    await flush();
    return mocks.hold.mock.lastCall?.[0] as LandingEntry;
  };
  return { mount, storage, controls, notice, workspace, close: () => act(async () => root.unmount()) };
}

it.each(['original', 'edited', 'new text', 'new attachment', 'quota', 'auto'])(
  'pins the homepage submission before a slow response and reload for %s', async mode => {
    const { mount, storage, controls, notice, close } = setup(mode === 'auto');
    try {
      const entry = await mount(1);
      const first = buildHandoffDraftSeed(1, entry);
      const text = mode === 'original' || mode === 'auto' ? entry.prompt : 'edited';
      const files = mode === 'auto' ? [] : [{ kind: 'file' as const, id: 'manual', title: 'a.txt' }];
      if (mode === 'quota') {
        vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
        expect(first.prepareLanding?.(text, files)).toBe(false);
        expect(notice).toHaveBeenCalledWith('Your prompt was not saved. Copy it before leaving this page.');
        return;
      }
      const request = mode === 'auto' ? entry.requestId : first.prepareLanding?.(text, files);
      expect(request).toBe(entry.requestId);
      mocks.href = 'https://example.test/agent';
      const restored = await mount(2);
      expect(restored.prompt).toBe(text);
      expect(restored.autoSend).toBe(false);
      expect(restored.hiddenInstructions).toBe(entry.hiddenInstructions);
      const retry = buildHandoffDraftSeed(2, restored);
      const nextText = mode === 'new text' ? 'changed again' : text;
      const nextFiles = mode === 'new attachment' ? [] : restored.attachments ?? [];
      const next = retry.prepareLanding?.(nextText, nextFiles);
      expect(typeof next).toBe('string');
      expect(next === request).toBe(!mode.startsWith('new'));
      expect(retry.prepareLanding?.(nextText, nextFiles)).toBe(next);
      await controls.onSent?.(next as string);
      expect(storage.getItem('om:studio:landing-draft:v1')).toBeNull();
    } finally { await close(); }
  },
);

it('does not restore or resubmit a successfully sent manual draft after a fresh mount', async () => {
  const { mount, controls, storage, close } = setup();
  try {
    const entry = await mount(1);
    const seed = buildHandoffDraftSeed(1, entry);
    const request = seed.prepareLanding?.(entry.prompt, entry.attachments ?? []);
    expect(request).toBe(entry.requestId);
    expect(JSON.parse(storage.getItem('om:studio:landing-draft:v1')!).submitted.id).toBe(request);
    await controls.onSent!(request as string);
    expect(storage.getItem('om:studio:landing-draft:v1')).toBeNull();
    mocks.href = 'https://example.test/agent';
    mocks.hold.mockClear();
    await mount(2);
    expect(mocks.hold).not.toHaveBeenCalled();
    expect(mocks.claim).toHaveBeenCalledTimes(1);
  } finally { await close(); }
});

it('rejects a different Studio user even when the app account and workspace match', async () => {
  const { mount, workspace, close } = setup();
  try {
    await mount(1);
    mocks.href = 'https://example.test/agent';
    mocks.hold.mockClear();
    mocks.account.mockResolvedValue({ state: 'signed-in', appUserId: 'app-A', userId: 'B', activeWorkspace: { id: workspace } });
    await mount(2);
    expect(mocks.hold).not.toHaveBeenCalled();
  } finally { await close(); }
});

it.each(['same tab', 'reload', 'incomplete'])('retries only inconclusive first guest account reads on %s', async scenario => {
  const { IDBFactory } = await import('fake-indexeddb');
  const actual = await vi.importActual<typeof import('./landingHomeHandoff')>('./landingHomeHandoff');
  const { mount, storage, controls, notice, close, workspace } = setup();
  setPrivateSwrIdentity({ userId: 'A', workspaceId: workspace });
  try {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const id = 'homepage';
    storage.setItem(actual.LANDING_HOME_HANDOFF_POINTER_KEY, JSON.stringify({ id, createdAt: Date.now() }));
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('opendesign.home-studio-handoff.v1', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('drafts', { keyPath: 'id' });
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('drafts', 'readwrite');
        tx.objectStore('drafts').put({ id, ownerKind: 'guest', createdAt: Date.now(), prompt: 'guest text' });
        tx.oncomplete = () => { open.result.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
    });
    mocks.read.mockImplementation(actual.readLandingHomeHandoff);
    mocks.claim.mockImplementation(actual.claimLandingHomeHandoff);
    if (scenario === 'incomplete') mocks.account.mockResolvedValueOnce({ state: 'signed-in', activeWorkspace: null });
    else mocks.account.mockRejectedValueOnce(new Error('temporary failure'));
    await mount(1);
    await vi.waitFor(() => expect(mocks.account).toHaveBeenCalledTimes(1));
    if (scenario === 'incomplete') {
      await vi.waitFor(() => expect(notice).toHaveBeenCalledTimes(1));
      expect(mocks.claim).toHaveBeenCalledWith(id, expect.any(String), null, true, true);
      await mount(2);
      await vi.waitFor(() => expect(notice).toHaveBeenCalledTimes(2));
      expect(await mocks.claim.mock.results[1].value).toEqual({ status: 'unverified-guest' });
      expect(await actual.readLandingHomeHandoff(id)).toMatchObject({ prompt: 'guest text' });
      expect(mocks.hold).not.toHaveBeenCalled();
    } else {
      expect(mocks.claim).not.toHaveBeenCalled();
      expect(mocks.hold).not.toHaveBeenCalled();
      if (scenario === 'reload') {
        await mount(2);
        await vi.waitFor(() => expect(notice).toHaveBeenCalledWith(expect.stringContaining('verify your account')));
        expect(mocks.claim).not.toHaveBeenCalled();
        expect(mocks.hold).not.toHaveBeenCalled();
        return;
      }
      await act(async () => controls.setEpoch(2));
      await vi.waitFor(() => expect(mocks.hold).toHaveBeenCalledTimes(1));
      expect(mocks.claim).toHaveBeenCalledExactlyOnceWith(id, expect.any(String),
        expect.objectContaining({ userId: 'A', appUserId: 'app-A' }), false);
      expect(mocks.hold).toHaveBeenCalledWith(expect.objectContaining({ prompt: 'guest text', autoSend: false }));
      expect(notice).not.toHaveBeenCalled();
    }
    expect(mocks.remove).not.toHaveBeenCalled();
  } finally { await close(); setPrivateSwrIdentity(null); }
});

it('ignores unrelated completions and consumes only the active landing draft on a template click', async () => {
  const { mount, controls, storage, close } = setup();
  try {
    const entry = await mount(1);
    const seed = buildHandoffDraftSeed(1, entry);
    await controls.onSent!('og-first:' + crypto.randomUUID());
    expect(storage.getItem('om:studio:landing-draft:v1')).not.toBeNull();
    expect(seed.consumeLanding!()).toBe(true);
    expect(seed.prepareLanding!(entry.prompt, entry.attachments ?? [])).toBe(false);
    expect(storage.getItem('om:studio:landing-draft:v1')).toBeNull();
    mocks.href = 'https://example.test/agent';
    mocks.hold.mockClear();
    await mount(2);
    expect(mocks.hold).not.toHaveBeenCalled();
  } finally { await close(); }
});

it('releases the source on template Send after a failed draft save', async () => {
  const { mount, storage, close } = setup();
  try {
    vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    const seed = buildHandoffDraftSeed(1, await mount(1));
    expect(seed.landing!.accept(false)).toBe(true);
    expect(mocks.remove).not.toHaveBeenCalled();
    expect(seed.consumeLanding!()).toBe(true);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('homepage');
    expect(mocks.href).not.toContain('home_handoff');
  } finally { await close(); }
});
