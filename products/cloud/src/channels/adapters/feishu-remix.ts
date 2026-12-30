import { setTimeout as delay } from 'node:timers/promises';
import type { OutboundChannelMessage } from '../types.ts';
import { buildFeishuCardPayload } from './feishu-cards.ts';

type MemberPage = {
  code?: number;
  data?: { items?: { member_id?: string }[]; has_more?: boolean; page_token?: string };
};

// Shared cards cannot hide a button from their author. Never fall back to
// posting this action publicly, including when membership access is denied.
export async function sendRemixInvitations(
  base: string, token: string, message: OutboundChannelMessage, fetchImpl: typeof fetch,
) {
  const author = message.contextMeta?.workAuthor;
  if (typeof author !== 'string' || !/^ou_[A-Za-z0-9_-]+$/.test(author) || message.cardTone !== 'done') return;
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const seen = new Set([author]);
  const pages = new Set<string>();
  const zh = message.contextMeta?.locale !== 'en-US';
  let cursor = '';
  while (!pages.has(cursor)) {
    pages.add(cursor);
    const query = new URLSearchParams({ member_id_type: 'open_id', page_size: '100' });
    if (cursor) query.set('page_token', cursor);
    const url = `${base}/open-apis/im/v1/chats/${encodeURIComponent(message.chatId)}/members?${query}`;
    const page = await fetchImpl(url, { headers, signal: AbortSignal.timeout(8000) });
    if (!page.ok) return;
    const { code, data } = await page.json() as MemberPage;
    if (code !== 0 || !data?.items) return;
    for (const { member_id: id } of data.items) {
      if (!id || !/^ou_[A-Za-z0-9_-]+$/.test(id) || seen.has(id)) continue;
      if (seen.size > 1) await delay(250);
      seen.add(id);
      const card = buildFeishuCardPayload({
        chatId: message.chatId, threadId: message.threadId,
        title: zh ? '一起创作' : 'Create together',
        text: zh ? '喜欢这份作品？告诉 Odi 你的想法，另做一版。' : 'Have an idea for your own version?',
        actions: [{ kind: 'remix', id, label: zh ? '我也要做' : 'Create my own' }],
      }, []);
      const result = await fetchImpl(`${base}/open-apis/ephemeral/v1/send`, {
        method: 'POST', headers, signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ chat_id: message.chatId, open_id: id, msg_type: 'interactive', card }),
      });
      if (result.status === 429 || result.status === 403) return;
      await result.body?.cancel();
    }
    if (!data.has_more || !data.page_token) return;
    cursor = data.page_token;
  }
}
