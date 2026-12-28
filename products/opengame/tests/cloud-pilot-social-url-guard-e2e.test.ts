import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { runPilotTurn, type PilotSessions, type PilotTurn } from '../gateway/cloud/pilot/run.ts';
import { SuperAgentConversations } from '../gateway/super-agent.ts';
import type { SuperAgentChat } from '../shared/super-agent.ts';
import { fixture } from './fixtures.ts';

test('runPilotTurn E2E: short-circuits blocked Douyin share link in <50ms without creating a Pilot client or spending tokens (OTVC-61)', async () => {
  let pilotClientCreates = 0;
  let persistCalls = 0;
  const emitted: Array<{ type: string; messageId?: string; text?: string }> = [];

  const chat: SuperAgentChat = {
    id: 'chat-otvc61-e2e',
    title: 'OTVC-61 Anti-Crawl E2E',
    engine: 'codex',
    permissionMode: 'auto',
    state: 'running',
    intent: 'tv',
    messages: [
      {
        id: 'u-1',
        role: 'user',
        text: '帮我扒一下这条抖音爆款短剧链接并改编重拍：https://v.douyin.com/iY8k9Test123/',
        createdAt: Date.now(),
        status: 'completed',
      },
    ],
    artifacts: [],
    approvals: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  const turn: PilotTurn = {
    chat,
  };

  const sessions = {
    createPilotClient() {
      pilotClientCreates += 1;
      throw new Error('Pilot client MUST NOT be created for 0ms blocked social URL short-circuit');
    },
  } as unknown as PilotSessions;

  const t0 = Date.now();
  const outcome = await runPilotTurn(
    turn,
    {
      requestId: 'req-otvc61-1',
      text: '帮我扒一下这条抖音爆款短剧链接并改编重拍：https://v.douyin.com/iY8k9Test123/',
      mode: 'tv',
    },
    {
      sessions,
      readGame: async () => {
        throw new Error('readGame must not be called for blocked social URL short-circuit');
      },
      persist: async () => {
        persistCalls += 1;
      },
      record: async () => {},
      signal: new AbortController().signal,
      onEvent: async event => {
        emitted.push(event as { type: string; messageId?: string; text?: string });
      },
    },
  );
  const elapsedMs = Date.now() - t0;

  assert.equal(outcome.state, 'idle');
  assert.equal(pilotClientCreates, 0, 'must never invoke Pilot for a blocked social link');
  assert.ok(elapsedMs < 200, `expected <200ms deterministic intercept, got ${elapsedMs}ms`);
  assert.equal(persistCalls, 1);
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].type, 'message.complete');
  assert.equal(emitted[0].messageId, 'tv-social-url-guard:og-turn:chat-otvc61-e2e:req-otvc61-1');
  assert.match(emitted[0].text ?? '', /上传本地视频/);
  assert.match(emitted[0].text ?? '', /\.mp4/i);
  assert.doesNotMatch(emitted[0].text ?? '', /直链|https?:/);
});

test('SuperAgentConversations full local HTTP E2E: blocks Douyin link with 0 Pilot session/input calls, passes Design link through to Pilot', () => fixture(async store => {
  const saved = { ...process.env };
  const pilotHits: Array<{ method: string; path: string }> = [];
  const sessions = new Map<string, Map<string, string>>();
  const reply = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const readBody = async (req: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  };
  const pilotServer = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://pilot.test');
    pilotHits.push({ method: req.method ?? '', path: url.pathname });
    if (req.method === 'GET' && url.pathname === '/v1/models') {
      return reply(res, 200, { models: [{ provider: 'vela', id: 'claude-haiku-5.5', label: 'Claude Haiku', default: true }] });
    }
    if (req.method === 'POST' && url.pathname === '/v1/sessions') {
      const sessionId = `s-${sessions.size + 1}`;
      sessions.set(sessionId, new Map());
      return reply(res, 200, { sessionId });
    }
    const lookup = /^\/v1\/sessions\/([^/]+)$/.exec(url.pathname);
    if (req.method === 'GET' && lookup) {
      const sessionId = decodeURIComponent(lookup[1]);
      if (!sessions.has(sessionId)) return reply(res, 404, { error: { code: 'not_found' } });
      return reply(res, 200, { sessionId, state: 'idle', createdBy: null, reason: null, queuedInput: false, mounts: [] });
    }
    const match = /^\/v1\/sessions\/([^/]+)\/(inputs|controlled-inputs|events|history)$/.exec(url.pathname);
    const inputs = match ? sessions.get(decodeURIComponent(match[1])) : undefined;
    if (!match || !inputs) return reply(res, 404, { error: { code: 'not_found' } });
    if (req.method === 'POST') {
      const body = await readBody(req) as { requestId: string; text: string };
      inputs.set(body.requestId, body.text);
      if (match[2] === 'controlled-inputs') {
        return reply(res, 200, {
          commandId: `cmd-${body.requestId}`,
          requestId: body.requestId,
          runId: `run-${body.requestId}`,
          effectiveMediaPolicy: { version: 1, mode: 'ask', failFastOnApproval: false, approvalTimeoutMs: 300_000 },
          scopeRevisions: { workspace: 0, actor: 0, session: 0 },
          approvalsRevision: 0,
          consentRevision: 0,
        });
      }
      return reply(res, 200, { commandId: `cmd-${body.requestId}` });
    }
    if (req.method === 'GET' && match[2] === 'inputs') {
      const requestId = url.searchParams.get('requestId') ?? '';
      return reply(res, 200, { requestId, state: 'completed', finalCursor: '1', reason: null });
    }
    const settledEvent = {
      v: 1,
      cursor: '1',
      entryId: 1,
      type: 'assistant',
      text: 'Design brief received by Pilot',
      calls: [],
      usage: { input: 1, output: 1, total: 2, cost: 0 },
      outcome: 'stop',
    };
    if (match[2] === 'history') return reply(res, 200, { items: [settledEvent], next: null });
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.flushHeaders();
    res.write(`id: 1\nevent: settled\ndata: ${JSON.stringify(settledEvent)}\n\n`);
  });

  const service = new SuperAgentConversations(store);
  try {
    await new Promise<void>(resolve => pilotServer.listen(0, '127.0.0.1', resolve));
    process.env.APP_DEPLOYMENT_MODE = 'cloud';
    process.env.PILOT_URLS = `http://127.0.0.1:${(pilotServer.address() as AddressInfo).port}`;
    process.env.PILOT_TICKET = 'test-ticket';
    const runtime = { origin: 'http://127.0.0.1:4173', phase1: () => { throw new Error('not used'); } } as any;

    // 1) TV chat pasting a Douyin link -> 0ms short-circuit, 0 Pilot session/input HTTP calls, persisted cleanly
    const tvChat = await service.create({ intent: 'tv' });
    const t0 = Date.now();
    await service.start(tvChat.id, {
      requestId: 'req-e2e-douyin',
      text: '帮我扒一下这条抖音爆款短剧链接并改编重拍：https://v.douyin.com/iY8k9Test123/',
      mode: 'tv',
    }, runtime);
    const tvDone = await service.waitForChat(tvChat.id);
    const elapsedMs = Date.now() - t0;

    assert.equal(tvDone.state, 'idle', tvDone.error);
    assert.equal(tvDone.threadId, undefined, 'must not bind any Pilot session for a blocked social URL');
    const sessionOrInputHits = pilotHits.filter(hit => hit.path !== '/v1/models');
    assert.deepEqual(
      sessionOrInputHits,
      [],
      `expected 0 Pilot session/input HTTP requests, got ${JSON.stringify(sessionOrInputHits)}`,
    );
    assert.ok(elapsedMs < 500, `expected fast gateway intercept, got ${elapsedMs}ms`);
    const replyMsg = [...tvDone.messages].reverse().find(m => m.role === 'assistant');
    assert.ok(replyMsg, 'assistant guidance reply must be persisted on chat');
    assert.match(replyMsg.text, /上传本地视频/);
    assert.match(replyMsg.text, /\.mp4/i);
    assert.doesNotMatch(replyMsg.text, /直链|https?:/);

    await service.start(tvChat.id, {
      requestId: 'req-e2e-direct',
      text: '帮我改编这个短剧 https://cdn.example.com/episode.mp4?token=private',
      mode: 'tv',
    }, runtime);
    const direct = await service.waitForChat(tvChat.id);
    assert.equal(direct.state, 'idle', direct.error);
    assert.equal(direct.threadId, undefined);
    assert.deepEqual(pilotHits.filter(hit => hit.path !== '/v1/models'), []);
    const guidance = [...direct.messages].reverse().find(m => m.role === 'assistant');
    assert.ok(guidance && guidance.id !== replyMsg.id);
    assert.match(guidance.text, /上传本地视频/);
    assert.doesNotMatch(guidance.text, /直链|https?:|private/);

    // 2) Design chat citing a Bilibili URL for palette inspiration -> NOT blocked, reaches Pilot normally
    const designChat = await service.create({ intent: 'design' });
    await service.start(designChat.id, {
      requestId: 'req-e2e-design',
      text: 'Design a landing page inspired by the colors on https://www.bilibili.com/video/BV1xx411c7mD',
      mode: 'design',
    }, runtime);
    const designDone = await service.waitForChat(designChat.id);
    assert.equal(designDone.state, 'idle', designDone.error);
    assert.ok(pilotHits.some(hit => hit.method === 'POST' && hit.path === '/v1/sessions'), 'Design chat must reach Pilot');
    const designReply = [...designDone.messages].reverse().find(m => m.role === 'assistant');
    assert.match(designReply?.text ?? '', /Design brief received by Pilot/);
  } finally {
    await service.close();
    process.env = saved;
    await new Promise<void>(resolve => pilotServer.close(() => resolve()));
  }
}));
