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
  assert.deepEqual(pilotTurnIdentity(directory, '/data', grant, issuer), { owner, turnToken: { ...store, issuer } });
  assert.deepEqual(pilotTurnIdentity(directory, '/data'), { owner: store });
  assert.deepEqual(pilotTurnIdentity('/local', undefined, grant, issuer), { owner });
  assert.equal(pilotTurnIdentity('/data/ws/invalid/u/user', '/data', undefined, issuer).turnToken, undefined);
});

test('The installed Pilot SDK serializes observation IDs for ordinary and controlled inputs', async t => {
  const client = createPilotClient({ PILOT_URLS: 'http://127.0.0.1:1', PILOT_TICKET: 'test' });
  assert.ok(client);
  const observationContext = { chatId: 'chat', workId: 'work', turnId: 'turn', userId: 'user', workspaceId: 'ws' };
  const requests: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    requests.push([body.requestId, body.observationContext]);
    return Response.json({ commandId: 'command', requestId: body.requestId });
  });
  await client.sendInput('session', 'Hello', 'ordinary', { observationContext }).execute();
  await client.sendControlledInput('session', 'Hello', 'controlled', {
    observationContext,
    mediaPolicy: { version: 1, mode: 'ask', failFastOnApproval: false, approvalTimeoutMs: 300_000 },
  }).execute();
  assert.deepEqual(requests, [['ordinary', observationContext], ['controlled', observationContext]]);
});

type Send = {
  sessionId: string;
  requestId: string;
  controlled: boolean;
  options: { observationContext?: unknown; mediaPolicy: { mode: string } };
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
