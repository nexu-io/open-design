import { startBackgroundSuperAgentTask } from './backgroundSuperAgentTask';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SuperAgentConversations } from '../../../gateway/super-agent';
import { fixture } from '../../../tests/fixtures';
import { buildAutoSendTurnPayload, recoverRejectedHandoff } from './optimisticHandoff';
import { expiredHandoff } from './composerDraft';
import { draftForNewWorkspace, holdRejectedDraft, peekWaitingDraft, removeWaitingDraft, takeRejectedDraft, turnToRetry, waitForDraftOwner } from './rejectedChatDraft';
import { chatHeaders, manualSubmission, type ChatSubmission } from '../../../shared/chat-submission';
import { bindChatAccount, captureChatSubmission } from '../motion/chatOwner';
import { STUDIO_LOGOUT_REVISION } from '../motion/privateAccountStorage';
import { getPrivateAccountLeaveEpoch, setPrivateSwrIdentity } from '../motion/swrCache';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { consumeSuperAgentHandoff, queueSuperAgentHandoff } from '../motion/superAgentHandoff';
import { createSuperAgentChat, enqueueSuperAgentMessage, startSuperAgentTurn } from './superAgentClient';

const bind = (userId: string, id: string) => bindChatAccount({
  state: 'signed-in', userId, activeWorkspace: { id },
} as Parameters<typeof bindChatAccount>[0]);
const turn = { text: 'Keep this draft', requestId: 'first-turn' };
beforeEach(() => setCachedCloudDisklessMode(true));
afterEach(() => {
  vi.unstubAllGlobals();
  bindChatAccount(null);
  setPrivateSwrIdentity(null);
  setCloudAuthHint(null);
  setCachedCloudDisklessMode(null);
});

it.each([['second', 'shared'], ['first', 'other']])('pins Home through a queued handoff and fallback turn for %s/%s', async (user, workspace) => {
  bind('first', 'shared');
  queueSuperAgentHandoff({ prompt: turn.text, autoSend: true });
  const sent: Headers[] = [];
  const created = Promise.withResolvers<Response>();
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    sent.push(new Headers(init.headers));
    if (sent.length === 1) return created.promise;
    return Response.json({ code: 'DRAFT_OWNER_MISMATCH', current: { user, workspace } }, { status: 409 });
  }));
  const draft = consumeSuperAgentHandoff()!.submission;
  const request = createSuperAgentChat({ turn }, draft);
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  bind(user, workspace);
  created.resolve(Response.json({ conversation: { id: 'chat' } }));
  await expect(request).rejects.toMatchObject({ status: 409 });
  await expect(enqueueSuperAgentMessage('chat', turn, draft)).rejects.toMatchObject({ status: 409 });
  expect(sent.map(h => [h.get('x-studio-draft-user-id'), h.get('x-studio-draft-workspace-id')]))
    .toEqual(Array(3).fill(['first', 'shared']));
});

it('keeps the first guest login even on manual retry after a conflict', async () => {
  setCloudAuthHint('guest');
  const draft = captureChatSubmission()!;
  bind('first', 'shared');
  bind('second', 'shared');
  draft.ownerMismatch = { revision: draft.session?.revision };
  expect((await chatHeaders(draft))['x-studio-draft-user-id']).toBe('first');
  expect((await chatHeaders(manualSubmission(draft)))['x-studio-draft-user-id']).toBe('first');
  expect((await chatHeaders(draft))['x-studio-draft-user-id']).toBe('first');
});

it.each([['first', 'shared'], ['second', 'shared'], ['first', 'other']])(
  'requires a fresh click when the first owner appeared during a failed read and recovery returns %s/%s', async (user, workspace) => {
    const { resetAccountSummaryCacheForTest } = await import('../motion/AccountSettings');
    resetAccountSummaryCacheForTest();
    const first = Promise.withResolvers<Response>();
    const fetch = vi.fn().mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(Response.json({ authenticated: true, user: { id: user }, activeWorkspace: { id: workspace } }))
      .mockResolvedValueOnce(Response.json({}));
    vi.stubGlobal('fetch', fetch);
    const draft = captureChatSubmission();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    bind('first', 'shared');
    bind(user, workspace);
    first.reject(new TypeError('Offline'));
    await expect(startSuperAgentTurn('chat', turn, draft)).rejects.toThrow('Could not update account');
    expect(fetch.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(0);
    await startSuperAgentTurn('chat', turn, captureChatSubmission());
    const writes = fetch.mock.calls.filter(([, init]) => init.method === 'POST');
    expect(writes).toHaveLength(1);
    const headers = new Headers(writes[0][1].headers);
    expect([headers.get('x-studio-draft-user-id'), headers.get('x-studio-draft-workspace-id')]).toEqual([user, workspace]);
  },
);

it.each(['same', 'account', 'workspace', 'sign-out', 'return'])(
  'uses a private identity known before a failed read only while uninterrupted (%s)', async change => {
    const { resetAccountSummaryCacheForTest } = await import('../motion/AccountSettings');
    resetAccountSummaryCacheForTest();
    setPrivateSwrIdentity({ userId: 'first', workspaceId: 'shared' });
    const lookup = Promise.withResolvers<Response>();
    const fetch = vi.fn(async (_url: string, init: RequestInit) => init.method === 'POST' ? Response.json({}) : lookup.promise);
    vi.stubGlobal('fetch', fetch);
    const draft = captureChatSubmission();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    if (change === 'sign-out') bindChatAccount(null);
    if (change === 'return') bind('second', 'shared');
    bind(change === 'account' ? 'second' : 'first', change === 'workspace' ? 'other' : 'shared');
    lookup.reject(new TypeError('Offline'));
    const send = startSuperAgentTurn('chat', turn, draft);
    if (change === 'same') await send;
    else await expect(send).rejects.toThrow('Could not update account');
    const writes = fetch.mock.calls.filter(([, init]) => init.method === 'POST');
    expect(writes).toHaveLength(change === 'same' ? 1 : 0);
    if (change === 'same') expect(new Headers(writes[0][1].headers).get('x-studio-draft-workspace-id')).toBe('shared');
  },
);

it('requires a new click when only the retry can identify an account', async () => {
  const { resetAccountSummaryCacheForTest } = await import('../motion/AccountSettings');
  resetAccountSummaryCacheForTest();
  const retry = Promise.withResolvers<Response>();
  const fetch = vi.fn().mockRejectedValueOnce(new TypeError('Offline')).mockReturnValueOnce(retry.promise)
    .mockImplementation(async () => Response.json({}));
  vi.stubGlobal('fetch', fetch);
  const draft = captureChatSubmission();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  bind('second', 'shared');
  retry.resolve(Response.json({ authenticated: true, user: { id: 'second' }, activeWorkspace: { id: 'shared' } }));
  await expect(startSuperAgentTurn('chat', turn, draft)).rejects.toThrow('Could not update account');
  await expect(startSuperAgentTurn('chat', turn, draft)).rejects.toThrow('Could not update account');
  expect(fetch).toHaveBeenCalledTimes(2);
  await startSuperAgentTurn('chat', turn, manualSubmission(draft) ?? captureChatSubmission());
  expect(fetch).toHaveBeenCalledTimes(3);
});

it.each([['second', 'shared'], ['first', 'other']])('retains the workflow click before a save and a switch to %s/%s', async (user, workspace) => {
  bind('first', 'shared');
  const submission = captureChatSubmission();
  const save = Promise.withResolvers<void>();
  const request = save.promise.then(() => startBackgroundSuperAgentTask({ prompt: turn.text, submission }, { cloudMode: true }));
  const fetch = vi.fn().mockResolvedValue(Response.json({ code: 'DRAFT_OWNER_MISMATCH' }, { status: 409 }));
  vi.stubGlobal('fetch', fetch);
  bind(user, workspace);
  save.resolve();
  await expect(request).rejects.toMatchObject({ status: 409 });
  const headers = new Headers(fetch.mock.calls[0][1].headers);
  expect([headers.get('x-studio-draft-user-id'), headers.get('x-studio-draft-workspace-id')]).toEqual(['first', 'shared']);
});

it('starts cold account hydration on click before a delayed send is dispatched', async () => {
  const { resetAccountSummaryCacheForTest } = await import('../motion/AccountSettings');
  resetAccountSummaryCacheForTest();
  const response = Promise.withResolvers<Response>();
  const read = vi.fn().mockReturnValue(response.promise);
  vi.stubGlobal('fetch', read);
  const draft = captureChatSubmission();
  await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  bind('second', 'shared');
  response.resolve(Response.json({ authenticated: true, user: { id: 'first' }, activeWorkspace: { id: 'shared' } }));
  expect((await chatHeaders(draft))['x-studio-draft-user-id']).toBe('first');
  expect((await chatHeaders(captureChatSubmission()))['x-studio-draft-user-id']).toBe('second');
});

it('keeps an unreadable submission pending without dispatching an untagged write', async () => {
  const { resetAccountSummaryCacheForTest } = await import('../motion/AccountSettings');
  resetAccountSummaryCacheForTest();
  const read = vi.fn().mockRejectedValue(new TypeError('Offline'));
  vi.stubGlobal('fetch', read);
  const draft = captureChatSubmission();
  await expect(startSuperAgentTurn('chat', turn, draft)).rejects.toThrow('Could not update account');
  expect(read).toHaveBeenCalledTimes(2);
  expect(read.mock.calls.every(([, init]) => !init?.method || init.method === 'GET')).toBe(true);
  bind('first', 'shared');
  read.mockResolvedValueOnce(Response.json({}));
  await startSuperAgentTurn('chat', turn, manualSubmission(draft) ?? captureChatSubmission());
  expect(read).toHaveBeenCalledTimes(3);
  expect(new Headers(read.mock.calls[2][1].headers).get('x-studio-draft-user-id')).toBe('first');
});

it.each(['two failed reads', 'an unreadable response', 'an incomplete workspace'])('accepts one fresh turn after %s and retires the draft on sign-out', async failure => {
  const { resetAccountSummaryCacheForTest } = await import('../motion/AccountSettings');
  resetAccountSummaryCacheForTest();
  await fixture(async store => {
    const service = new SuperAgentConversations(store, {
      resolveAgent: async () => '/fake/claude',
      runClaude: async ({ onEvent }) => { await onEvent({ type: 'result', subtype: 'success', result: 'Done' }); },
    });
    try {
      const chat = await service.create({ engine: 'claude' });
      const runtime = { origin: 'http://localhost', phase1: () => { throw new Error('Unexpected tool'); } };
      vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        if (init.method !== 'POST' && failure === 'an incomplete workspace') {
          return Response.json({ authenticated: true, user: { id: 'first' }, activeWorkspace: {} });
        }
        if (init.method !== 'POST') return failure === 'two failed reads'
          ? new Response(null, { status: 503 }) : new Response('<html>Offline</html>');
        const conversation = await service.start(chat.id, JSON.parse(String(init.body)), runtime);
        return Response.json({ conversation });
      });
      const draft = captureChatSubmission();
      await expect(startSuperAgentTurn(chat.id, turn, draft)).rejects.toThrow('Could not update account');
      if (failure === 'an incomplete workspace') setPrivateSwrIdentity({ userId: 'first', workspaceId: 'default' });
      expect(draft?.canRestoreDraft?.()).toBe('pending');
      bind('first', 'shared');
      setPrivateSwrIdentity({ userId: 'first', workspaceId: 'shared' });
      expect(expiredHandoff(draft)).toBe(false);
      expect((await service.get(chat.id)).messages).toHaveLength(0);
      await startSuperAgentTurn(chat.id, { ...turn, requestId: 'fresh' }, captureChatSubmission());
      await service.active.get(chat.id)?.done;
      expect((await service.get(chat.id)).turnCount).toBe(1);
      bindChatAccount(null);
      bind('first', 'shared');
      expect(expiredHandoff(draft)).toBe(true);
    } finally {
      await service.close();
    }
  });
});

it('keeps the partial user constraint even when the workspace cache has not caught up', async () => {
  const { resetAccountSummaryCacheForTest } = await import('../motion/AccountSettings');
  resetAccountSummaryCacheForTest();
  bind('first', 'shared');
  bind('second', '');
  vi.stubGlobal('fetch', async () => new Response('{'));
  const draft = captureChatSubmission()!;
  await expect(chatHeaders(draft)).rejects.toThrow('Could not update account');
  expect(draft.canRestoreDraft?.()).toBe('pending');
  bind('first', 'shared');
  setPrivateSwrIdentity({ userId: 'first', workspaceId: 'shared' });
  expect(draft.canRestoreDraft?.()).toBe(false);
});

it('accepts both waiting prompts once under the new user after an incomplete account switch', async () => {
  const { resetAccountSummaryCacheForTest } = await import('../motion/AccountSettings');
  resetAccountSummaryCacheForTest();
  bind('first', 'shared');
  setPrivateSwrIdentity({ userId: 'second', workspaceId: 'default' });
  bind('second', '');
  await fixture(async store => {
    const service = new SuperAgentConversations(store, {
      resolveAgent: async () => '/fake/claude',
      runClaude: async ({ onEvent }) => { await onEvent({ type: 'result', subtype: 'success', result: 'Done' }); },
    });
    try {
      const chat = await service.create({ engine: 'claude' });
      const runtime = { origin: 'http://localhost', phase1: () => { throw new Error('Unexpected tool'); } };
      const writes: string[] = [];
      vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
        if (init.method !== 'POST') return new Response(null, { status: 503 });
        const headers = new Headers(init.headers);
        writes.push(headers.get('x-studio-draft-user-id') + ':' + headers.get('x-studio-draft-workspace-id'));
        const conversation = await service.start(chat.id, JSON.parse(String(init.body)), runtime);
        return Response.json({ conversation });
      });
      const prompts = ['a'.repeat(4057), 'b'.repeat(3504)];
      for (const text of prompts) {
        const submission = captureChatSubmission();
        await expect(startSuperAgentTurn(chat.id, { text }, submission)).rejects.toThrow('Could not update account');
        waitForDraftOwner(chat.id, { text, submission });
      }
      expect(peekWaitingDraft(chat.id)).toBeUndefined();
      bind('second', 'team');
      setPrivateSwrIdentity({ userId: 'second', workspaceId: 'team' });
      expect(writes).toEqual([]);
      for (const requestId of ['one', 'two']) {
        const draft = peekWaitingDraft(chat.id)!;
        expect(peekWaitingDraft(chat.id)).toBe(draft);
        const { seed } = draft;
        await startSuperAgentTurn(chat.id, { text: seed.text, requestId }, captureChatSubmission());
        removeWaitingDraft(draft);
        await service.active.get(chat.id)?.done;
      }
      expect(peekWaitingDraft(chat.id)).toBeUndefined();
      expect(writes).toEqual(['second:team', 'second:team']);
      const saved = await service.get(chat.id);
      expect(saved.messages.filter(message => message.role === 'user').map(message => message.text)).toEqual(prompts);
      expect(saved.requestReceipts?.map(receipt => receipt.requestId)).toEqual(['one', 'two']);
    } finally {
      await service.close();
    }
  });
});

it.each([['second', 'shared'], ['first', 'other']])('keeps waiting retries private from %s/%s', (user, workspace) => {
  bind('first', 'shared');
  setPrivateSwrIdentity({ userId: 'first', workspaceId: 'shared' });
  waitForDraftOwner('home', { ...turn, submission: captureChatSubmission(), retryTurn: turn });
  expect(peekWaitingDraft('home')?.seed.retryTurn).toBe(turn);
  bind(user, workspace);
  setPrivateSwrIdentity({ userId: user, workspaceId: workspace });
  expect(peekWaitingDraft('home')).toBeUndefined();
});

it('rejects a cloud turn when a successful account response lacks an owner', async () => {
  const { resetAccountSummaryCacheForTest } = await import('../motion/AccountSettings');
  resetAccountSummaryCacheForTest();
  const read = vi.fn(async () => Response.json({}));
  vi.stubGlobal('fetch', read);
  await expect(startSuperAgentTurn('chat', turn, captureChatSubmission())).rejects.toThrow('Could not update account');
  expect(read).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledWith(expect.stringContaining('/account/summary'), expect.objectContaining({ method: 'GET' }));
});

it.each(['same', 'hydrated', 'already pending', 'saved then hydrated', 'account', 'workspace', 'sign-out', 'return', 'account return',
  'different user', 'during lookup', 'storage', 'other workspace first', 'hydrated then switched',
  'signed out elsewhere, then hydrated', 'hydrated, then signed out elsewhere'] as const)(
  'retries a missing workspace only on an explicit click with no known owner change (%s)', async change => {
    const { selectUploads, uploadBatch } = await import('./composerUploads');
    const { resetAccountSummaryCacheForTest } = await import('../motion/AccountSettings');
    resetAccountSummaryCacheForTest();
    // Publishing an identity changes the sign-out revision only when storage is available.
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      get length() { return values.size; },
      key: (index: number) => [...values.keys()][index] ?? null,
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, value); },
      removeItem: (key: string) => { values.delete(key); },
    });
    const files = ['one', 'two', 'three'].map(name => new File([name], name));
    const options = { id: 1, signal: new AbortController().signal, t: (key: string) => key, insert: vi.fn() };
    const writes: RequestInit[] = [];
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      if (init.method === 'POST') {
        writes.push(init);
        return Response.json({ attachment: { kind: 'file', id: 'one', title: 'one' } });
      }
      if (change === 'during lookup') bind('second', 'shared');
      const user = { id: change === 'different user' ? 'second' : 'first' };
      return Response.json({ authenticated: true, user, activeWorkspace: { id: 'shared' } });
    }).mockResolvedValueOnce(Response.json({ authenticated: true, user: { id: 'first' } }));
    vi.stubGlobal('fetch', fetch);
    if (change === 'saved then hydrated') setPrivateSwrIdentity({ userId: 'first', workspaceId: 'shared' });
    if (change === 'already pending') setPrivateSwrIdentity({ userId: 'first', workspaceId: 'default' });
    const entries = selectUploads({ files });
    const { failed } = await uploadBatch(entries, options);
    expect(failed).toHaveLength(3);
    // A page summary without a workspace publishes the default storage key.
    if (change === 'same' || change === 'storage') {
      setPrivateSwrIdentity({ userId: 'first', workspaceId: change === 'same' ? 'default' : 'other' });
    }
    if (change === 'account return') {
      bind('first', 'shared');
      bind('second', 'shared');
      bind('first', 'shared');
    }
    if (change === 'signed out elsewhere, then hydrated') localStorage.setItem(STUDIO_LOGOUT_REVISION, 'another-tab');
    if (change.includes('hydrated') || change === 'already pending' || change === 'other workspace first') {
      setPrivateSwrIdentity({ userId: 'first', workspaceId: change === 'other workspace first' ? 'other' : 'default' });
      setPrivateSwrIdentity({ userId: 'first', workspaceId: 'shared' });
      bind('first', 'shared');
      if (change === 'hydrated then switched') {
        setPrivateSwrIdentity({ userId: 'first', workspaceId: 'other' });
        setPrivateSwrIdentity({ userId: 'first', workspaceId: 'shared' });
      }
    }
    if (change === 'hydrated, then signed out elsewhere') localStorage.setItem(STUDIO_LOGOUT_REVISION, 'another-tab');
    if (change === 'sign-out') bindChatAccount(null);
    if (change === 'account' || change === 'workspace' || change === 'return') {
      bind('first', 'shared');
      bind(change === 'account' ? 'second' : 'first', change === 'account' ? 'shared' : 'other');
      if (change === 'return') bind('first', 'shared');
    }
    // Replaying the original entries without clicking Retry must not refresh the lookup.
    await uploadBatch(entries, options);
    expect(fetch).toHaveBeenCalledOnce();
    await uploadBatch(selectUploads({ retry: failed, targetKey: failed[1].key }), options);
    if (change === 'different user') {
      bind('first', 'shared');
      await uploadBatch(selectUploads({ retry: failed }), options);
    }
    const allowed = ['same', 'hydrated', 'already pending', 'saved then hydrated'].includes(change);
    expect(writes).toHaveLength(allowed ? 1 : 0);
    if (allowed) {
      expect(writes[0].body).toBe(files[1]);
      expect(new Headers(writes[0].headers).get('x-studio-draft-workspace-id')).toBe('shared');
    }
  },
);

it.each([['second', 'shared'], ['first', 'other'], [null, null]])(
  'never retries a confirmed upload under a replacement owner (%s/%s)', async (user, workspace) => {
    const { selectUploads, uploadBatch } = await import('./composerUploads');
    const options = { id: 1, signal: new AbortController().signal, t: (key: string) => key, insert: vi.fn() };
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({}, { status: 409 }));
    vi.stubGlobal('fetch', fetch);
    bind('first', 'shared');
    const { failed } = await uploadBatch(selectUploads({ files: [new File(['test'], 'one')] }), options);
    expect(failed).toHaveLength(1);
    if (user && workspace) bind(user, workspace);
    else bindChatAccount(null);
    fetch.mockClear();
    await uploadBatch(selectUploads({ retry: failed }), options);
    expect(fetch).toHaveBeenCalledTimes(user ? 1 : 0);
    for (const [, init] of fetch.mock.calls) {
      const headers = new Headers(init.headers);
      expect(headers.get('x-studio-draft-user-id')).toBe('first');
      expect(headers.get('x-studio-draft-workspace-id')).toBe('shared');
    }
  },
);

it('pins a file batch and its failed retries to the owner at selection', async () => {
  const { selectUploads, uploadBatch } = await import('./composerUploads');
  const { uploadSuperAgentFile } = await import('./superAgentClient');
  const owners: (string | null)[][] = [];
  const first = Promise.withResolvers<Response>();
  const ok = () => Response.json({ attachment: { kind: 'file', id: 'one', title: 'one' } });
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    owners.push([headers.get('x-studio-draft-user-id'), headers.get('x-studio-draft-workspace-id')]);
    if (owners.length === 1) return first.promise;
    return owners.length < 4 ? Response.json({ error: 'Account changed' }, { status: 409 }) : ok();
  });
  bind('first', 'shared');
  const files = ['one', 'two'].map(name => new File(['content'], name));
  const options = { id: 1, signal: new AbortController().signal, t: (key: string) => key, insert: vi.fn() };
  const batch = uploadBatch(selectUploads({ files }), options);
  await vi.waitFor(() => expect(owners).toHaveLength(1));
  bind('second', 'next');
  first.resolve(ok());
  const { failed } = await batch;
  expect(failed).toHaveLength(1);
  await uploadBatch(selectUploads({ retry: failed }), options);
  await uploadSuperAgentFile(files[0]!);
  expect(owners).toEqual([['first', 'shared'], ['first', 'shared'], ['first', 'shared'], ['second', 'next']]);
  expect(options.insert).toHaveBeenCalledOnce();
});

it.each(['chat', null])('pins annotation uploads before capture for %s', async chatId => {
  const { tryUploadSuperAgentAnnotationScreenshot } = await import('./superAgentClient');
  const captured = Promise.withResolvers<string>();
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ id: 'shot' }));
  vi.stubGlobal('fetch', fetch);
  bind('first', 'shared');
  const upload = tryUploadSuperAgentAnnotationScreenshot(chatId, () => captured.promise);
  bind('second', 'next');
  captured.resolve('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB');
  expect(await upload).toMatchObject({ id: 'shot' });
  const headers = new Headers(fetch.mock.calls[0]![1].headers);
  expect(headers.get('x-studio-draft-state')).toBe('owned');
  expect(headers.get('x-studio-draft-user-id')).toBe('first');
  expect(headers.get('x-studio-draft-workspace-id')).toBe('shared');
});

it.each(['personal-agent/turns?locale=en', 'personal-agent/sessions/chat/action?locale=en'])(
  'pins the click account for Odi writes to %s', async path => {
    const { gatewayRequest } = await import('../motion/gatewayClient');
    bind('first', 'shared');
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({}));
    vi.stubGlobal('fetch', fetch);
    const sending = gatewayRequest(path, 'POST', { text: 'Continue' }, { submission: captureChatSubmission() });
    bind('second', 'other');
    await sending;
    const headers = new Headers(fetch.mock.calls[0][1]?.headers);
    expect(headers.get('x-studio-draft-user-id')).toBe('first');
    expect(headers.get('x-studio-draft-workspace-id')).toBe('shared');
  },
);

it.each(['personal-agent/turns?locale=en', 'personal-agent/sessions/chat/action?locale=en'])(
  'holds Odi writes to %s while the click owner is being verified', async path => {
    const { gatewayRequest } = await import('../motion/gatewayClient');
    const { beginPrivateOwnerVerification, setPrivateSwrIdentity } = await import('../motion/swrCache');
    const fetch = vi.fn(async () => Response.json({}));
    vi.stubGlobal('fetch', fetch);
    bind('first', 'shared');
    setPrivateSwrIdentity({ userId: 'first', workspaceId: 'shared' });
    try {
      const sending = gatewayRequest(path, 'POST', {}, { submission: captureChatSubmission() });
      beginPrivateOwnerVerification();
      await expect(sending).rejects.toMatchObject({ name: 'AbortError' });
      await expect(gatewayRequest(path, 'POST', {})).rejects.toMatchObject({ name: 'AbortError' });
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      setPrivateSwrIdentity(null);
    }
  },
);

it.each(['design', 'tv'] as const)('keeps the %s companion owner even without an automatic turn', async mode => {
  bind('first', 'shared');
  queueSuperAgentHandoff({ mode, prompt: '', autoSend: false, initialArtifact: { id: 'project' } });
  bind('second', 'other');
  expect(await chatHeaders(consumeSuperAgentHandoff()!.submission)).toMatchObject({
    'x-studio-draft-user-id': 'first', 'x-studio-draft-workspace-id': 'shared',
  });
});

it.each([
  ['first', 'shared', true], ['first', 'default', true],
  ['second', 'shared', false], ['second', 'default', false], ['first', 'other', false],
] as const)('checks the saved scope %s:%s before generation and upload', async (userId, workspaceId, allowed) => {
  const { resetAccountSummaryCacheForTest } = await import('../motion/AccountSettings');
  const { assetRequest, uploadLibraryAsset } = await import('../motion/assetClient');
  resetAccountSummaryCacheForTest();
  setPrivateSwrIdentity({ userId, workspaceId });
  const writes: Headers[] = [];
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    if (init.method === 'GET') return Response.json({ authenticated: true, user: { id: 'first' }, activeWorkspace: { id: 'shared' } });
    writes.push(new Headers(init.headers));
    return Response.json({ applied: false }, { status: 409 });
  });
  const click = () => Promise.allSettled([
    assetRequest({ action: 'generate' }),
    uploadLibraryAsset(new File(['image'], 'image.png'), { submission: captureChatSubmission() }),
  ]);
  await click();
  if (!allowed) {
    expect(writes).toEqual([]);
    setPrivateSwrIdentity({ userId: 'first', workspaceId: 'shared' });
    bind('first', 'shared');
    await click();
  }
  expect(writes.map(h => [h.get('x-studio-draft-user-id'), h.get('x-studio-draft-workspace-id')]))
    .toEqual([['first', 'shared'], ['first', 'shared']]);
});

it('reports interrupted ownership checks as failures before requesting upload tickets', async () => {
  const { resetAccountSummaryCacheForTest } = await import('../motion/AccountSettings');
  const { uploadLibraryAsset } = await import('../motion/assetClient');
  const { uploadCloudProjectFile } = await import('../hooks/cloudProjectUpload');
  resetAccountSummaryCacheForTest();
  const fetch = vi.fn().mockRejectedValue(new TypeError('Offline'));
  vi.stubGlobal('fetch', fetch);
  const file = new File(['image'], 'image.png');
  const submission = captureChatSubmission();
  await expect(uploadCloudProjectFile({ file, submission, projectId: 'one', targetPath: file.name }))
    .resolves.toMatchObject({ status: 'failed' });
  await expect(uploadLibraryAsset(file, { submission })).rejects.toMatchObject({ outcome: 'rejected' });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch.mock.calls.every(([url]) => url.endsWith('/account/summary'))).toBe(true);
});

it('pins a library upload across ticket and confirmation without tagging the storage PUT', async () => {
  const { uploadLibraryAsset } = await import('../motion/assetClient');
  bind('first', 'shared');
  const submission = captureChatSubmission();
  const calls: Headers[] = [];
  vi.stubGlobal('XMLHttpRequest', undefined);
  vi.stubGlobal('fetch', vi.fn(async (input, init) => {
    calls.push(new Headers(init?.headers));
    if (String(input).endsWith('/tickets')) {
      bind('second', 'other');
      return Response.json({ uploadId: 'ticket', uploadUrl: 'https://storage.invalid/file', method: 'PUT' });
    }
    if (String(input).endsWith('/confirm')) return Response.json({ applied: false }, { status: 409 });
    return new Response(null);
  }));
  await expect(uploadLibraryAsset(new File(['image'], 'image.png', { type: 'image/png' }), { submission })).rejects.toThrow();
  expect(calls.map(headers => [headers.get('x-studio-draft-user-id'), headers.get('x-studio-draft-workspace-id')]))
    .toEqual([['first', 'shared'], [null, null], ['first', 'shared']]);
});

it('replays an accepted Game drawing only in its original workspace', async () => {
  const publish = (workspaceId: string) => {
    bind('first', workspaceId);
    setPrivateSwrIdentity({ userId: 'first', workspaceId });
  };
  await fixture(async store => {
    const service = new SuperAgentConversations(store, {
      resolveAgent: async () => '/fake/claude',
      runClaude: async ({ onEvent }) => { await onEvent({ type: 'result', subtype: 'success', result: 'Done' }); },
    });
    try {
      publish('shared');
      const chat = await service.create({ engine: 'claude' });
      const payload = {
        existingChatId: chat.id, mode: 'game' as const, autoSend: true, submission: captureChatSubmission(),
        prompt: 'Draw a new hero', attachments: [{ kind: 'game-project' as const, id: 'copy', title: 'My game' }],
      };
      const entry = { payload, ownerEpoch: getPrivateAccountLeaveEpoch(), initialIdentity: 'first:shared',
        queuedAt: Date.now(), id: 1, submissionId: 'drawing', scopeKey: 1, inFlight: true };
      const { turn } = buildAutoSendTurnPayload({
        payload, reuse: chat, existingChatId: chat.id, handoffAttachments: payload.attachments,
        selection: { engine: 'claude', reasoning: 'default' }, turnModel: 'default', permissionMode: 'auto',
      });
      const runtime = { origin: 'http://localhost', phase1: () => { throw new Error('Unexpected tool'); } };
      await service.start(chat.id, turn, runtime);
      await service.active.get(chat.id)?.done;
      publish('other');
      recoverRejectedHandoff(chat.id, entry, new TypeError('Response lost'), turn);
      expect(takeRejectedDraft(chat.id)).toBeUndefined();
      publish('shared');
      const draft = takeRejectedDraft(chat.id)!;
      expect(draft.retryTurn).toEqual(turn);
      await service.start(chat.id, draft.retryTurn!, runtime);
      await service.active.get(chat.id)?.done;
      expect((await service.get(chat.id)).turnCount).toBe(1);
    } finally {
      await service.close();
    }
  });
});

it.each([
  { endpoint: 'create', handoff: false, status: 503 },
  { endpoint: 'turn', handoff: false, status: 503 },
  { endpoint: 'create', handoff: true, status: 402 },
  { endpoint: 'create', handoff: false, status: 429 },
  { endpoint: 'turn', handoff: true, status: 409 },
  { endpoint: 'queue', handoff: false, status: 409 },
])('replays one accepted $endpoint after a lost response and a $status rejection', async ({ endpoint, handoff, status }) => {
  const publish = (workspaceId: string) => {
    bind('first', workspaceId);
    setPrivateSwrIdentity({ userId: 'first', workspaceId });
  };
  await fixture(async store => {
    const service = new SuperAgentConversations(store, {
      resolveAgent: async () => '/fake/claude',
      runClaude: async ({ onEvent }) => { await onEvent({ type: 'result', subtype: 'success', result: 'Done' }); },
    });
    try {
      publish('shared');
      const chat = endpoint === 'create' ? null : await service.create({ engine: 'claude' });
      const route = chat?.id ?? 'home';
      const submission = captureChatSubmission();
      const payload = { prompt: turn.text, title: 'Brief', submission, existingChatId: chat?.id };
      const input = handoff ? buildAutoSendTurnPayload({
        payload, reuse: chat, existingChatId: chat?.id, handoffAttachments: [],
        selection: { engine: 'claude', reasoning: 'default' }, turnModel: 'default', permissionMode: 'auto',
      }).turn : turn;
      const runtime = { origin: 'http://localhost', phase1: () => { throw new Error('Unexpected tool'); } };
      let attempts = 0;
      let acceptedId: string | undefined;
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        if (++attempts === 2) return Response.json({}, { status });
        const body = JSON.parse(String(init.body));
        const conversation = chat
          ? await service.start(chat.id, url.endsWith('/queue') ? { ...body, followUpBehavior: 'queue' } : body, runtime)
          : await service.createAndStart(body, body.turn, runtime);
        await service.active.get(conversation.id)?.done;
        if (attempts === 1) {
          acceptedId = conversation.id;
          throw new TypeError('Response lost');
        }
        return Response.json({ conversation, turnStarted: true });
      });
      const send = (body: typeof input, owner?: ChatSubmission) => chat
        ? (endpoint === 'queue' ? enqueueSuperAgentMessage : startSuperAgentTurn)(chat.id, body, owner)
        : createSuperAgentChat({ engine: 'claude', requestId: body.requestId, turn: body, title: payload.title }, owner);
      const lost = await send(input, submission).catch(error => error);
      expect(lost).toBeInstanceOf(TypeError);
      const saved = turnToRetry(lost, submission, input)!;
      const rejected = await send(saved, submission).catch(error => error);
      expect(rejected).toMatchObject({ status });
      const retryTurn = turnToRetry(rejected, submission, input, saved);
      const seed = { text: input.text, submission, retryTurn, requestId: retryTurn?.requestId };
      if (status === 503) {
        waitForDraftOwner(route, seed);
      } else {
        publish('other');
        holdRejectedDraft(route, seed);
        expect(takeRejectedDraft(route)).toBeUndefined();
        publish('shared');
      }
      const draft = status === 503 ? peekWaitingDraft(route)!.seed : takeRejectedDraft(route)!;
      expect(draft.requestId).toBe(input.requestId);
      const { conversation } = await send(draft.retryTurn!, draft.submission);
      expect(conversation.id).toBe(acceptedId);
      const result = await service.get(conversation.id);
      expect(result.turnCount).toBe(1);
      expect(result.requestReceipts?.map(receipt => receipt.requestId)).toEqual([input.requestId]);
    } finally {
      await service.close();
    }
  });
});

it.each([['after', turn], ['before', undefined]] as const)(
  'keeps the request ID only for a send interrupted %s dispatch', async (when, retry) => {
    bind('first', 'shared');
    const submission = captureChatSubmission()!;
    vi.stubGlobal('fetch', vi.fn(async () => { throw new DOMException('Interrupted', 'AbortError'); }));
    if (when === 'before') submission.canDispatch = () => false;
    const error = await startSuperAgentTurn('chat', turn, submission).catch(error => error);
    expect(error).toMatchObject({ name: 'AbortError' });
    expect(fetch).toHaveBeenCalledTimes(when === 'after' ? 1 : 0);
    expect(turnToRetry(error, submission, turn)).toEqual(retry);
  },
);

it('strips the saved turn and all request IDs when moving a retry to a verified workspace', () => {
  const draft = draftForNewWorkspace({
    text: turn.text, requestId: turn.requestId, gameBriefRequestId: 'brief', retryTurn: turn,
    retryQueue: true, retryCreate: { title: 'Original' },
  });
  expect(draft).toEqual({ text: turn.text });
});

it('moves a rejected handoff to a verified workspace without its original request ID', () => {
  bind('first', 'shared');
  setPrivateSwrIdentity({ userId: 'first', workspaceId: 'shared' });
  const payload = { prompt: turn.text, requestId: turn.requestId, submission: captureChatSubmission() };
  const entry = { payload, ownerEpoch: getPrivateAccountLeaveEpoch(), initialIdentity: 'first:shared',
    queuedAt: Date.now(), id: 1, submissionId: 'brief', scopeKey: 1, inFlight: true };
  bind('first', 'other');
  setPrivateSwrIdentity({ userId: 'first', workspaceId: 'other' });
  const current = { user: 'first', workspace: 'other' };
  const draft = recoverRejectedHandoff('home', entry, { status: 409, code: 'DRAFT_WORKSPACE_MISMATCH', current }, turn);
  expect(draft).toMatchObject({ text: turn.text, submission: { binding: { owner: current } } });
  expect(draft).not.toHaveProperty('retryTurn');
  expect(draft).not.toMatchObject({ requestId: turn.requestId });
});

it.each([402, 429, 409])('holds a first handoff rejected with %i as an ordinary draft', status => {
  bind('first', 'shared');
  setPrivateSwrIdentity({ userId: 'first', workspaceId: 'shared' });
  const payload = { prompt: turn.text, submission: captureChatSubmission() };
  const entry = { payload, ownerEpoch: getPrivateAccountLeaveEpoch(), initialIdentity: 'first:shared',
    queuedAt: Date.now(), id: 1, submissionId: 'brief', scopeKey: 1, inFlight: true };
  bind('second', 'shared');
  setPrivateSwrIdentity({ userId: 'second', workspaceId: 'shared' });
  recoverRejectedHandoff('home', entry, { status, code: status === 409 ? 'DRAFT_OWNER_MISMATCH' : undefined }, turn);
  expect(takeRejectedDraft('home')).toBeUndefined();
  bind('first', 'shared');
  setPrivateSwrIdentity({ userId: 'first', workspaceId: 'shared' });
  const draft = takeRejectedDraft('home')!;
  expect(draft.text).toBe(turn.text);
  expect(draft.retryTurn).toBeUndefined();
  expect(draft.requestId).toBeUndefined();
});
