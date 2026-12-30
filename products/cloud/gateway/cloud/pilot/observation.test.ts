import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import type { PilotClient } from '@powerformer-internal/pilot-sdk';
import type { SuperAgentChat } from '../../../shared/super-agent.ts';
import { canonicalV2TurnId } from '../../../tracking/v2/contract.ts';
import { sha256FromShelfEtag, shelfAttachmentStore } from '../shelf/attachments.ts';
import { classifyObservedAttachmentCategory, preparePilotAttachments } from './attachments.ts';
import { createPilotClient, type ObservedUserAttachment } from './client.ts';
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

test('preparePilotAttachments collects only user-uploaded files with persistent shelf refs across all categories (OPEND-7933)', async () => {
  const shaImage = createHash('sha256').update('img-bytes').digest('hex');
  const shaZip = createHash('sha256').update('zip-bytes').digest('hex');
  const uploads = new Map([
    ['u-img', { name: 'hero.png', relativePath: 'refs/hero.png', mimeType: 'image/png', sizeBytes: 100, sha256: shaImage, shelf: { projectId: 'proj-uploads', path: 'u-img/refs/hero.png' } }],
    ['u-vid', { name: 'clip.mp4', relativePath: 'clip.mp4', mimeType: 'video/mp4', sizeBytes: 200, shelf: { projectId: 'proj-uploads', path: 'u-vid/clip.mp4' } }],
    ['u-aud', { name: 'bgm.mp3', relativePath: 'bgm.mp3', mimeType: 'audio/mpeg', sizeBytes: 300, shelf: { projectId: 'proj-uploads', path: 'u-aud/bgm.mp3' } }],
    ['u-doc', { name: 'spec.pdf', relativePath: 'spec.pdf', mimeType: 'application/pdf', sizeBytes: 400, shelf: { projectId: 'proj-uploads', path: 'u-doc/spec.pdf' } }],
    ['u-zip', { name: 'bundle.zip', relativePath: 'bundle.zip', mimeType: 'application/octet-stream', sizeBytes: 500, sha256: shaZip, shelf: { projectId: 'proj-uploads', path: 'u-zip/bundle.zip' } }],
    ['u-bin', { name: 'raw.dat', relativePath: 'raw.dat', mimeType: 'application/octet-stream', sizeBytes: 600, shelf: { projectId: 'proj-uploads', path: 'u-bin/raw.dat' } }],
    ['u-special', { name: 'banner #1?100%\x7f.png', relativePath: 'banner #1?100%.png', mimeType: 'image/png; charset=utf-8', sizeBytes: 700, shelf: { projectId: 'proj-uploads', path: 'u-special/banner #1?100%.png' } }],
    ['u-bad-proj', { name: 'escape.png', relativePath: 'escape.png', mimeType: 'image/png', sizeBytes: 800, shelf: { projectId: '..', path: 'u-bad-proj/escape.png' } }],
    ['u-bad-bslash', { name: 'win\\file.png', relativePath: 'win\\file.png', mimeType: 'image/png', sizeBytes: 801, shelf: { projectId: 'proj-uploads', path: 'u-bad-bslash/win\\file.png' } }],
    ['u-bad-long', { name: 'long.png', relativePath: 'long.png', mimeType: 'image/png', sizeBytes: 802, shelf: { projectId: 'proj-uploads', path: `u-bad-long/${'x'.repeat(385)}.png` } }],
  ]);

  const prepared = await preparePilotAttachments([
    { id: 'u-img', kind: 'file', title: 'refs/hero.png', rootKey: 'upload', filePath: 'refs/hero.png' },
    { id: 'u-vid', kind: 'file', title: 'clip.mp4', rootKey: 'upload', filePath: 'clip.mp4' },
    { id: 'u-aud', kind: 'file', title: 'bgm.mp3', rootKey: 'upload', filePath: 'bgm.mp3' },
    { id: 'u-doc', kind: 'file', title: 'spec.pdf', rootKey: 'upload', filePath: 'spec.pdf' },
    { id: 'u-zip', kind: 'file', title: 'bundle.zip', rootKey: 'upload', filePath: 'bundle.zip' },
    { id: 'u-bin', kind: 'file', title: 'raw.dat', rootKey: 'upload', filePath: 'raw.dat' },
    { id: 'u-special', kind: 'file', title: 'banner #1?100%.png', rootKey: 'upload', filePath: 'banner #1?100%.png' },
    { id: 'u-bad-proj', kind: 'file', title: 'escape.png', rootKey: 'upload', filePath: 'escape.png' },
    { id: 'u-bad-bslash', kind: 'file', title: 'win\\file.png', rootKey: 'upload', filePath: 'win\\file.png' },
    { id: 'u-bad-long', kind: 'file', title: 'long.png', rootKey: 'upload', filePath: 'long.png' },
    // Non-upload attachments must be excluded from user original upload telemetry:
    { id: 'gen-file', kind: 'file', title: 'index.html', rootKey: 'game:game-1', filePath: 'index.html' },
    { id: 'lib-1', kind: 'asset', title: 'generated.png', versionId: 'v-1' },
    { id: 'ann-1', kind: 'browser-annotation', title: 'Preview note', annotation: { mode: 'point', comment: 'Fix button', screenshotUrl: '/motion-api/super-agent/annotations/shot-1' } as never },
  ], {
    upload: async id => uploads.get(id) ?? null,
    screenshot: async () => ({ shelf: { projectId: 'proj-uploads', path: 'shot-1/shot-1.png' }, sizeBytes: 50 }),
    hasGame: async () => true,
    libraryVersion: async () => ({
      filename: 'generated.png',
      mimeType: 'image/png',
      sizeBytes: 99,
      shelf: { projectId: 'proj-lib', path: 'generated.png', revision: '1' },
    }),
    copyToGame: async () => {},
  });

  assert.ok(prepared);
  assert.deepEqual(prepared.observedUploads, [
    { id: 'u-img', name: 'hero.png', mimeType: 'image/png', category: 'image', sizeBytes: 100, sha256: shaImage, storageRef: 'shelf://proj-uploads/u-img/refs/hero.png' },
    { id: 'u-vid', name: 'clip.mp4', mimeType: 'video/mp4', category: 'video', sizeBytes: 200, storageRef: 'shelf://proj-uploads/u-vid/clip.mp4' },
    { id: 'u-aud', name: 'bgm.mp3', mimeType: 'audio/mpeg', category: 'audio', sizeBytes: 300, storageRef: 'shelf://proj-uploads/u-aud/bgm.mp3' },
    { id: 'u-doc', name: 'spec.pdf', mimeType: 'application/pdf', category: 'document', sizeBytes: 400, storageRef: 'shelf://proj-uploads/u-doc/spec.pdf' },
    { id: 'u-zip', name: 'bundle.zip', mimeType: 'application/octet-stream', category: 'archive', sizeBytes: 500, sha256: shaZip, storageRef: 'shelf://proj-uploads/u-zip/bundle.zip' },
    { id: 'u-bin', name: 'raw.dat', mimeType: 'application/octet-stream', category: 'other', sizeBytes: 600, storageRef: 'shelf://proj-uploads/u-bin/raw.dat' },
    { id: 'u-special', name: 'banner #1?100%.png', mimeType: 'image/png', category: 'image', sizeBytes: 700, storageRef: 'shelf://proj-uploads/u-special/banner %231%3F100%25.png' },
  ]);
  assert.equal(classifyObservedAttachmentCategory('text/markdown', 'notes.md'), 'document');
  assert.equal(classifyObservedAttachmentCategory('application/zip', 'archive'), 'archive');
});

test('shelfAttachmentStore.find exposes Shelf SHA-256 ETag fallback for pre-existing uploads (OPEND-7933)', async () => {
  const digest = 'f'.repeat(64);
  const store = shelfAttachmentStore({
    workspaceKey: 'ws-1',
    client: {
      createProject: async () => ({ projectId: 'proj-att' }),
      stat: async () => ({ path: 'u-1/ref.png', size: 123, etag: `"sha256:${digest}"` }),
    } as never,
  });
  const found = await store.find({ kind: 'upload', id: 'u-1', name: 'ref.png', relativePath: 'ref.png' });
  assert.deepEqual(found, { projectId: 'proj-att', path: 'u-1/ref.png', size: 123, etag: `"sha256:${digest}"` });
  assert.equal(sha256FromShelfEtag(found?.etag), digest);
  assert.equal(sha256FromShelfEtag('"md5:1234"'), undefined);
});

test('runPilotTurn records only newly uploaded attachments per turn across 3 turns and degrades silently on telemetry error (OPEND-7933)', async () => {
  const { chat, sends, deps } = fixture('chat-7933');
  const owner = { workspaceId: randomUUID(), userId: randomUUID() };
  deps.owner = owner;
  const warnings: Array<{ message: string; detail?: Record<string, unknown> }> = [];
  deps.log = (message, detail) => warnings.push({ message, detail });

  const attA: ObservedUserAttachment = {
    id: 'up-a', name: 'a.png', mimeType: 'image/png', category: 'image',
    sizeBytes: 101, sha256: 'a'.repeat(64), storageRef: 'shelf://proj-ws/up-a/a.png',
  };
  const attB: ObservedUserAttachment = {
    id: 'up-b', name: 'b.mp4', mimeType: 'video/mp4', category: 'video',
    sizeBytes: 202, sha256: 'b'.repeat(64), storageRef: 'shelf://proj-ws/up-b/b.mp4',
  };
  const attC: ObservedUserAttachment = {
    id: 'up-c', name: 'c.zip', mimeType: 'application/zip', category: 'archive',
    sizeBytes: 303, sha256: 'c'.repeat(64), storageRef: 'shelf://proj-ws/up-c/c.zip',
  };

  // Turn 1: uploads A
  const msg1Id = randomUUID();
  chat.messages.push({
    id: msg1Id, role: 'user', text: 'Round 1 with A', createdAt: 1,
    attachments: [{ id: 'up-a', kind: 'file', title: 'a.png', rootKey: 'upload' }],
  } as SuperAgentChat['messages'][number]);
  deps.attachments = {
    hasFiles: true,
    observedUploads: [attA],
    conversationProject: async () => 'conv-att',
    handOver: async () => ({ text: '', attachments: [] }),
  };
  assert.equal((await runPilotTurn({ chat, turnUserMessageId: msg1Id }, { requestId: 'r1', text: 'Round 1 with A' }, deps)).state, 'idle');

  // Turn 2: text-only follow-up (no attachments; A must not bleed over)
  const msg2Id = randomUUID();
  chat.messages.push({ id: msg2Id, role: 'user', text: 'Round 2 text only', createdAt: 2 } as SuperAgentChat['messages'][number]);
  deps.attachments = undefined;
  assert.equal((await runPilotTurn({ chat, turnUserMessageId: msg2Id }, { requestId: 'r2', text: 'Round 2 text only' }, deps)).state, 'idle');

  // Turn 3: uploads B and C (even if historical A were somehow listed, priorTurnUploadIds excludes A)
  const msg3Id = randomUUID();
  chat.messages.push({
    id: msg3Id, role: 'user', text: 'Round 3 with B and C', createdAt: 3,
    attachments: [
      { id: 'up-b', kind: 'file', title: 'b.mp4', rootKey: 'upload' },
      { id: 'up-c', kind: 'file', title: 'c.zip', rootKey: 'upload' },
    ],
  } as SuperAgentChat['messages'][number]);
  deps.attachments = {
    hasFiles: true,
    observedUploads: [attA, attB, attC],
    conversationProject: async () => 'conv-att',
    handOver: async () => ({ text: '', attachments: [] }),
  };
  assert.equal((await runPilotTurn({ chat, turnUserMessageId: msg3Id }, { requestId: 'r3', text: 'Round 3 with B and C' }, deps)).state, 'idle');

  // Turn 4: telemetry getter throws — must degrade silently, log warning, and complete turn
  const msg4Id = randomUUID();
  chat.messages.push({ id: msg4Id, role: 'user', text: 'Round 4 resilient', createdAt: 4 } as SuperAgentChat['messages'][number]);
  deps.attachments = {
    hasFiles: false,
    get observedUploads(): readonly ObservedUserAttachment[] {
      throw new Error('telemetry boom');
    },
    conversationProject: async () => 'conv-att',
    handOver: async () => ({ text: '', attachments: [] }),
  };
  assert.equal((await runPilotTurn({ chat, turnUserMessageId: msg4Id }, { requestId: 'r4', text: 'Round 4 resilient' }, deps)).state, 'idle');

  assert.equal(sends.length, 4);
  assert.deepEqual(sends[0].options.observationContext, {
    ...owner, chatId: 'chat-7933', turnId: pilotInputRequestId('chat-7933', 'r1'), attachments: [attA],
  });
  assert.deepEqual(sends[1].options.observationContext, {
    ...owner, chatId: 'chat-7933', turnId: pilotInputRequestId('chat-7933', 'r2'),
  });
  assert.deepEqual(sends[2].options.observationContext, {
    ...owner, chatId: 'chat-7933', turnId: pilotInputRequestId('chat-7933', 'r3'), attachments: [attB, attC],
  });
  assert.deepEqual(sends[3].options.observationContext, {
    ...owner, chatId: 'chat-7933', turnId: pilotInputRequestId('chat-7933', 'r4'),
  });
  assert.ok(warnings.some(w => w.message.includes('user attachment telemetry')));

  // Turn 5: omitted turnUserMessageId must not mistakenly treat current user message in chat.messages as prior history
  const attD: ObservedUserAttachment = {
    id: 'up-d', name: 'd.pdf', mimeType: 'application/pdf', category: 'document',
    sizeBytes: 404, sha256: 'd'.repeat(64), storageRef: 'shelf://proj-ws/up-d/d.pdf',
  };
  chat.messages.push({
    id: randomUUID(), role: 'user', text: 'Round 5 unanchored', createdAt: 5,
    attachments: [{ id: 'up-d', kind: 'file', title: 'd.pdf', rootKey: 'upload' }],
  } as SuperAgentChat['messages'][number]);
  deps.attachments = {
    hasFiles: true,
    observedUploads: [attD],
    conversationProject: async () => 'conv-att',
    handOver: async () => ({ text: '', attachments: [] }),
  };
  assert.equal((await runPilotTurn({ chat }, { requestId: 'r5', text: 'Round 5 unanchored' }, deps)).state, 'idle');
  assert.deepEqual(sends[4].options.observationContext, {
    ...owner, chatId: 'chat-7933', turnId: pilotInputRequestId('chat-7933', 'r5'), attachments: [attD],
  });
});
