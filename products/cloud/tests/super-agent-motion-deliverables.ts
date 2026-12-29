import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { currentMotionProjectScope, runWithMotionProjectScope } from '../gateway/cloud/motion-projects.ts';
import { setMotionDeliverableLookup } from '../gateway/cloud/motion-deliverables.ts';
import { savedPilotDeliveryKinds } from '../gateway/cloud/pilot/saved-delivery.ts';
import { SuperAgentConversations, superAgentConversations } from '../gateway/super-agent.ts';
import { LEGACY_API_PREFIX } from '../shared/api-paths.ts';
import type { SuperAgentChat } from '../shared/super-agent.ts';
import { applyChatPatch } from '../shared/super-agent-stream.ts';
import { fixture } from './fixtures.ts';
import { transport } from './http.ts';

function conversationStreamReader(onChat: (chat: SuperAgentChat) => void) {
  let current: SuperAgentChat | undefined;
  return (chunk: string) => {
    for (const frame of String(chunk).split('\n\n')) {
      const event = /^event: (.+)$/m.exec(frame)?.[1];
      const data = /^data: (.*)$/m.exec(frame)?.[1];
      if (!data) continue;
      if (event === 'chat') {
        current = JSON.parse(data) as SuperAgentChat;
        onChat(current);
      } else if (event === 'chat-patch' && current) {
        current = applyChatPatch(current, JSON.parse(data));
        onChat(current);
      }
    }
  };
}

function motionStream() {
  const frames: SuperAgentChat[] = [];
  const closeHandlers: Array<() => void> = [];
  const response = {
    destroyed: false, writableLength: 0, writeHead() {}, end() {},
    write: conversationStreamReader(chat => frames.push(chat)),
    once(event: string, fn: () => void) { if (event === 'close') closeHandlers.push(fn); },
  };
  return {
    frames,
    response: response as any,
    close() {
      response.destroyed = true;
      closeHandlers.forEach(close => close());
    },
  };
}

const motionTestCards: SuperAgentChat['artifacts'] = [
  { id: 'export:first', kind: 'motion-export', jobId: 'first', title: 'Reel', createdAt: 1, updatedAt: 1 },
  { id: 'asset:a:v', kind: 'asset-video', assetId: 'a', versionId: 'v', title: 'Archive', createdAt: 2, updatedAt: 2 },
];

const chatUrl = (id: string, suffix = '') => `${LEGACY_API_PREFIX}/super-agent/chats/${id}${suffix}`;

test('Motion display metadata survives all HTTP mutations but never reaches the stored chat', () => fixture(async store => {
  const service = superAgentConversations(store);
  const req = transport(store);
  const { id } = await service.create({ title: 'Motion HTTP' });
  const raw = await (service as any).changeChat(id, (chat: SuperAgentChat) => { chat.artifacts = motionTestCards; });
  const meta = [
    { durationSec: 12, archiveAssetId: 'a', archiveVersionId: 'v', exportAvailable: false },
    { sourceExportJobId: 'first', durationSec: 12 },
  ];
  setMotionDeliverableLookup(store.directory, async () => new Map(motionTestCards.map((card, i) => [card.id, meta[i]])));
  const methods = ['start', 'switchModel', 'stop', 'answer', 'removeQueuedMessage', 'updateQueuedMessage', 'sendQueuedMessageNow'] as const;
  const stubs = methods.map(method => mock.method(service, method, async () => raw));
  stubs.push(mock.method(service, 'compact', async () => ({ conversation: raw, compactedCount: 2, summary: 'Reel' })));
  try {
    const missing: string[] = [];
    for (const [method, path] of [['PATCH', ''], ['POST', '/turn'], ['POST', '/model'], ['POST', '/stop'],
      ['POST', '/approve'], ['POST', '/compact'], ['POST', '/queue'], ['PATCH', '/queue/a'], ['DELETE', '/queue/a'], ['POST', '/queue/a/send']]) {
      const res = await req(chatUrl(id, path), {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pinned: true }),
      });
      assert.equal(res.status, 200, path);
      const body = await res.json();
      if (!path) assert.equal(body.conversation.pinned, true);
      if (path === '/compact') assert.equal(body.compactedCount, 2);
      if (!meta.every((fields, i) => Object.entries(fields).every(([key, value]) => body.conversation.artifacts[i][key] === value))) {
        missing.push(method + ' ' + (path || '/chats/:id'));
      }
    }
    assert.deepEqual((await service.get(id)).artifacts, motionTestCards);
    assert.deepEqual(raw.artifacts, motionTestCards);
    assert.deepEqual(missing, []);
  } finally {
    stubs.forEach(stub => stub.mock.restore());
    setMotionDeliverableLookup(store.directory, undefined);
    await service.close();
  }
}));

test('Motion SSE buffers changes during the first metadata lookup, even when the chat stays idle', () => fixture(async store => {
  const service = superAgentConversations(store);
  const stream = motionStream();
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  try {
    const { id } = await service.create({ title: 'Before' });
    await (service as any).changeChat(id, (chat: SuperAgentChat) => { chat.artifacts = motionTestCards.slice(0, 1); });
    setMotionDeliverableLookup(store.directory, async cards => {
      started.resolve();
      await resume.promise;
      return new Map(cards.map(card => [card.id, { durationSec: 12 }]));
    });
    const subscribing = service.subscribe(id, stream.response);
    await started.promise;
    await service.update(id, { title: 'After' });
    await (service as any).changeChat(id, (chat: SuperAgentChat) => { chat.artifacts = motionTestCards; });
    resume.resolve();
    await subscribing;
    assert.equal(stream.frames[0].title, 'After');
    assert.equal(stream.frames[0].artifacts[1].durationSec, 12);
    await service.update(id, { pinned: true });
    assert.equal(stream.frames.at(-1)?.pinned, true);
  } finally {
    resume.resolve();
    stream.close();
    setMotionDeliverableLookup(store.directory, undefined);
    await service.close();
  }
}));

test('Motion display cache and simultaneous SSE subscribers keep OAuth scope separate from workspace access', () => fixture(async store => {
  const service = superAgentConversations(store);
  const browser = motionStream(), oauth = motionStream();
  const scope = { restrictToOwnerUserId: '33333333-3333-4333-8333-333333333333' };
  const calls: (string | undefined)[] = [];
  try {
    const { id } = await service.create({ title: 'Mixed access' });
    await (service as any).changeChat(id, (chat: SuperAgentChat) => { chat.artifacts = motionTestCards.slice(0, 1); });
    setMotionDeliverableLookup(store.directory, async () => {
      const restricted = currentMotionProjectScope()?.restrictToOwnerUserId;
      calls.push(restricted);
      return new Map([['export:first', restricted ? { exportAvailable: false } : { exportAvailable: true, durationSec: 12 }]]);
    });
    await service.subscribe(id, browser.response);
    await runWithMotionProjectScope(scope, async () => {
      assert.equal((await service.getForDisplay(id)).artifacts[0].exportAvailable, false);
      await service.subscribe(id, oauth.response);
    });
    assert.equal((await service.getForDisplay(id)).artifacts[0].durationSec, 12);
    await service.update(id, { pinned: true });
    await runWithMotionProjectScope(scope, () => service.update(id, { title: 'Changed' }));
    assert.deepEqual(calls, [undefined, scope.restrictToOwnerUserId]);
    for (const frame of browser.frames) assert.equal(frame.artifacts[0].durationSec, 12);
    for (const frame of oauth.frames) {
      assert.equal(frame.artifacts[0].exportAvailable, false);
      assert.equal(frame.artifacts[0].durationSec, undefined);
    }
    for (const stream of [browser, oauth]) assert.equal(stream.frames.at(-1)?.title, 'Changed');
  } finally {
    browser.close();
    oauth.close();
    setMotionDeliverableLookup(store.directory, undefined);
    await service.close();
  }
}));

test('Motion OAuth hides persisted export and video metadata on cold and cached reads and every SSE frame', () => fixture(async store => {
  const service = superAgentConversations(store);
  const req = transport(store);
  const stream = motionStream();
  const stored = [
    { ...motionTestCards[0], archiveAssetId: 'a', archiveVersionId: 'v', durationSec: 2.4 },
    { ...motionTestCards[1], sourceExportJobId: 'first', durationSec: 2.4 },
  ];
  const denied = { restrictToOwnerUserId: '33333333-3333-4333-8333-333333333333' };
  const allowed = { restrictToOwnerUserId: '44444444-4444-4444-8444-444444444444' };
  let deniedLookups = 0;
  try {
    const { id } = await service.create({ title: 'Stored Motion metadata' });
    await (service as any).changeChat(id, (chat: SuperAgentChat) => { chat.artifacts = structuredClone(stored); });
    setMotionDeliverableLookup(store.directory, async () => {
      if (currentMotionProjectScope()?.restrictToOwnerUserId === denied.restrictToOwnerUserId) {
        deniedLookups++;
        return new Map([['export:first', { exportAvailable: false }]]);
      }
      return new Map([
        ['export:first', { exportAvailable: true, archiveAssetId: 'a', archiveVersionId: 'v', durationSec: 2.4 }],
        ['asset:a:v', { sourceExportJobId: 'first', durationSec: 2.4 }],
      ]);
    });
    const read = async (): Promise<SuperAgentChat> => (await (await req(chatUrl(id))).json()).conversation;
    const cold = await runWithMotionProjectScope(denied, read);
    const sameOwner = await runWithMotionProjectScope(allowed, read);
    const hot = await runWithMotionProjectScope(denied, read);
    await runWithMotionProjectScope(denied, () => service.subscribe(id, stream.response));
    await service.update(id, { title: 'Updated' });
    assert.equal(deniedLookups, 1);
    assert.equal(stream.frames.at(-1)?.title, 'Updated');
    assert.deepEqual(sameOwner.artifacts, [{ ...stored[0], exportAvailable: true }, stored[1]]);
    assert.deepEqual((await service.get(id)).artifacts, stored);
    for (const { artifacts: [mp4, video] } of [cold, hot, ...stream.frames]) {
      assert.equal(mp4.exportAvailable, false);
      assert.equal(mp4.archiveAssetId, undefined);
      assert.equal(mp4.archiveVersionId, undefined);
      assert.equal(mp4.durationSec, undefined);
      assert.equal(video.sourceExportJobId, undefined);
      assert.equal(video.durationSec, undefined);
    }
  } finally {
    stream.close();
    setMotionDeliverableLookup(store.directory, undefined);
    await service.close();
  }
}));

test('Motion display metadata is shared by GET and SSE without being saved by chat changes', () => fixture(async store => {
  const service = superAgentConversations(store);
  const internal = service as unknown as {
    changeChat(id: string, change: (chat: SuperAgentChat) => void): Promise<SuperAgentChat>;
    deliverLocalStream(id: string, snapshot: SuperAgentChat): void;
    displayMotionMetaCache: { has(key: string): boolean };
  };
  let calls = 0;
  const { frames, response, close } = motionStream();
  try {
    const { id } = await service.create({ title: 'Motion metadata' });
    const raw = await internal.changeChat(id, chat => {
      chat.artifacts = [{ id: 'export:first', kind: 'motion-export', jobId: 'first', title: 'Reel', createdAt: 1, updatedAt: 1 }];
    });
    setMotionDeliverableLookup(store.directory, async cards => {
      calls++;
      return new Map(cards.map(card => [card.id, { durationSec: 12 }]));
    });
    assert.equal((await service.get(id)).artifacts[0].durationSec, undefined);
    assert.equal(calls, 0);
    const req = transport(store);
    const [display, http] = await Promise.all([service.getForDisplay(id), req(chatUrl(id))]);
    assert.equal(display.artifacts[0].durationSec, 12);
    assert.equal((await http.json()).conversation.artifacts[0].durationSec, 12);
    await service.subscribe(id, response as any);
    assert.equal(frames[0].artifacts[0].durationSec, 12);
    assert.equal(calls, 1);
    await service.update(id, { pinned: true });
    assert.equal((await service.get(id)).artifacts[0].durationSec, undefined);
    const next = { ...raw, artifacts: [...raw.artifacts, { ...raw.artifacts[0], id: 'export:second', jobId: 'second' }] };
    internal.deliverLocalStream(id, next);
    internal.deliverLocalStream(id, { ...next, title: 'Newest frame' });
    assert.equal(frames.at(-1)?.artifacts[0].durationSec, 12);
    assert.equal(frames.at(-1)?.artifacts[1].durationSec, undefined);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(frames.at(-1)?.title, 'Newest frame');
    assert.equal(frames.at(-1)?.artifacts[1].durationSec, 12);
    assert.equal(calls, 2);
    assert.equal(next.artifacts[1].durationSec, undefined);
    await service.remove(id);
    assert.equal(internal.displayMotionMetaCache.has(id), false);
  } finally {
    close();
    setMotionDeliverableLookup(store.directory, undefined);
    await service.close();
  }
}));

test('Motion history reads never reassign exports or alter ISO Pilot saved delivery evidence', () => fixture(async store => {
  const service = new SuperAgentConversations(store);
  const internal = service as any;
  try {
    const chat = await service.create({ title: 'Reel' });
    const createdAt = '2026-12-23T09:12:00.000Z';
    const job = { id: 'film', projectId: 'm', state: 'completed', createdAt, durationMs: 99999 };
    const active = {
      chat, runtimeId: 'pilot', turnUserMessageId: 'first', turnStartedAt: Date.parse(createdAt) - 1,
      turnArtifactIds: new Set<string>(), pilotDelivery: { candidates: new Map(), media: new Map(), priorUrls: new Set() },
    };
    internal.persist = async () => {};
    const read = (job: unknown) => internal.extractArtifactFromTool(active, 'opendesign_job_read', {}, { kind: 'motion_export', job }, '');
    const card = await read(job);
    assert.equal(card.exportRequestedAt, createdAt);
    assert.equal(card.durationSec, undefined);
    assert.equal(card.originTurnMessageId, 'first');
    assert.deepEqual(savedPilotDeliveryKinds({ ...active.pilotDelivery, savedArtifacts: chat.artifacts }, undefined, false).kinds, ['motion']);
    const created = card.createdAt;
    active.turnUserMessageId = 'second';
    chat.activeArtifactId = 'elsewhere';
    assert.equal(await read({ ...job, mediaDurationSec: 8, archive: { assetId: 'asset', versionId: 'version' } }), undefined);
    assert.equal(card.archiveAssetId, 'asset');
    assert.equal(card.archiveVersionId, 'version');
    assert.equal(card.durationSec, 8);
    assert.equal(card.createdAt, created);
    assert.equal(card.originTurnMessageId, 'first');
    active.turnArtifactIds.clear();
    active.pilotDelivery.candidates.clear();
    active.turnStartedAt = Date.parse(createdAt) + 1;
    assert.equal(await read(job), undefined);
    assert.equal(await read({ ...job, id: 'older', createdAt: Date.parse(createdAt) }), undefined);
    assert.equal(chat.activeArtifactId, 'elsewhere');
    assert.equal(chat.artifacts.length, 1);
    assert.equal(active.turnArtifactIds.size, 0);
    assert.equal(active.pilotDelivery.candidates.size, 0);
  } finally {
    await service.close();
  }
}));

test('a late Motion export returns to its requesting turn once without stealing focus or credit', () => fixture(async store => {
  const service = new SuperAgentConversations(store);
  const internal = service as any;
  try {
    const chat = await service.create({ title: 'Late export' });
    chat.messages.push({ role: 'user', id: 'origin', createdAt: 10, text: 'Export' });
    const active = {
      chat, runtimeId: 'pilot', turnUserMessageId: 'origin', turnStartedAt: 10,
      turnArtifactIds: new Set<string>(), pilotDelivery: { candidates: new Map(), media: new Map(), priorUrls: new Set() },
    };
    internal.persist = async () => {};
    const extract = (tool: string, args: object, value: object) =>
      internal.extractArtifactFromTool(active, tool, args, value, '');
    const args = { studio: 'motion', action: 'export', projectId: 'm' };
    const job = { id: 'late', projectId: 'm', state: 'queued', createdAt: new Date(12).toISOString() };
    await extract('opendesign_studio_action', args, { studio: 'motion', job, replayed: false });
    assert.equal(chat.artifacts.length, 0);
    active.turnUserMessageId = 'later';
    active.turnStartedAt = 30;
    active.chat = structuredClone(chat);
    active.chat.messages.push({ role: 'user', id: 'later', createdAt: 30, text: 'Check' });
    active.chat.activeArtifactId = 'other';
    const completed = { ...job, state: 'completed' };
    const poll = () => extract('opendesign_project_read', { studio: 'motion', action: 'get' }, { projectId: 'm', exportJob: completed });
    assert.equal(await poll(), undefined);
    assert.equal(active.chat.artifacts.length, 1);
    assert.equal(active.chat.artifacts[0].originTurnMessageId, 'origin');
    assert.equal(await extract('opendesign_job_read', {}, { kind: 'motion_export', job: completed }), undefined);
    await poll();
    assert.equal(active.chat.artifacts.length, 1);
    assert.equal(active.chat.activeArtifactId, 'other');
    assert.equal(active.turnArtifactIds.size, 0);
    assert.equal(active.pilotDelivery.candidates.size, 0);
  } finally {
    await service.close();
  }
}));

test('inferred Motion exports survive later reads and only proven requests recover old jobs', () => fixture(async store => {
  const service = new SuperAgentConversations(store);
  const internal = service as any;
  try {
    const chat = await service.create({ title: 'Older cuts' });
    chat.messages.push({ role: 'user', id: 'first', createdAt: 10, text: 'Export' });
    const active = {
      chat, runtimeId: 'pilot', turnUserMessageId: 'first', turnStartedAt: 10,
      turnArtifactIds: new Set<string>(), pilotDelivery: { candidates: new Map(), media: new Map(), priorUrls: new Set() },
    };
    internal.persist = async () => {};
    const submit = (id: string, replayed = false) => ({
      studio: 'motion', job: { id, projectId: 'a', state: replayed ? 'completed' : 'queued', createdAt: 12 }, replayed,
    });
    const action = (value: object) => internal.extractArtifactFromTool(active, 'opendesign_studio_action', { action: 'export' }, value, '');
    await action(submit('implicit'));
    await action({ studio: 'motion', job: { id: 'cancel', state: 'cancelled' } });
    assert.deepEqual(chat.messages[0].motionExportJobIds, ['implicit']);
    for (const [id, result] of [['legacy', submit('legacy')], ['replay', submit('replay', true)], ['partial', '{"job":{"id":"partial"}']] as const) {
      chat.messages.push({ role: 'tool', id, text: '', createdAt: 15, toolEvent: {
        tool: 'opendesign_studio_action', status: 'completed', label: 'Export', callId: id,
        inputPreview: JSON.stringify({ action: 'export' }),
        outputPreview: typeof result === 'string' ? result : JSON.stringify(result),
      } });
    }
    active.turnUserMessageId = 'next';
    active.turnStartedAt = 30;
    chat.messages.push({ role: 'user', id: 'next', createdAt: 30, text: 'Check' });
    chat.activeArtifactId = 'other';
    for (const id of ['implicit', 'legacy', 'legacy', 'unknown', 'replay', 'partial']) {
      await internal.extractArtifactFromTool(active, 'opendesign_project_read', { action: 'get' },
        { studio: 'motion', projectId: 'a', exportJob: submit(id, true).job }, '');
    }
    await action(submit('unknown', true));
    await internal.extractArtifactFromTool(active, 'opendesign_job_read', {}, {
      kind: 'motion_export', job: { id: 'undated', state: 'completed', projectId: 'a' },
    }, '');
    assert.deepEqual(chat.artifacts.map(a => [a.jobId, a.originTurnMessageId]), [['implicit', 'first'], ['legacy', 'first']]);
    assert.equal(chat.activeArtifactId, 'other');
    assert.equal(active.turnArtifactIds.size, 0);
    assert.equal(active.pilotDelivery.candidates.size, 0);
  } finally {
    await service.close();
  }
}));

test('a mismatched project read cannot relabel an export or credit the wrong project', () => fixture(async store => {
  const service = new SuperAgentConversations(store);
  const internal = service as any;
  try {
    const chat = await service.create({ title: 'Mixed' });
    const active = { chat, runtimeId: 'pilot', turnUserMessageId: 'first', turnStartedAt: 10,
      turnArtifactIds: new Set<string>(), deliveredMotionIds: new Set<string>() };
    internal.persist = async () => {};
    const job = { id: 'cut', projectId: 'a', state: 'completed', createdAt: 12 };
    const card = await internal.extractArtifactFromTool(active, 'opendesign_project_read', { studio: 'motion' },
      { projectId: 'b', project: { title: 'Wrong title' }, exportJob: job }, '');
    assert.equal(card.projectId, 'a');
    assert.doesNotMatch(card.title, /Wrong title/);
    assert.deepEqual([...active.deliveredMotionIds], ['a']);
  } finally {
    await service.close();
  }
}));
