// Run the gateway under Node. Studio's DOM runner rewrites file URLs to browser URLs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SuperAgentConversations } from '../gateway/super-agent.ts';
import type { Phase1Service } from '../phase1.ts';
import { fixture } from './fixtures.ts';

const { posts, running } = JSON.parse(readFileSync(0, 'utf8'));
await fixture(async store => {
  const service = new SuperAgentConversations(store, {
    resolveAgent: async () => '/fake/claude',
    runClaude: async ({ signal }) => {
      if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
    },
  });
  const runtime = { origin: 'http://localhost', phase1: () => ({} as Phase1Service) };
  try {
    const existing = posts[0].body.turn ? null : await service.create({ engine: 'claude' });
    if (running) await service.start(existing!.id, { text: 'Earlier work', requestId: 'earlier' }, runtime);
    const ids = new Set<string>();
    for (const { url, body } of posts) {
      const chat = !existing ? await service.createAndStart(body, body.turn, runtime)
        : url.endsWith('/queue') ? await service.enqueueMessage(existing.id, body)
        : await service.start(existing.id, body, runtime);
      ids.add(chat.id);
      assert.equal(chat.messages.filter(message => message.role === 'user').length, 1);
      assert.equal(chat.queuedMessages?.length ?? 0, running ? 1 : 0);
    }
    assert.equal(ids.size, 1);
  } finally {
    await service.close();
  }
});
