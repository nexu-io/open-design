// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { installPrivateSession, readPrivateView, verifyPrivateSession } from '../motion/privateSession';
import { acceptVerifiedSession, resetAccountSummaryCacheForTest, useAccountSummary } from '../motion/AccountSettings';
import * as assetClient from '../motion/assetClient';
import * as gateway from '../motion/gatewayClient';
import { PRIVATE_SCOPE_STORAGE_KEY } from '../motion/privateAccountStorage';
import { dispatchPrivateAccountChanged, getPrivateSwrIdentity, setPrivateSwrIdentity } from '../motion/swrCache';
import { simulateBrowserEvent } from '../utils/motionLaneTestUtils';
import { safeLocalStorage } from '../utils/safeStorage';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { jsonResponse, makeRun, RUN_ID } from './scenarioWorkspaceTestFixtures';
import { I18nProvider } from '../i18n/I18n';
import { clearAdsStudioSeed } from './adsStudioSeed';
import { setFieldValue } from './steps/stepTestHelpers';
import { ScenarioWorkspace } from './ScenarioWorkspace';
import { clearScenarioListCache } from './scenarioClient';

const picker = vi.hoisted(() => vi.fn<(props: { onPickMany: (items: unknown[]) => void }) => null>(() => null));
vi.mock('../motion/AssetBrowser', async original => ({
  ...await original<typeof import('../motion/AssetBrowser')>(), AssetPicker: picker,
}));

let container: HTMLDivElement;
let root: Root;
let disposeSession: (() => void) | undefined;

beforeEach(() => {
  clearScenarioListCache();
  clearAdsStudioSeed();
  window.history.replaceState(null, '', '/');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  disposeSession?.();
  disposeSession = undefined;
  vi.useRealTimers();
  container.remove();
  setPrivateSwrIdentity(null);
  resetAccountSummaryCacheForTest();
  setCachedCloudDisklessMode(null);
  picker.mockClear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('manual workspace account changes', () => {
  async function mountCampaign(verified = true, runId: string | null = RUN_ID) {
    resetAccountSummaryCacheForTest();
    setCachedCloudDisklessMode(true);
    const account = (id: string) => ({ authenticated: true, user: { id, displayName: id } });
    const summary = vi.spyOn(gateway, 'gatewayRequest').mockResolvedValue(account('first'));
    const run = makeRun();
    const commands: string[] = [];
    const savedBriefs: unknown[] = [];
    const created = Promise.withResolvers<void>();
    const added = Promise.withResolvers<void>();
    // Keep fetch and window.fetch linked so the installed session guard sees scenario requests.
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (_input, init) => {
      const args = JSON.parse(String(init?.body ?? '{}')).arguments?.scenario;
      if (!args) return jsonResponse({});
      commands.push(args.command);
      if (args.command === 'update_brief') savedBriefs.push(args.brief);
      if (args.command === 'create') await created.promise;
      if (args.command === 'add_pool' && args.items.length === 50) await added.promise;
      if (args.command === 'list') return jsonResponse({ runs: [], nextOffset: null });
      return jsonResponse({ run: args.runId ? { ...run, id: args.runId } : run, poolItemIds: ['new'] });
    }));
    const onRoute = vi.fn();
    function Shell({ mode }: { mode: 'manual' | 'agent' | 'studio' }) {
      useAccountSummary({ eager: verified });
      return <I18nProvider initialLocale="en">
        <ScenarioWorkspace scenarioId="black-friday" runId={runId} stepId="brief" mode={mode} active
          onRoute={onRoute} onExplore={vi.fn()} onOpenHub={vi.fn()} onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()} onOpenModelHub={vi.fn()} onOpenBlackFriday={vi.fn()}
          onOpenTemplateLibrary={vi.fn()} onOpenStudioScene={vi.fn()} onOpenProviders={vi.fn()} onOpenMcp={vi.fn()} />
      </I18nProvider>;
    }
    const render = (mode: 'manual' | 'agent' | 'studio') => act(async () => root.render(<Shell mode={mode} />));
    await render('manual');
    expect(getPrivateSwrIdentity()).toBe(verified ? 'first:default' : null);
    const confirm = async (id: string | null, workspace = 'default') => {
      summary.mockResolvedValue(id ? { ...account(id), activeWorkspace: { id: workspace } } : { authenticated: false });
      await act(async () => { dispatchPrivateAccountChanged(false); });
      expect(getPrivateSwrIdentity()).toBe(id ? id + ':' + workspace : null);
    };
    const open = (next: string | null, mode: 'manual' | 'studio' = 'manual') => { runId = next; return render(mode); };
    return { commands, confirm, onRoute, open, render, created, added, savedBriefs };
  }

  async function uploadPair(index = 1) {
    const pending = Promise.withResolvers<void>();
    const upload = vi.spyOn(assetClient, 'uploadLibraryAsset').mockClear().mockImplementation(async file => {
      if (file.name === index + '.png') await pending.promise;
      return {
        id: file.name, name: file.name, modality: 'image', createdAt: 1, updatedAt: 1,
        currentVersionId: 'original', versions: [],
      };
    });
    const input = container.querySelector<HTMLInputElement>('input.om-scenario-hidden-file-input')!;
    const files = [1, 2].map(id => new File(['image'], id + '.png', { type: 'image/png' }));
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(upload).toHaveBeenCalledTimes(index);
    return { finish: () => act(async () => pending.resolve()), upload, signal: upload.mock.calls[index - 1][1]?.signal };
  }

  it('uploads to the verified pool with full storage and repairs the marker on reconfirmation', async () => {
    const storage = safeLocalStorage()!;
    const write = storage.setItem.bind(storage);
    const quota = vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
      if (key === PRIVATE_SCOPE_STORAGE_KEY) throw new DOMException('Full', 'QuotaExceededError');
      write(key, value);
    });
    const { commands, confirm } = await mountCampaign();
    const { finish, upload } = await uploadPair();
    await finish();
    expect(upload).toHaveBeenCalledTimes(2);
    expect(commands).toContain('add_pool');
    expect(storage.getItem(PRIVATE_SCOPE_STORAGE_KEY)).toBeNull();
    quota.mockRestore();
    await confirm('first');
    expect(storage.getItem(PRIVATE_SCOPE_STORAGE_KEY)).toBe('first:default');
  });

  it.each([1, 2])('stops a two-file upload during file %i without adding old assets', async index => {
    const { commands, confirm } = await mountCampaign();
    const { finish, upload, signal } = await uploadPair(index);
    await confirm('second');
    await finish();
    expect(commands).not.toContain('add_pool');
    expect(upload).toHaveBeenCalledTimes(index);
    expect(signal?.aborted).toBe(true);
  });

  it.each(['first confirmation', 'same account', 'agent mode'])('finishes the batch across %s', async change => {
    const { commands, render, confirm } = await mountCampaign(change !== 'first confirmation');
    const { finish, upload, signal } = await uploadPair();
    if (change === 'agent mode') {
      await render('agent');
      expect(container.querySelector('[data-scenario-mode="agent"]')).toBeTruthy();
    } else await confirm('first');
    await finish();
    expect(signal?.aborted).toBe(false);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(commands.filter(command => command === 'add_pool')).toHaveLength(1);
  });

  it('gives later uploads a fresh signal after reauthentication', async () => {
    const { commands, confirm } = await mountCampaign();
    const previous = await uploadPair();
    await confirm(null);
    await previous.finish();
    expect(previous.signal?.aborted).toBe(true);
    expect(commands).not.toContain('add_pool');
    await confirm('first');
    const next = await uploadPair();
    await next.finish();
    expect(next.signal?.aborted).toBe(false);
    expect(commands).toContain('add_pool');
  });

  it('discards the previous picker selection and stops a pending multi-batch import on switch', async () => {
    const { commands, confirm, added } = await mountCampaign();
    const open = async () => {
      const pick = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes('Pick from workspace'));
      await act(async () => pick!.click());
      return picker.mock.lastCall![0].onPickMany;
    };
    const importSelection = await open();
    const items = Array.from({ length: 51 }, (_, i) => ({
      reference: { assetId: String(i), versionId: 'original' }, asset: { name: 'Selected photo' },
    }));
    await act(async () => importSelection(items));
    expect(commands.filter(command => command === 'add_pool')).toHaveLength(1);
    await confirm('second');
    await act(async () => added.resolve());
    await act(async () => importSelection(items.slice(0, 1)));
    expect(commands.filter(command => command === 'add_pool')).toHaveLength(1);
    const nextSelection = await open();
    await act(async () => nextSelection(items.slice(0, 1)));
    expect(commands.filter(command => command === 'add_pool')).toHaveLength(2);
  });

  it('checks storage before a delayed cross-tab change event arrives', async () => {
    const { commands } = await mountCampaign();
    const { finish, upload } = await uploadPair();
    safeLocalStorage()!.setItem(PRIVATE_SCOPE_STORAGE_KEY, 'second:default');
    await finish();
    expect(upload).toHaveBeenCalledTimes(1);
    expect(commands).not.toContain('add_pool');
  });

  async function workspaceSession(mode: 'manual' | 'studio' = 'manual') {
    const campaign = await mountCampaign();
    const network = vi.mocked(fetch);
    const reply = network.getMockImplementation()!;
    const other = { ...makeRun({ id: 'other-run', title: 'Workspace campaign' }), doneSteps: 1, pendingJobs: 0 };
    const history = vi.fn(async () => jsonResponse({ runs: [other], nextOffset: 1 }));
    const writes: Array<{ command: string; owner: string | null; runId?: string; brief?: unknown }> = [];
    network.mockImplementation((input, init) => {
      const args = JSON.parse(String(init?.body ?? '{}')).arguments?.scenario;
      if (args?.command === 'list') return history();
      if (args?.command === 'create' || args?.command === 'update_brief') {
        const { command, runId, brief } = args;
        expect(init?.headers).toBeInstanceOf(Headers);
        writes.push({ command, runId, brief, owner: new Headers(init?.headers).get('X-Studio-Owner') });
      }
      if (args?.command === 'create') return Promise.resolve(jsonResponse({ run: other }));
      return reply(input, init);
    });
    disposeSession = installPrivateSession(acceptVerifiedSession);
    expect(fetch).not.toBe(network);
    const verify = async (workspace: string) => {
      vi.mocked(gateway.gatewayRequest).mockResolvedValue({ authenticated: true, user: { id: 'first' }, activeWorkspace: { id: workspace } });
      network.mockResolvedValueOnce(Response.json({ authenticated: true, user: { id: 'first' }, activeWorkspaceId: workspace },
        { headers: { 'X-Studio-Owner': 'first-' + workspace } }));
      await act(async () => verifyPrivateSession());
      expect(readPrivateView().owner).toBe('first-' + workspace);
      expect(getPrivateSwrIdentity()).toBe('first:' + workspace);
    };
    await verify('default');
    if (mode === 'studio') await campaign.render(mode);
    const click = (selector: string) => act(async () => document.querySelector<HTMLElement>(selector)!.click());
    const field = () => container.querySelector<HTMLInputElement>('#brief-black-friday-productName')!;
    const edit = async (value: string) => {
      const fields = [...container.querySelectorAll('button')].find(item => item.textContent?.includes('All fields'));
      if (fields) await act(async () => fields.click());
      await act(async () => setFieldValue(field(), value));
    };
    const save = () => act(async () => { await vi.advanceTimersByTimeAsync(800); });
    vi.useFakeTimers();
    return { ...campaign, verify, click, edit, field, save, history, other, writes };
  }

  it('allows a fresh save only after a verified return to the original workspace', async () => {
    const { verify, edit, field, save, savedBriefs } = await workspaceSession();
    await edit('Unsent in A');
    await act(async () => { setPrivateSwrIdentity({ userId: 'first', workspaceId: 'two' }); });
    await save();
    expect(savedBriefs).toEqual([]);
    await verify('two');
    await save();
    expect(field().value).toBe('Unsent in A');
    // A shared marker on its own cannot re-authorize a save.
    await act(async () => { setPrivateSwrIdentity({ userId: 'first', workspaceId: 'default' }); });
    await edit('Still unverified');
    await save();
    expect(savedBriefs).toEqual([]);
    await verify('default');
    await save();
    expect(savedBriefs).toEqual([]);
    await edit('Fresh edit in A');
    await save();
    expect(savedBriefs).toEqual([{ productName: 'Fresh edit in A' }]);
  });

  it.each(['clean', 'dirty'])('starts an editable new draft in B from a %s editor in A', async state => {
    const { verify, click, onRoute, open, edit, save, savedBriefs, other, writes } = await workspaceSession();
    if (state === 'dirty') await edit('Unsent in A');
    await verify('two');
    await click('[data-scenario-run-switcher]');
    const newDraft = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === 'New draft')!;
    await act(async () => newDraft.click());
    expect(onRoute).toHaveBeenCalledWith({ run: other.id }, false);
    await open(other.id);
    await edit('New in B');
    await save();
    expect(savedBriefs).toEqual([{ productName: 'New in B' }]);
    expect(writes).toEqual([
      { command: 'create', owner: 'first-two' },
      { command: 'update_brief', owner: 'first-two', runId: other.id, brief: { productName: 'New in B' } },
    ]);
  });

  it('opens a selected campaign without flushing a different workspace’s dirty Studio brief', async () => {
    const { verify, click, onRoute, open, save, savedBriefs, other, writes } = await workspaceSession('studio');
    const idea = () => container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Core idea"]')!;
    await act(async () => setFieldValue(idea(), 'Unsent in A'));
    await verify('two');
    expect(idea().value).toBe('Unsent in A');
    await click('[data-campaign-switcher]');
    await click('.om-ads-campaign-item');
    expect(onRoute).toHaveBeenCalledWith({ run: other.id, step: null }, false);
    await open(other.id, 'studio');
    expect(idea().value).not.toBe('Unsent in A');
    await act(async () => setFieldValue(idea(), 'New in B'));
    await save();
    expect(savedBriefs).toEqual([{ idea: 'New in B' }]);
    expect(writes).toEqual([{ command: 'update_brief', owner: 'first-two', runId: other.id, brief: { idea: 'New in B' } }]);
  });

  it.each(['menu', 'dialog'])('clears campaign history and pagination in the open %s before a failed workspace refresh', async surface => {
    const { verify, click, history, edit, field } = await workspaceSession();
    await edit('Retained draft');
    await click('[data-scenario-run-switcher]');
    if (surface === 'dialog') await click('.om-scenario-run-more-item');
    const panel = () => document.querySelector(surface === 'dialog' ? '[data-scenario-run-history]' : '[aria-label="Switch draft"][data-menu-panel]')!;
    const more = surface === 'dialog' ? 'Show more' : 'View all run history';
    expect(panel().textContent).toContain('Workspace campaign');
    expect(panel().textContent).toContain(more);
    const refresh = Promise.withResolvers<Response>();
    history.mockClear().mockReturnValue(refresh.promise);
    await verify('two');
    expect(panel().textContent).not.toContain('Workspace campaign');
    if (surface === 'menu') {
      await click('[data-scenario-run-switcher]');
      await click('[data-scenario-run-switcher]');
    }
    expect(history).toHaveBeenCalledOnce();
    await act(async () => refresh.resolve(jsonResponse({ error: 'Unavailable' }, 503)));
    expect(panel().textContent).not.toContain(more);
    expect(panel().textContent).not.toContain('Workspace campaign');
    expect(field().value).toBe('Retained draft');
  });

  it.each(['timer', 'unmount'])('keeps a draft visible but never saves it to a sibling workspace on %s', async trigger => {
    const { commands, created, savedBriefs } = await mountCampaign(true, null);
    const network = vi.mocked(fetch);
    const account = (id: string) => Response.json({ authenticated: true, user: { id: 'first' }, activeWorkspaceId: id },
      { headers: { 'X-Studio-Owner': 'first-' + id } });
    network.mockResolvedValueOnce(account('default'));
    const dispose = installPrivateSession(acceptVerifiedSession);
    try {
      await act(async () => verifyPrivateSession());
      const fields = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes('All fields'));
      if (fields) await act(async () => fields.click());
      const field = () => container.querySelector<HTMLInputElement>('#brief-black-friday-productName')!;
      vi.useFakeTimers();
      await act(async () => setFieldValue(field(), 'workspace one draft'));
      network.mockResolvedValueOnce(account('two'));
      await act(async () => verifyPrivateSession());
      expect(readPrivateView().owner).toBe('first-two');
      expect(field().value).toBe('workspace one draft');
      await act(async () => {
        created.resolve();
        if (trigger === 'timer') await vi.advanceTimersByTimeAsync(800);
        else root.render(null);
      });
      expect(commands).toEqual(['list']);
      expect(savedBriefs).toEqual([]);
    } finally {
      vi.useRealTimers();
      await act(async () => root.render(null));
      dispose();
    }
  });

  it.each([[RUN_ID, 'before'], [null, 'before'], [RUN_ID, 'after']] as const)('saves another draft of the current workspace after leaving %s (switch %s opening it)', async (from, order) => {
    const { commands, open, savedBriefs } = await mountCampaign(true, from);
    const network = vi.mocked(fetch);
    const account = (id: string) => Response.json({ authenticated: true, user: { id: 'first' }, activeWorkspaceId: id },
      { headers: { 'X-Studio-Owner': 'first-' + id } });
    const field = () => container.querySelector<HTMLInputElement>('#brief-black-friday-productName')!;
    const showFields = async () => {
      const button = Array.from(container.querySelectorAll('button')).find(item => item.textContent?.includes('All fields'));
      if (button) await act(async () => button.click());
    };
    network.mockResolvedValueOnce(account('default'));
    const dispose = installPrivateSession(acceptVerifiedSession);
    try {
      await act(async () => verifyPrivateSession());
      await showFields();
      vi.useFakeTimers();
      await act(async () => setFieldValue(field(), 'workspace one draft'));
      const loaded = Promise.withResolvers<Response>();
      const other = { ...makeRun(), id: 'workspace-two-run' };
      if (order === 'after') {
        const reply = network.getMockImplementation()!;
        network.mockImplementation((input, init) => String(init?.body).includes('"command":"get"') && !commands.includes('get two')
          ? (commands.push('get two'), loaded.promise) : reply(input, init));
        await open(other.id);
      }
      // Leaving a draft before the switch still saves it to its own run.
      const own = order === 'after' ? [{ productName: 'workspace one draft' }] : [];
      expect(savedBriefs).toEqual(own);
      network.mockResolvedValueOnce(account('two'));
      await act(async () => verifyPrivateSession());
      expect(readPrivateView().owner).toBe('first-two');
      if (order === 'before') await open(other.id);
      else {
        await act(async () => loaded.resolve(jsonResponse({ run: other })));
        const retry = Array.from(container.querySelectorAll('button')).find(item => item.textContent === 'Retry')!;
        await act(async () => retry.click());
      }
      await act(async () => { await vi.advanceTimersByTimeAsync(800); });
      expect(savedBriefs).toEqual(own);
      await showFields();
      expect(field().value).not.toBe('workspace one draft');
      await act(async () => setFieldValue(field(), 'Current edit'));
      await act(async () => { await vi.advanceTimersByTimeAsync(800); });
      expect(savedBriefs).toEqual([...own, { productName: 'Current edit' }]);
      expect(commands).not.toContain('create');
    } finally {
      vi.useRealTimers();
      await act(async () => root.render(null));
      dispose();
    }
  });

  it.each([['list', 'stay'], ['list', 'return'], ['get', 'stay'], ['get', 'return']])('binds the first load to the workspace that answers a retry (%s, %s)', async (pending, then) => {
    const { commands, open, savedBriefs, created } = await mountCampaign(true, null);
    await act(async () => root.render(null));
    commands.length = 0;
    const network = vi.mocked(fetch);
    const account = (id: string) => Response.json({ authenticated: true, user: { id: 'first' }, activeWorkspaceId: id },
      { headers: { 'X-Studio-Owner': 'first-' + id } });
    network.mockResolvedValueOnce(account('default'));
    const dispose = installPrivateSession(acceptVerifiedSession);
    try {
      await act(async () => verifyPrivateSession());
      const first = Promise.withResolvers<Response>();
      const reply = network.getMockImplementation()!;
      let held = false;
      network.mockImplementation((input, init) => {
        if (held) return reply(input, init);
        if (String(init?.body).includes('"command":"' + pending + '"')) {
          held = true;
          return first.promise;
        }
        return String(init?.body).includes('"command":"list"')
          ? Promise.resolve(jsonResponse({ runs: [{ id: RUN_ID, archivedAt: null, updatedAt: Date.now() }], nextOffset: null }))
          : reply(input, init);
      });
      await open(null);
      expect(held).toBe(true);
      network.mockResolvedValueOnce(account('two'));
      await act(async () => verifyPrivateSession());
      await act(async () => first.resolve(jsonResponse(pending === 'list' ? { runs: [], nextOffset: null } : { run: makeRun() })));
      const button = (text: string) => Array.from(container.querySelectorAll('button')).find(item => item.textContent?.includes(text));
      await act(async () => button('Retry')!.click());
      if (button('All fields')) await act(async () => button('All fields')!.click());
      vi.useFakeTimers();
      created.resolve();
      await act(async () => setFieldValue(container.querySelector<HTMLInputElement>('#brief-black-friday-productName')!, 'only in two'));
      if (then === 'return') {
        network.mockResolvedValueOnce(account('default'));
        await act(async () => verifyPrivateSession());
      }
      await act(async () => { await vi.advanceTimersByTimeAsync(800); });
      await act(async () => root.render(null));
      expect(savedBriefs).toEqual(then === 'stay' ? [{ productName: 'only in two' }] : []);
      expect(commands.includes('create')).toBe(then === 'stay');
    } finally {
      vi.useRealTimers();
      await act(async () => root.render(null));
      dispose();
    }
  });

  it.each(['second', 'first'])('binds a pending new brief to the account before the timer or unmount (%s)', async next => {
    const { commands, created, savedBriefs } = await mountCampaign(true, null);
    const network = vi.mocked(fetch);
    const identity = (id: string) => Response.json({ authenticated: true, user: { id }, activeWorkspaceId: 'default' },
      { headers: { 'X-Studio-Owner': id } });
    network.mockResolvedValueOnce(identity('first'));
    const dispose = installPrivateSession(acceptVerifiedSession);
    try {
      await act(async () => verifyPrivateSession());
      expect(readPrivateView().owner).toBe('first');
      const fields = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes('All fields'));
      if (fields) await act(async () => fields.click());
      const field = () => container.querySelector<HTMLInputElement>('#brief-black-friday-productName');
      vi.useFakeTimers();
      await act(async () => setFieldValue(field()!, 'draft of A'));
      expect(commands).toEqual(['list']);
      network.mockResolvedValueOnce(identity(next));
      await act(async () => {
        safeLocalStorage()!.setItem(PRIVATE_SCOPE_STORAGE_KEY, next + ':default');
        simulateBrowserEvent(window, new StorageEvent('storage', { key: PRIVATE_SCOPE_STORAGE_KEY }));
        if (next === 'first') verifyPrivateSession();
      });
      expect(readPrivateView().owner).toBe(next);
      expect.soft(field()?.value ?? '').toBe(next === 'first' ? 'draft of A' : '');
      await act(async () => {
        created.resolve();
        await vi.advanceTimersByTimeAsync(800);
      });
      await act(async () => root.render(null));
      expect.soft(commands.filter(command => command !== 'list')).toEqual(next === 'first' ? ['create', 'update_brief'] : []);
      expect(savedBriefs).toEqual(next === 'first' ? [{ productName: 'draft of A' }] : []);
    } finally {
      vi.useRealTimers();
      dispose();
    }
  });

  it.each([
    ['upload', 'navigation'],
    ['brief', 'navigation'],
    ['upload', 'workspace switch'],
    ['brief', 'workspace switch'],
  ])('isolates pool writes when %s starts a shared creation before %s', async (first, change) => {
    const { commands, confirm, created, savedBriefs } = await mountCampaign(true, null);
    const fields = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes('All fields'));
    if (fields) await act(async () => fields.click());
    const input = container.querySelector<HTMLInputElement>('#brief-black-friday-productName')!;
    vi.useFakeTimers();
    try {
      await act(async () => setFieldValue(input, 'Updated product'));
      const save = () => act(async () => { await vi.advanceTimersByTimeAsync(800); });
      if (first === 'brief') await save();
      expect(commands.includes('create')).toBe(first === 'brief');
      const { finish } = await uploadPair();
      await finish();
      expect(commands).toEqual(['list', 'create']);
      if (change === 'navigation') {
        await act(async () => root.render(null));
      } else {
        if (first === 'upload') await save();
        await confirm('first', 'other');
      }
      await act(async () => created.resolve());
      if (change === 'navigation') {
        expect(commands).toEqual(['list', 'create', 'update_brief']);
        expect(savedBriefs).toEqual([{ productName: 'Updated product' }]);
      } else {
        // The scenario client rejects a create response from a different workspace for every caller.
        expect(commands).toEqual(['list', 'create']);
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not attach a late run or add assets after switching while creating it', async () => {
    const { commands, confirm, onRoute, created } = await mountCampaign(true, null);
    const { finish } = await uploadPair();
    await finish();
    expect(commands).toContain('create');
    await confirm('second');
    await act(async () => created.resolve());
    expect(commands).not.toContain('add_pool');
    expect(onRoute).not.toHaveBeenCalled();
  });
});
