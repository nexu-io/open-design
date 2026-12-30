import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import type { PilotClient } from '@powerformer-internal/pilot-sdk';
import type { SuperAgentChat } from '../../../shared/super-agent.ts';
import { canonicalV2TurnId } from '../../../tracking/v2/contract.ts';
import { createPilotClient } from './client.ts';
import { pilotInputRequestId, pilotTurnIdentity, runPilotTurn, type PilotSession, type PilotTurnDeps } from './run.ts';

test('Pilot grant IDs take precedence for observation without changing MCP token ownership', () => {
  const store = { workspaceId: randomUUID(), userId: randomUUID() };
  const directory = `/data/ws/${store.workspaceId}/u/${store.userId}`;
  const grant = { workspace: 'pilot-workspace', actor: 'pilot-user' };
  const owner = { workspaceId: grant.workspace, userId: grant.actor };
  const issuer = { issue: async () => { throw new Error('Unexpected issue'); }, revoke: async () => {} };
  assert.deepEqual(pilotTurnIdentity(directory, '/data', grant, issuer), { owner, hasAmrGrant: true, turnToken: { ...store, issuer } });
  assert.deepEqual(pilotTurnIdentity(directory, '/data'), { owner: store });
  assert.deepEqual(pilotTurnIdentity('/local', undefined, grant, issuer), { owner, hasAmrGrant: true });
  assert.equal(pilotTurnIdentity('/data/ws/invalid/u/user', '/data', undefined, issuer).turnToken, undefined);
});

test('The installed Pilot SDK preserves verified routing for ordinary and controlled inputs', async t => {
  const client = createPilotClient({ PILOT_URLS: 'http://127.0.0.1:1', PILOT_TICKET: 'test' });
  assert.ok(client);
  const observationContext = { chatId: 'chat', workId: 'work', turnId: 'turn', userId: 'user', workspaceId: 'ws' };
  const requests: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    assert.equal(body.mediaProduct, undefined);
    requests.push([body.requestId, body.observationContext, body.mediaPolicy]);
    return Response.json({ commandId: 'command', requestId: body.requestId });
  });
  const ordinary = { observationContext, mediaProduct: 'design', mediaPolicy: { version: 1, mode: 'auto' } } as const;
  const controlled = {
    observationContext, mediaProduct: 'game',
    mediaPolicy: { version: 1, mode: 'ask', failFastOnApproval: false, approvalTimeoutMs: 300_000 },
  } as const;
  const unbound = { observationContext, mediaPolicy: { version: 1, mode: 'forbid', mediaProduct: 'design' } } as const;
  await client.sendInput('session', 'Hello', 'ordinary', ordinary).execute();
  await client.sendControlledInput('session', 'Hello', 'controlled', controlled).execute();
  await client.sendInput('session', 'Hello', 'unbound', unbound).execute();
  assert.deepEqual(requests, [
    ['ordinary', observationContext, { version: 1, mode: 'auto', mediaProduct: 'design' }],
    ['controlled', observationContext, { ...controlled.mediaPolicy, mediaProduct: 'game' }],
    ['unbound', observationContext, { version: 1, mode: 'forbid' }],
  ]);
});

type Send = {
  sessionId: string;
  requestId: string;
  controlled: boolean;
  options: { mediaProduct?: string; observationContext?: unknown; mediaPolicy: { mode: string } };
};

function fixture(id = 'chat-one', failures: string[] = []) {
  const chat: SuperAgentChat = {
    id, engine: 'pilot', title: 'Example', permissionMode: 'on-request', state: 'running',
    messages: [], artifacts: [], approvals: [], createdAt: 0, updatedAt: 0,
  };
  const session: PilotSession = { sessionId: 'initial', fresh: false, projects: [] };
  const sends: Send[] = [];
  const send = (controlled: boolean) =>
    (sessionId: string, _text: string, requestId: string, options: Send['options']) => ({
      requestId,
      async execute() {
        sends.push({ sessionId, requestId, controlled, options });
        const code = failures.shift();
        if (code) throw Object.assign(new Error(code), { code });
        return { commandId: 'command' };
      },
    });
  const client = {
    sendInput: send(false),
    sendControlledInput: send(true),
    cancel: () => ({ execute: async () => { throw Object.assign(new Error('missing'), { code: 'not_found' }); } }),
    readHistory: async () => ({ items: [], next: null }),
    waitForInput: async (_id: string, requestId: string) => ({ requestId, state: 'completed', finalCursor: 'end' }),
  } as unknown as PilotClient;
  const deps: PilotTurnDeps = {
    sessions: {
      createPilotClient: () => client,
      ensureSession: async () => session,
      rebuildSession: async () => ({ ...session, sessionId: 'rebuilt', fresh: true }),
      sessionSummary: async () => '',
      mountAttachments: async () => {},
    },
    persist: async () => {},
    signal: AbortSignal.timeout(5000),
    readGame: async () => { throw new Error('Unexpected game'); },
  };
  return { chat, session, sends, deps };
}

for (const controlled of [false, true]) {
  test(`Pilot ${controlled ? 'controlled' : 'ordinary'} inputs follow the authorized project and user per turn`, async () => {
    const { chat, session, deps, sends } = fixture();
    const owner = { workspaceId: randomUUID(), userId: randomUUID() };
    deps.turnToken = {
      ...owner,
      issuer: { issue: async () => { throw new Error('No MCP token'); }, revoke: async () => {} },
    };
    for (const workId of ['design-a', 'design-b']) {
      const requestId = workId.repeat(18);
      const turnUserMessageId = randomUUID();
      chat.messages.push({
        id: turnUserMessageId, role: 'user', text: 'Make it blue', createdAt: 1,
        attachments: [{ kind: 'design-project', id: workId, title: 'Project' }],
      } as SuperAgentChat['messages'][number]);
      session.projects.push({ studio: 'design', projectId: workId, shelfProjectId: 'private-mount', access: 'rw', addedAt: 1 });
      const input = {
        requestId, text: 'Make it blue', mediaPolicy: { version: 1, mode: 'ask' },
        ...(controlled ? { approvalUiEnabled: true as const } : {}),
        observationContext: { chatId: 'spoofed', userId: 'spoofed', workId: 'spoofed' },
      } as const;
      const result = await runPilotTurn({ chat, turnUserMessageId }, input, deps);
      assert.equal(result.state, 'idle');
      const sent = sends.at(-1)!;
      assert.equal(sent.controlled, controlled);
      assert.equal(sent.options.mediaPolicy.mode, 'ask');
      assert.deepEqual(sent.options.observationContext, {
        ...owner, chatId: chat.id, workId, turnId: canonicalV2TurnId(pilotInputRequestId(chat.id, requestId)),
      });
    }
    assert.equal(sends.length, 2);
  });
}

test('A missing owner and unmounted attachment supply no IDs, with an existing message as fallback', async () => {
  const { chat, sends, deps } = fixture('other-chat');
  const turnUserMessageId = randomUUID();
  chat.messages.push({
    id: turnUserMessageId, role: 'user', text: 'Hello', createdAt: 1,
    attachments: [{ kind: 'motion-project', id: 'unmounted', title: 'Untrusted' }],
  } as SuperAgentChat['messages'][number]);
  await runPilotTurn({ chat, turnUserMessageId }, { requestId: 'invalid id', text: 'Hello' }, deps);
  assert.deepEqual(sends[0].options.observationContext, { chatId: chat.id, turnId: turnUserMessageId });
});

test('A retry, session rebuild and policy replacement preserve the initial business turn', async () => {
  const { chat, sends, deps, session } = fixture('chat-two', ['result_uncertain', 'not_found']);
  let tightened = false;
  deps.resolveMediaPolicy = async () => ({ version: 1, mode: tightened ? 'forbid' : 'auto' });
  deps.sessions.rebuildSession = async () => {
    tightened = true;
    session.sessionId = 'rebuilt';
    return session;
  };
  const input = { requestId: 'original', text: 'Continue', mediaPolicy: { version: 1, mode: 'auto' } } as const;
  const outcome = await runPilotTurn({ chat }, input, deps);
  assert.equal(outcome.state, 'idle');
  assert.deepEqual(sends.map(s => s.sessionId), ['initial', 'initial', 'rebuilt']);
  assert.deepEqual(sends.map(s => s.options.mediaPolicy.mode), ['auto', 'auto', 'forbid']);
  assert.equal(sends[0].requestId, sends[1].requestId);
  assert.notEqual(sends[1].requestId, sends[2].requestId);
  for (const sent of sends) {
    assert.deepEqual(sent.options.observationContext, { chatId: chat.id, turnId: 'og-turn:chat-two:original' });
  }
});

test('Concurrent chats use the Pilot principal, even if the MCP store has a different owner', async () => {
  await Promise.all(['shared-chat', 'shared-chat', 'other-chat'].map(async chatId => {
    const { chat, sends, deps } = fixture(chatId);
    const owner = { workspaceId: randomUUID(), userId: randomUUID() };
    deps.owner = owner;
    deps.turnToken = {
      workspaceId: randomUUID(), userId: randomUUID(),
      issuer: { issue: async () => { throw new Error('No token'); }, revoke: async () => {} },
    };
    await runPilotTurn({ chat }, { requestId: 'turn', text: 'Run' }, deps);
    assert.deepEqual(sends[0].options.observationContext, { ...owner, chatId, turnId: pilotInputRequestId(chatId, 'turn') });
  }));
});

test('Authorization failure during session resolution prevents both sends', async () => {
  const { chat, sends, deps } = fixture();
  deps.sessions.ensureSession = async () => { throw Object.assign(new Error('Denied'), { code: 'no_workspace_access' }); };
  for (const approvalUiEnabled of [true, undefined] as const) {
    const result = await runPilotTurn({ chat }, {
      requestId: 'blocked', text: 'Blocked', approvalUiEnabled, mediaPolicy: { version: 1, mode: 'ask' },
    }, deps);
    assert.equal(result.state, 'failed');
  }
  assert.equal(sends.length, 0);
});

for (const controlled of [true, false]) {
  test('Pilot binds only a verified media target across products in one workspace, controlled=' + controlled, async () => {
    const { chat, sends, deps, session } = fixture();
    deps.owner = { workspaceId: 'workspace', userId: 'actor' };
    deps.hasAmrGrant = true;
    for (const studio of ['game', 'design'] as const) {
      const record = { studio, projectId: studio, shelfProjectId: 'shelf-' + studio, access: 'rw' as const, addedAt: 1 };
      session.projects.push(record);
      session.mediaTarget = { ...record };
      chat.messages.push({
        id: studio, role: 'user', text: 'Make a cover', createdAt: 1,
        attachments: [{ kind: studio === 'game' ? 'game-project' : 'design-project', id: studio, title: studio }],
      });
      const input = {
        requestId: studio, text: 'Make a cover', mediaPolicy: { version: 1, mode: 'ask' },
        mediaProduct: 'forged', observationContext: { userId: 'forged' },
        ...(controlled ? { approvalUiEnabled: true as const } : {}),
      } as const;
      assert.equal((await runPilotTurn({ chat, turnUserMessageId: studio }, input, deps)).state, 'idle');
      const sent = sends.at(-1)!;
      assert.equal(sent.controlled, controlled);
      assert.equal(sent.options.mediaProduct, studio);
      assert.deepEqual(sent.options.observationContext, {
        ...deps.owner, chatId: chat.id, workId: studio, turnId: pilotInputRequestId(chat.id, studio),
      });
    }
  });
}

test('A local owner, missing target, or legacy retry cannot enable SDK routing', async () => {
  for (const scenario of ['local', 'missing', 'legacy', 'changed'] as const) {
    const { chat, session, deps, sends } = fixture();
    deps.owner = { workspaceId: 'workspace', userId: 'actor' };
    deps.hasAmrGrant = scenario !== 'local';
    const target = { studio: 'design' as const, projectId: 'd1', shelfProjectId: 's1', access: 'rw' as const, addedAt: 0 };
    session.projects.push(target);
    if (scenario !== 'missing') session.mediaTarget = target;
    chat.activeArtifactId = 'd';
    chat.artifacts.push({ id: 'd', title: 'Design', kind: 'design-project', projectId: 'd1', createdAt: 1, updatedAt: 1 });
    const input = { requestId: 'again', text: 'Video', mediaPolicy: { version: 1, mode: 'auto' }, mediaProduct: 'design' } as const;
    if (scenario === 'legacy' || scenario === 'changed') {
      chat.remote = { activeInput: {
        requestId: pilotInputRequestId(chat.id, input.requestId), sessionId: session.sessionId, startedAt: 1,
        mediaPolicy: input.mediaPolicy, ...(scenario === 'changed' ? { mediaProduct: 'game' as const } : {}),
      } };
    }
    const result = await runPilotTurn({ chat }, input, deps);
    if (scenario === 'changed') {
      assert.equal(result.state, 'failed');
      assert.equal(sends.length, 0);
    } else {
      assert.equal(result.state, 'idle');
      assert.equal(sends[0].options.mediaProduct, undefined);
    }
  }
});

test('Rebuilt sessions cannot silently change the admitted product', async () => {
  const { chat, session, sends, deps } = fixture('rebuild', ['not_found']);
  deps.owner = { workspaceId: 'workspace', userId: 'actor' };
  deps.hasAmrGrant = true;
  chat.activeArtifactId = 'd';
  chat.artifacts.push({ id: 'd', title: 'Design', kind: 'design-project', projectId: 'd1', createdAt: 1, updatedAt: 1 });
  session.mediaTarget = { studio: 'design', projectId: 'd1', shelfProjectId: 's1', access: 'rw', addedAt: 0 };
  session.projects.push(session.mediaTarget);
  deps.sessions.rebuildSession = async () => ({ ...session, sessionId: 'new', mediaTarget: undefined });
  assert.equal((await runPilotTurn({ chat }, { requestId: 'attempt', text: 'Generate' }, deps)).state, 'failed');
  assert.deepEqual(sends.map(s => s.options.mediaProduct), ['design']);
});
