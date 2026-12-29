import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AssetAgentRpc } from '../gateway/asset-chat.ts';
import { cleanupActiveLiveMediaResources, scheduleLocalQueueGraceTimer, type LiveMediaTurnState } from '../gateway/cloud/pilot/live-media-coordinator.ts';
import { gatewayFor } from '../gateway/service.ts';
import { SuperAgentConversations } from '../gateway/super-agent.ts';
import type { SuperAgentChat } from '../shared/super-agent.ts';
import { applyChatPatch } from '../shared/super-agent-stream.ts';
import { WorkspaceStore } from '../workspace.ts';

async function pollUntil<T>(
  read: () => Promise<T>,
  predicate: (value: T) => boolean,
  options: { timeoutMs: number; intervalMs: number },
): Promise<T> {
  const deadline = Date.now() + options.timeoutMs;
  while (true) {
    const val = await read();
    if (predicate(val)) return val;
    if (Date.now() >= deadline) {
      throw new Error(`pollUntil timed out after ${options.timeoutMs}ms`);
    }
    await new Promise(resolve => setTimeout(resolve, options.intervalMs));
  }
}

function conversationStreamReader(onChat: (chat: SuperAgentChat) => void) {
  let current: SuperAgentChat | undefined;
  return (chunk: string) => {
    for (const frame of String(chunk).split('\n\n')) {
      const event = /^event: (.+)$/m.exec(frame)?.[1];
      const data = /^data: (.*)$/m.exec(frame)?.[1];
      if (!data) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(data);
      } catch {
        // fail-open: ignore non-JSON SSE heartbeat frames
        continue;
      }
      if (event === 'chat-patch') {
        const next = current && applyChatPatch(current, parsed as Parameters<typeof applyChatPatch>[1]);
        if (!next) continue;
        current = next;
      } else {
        current = parsed as SuperAgentChat;
      }
      onChat(current);
    }
  };
}

for (const scenario of ['early callback', 'later acceptance', 'stopped', 'deleted', 'advanced stage']) {
  test(`local queue grace timer respects the current job deadline and lifecycle: ${scenario}`, t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let now = 10_000;
    t.mock.method(Date, 'now', () => now);
    const key = 'local-job';
    const active: LiveMediaTurnState = {
      chat: {},
      liveMediaJobs: new Map([[key, {
        id: key, title: 'Local job', modality: 'audio', state: 'running', stage: 'submitting',
        startedAt: now, updatedAt: now, acceptedAt: now,
      }]]),
    };
    const queued = t.mock.fn();
    scheduleLocalQueueGraceTimer({
      active, key, jobId: key, acceptedAt: now, isUuid: false,
      getJob: async () => assert.fail('Unexpected gateway lookup'),
      onJob: () => assert.fail('Unexpected gateway update'),
      onFallbackQueued: queued,
    });

    const job = active.liveMediaJobs!.get(key)!;
    if (scenario === 'later acceptance') job.acceptedAt = now + 100;
    if (scenario === 'stopped') active.stopped = true;
    if (scenario === 'deleted') active.deleted = true;
    if (scenario === 'advanced stage') job.stage = 'generating';

    now += 1_499;
    t.mock.timers.tick(1_500);
    assert.equal(queued.mock.callCount(), 0);
    if (scenario === 'early callback' || scenario === 'later acceptance') {
      assert.equal(active.liveMediaTimers?.size, 1);
      if (scenario === 'later acceptance') {
        now += 100;
        t.mock.timers.tick(100);
        assert.equal(queued.mock.callCount(), 0);
      }
      now += 1;
      t.mock.timers.tick(1);
      assert.equal(queued.mock.callCount(), 1);
    }
    assert.equal(active.liveMediaTimers?.size, 0);
  });
}

for (const scenario of ['clock restored', 'cancelled', 'completed']) {
  test(`local queue grace bounds retries after a 30-day rollback: ${scenario}`, t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const timers = t.mock.method(globalThis, 'setTimeout');
    const acceptedAt = 1_700_000_000_000;
    let now = acceptedAt;
    t.mock.method(Date, 'now', () => now);
    const key = 'local-job';
    const active: LiveMediaTurnState = {
      chat: {},
      liveMediaJobs: new Map([[key, {
        id: key, title: 'Local job', modality: 'audio', state: 'running', stage: 'submitting',
        startedAt: acceptedAt, updatedAt: acceptedAt, acceptedAt,
      }]]),
    };
    const queued = t.mock.fn();
    scheduleLocalQueueGraceTimer({
      active, key, jobId: key, acceptedAt, isUuid: false,
      getJob: async () => assert.fail('Unexpected gateway lookup'),
      onJob: () => assert.fail('Unexpected gateway update'),
      onFallbackQueued: queued,
    });

    now -= 30 * 86_400_000;
    t.mock.timers.tick(1_500);
    t.mock.timers.tick(1_500);
    assert.deepEqual(timers.mock.calls.map(call => call.arguments[1]), [1_500, 1_500, 1_500]);
    assert.equal(queued.mock.callCount(), 0);
    assert.equal(active.liveMediaJobs!.get(key)!.acceptedAt, acceptedAt);

    if (scenario === 'cancelled') cleanupActiveLiveMediaResources(active);
    if (scenario === 'completed') active.liveMediaJobs!.get(key)!.stage = 'completed';
    now = acceptedAt + 3_000;
    t.mock.timers.tick(1_500);
    t.mock.timers.tick(5_000);
    assert.equal(queued.mock.callCount(), scenario === 'clock restored' ? 1 : 0);
    assert.equal(timers.mock.callCount(), 3);
    assert.equal(active.liveMediaTimers?.size, 0);
  });
}

test('OPEND-7941: local ModelGateway turn-scoped sync streams progress without wait_all, isolates unrelated jobs, honors 1500ms queue grace, and fixes superseded sweep', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'om-test-sa-local-7941-'));
  const store = new WorkspaceStore(tmpDir);
  const gw = gatewayFor(store);
  const ownedJobId = '11111111-1111-4111-8111-111111111111';
  const siblingFailId = '22222222-2222-4222-8222-222222222222';
  const queuedGraceId = '33333333-3333-4333-8333-333333333333';
  const unrelatedJobId = '44444444-4444-4444-8444-444444444444';

  const emitGwUpdate = (job: Record<string, unknown>) => {
    (gw as unknown as { notifyJobUpdate: (j: Record<string, unknown>) => void }).notifyJobUpdate(job);
  };

  let releaseTurn!: () => void;
  const turnHold = new Promise<void>(resolve => { releaseTurn = resolve; });

  const wrappedPhase1: any = {
    call: async (name: string, args: any) => {
      if (name === 'openmotion_capability_run' && args.requestId === 'req-owned-1') {
        return {
          capabilityId: 'text-to-image',
          job: { id: ownedJobId, idempotencyKey: 'req-owned-1', state: 'queued', phase: 'queued', modality: 'image', title: 'Hero Sprite' },
        };
      }
      if (name === 'openmotion_capability_run' && args.requestId === 'req-sibling-fail') {
        return {
          capabilityId: 'sound-effects',
          job: { id: siblingFailId, idempotencyKey: 'req-sibling-fail', state: 'queued', phase: 'queued', modality: 'audio', title: 'Jump SFX' },
        };
      }
      if (name === 'openmotion_capability_run' && args.requestId === 'req-non-uuid') {
        return {
          capabilityId: 'sound-effects',
          job: { id: 'non-uuid-mock-job', idempotencyKey: 'req-non-uuid', state: 'queued', phase: 'queued', modality: 'audio', title: 'Coin SFX' },
        };
      }
      if (name === 'openmotion_capability_run' && args.requestId === 'req-queued-slot') {
        return {
          capabilityId: 'text-to-video',
          job: { id: queuedGraceId, idempotencyKey: 'req-queued-slot', state: 'queued', phase: 'queued', modality: 'video', title: 'Intro Video' },
        };
      }
      throw new Error(`Unexpected tool ${name}`);
    },
  };

  class LocalGatewayLiveRpc {
    onNotification: (msg: any) => void;
    constructor(_bin: string, _cwd: string, onNotification: (msg: any) => void) {
      this.onNotification = onNotification;
    }
    async request(method: string) {
      if (method === 'initialize') return {};
      if (method === 'thread/start') return { thread: { id: 'thread-local-7941' } };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          this.onNotification({
            id: 701,
            method: 'item/tool/call',
            params: {
              callId: 'c-owned',
              tool: 'openmotion_capability_run',
              arguments: { requestId: 'req-owned-1', capabilityId: 'text-to-image', prompt: 'hero sprite', name: 'Hero Sprite' },
            },
          });
        });
        return { turn: { id: 'turn-local-7941' } };
      }
      return {};
    }
    send(payload: any) {
      if (payload.id === 701) {
        queueMicrotask(() => {
          this.onNotification({
            id: 702,
            method: 'item/tool/call',
            params: {
              callId: 'c-sibling-fail',
              tool: 'openmotion_capability_run',
              arguments: { requestId: 'req-sibling-fail', capabilityId: 'sound-effects', prompt: 'jump', name: 'Jump SFX' },
            },
          });
        });
      } else if (payload.id === 702) {
        queueMicrotask(() => {
          this.onNotification({
            id: 703,
            method: 'item/tool/call',
            params: {
              callId: 'c-non-uuid',
              tool: 'openmotion_capability_run',
              arguments: { requestId: 'req-non-uuid', capabilityId: 'sound-effects', prompt: 'coin', name: 'Coin SFX' },
            },
          });
        });
      } else if (payload.id === 703) {
        queueMicrotask(() => {
          this.onNotification({
            id: 704,
            method: 'item/tool/call',
            params: {
              callId: 'c-queued-slot',
              tool: 'openmotion_capability_run',
              arguments: { requestId: 'req-queued-slot', capabilityId: 'text-to-video', prompt: 'intro', name: 'Intro Video' },
            },
          });
        });
      } else if (payload.id === 704) {
        void turnHold.then(() => {
          this.onNotification({
            method: 'turn/completed',
            params: { turn: { id: 'turn-local-7941', status: 'completed' } },
          });
        });
      }
    }
    close() {}
  }

  const service = new SuperAgentConversations(store, {
    resolve: async () => '/usr/local/bin/codex',
    rpc: LocalGatewayLiveRpc as unknown as typeof AssetAgentRpc,
  });
  const observedOwnedStages: string[] = [];
  let sawUnrelatedJob = false;

  try {
    const chat = await service.create({ engine: 'codex', intent: 'game', permissionMode: 'auto' });
    const closeListeners: Array<() => void> = [];
    const mockSseRes: any = {
      destroyed: false,
      writableEnded: false,
      writableLength: 0,
      writeHead: () => {},
      write: (() => {
        const read = conversationStreamReader(parsed => {
          for (const job of parsed.turnActivity?.liveMediaJobs ?? []) {
            if (job.id === 'req-owned-1' && job.stage) observedOwnedStages.push(job.stage);
            if (job.id === unrelatedJobId) sawUnrelatedJob = true;
          }
        });
        return (chunk: string) => {
          read(chunk);
          return true;
        };
      })(),
      end: () => { mockSseRes.writableEnded = true; },
      on: (event: string, fn: () => void) => { if (event === 'close') closeListeners.push(fn); },
      once: (event: string, fn: () => void) => { if (event === 'close') closeListeners.push(fn); },
    };
    await service.subscribe(chat.id, mockSseRes);
    const unsub = () => {
      mockSseRes.writableEnded = true;
      for (const fn of closeListeners) fn();
    };

    try {
      await service.start(chat.id, { requestId: 'req-turn-local-7941', mode: 'game', text: 'Generate assets' }, {
        origin: 'http://127.0.0.1:4173',
        phase1: () => wrappedPhase1,
      });

      await pollUntil(
        async () => {
          const snap = await service.get(chat.id);
          return (snap.turnActivity?.liveMediaJobs?.length ?? 0) >= 4;
        },
        Boolean,
        { timeoutMs: 5_000, intervalMs: 20 },
      );

      const initialSnap = await service.get(chat.id);
      const initialJobs = initialSnap.turnActivity?.liveMediaJobs ?? [];
      assert.equal(initialJobs.find(j => j.id === 'req-owned-1')?.stage, 'submitting');
      assert.equal(initialJobs.find(j => j.id === 'req-queued-slot')?.stage, 'submitting');

      emitGwUpdate({
        id: unrelatedJobId,
        idempotencyKey: 'manual-studio-job',
        state: 'running',
        phase: 'generating',
        modality: 'image',
        prompt: 'unrelated',
        assets: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });

      emitGwUpdate({
        id: siblingFailId,
        idempotencyKey: 'req-sibling-fail',
        state: 'failed',
        phase: 'failed',
        modality: 'audio',
        error: 'Audio synth failed',
        prompt: 'jump',
        assets: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });

      emitGwUpdate({
        id: ownedJobId,
        idempotencyKey: 'req-owned-1',
        state: 'running',
        phase: 'uploading_refs',
        modality: 'image',
        prompt: 'hero',
        assets: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      emitGwUpdate({
        id: ownedJobId,
        idempotencyKey: 'req-owned-1',
        state: 'running',
        phase: 'generating',
        modality: 'image',
        prompt: 'hero',
        assets: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      emitGwUpdate({
        id: ownedJobId,
        idempotencyKey: 'req-owned-1',
        state: 'completed',
        phase: 'completed',
        modality: 'image',
        prompt: 'hero',
        libraryAssets: [{ assetId: 'asset-hero-1', versionId: 'ver-1' }],
        assets: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });

      await pollUntil(
        async () => {
          const snap = await service.get(chat.id);
          return snap.turnActivity?.liveMediaJobs?.find(j => j.id === 'req-owned-1')?.state === 'completed';
        },
        Boolean,
        { timeoutMs: 3_000, intervalMs: 20 },
      );

      const midSnap = await service.get(chat.id);
      const ownedMid = midSnap.turnActivity?.liveMediaJobs?.find(j => j.id === 'req-owned-1');
      assert.equal(ownedMid?.state, 'completed');
      assert.equal(ownedMid?.artifactId, 'asset:asset-hero-1:ver-1');
      assert.equal(ownedMid?.assetId, 'asset-hero-1');
      assert.equal(ownedMid?.versionId, 'ver-1');
      assert.ok(ownedMid?.previewUrl?.includes('asset-hero-1'));

      const failedMid = midSnap.turnActivity?.liveMediaJobs?.find(j => j.id === 'req-sibling-fail');
      assert.equal(failedMid?.state, 'failed');
      assert.equal(failedMid?.superseded, undefined, 'Pre-existing concurrent sibling must NOT supersede an unrelated failed sibling');

      const afterGraceSnap = await pollUntil(
        () => service.get(chat.id),
        snap => {
          const jobs = snap.turnActivity?.liveMediaJobs;
          const slot = jobs?.find(j => j.id === 'req-queued-slot');
          return slot?.state === 'queued' && slot.stage === 'queued'
            && jobs?.find(j => j.id === 'req-non-uuid')?.state === 'queued';
        },
        { timeoutMs: 3_000, intervalMs: 50 },
      );

      const queuedAfterGrace = afterGraceSnap.turnActivity?.liveMediaJobs?.find(j => j.id === 'req-queued-slot');
      assert.equal(queuedAfterGrace?.state, 'queued');
      assert.equal(queuedAfterGrace?.stage, 'queued');

      const nonUuidAfterGrace = afterGraceSnap.turnActivity?.liveMediaJobs?.find(j => j.id === 'req-non-uuid');
      assert.equal(nonUuidAfterGrace?.state, 'queued');

      assert.equal(sawUnrelatedJob, false, 'Unrelated concurrent ModelGateway job must never leak into active turn');
      assert.ok(observedOwnedStages.includes('submitting'), `Expected submitting in ${JSON.stringify(observedOwnedStages)}`);
      assert.ok(observedOwnedStages.includes('uploading'), `Expected uploading in ${JSON.stringify(observedOwnedStages)}`);
      assert.ok(observedOwnedStages.includes('generating'), `Expected generating in ${JSON.stringify(observedOwnedStages)}`);
      assert.ok(observedOwnedStages.includes('completed'), `Expected completed in ${JSON.stringify(observedOwnedStages)}`);

      releaseTurn();
      const done = await service.waitForChat(chat.id);
      assert.equal(done.state, 'idle');
    } finally {
      releaseTurn();
      unsub();
    }
  } finally {
    await service.close();
    await gw.close();
    await rm(tmpDir, { recursive: true, force: true });
  }
});
