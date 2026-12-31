import test from 'node:test';
import assert from 'node:assert/strict';
import type { StoredChat } from '../../src/contracts/agent-conversations.ts';
import type { SuperAgentStreamPacket } from '../../src/contracts/super-agent-cluster.ts';
import { createMemorySuperAgentClusterHub } from '../../src/services/super-agent-cluster.ts';

const OWNER_1 = { workspaceId: '00000000-0000-4000-8000-000000000001', userId: '00000000-0000-4000-8000-000000000011' };
const OWNER_2 = { workspaceId: '00000000-0000-4000-8000-000000000001', userId: '00000000-0000-4000-8000-000000000022' };

test('the memory bus releases duplicate subscriptions independently on abort and explicit cleanup', async () => {
  const { eventBus } = createMemorySuperAgentClusterHub();
  const controller = new AbortController();
  const listener = () => {};
  const release = await eventBus.subscribe('test', listener, { signal: controller.signal });
  const other = await eventBus.subscribe('test', listener);
  controller.abort();
  await release();
  assert.equal(await eventBus.publish('test', {}), 1);
  await other();
  assert.equal(await eventBus.publish('test', {}), 0);
  await assert.rejects(eventBus.subscribe('test', listener, { signal: controller.signal }), { name: 'AbortError' });
});

test('super-agent cluster: live SSE packets fan out across replicas per owner+chat and ignore self-echoes', async () => {
  const hub = createMemorySuperAgentClusterHub();
  const podA = hub.replica('pod-a');
  const podB = hub.replica('pod-b');
  try {
    const ownerA = podA.forOwner(OWNER_1);
    const ownerB = podB.forOwner(OWNER_1);
    const otherUserB = podB.forOwner(OWNER_2);

    const receivedOnA: SuperAgentStreamPacket[] = [];
    const receivedOnB: SuperAgentStreamPacket[] = [];
    const receivedOtherUser: SuperAgentStreamPacket[] = [];

    const unsubA = await ownerA.subscribeStream('chat-1', packet => receivedOnA.push(packet));
    const unsubB = await ownerB.subscribeStream('chat-1', packet => receivedOnB.push(packet));
    const unsubOther = await otherUserB.subscribeStream('chat-1', packet => receivedOtherUser.push(packet));

    const packet: Omit<SuperAgentStreamPacket, 'senderId'> = {
      holdToken: '1',
      eventId: '7',
      event: 'chat-patch',
      data: '{"base":"6","set":{"updatedAt":2},"messages":[]}',
    };
    await ownerA.publishStream('chat-1', packet);

    assert.deepEqual(receivedOnA, [], 'publisher ignores its own stream packet');
    assert.deepEqual(receivedOnB, [{ ...packet, senderId: 'pod-a' }], 'sibling replica receives the stream packet immediately');
    assert.deepEqual(receivedOtherUser, [], 'another user in the workspace receives nothing');

    await unsubB();
    await ownerA.publishStream('chat-1', { ...packet, eventId: '8' });
    assert.equal(receivedOnB.length, 1, 'unsubscribed mirror stops receiving packets');

    await unsubA();
    await unsubOther();
  } finally {
    await podA.close();
    await podB.close();
  }
});

test('super-agent cluster: control requests route to the active holder and time out cleanly when unowned', async () => {
  const hub = createMemorySuperAgentClusterHub();
  const podA = hub.replica('pod-a');
  const podB = hub.replica('pod-b');
  try {
    const ownerA = podA.forOwner(OWNER_1);
    const ownerB = podB.forOwner(OWNER_1);

    // No holder registered: returns null after timeout.
    const unowned = await ownerB.requestChatControl('chat-none', { kind: 'stop' }, 60);
    assert.equal(unowned, null);

    let syncRequests = 0;
    const sampleChat = { id: 'chat-1', state: 'cancelled' } as unknown as StoredChat;
    const releaseA = await ownerA.handleChatControl('chat-1', async command => {
      if (command.kind === 'sync-snapshot') {
        syncRequests += 1;
        return null;
      }
      if (command.kind === 'stop') {
        return { ok: true, chat: sampleChat };
      }
      if (command.kind === 'approve') {
        if (command.approvalId === 'missing') {
          const err = Object.assign(new Error('Approval expired'), { status: 409, code: 'APPROVAL_EXPIRED' });
          throw err;
        }
        return { ok: true, chat: sampleChat };
      }
      return { ok: true };
    });

    await ownerB.requestStreamSync('chat-1');
    assert.equal(syncRequests, 1, 'fire-and-forget snapshot sync reaches the holder');

    const stopAck = await ownerB.requestChatControl('chat-1', { kind: 'stop', userCancelled: true });
    assert.deepEqual(stopAck, { ok: true, chat: sampleChat });

    const failedApprove = await ownerB.requestChatControl('chat-1', {
      kind: 'approve',
      approvalId: 'missing',
      accepted: true,
      alwaysAllow: false,
    });
    assert.deepEqual(failedApprove, {
      ok: false,
      message: 'Approval expired',
      status: 409,
      code: 'APPROVAL_EXPIRED',
    });

    await releaseA();
    assert.equal(await ownerB.requestChatControl('chat-1', { kind: 'remove' }, 60), null);
  } finally {
    await podA.close();
    await podB.close();
  }
});

test('super-agent cluster: queued turn session keys persist across replicas and broadcast lifecycle notifications', async () => {
  const hub = createMemorySuperAgentClusterHub();
  const podA = hub.replica('pod-a');
  const podB = hub.replica('pod-b');
  try {
    const ownerA = podA.forOwner(OWNER_1);
    const ownerB = podB.forOwner(OWNER_1);

    await ownerB.saveQueuedSession('chat-1', 'q-1', 'session-from-b-1');
    await ownerB.saveQueuedSession('chat-1', 'q-2', 'session-from-b-2');
    await ownerB.saveQueuedSession('chat-1', 'q-3', 'session-from-b-3');

    assert.equal(await ownerA.readQueuedSession('chat-1', 'q-1'), 'session-from-b-1');
    await ownerA.deleteQueuedSession('chat-1', 'q-1');
    assert.equal(await ownerA.readQueuedSession('chat-1', 'q-1'), null);

    await ownerA.deleteQueuedSession('chat-1', 'q-2');
    assert.equal(await ownerA.readQueuedSession('chat-1', 'q-2'), null);

    await ownerB.clearQueuedSessions('chat-1');
    assert.equal(await ownerA.readQueuedSession('chat-1', 'q-3'), null);

    const detachedOnB: Array<{ workspaceId: string; userId: string; chatId: string }> = [];
    const revokedOnB: string[] = [];
    const unsubDetached = await podB.subscribeTurnDetached((owner, chatId) => {
      detachedOnB.push({ ...owner, chatId });
    });
    const unsubRevoked = await podB.subscribeSessionRevoked(sessionKey => {
      revokedOnB.push(sessionKey);
    });

    await ownerA.publishTurnDetached('chat-42');
    await podA.publishSessionRevoked('sess-xyz');

    assert.deepEqual(detachedOnB, [{ ...OWNER_1, chatId: 'chat-42' }]);
    assert.deepEqual(revokedOnB, ['sess-xyz']);

    await unsubDetached();
    await unsubRevoked();
  } finally {
    await podA.close();
    await podB.close();
  }
});
