// The conversation event stream sends what changed while a turn runs (OPEND-6160).
import test from 'node:test';
import assert from 'node:assert/strict';
import type { SuperAgentChat } from '../shared/super-agent.ts';
import { applyChatPatch, chatStreamSnapshot, chatStreamUpdate, type SuperAgentChatPatch } from '../shared/super-agent-stream.ts';

function conversation(messageCount: number, reply = ''): SuperAgentChat {
  const messages = Array.from({ length: messageCount }, (_, index) => ({
    id: `m${index}`,
    role: index % 2 ? 'assistant' : 'user',
    text: `Message ${index} `.repeat(40),
    createdAt: index,
    status: 'completed',
  }));
  messages.push({ id: 'reply', role: 'assistant', text: reply, createdAt: messageCount, status: 'streaming' });
  return {
    id: 'chat-1', title: 'Snake', state: 'running', updatedAt: 1, engine: 'pilot', messages, artifacts: [], approvals: [],
  } as unknown as SuperAgentChat;
}

const next = (chat: SuperAgentChat, reply: string, updatedAt: number): SuperAgentChat => {
  const copy = structuredClone(chat);
  copy.messages[copy.messages.length - 1].text = reply;
  copy.updatedAt = updatedAt;
  return copy;
};

test('stream: the first event is the whole conversation, then only what changed', () => {
  const first = conversation(4, 'Buil');
  const one = chatStreamUpdate(undefined, first, '1');
  assert.equal(one.update.event, 'chat');
  assert.deepEqual(JSON.parse(one.update.data), first);

  const second = next(first, 'Building', 2);
  const two = chatStreamUpdate(one.state, second, '2');
  assert.equal(two.update.event, 'chat-patch');
  const patch = JSON.parse(two.update.data) as SuperAgentChatPatch;
  assert.equal(patch.base, '1');
  assert.deepEqual(patch.set, { updatedAt: 2 });
  assert.deepEqual(patch.messages.map(item => item.index), [4]);
  assert.deepEqual(applyChatPatch(first, patch), second);
});

test('stream: a patch stays the same size however long the conversation is', () => {
  const sizes = [4, 400].map(count => {
    const before = conversation(count, 'Building');
    const { state } = chatStreamUpdate(undefined, before, '1');
    return chatStreamUpdate(state, next(before, 'Building the game', 2), '2').update.data.length;
  });
  // Only the digits of the reply's position and timestamp differ.
  assert.ok(Math.abs(sizes[1] - sizes[0]) < 16, sizes.join(' vs '));
  assert.ok(sizes[1] < 300, String(sizes[1]));
});

test('stream: added messages and removed fields travel in the patch; removed messages send the whole conversation', () => {
  const first = conversation(2, 'Done');
  (first as Record<string, unknown>).error = 'Old error';
  const { state } = chatStreamUpdate(undefined, first, '1');

  const grown = structuredClone(first);
  delete (grown as Record<string, unknown>).error;
  grown.messages.push({ ...grown.messages[0], id: 'm-new', text: 'Next question' });
  const added = chatStreamUpdate(state, grown, '2');
  assert.equal(added.update.event, 'chat-patch');
  const patch = JSON.parse(added.update.data) as SuperAgentChatPatch;
  assert.deepEqual(patch.unset, ['error']);
  assert.deepEqual(applyChatPatch(first, patch), grown);

  const shorter = structuredClone(first);
  shorter.messages.pop();
  assert.equal(chatStreamUpdate(state, shorter, '2').update.event, 'chat');
  const reordered = structuredClone(first);
  reordered.messages.reverse();
  assert.equal(chatStreamUpdate(state, reordered, '2').update.event, 'chat');
});

test('stream: a subscriber joining between events gets the state the next patch applies to', () => {
  const first = conversation(3, 'Buil');
  const { state } = chatStreamUpdate(undefined, first, '7');
  const joined = JSON.parse(chatStreamSnapshot(state)) as SuperAgentChat;
  assert.deepEqual(joined, first);
  const patch = JSON.parse(chatStreamUpdate(state, next(first, 'Building', 2), '8').update.data) as SuperAgentChatPatch;
  assert.deepEqual(applyChatPatch(joined, patch), next(first, 'Building', 2));
});

test('stream: a patch that needs messages the conversation does not have is refused', () => {
  const first = conversation(3, 'Buil');
  const { state } = chatStreamUpdate(undefined, first, '1');
  const patch = JSON.parse(chatStreamUpdate(state, next(first, 'Building', 2), '2').update.data) as SuperAgentChatPatch;
  const shorter = structuredClone(first);
  shorter.messages = shorter.messages.slice(0, 2);
  assert.equal(applyChatPatch(shorter, patch), null);
});
