// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearSuperAgentCache,
  listSuperAgentChats,
  SILENT_PUBLISH_CHAT_PREFIX,
  trackSilentPublishChat,
} from '../superAgentClient';

async function settle() {
  for (let i = 0; i < 15; i += 1) await Promise.resolve();
  await new Promise(resolve => setTimeout(resolve, 0));
}

describe('silent background publish chat reconciliation', () => {
  beforeEach(() => {
    clearSuperAgentCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearSuperAgentCache();
  });

  it('filters hidden publish chats, stops & deletes orphaned ones on list, and preserves active in-page runs', async () => {
    const calls: Array<{ url: string; method: string; keepalive?: boolean }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      calls.push({ url, method, keepalive: init?.keepalive });
      if (url.endsWith('/chats') && method === 'GET') {
        return new Response(JSON.stringify({
          conversations: [
            { id: 'user-chat', title: 'My Game', state: 'idle', updatedAt: 10 },
            { id: 'orphan-running', title: `${SILENT_PUBLISH_CHAT_PREFIX}wechat-port:g1`, state: 'running', updatedAt: 9 },
            { id: 'orphan-idle', title: `${SILENT_PUBLISH_CHAT_PREFIX}adapt:g2`, state: 'idle', updatedAt: 8 },
            { id: 'active-in-page', title: `${SILENT_PUBLISH_CHAT_PREFIX}wechat-port:g3`, state: 'running', updatedAt: 11 },
          ],
        }), { headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } });
    }));

    const untrack = trackSilentPublishChat('active-in-page');
    const res = await listSuperAgentChats();
    await settle();

    // Only user-visible chats are returned.
    expect(res.conversations.map(c => c.id)).toEqual(['user-chat']);

    // Orphan running chat is stopped and deleted; orphan idle chat is deleted directly.
    expect(calls).toContainEqual(expect.objectContaining({ url: expect.stringContaining('/chats/orphan-running/stop'), method: 'POST' }));
    expect(calls).toContainEqual(expect.objectContaining({ url: expect.stringContaining('/chats/orphan-running'), method: 'DELETE' }));
    expect(calls).not.toContainEqual(expect.objectContaining({ url: expect.stringContaining('/chats/orphan-idle/stop'), method: 'POST' }));
    expect(calls).toContainEqual(expect.objectContaining({ url: expect.stringContaining('/chats/orphan-idle'), method: 'DELETE' }));

    // Active in-page background chat is left untouched during reconciliation.
    expect(calls.some(c => c.url.includes('active-in-page'))).toBe(false);

    // On pagehide, active in-page background chats receive a best-effort keepalive stop request.
    window.dispatchEvent(new Event('pagehide'));
    await settle();
    expect(calls).toContainEqual(expect.objectContaining({
      url: expect.stringContaining('/chats/active-in-page/stop'),
      method: 'POST',
      keepalive: true,
    }));

    untrack();
  });
});
