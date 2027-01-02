import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import * as entitlements from '../../motion/entitlementModalBus';
import { getMonetizationGateSnapshot, closeMonetizationGate } from '../../motion/monetization/monetizationGateBus';
import { resetAccountHandoffSessions } from '../useAccountHandoff';
import { readStorage, writeStorage } from '../../gameHostBoundary/storage';
import * as conflicts from '../../utils/chatConflict';
import { savedFollowUpBehavior, setFollowUpBehavior } from '../../utils/superAgentPreferences';
import { apiUrl } from '../../../../shared/api-paths';
import { workspaceRetryKey } from '../../../../shared/chat-submission';
import * as agentClient from '../superAgentClient';
import { communityGames } from '../../motion/game/gameCatalog';
import * as remix from '../../motion/game/prepareRemixTemplate';
import * as skins from '../../motion/game/gameSkins';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { SUPER_AGENT_API, type SuperAgentChat, type SuperAgentTurnInput } from '../../../../shared/super-agent';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { SA_GUEST_SEND_DRAFT_KEY } from '../../motion/authRecoveryStore';
import { PRIVATE_SCOPE_STORAGE_KEY } from '../../motion/privateAccountStorage';
import { beginPrivateOwnerVerification, dispatchPrivateAccountChanged, setPrivateSwrIdentity, subscribePrivateAccountChanged } from '../../motion/swrCache';
import { preloadConversationPromptEditor } from '../DeferredPromptEditor';
import { bindChatAccount, captureHandoffSubmission } from '../../motion/chatOwner';
import { installPrivateSession } from '../../motion/privateSession';
import { queueSuperAgentHandoff } from '../../motion/superAgentHandoff';

export function registerChatSubmissionTests(
  getContainer: () => HTMLDivElement,
  getComposerEditor: (element: ParentNode) => HTMLElement,
  setup: (followCreatedChat?: boolean) => {
    handoffChat: SuperAgentChat;
    otherChat: SuperAgentChat;
    unmount: () => PromiseLike<unknown>;
    render: (id: string | null, strict?: boolean) => PromiseLike<unknown>;
    createStarted: () => boolean;
    settleCreate: (response: Response) => void;
    onChatIdChange: unknown;
  },
  typeInComposer: (editor: HTMLElement, value: string, options?: { clear?: boolean }) => Promise<void>,
) {
  it('retries a local auth failure on another Agent without sending cloud ownership headers', async () => {
    setCachedCloudDisklessMode(false);
    onTestFinished(() => setCachedCloudDisklessMode(null));
    const harness = setup();
    const chat: SuperAgentChat = {
      ...harness.handoffChat, state: 'failed', engine: 'codex', errorCode: 'AUTH_ERROR',
      error: 'Agent authentication required. Sign in to the local Agent CLI and try again.',
      messages: [{ id: 'user', role: 'user', text: 'Make a game', createdAt: 1 }],
    };
    const agents = ['codex', 'claude'].map(id => ({ id, label: id, installed: true, auth: 'signed-in', models: [] }));
    const path = `${SUPER_AGENT_API}/chats/${chat.id}`;
    const fallback = globalThis.fetch;
    const turns: RequestInit[] = [];
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith('/agent-runtimes')) return Response.json({
        runtimes: [{ id: 'local', kind: 'local-direct', name: 'Local', status: 'online', agents, runnableAgentIds: ['codex', 'claude'] }],
      });
      if (url.includes('/settings/agents')) return Response.json({ agents });
      if (url === path) return Response.json({ conversation: chat });
      if (url === path + '/turn' && init?.method === 'POST') turns.push(init);
      return fallback(input, init);
    };
    await harness.render(chat.id);
    const button = await vi.waitFor(() => {
      const action = getContainer().querySelector<HTMLButtonElement>('[data-switch-engine="claude"]');
      expect(action).toBeTruthy();
      return action!;
    });
    await act(async () => button.click());
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(JSON.parse(String(turns[0]!.body))).toMatchObject({ text: 'Make a game', engine: 'claude' });
    const headers = new Headers(turns[0]!.headers);
    expect(headers.has('x-studio-draft-user-id')).toBe(false);
    expect(headers.has('x-studio-draft-workspace-id')).toBe(false);
  });

  for (const kind of ['sign_in', 'web_publish_sign_in', 'top_up', 'upgrade_tier', 'concurrency_limit', 'billing_attention'] as const) {
    it.each(['account', 'workspace'])('retries ' + kind + ' on its card after %s conflict without editing the composer', async change => {
      const harness = setup();
      const chat = harness.handoffChat;
      const card = { id: kind + change, kind, entry: 'agent_media_signed_out' as const, provider: 'account' as const,
        ...(kind === 'web_publish_sign_in' && { targetKind: 'game' as const, targetId: 'game-id' }) };
      chat.messages = [
        { id: 'prompt', role: 'user', text: 'Make the original', createdAt: 1000 },
        { id: 'blocked', role: 'tool', text: 'Blocked', createdAt: 1001, toolEvent: {
          callId: 'blocked', tool: 'openmotion_media', label: 'Generate image', status: 'completed', actionCard: card,
        } },
        { id: 'explain', role: 'assistant', text: 'Continue when ready.', createdAt: 1002 },
      ];
      const localGate = kind === 'top_up' ? vi.spyOn(entitlements, 'useCloudWebMode').mockReturnValue(false) : undefined;
      const bind = (userId: string, id: string) => bindChatAccount({
        state: 'signed-in', userId, activeWorkspace: { id },
      } as Parameters<typeof bindChatAccount>[0]);
      setCachedCloudDisklessMode(true);
      bind('first', 'shared');
      onTestFinished(() => {
        localGate?.mockRestore();
        closeMonetizationGate();
        bindChatAccount(null);
        setPrivateSwrIdentity(null);
        setCachedCloudDisklessMode(null);
      });
      const current = change === 'account' ? { user: 'second', workspace: 'shared', label: 'Second' }
        : { user: 'first', workspace: 'next', label: 'First' };
      let account = { user: 'first', workspace: 'shared' };
      const conflict = Promise.withResolvers<void>();
      const posts: Array<{ user: string | null; workspace: string | null; body: Record<string, unknown> }> = [];
      const fallback = globalThis.fetch;
      globalThis.fetch = async (input, init) => {
        const path = SUPER_AGENT_API + '/chats/' + chat.id;
        if (String(input) === path) return Response.json({ conversation: chat });
        if (String(input).includes('/settings/account')) return Response.json({ state: 'signed-in', plan: 'plus', consoleUrl: '' });
        if (String(input).includes('/account/summary')) return Response.json({ authenticated: true, user: { id: account.user }, activeWorkspace: { id: account.workspace }, billing: { plan: 'plus' } });
        if (String(input) === path + '/turn' && init?.method === 'POST') {
          const headers = new Headers(init.headers);
          const user = headers.get('x-studio-draft-user-id');
          const workspace = headers.get('x-studio-draft-workspace-id');
          posts.push({ user, workspace, body: JSON.parse(String(init.body)) });
          if (posts.length > 1 && user === account.user && workspace === account.workspace) return Response.json({ conversation: chat });
          await conflict.promise;
          return Response.json({ current, code: change === 'account' ? 'DRAFT_OWNER_MISMATCH' : 'DRAFT_WORKSPACE_MISMATCH' }, { status: 409 });
        }
        return fallback(input, init);
      };
      const container = getContainer();
      const button = () => container.querySelector<HTMLButtonElement>(`.om-sa-action-card[data-kind="${kind}"] [data-primary]`)!;
      await harness.render(chat.id);
      await vi.waitFor(() => expect(button()).toBeTruthy());
      const draft = () => act(async () => queueSuperAgentHandoff({
        prompt: 'Unsent work', newChat: false, autoSend: false,
        attachments: [{ id: 'private', kind: 'asset', title: 'keep.png', modality: 'image', versionId: 'v1' }],
      }));
      if (change === 'account') await draft();
      const checkDraft = () => {
        expect(getComposerEditor(container).textContent).toBe(change === 'account' ? 'Unsent work' : '');
        if (change === 'account') expect(container.textContent).toContain('keep.png');
        expect(readStorage('session', workspaceRetryKey) ?? '').not.toContain('please ');
      };
      checkDraft();
      await act(async () => button().click());
      const recovered = getMonetizationGateSnapshot()?.onRecovered;
      if (recovered) bind(current.user, current.workspace);
      let pending: Promise<unknown> | undefined;
      await act(async () => { if (recovered) pending = Promise.resolve(recovered()); });
      await vi.waitFor(() => expect(posts).toHaveLength(1));
      await act(async () => {
        conflict.resolve();
        if (pending) await expect(pending).rejects.toThrow();
      });
      expect(posts[0]).toMatchObject({ user: 'first', workspace: 'shared', body: { attachments: [] } });
      expect(posts[0].body.hiddenInstructions).toBeTruthy();
      if (kind === 'web_publish_sign_in') expect(posts[0].body.hiddenInstructions).toContain('target: game game-id');
      checkDraft();
      if (recovered) {
        await act(async () => { await expect(Promise.resolve(recovered())).rejects.toThrow(); });
        expect(posts).toHaveLength(1);
      }
      if (change === 'workspace') {
        await harness.unmount();
        resetAccountHandoffSessions();
        account = current;
        bind(current.user, current.workspace);
        setPrivateSwrIdentity({ userId: current.user, workspaceId: current.workspace });
        await harness.render(chat.id);
      }
      await vi.waitFor(() => expect(button()?.textContent).toContain('Retry'));
      if (change === 'account') {
        bind('second', 'shared');
        await act(async () => button().click());
        expect(posts).toHaveLength(1);
        bind('first', 'shared');
      }
      await act(async () => { const retry = button(); retry.click(); retry.click(); });
      await vi.waitFor(() => expect(posts).toHaveLength(2));
      const { requestId, ...body } = posts[0].body;
      expect(posts[1]).toMatchObject({ user: account.user, workspace: account.workspace, body });
      if (change === 'account') expect(posts[1].body.requestId).toBe(requestId);
      checkDraft();
    });
  }

  it('keeps the click owner and prompt when the account changes while waiting for a save', async () => {
    const harness = setup();
    const gameId = 'pending-copy';
    const chat = harness.handoffChat;
    const prompt = 'Original edit';
    chat.artifacts = [{ id: 'game:' + gameId, kind: 'game-project', projectId: gameId, title: 'Copy', createdAt: 1, updatedAt: 1 }];
    chat.messages = [{ id: 'original', role: 'user', text: prompt, createdAt: 1 }];
    const save = Promise.withResolvers<undefined>();
    const flush = vi.spyOn(skins, 'flushPendingRemixSaves').mockReturnValue(save.promise);
    const bind = (userId: string) => bindChatAccount({
      state: 'signed-in', userId, activeWorkspace: { id: 'shared' },
    } as Parameters<typeof bindChatAccount>[0]);
    setCachedCloudDisklessMode(true);
    bind('first');
    skins.startAgentEdit(gameId, { prompt, kind: 'gameplay' });
    skins.finishAgentEdit(gameId);
    onTestFinished(() => { skins.clearAgentEdit(gameId); bindChatAccount(null); setPrivateSwrIdentity(null); setCachedCloudDisklessMode(null); });
    const fallback = globalThis.fetch;
    const writes: string[][] = [];
    const targets: unknown[] = [];
    globalThis.fetch = async (input, init) => {
      if (String(input).includes("/account/summary")) return Response.json({ authenticated: true, user: { id: "first" }, activeWorkspace: { id: "shared" } });
      const path = SUPER_AGENT_API + '/chats/' + chat.id;
      if (String(input) === path) return Response.json({ conversation: chat });
      if (String(input) === path + '/turn' && init?.method === 'POST') {
        targets.push(JSON.parse(String(init.body)).attachments);
        writes.push([new Headers(init.headers).get('x-studio-draft-user-id')!, JSON.parse(String(init.body)).text]);
        if (writes.length > 1) return Response.json({ conversation: chat });
        return Response.json({ code: 'DRAFT_OWNER_MISMATCH', current: {
          user: 'second', workspace: 'shared', label: 'Second',
        } }, { status: 409 });
      }
      return fallback(input, init);
    };
    await harness.render(chat.id);
    const button = await vi.waitFor(() => {
      const action = getContainer().querySelector<HTMLButtonElement>('[data-testid="remix-again"]');
      expect(action).toBeTruthy();
      return action!;
    });
    const next = button.textContent!.trim();
    await act(async () => button.click());
    expect(flush).toHaveBeenCalledWith(gameId);
    expect(writes).toEqual([]);
    bind('second');
    await act(async () => save.resolve(undefined));
    await vi.waitFor(() => expect(writes).toEqual([['first', next]]));
    expect(getComposerEditor(getContainer()).textContent).toBe('');
    await act(async () => getContainer().querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
    expect(writes).toHaveLength(1);
    await act(async () => {
      bind('first');
      setPrivateSwrIdentity({ userId: 'first', workspaceId: 'shared' });
      dispatchPrivateAccountChanged(false);
    });
    await vi.waitFor(() => expect(getComposerEditor(getContainer()).textContent).toBe(next));
    expect(document.body.textContent).toContain('Switch back to the original account');
    await act(async () => getContainer().querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
    await vi.waitFor(() => expect(writes).toEqual([['first', next], ['first', next]]));
    expect(targets[0]).toHaveLength(1);
    expect(targets[1]).toEqual(targets[0]);
  });

  it.each(['before', 'after', 'occupied', 'different user', 'StrictMode', 'workspace switch'])('restores a workspace retry with account hydration (%s)', async timing => {
    const harness = setup();
    const container = getContainer();
    const prompt = 'Keep this workspace draft';
    const current = { user: 'first', workspace: 'next', label: 'First' };
    const writes: string[][] = [];
    const fallback = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      if (init?.method === 'POST' && String(input).startsWith(SUPER_AGENT_API + '/chats')) {
        const headers = new Headers(init.headers);
        const body = JSON.parse(String(init.body));
        writes.push([headers.get('x-studio-draft-workspace-id')!, (body.turn ?? body).text]);
        if (writes.length > 1) return Response.json({ conversation: harness.handoffChat, turnStarted: true });
      }
      return fallback(input, init);
    };
    onTestFinished(() => { bindChatAccount(null); setPrivateSwrIdentity(null); setCachedCloudDisklessMode(null); });
    setCachedCloudDisklessMode(true);
    setPrivateSwrIdentity({ userId: 'first', workspaceId: 'shared' });
    await harness.render(null);
    await act(async () => queueSuperAgentHandoff({ prompt, autoSend: false, newChat: false }));
    await vi.waitFor(() => expect(getComposerEditor(container).textContent).toBe(prompt));
    if (timing !== 'workspace switch') writeStorage('local', PRIVATE_SCOPE_STORAGE_KEY, 'first:next');
    const send = () => act(async () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
    await send();
    await vi.waitFor(() => expect(harness.createStarted()).toBe(true));
    await act(async () => harness.settleCreate(Response.json({ code: 'DRAFT_WORKSPACE_MISMATCH', current }, { status: 409 })));
    expect(readStorage('session', workspaceRetryKey)).toContain(prompt);
    await harness.unmount();
    const { resetAccountSummaryCacheForTest, useAccountSummary } = await import('../../motion/AccountSettings');
    resetAccountSummaryCacheForTest();
    let workspace = timing === 'workspace switch' ? 'shared' : 'next';
    setPrivateSwrIdentity({ userId: 'first', workspaceId: workspace });
    const summary = Promise.withResolvers<void>();
    const previousFetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      if (!String(input).includes('/account/summary')) return previousFetch(input, init);
      await summary.promise;
      const id = timing === 'different user' ? 'second' : 'first';
      return Response.json({ authenticated: true, user: { id }, activeWorkspace: { id: workspace } });
    };
    const accountRoot = createRoot(document.createElement('div'));
    let refresh!: ReturnType<typeof useAccountSummary>['refresh'];
    const Account = () => { refresh = useAccountSummary().refresh; return null; };
    onTestFinished(() => { act(() => accountRoot.unmount()); resetAccountSummaryCacheForTest(); });
    const changed = vi.fn();
    onTestFinished(subscribePrivateAccountChanged(changed));
    await act(async () => accountRoot.render(createElement(Account)));
    if (timing === 'before') await act(async () => summary.resolve());
    const strict = timing === 'StrictMode';
    const take = vi.spyOn(conflicts, 'takeWorkspaceRetry');
    await harness.render(null, strict);
    if (strict) expect(take).toHaveBeenCalledTimes(2);
    if (timing === 'occupied') {
      await typeInComposer(getComposerEditor(container), 'replacement');
      await act(async () => summary.resolve());
      expect(getComposerEditor(container).textContent).toBe('replacement');
      await typeInComposer(getComposerEditor(container), '', { clear: true });
      expect(getComposerEditor(container).textContent).toBe('');
      await act(async () => { await refresh(); });
      expect(changed).not.toHaveBeenCalled();
      expect(getComposerEditor(container).textContent).toBe('');
      await act(async () => dispatchPrivateAccountChanged(false));
      expect(getComposerEditor(container).textContent).toBe(prompt);
      return;
    }
    if (timing !== 'before') {
      expect(getComposerEditor(container).textContent).toBe('');
      take.mockClear();
      await act(async () => summary.resolve());
      await harness.render(null, strict);
    }
    if (timing === 'workspace switch') {
      expect(getComposerEditor(container).textContent).toBe('');
      expect(readStorage('session', workspaceRetryKey)).toContain(prompt);
      workspace = 'next';
      await act(async () => { await refresh(); });
      expect(changed).toHaveBeenCalledOnce();
      expect(take).toHaveReturnedWith(prompt);
    }
    if (timing === 'different user') {
      expect(changed).toHaveBeenCalled();
      expect(readStorage('session', workspaceRetryKey)).toBeNull();
      expect(getComposerEditor(container).textContent).toBe('');
      expect(writes).toEqual([['shared', prompt]]);
      return;
    }
    if (timing !== 'workspace switch') expect(changed).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(getComposerEditor(container).textContent).toBe(prompt));
    expect(readStorage('session', workspaceRetryKey)).toBeNull();
    expect(writes).toEqual([['shared', prompt]]);
    if (strict) {
      expect(take).toHaveBeenCalledOnce();
      await typeInComposer(getComposerEditor(container), '', { clear: true });
      await act(async () => { await refresh(); });
      expect(take).toHaveBeenCalledOnce();
      expect(getComposerEditor(container).textContent).toBe('');
      return;
    }
    await send();
    await vi.waitFor(() => expect(writes).toEqual([['shared', prompt], ['next', prompt]]));
  });

  const cloudRuntimes = (models = [{ id: 'gpt-5', label: 'GPT-5' }]) => Response.json({
    deploymentMode: 'cloud', localDirectAvailable: false, defaultRuntimeId: 'service:pilot',
    runtimes: [{ id: 'service:pilot', kind: 'remote-service', status: 'online', name: 'Cloud', runnableAgentIds: ['codex'],
      agents: [{ id: 'codex', label: 'Codex', installed: true, auth: 'signed-in', models }] }],
  });

  it.each(['account', 'workspace', 'account and back', 'balance refresh', 'replacement account'])('keeps the Send owner across a pending attachment PATCH (%s)', async change => {
    const harness = setup();
    const chat = harness.handoffChat;
    const path = SUPER_AGENT_API + '/chats/' + chat.id;
    const bind = (userId: string, id: string) => bindChatAccount({
      state: 'signed-in', userId, activeWorkspace: { id },
    } as Parameters<typeof bindChatAccount>[0]);
    setCachedCloudDisklessMode(true);
    onTestFinished(() => { bindChatAccount(null); setPrivateSwrIdentity(null); setCachedCloudDisklessMode(null); });
    const publishScope = change === 'balance refresh' || change === 'replacement account';
    let account = 'first';
    const publish = (userId: string) => {
      account = userId;
      bind(userId, 'shared');
      setPrivateSwrIdentity({ userId, workspaceId: 'shared' });
    };
    if (publishScope) publish('first');
    else bind('first', 'shared');

    // A playable template copy is saved as an artifact on the open chat before its turn starts.
    const template = { ...communityGames[0], id: 'starter', external: undefined, multiplayer: false, templatePublicationId: 'test-publication' };
    vi.spyOn(remix, 'prepareRemixTemplate').mockReturnValue({ selectedGameTemplate: template, briefs: undefined });
    const patch = vi.spyOn(agentClient, 'updateSuperAgentChat');
    const turn = vi.spyOn(agentClient, 'startSuperAgentTurn');
    const save = Promise.withResolvers<Response>();
    const fallback = globalThis.fetch;
    const turns: RequestInit[] = [];
    let saving: RequestInit | undefined;
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/agent-runtimes')) return cloudRuntimes();
      if (publishScope && url.includes('/account/summary')) {
        return Response.json({ authenticated: true, user: { id: account }, activeWorkspace: { id: 'shared' } });
      }
      if (url.endsWith('/games/starter/remix')) return Response.json({
        game: { ...template, id: 'copy', source: 'mine', status: 'ready', remixOf: template.id }, agentInstruction: 'Edit this copy.',
      });
      if (url === path && init?.method === 'PATCH') {
        saving = init;
        return save.promise;
      }
      if (url === path) return Response.json({ conversation: chat });
      if (url === path + '/turn' && init?.method === 'POST') {
        turns.push(init);
        return Response.json({ conversation: chat });
      }
      return fallback(input, init);
    };
    await harness.render(chat.id);
    await act(async () => queueSuperAgentHandoff({
      prompt: 'Change the background', mode: 'game', newChat: false, autoSend: false,
      attachments: [{ kind: 'asset', id: 'source', title: 'source.png', modality: 'image', versionId: 'v1' }],
    }));
    await act(async () => {
      getContainer().querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click();
      await vi.waitFor(() => expect(saving).toBeDefined());
    });
    expect(JSON.parse(String(saving!.body))).toMatchObject({ addArtifact: { projectId: 'copy' } });
    expect(turns).toHaveLength(0);

    await act(async () => {
      if (change === 'balance refresh') dispatchPrivateAccountChanged(false);
      else if (change === 'replacement account') publish('second');
      else {
        // Change the confirmed binding alone so cache invalidation cannot mask a late owner lookup.
        if (change === 'workspace') bind('first', 'other');
        else bind('second', 'shared');
        if (change === 'account and back') bind('first', 'shared');
      }
    });
    await act(async () => save.resolve(Response.json({ conversation: chat })));
    if (change === 'replacement account') {
      const container = getContainer();
      expect(turns).toHaveLength(0);
      expect(getComposerEditor(container).textContent).toBe('');
      expect(container.textContent).not.toContain('Change the background');
      expect(container.textContent).not.toContain('source.png');
      expect(container.querySelector('[aria-label="source.png"]')).toBeNull();
      // An account switch exits the conversation. Only its original owner can recover it on reopening.
      await harness.render(null);
      await act(async () => publish('first'));
      await harness.render(chat.id);
      await vi.waitFor(() => expect(getComposerEditor(container).textContent).toBe('Change the background'));
      expect(turns).toHaveLength(0);
      await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
    }
    await vi.waitFor(() => expect(turns).toHaveLength(1));
    expect(JSON.parse(String(turns[0].body)).text).toBe('Change the background');
    expect(JSON.parse(String(turns[0].body)).attachments).toEqual([
      expect.objectContaining({ id: 'source' }), expect.objectContaining({ id: 'copy' }),
    ]);
    for (const request of [saving!, turns[0]]) {
      const headers = new Headers(request.headers);
      expect(headers.get('x-studio-draft-user-id')).toBe('first');
      expect(headers.get('x-studio-draft-workspace-id')).toBe('shared');
    }
    // A fresh lookup after A → B → A would have the same header values but a different binding.
    if (change !== 'replacement account') expect(turn.mock.calls[0][2]?.binding).toBe(patch.mock.calls[0][2]?.binding);
  });

  it.each<{
    mode?: 'motion' | 'design'; running?: boolean; newChat?: boolean; lostBeforeSwitch?: boolean;
    conflict?: 'return' | 'move'; rejected?: boolean; edit?: 'text' | 'attachment';
  }>([
    { mode: undefined },
    { mode: undefined, rejected: true },
    { mode: undefined, conflict: 'return' },
    { mode: undefined, newChat: true, conflict: 'return' },
    { mode: undefined, newChat: true, conflict: 'move' },
    { mode: 'motion', running: true, conflict: 'return' },
    { mode: 'motion', running: true },
    { mode: 'design' },
    { mode: 'design', newChat: true },
    { mode: undefined, newChat: true },
    { mode: 'motion', newChat: true, lostBeforeSwitch: true },
    { mode: 'motion', edit: 'text' },
    { mode: 'motion', edit: 'attachment' },
    { mode: 'motion', running: true, edit: 'text' },
  ])('recovers a handoff after rejection or a lost response ($mode, case %#)', async ({ mode, running, newChat, lostBeforeSwitch, conflict, rejected, edit }) => {
    const harness = setup();
    const chat = harness.handoffChat;
    const container = getContainer();
    const prompt = 'Make an intro';
    const path = SUPER_AGENT_API + '/chats';
    const target = newChat ? path : path + '/' + chat.id + '/turn';
    const editor = () => getComposerEditor(container);
    const send = () => act(async () => {
      if (running) editor().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      else container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click();
    });
    const release = Promise.withResolvers<void>();
    const rejectRetry = Promise.withResolvers<void>();
    const posts: { url: string; body: SuperAgentTurnInput | { turn: SuperAgentTurnInput; requestId: string }; workspace: string | null }[] = [];
    const bind = (id: string) => {
      bindChatAccount({ state: 'signed-in', userId: 'first', activeWorkspace: { id } } as Parameters<typeof bindChatAccount>[0]);
      setPrivateSwrIdentity({ userId: 'first', workspaceId: id });
    };
    setCachedCloudDisklessMode(true);
    bind('shared');
    onTestFinished(() => { bindChatAccount(null); setPrivateSwrIdentity(null); setCachedCloudDisklessMode(null); });
    if (running) {
      chat.state = 'running';
      chat.messages = [{ id: 'previous', role: 'user', text: 'Earlier work', createdAt: 1 }];
    }
    const fallback = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith('/agent-runtimes')) return cloudRuntimes();
      if (url === path + '/' + chat.id) return Response.json({ conversation: chat });
      if (url.startsWith(path) && init?.method === 'POST') {
        posts.push({ url, body: JSON.parse(String(init.body)), workspace: new Headers(init.headers).get('x-studio-draft-workspace-id') });
        if (posts.length === 1) await release.promise;
        if (rejected && posts.length === 1) return Response.json({ error: 'Rejected' }, { status: 400 });
        if (conflict && posts.length === 2) {
          await rejectRetry.promise;
          return Response.json({ code: 'DRAFT_WORKSPACE_MISMATCH', current: { user: 'first', workspace: 'other' } }, { status: 409 });
        }
        if (!rejected && posts.length <= 2) throw new TypeError('Response lost');
        return Response.json({ conversation: chat, turnStarted: true });
      }
      return fallback(input, init);
    };
    if (conflict === 'return') onTestFinished(installPrivateSession(() => {}));
    queueSuperAgentHandoff({
      prompt, mode, autoSend: true,
      ...(newChat ? { newChat: true, title: 'New task', agentSelection: { engine: 'claude', runtimeId: 'local', model: 'default', reasoning: 'default' } }
        : { existingChatId: chat.id, openExistingChat: true }),
      ...(edit === 'attachment' && { attachments: [{ kind: 'asset', id: 'source', title: 'input.png', versionId: 'v1', modality: 'image' }] }),
    });
    await harness.render(newChat ? null : chat.id);
    await vi.waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].url).toBe(target);
    if (rejected) {
      await act(async () => release.resolve());
      await vi.waitFor(() => expect(editor().textContent).toBe(prompt));
      await send();
      expect(posts[1].body).toMatchObject({ text: prompt, requestId: expect.any(String) });
      expect(posts[1].body.requestId).not.toBe(posts[0].body.requestId);
      return;
    }
    if (lostBeforeSwitch || conflict) {
      await act(async () => release.resolve());
      await vi.waitFor(() => expect(editor().textContent).toBe(prompt));
    }
    if (!conflict) {
      await act(async () => bind('other'));
      if (!lostBeforeSwitch) await act(async () => release.resolve());
      expect(editor().textContent).toBe('');
      await harness.unmount();
      bind('shared');
      await harness.render(newChat ? null : chat.id);
    }
    await vi.waitFor(() => expect(editor().textContent).toBe(prompt));
    if (edit === 'text') await typeInComposer(editor(), '!');
    if (edit === 'attachment') await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Remove input.png"]')!.click());
    await send();
    if (conflict) {
      await vi.waitFor(() => expect(posts[1]).toEqual(posts[0]));
      await act(async () => bind('other'));
      await act(async () => rejectRetry.resolve());
      if (conflict === 'move') {
        await vi.waitFor(() => expect(editor().textContent).toBe(prompt));
        await send();
        expect(posts[2].workspace).toBe('other');
        expect(posts[2].body.requestId).not.toBe(posts[0].body.requestId);
        expect(posts[2].body).toMatchObject({ turn: { text: prompt, requestId: posts[2].body.requestId } });
        expect(posts[2].body).not.toHaveProperty('title');
        return;
      }
      expect(editor().textContent).toBe('');
      await harness.unmount();
      bind('shared');
      await harness.render(newChat ? null : chat.id);
    }
    await vi.waitFor(() => expect(editor().textContent).toBe(edit === 'text' ? prompt + '!' : prompt));
    await send();
    expect(posts.map(post => post.workspace)).toEqual(['shared', 'shared', 'shared']);
    if (edit) {
      expect(posts[1].url).toBe(running ? path + '/' + chat.id + '/queue' : target);
      expect(posts[1].body.requestId).not.toBe(posts[0].body.requestId);
      expect(posts[1].body).toMatchObject({ text: edit === 'text' ? prompt + '!' : prompt, attachments: [] });
    } else {
      expect(posts[1]).toEqual(posts[0]);
    }
    expect(posts[2]).toEqual(posts[1]);
    if (running || (!edit && !mode)) {
      execFileSync(process.execPath, ['--experimental-strip-types', resolve(__dirname, '../../../../tests/handoff-replay.ts')], {
        input: JSON.stringify({ posts: edit ? posts.slice(1) : posts, running }), stdio: 'pipe',
      });
    }
  });

  it.each([
    { outcome: 'accepted', prompt: 'Make a Motion intro' },
    { outcome: 'accepted', prompt: 'x' },
    { outcome: 'accepted', prompt: '海辺の夕日 🌅' },
    { outcome: 'accepted', prompt: 'a'.repeat(8192) },
    { outcome: 'lost', prompt: 'Retry the same intro' },
    { outcome: 'lost', prompt: 'Change the handoff duration', edit: 'duration' },
    { outcome: 'lost', prompt: 'Change the handoff mode', edit: 'mode' },
    { outcome: 'lost', prompt: 'Change the handoff model', edit: 'model' },
    { outcome: 'edited', prompt: 'Change the intro' },
    { outcome: 'rejected', prompt: 'Private intro' },
    { outcome: 'invalid', prompt: 'Invalid intro' },
    { outcome: 'invalid', prompt: 'Invalid draft', manual: true },
    { outcome: 'proxy', prompt: 'Proxy error' },
    { outcome: 'workspace conflict', prompt: 'Original workspace only' },
    { outcome: 'lost', prompt: 'Send from the composer', manual: true },
    { outcome: 'rejected', prompt: 'Private composer draft', manual: true },
    { outcome: 'lost', prompt: 'Switch model', manual: true, edit: 'model' },
    { outcome: 'rejected', prompt: 'Choose another model', manual: true, edit: 'model' },
    { outcome: 'rejected', prompt: 'Retire model', manual: true, edit: 'removed' },
    { outcome: 'lost', prompt: 'Longer intro', manual: true, edit: 'duration' },
    { outcome: 'lost', prompt: 'Keep my duration', manual: true, customDuration: true },
    { outcome: 'lost', prompt: 'Switch mode', manual: true, edit: 'mode' },
  ])('handles a Motion send across a workspace switch ($outcome, case %#)', async ({ outcome, prompt, manual, edit, customDuration }) => {
    const harness = setup();
    const container = getContainer();
    const editor = () => getComposerEditor(container);
    const send = () => act(async () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
    const chooseDuration = async () => {
      await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-mode-param-trigger')!.click());
      const choices = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-popover-pill')];
      await act(async () => choices.find(button => button.textContent === '30s')!.click());
    };
    const fallback = globalThis.fetch;
    const release = Promise.withResolvers<void>();
    const conversations = new Set<string>();
    const turns = new Set<string>();
    const owners: string[][] = [];
    const posts: { requestId: string; turn: { text: string; requestId: string } }[] = [];
    let models = [{ id: 'provider/a', label: 'Model A' }, { id: 'provider/b', label: 'Model B' }];
    let user = 'first', workspace = 'shared';
    setCachedCloudDisklessMode(true);
    globalThis.fetch = async (input, init) => {
      const headers = { 'X-Studio-Owner': user + '-' + workspace };
      if (String(input).includes('/agent-runtimes')) return cloudRuntimes(models);
      if (String(input) === SUPER_AGENT_API + '/preferences') return Response.json({ preferences: { cloudModel: 'provider/a' } });
      if (String(input) === apiUrl('account/summary')) {
        return Response.json({ authenticated: true, user: { id: user }, activeWorkspace: { id: workspace } }, { headers });
      }
      if (String(input) !== SUPER_AGENT_API + '/chats' || init?.method !== 'POST') return fallback(input, init);
      const body = JSON.parse(String(init.body));
      const sent = new Headers(init.headers);
      owners.push(['x-studio-owner', 'x-studio-draft-user-id', 'x-studio-draft-workspace-id'].map(key => sent.get(key)!));
      posts.push(body);
      if (posts.length === 1 && (outcome === 'invalid' || outcome === 'proxy')) {
        await release.promise;
        if (outcome === 'invalid') return Response.json({ error: 'Invalid request' }, { status: 400 });
        return new Response(null, { status: 503 });
      }
      if (posts.length === 1 && (outcome === 'workspace conflict' || outcome === 'rejected')) {
        await release.promise;
        const code = outcome === 'rejected' ? 'DRAFT_OWNER_MISMATCH' : 'DRAFT_WORKSPACE_MISMATCH';
        return Response.json({ code, current: { user: outcome === 'rejected' ? 'second' : 'first', workspace: 'other' } }, { status: 409 });
      }
      const id = body.requestId ?? 'new-' + posts.length;
      conversations.add(id);
      turns.add(id + '/' + body.turn.requestId);
      if (posts.length === 1) {
        await release.promise;
        if (outcome !== 'accepted') throw new TypeError('Response lost');
      }
      return Response.json({ conversation: harness.handoffChat, turnStarted: true }, { headers });
    };
    const dispose = installPrivateSession(() => {
      bindChatAccount({ state: 'signed-in', userId: user, activeWorkspace: { id: workspace } } as Parameters<typeof bindChatAccount>[0]);
      setPrivateSwrIdentity({ userId: user, workspaceId: workspace });
    });
    onTestFinished(() => { dispose(); bindChatAccount(null); setPrivateSwrIdentity(null); setCachedCloudDisklessMode(null); });
    const switchTo = (userId: string, workspaceId: string) => act(async () => {
      user = userId;
      workspace = workspaceId;
      await fetch(apiUrl('account/summary'));
    });
    await switchTo('first', 'shared');
    queueSuperAgentHandoff({
      prompt, mode: edit === 'mode' ? 'research' : 'motion', autoSend: !manual, newChat: true,
      ...(!manual && edit === 'model' && { modelId: 'provider/a' }),
    });
    await harness.render(null);
    if (manual) {
      await vi.waitFor(() => expect(container.querySelector('.om-sa-model-trigger-name')?.textContent).toBe('Model A'));
      if (customDuration) await chooseDuration();
      await send();
    }
    await vi.waitFor(() => expect(posts).toHaveLength(1));
    await switchTo('first', 'other');
    await act(async () => release.resolve());
    expect(editor().textContent).toBe('');
    expect(container.querySelector('[data-testid="workspace-recovered-draft-banner"]')).toBeNull();
    expect(harness.onChatIdChange).not.toHaveBeenCalled();
    if (outcome === 'rejected' || outcome === 'lost') {
      await switchTo('second', 'shared');
      expect(editor().textContent).toBe('');
      expect(container.textContent).not.toContain(prompt);
      await switchTo('first', 'shared');
      await vi.waitFor(() => expect(editor().textContent).toBe(prompt));
      await switchTo('first', 'other');
      expect(container.textContent).not.toContain(prompt);
    }
    await switchTo('first', 'shared');
    if (outcome !== 'accepted') await vi.waitFor(() => expect(editor().textContent).toBe(prompt));
    if (outcome === 'edited') await typeInComposer(editor(), '!');
    if (edit === 'model' || edit === 'removed') {
      if (edit === 'removed') {
        models = models.slice(1);
        await act(async () => { window.dispatchEvent(new Event('motion:runtimes-changed')); });
      }
      await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-model-trigger')!.click());
      const choices = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-model-row [role="option"]')];
      if (edit === 'removed') expect(choices.some(row => row.textContent?.includes('Model A'))).toBe(false);
      await act(async () => choices.find(row => row.textContent?.includes('Model B'))!.click());
      expect(container.querySelector('.om-sa-model-trigger-name')?.textContent).toBe('Model B');
    } else if (edit === 'mode') {
      await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Creation mode"]')!.click());
      const modes = [...document.querySelectorAll<HTMLElement>('.om-sa-creation-mode-menu [role="option"]')];
      await act(async () => modes.find(mode => mode.textContent?.includes('Motion'))!.click());
    } else if (edit === 'duration') {
      await chooseDuration();
    }
    await send();
    if (edit === 'model' || edit === 'removed') {
      expect(posts[0]).toMatchObject({ model: 'provider/a', turn: { model: 'provider/a' } });
      expect(posts[1]).toMatchObject({ model: 'provider/b', turn: { model: 'provider/b' } });
    } else if (edit === 'mode') {
      expect(posts[0].turn).toMatchObject({ mode: 'research' });
      expect(posts[1].turn).toMatchObject({ mode: 'motion' });
    } else if (edit === 'duration' || customDuration) {
      expect(posts[1].turn).toMatchObject({
        contextTags: expect.arrayContaining([expect.objectContaining({ optionKey: 'motionDuration', label: '30s', source: 'explicit' })]),
        hiddenInstructions: expect.stringContaining('duration="30s"'),
      });
      expect(posts[1].turn).not.toMatchObject({ hiddenInstructions: expect.stringContaining('duration="15s"') });
    }
    const count = outcome === 'edited' || (edit && outcome === 'lost') ? 2 : 1;
    expect(owners).toEqual(posts.map(() => ['first-shared', 'first', 'shared']));
    expect(posts[0].turn.text).toBe(prompt);
    expect(conversations.size).toBe(count);
    expect(turns.size).toBe(count);
    if (outcome === 'accepted') {
      expect(editor().textContent).toBe('');
      expect(posts).toHaveLength(1);
    } else {
      expect(posts).toHaveLength(2);
      for (const post of posts) {
        expect(post.requestId).toBeTruthy();
        expect(post.turn.requestId).toBeTruthy();
      }
      if (edit || (outcome !== 'lost' && outcome !== 'proxy')) {
        expect(posts[1].turn.text).toBe(outcome === 'edited' ? prompt + '!' : prompt);
        expect(posts[1].requestId).not.toBe(posts[0].requestId);
        expect(posts[1].turn.requestId).not.toBe(posts[0].turn.requestId);
      } else {
        expect(posts[1]).toEqual(posts[0]);
        expect(posts[1].requestId).toBe(posts[0].requestId);
        expect(JSON.stringify(posts[1].turn)).toBe(JSON.stringify(posts[0].turn));
      }
    }
  });

  it.each(['composer', 'handoff', 'rejected retry', 'new input'])('recovers a lost response without switching workspaces (%s)', async scenario => {
    const harness = setup();
    const container = getContainer();
    const editor = () => getComposerEditor(container);
    const send = () => act(async () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
    const prompt = 'Make an intro';
    const release = Promise.withResolvers<void>();
    const posts: { requestId: string; turn: SuperAgentTurnInput }[] = [];
    const fallback = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      if (String(input).endsWith('/agent-runtimes')) return cloudRuntimes();
      if (String(input) !== SUPER_AGENT_API + '/chats' || init?.method !== 'POST') return fallback(input, init);
      posts.push(JSON.parse(String(init.body)));
      if (posts.length === 1) {
        await release.promise;
        throw new TypeError('Lost response');
      }
      if (posts.length === 2 && scenario === 'rejected retry') return Response.json({ error: 'Rejected' }, { status: 400 });
      return Response.json({ conversation: harness.handoffChat, turnStarted: true });
    };
    setCachedCloudDisklessMode(true);
    bindChatAccount({ state: 'signed-in', userId: 'first', activeWorkspace: { id: 'shared' } } as Parameters<typeof bindChatAccount>[0]);
    setPrivateSwrIdentity({ userId: 'first', workspaceId: 'shared' });
    onTestFinished(() => { bindChatAccount(null); setPrivateSwrIdentity(null); setCachedCloudDisklessMode(null); });
    queueSuperAgentHandoff({ prompt, newChat: true, autoSend: scenario !== 'composer', title: 'Intro', hiddenInstructions: 'Use ink' });
    await harness.render(null);
    if (scenario === 'composer') await send();
    await vi.waitFor(() => expect(posts).toHaveLength(1));
    if (scenario === 'new input') await typeInComposer(editor(), 'New text');
    await act(async () => release.resolve());
    if (scenario === 'new input') {
      expect(editor().textContent).toBe('New text');
      return;
    }
    await vi.waitFor(() => expect(editor().textContent).toBe(prompt));
    await send();
    expect(posts[1]).toEqual(posts[0]);
    if (scenario === 'rejected retry') {
      await vi.waitFor(() => expect(editor().textContent).toBe(prompt));
      await send();
      expect(posts[2]).toEqual(posts[0]);
    }
  });

  const incomplete = (activeWorkspace?: unknown) => () =>
    Response.json({ authenticated: true, user: { id: 'first' }, activeWorkspace });
  const malformed = (user: unknown) => () =>
    Response.json({ authenticated: true, user, activeWorkspace: { id: 'shared' } });
  const legacy = (id?: unknown) => () =>
    Response.json({ state: 'signed-in', user: { id }, activeWorkspace: { id: 'shared' } });
  const offline = () => { throw new TypeError('Offline'); };
  const unreadableSummary = () => new Response('{');
  const pendingLookups = [
    { scenario: 'network error then good', sequence: [offline] },
    { scenario: 'missing workspace', sequence: [incomplete()] },
    { scenario: 'null workspace', sequence: [incomplete(null)] },
    { scenario: 'empty workspace', sequence: [incomplete({})] },
    { scenario: 'empty workspace id', sequence: [incomplete({ id: '' })] },
    { scenario: 'blank workspace id', sequence: [incomplete({ id: ' ' })] },
    { scenario: 'padded workspace id', sequence: [incomplete({ id: 'shared ' })] },
    { scenario: 'blank workspace then another user', sequence: [incomplete({ id: ' ' }), offline], user: 'second' },
    { scenario: 'padded user id', sequence: [malformed({ id: ' first ' })] },
    { scenario: 'missing user id', sequence: [malformed({})] },
    { scenario: 'null user id', sequence: [malformed({ id: null })] },
    { scenario: 'empty user id', sequence: [malformed({ id: '' })] },
    { scenario: 'false user id', sequence: [malformed({ id: false })] },
    { scenario: 'zero user id', sequence: [malformed({ id: 0 })] },
    { scenario: 'legacy missing user id', sequence: [legacy()] },
    { scenario: 'legacy null user id', sequence: [legacy(null)] },
    { scenario: 'legacy blank user id', sequence: [legacy(' ')] },
    { scenario: 'legacy padded user id', sequence: [legacy(' first ')] },
    { scenario: 'legacy missing id then another user', sequence: [legacy(), incomplete()], user: 'second' },
    { scenario: 'tab in user id', sequence: [malformed({ id: 'fi\trst' })] },
    { scenario: 'NUL in user id', sequence: [malformed({ id: 'first\0' })] },
    { scenario: 'zero-width space in user id', sequence: [malformed({ id: 'fi\u200brst' })] },
    { scenario: 'BOM in legacy user id', sequence: [legacy('fi\ufeffrst')] },
    { scenario: 'separator in user id', sequence: [malformed({ id: 'fi\u00a0rst' })] },
    { scenario: 'NUL in workspace id', sequence: [incomplete({ id: 'shared\0' })] },
    { scenario: 'invisible workspace id then another user', sequence: [incomplete({ id: 'sh\u200bared' })], user: 'second' },
    { scenario: 'malformed between reads', sequence: [offline, malformed({ id: ' ' }), incomplete({ id: ' ' }), malformed({})] },
    { scenario: 'unreadable then incomplete', sequence: [unreadableSummary, incomplete(), offline, incomplete({})] },
    { scenario: 'offline then incomplete', sequence: [offline, incomplete(null), unreadableSummary, incomplete()] },
    { scenario: 'incomplete then offline', sequence: [incomplete({}), offline, incomplete(null), unreadableSummary] },
    { scenario: 'another user', sequence: [incomplete(), offline], user: 'second' },
    { scenario: 'another workspace', sequence: [incomplete(), unreadableSummary], workspace: 'other' },
    { scenario: 'sign-out', sequence: [incomplete()], logout: true },
  ];
  const lookupCases = ['Home', 'chat'].flatMap(route => [
    ...[undefined, 'default', 'shared'].flatMap(identity => pendingLookups.map(test => ({
      ...test, route, identity, scenario: `${identity ?? 'cold'} / ${test.scenario}`,
    }))),
    { route, scenario: 'unreadable in a guarded tab', body: '{', identity: 'shared', guarded: true },
    { route, scenario: 'blank workspace in a guarded tab', sequence: [incomplete({ id: ' ' }), offline], guarded: true },
    { route, scenario: 'blank workspace then another user in a guarded tab', sequence: [incomplete({ id: ' ' }), offline], user: 'second', guarded: true },
    { route, scenario: 'HTML', body: '<html>Offline</html>' },
    { route, scenario: 'truncated JSON', body: '{"authenticated":', long: true },
    { route, scenario: 'empty body with saved owner', body: '', identity: 'shared' },
    { route, scenario: '204 with saved owner', status: 204, identity: 'shared', long: true },
    { route, scenario: 'unreadable before account change', body: '{', identity: 'shared', user: 'second' },
    { route, scenario: 'unreadable before workspace change', body: '{', identity: 'shared', workspace: 'other' },
    { route, scenario: 'unreadable before logout', body: '{', logout: true },
    { route, scenario: 'unreadable before 401', body: '{', identity: 'shared', logout: 401 },
    { route, scenario: 'replacement text during verification', body: '{', replace: true },
    { route, scenario: 'refresh after failure' },
    { route, scenario: 'two failures', twice: true, long: true },
    { route, scenario: 'two failures with stored scope', twice: true, identity: 'shared' },
    { route, scenario: 'overlapping refresh', overlap: true },
    { route, scenario: 'same-account verification', verifying: true, identity: 'shared', body: '{', long: true },
    { route, scenario: 'account switch during verification', verifying: true, identity: 'shared', body: '{', long: true, user: 'second' },
    { route, scenario: 'workspace switch during verification', verifying: true, identity: 'shared', body: '{', long: true, workspace: 'other' },
    { route, scenario: 'replacement text', overlap: true, long: true, replace: true },
    { route, scenario: 'account change', user: 'second' },
    { route, scenario: 'workspace change', workspace: 'other' },
  ]);

  async function setupLookup(existing: boolean, identity?: string, options: { twice?: boolean; followCreatedChat?: boolean; guarded?: boolean; firstPost?: Promise<Response> } = {}) {
    const { resetAccountSummaryCacheForTest, useAccountSummary } = await import('../../motion/AccountSettings');
    resetAccountSummaryCacheForTest();
    setPrivateSwrIdentity(identity ? { userId: 'first', workspaceId: identity } : null);
    setCachedCloudDisklessMode(true);
    const accountRoot = createRoot(document.createElement('div'));
    let refresh!: ReturnType<typeof useAccountSummary>['refresh'];
    const Account = () => { refresh = useAccountSummary().refresh; return null; };
    onTestFinished(() => {
      act(() => accountRoot.unmount());
      resetAccountSummaryCacheForTest();
      setPrivateSwrIdentity(null);
      setCachedCloudDisklessMode(null);
    });
    const harness = setup(options.followCreatedChat);
    const chat = harness.handoffChat;
    chat.messages = [{ id: 'old', role: 'user', text: 'Previous message', createdAt: 1 }];
    const path = SUPER_AGENT_API + '/chats';
    const chatPath = path + '/' + chat.id;
    const first = Promise.withResolvers<Response>();
    let reads = 0;
    let pending: (() => Response) | undefined;
    const account = { id: 'first', workspace: 'shared' };
    const posts: { url: string; user: string | null; workspace: string | null; turn: SuperAgentTurnInput }[] = [];
    const fallback = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith('/account/summary')) {
        if (++reads === 1) return first.promise;
        if (pending) return pending();
        if (options.twice && reads === 2) return new Response(null, { status: 503 });
        return Response.json({ authenticated: true, user: { id: account.id }, activeWorkspace: { id: account.workspace } });
      }
      if (url.endsWith('/agent-runtimes')) return cloudRuntimes();
      if (url === chatPath) return Response.json({ conversation: chat });
      if (init?.method !== 'POST' || !url.startsWith(path)) return fallback(input, init);
      const headers = new Headers(init.headers);
      const body = JSON.parse(String(init.body));
      posts.push({ url, turn: body.turn ?? body,
        user: headers.get('x-studio-draft-user-id'), workspace: headers.get('x-studio-draft-workspace-id') });
      if (posts.length === 1 && options.firstPost) return options.firstPost;
      return Response.json({ conversation: chat, turnStarted: true });
    };
    if (options.guarded) onTestFinished(installPrivateSession(() => {}));
    const editor = () => getComposerEditor(getContainer());
    const send = () => act(async () => getContainer().querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
    await act(async () => accountRoot.render(createElement(Account)));
    await harness.render(existing ? chat.id : null);
    const expectPrivate = (prompt: string) => {
      expect(getContainer().textContent).not.toContain(prompt);
      expect(readStorage('session', workspaceRetryKey) ?? '').not.toContain(prompt);
      expect(readStorage('session', SA_GUEST_SEND_DRAFT_KEY) ?? '').not.toContain(prompt);
      expect(posts).toEqual([]);
    };
    return {
      harness, first, editor, send, account, posts, path, chatPath, expectPrivate, refresh: () => refresh(),
      reads: () => reads, respond: (response?: () => Response) => { pending = response; },
    };
  }

  const waitingCases = ['Home', 'chat'].flatMap(route => [undefined, 'shared'].flatMap(identity => [
    'send newer', 'clear newer', 'two submissions', 'attachment', 'navigate', 'leave during lookup',
    'remount', 'unmount during lookup', 'handoff', 'discard', 'logout', 'change user', 'change workspace',
    'remount first', 'remount second', 'edit restored', 'campaign', '503 while typing', 'offline while typing',
    ...(route === 'Home' ? ['voice only', 'new task'] : []),
  ].map(action => ({ route, identity, action }))));

  it.each(waitingCases)('recovers waiting drafts in $route ($identity, $action)', async ({ route, identity, action }) => {
    await preloadConversationPromptEditor();
    const existing = route === 'chat';
    if (action === 'campaign') {
      const original = window.location.href;
      onTestFinished(() => window.history.replaceState(null, '', original));
      window.history.replaceState(null, '', '?utm_source=news&mode=game&utm_medium=email#start');
    }
    const response = action.endsWith('while typing') ? Promise.withResolvers<Response>() : undefined;
    const { harness, first, editor, send, respond, refresh, account, posts, path, chatPath, expectPrivate } =
      await setupLookup(existing, identity, { followCreatedChat: true, firstPost: response?.promise });
    const id = existing ? harness.handoffChat.id : null;
    const prompt = 'a'.repeat(4057);
    const newer = 'b'.repeat(3504);
    const voice = { kind: 'asset', id: 'voice', title: 'voice.wav', modality: 'audio', versionId: 'v1' } as const;
    const rich = action === 'two submissions' || action === 'handoff' || action === 'remount first';
    respond(unreadableSummary);
    if (rich) {
      await act(async () => queueSuperAgentHandoff({
        prompt, newChat: false, hiddenInstructions: 'First tool', attachments: [voice],
        ...(action === 'handoff' && { autoSend: true, existingChatId: id ?? undefined, submission: captureHandoffSubmission() }),
      }));
    } else await typeInComposer(editor(), prompt);
    if (action !== 'handoff') await send();
    if (action === 'leave during lookup') await harness.render(harness.otherChat.id);
    if (action === 'unmount during lookup') await harness.unmount();
    const initial = action === 'clear newer' ? incomplete() : () => new Response(null, { status: 503 });
    await act(async () => first.resolve(initial()));
    expectPrivate(prompt);

    const left = action === 'leave during lookup' || action === 'unmount during lookup';
    const occupied = action === 'send newer' || action === 'clear newer' || action === 'attachment';
    if (action === 'attachment' || action === 'voice only') {
      await act(async () => queueSuperAgentHandoff({ prompt: '', newChat: false, attachments: [voice] }));
    } else if (!left) {
      await typeInComposer(editor(), newer);
    }
    if (!occupied && !left) {
      await send();
      expect(editor().textContent).toBe('');
      expectPrivate(prompt);
      expectPrivate(newer);
    }
    if (action === 'navigate') await harness.render(harness.otherChat.id);
    if (action === 'new task') {
      await act(async () => getContainer().querySelector<HTMLButtonElement>('.om-sa-new-chat-btn')!.click());
    }
    if (action === 'remount' || action === 'campaign') await harness.unmount();
    respond();
    await act(async () => { await refresh(); });
    expect(posts).toEqual([]);
    if (action === 'navigate' || action === 'remount' || left) {
      expectPrivate(prompt);
      expectPrivate(newer);
      await harness.render(id);
    }

    if (action === 'campaign') {
      window.history.replaceState(null, '', '?mode=motion#start');
      await harness.render(id);
      expectPrivate(prompt);
      await harness.unmount();
      window.history.replaceState(null, '', '?mode=game#start');
      await harness.render(id);
    }
    if (action === 'new task') {
      expect(editor().textContent).toBe('');
      await typeInComposer(editor(), 'Fresh task');
      await send();
      expect(posts.map(post => post.turn.text)).toEqual(['Fresh task']);
      expect(editor().textContent).toBe('');
      await harness.render(null);
      expect(editor().textContent).toBe(prompt);
      return;
    }
    if (action === 'remount first' || action === 'edit restored') {
      expect(editor().textContent).toBe(prompt);
      if (action === 'edit restored') await typeInComposer(editor(), ' edit');
      await harness.unmount();
      await harness.render(id);
    }
    if (response) {
      expect(editor().textContent).toBe(prompt);
      await send();
      expect(posts).toHaveLength(1);
      await typeInComposer(editor(), 'Still writing');
      await act(async () => {
        if (action.startsWith('503')) response.resolve(new Response(null, { status: 503 }));
        else response.reject(new TypeError('Offline'));
      });
      expect(editor().textContent).toBe('Still writing');
      await typeInComposer(editor(), '', { clear: true });
      expect(editor().textContent).toBe(prompt);
      expect(posts).toHaveLength(1);
      await send();
      expect(posts).toHaveLength(2);
      expect(posts[1]).toEqual(posts[0]);
      expect(editor().textContent).toBe(newer);
      return;
    }

    if (action === 'logout' || action === 'change user' || action === 'change workspace') {
      expect(editor().textContent).toBe(prompt);
      if (action === 'logout') respond(() => Response.json({ authenticated: false }));
      if (action === 'change user') account.id = 'second';
      if (action === 'change workspace') account.workspace = 'other';
      await act(async () => { await refresh(); });
      expectPrivate(prompt);
      expectPrivate(newer);
      respond();
      account.id = 'first';
      account.workspace = 'shared';
      await act(async () => { await refresh(); });
      await harness.unmount();
      await harness.render(id);
      expect(editor().textContent).toBe('');
      await send();
      expect(posts).toEqual([]);
      return;
    }

    const resend = async (text: string) => {
      expect(editor().textContent).toBe(text);
      const index = posts.length;
      await send();
      expect(posts).toHaveLength(index + 1);
      const post = posts[index];
      expect(post.url).toBe(existing || index ? chatPath + '/turn' : path);
      expect(post).toMatchObject({ user: 'first', workspace: 'shared', turn: {
        text: text || '@voice.wav', requestId: expect.any(String),
        attachments: !text || (rich && text === prompt) ? [voice] : [],
      } });
      expect(post.turn.hiddenInstructions).toBe(rich && text === prompt ? 'First tool' : undefined);
    };
    if (action === 'attachment') {
      expectPrivate(prompt);
      if (!existing) await act(async () => getContainer().querySelector<HTMLButtonElement>('.om-sa-motion-media-thumb')!.click());
      await act(async () => getContainer().querySelector<HTMLButtonElement>('.om-sa-chip-remove, .om-sa-motion-media-remove')!.click());
    }
    if (action === 'clear newer' || action === 'discard') {
      expect(editor().textContent).toBe(occupied ? newer : prompt);
      await typeInComposer(editor(), '', { clear: true });
      expect(posts).toEqual([]);
    }
    if (action === 'send newer') await resend(newer);
    expect(posts).toHaveLength(action === 'send newer' ? 1 : 0);
    if (action !== 'discard' && action !== 'edit restored') await resend(prompt);
    if (action === 'remount second') {
      expect(editor().textContent).toBe(newer);
      await harness.unmount();
      await harness.render(harness.handoffChat.id);
      expect(posts).toHaveLength(1);
    }
    if (!occupied && !left) await resend(action === 'voice only' ? '' : newer);
    expect(new Set(posts.map(post => post.turn.requestId)).size).toBe(posts.length);
    expect(editor().textContent).toBe('');
  });

  it.each(lookupCases)('recovers a failed initial account lookup only on explicit Send in $route ($scenario)', async ({
    route, twice, long, overlap, replace, user, workspace, body, status, logout, sequence, identity, guarded, verifying,
  }) => {
    const existing = route === 'chat';
    const { harness, first, editor, send, reads, respond, refresh, account, posts, path, chatPath, expectPrivate: checkPrivate } =
      await setupLookup(existing, identity, { twice, guarded });
    respond(sequence?.[1]);
    const prompt = sequence ? 'x'.repeat(4499) : 'Draw a purple fox.'.repeat(long ? 250 : 1);
    const expectPrivate = () => checkPrivate(prompt);
    await typeInComposer(editor(), prompt);
    await send();
    expect(reads()).toBe(1);
    expect(editor().textContent).toBe('');
    if (overlap || verifying) await act(async () => { await refresh(); });
    if (verifying) await act(async () => beginPrivateOwnerVerification());
    const unreadable = body !== undefined || status === 204;
    const initial = sequence?.[0] ?? (() => new Response(body, { status: status ?? (unreadable ? 200 : 503) }));
    await act(async () => first.resolve(Promise.resolve().then(initial)));
    if (!unreadable && !sequence) expect(reads()).toBe(2);
    if (overlap) expect(editor().textContent).toBe(prompt);
    else expectPrivate();
    for (const response of sequence?.slice(1) ?? []) {
      respond(response);
      await act(async () => { await refresh(); });
      expectPrivate();
    }
    if (logout) {
      respond(() => logout === 401 ? new Response(null, { status: 401 }) : Response.json({ authenticated: false }));
      await act(async () => { await refresh(); });
      expectPrivate();
    }
    respond();
    if (replace) await typeInComposer(editor(), 'New idea', { clear: true });
    account.id = user ?? 'first';
    account.workspace = workspace ?? 'shared';
    // The original 503 cases also learned 'shared' from the background read.
    const boundWorkspace = identity === 'shared' || !sequence;
    const discarded = user || logout || (workspace && boundWorkspace);
    for (let i = 0; i < 3; i++) {
      // Verification can finish without publishing another chat binding.
      if (verifying && i === 0) await act(async () => { setPrivateSwrIdentity({ userId: account.id, workspaceId: account.workspace }); });
      else await act(async () => { await refresh(); });
      if (discarded) expectPrivate();
      else expect(editor().textContent).toBe(replace ? 'New idea' : prompt);
      expect(posts).toEqual([]);
    }
    if (discarded) {
      await send();
      expectPrivate();
      return;
    }
    if (existing) expect(harness.onChatIdChange).not.toHaveBeenCalledWith(null, true);
    await send();
    if (verifying) {
      await act(async () => { await refresh(); });
      expect(editor().textContent).toBe('');
    }
    expect(posts).toMatchObject([{
      url: existing ? chatPath + '/turn' : path, user: 'first', workspace: account.workspace,
      turn: { text: replace ? 'New idea' : prompt, requestId: expect.any(String) },
    }]);
  });

  it.each([
    { existing: true, autoSend: true },
    { existing: true, autoSend: false, loseFirst: true },
    { existing: true, autoSend: false, running: 'queue' },
    { existing: true, autoSend: false, running: 'queue', rejectRetry: true },
    { existing: true, autoSend: false, running: 'steer' },
    { existing: true, autoSend: true, edit: 'text' },
    { existing: true, autoSend: true, edit: 'attachment' },
    { existing: true, autoSend: false },
    { existing: false, autoSend: true },
    { existing: false, autoSend: false, customDuration: true },
    { existing: false, autoSend: false, edit: 'duration' },
    { existing: false, autoSend: false, edit: 'model' },
    { existing: false, autoSend: false, edit: 'mode' },
    { existing: true, autoSend: true, reject: 'workspace' },
    { existing: true, autoSend: false, running: 'queue', reject: 'workspace' },
    { existing: false, autoSend: true, reject: 'workspace' },
    { existing: false, autoSend: true, reject: 'move' },
    { existing: false, autoSend: false, customDuration: true, reject: 'workspace' },
    { existing: true, autoSend: true, reject: 'owner' },
    { existing: false, autoSend: false, reject: 'stale' },
    { existing: false, autoSend: true, reject: 402 },
    { existing: true, autoSend: false, running: 'queue', reject: 429 },
    { existing: true, autoSend: true, reject: 400, edit: 'text' },
    { existing: true, autoSend: true, firstRejected: 'here' },
    { existing: true, autoSend: true, firstRejected: 'away' },
    { existing: true, autoSend: false, firstRejected: 'away' },
  ])('restores a draft after a lost response or rejection (case %#)', async ({
    existing, autoSend, edit, loseFirst, running, customDuration, reject, firstRejected, rejectRetry,
  }) => {
    const harness = setup();
    const container = getContainer();
    const chat = harness.handoffChat;
    if (running) {
      chat.state = 'running';
      chat.messages = [{ id: 'first', role: 'user', text: 'Working', createdAt: 1 }];
      const previous = savedFollowUpBehavior();
      setFollowUpBehavior(running);
      onTestFinished(() => setFollowUpBehavior(previous));
    }
    const prompt = existing ? 'Draw a new hero for this game with AI: a fox' : 'Make an intro';
    const path = SUPER_AGENT_API + '/chats';
    const chatPath = path + '/' + chat.id;
    const posts: { path: string; body: string; user: string | null; workspace: string | null }[] = [];
    const release = Promise.withResolvers<void>();
    const rejection = Promise.withResolvers<Response>();
    const fallback = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith('/account/summary')) return Response.json({ authenticated: true, user: { id: 'first' }, activeWorkspace: { id: 'shared' } });
      if (url.includes('/agent-runtimes')) return cloudRuntimes([{ id: 'provider/a', label: 'Model A' }, { id: 'provider/b', label: 'Model B' }]);
      if (url === SUPER_AGENT_API + '/preferences') return Response.json({ preferences: { cloudModel: 'provider/a' } });
      if (url === chatPath) return Response.json({ conversation: chat });
      if (init?.method !== 'POST' || ![path, chatPath + '/turn', chatPath + '/queue'].includes(url)) return fallback(input, init);
      const headers = new Headers(init.headers);
      posts.push({ path: url, body: String(init.body),
        user: headers.get('x-studio-draft-user-id'), workspace: headers.get('x-studio-draft-workspace-id') });
      if (posts.length === 1) {
        await release.promise;
        if (firstRejected) return Response.json({}, { status: 429 });
        throw new TypeError('Response lost');
      }
      if (rejectRetry && posts.length === 2) return Response.json({ error: 'Rejected' }, { status: 400 });
      if (reject && posts.length === 2) return rejection.promise;
      return Response.json({ conversation: chat, turnStarted: true });
    };
    const publish = (userId: string, workspaceId: string) => act(async () => {
      bindChatAccount({ state: 'signed-in', userId, activeWorkspace: { id: workspaceId } } as Parameters<typeof bindChatAccount>[0]);
      setPrivateSwrIdentity({ userId, workspaceId });
    });
    setCachedCloudDisklessMode(true);
    onTestFinished(() => { bindChatAccount(null); setPrivateSwrIdentity(null); setCachedCloudDisklessMode(null); });
    await publish('first', 'shared');
    const editor = () => getComposerEditor(container);
    const send = () => act(async () => {
      editor().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    await harness.render(existing ? chat.id : null);
    if (existing && !autoSend) {
      await typeInComposer(editor(), prompt);
    } else {
      await act(async () => queueSuperAgentHandoff(existing
        ? { prompt, mode: 'game', autoSend, existingChatId: chat.id, openExistingChat: true,
            attachments: [{ kind: 'game-project', id: 'copy', title: 'My game' }] }
        : { prompt, mode: edit === 'mode' ? 'audio' : 'motion', autoSend, newChat: true,
            ...(autoSend && { title: 'Title', modelId: 'provider/b', permissionMode: 'on-request' as const }) }));
    }
    const chooseDuration = async () => {
      await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-mode-param-trigger')!.click());
      const choices = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-popover-pill')];
      await act(async () => choices.find(button => button.textContent === '30s')!.click());
    };
    if (customDuration) await chooseDuration();
    if (!autoSend) await send();
    await vi.waitFor(() => expect(posts).toHaveLength(1));
    if (firstRejected === 'here') {
      await act(async () => release.resolve());
      await vi.waitFor(() => expect(editor().textContent).toBe(prompt));
      await send();
      await vi.waitFor(() => expect(posts).toHaveLength(2));
      expect(JSON.parse(posts[1].body).requestId).not.toBe(JSON.parse(posts[0].body).requestId);
      return;
    }
    if (loseFirst) await act(async () => release.resolve());
    await publish('first', 'other');
    if (!loseFirst) await act(async () => release.resolve());
    expect(container.textContent).not.toContain(prompt);
    await harness.unmount();
    await publish('second', 'shared');
    await harness.render(null);
    expect(container.textContent).not.toContain(prompt);
    await harness.unmount();
    if (running) chat.state = 'idle';
    else if (existing && !edit) {
      chat.state = 'running';
      chat.messages = [{ id: 'first', role: 'user', text: prompt, createdAt: 1 }];
    }
    await publish('first', 'shared');
    await harness.render(existing ? chat.id : null);
    await vi.waitFor(() => expect(editor().textContent).toBe(prompt));
    if (!existing && !edit) {
      await publish('first', 'other');
      expect(container.textContent).not.toContain(prompt);
      await publish('first', 'shared');
      await vi.waitFor(() => expect(editor().textContent).toBe(prompt));
    }
    if (reject) {
      onTestFinished(closeMonetizationGate);
      await send();
      await vi.waitFor(() => expect(posts).toHaveLength(2));
      expect(posts[1]).toEqual(posts[0]);
      const response = typeof reject === 'number' ? Response.json({}, { status: reject })
        : Response.json(reject === 'owner'
          ? { code: 'DRAFT_OWNER_MISMATCH', current: { user: 'second', workspace: 'shared' } }
          : { code: 'DRAFT_WORKSPACE_MISMATCH', current: { user: 'first', workspace: 'other' } }, { status: 409 });
      const late = typeof reject === 'string' && reject !== 'stale';
      if (!late) {
        await act(async () => rejection.resolve(response));
        await vi.waitFor(() => expect(editor().textContent).toBe(prompt));
        expect(readStorage('session', workspaceRetryKey) ?? '').not.toContain(prompt);
      }
      await publish('first', 'other');
      expect(editor().textContent).toBe('');
      if (reject !== 'move') {
        await harness.unmount();
        await publish('first', 'shared');
        await harness.render(existing ? chat.id : null);
      }
      if (late) await act(async () => rejection.resolve(response));
      await vi.waitFor(() => expect(editor().textContent).toBe(prompt));
      if (reject === 'move') {
        await send();
        await vi.waitFor(() => expect(posts).toHaveLength(3));
        expect(posts[2]).toMatchObject({ user: 'first', workspace: 'other' });
        const moved = JSON.parse(posts[2].body);
        expect(moved.requestId).not.toBe(JSON.parse(posts[0].body).requestId);
        expect(moved.turn.requestId).toBe(moved.requestId);
        expect(moved.title).toBeUndefined();
        return;
      }
    }
    if (edit === 'text') await typeInComposer(editor(), '!');
    if (edit === 'attachment') await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-chip-remove')!.click());
    if (edit === 'duration') await chooseDuration();
    if (edit === 'model') {
      await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-model-trigger')!.click());
      const choices = [...document.querySelectorAll<HTMLButtonElement>('.om-sa-model-row [role="option"]')];
      await act(async () => choices.find(row => row.textContent?.includes('Model B'))!.click());
      expect(container.querySelector('.om-sa-model-trigger-name')?.textContent).toBe('Model B');
    }
    if (edit === 'mode') {
      await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Creation mode"]')!.click());
      const modes = [...document.querySelectorAll<HTMLElement>('.om-sa-creation-mode-menu [role="option"]')];
      await act(async () => modes.find(mode => mode.textContent?.includes('Motion'))!.click());
    }
    await send();
    await vi.waitFor(() => expect(posts).toHaveLength(reject ? 3 : 2));
    if (rejectRetry) {
      expect(posts[1]).toEqual(posts[0]);
      await vi.waitFor(() => expect(editor().textContent).toBe(prompt));
      await send();
      await vi.waitFor(() => expect(posts).toHaveLength(3));
    }
    for (const post of posts) expect(post).toMatchObject({ user: 'first', workspace: 'shared' });
    const [first, second] = [posts[0], posts.at(-1)!].map(({ body }): SuperAgentTurnInput => {
      const request = JSON.parse(body);
      if (!existing) expect(request.requestId).toBe(request.turn.requestId);
      return request.turn ?? request;
    });
    expect(first.requestId).toBeTruthy();
    expect(second.requestId).toBeTruthy();
    if (customDuration) expect(first.hiddenInstructions).toContain('duration="30s"');
    if (existing && autoSend) expect(first.followUpBehavior).toBe('queue');
    if (running === 'queue') expect(posts[0].path).toBe(chatPath + '/queue');
    if (running === 'steer') expect(first.followUpBehavior).toBe('steer');
    if (edit || firstRejected) {
      expect(second.requestId).not.toBe(first.requestId);
      if (edit === 'text') expect(second.text).toBe(prompt + '!');
      if (edit === 'attachment') expect(second.attachments).toEqual([]);
      if (edit === 'model') expect(second.model).toBe('provider/b');
      if (edit === 'mode') expect(second.mode).toBe('motion');
      if (edit === 'duration') expect(second.hiddenInstructions).toContain('duration="30s"');
    } else {
      expect(posts.at(-1)).toEqual(posts[0]);
    }
  });

  it.each(['returned', 'still away', 'switch during read', 'occupied', 'server switched', 'other workspace', 'stale storage', 'failed read', 'conflicting state'])(
    'recovers a late owner rejection only after fresh verification (%s)', async scenario => {
      const harness = setup();
      const container = getContainer();
      const editor = () => getComposerEditor(container);
      const publish = (userId: string) => {
        bindChatAccount({ state: 'signed-in', userId, activeWorkspace: { id: 'shared' } } as Parameters<typeof bindChatAccount>[0]);
        setPrivateSwrIdentity({ userId, workspaceId: 'shared' });
      };
      onTestFinished(() => { bindChatAccount(null); setPrivateSwrIdentity(null); setCachedCloudDisklessMode(null); });
      setCachedCloudDisklessMode(true);
      publish('first');
      const fallback = globalThis.fetch;
      const writes: string[] = [];
      const verification = Promise.withResolvers<Response>();
      const read = vi.fn(() => verification.promise);
      let rejected = false;
      globalThis.fetch = async (input, init) => {
        if (String(input).includes('/agent-runtimes')) return cloudRuntimes();
        if (rejected && String(input).includes('/account/summary')) return read();
        if (init?.method === 'POST' && String(input).startsWith(SUPER_AGENT_API + '/chats')) {
          writes.push(new Headers(init.headers).get('x-studio-draft-user-id')!);
        }
        return fallback(input, init);
      };
      const prompt = 'Late private brief';
      queueSuperAgentHandoff({ prompt, autoSend: true, hiddenInstructions: 'Private notes',
        attachments: [{ id: 'source', kind: 'asset', title: 'private.png', modality: 'image', versionId: 'v1' }] });
      await harness.render(null);
      await vi.waitFor(() => expect(harness.createStarted()).toBe(true));
      await act(async () => publish('second'));
      if (scenario !== 'still away') await act(async () => publish('first'));
      rejected = true;
      await act(async () => harness.settleCreate(Response.json({
        code: 'DRAFT_OWNER_MISMATCH', current: { user: 'second', workspace: 'shared' },
      }, { status: 409 })));
      expect(editor().textContent).toBe('');
      expect(container.textContent).not.toContain('private.png');
      expect(container.querySelector('.om-sa-motion-media-thumb[aria-label="private.png"]')).toBeNull();
      if (scenario === 'switch during read') await act(async () => publish('second'));
      if (scenario === 'occupied') await typeInComposer(editor(), 'New draft');
      if (scenario === 'stale storage') writeStorage('local', PRIVATE_SCOPE_STORAGE_KEY, 'second:shared');
      await act(async () => {
        const id = scenario === 'server switched' || scenario === 'still away' ? 'second' : 'first';
        const workspace = scenario === 'other workspace' ? 'other' : 'shared';
        verification.resolve(scenario === 'failed read' ? new Response(null, { status: 503 })
          : Response.json({ authenticated: true, user: { id }, activeWorkspace: { id: workspace },
              ...(scenario === 'conflicting state' && { state: 'signed-out' }) }));
      });
      if (scenario === 'returned') {
        expect(editor().textContent).toBe(prompt);
        expect(container.querySelector('.om-sa-motion-media-thumb[aria-label="private.png"]')).toBeTruthy();
        await harness.unmount();
        await harness.render(null);
      }
      if (scenario !== 'still away') expect(read).toHaveBeenCalledOnce();
      expect(editor().textContent).toBe(scenario === 'occupied' ? 'New draft' : '');
      expect(container.textContent).not.toContain('private.png');
      expect(container.querySelector('.om-sa-motion-media-thumb[aria-label="private.png"]')).toBeNull();
      expect(writes).toEqual(['first']);
    },
  );

  it.each(['navigate', 'cancel', 'retry', 'navigate during retry'])('does not restore a conflicting queue edit after %s', async action => {
    const harness = setup();
    const chat = harness.handoffChat;
    const route = '/agent/' + chat.id;
    const previous = location.href;
    history.replaceState(null, '', route);
    const text = 'Queued edit!';
    chat.queuedMessages = [{ id: 'q1', requestId: 'queued', createdAt: 1, updatedAt: 1, text: 'Queued edit' }];
    const bind = (id: string) => {
      bindChatAccount({ state: 'signed-in', userId: 'first', activeWorkspace: { id } } as Parameters<typeof bindChatAccount>[0]);
      setPrivateSwrIdentity({ userId: 'first', workspaceId: id });
    };
    onTestFinished(() => {
      history.replaceState(null, '', previous);
      bindChatAccount(null);
      setPrivateSwrIdentity(null);
      setCachedCloudDisklessMode(null);
    });
    setCachedCloudDisklessMode(true);
    bind('shared');
    const path = SUPER_AGENT_API + '/chats/' + chat.id;
    const fallback = globalThis.fetch;
    const rejected = Promise.withResolvers<Response>();
    const retry = Promise.withResolvers<void>();
    const patches: string[] = [];
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith('/agent-runtimes')) return cloudRuntimes();
      if (url === path + '/queue/q1' && init?.method === 'PATCH') {
        patches.push(JSON.parse(String(init.body)).text);
        if (patches.length === 1) return rejected.promise;
        if (action === 'navigate during retry') await retry.promise;
      }
      if (url.startsWith(path)) return Response.json({ conversation: chat });
      return fallback(input, init);
    };
    const container = getContainer();
    const click = (selector: string) => act(async () => container.querySelector<HTMLButtonElement>(selector)!.click());
    await harness.render(chat.id);
    const edit = '.om-sa-queue-actions [aria-label="Edit"]';
    await vi.waitFor(() => expect(container.querySelector(edit)).toBeTruthy());
    await click(edit);
    await typeInComposer(getComposerEditor(container), '!');
    await click('.om-sa-send-btn');
    await vi.waitFor(() => expect(patches).toEqual([text]));
    if (action === 'navigate') {
      history.replaceState(null, '', '/agent');
      await harness.render(null);
    }
    await act(async () => rejected.resolve(Response.json({
      code: 'DRAFT_WORKSPACE_MISMATCH', current: { user: 'first', workspace: 'other' },
    }, { status: 409 })));
    if (action !== 'navigate') {
      expect(readStorage('session', workspaceRetryKey)).toContain(text);
      expect(getComposerEditor(container).textContent).toBe(text);
      if (action === 'cancel') await click('.om-sa-composer-edit-cancel');
      else {
        await click('.om-sa-send-btn');
        expect(patches).toEqual([text, text]);
        if (action === 'navigate during retry') {
          history.replaceState(null, '', '/agent');
          await harness.render(null);
          await act(async () => retry.resolve());
          history.replaceState(null, '', route);
        }
      }
    }
    await harness.unmount();
    bind('other');
    await harness.render(action === 'navigate' ? null : chat.id);
    expect(getComposerEditor(container).textContent).toBe('');
    expect(readStorage('session', workspaceRetryKey)).toBeNull();
  });

  it.each([true, false])('restores a rejected queue edit without creating a turn (still queued: %s)', async present => {
    const harness = setup();
    const chat = harness.handoffChat;
    const path = SUPER_AGENT_API + '/chats/' + chat.id;
    const target = path + '/queue/q1';
    chat.queuedMessages = [{
      id: 'q1', requestId: 'queued', createdAt: 1, updatedAt: 1, text: 'Keep the reference',
      attachments: [{ kind: 'asset', id: 'source', title: 'source.png', versionId: 'v1', modality: 'image' }],
      segments: [{ type: 'text', text: 'Keep the reference ' },
        { type: 'mention', attachmentKey: 'asset:source:v1', label: 'source.png', kind: 'asset' }],
    }];
    const bind = (userId: string) => {
      bindChatAccount({ state: 'signed-in', userId, activeWorkspace: { id: 'shared' } } as Parameters<typeof bindChatAccount>[0]);
      setPrivateSwrIdentity({ userId, workspaceId: 'shared' });
    };
    onTestFinished(() => { bindChatAccount(null); setPrivateSwrIdentity(null); setCachedCloudDisklessMode(null); });
    setCachedCloudDisklessMode(true);
    bind('first');
    const fallback = globalThis.fetch;
    const writes: string[] = [];
    const patches: unknown[] = [];
    const rejected = Promise.withResolvers<Response>();
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/agent-runtimes')) return cloudRuntimes();
      if (url.startsWith(SUPER_AGENT_API + '/chats') && ['POST', 'PATCH'].includes(init?.method ?? '')) {
        writes.push(init!.method + ' ' + url);
        patches.push(JSON.parse(String(init?.body)));
        if (writes.length === 1) return rejected.promise;
      }
      if (url.startsWith(path)) return Response.json({ conversation: chat });
      return fallback(input, init);
    };
    const container = getContainer();
    const save = () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click();
    await harness.render(chat.id);
    const edit = '.om-sa-queue-actions [aria-label="Edit"]';
    await vi.waitFor(() => expect(container.querySelector(edit)).toBeTruthy());
    await act(async () => container.querySelector<HTMLButtonElement>(edit)!.click());
    await act(async () => save());
    await vi.waitFor(() => expect(writes).toEqual(['PATCH ' + target]));
    await act(async () => bind('second'));
    await act(async () => rejected.resolve(Response.json({
      code: 'DRAFT_OWNER_MISMATCH', current: { user: 'second', workspace: 'shared', label: 'Second' },
    }, { status: 409 })));
    expect(getComposerEditor(container).textContent).not.toContain('Keep the reference');
    await harness.unmount();
    const original = chat.queuedMessages[0]!;
    chat.queuedMessages = present ? [{ ...original, text: 'Server copy', segments: [], attachments: [] }] : [];
    bind('first');
    await harness.render(chat.id);
    await vi.waitFor(() => expect(getComposerEditor(container).textContent).toContain('Keep the reference'));
    expect(writes).toEqual(['PATCH ' + target]);
    if (!present) {
      expect(document.body.textContent).toContain('This message is no longer queued');
      return;
    }
    await act(async () => save());
    await vi.waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toBe('PATCH ' + target);
    expect(patches[1]).toMatchObject({ segments: original.segments, attachments: original.attachments });
  });

  it.each(['account', 'workspace', 'logout', 'stale tab', 'new input'])('isolates the rejected brief and attachment during chat creation (%s)', async change => {
    const container = getContainer();
    const bind = (userId: string, id: string) => bindChatAccount({
      state: 'signed-in', userId, activeWorkspace: { id },
    } as Parameters<typeof bindChatAccount>[0]);
    const current = change !== 'workspace'
      ? { user: 'second', workspace: 'shared', label: 'Second' }
      : { user: 'first', workspace: 'other', label: 'First' };
    const harness = setup();
    const fallback = globalThis.fetch;
    const writes: string[][] = [];
    globalThis.fetch = async (input, init) => {
      if (String(input).includes('/agent-runtimes')) return cloudRuntimes();
      if (init?.method === 'POST' && String(input).startsWith(SUPER_AGENT_API + '/chats')) {
        const headers = new Headers(init.headers);
        const body = JSON.parse(String(init.body));
        if (writes.length && change !== 'workspace') retryTurn = body.turn ?? body;
        writes.push([headers.get('x-studio-draft-user-id')!, headers.get('x-studio-draft-workspace-id')!, (body.turn ?? body).text]);
        if (writes.length > 1) return Response.json({ conversation: harness.handoffChat, turnStarted: true });
      }
      return fallback(input, init);
    };
    onTestFinished(() => { bindChatAccount(null); setPrivateSwrIdentity(null); setCachedCloudDisklessMode(null); });
    setCachedCloudDisklessMode(true);
    bind('first', 'shared');
    setPrivateSwrIdentity({ userId: 'first', workspaceId: 'shared' });
    let retryTurn: unknown;
    const prompt = 'Keep this brief';
    queueSuperAgentHandoff({ autoSend: true, prompt, requestId: 'stable', hiddenInstructions: 'Keep the brief',
      attachments: [{ id: 'source', kind: 'asset', title: 'source.png', modality: 'image', versionId: 'v1' }] });
    await harness.render(null);
    await vi.waitFor(() => expect(harness.createStarted()).toBe(true));
    const switchTo = async (userId: string, workspaceId: string) => act(async () => {
      bind(userId, workspaceId);
      setPrivateSwrIdentity({ userId, workspaceId });
    });
    if (change !== 'stale tab') await switchTo(current.user, current.workspace);
    if (change === 'new input') await typeInComposer(getComposerEditor(container), 'New user message');
    await act(async () => harness.settleCreate(Response.json({
      code: change !== 'workspace' ? 'DRAFT_OWNER_MISMATCH' : 'DRAFT_WORKSPACE_MISMATCH', current,
    }, { status: 409 })));
    if (change !== 'workspace') {
      expect(getComposerEditor(container).textContent).toBe(change === 'new input' ? 'New user message' : '');
      expect(container.textContent).not.toContain('source.png');
      expect(container.querySelector('.om-sa-motion-media-thumb[aria-label="source.png"]')).toBeNull();
      expect(container.textContent).not.toContain(prompt);
      expect(document.body.textContent).toContain('Switch back to the original account');
      await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
      if (change === 'new input') {
        await vi.waitFor(() => expect(writes[1]).toEqual(['second', 'shared', 'New user message']));
        expect(retryTurn).not.toHaveProperty('hiddenInstructions');
        expect(retryTurn).toMatchObject({ attachments: [] });
        return;
      }
      expect(writes).toEqual([['first', 'shared', prompt]]);
      await harness.unmount();
      if (change === 'logout') {
        bindChatAccount(null);
        setPrivateSwrIdentity(null);
        await switchTo('first', 'shared');
        await harness.render(null);
        expect(getComposerEditor(container).textContent).toBe('');
        expect(container.textContent).not.toContain('source.png');
        expect(container.querySelector('.om-sa-motion-media-thumb[aria-label="source.png"]')).toBeNull();
        return;
      }
      await switchTo('first', 'other');
      await harness.render(null);
      expect(getComposerEditor(container).textContent).toBe('');
      await switchTo('first', 'shared');
    }
    await vi.waitFor(() => expect(getComposerEditor(container).textContent).toBe(prompt));
    expect(container.querySelector('.om-sa-motion-media-thumb[aria-label="source.png"]')).toBeTruthy();
    expect(writes).toEqual([['first', 'shared', prompt]]);
    if (change === 'workspace') expect(document.body.textContent).toContain('Your workspace changed');
    if (change === 'workspace') {
      await harness.unmount();
      await harness.render(null);
      await vi.waitFor(() => expect(getComposerEditor(container).textContent).toBe(prompt));
      expect(writes).toHaveLength(1);
    }
    await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-send-btn')!.click());
    await vi.waitFor(() => expect(writes).toHaveLength(2));
    expect(writes[1]).toEqual(['first', change === 'workspace' ? 'other' : 'shared', prompt]);
    if (change !== 'workspace') expect(retryTurn).toMatchObject({ hiddenInstructions: 'Keep the brief', attachments: [{ id: 'source' }] });
    expect(harness.onChatIdChange).toHaveBeenCalledTimes(1);
  });
}

export async function submitTrialDrawing(button: HTMLButtonElement) {
  await act(async () => {
    bindChatAccount({ state: 'signed-in', userId: 'first', activeWorkspace: { id: 'shared' } } as Parameters<typeof bindChatAccount>[0]);
    button.click();
    bindChatAccount({ state: 'signed-in', userId: 'second', activeWorkspace: { id: 'next' } } as Parameters<typeof bindChatAccount>[0]);
  });
}

export function expectTrialSubmissionOwner(chatId: string) {
  for (const path of [`${SUPER_AGENT_API}/chats`, `${SUPER_AGENT_API}/chats/${chatId}/turn`]) {
    const writes = vi.mocked(globalThis.fetch).mock.calls.filter(([url, init]) => String(url) === path && init?.method === 'POST');
    expect(writes).toHaveLength(1);
    const headers = new Headers(writes[0]![1]!.headers);
    expect(headers.get('x-studio-draft-user-id')).toBe('first');
    expect(headers.get('x-studio-draft-workspace-id')).toBe('shared');
  }
}
