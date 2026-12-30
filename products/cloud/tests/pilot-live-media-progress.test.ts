import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { SettledEvent } from '@powerformer-internal/pilot-sdk';
import {
  createPilotEventTranslator,
  resolvePilotRemoteMediaEndpoint,
  type PilotMediaJobUpdate,
} from '../gateway/cloud/pilot/events.ts';
import {
  getPilotMediaTaskObserver,
  setPilotMediaTaskObserver,
} from '../gateway/cloud/pilot/media-observer.ts';
import { createCloudBridge } from '../gateway/cloud-bridge.ts';
import { cloudDataDir } from '../shared/cloud-data-dir.ts';
import { SuperAgentConversations } from '../gateway/super-agent.ts';
import { WorkspaceStore } from '../workspace.ts';
import type { PilotInputClient } from '../gateway/cloud/pilot/run.ts';

const usage = { input: 10, output: 5, total: 15, cost: 0 };
const settled = (cursor: string, event: Record<string, unknown>): SettledEvent => ({ v: 1, cursor, ...event } as SettledEvent);
const assistant = (cursor: string, text: string, calls: { id: string; name: string; arguments: Record<string, unknown> }[] = []) =>
  settled(cursor, { type: 'assistant', entryId: Number(cursor), text, calls, usage, outcome: 'stop' });

function blockedEventStream(streamBlocked: Promise<void>) {
  return (_sessionId: string, { signal }: { signal?: AbortSignal } = {}): AsyncIterable<never> => ({
    [Symbol.asyncIterator]() {
      return {
        async next() {
          await Promise.race([
            streamBlocked,
            new Promise<void>(resolve => signal?.addEventListener('abort', () => resolve(), { once: true })),
          ]);
          return { done: true as const, value: undefined as never };
        },
      };
    },
  });
}

test('OPEND-7941: single-source initial cards emit submitting + remoteEndpoint, exclude dryRun, and forward outer taskId only on single-job containers', async () => {
  const emitted: Array<{ source: string; jobs: readonly PilotMediaJobUpdate[] }> = [];
  const translator = createPilotEventTranslator(() => {}, 'turn-7941-init', undefined, {
    onMediaJobs: (jobs, source) => {
      emitted.push({ source, jobs });
    },
  });

  await translator.apply({
    kind: 'draft',
    text: '',
    reset: false,
    tools: [{ callId: 'c-dry', name: 'opendesign_capability_run', status: 'running', text: '' }],
  });
  assert.equal(emitted.length, 0);

  await translator.apply({
    kind: 'settled',
    event: assistant('1', '', [
      {
        id: 'c-dry',
        name: 'opendesign_capability_run',
        arguments: { requestId: 'req-dry', capabilityId: 'music', dryRun: true, prompt: 'Dry test' },
      },
      {
        id: 'c-music',
        name: 'opendesign_capability_run',
        arguments: { requestId: 'req-music', capabilityId: 'music', filename: 'assets/bgm.mp3', prompt: 'Boss theme' },
      },
      {
        id: 'c-world',
        name: 'opendesign_capability_run',
        arguments: { requestId: 'req-world', capabilityId: '3d-world', filename: 'assets/arena.spz', prompt: 'Neon arena' },
      },
    ]),
  });

  assert.equal(emitted.length, 2);
  assert.equal(emitted[0]?.source, 'started');
  assert.equal(emitted[0]?.jobs[0]?.id, 'req-music');
  assert.equal(emitted[0]?.jobs[0]?.state, 'running');
  assert.equal(emitted[0]?.jobs[0]?.stage, 'submitting');
  assert.equal(emitted[0]?.jobs[0]?.remoteEndpoint, 'audio');

  assert.equal(emitted[1]?.source, 'started');
  assert.equal(emitted[1]?.jobs[0]?.id, 'req-world');
  assert.equal(emitted[1]?.jobs[0]?.state, 'running');
  assert.equal(emitted[1]?.jobs[0]?.stage, 'submitting');
  assert.equal(emitted[1]?.jobs[0]?.remoteEndpoint, 'worlds');

  await translator.apply({
    kind: 'settled',
    event: settled('2', {
      type: 'tool',
      entryId: 2,
      callId: 'c-music',
      name: 'opendesign_capability_run',
      outcome: 'ok',
      text: JSON.stringify({
        ok: true,
        taskId: 'amr_outer_audio_99',
        capabilityId: 'music',
        job: { id: 'job-music-1', requestId: 'req-music', state: 'queued', phase: 'queued', modality: 'audio' },
      }),
    }),
  });
  const singleSettled = emitted.at(-1)?.jobs[0];
  assert.equal(singleSettled?.remoteTaskId, 'amr_outer_audio_99');
  assert.equal(singleSettled?.remoteEndpoint, 'audio');
  assert.equal(singleSettled?.capabilityId, 'music');

  await translator.apply({
    kind: 'settled',
    event: settled('3', {
      type: 'tool',
      entryId: 3,
      callId: 'c-wait',
      name: 'opendesign_job_read',
      outcome: 'ok',
      text: JSON.stringify({
        ok: true,
        taskId: 'should_not_leak',
        jobs: [
          { id: 'job-a', state: 'running', modality: 'audio' },
          { id: 'job-b', state: 'running', modality: 'image', remoteTaskId: 'amr_img_2' },
        ],
      }),
    }),
  });
  const multiSettled = emitted.at(-1)?.jobs ?? [];
  assert.equal(multiSettled.length, 2);
  assert.equal(multiSettled[0]?.remoteTaskId, undefined);
  assert.equal(multiSettled[1]?.remoteTaskId, 'amr_img_2');

  assert.equal(resolvePilotRemoteMediaEndpoint('audio', 'sound-effects'), 'audio');
  assert.equal(resolvePilotRemoteMediaEndpoint('image', 'text-to-image'), 'images');
  assert.equal(resolvePilotRemoteMediaEndpoint('video', 'text-to-video'), 'videos');
  assert.equal(resolvePilotRemoteMediaEndpoint('3d', '3d-asset'), '3d');
  assert.equal(resolvePilotRemoteMediaEndpoint('3d', '3d-world'), 'worlds');
  assert.equal(resolvePilotRemoteMediaEndpoint('3d', undefined, 'world_generations'), 'worlds');
});

test('OPEND-7941: pickUpPilotTurn hydrates liveMediaJobs, aliases, remoteCompletedAt, restarts observer only for pending tasks, and preserves earlier jobs', async () => {
  const tmpStoreDir = await mkdtemp(path.join(os.tmpdir(), 'om-test-pickup-7941-'));
  const polledTaskIds: string[] = [];
  let releaseStream!: () => void;
  const streamBlocked = new Promise<void>(resolve => { releaseStream = resolve; });

  const t0 = Date.now();
  try {
    const store = new WorkspaceStore(tmpStoreDir);
    setPilotMediaTaskObserver(store.directory, async ({ remoteTaskId }) => {
      polledTaskIds.push(remoteTaskId);
      return {
        remoteTaskId,
        status: 'succeeded',
        completedAtMs: t0 + 4_000,
      };
    });

    const service = new SuperAgentConversations(store);
    try {
      const chat = await service.create({ engine: 'pilot', intent: 'game' });
      await (service as unknown as {
        changeChat: (id: string, fn: (c: Record<string, unknown>) => void) => Promise<unknown>;
      }).changeChat(chat.id, c => {
        c.state = 'running';
        c.runtimeId = 'pilot';
        c.threadId = 'pilot-sess-pickup';
        c.remote = {
          session: { id: 'pilot-sess-pickup', mounts: [] },
          cursor: { sessionId: 'pilot-sess-pickup', value: '1' },
          activeInput: {
            sessionId: 'pilot-sess-pickup',
            requestId: 'req-turn-pickup',
            startedAt: t0,
            settledReplies: 0,
          },
        };
        c.turnActivity = {
          phase: 'thinking',
          startedAt: t0,
          updatedAt: t0 + 1_000,
          liveMediaJobs: [
            {
              id: 'req-aud-pending',
              requestId: 'req-aud-pending',
              remoteTaskId: 'amr_pending_1',
              remoteEndpoint: 'audio',
              modality: 'audio',
              title: 'Pending BGM',
              state: 'running',
              stage: 'submitting',
              startedAt: t0,
              acceptedAt: t0 + 100,
              updatedAt: t0 + 100,
            },
            {
              id: 'req-aud-ready',
              requestId: 'req-aud-ready',
              remoteTaskId: 'amr_ready_2',
              remoteEndpoint: 'audio',
              modality: 'audio',
              title: 'Already Ready SFX',
              state: 'running',
              stage: 'remote_ready',
              startedAt: t0,
              acceptedAt: t0 + 100,
              remoteCompletedAt: t0 + 2_500,
              updatedAt: t0 + 2_500,
            },
            {
              id: 'req-img-done',
              requestId: 'req-img-done',
              remoteTaskId: 'amr_done_3',
              remoteEndpoint: 'images',
              modality: 'image',
              title: 'Hero Sprite',
              state: 'completed',
              stage: 'completed',
              progress: 100,
              startedAt: t0,
              updatedAt: t0 + 2_000,
              finishedAt: t0 + 2_000,
            },
          ],
        };
      });

      const mockClient: PilotInputClient = {
        sendInput: async () => { throw new Error('unused'); },
        getInput: async () => ({ requestId: 'req-turn-pickup', state: 'processing', finalCursor: null, reason: null }),
        events: blockedEventStream(streamBlocked) as never,
        readHistory: async () => ({ items: [], next: null }),
        waitForInput: async (_sessionId, requestId) => {
          await streamBlocked;
          return { requestId, state: 'completed', finalCursor: '1', reason: null };
        },
      };

      const lease = {
        grant: {
          id: 'g-1',
          token: `amr-grant-${'t'.repeat(43)}`,
          actor: 'actor-pickup',
          workspace: 'ws-pickup',
          expires: '9999-01-01T00:00:00Z',
        },
        client: mockClient as never,
        revoke: async () => {},
        release: () => {},
      };
      const runtime = {
        origin: 'http://127.0.0.1:4173',
        phase1: () => { throw new Error('unused'); },
        pilotAccess: {
          sessionKey: 'sess-key-pickup',
          open: async () => lease,
          adopt: async () => lease,
          discard: async () => {},
        },
      };

      await (service as unknown as {
        pickUpPilotTurn: (id: string, rt: unknown) => Promise<void>;
      }).pickUpPilotTurn(chat.id, runtime);
      const active = service.active.get(chat.id) as unknown as {
        liveMediaJobs?: Map<string, { id: string; stage?: string; remoteCompletedAt?: number }>;
        mediaJobAliases?: Map<string, string>;
        v2PilotJobRemoteCompletedAt?: Map<string, { completedAtMs: number; observedAcceptedAtMs?: number }>;
        pilotMediaObserver?: { isStopped(): boolean };
      } | undefined;
      assert.ok(active, 'Expected picked-up turn to be active');
      assert.equal(active.liveMediaJobs?.size, 3);
      assert.equal(active.mediaJobAliases?.get('amr_pending_1'), 'req-aud-pending');
      assert.equal(active.mediaJobAliases?.get('amr_ready_2'), 'req-aud-ready');
      assert.deepEqual(active.v2PilotJobRemoteCompletedAt?.get('amr_ready_2'), {
        completedAtMs: t0 + 2_500,
        observedAcceptedAtMs: t0 + 100,
      });

      const deadline = Date.now() + 3_000;
      while (Date.now() < deadline && active.liveMediaJobs?.get('req-aud-pending')?.stage !== 'remote_ready') {
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      assert.deepEqual(polledTaskIds, ['amr_pending_1'], 'Observer must restart ONLY for pending non-remote_ready tasks');
      assert.equal(active.liveMediaJobs?.get('req-aud-pending')?.stage, 'remote_ready');
      assert.equal(active.liveMediaJobs?.get('req-aud-pending')?.remoteCompletedAt, t0 + 4_000);
      assert.equal(active.v2PilotJobRemoteCompletedAt?.get('amr_pending_1')?.completedAtMs, t0 + 4_000);

      const snap = await service.get(chat.id);
      assert.equal(snap.turnActivity?.liveMediaJobs?.length, 3);

      const observerRef = active.pilotMediaObserver;
      await service.close();
      assert.equal(observerRef?.isStopped(), true);
    } finally {
      releaseStream();
      setPilotMediaTaskObserver(store.directory, undefined);
    }
  } finally {
    await rm(tmpStoreDir, { recursive: true, force: true });
  }
});

test('OPEND-7941: stopPilot stops pilotMediaObserver immediately before awaiting cancel confirmation', async () => {
  const tmpStoreDir = await mkdtemp(path.join(os.tmpdir(), 'om-test-stop-pilot-7941-'));
  let releaseStream!: () => void;
  const streamBlocked = new Promise<void>(resolve => { releaseStream = resolve; });

  try {
    const store = new WorkspaceStore(tmpStoreDir);
    setPilotMediaTaskObserver(store.directory, async ({ remoteTaskId }) => ({
      remoteTaskId,
      status: 'running',
      stage: 'generating',
    }));

    const service = new SuperAgentConversations(store, { pilotStopConfirmMs: 100 });
    try {
      const chat = await service.create({ engine: 'pilot', intent: 'game' });
      const t0 = Date.now();
      await (service as unknown as {
        changeChat: (id: string, fn: (c: Record<string, unknown>) => void) => Promise<unknown>;
      }).changeChat(chat.id, c => {
        c.state = 'running';
        c.runtimeId = 'pilot';
        c.threadId = 'pilot-sess-stop';
        c.remote = {
          session: { id: 'pilot-sess-stop', mounts: [] },
          cursor: { sessionId: 'pilot-sess-stop', value: '1' },
          activeInput: {
            sessionId: 'pilot-sess-stop',
            requestId: 'req-turn-stop',
            startedAt: t0,
            settledReplies: 0,
          },
        };
        c.turnActivity = {
          phase: 'thinking',
          startedAt: t0,
          updatedAt: t0,
          liveMediaJobs: [
            {
              id: 'req-stop-1',
              requestId: 'req-stop-1',
              remoteTaskId: 'amr_stop_1',
              remoteEndpoint: 'audio',
              modality: 'audio',
              title: 'Stoppable Audio',
              state: 'running',
              stage: 'submitting',
              startedAt: t0,
              acceptedAt: t0,
              updatedAt: t0,
            },
          ],
        };
      });

      const mockClient: PilotInputClient = {
        sendInput: async () => { throw new Error('unused'); },
        getInput: async () => ({ requestId: 'req-turn-stop', state: 'processing', finalCursor: null, reason: null }),
        events: blockedEventStream(streamBlocked) as never,
        readHistory: async () => ({ items: [], next: null }),
        waitForInput: async (_sessionId, requestId) => {
          await streamBlocked;
          return { requestId, state: 'cancelled', finalCursor: null, reason: 'stopped' };
        },
      };
      const lease = {
        grant: {
          id: 'g-stop',
          token: `amr-grant-${'s'.repeat(43)}`,
          actor: 'actor-stop',
          workspace: 'ws-stop',
          expires: '9999-01-01T00:00:00Z',
        },
        client: mockClient as never,
        revoke: async () => {},
        release: () => {},
      };
      const runtime = {
        origin: 'http://127.0.0.1:4173',
        phase1: () => { throw new Error('unused'); },
        pilotAccess: {
          sessionKey: 'sess-key-stop',
          open: async () => lease,
          adopt: async () => lease,
          discard: async () => {},
        },
      };

      await (service as unknown as {
        pickUpPilotTurn: (id: string, rt: unknown) => Promise<void>;
      }).pickUpPilotTurn(chat.id, runtime);
      const active = service.active.get(chat.id) as unknown as {
        pilotMediaObserver?: { isStopped(): boolean };
      } | undefined;
      assert.ok(active?.pilotMediaObserver);
      const observerRef = active.pilotMediaObserver;
      assert.equal(observerRef.isStopped(), false);

      const stopPromise = service.stop(chat.id);
      assert.equal(observerRef.isStopped(), true, 'stopPilot must stop pilotMediaObserver immediately');
      releaseStream();
      await stopPromise;
    } finally {
      releaseStream();
      await service.close();
      setPilotMediaTaskObserver(store.directory, undefined);
    }
  } finally {
    await rm(tmpStoreDir, { recursive: true, force: true });
  }
});

test('OPEND-7941: createCloudBridge binds per-owner pilot media task observer and clears it on bridge.close()', async () => {
  const tmpDataDir = await mkdtemp(path.join(os.tmpdir(), 'om-test-bridge-7941-'));
  try {
    const owner = {
      workspaceId: '11111111-1111-4111-8111-111111111111',
      userId: '22222222-2222-4222-8222-222222222222',
    };
    const bridge = await createCloudBridge(
      {
        dataDir: tmpDataDir,
        publicOrigin: 'https://cloud.test',
        observeMediaTask: async (_owner, input) => ({
          remoteTaskId: input.remoteTaskId,
          status: 'running',
          stage: 'generating',
        }),
      },
      {},
    );
    const ownerDir = cloudDataDir(tmpDataDir, owner);
    await bridge.getShelfBinding(owner, 'nonexistent-game-id').catch(() => {
      // fail-open: nonexistent game lookup only initializes the owner store directory
      return undefined;
    });
    const bound = getPilotMediaTaskObserver(ownerDir);
    assert.ok(bound, 'Expected storeFor(owner) to register per-owner Pilot media task observer');
    const observed = await bound({ endpoint: 'audio', remoteTaskId: 'amr_b1' });
    assert.equal(observed?.status, 'running');
    assert.equal(observed?.stage, 'generating');

    await bridge.close();
    assert.equal(getPilotMediaTaskObserver(ownerDir), undefined, 'bridge.close() must clear every store observer binding');
  } finally {
    await rm(tmpDataDir, { recursive: true, force: true });
  }
});

test('keeps the exact source file on a canvas image-to-video submission', async () => {
  const jobs: PilotMediaJobUpdate[] = [];
  const translator = createPilotEventTranslator(() => {}, 'canvas-turn', undefined, {
    onMediaJobs: updates => { jobs.push(...updates); },
  });
  const path = '/workspace/projects/_outputs/assets/puppy.png';
  await translator.apply({ kind: 'settled', event: assistant('1', '', [{
    id: 'call', name: 'opendesign_capability_run',
    arguments: { requestId: 'animate', capabilityId: 'image-to-video', name: '金毛幼犬动起来', reference_images: [path] },
  }]) });
  assert.deepEqual(jobs[0].referencePaths, [path]);
  assert.equal(jobs[0].title, '金毛幼犬动起来');
  await translator.apply({ kind: 'settled', event: settled('2', {
    type: 'tool', entryId: 2, callId: 'call', name: 'opendesign_capability_run', outcome: 'ok',
    text: JSON.stringify({ ok: true, job: { id: 'job', requestId: 'animate', modality: 'video',
      state: 'completed', title: 'puppy.mp4', targetFilename: 'assets/puppy.mp4' } }),
  }) });
  assert.equal(jobs.at(-1)?.state, 'completed');
  assert.equal(jobs.at(-1)?.title, '金毛幼犬动起来');
});
