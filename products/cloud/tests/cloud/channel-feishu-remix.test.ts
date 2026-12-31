import assert from 'node:assert/strict';
import test from 'node:test';
import { sendRemixInvitations } from '../../src/channels/adapters/feishu-remix.ts';

test('Feishu invites silent group members across pages, excluding the author and duplicates', async () => {
  const recipients: string[] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    if (String(url).includes('/members?')) {
      const first = !String(url).includes('page_token=');
      const ids = first ? ['ou_creator', 'ou_reader'] : ['ou_reader', 'ou_creator', 'ou_silent'];
      return Response.json({ code: 0, data: {
        items: ids.map((member_id) => ({ member_id })), has_more: first, page_token: 'next',
      } });
    }
    assert.match(String(url), /ephemeral\/v1\/send$/);
    const body = JSON.parse(String(init?.body));
    assert.match(JSON.stringify(body.card), /我也要做/);
    recipients.push(body.open_id);
    return Response.json({ code: 0 });
  };
  const message = { chatId: 'oc_group', text: '完成', cardTone: 'done' } as const;
  await sendRemixInvitations('https://example.test', 'test', message, fetchImpl);
  assert.deepEqual(recipients, []);
  await sendRemixInvitations('https://example.test', 'test', {
    ...message, contextMeta: { workAuthor: 'ou_creator' },
  }, fetchImpl);
  assert.deepEqual(recipients, ['ou_reader', 'ou_silent']);
});
