import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { uuidForRequest } from '../../gateway/request-uuid.ts';
import { normalizeChannelConfig } from '../../shared/channels.ts';
import {
  createCloudChannelBridgeMethods,
} from '../../src/channels/cloud-bridge-turn.ts';
import {
  createTurnJobConsumerHandler,
  createWorkerTurnJobBridge,
  runWithChannelInboundContext,
} from '../../src/channels/cloud-turn-job-bridge.ts';
import {
  decodeCallbackMediaPayload,
  encodeCallbackMediaPayload,
  MAX_TURN_JOB_COVER_IMAGE_BYTES,
  MAX_TURN_JOB_MEDIA_BYTES,
  MAX_TURN_JOB_MEDIA_ITEMS,
} from '../../src/channels/codecs/turn-job-media.ts';
import { createLocalChannelCoordinator } from '../../src/channels/stores/redis-coord.ts';
import { createInMemoryCloudTurnJobPort } from '../../src/channels/turn-job-port.ts';
import { PERSONAL_AGENT_SESSION_ID, type ChannelUploadedAttachment, type DecryptedChannel, type OutboundChannelMessage } from '../../src/channels/types.ts';
import { isCloudError } from '../../src/contracts/errors.ts';
import {
  deliverChannelCallback,
  startChannelsWorker,
  validateChannelsWorkerEncryptionKey,
} from '../../src/entrypoints/worker-channels.ts';
import { runWorkerEntrypoint } from '../../src/entrypoints/worker.ts';
import { nodeHttpFetch } from '../harness/channel-simulator.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('channel follow-up rejects with 409 CHAT_BUSY instead of returning previous turn when active chat is busy', async () => {
  let createCalls = 0;
  const manager = {
    start: async () => { throw new Error('CHAT_TURN_HELD_ELSEWHERE'); },
    get: async (chatId: string) => ({
      id: chatId,
      title: 'Existing task',
      state: 'running',
      messages: [],
      artifacts: [],
      approvals: [],
      updatedAt: new Date().toISOString(),
    }),
    list: async () => [],
    createAndStart: async () => {
      createCalls += 1;
      throw new Error('must not create');
    },
    saveUploadedFile: async () => ({ id: 'upload', name: 'x', mimeType: 'text/plain' }),
    stop: async () => {},
    answer: async () => ({}),
    update: async () => ({}),
  } as never;
  const bridge = createCloudChannelBridgeMethods({
    isClosing: () => false,
    resolveOwnerSessionContext: async () => ({ directory: '/tmp', manager, createRuntime: () => ({}) }),
    ensureOwnerTrackingActor: async () => undefined,
    runWithTrackingActor: async (_actor, _dir, fn) => fn(),
    digestChat: () => 'digest',
  });
  await assert.rejects(
    () =>
      bridge.runChannelSuperAgentTurn(
        { workspaceId: '11111111-1111-4111-8111-111111111111', userId: '22222222-2222-4222-8222-222222222222' },
        undefined,
        { chatId: 'chat-active', title: 'Follow up', text: 'status', requestId: 'req-active' },
      ),
    (err: unknown) =>
      isCloudError(err)
      && err.status === 409
      && err.details?.errorCode === 'CHAT_BUSY'
      && err.details?.chatId === 'chat-active',
  );
  assert.equal(createCalls, 0);
});

test('running direct turns persist the chat before polling and clear heartbeat on poll failure', async () => {
  const port = createInMemoryCloudTurnJobPort();
  const events: string[] = [];
  const originalSetInterval = globalThis.setInterval;
  const originalClearInterval = globalThis.clearInterval;
  let cleared = false;
  globalThis.setInterval = ((callback: () => void) => ({ callback })) as never;
  globalThis.clearInterval = (() => { cleared = true; }) as never;
  try {
    const handler = createTurnJobConsumerHandler({
      turnJobs: port,
      routerDeps: {
        store: {
          upsertSession: async (input: { superAgentChatId: string }) => {
            events.push(`persist:${input.superAgentChatId}`);
            return {};
          },
        } as never,
        coordinator: createLocalChannelCoordinator(),
        runner: {} as never,
        publicOrigin: 'https://cloud.example.test',
      },
      runner: {
        runTurn: async () => ({ chatId: 'chat-running', state: 'running', assistantText: '', artifacts: [], approvals: [] }),
        getChat: async () => {
          events.push('poll');
          throw new Error('worker unavailable');
        },
      } as never,
      sessions: {} as never,
    });
    const job = await port.submit({
      idempotencyKey: 'running-direct-1',
      workspaceId: 'ws-1',
      channelId: 'ch-1',
      payload: {
        kind: 'run_turn',
        owner: { workspaceId: 'ws-1', ownerId: 'owner-1' },
        input: {
          channelId: 'ch-1',
          title: 'Running task',
          text: 'continue',
          requestId: 'running-direct-1',
          inboundContext: {
            platform: 'feishu', chatId: 'external-1', threadKey: 'external-1', senderId: 'sender-1', chatType: 'dm',
          },
        },
      },
    });
    await handler(job);
    assert.deepEqual(events, ['persist:chat-running', 'poll']);
    assert.equal(cleared, true);
  } finally {
    globalThis.setInterval = originalSetInterval;
    globalThis.clearInterval = originalClearInterval;
  }
});

test('worker encryption startup is fail-closed', () => {
  assert.throws(() => validateChannelsWorkerEncryptionKey({}), /ENCRYPTION_KEY/);
  validateChannelsWorkerEncryptionKey({ CHANNEL_CREDENTIAL_ENCRYPTION_KEY: 'v2:' + 'x'.repeat(32) });
});

test('worker exposes health and readiness probes', async () => {
  const worker = startChannelsWorker({ port: 0, host: '127.0.0.1' });
  const { port } = await worker.ready;
  assert.equal((await nodeHttpFetch(`http://127.0.0.1:${port}/healthz`)).status, 200);
  assert.equal((await nodeHttpFetch(`http://127.0.0.1:${port}/readyz`)).status, 200);
  await worker.shutdown();
});

test('worker.ts dispatches WORKER_ROLE=channels and package.json exposes worker:channels script', async () => {
  const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
    scripts?: Record<string, string>;
  };
  assert.equal(
    pkg.scripts?.['worker:channels'],
    'WORKER_ROLE=channels node --experimental-strip-types src/entrypoints/worker.ts',
  );

  const handle = await runWorkerEntrypoint({
    WORKER_ROLE: 'channels',
    NODE_ENV: 'test',
    PORT: '0',
    BIND_HOST: '127.0.0.1',
    CHANNEL_CREDENTIAL_ENCRYPTION_KEY: 'v1:' + 'k'.repeat(32),
    CHANNELS_WORKER_NO_EXIT: '1',
  });
  assert.equal(handle.role, 'channels');
  assert.ok('port' in handle && handle.port > 0);
  try {
    const hz = await nodeHttpFetch(`http://127.0.0.1:${handle.port}/healthz`);
    assert.equal(hz.status, 200);
    const rz = await nodeHttpFetch(`http://127.0.0.1:${handle.port}/readyz`);
    assert.equal(rz.status, 200);
  } finally {
    await handle.close('test-complete');
  }
});

test('durable turn port deduplicates submissions, consumes jobs, and enforces consumer authorization', async () => {
  const port = createInMemoryCloudTurnJobPort();
  const first = await port.submit({ idempotencyKey: 'same', workspaceId: 'w', channelId: 'c', payload: { text: 'hi' } });
  const second = await port.submit({ idempotencyKey: 'same', workspaceId: 'w', channelId: 'c', payload: { text: 'duplicate' } });
  assert.equal(first.id, second.id);
  const callback = await port.enqueueCallback!({ deliveryId: 'd', jobId: first.id, channelId: 'c', payload: { ok: true } });
  assert.equal((await port.enqueueCallback!({ deliveryId: 'd', jobId: first.id, channelId: 'c', payload: {} })).deliveryId, callback.deliveryId);
  assert.equal((await port.claimPendingCallbacks!(1)).length, 1);

  // Full worker-bridge <-> API consumer round-trip for direct turn, deploy, Odi session, and authz denial
  const livePort = createInMemoryCloudTurnJobPort();
  const upsertedSessions: string[] = [];
  const bridge = createWorkerTurnJobBridge(livePort, { syncTimeoutMs: 5_000 });
  const consumerHandler = createTurnJobConsumerHandler({
    turnJobs: livePort,
    routerDeps: {
      store: {
        upsertSession: async (input: {
          channelId: string;
          externalThreadKey: string;
          externalChatId: string;
          externalSenderId: string;
          externalSenderName?: string | null;
          superAgentChatId: string;
          contextMeta?: Record<string, unknown> | null;
        }) => {
          upsertedSessions.push(input.superAgentChatId);
          return {
            id: 'sess-rec-1',
            channelId: input.channelId,
            externalThreadKey: input.externalThreadKey,
            externalChatId: input.externalChatId,
            externalSenderId: input.externalSenderId,
            externalSenderName: input.externalSenderName ?? null,
            superAgentChatId: input.superAgentChatId,
            contextMeta: input.contextMeta ?? null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
        },
      } as never,
      coordinator: createLocalChannelCoordinator(),
      runner: bridge.runner,
      publicOrigin: 'https://cloud.example.test',
    },
    runner: {
      runTurn: async (_owner, input) => ({
        chatId: input.chatId ?? 'sa-consumed-1',
        state: 'idle',
        assistantText: `Consumed: ${input.text}`,
        artifacts: [],
        approvals: [],
      }),
      stopTurn: async () => {},
      answerApproval: async (_o, chatId) => ({
        chatId,
        state: 'idle',
        assistantText: 'Approved',
        artifacts: [],
        approvals: [],
      }),
      getChat: async () => null,
    },
    deploy: {
      publishProject: async () => ({
        targetKind: 'game',
        projectId: 'proj-1',
        status: 'published',
        url: 'https://play.example.test/proj-1',
        message: 'Published',
      }),
      getPublicationStatus: async () => ({
        targetKind: 'game',
        projectId: 'proj-1',
        status: 'published',
        message: 'Live',
      }),
      stopPublication: async () => ({
        targetKind: 'game',
        projectId: 'proj-1',
        status: 'stopped',
        message: 'Stopped',
      }),
    },
    sessions: {
      listSessions: async () => [{
        chatId: 'sa-odi-1',
        title: 'Odi Task',
        state: 'idle',
        updatedAt: new Date().toISOString(),
        messageCount: 1,
        artifactCount: 0,
        pendingApprovalCount: 0,
      }],
      inspectSession: async () => null,
      searchSessions: async () => [],
      createAndRunSession: async () => ({ chatId: 'sa-odi-2', state: 'idle', assistantText: 'created', artifacts: [], approvals: [] }),
      sendToSession: async () => ({ chatId: 'sa-odi-1', state: 'idle', assistantText: 'sent', artifacts: [], approvals: [] }),
      stopSession: async () => {},
      answerSessionApproval: async () => ({ chatId: 'sa-odi-1', state: 'idle', assistantText: 'approved', artifacts: [], approvals: [] }),
      renameSession: async () => true,
    },
    authorizeActor: async (owner) => (
      owner.ownerId === 'viewer-blocked'
        ? { allowed: false, reason: 'workspace_write_forbidden' }
        : { allowed: true }
    ),
  });

  const consumer = livePort.startConsumer!(consumerHandler, { pollIntervalMs: 20 });
  try {
    // 1. Direct async turn enqueues job -> consumer runs -> enqueues formatted platform callback
    const submitted = await bridge.runner.runTurn(
      { workspaceId: 'ws-1', ownerId: 'owner-1' },
      {
        channelId: 'ch-1',
        title: 'Test turn',
        text: 'Make a runner game',
        requestId: 'req-direct-1',
        inboundContext: {
          platform: 'feishu',
          chatId: 'oc-1',
          threadKey: 'oc-1',
          senderId: 'ou-1',
          chatType: 'group',
        },
      },
    );
    assert.equal(submitted.state, 'running');

    // Wait for callback to appear
    let deliveredPayload: OutboundChannelMessage | null = null;
    for (let i = 0; i < 40; i += 1) {
      const pending = await livePort.claimPendingCallbacks!(5);
      if (pending.length > 0) {
        deliveredPayload = pending[0]!.payload as OutboundChannelMessage;
        break;
      }
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.ok(deliveredPayload, 'Expected consumer to enqueue formatted callback');
    assert.match(deliveredPayload.text, /Consumed: Make a runner game/);
    assert.deepEqual(upsertedSessions, ['sa-consumed-1']);

    // 2. Deploy & Odi session tools round-trip synchronously through the consumer
    const pub = await bridge.deploy.publishProject(
      { workspaceId: 'ws-1', ownerId: 'owner-1' },
      { targetKind: 'game', projectId: 'proj-1', requireApproval: false, channelPlatform: 'feishu' },
    );
    assert.equal(pub.status, 'published');
    assert.equal(pub.url, 'https://play.example.test/proj-1');

    const listed = await bridge.sessions.listSessions({ workspaceId: 'ws-1', ownerId: 'owner-1' });
    assert.equal(listed.length, 1);
    assert.equal(listed[0]!.chatId, 'sa-odi-1');

    // 3. Unauthorized viewer turn job fails and enqueues forbidden error callback
    const blocked = await bridge.runner.runTurn(
      { workspaceId: 'ws-1', ownerId: 'viewer-blocked' },
      {
        channelId: 'ch-1',
        title: 'Blocked turn',
        text: 'Should be rejected',
        requestId: 'req-blocked-1',
        inboundContext: {
          platform: 'feishu',
          chatId: 'oc-1',
          threadKey: 'oc-1',
          senderId: 'ou-viewer',
          chatType: 'group',
        },
      },
    );
    assert.equal(blocked.chatId, uuidForRequest('og-chat', 'req-blocked-1'));
    let failedJob = await livePort.getJobByChatId!(blocked.chatId);
    for (let i = 0; i < 40 && failedJob?.status !== 'failed'; i += 1) {
      await new Promise((r) => setTimeout(r, 25));
      failedJob = await livePort.getJobByChatId!(blocked.chatId);
    }
    assert.equal(failedJob?.status, 'failed');
    assert.notEqual(failedJob?.id, blocked.chatId);
    assert.equal(failedJob?.error, 'workspace_write_forbidden');
  } finally {
    await consumer.stop();
  }
});

test('polling consumer keeps control jobs responsive while async turns are in flight', async () => {
  const port = createInMemoryCloudTurnJobPort();
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  await port.submit({ idempotencyKey: 'async-1', workspaceId: 'w', channelId: 'c', payload: { kind: 'pa_start_async' } });
  await port.submit({ idempotencyKey: 'async-2', workspaceId: 'w', channelId: 'c', payload: { kind: 'pa_start_async' } });
  await port.submit({ idempotencyKey: 'list-1', workspaceId: 'w', channelId: 'c', payload: { kind: 'pa_list_sessions' } });
  const started = Date.now();
  const consumer = port.startConsumer!(async (job) => {
    const kind = (job.payload as { kind: string }).kind;
    if (kind === 'pa_start_async') await blocked;
    await port.completeJob!(job.id, kind);
  }, { pollIntervalMs: 5, concurrency: 4 });
  try {
    for (let i = 0; i < 40; i += 1) {
      const listJob = [...port.jobs.values()].find((job) => job.idempotencyKey === 'list-1');
      if (listJob?.status === 'completed') break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const list = [...port.jobs.values()].find((job) => job.idempotencyKey === 'list-1');
    assert.equal(list?.status, 'completed');
    assert.ok(Date.now() - started < 500);
  } finally {
    release();
    await consumer.stop();
  }
});

test('deliverChannelCallback retries transient failures with bounded exponential backoff up to maxAttempts=5', async () => {
  const port = createInMemoryCloudTurnJobPort();
  await port.enqueueCallback!({
    deliveryId: 'cb-retry-1',
    jobId: 'job-retry-1',
    channelId: 'ch-1',
    payload: { deliveryUrl: 'https://callback.example.test/hook', text: 'hello' },
  });

  // 1st attempt fails -> scheduled back to pending with attempts=1 and future nextAttemptAt
  const [attempt1] = await port.claimPendingCallbacks!(1);
  assert.ok(attempt1);
  assert.equal(attempt1.attempts, 1);

  let webhookCalls = 0;
  const firstOutcome = await deliverChannelCallback(attempt1, {
    turnJobs: port,
    store: { getByIdPublic: async () => null },
    workerId: 'worker-test',
    maxAttempts: 5,
    retryBaseMs: 50,
    retryMaxMs: 500,
    fetchImpl: (async () => {
      webhookCalls += 1;
      return new Response('unavailable', { status: 503 });
    }) as typeof fetch,
  });
  assert.equal(firstOutcome, 'retrying');
  const afterFirst = await port.getCallback!('cb-retry-1');
  assert.equal(afterFirst?.status, 'pending');
  assert.equal(afterFirst?.attempts, 1);
  assert.ok(afterFirst?.nextAttemptAt && Date.parse(afterFirst.nextAttemptAt) > Date.now() - 10);

  // Immediately re-polling must skip because nextAttemptAt has not elapsed yet
  assert.equal((await port.claimPendingCallbacks!(1)).length, 0);

  // Wait for backoff window -> 2nd attempt succeeds -> delivered
  await new Promise((resolve) => setTimeout(resolve, 75));
  const [attempt2] = await port.claimPendingCallbacks!(1);
  assert.ok(attempt2);
  assert.equal(attempt2.attempts, 2);

  const secondOutcome = await deliverChannelCallback(attempt2, {
    turnJobs: port,
    store: { getByIdPublic: async () => null },
    workerId: 'worker-test',
    maxAttempts: 5,
    retryBaseMs: 50,
    retryMaxMs: 500,
    fetchImpl: (async () => {
      webhookCalls += 1;
      return new Response('ok', { status: 200 });
    }) as typeof fetch,
  });
  assert.equal(secondOutcome, 'delivered');
  assert.equal(webhookCalls, 2);
  const afterSecond = await port.getCallback!('cb-retry-1');
  assert.equal(afterSecond?.status, 'delivered');
  assert.equal(afterSecond?.nextAttemptAt, undefined);
  assert.equal(afterSecond?.error, undefined);

  // Terminal failure after maxAttempts=5 consecutive failures
  await port.enqueueCallback!({
    deliveryId: 'cb-retry-terminal',
    jobId: 'job-retry-terminal',
    channelId: 'ch-1',
    payload: { deliveryUrl: 'https://callback.example.test/fail', text: 'boom' },
  });
  let lastOutcome: 'delivered' | 'retrying' | 'failed' = 'retrying';
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const [claimed] = await port.claimPendingCallbacks!(1);
    assert.ok(claimed, `Expected claim on attempt ${attempt}`);
    assert.equal(claimed.attempts, attempt);
    lastOutcome = await deliverChannelCallback(claimed, {
      turnJobs: port,
      store: { getByIdPublic: async () => null },
      workerId: 'worker-test',
      maxAttempts: 5,
      retryBaseMs: 1,
      retryMaxMs: 1,
      fetchImpl: (async () => new Response('fail', { status: 500 })) as typeof fetch,
    });
    if (attempt < 5) {
      assert.equal(lastOutcome, 'retrying');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
  assert.equal(lastOutcome, 'failed');
  const terminal = await port.getCallback!('cb-retry-terminal');
  assert.equal(terminal?.status, 'failed');
  assert.equal(terminal?.attempts, 5);
  assert.equal(terminal?.nextAttemptAt, undefined);
  assert.equal((await port.claimPendingCallbacks!(1)).length, 0);
});

test('deliverChannelCallback records an outbound audit row after delivery', async () => {
  const port = createInMemoryCloudTurnJobPort();
  const rows: Array<{ direction: string; status: string }> = [];
  const cb = await port.enqueueCallback!({ deliveryId: 'cb-audit', jobId: 'job-audit', channelId: 'ch-audit', payload: { deliveryUrl: 'https://callback.test', chatId: 'chat-1', text: 'done' } });
  const outcome = await deliverChannelCallback(cb, {
    turnJobs: port,
    store: {
      getByIdPublic: async () => null,
      recordMessage: async (input) => { rows.push({ direction: input.direction, status: input.status }); return {} as never; },
    },
    workerId: 'worker-test',
    fetchImpl: (async () => new Response('ok', { status: 200 })) as typeof fetch,
  });
  assert.equal(outcome, 'delivered');
  assert.deepEqual(rows, [{ direction: 'outbound', status: 'sent' }]);
});

test('deliverChannelCallback stays delivered when outbound audit persistence fails', async () => {
  const port = createInMemoryCloudTurnJobPort();
  const cb = await port.enqueueCallback!({
    deliveryId: 'cb-audit-fail',
    jobId: 'job-audit-fail',
    channelId: 'ch-audit',
    payload: { deliveryUrl: 'https://callback.test', chatId: 'chat-1', text: 'done' },
  });
  let retries = 0;
  const outcome = await deliverChannelCallback(cb, {
    turnJobs: {
      ...port,
      scheduleCallbackRetry: async () => {
        retries += 1;
        return null;
      },
    },
    store: {
      getByIdPublic: async () => null,
      recordMessage: async () => { throw new Error('database unavailable'); },
    },
    workerId: 'worker-test',
    fetchImpl: (async () => new Response('ok', { status: 200 })) as typeof fetch,
  });
  assert.equal(outcome, 'delivered');
  assert.equal(retries, 0);
  assert.equal((await port.getCallback!('cb-audit-fail'))?.status, 'delivered');
});

test('turn-job media codec preserves PNG bytes via bounded base64 and rejects invalid/oversized payloads', () => {
  const pngBytes = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ]);
  const encoded = encodeCallbackMediaPayload({
    text: 'Here is your image',
    media: [{ kind: 'image', filename: 'card.png', mimeType: 'image/png', bytes: pngBytes }],
  }) as { media: Array<{ bytes?: unknown; bytesBase64?: string }> };
  assert.equal(encoded.media[0]!.bytes, undefined);
  assert.equal(typeof encoded.media[0]!.bytesBase64, 'string');

  const jsonRoundTripped = JSON.parse(JSON.stringify(encoded));
  const decoded = decodeCallbackMediaPayload(jsonRoundTripped) as {
    media: Array<{ bytes?: Uint8Array; bytesBase64?: string }>;
  };
  assert.equal(decoded.media[0]!.bytesBase64, undefined);
  assert.ok(decoded.media[0]!.bytes instanceof Uint8Array);
  assert.deepEqual(Buffer.from(decoded.media[0]!.bytes!), pngBytes);

  // Legacy JSON-serialized Buffer fallback
  const legacyDecoded = decodeCallbackMediaPayload(JSON.parse(JSON.stringify({
    media: [{ kind: 'image', filename: 'legacy.png', mimeType: 'image/png', bytes: pngBytes }],
  }))) as { media: Array<{ bytes?: Uint8Array }> };
  assert.ok(legacyDecoded.media[0]!.bytes instanceof Uint8Array);
  assert.deepEqual(Buffer.from(legacyDecoded.media[0]!.bytes!), pngBytes);

  // Oversized and malformed rejection
  assert.throws(
    () => encodeCallbackMediaPayload({
      media: [{ kind: 'file', filename: 'big.bin', mimeType: 'application/octet-stream', bytes: Buffer.alloc(MAX_TURN_JOB_MEDIA_BYTES + 1) }],
    }),
    /exceeds/,
  );
  assert.throws(
    () => decodeCallbackMediaPayload({
      media: [{ kind: 'image', filename: 'bad.png', mimeType: 'image/png', bytesBase64: '!!!not-base64!!!' }],
    }),
    /malformed/,
  );

  // Video cover thumbnail bytes + durationMs round-trip safely through base64 codec
  const coverJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  const videoEncoded = encodeCallbackMediaPayload({
    text: 'Video ready',
    media: [{
      kind: 'video',
      filename: 'promo.mp4',
      mimeType: 'video/mp4',
      bytes: pngBytes,
      durationMs: 15_000,
      coverImageBytes: coverJpeg,
      coverImageMimeType: 'image/jpeg',
    }],
  }) as { media: Array<{ coverImageBytes?: unknown; coverImageBytesBase64?: string; durationMs?: number }> };
  assert.equal(videoEncoded.media[0]!.coverImageBytes, undefined);
  assert.equal(typeof videoEncoded.media[0]!.coverImageBytesBase64, 'string');
  assert.equal(videoEncoded.media[0]!.durationMs, 15_000);

  const videoDecoded = decodeCallbackMediaPayload(JSON.parse(JSON.stringify(videoEncoded))) as {
    media: Array<{ coverImageBytes?: Uint8Array; coverImageBytesBase64?: string; durationMs?: number }>;
  };
  assert.equal(videoDecoded.media[0]!.coverImageBytesBase64, undefined);
  assert.ok(videoDecoded.media[0]!.coverImageBytes instanceof Uint8Array);
  assert.deepEqual(Buffer.from(videoDecoded.media[0]!.coverImageBytes!), coverJpeg);
  assert.equal(videoDecoded.media[0]!.durationMs, 15_000);

  // Oversized cover image, excessive item count, and cumulative payload cap rejections
  assert.throws(
    () => encodeCallbackMediaPayload({
      media: [{
        kind: 'video',
        filename: 'big-cover.mp4',
        mimeType: 'video/mp4',
        bytes: pngBytes,
        coverImageBytes: Buffer.alloc(MAX_TURN_JOB_COVER_IMAGE_BYTES + 1),
      }],
    }),
    /exceeds/,
  );
  assert.throws(
    () => encodeCallbackMediaPayload({
      media: Array.from({ length: MAX_TURN_JOB_MEDIA_ITEMS + 1 }, (_, i) => ({
        kind: 'file',
        filename: `f-${i}.bin`,
        mimeType: 'application/octet-stream',
        bytes: pngBytes,
      })),
    }),
    /item count exceeds/,
  );
  assert.throws(
    () => encodeCallbackMediaPayload(
      {
        media: Array.from({ length: 7 }, (_, i) => ({
          kind: 'file',
          filename: `c-${i}.bin`,
          mimeType: 'application/octet-stream',
          bytes: Buffer.alloc(128),
        })),
      },
      128,
    ),
    /cumulative media exceeds/,
  );
});

test('worker bridge supports uploadAttachment, run_turn attachments pass-through, and startAsyncSession exceeding syncTimeoutMs', async () => {
  const port = createInMemoryCloudTurnJobPort();
  const receivedRunAttachments: ChannelUploadedAttachment[][] = [];
  const receivedUploadNames: string[] = [];
  const upsertedSessions: Array<{ superAgentChatId: string; contextMeta?: Record<string, unknown> | null }> = [];
  const bridge = createWorkerTurnJobBridge(port, {
    syncTimeoutMs: 60,
    asyncTimeoutMs: 5_000,
    asyncPollIntervalMs: 20,
  });

  const consumerHandler = createTurnJobConsumerHandler({
    turnJobs: port,
    routerDeps: {
      store: {
        upsertSession: async (input: {
          channelId: string;
          externalThreadKey: string;
          externalChatId: string;
          externalSenderId: string;
          externalSenderName?: string | null;
          superAgentChatId: string;
          contextMeta?: Record<string, unknown> | null;
        }) => {
          upsertedSessions.push({
            superAgentChatId: input.superAgentChatId,
            contextMeta: input.contextMeta,
          });
          return {
            id: 'sess-async-1',
            ...input,
            externalSenderName: input.externalSenderName ?? null,
            contextMeta: input.contextMeta ?? null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
        },
      } as never,
      coordinator: createLocalChannelCoordinator(),
      runner: bridge.runner,
      publicOrigin: 'https://ws.example.test',
    },
    runner: {
      uploadAttachment: async (_owner, input) => {
        receivedUploadNames.push(`${input.filename}:${input.bytes.byteLength}`);
        return {
          id: 'att-uploaded-1',
          kind: 'image',
          title: input.filename,
          mimeType: input.mimeType,
          sizeBytes: input.bytes.byteLength,
        };
      },
      runTurn: async (_owner, input) => {
        receivedRunAttachments.push(input.attachments ?? []);
        return {
          chatId: 'sa-attach-1',
          state: 'idle',
          assistantText: `Saw ${input.attachments?.length ?? 0} attachment(s)`,
          artifacts: [],
          approvals: [],
        };
      },
      stopTurn: async () => {},
      answerApproval: async (_o, chatId) => ({ chatId, state: 'idle', assistantText: 'ok', artifacts: [], approvals: [] }),
      getChat: async () => null,
    },
    sessions: {
      listSessions: async () => [],
      inspectSession: async () => null,
      searchSessions: async () => [],
      createAndRunSession: async (_owner, input) => {
        receivedRunAttachments.push(input.attachments ?? []);
        // Deliberately exceed syncTimeoutMs (60ms)
        await new Promise((resolve) => setTimeout(resolve, 220));
        return {
          chatId: 'sa-long-odi-1',
          state: 'idle',
          assistantText: 'Long Odi task completed!',
          artifacts: [],
          approvals: [],
        };
      },
      sendToSession: async () => ({ chatId: 'sa-long-odi-1', state: 'idle', assistantText: 'sent', artifacts: [], approvals: [] }),
      stopSession: async () => {},
      answerSessionApproval: async () => ({ chatId: 'sa-long-odi-1', state: 'idle', assistantText: 'approved', artifacts: [], approvals: [] }),
      renameSession: async () => true,
    },
  });

  const consumer = port.startConsumer!(consumerHandler, { pollIntervalMs: 15 });
  try {
    // 1. uploadAttachment round-trips bytes cleanly and feeds run_turn
    const uploaded = await bridge.runner.uploadAttachment!(
      { workspaceId: 'ws-1', ownerId: 'owner-1' },
      { filename: 'sketch.png', mimeType: 'image/png', bytes: Buffer.from([1, 2, 3, 4, 5]) },
    );
    assert.deepEqual(receivedUploadNames, ['sketch.png:5']);
    assert.equal(uploaded.id, 'att-uploaded-1');

    await bridge.runner.runTurn(
      { workspaceId: 'ws-1', ownerId: 'owner-1' },
      {
        channelId: 'ch-1',
        title: 'Direct with attachment',
        text: 'Use this image',
        requestId: 'req-with-att-1',
        attachments: [uploaded],
      },
    );

    // 2. startAsyncSession returns immediately and completes past syncTimeoutMs=60ms
    const settledResults: string[] = [];
    const inboundCtx = {
      platform: 'feishu' as const,
      chatId: 'oc-odi-long',
      threadKey: 'oc-odi-long',
      senderId: 'ou-owner',
      chatType: 'dm' as const,
      durableCallbackHandled: false,
    };
    const startedAt = Date.now();
    const started = await runWithChannelInboundContext(inboundCtx, () =>
      bridge.sessions.startAsyncSession!(
        { workspaceId: 'ws-1', ownerId: 'owner-1' },
        {
          title: 'Long Odi task',
          text: 'Generate a full game',
          requestId: 'req-odi-long-1',
          attachments: [uploaded],
        },
        async (res) => {
          settledResults.push(res.assistantText);
        },
      ),
    );
    assert.equal(started.state, 'running');
    assert.equal(inboundCtx.durableCallbackHandled, true);
    assert.ok(Date.now() - startedAt < 100, 'startAsyncSession must return immediately without blocking on syncTimeoutMs');

    let cbPayload: OutboundChannelMessage | null = null;
    for (let i = 0; i < 60; i += 1) {
      const claimed = await port.claimPendingCallbacks!(5);
      if (claimed.length > 0) {
        cbPayload = claimed[0]!.payload as OutboundChannelMessage;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.ok(cbPayload, 'Expected durable callback from long-running pa_start_async');
    assert.match(cbPayload.text, /Long Odi task completed!/);
    assert.ok(
      cbPayload.links?.some((l) => l.url === 'https://ws.example.test/odi'),
      `Expected /odi link in async Odi callback, got: ${JSON.stringify(cbPayload.links)}`,
    );
    assert.equal(upsertedSessions[0]?.superAgentChatId, PERSONAL_AGENT_SESSION_ID);
    assert.equal(upsertedSessions[0]?.contextMeta?.activeWorkerChatId, 'sa-long-odi-1');
    assert.equal(receivedRunAttachments.length, 2);
    assert.equal(receivedRunAttachments[0]![0]?.id, 'att-uploaded-1');
    assert.equal(receivedRunAttachments[1]![0]?.id, 'att-uploaded-1');

    // Give detached onSettled watcher one beat to finish
    for (let i = 0; i < 30 && settledResults.length === 0; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.deepEqual(settledResults, ['Long Odi task completed!']);
  } finally {
    await consumer.stop();
  }
});

test('startAsyncSession and createCloudChannelBridgeMethods derive the exact same deterministic Super-Agent chatId from requestId (OPEND-8903)', async () => {
  const port = createInMemoryCloudTurnJobPort();
  const bridge = createWorkerTurnJobBridge(port, { syncTimeoutMs: 50, asyncTimeoutMs: 1_000, asyncPollIntervalMs: 10 });
  const requestId = 'pa-8903-deterministic-01';
  const expectedChatId = uuidForRequest('og-chat', requestId);

  const started = await bridge.sessions.startAsyncSession!(
    { workspaceId: 'ws-1', ownerId: 'owner-1' },
    { title: 'ALPHA-9 Arcade', text: 'Build a space shooter', requestId },
    async () => {},
  );
  assert.equal(started.chatId, expectedChatId, 'Initial async progress link must use deterministic Super-Agent chatId, not TurnJob id');

  const receivedCreateMeta: Array<{ title: string; requestId?: string }> = [];
  const manager = {
    start: async () => { throw new Error('unexpected start'); },
    get: async (chatId: string) => ({
      id: chatId,
      title: 'ALPHA-9 Arcade',
      state: 'idle',
      messages: [],
      artifacts: [],
      approvals: [],
      updatedAt: new Date().toISOString(),
    }),
    list: async () => [],
    createAndStart: async (meta: { title: string; requestId?: string }) => {
      receivedCreateMeta.push(meta);
      return {
        id: meta.requestId ? uuidForRequest('og-chat', meta.requestId) : 'random-id',
        title: meta.title,
        state: 'idle',
        messages: [],
        artifacts: [],
        approvals: [],
        updatedAt: new Date().toISOString(),
      };
    },
    saveUploadedFile: async () => ({ id: 'f1', filename: 'a.txt', mimeType: 'text/plain', relativePath: 'a.txt' }),
    stop: async () => {},
    answer: async () => ({ id: expectedChatId, title: 'ALPHA-9 Arcade', state: 'idle', messages: [], artifacts: [], approvals: [], updatedAt: new Date().toISOString() }),
    rename: async () => true,
  };
  const apiBridge = createCloudChannelBridgeMethods({
    isClosing: () => false,
    resolveOwnerSessionContext: async () => ({
      directory: '/tmp/ws',
      manager: manager as never,
      createRuntime: () => ({}),
    }),
    ensureOwnerTrackingActor: async () => undefined,
    runWithTrackingActor: async (_actor, _dir, fn) => fn(),
    digestChat: () => 'digest',
  });
  const result = await apiBridge.runChannelSuperAgentTurn(
    { workspaceId: '11111111-1111-4111-8111-111111111111', userId: '22222222-2222-4222-8222-222222222222' },
    undefined,
    { title: 'ALPHA-9 Arcade', text: 'Build a space shooter', requestId },
  );
  assert.equal(receivedCreateMeta[0]?.requestId, requestId);
  assert.equal(result.chatId, expectedChatId, 'Final Super-Agent chatId must match initial progress card chatId');
});

test('deliverChannelCallback patches Feishu placeholder card in place and swaps Typing reaction to DONE (OPEND-8996)', async () => {
  const port = createInMemoryCloudTurnJobPort();
  const now = new Date().toISOString();
  const feishuChannel: DecryptedChannel = {
    id: 'ch-feishu-8996',
    workspaceId: 'ws-1',
    ownerId: 'owner-1',
    platform: 'feishu',
    name: 'Feishu Bot',
    enabled: true,
    transport: 'feishu_ws',
    status: 'connected',
    lastError: null,
    lastConnectedAt: now,
    lastEventAt: null,
    botIdentity: { botId: 'bot-1', botName: 'Odi' },
    config: normalizeChannelConfig('feishu', { accessPolicy: 'allowlist', allowedSenders: ['ou_u1'] }),
    credentialsKeyVersion: 1,
    credentialsEncrypted: '',
    credentials: { appId: 'cli_test_8996', appSecret: ['sec', '8996', 'val'].join('_') },
    webhookSecretHash: null,
    createdAt: now,
    updatedAt: now,
  };

  const requests: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
  const makeFeishuFetch = (failInitialPatch: boolean): typeof fetch => {
    let patchCount = 0;
    return (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      const body = typeof init?.body === 'string' && init.body.trim()
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : undefined;
      requests.push({ method, url, body });
      if (url.includes('/tenant_access_token/')) {
        return Response.json({ code: 0, tenant_access_token: 'tok-8996', expire: 7200 });
      }
      if (method === 'PATCH' && url.includes('/im/v1/messages/')) {
        patchCount += 1;
        if (failInitialPatch && patchCount === 1) {
          return Response.json({ code: 230099, msg: 'card patch rejected' }, { status: 400 });
        }
        return Response.json({ code: 0 });
      }
      if (method === 'POST' && url.includes('/reactions')) {
        return Response.json({ code: 0, data: { reaction_id: 'rx-done-1' } });
      }
      if (method === 'DELETE' && url.includes('/reactions/')) {
        return Response.json({ code: 0 });
      }
      return Response.json({ code: 0, data: { message_id: 'om_fallback_final_1' } });
    }) as typeof fetch;
  };

  // 1. Happy path: PATCH updates placeholder card in place without posting a 2nd card, and swaps Typing -> DONE.
  const cbInPlace = await port.enqueueCallback!({
    deliveryId: 'cb-8996-inplace',
    jobId: 'job-8996-inplace',
    channelId: feishuChannel.id,
    payload: {
      chatId: 'oc_group_1',
      threadId: 'omt_topic_1',
      replyToMessageId: 'om_user_1',
      progressMessageId: 'om_placeholder_1',
      workingReactionHandle: { emoji: 'Typing', reactionId: 'rx-typing-1' },
      title: 'OpenDesign · Done',
      text: 'Project codename is PHOENIX.',
      cardTone: 'done',
      forceCard: true,
    } satisfies OutboundChannelMessage,
  });

  const outcome1 = await deliverChannelCallback(cbInPlace, {
    turnJobs: port,
    store: { getByIdPublic: async () => feishuChannel },
    workerId: 'worker-test',
    fetchImpl: makeFeishuFetch(false),
  });
  assert.equal(outcome1, 'delivered');
  assert.ok(
    requests.some((r) => r.method === 'PATCH' && r.url.endsWith('/open-apis/im/v1/messages/om_placeholder_1')),
    'Must PATCH the original placeholder card in place',
  );
  assert.equal(
    requests.some((r) => r.method === 'POST' && (r.url.includes('/im/v1/messages?') || r.url.includes('/reply'))),
    false,
    'Must not post a duplicate second card when in-place PATCH succeeds',
  );
  assert.ok(
    requests.some((r) => r.method === 'DELETE' && r.url.includes('/im/v1/messages/om_user_1/reactions/rx-typing-1')),
    'Must remove the Typing reaction on the user message',
  );
  assert.ok(
    requests.some(
      (r) =>
        r.method === 'POST'
        && r.url.includes('/im/v1/messages/om_user_1/reactions')
        && (r.body?.reaction_type as { emoji_type?: string } | undefined)?.emoji_type === 'DONE',
    ),
    'Must add the DONE reaction on the user message',
  );

  // 2. Fallback path: when in-place PATCH fails, falls back to sendMessage AND closes the placeholder card.
  requests.length = 0;
  const cbFallback = await port.enqueueCallback!({
    deliveryId: 'cb-8996-fallback',
    jobId: 'job-8996-fallback',
    channelId: feishuChannel.id,
    payload: {
      chatId: 'oc_group_1',
      threadId: 'omt_topic_1',
      replyToMessageId: 'om_user_2',
      progressMessageId: 'om_placeholder_2',
      workingReactionHandle: { emoji: 'Typing', reactionId: 'rx-typing-2' },
      title: 'OpenDesign · 已完成',
      text: '最终结果已准备好。',
      cardTone: 'done',
      forceCard: true,
    } satisfies OutboundChannelMessage,
  });

  const outcome2 = await deliverChannelCallback(cbFallback, {
    turnJobs: port,
    store: { getByIdPublic: async () => feishuChannel },
    workerId: 'worker-test',
    fetchImpl: makeFeishuFetch(true),
  });
  assert.equal(outcome2, 'delivered');
  const patchCalls = requests.filter((r) => r.method === 'PATCH' && r.url.endsWith('/open-apis/im/v1/messages/om_placeholder_2'));
  assert.equal(patchCalls.length, 2, 'Should attempt in-place PATCH and then PATCH placeholder to superseded done state');
  assert.ok(
    requests.some((r) => r.method === 'POST' && r.url.includes('/im/v1/messages/om_user_2/reply')),
    'Fallback must send the final card as a reply',
  );
  assert.match(
    String(patchCalls[1]?.body?.content ?? ''),
    /已完成/,
    'Superseded placeholder card must transition out of processing state',
  );
  assert.ok(
    requests.some((r) => r.method === 'DELETE' && r.url.includes('/im/v1/messages/om_user_2/reactions/rx-typing-2')),
    'Fallback delivery must still clear Typing reaction',
  );
});

test('turn-job bridge propagates progressMessageId and workingReactionHandle into pa_start_async callbacks and detached error callbacks (OPEND-8996)', async () => {
  const port = createInMemoryCloudTurnJobPort();
  const bridge = createWorkerTurnJobBridge(port, { syncTimeoutMs: 50, asyncTimeoutMs: 1_000, asyncPollIntervalMs: 10 });

  const owner = { workspaceId: 'ws-1', ownerId: 'owner-1' };
  const handle = { emoji: 'Typing', reactionId: 'rx-pa-1' };
  await runWithChannelInboundContext(
    {
      platform: 'feishu',
      chatId: 'oc_group_pa',
      threadKey: 'oc_group_pa:omt_1',
      threadId: 'omt_1',
      messageId: 'om_user_pa_1',
      senderId: 'ou_1',
      chatType: 'group',
      durableCallbackHandled: false,
      awaitInitialAck: async () => ({ progressMessageId: 'om_card_pa_1', workingReactionHandle: handle }),
    },
    () =>
      bridge.sessions.startAsyncSession!(
        owner,
        { title: 'Topic check', text: 'What is the codename?', requestId: 'pa-8996-ok-01', channelId: 'ch-1' },
        async () => {},
      ),
  );

  const consumerHandler = createTurnJobConsumerHandler({
    turnJobs: port,
    routerDeps: {
      store: {
        upsertSession: async () => ({}) as never,
      } as never,
      coordinator: createLocalChannelCoordinator(),
      runner: {
        runTurn: async () => { throw new Error('unused'); },
        stopTurn: async () => {},
        answerApproval: async () => { throw new Error('unused'); },
        getChat: async () => null,
      },
      publicOrigin: 'https://studio.example.test',
    },
    runner: {
      runTurn: async () => { throw new Error('unused'); },
      stopTurn: async () => {},
      answerApproval: async () => { throw new Error('unused'); },
      getChat: async () => null,
    },
    sessions: {
      listSessions: async () => [],
      inspectSession: async () => null,
      searchSessions: async () => [],
      createAndRunSession: async (_owner, input) => {
        if (input.requestId === 'pa-8996-fail-02') {
          throw new Error('upstream runner failed');
        }
        return {
          chatId: 'chat-pa-1',
          state: 'idle',
          assistantText: 'Codename is ORION.',
          artifacts: [],
          approvals: [],
        };
      },
      sendToSession: async () => { throw new Error('unused'); },
      stopSession: async () => {},
      answerSessionApproval: async () => { throw new Error('unused'); },
      renameSession: async () => true,
    },
  });

  const job1 = (await port.claimNextJob!())!;
  await consumerHandler(job1);
  // Wait briefly for detached pa_start_async IIFE to enqueue callback
  let callbacks = await port.claimPendingCallbacks!(5);
  for (let i = 0; i < 20 && callbacks.length === 0; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    callbacks = await port.claimPendingCallbacks!(5);
  }
  assert.equal(callbacks.length, 1);
  const cbPayload1 = callbacks[0]!.payload as OutboundChannelMessage;
  assert.equal(cbPayload1.progressMessageId, 'om_card_pa_1');
  assert.deepEqual(cbPayload1.workingReactionHandle, handle);
  assert.equal(cbPayload1.replyToMessageId, 'om_user_pa_1');

  // Detached pa_start_async failure must also enqueue an error callback with progressMessageId so the card never stays stuck.
  await runWithChannelInboundContext(
    {
      platform: 'feishu',
      chatId: 'oc_group_pa',
      threadKey: 'oc_group_pa:omt_2',
      threadId: 'omt_2',
      messageId: 'om_user_pa_2',
      senderId: 'ou_1',
      chatType: 'group',
      durableCallbackHandled: false,
      awaitInitialAck: async () => ({ progressMessageId: 'om_card_pa_2', workingReactionHandle: handle }),
    },
    () =>
      bridge.sessions.startAsyncSession!(
        owner,
        { title: 'Failing task', text: 'Trigger failure', requestId: 'pa-8996-fail-02', channelId: 'ch-1' },
        async () => {},
      ),
  );
  const job2 = (await port.claimNextJob!())!;
  await consumerHandler(job2);
  let failCallbacks = await port.claimPendingCallbacks!(5);
  for (let i = 0; i < 20 && failCallbacks.length === 0; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    failCallbacks = await port.claimPendingCallbacks!(5);
  }
  assert.equal(failCallbacks.length, 1);
  const cbPayload2 = failCallbacks[0]!.payload as OutboundChannelMessage;
  assert.equal(cbPayload2.progressMessageId, 'om_card_pa_2');
  assert.equal(cbPayload2.cardTone, 'error');

  // Parallel second dispatch in the same turn must not steal/clobber the first job's progressMessageId,
  // and isSubmittedJobStillRunning reflects durable job completion across replicas.
  const sharedCtx: {
    platform: 'feishu';
    chatId: string;
    threadKey: string;
    messageId: string;
    senderId: string;
    chatType: 'dm';
    durableCallbackHandled: boolean;
    awaitInitialAck: () => Promise<{ progressMessageId: string; workingReactionHandle: { emoji: string; reactionId: string } }>;
    isSubmittedJobStillRunning?: () => Promise<boolean>;
  } = {
    platform: 'feishu',
    chatId: 'oc_dm_multi',
    threadKey: 'oc_dm_multi',
    messageId: 'om_user_multi',
    senderId: 'ou_1',
    chatType: 'dm',
    durableCallbackHandled: false,
    awaitInitialAck: async () => ({ progressMessageId: 'om_card_primary', workingReactionHandle: handle }),
  };
  await runWithChannelInboundContext(sharedCtx, async () => {
    await bridge.sessions.startAsyncSession!(
      owner,
      { title: 'Job A', text: 'First task', requestId: 'pa-8996-multi-a', channelId: 'ch-1' },
      async () => {},
    );
    await bridge.sessions.startAsyncSession!(
      owner,
      { title: 'Job B', text: 'Second task', requestId: 'pa-8996-multi-b', channelId: 'ch-1' },
      async () => {},
    );
  });
  assert.equal(await sharedCtx.isSubmittedJobStillRunning?.(), true);
  const jobA = (await port.claimNextJob!())!;
  const jobB = (await port.claimNextJob!())!;
  const inputA = (jobA.payload as { input: { inboundContext?: { progressMessageId?: string } } }).input;
  const inputB = (jobB.payload as { input: { inboundContext?: { progressMessageId?: string } } }).input;
  assert.equal(inputA.inboundContext?.progressMessageId, 'om_card_primary');
  assert.equal(inputB.inboundContext?.progressMessageId, undefined, 'Second parallel dispatch must not reuse progressMessageId');
  await port.completeJob!(jobA.id, { chatId: 'chat-a', state: 'idle', assistantText: 'done', artifacts: [], approvals: [] });
  assert.equal(await sharedCtx.isSubmittedJobStillRunning?.(), false, 'Durable status check must report false once job completes');
});
