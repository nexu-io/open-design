/**
 * End-to-end Cloud Pilot tests for Marketing Studio (`black-friday`) workflow orchestration and
 * non-regression guarantees for ordinary SuperAgent turns.
 *
 * Exercises the real `SuperAgentConversations` + `ScenarioRuns` + Pilot HTTP SDK pipeline without
 * modifying L1/L2 system instructions or exposing internal `opendesign-workflow-summary` JSON.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { EventEmitter } from 'node:events';
import type { AddressInfo } from 'node:net';
import { preparePilotAttachments } from '../gateway/cloud/pilot/attachments.ts';
import { createPilotClient } from '../gateway/cloud/pilot/client.ts';
import {
  buildPilotWorkflowContext,
  parseWorkflowSummaryBlock,
  WORKFLOW_CONTEXT_MAX_BYTES,
} from '../gateway/cloud/pilot/workflow-context.ts';
import { writeBackPilotWorkflowTurn } from '../gateway/cloud/pilot/workflow-writeback.ts';
import { setGameShelfForTesting, type ShelfClient } from '../gateway/cloud/shelf/client.ts';
import { setLibraryAccess } from '../gateway/cloud/shelf/library-index.ts';
import { setScenarioAccess } from '../gateway/cloud/scenario-runs.ts';
import { ScenarioRuns } from '../gateway/scenario-runs.ts';
import { SuperAgentConversations } from '../gateway/super-agent.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';
import { buildScenarioRunProgress } from '../shared/scenario-delivery.ts';
import { findScenario } from '../shared/scenarios.ts';
import type { SuperAgentChat } from '../shared/super-agent.ts';
import { applyChatPatch } from '../shared/super-agent-stream.ts';
import { stripWorkflowSummaryFence, WORKFLOW_SUMMARY_FENCE } from '../shared/workflow-summary.ts';
import type { ScenarioRecordStore } from '../src/contracts/scenario-store.ts';
import { fixture } from './fixtures.ts';

type TurnItem = { progress: { text: string; tools: unknown[] } } | Record<string, unknown>;
type CreatedSession = {
  requestId: string;
  sessionId: string;
  projects?: Array<{ shelfProjectId: string; name: string; access: 'rw' | 'ro' }>;
};

function testPilotAccess(client: unknown) {
  const grant = {
    id: 'grant-workflow-e2e',
    token: `amr-grant-${'w'.repeat(43)}`,
    actor: 'actor-e2e',
    workspace: 'workspace-e2e',
    expires: '9999-01-01T00:00:00Z',
  };
  const lease = () => ({ client: client as any, grant, revoke: async () => {}, release: () => {} });
  return { sessionKey: 'session-workflow-e2e', open: async () => lease(), adopt: async () => lease(), discard: async () => {} };
}

function createInMemoryScenarioStore(): ScenarioRecordStore {
  const runsMap = new Map<string, Record<string, unknown>>();
  const receiptsMap = new Map<string, { inputHash: string; result: unknown }>();
  return {
    async list() { return [...runsMap.values()].map(item => structuredClone(item)); },
    async read(runId) { const found = runsMap.get(runId); return found ? structuredClone(found) : null; },
    async save(run) { runsMap.set(run.id, structuredClone(run)); },
    async readReceipt(scope, requestId) {
      const hit = receiptsMap.get(`${scope}:${requestId}`);
      return hit ? structuredClone(hit) : null;
    },
    async writeReceipt(scope, requestId, receipt) {
      receiptsMap.set(`${scope}:${requestId}`, structuredClone(receipt));
    },
    async withLock(work) { return work(); },
    bundles: {
      async saveBundle() { return { storageKey: 'unused' }; },
      async hasBundle() { return false; },
      async readBundleMetadata() { return null; },
      async openBundleStream() { return null; },
    },
  };
}

function startWorkflowPilotServer(options: {
  turnItems: (requestId: string) => TurnItem[];
  revisionsFor?: (requestId: string, session: CreatedSession) => Record<string, string> | undefined;
}) {
  const sessions = new Map<string, Map<string, string>>();
  const created = new Map<string, CreatedSession>();
  const received: Array<{ sessionId: string; requestId: string; text: string }> = [];

  const reply = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const readBody = async (req: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  };
  const timeline = (inputs: Map<string, string>) => {
    const frames: Array<{ at: number; event?: Record<string, unknown> & { cursor: string }; progress?: { text: string; tools: unknown[] } }> = [];
    const finals = new Map<string, string>();
    let cursor = 0;
    const settle = (event: Record<string, unknown>) => {
      frames.push({ at: cursor, event: { v: 1, cursor: String(cursor + 1), entryId: cursor + 1, ...event } });
      cursor += 1;
    };
    for (const requestId of inputs.keys()) {
      let hasFinalAssistant = false;
      for (const item of options.turnItems(requestId)) {
        if ('progress' in item) frames.push({ at: cursor, progress: item.progress as { text: string; tools: unknown[] } });
        else {
          if (item.type === 'assistant') hasFinalAssistant = true;
          settle(item);
        }
      }
      if (!hasFinalAssistant) {
        settle({ type: 'assistant', text: `Done ${requestId}`, calls: [], usage: { input: 1, output: 1, total: 2, cost: 0 }, outcome: 'stop' });
      }
      finals.set(requestId, String(cursor));
    }
    return { frames, finals };
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://pilot.local');
    if (req.method === 'GET' && url.pathname === '/v1/models') {
      return reply(res, 200, { models: [{ provider: 'vela', id: 'claude-haiku-5.5', label: 'Claude Haiku', default: true }] });
    }
    if (req.method === 'POST' && url.pathname === '/v1/sessions') {
      const body = await readBody(req) as Omit<CreatedSession, 'sessionId'>;
      let session = created.get(body.requestId);
      if (!session) {
        session = { ...body, sessionId: `s-${created.size + 1}` };
        created.set(body.requestId, session);
        sessions.set(session.sessionId, new Map());
      }
      return reply(res, 200, { sessionId: session.sessionId });
    }
    const lookup = /^\/v1\/sessions\/([^/]+)$/.exec(url.pathname);
    if (req.method === 'GET' && lookup) {
      const sessionId = decodeURIComponent(lookup[1]);
      const session = [...created.values()].find(entry => entry.sessionId === sessionId);
      if (!session || !sessions.has(sessionId)) return reply(res, 404, { error: { code: 'not_found' } });
      const mounts = (session.projects ?? []).map(project => ({
        name: project.name,
        shelfProjectId: project.shelfProjectId,
        path: `${project.access === 'rw' ? '/workspace/projects' : '/workspace/refs'}/${project.name}/`,
        writable: project.access === 'rw',
      }));
      return reply(res, 200, { sessionId, state: 'idle', createdBy: null, reason: null, queuedInput: false, mounts });
    }
    const approvalsMatch = /^\/v1\/sessions\/([^/]+)\/inputs\/([^/]+)\/approvals$/.exec(url.pathname);
    if (req.method === 'GET' && approvalsMatch) {
      return reply(res, 200, {
        sessionId: decodeURIComponent(approvalsMatch[1]),
        requestId: decodeURIComponent(approvalsMatch[2]),
        runId: `run-${decodeURIComponent(approvalsMatch[2])}`,
        inputState: 'completed',
        effectiveMediaPolicy: { version: 1, mode: 'ask', failFastOnApproval: false, approvalTimeoutMs: 300_000 },
        scopeRevisions: { workspace: 0, actor: 0, session: 0 },
        approvalsRevision: 0,
        consentRevision: 0,
        approvals: [],
      });
    }
    const match = /^\/v1\/sessions\/([^/]+)\/(inputs|controlled-inputs|events|history)$/.exec(url.pathname);
    const inputs = match ? sessions.get(decodeURIComponent(match[1])) : undefined;
    if (!match || !inputs) return reply(res, 404, { error: { code: 'not_found' } });
    const sessionId = decodeURIComponent(match[1]);

    if (req.method === 'GET' && (match[2] === 'events' || match[2] === 'history')) {
      const after = Number(url.searchParams.get('after'));
      const { frames } = timeline(inputs);
      const shown = frames.filter(frame => frame.at >= after);
      if (match[2] === 'history') return reply(res, 200, { items: shown.flatMap(frame => frame.event ? [frame.event] : []), next: null });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.flushHeaders();
      for (const frame of shown) {
        if (frame.event) res.write(`id: ${frame.event.cursor}\nevent: settled\ndata: ${JSON.stringify(frame.event)}\n\n`);
        else res.write(`event: progress\ndata: ${JSON.stringify({ v: 1, offset: 0, ...frame.progress })}\n\n`);
      }
      return;
    }
    if (req.method === 'POST') {
      const body = await readBody(req) as { requestId: string; text: string; mediaPolicy?: Record<string, unknown> };
      received.push({ sessionId, requestId: body.requestId, text: body.text });
      if (!inputs.has(body.requestId)) inputs.set(body.requestId, body.text);
      if (match[2] === 'controlled-inputs') {
        return reply(res, 200, {
          commandId: `cmd-${body.requestId}`,
          requestId: body.requestId,
          runId: `run-${body.requestId}`,
          effectiveMediaPolicy: {
            version: 1,
            mode: body.mediaPolicy?.mode ?? 'ask',
            failFastOnApproval: Boolean(body.mediaPolicy?.failFastOnApproval),
            approvalTimeoutMs: Number(body.mediaPolicy?.approvalTimeoutMs ?? 300_000),
          },
          scopeRevisions: { workspace: 0, actor: 0, session: 0 },
          approvalsRevision: 0,
          consentRevision: 0,
        });
      }
      return reply(res, 200, { commandId: `cmd-${body.requestId}` });
    }
    const requestId = url.searchParams.get('requestId') ?? '';
    if (!inputs.has(requestId)) return reply(res, 404, { error: { code: 'not_found' } });
    const session = [...created.values()].find(entry => entry.sessionId === sessionId);
    const revisions = session ? options.revisionsFor?.(requestId, session) : undefined;
    return reply(res, 200, {
      requestId,
      state: 'completed',
      finalCursor: timeline(inputs).finals.get(requestId) ?? null,
      reason: null,
      ...(revisions ? { revisions } : {}),
    });
  });

  return { server, received };
}

async function observeChatStream(
  service: SuperAgentConversations,
  chatId: string,
  onChat: (chat: SuperAgentChat) => void,
): Promise<() => void> {
  let current: SuperAgentChat | undefined;
  const fakeRes = Object.assign(new EventEmitter(), {
    destroyed: false,
    writableEnded: false,
    writableLength: 0,
    writeHead() {},
    end() {
      this.writableEnded = true;
      this.destroyed = true;
    },
    write(chunk: string) {
      for (const frame of String(chunk).split('\n\n')) {
        const event = /^event: (.+)$/m.exec(frame)?.[1];
        const data = /^data: (.*)$/m.exec(frame)?.[1];
        if (!data || event === 'ping') continue;
        let parsed: unknown;
        try { parsed = JSON.parse(data); } catch { continue; }
        if (event === 'chat-patch') {
          const next = current && applyChatPatch(current, parsed as Parameters<typeof applyChatPatch>[1]);
          if (!next) continue;
          current = next;
        } else {
          current = parsed as SuperAgentChat;
        }
        onChat(current);
      }
      return true;
    },
  });
  await service.subscribe(chatId, fakeRes as unknown as ServerResponse);
  return () => {
    fakeRes.writableEnded = true;
    fakeRes.destroyed = true;
    fakeRes.emit('close');
  };
}

async function withCloudDeploymentMode<T>(work: () => Promise<T>): Promise<T> {
  const prev = runtimeEnv.raw('deploymentMode');
  runtimeEnv.set('deploymentMode', 'cloud');
  try {
    return await work();
  } finally {
    runtimeEnv.set('deploymentMode', prev);
  }
}

test('cloud e2e: Marketing Studio injects AIGC L4 context + contextTags, syncs posters/video/brief/social BEFORE stripping opendesign-workflow-summary from stream and persisted chat', () => fixture(async store => {
  const service = new SuperAgentConversations(store);
  const records = createInMemoryScenarioStore();
  const runs = new ScenarioRuns(store.directory, undefined, undefined, records);
  const { run } = await runs.create({
    scenarioId: 'black-friday',
    requestId: 'e2e-mkt-create',
    locale: 'zh-CN',
    brief: {
      pageUrl: 'https://brand.example.com/p/duvet',
      visualStyle: 'Quiet Luxury',
      aspect: '9:16',
    },
  });

  const HERO_ID = '11111111-aaaa-4aaa-8aaa-111111111101';
  const HERO_VER = '22222222-aaaa-4aaa-8aaa-111111111101';
  const BANNER_ID = '11111111-aaaa-4aaa-8aaa-111111111102';
  const BANNER_VER = '22222222-aaaa-4aaa-8aaa-111111111102';
  const VIDEO_ID = '11111111-aaaa-4aaa-8aaa-111111111103';
  const VIDEO_VER = '22222222-aaaa-4aaa-8aaa-111111111103';
  const outputsShelfId = 'shelf-outputs-e2e-mkt';

  setGameShelfForTesting({
    async createProject() { return { projectId: outputsShelfId }; },
    async list(input: { projectId: string; revision?: string }) {
      if (input.projectId !== outputsShelfId) return { revision: 'rev-0', entries: [] };
      if (input.revision && input.revision !== 'rev-mkt-1') return { revision: input.revision, entries: [] };
      // Before turn commit (`revision === undefined`), `_outputs` starts empty so pre-turn snapshot is `[]`.
      if (!input.revision) return { revision: 'rev-mkt-0', entries: [] };
      return {
        revision: 'rev-mkt-1',
        entries: [
          { path: '.refs/scraped-product.jpg', size: 1500, etag: 'etag-ref', kind: 'file' },
          { path: 'assets/hero-poster.png', size: 2048, etag: 'etag-hero', kind: 'file' },
          { path: 'assets/pdp-banner.png', size: 3072, etag: 'etag-banner', kind: 'file' },
          { path: 'assets/promo-video.mp4', size: 8192, etag: 'etag-video', kind: 'file' },
        ],
      };
    },
  } as unknown as ShelfClient);

  const indexedPaths: string[] = [];
  setLibraryAccess(store.directory, {
    async index(req) {
      indexedPaths.push(...req.files.map(file => file.path));
      return {
        queued: 0,
        receipts: [
          { path: 'assets/hero-poster.png', status: 'confirmed', assetId: HERO_ID, versionId: HERO_VER },
          { path: 'assets/pdp-banner.png', status: 'confirmed', assetId: BANNER_ID, versionId: BANNER_VER },
          { path: 'assets/promo-video.mp4', status: 'confirmed', assetId: VIDEO_ID, versionId: VIDEO_VER },
        ],
      };
    },
    async queueCancelledOutputs() {},
    async versionFile() { return null; },
  });

  const assetMeta = new Map([
    [HERO_ID, { versionId: HERO_VER, name: 'hero-poster.png', modality: 'image' as const }],
    [BANNER_ID, { versionId: BANNER_VER, name: 'pdp-banner.png', modality: 'image' as const }],
    [VIDEO_ID, { versionId: VIDEO_VER, name: 'promo-video.mp4', modality: 'video' as const }],
  ]);

  setScenarioAccess(store.directory, {
    records,
    designStudioEnabled: true,
    publicOrigin: 'https://studio.example.com',
    async resolveAsset({ assetId }) {
      const item = assetMeta.get(assetId);
      if (!item) return null;
      return {
        asset: {
          id: assetId,
          name: item.name,
          modality: item.modality,
          currentVersionId: item.versionId,
          versions: [],
          tags: [],
          createdAt: Date.now(),
          updatedAt: Date.now(),
          trashed: false,
        } as any,
        version: {
          id: item.versionId,
          number: 1,
          filename: item.name,
          mimeType: item.modality === 'video' ? 'video/mp4' : 'image/png',
          sizeBytes: 4096,
          createdAt: Date.now(),
        } as any,
      };
    },
  });

  const summaryPayload = JSON.stringify({
    brandName: 'SNOWMAN',
    productName: '白鹅绒冬被',
    salePrice: '¥1288',
    socialPosts: [
      { platform: 'xiaohongshu', title: '一条过冬的白鹅绒被', body: '轻盈保暖不压身', hashtags: ['冬日好物'] },
    ],
  });
  const pilot = startWorkflowPilotServer({
    turnItems: () => [
      {
        progress: {
          text: `已为你生成全套电商海报与 AIGC 宣传短视频。\n\n\`\`\`${WORKFLOW_SUMMARY_FENCE}\n{"brandName":"SNOWMAN"`,
          tools: [],
        },
      },
      {
        type: 'assistant',
        text: `已为你生成全套电商海报与 AIGC 宣传短视频。\n\n\`\`\`${WORKFLOW_SUMMARY_FENCE}\n${summaryPayload}\n\`\`\``,
        calls: [],
        usage: { input: 10, output: 20, total: 30, cost: 0 },
        outcome: 'stop',
      },
    ],
    revisionsFor: () => ({ [outputsShelfId]: 'rev-mkt-1' }),
  });

  await new Promise<void>(resolve => pilot.server.listen(0, '127.0.0.1', resolve));
  const streamObservedTexts: string[] = [];
  try {
    await withCloudDeploymentMode(async () => {
      const port = (pilot.server.address() as AddressInfo).port;
      const client = createPilotClient({
        PILOT_URLS: `http://127.0.0.1:${port}`,
        PILOT_TICKET: 'ticket-workflow-e2e',
      })!;
      const runtime = {
        origin: 'http://127.0.0.1:4173',
        phase1: () => { throw new Error('not used'); },
        pilotAccess: testPilotAccess(client),
      };
      const chat = await service.create({});
      const unsub = await observeChatStream(service, chat.id, snapshot => {
        for (const msg of snapshot.messages) {
          if (msg.role === 'assistant' && msg.text) streamObservedTexts.push(msg.text);
        }
      });
      try {
        await service.start(chat.id, {
          requestId: 'req-e2e-mkt-1',
          text: 'https://brand.example.com/p/duvet',
          attachments: [{ id: 'black-friday', kind: 'workflow', title: 'E-commerce Promo Kit', runId: run.id }],
          contextTags: [
            { kind: 'mode', label: 'Marketing Studio · All-channel kit', source: 'explicit' },
            { kind: 'param', label: 'Style · Quiet Luxury', source: 'explicit' },
          ],
        }, runtime);
        const finished = await service.waitForChat(chat.id);
        assert.equal(finished.state, 'idle', finished.error);

        // 1. Pilot received AIGC e-commerce L4 context + forwarded PR 1347 contextTags.
        assert.equal(pilot.received.length, 1);
        const sentText = pilot.received[0].text;
        assert.match(sentText, /<opendesign_workflow_context>/);
        assert.match(sentText, /Marketing Studio · All-channel kit/);
        assert.match(sentText, /Style · Quiet Luxury/);
        assert.equal(sentText.match(/verified product difference/g)?.length, 1);
        assert.match(sentText, /copy hidden/i);
        assert.match(sentText, /aigc-image-set/);
        assert.match(sentText, /aigc-poster-banner/);
        assert.match(sentText, /aigc-video/);

        // 2. Live SSE stream never leaked `opendesign-workflow-summary` or raw sync JSON.
        assert.ok(streamObservedTexts.length > 0);
        for (const txt of streamObservedTexts) {
          assert.doesNotMatch(txt, /opendesign-workflow-summary/);
          assert.doesNotMatch(txt, /"brandName"/);
        }

        // 3. Finalized chat preserved merchant-facing summary prose and stripped the sync fence.
        const loaded = await service.get(chat.id);
        const assistantTexts = loaded.messages.filter(m => m.role === 'assistant').map(m => m.text);
        assert.ok(assistantTexts.some(t => t.includes('已为你生成全套电商海报与 AIGC 宣传短视频')));
        for (const txt of assistantTexts) {
          assert.doesNotMatch(txt, /opendesign-workflow-summary/);
          assert.doesNotMatch(txt, /"brandName"/);
        }

        // 4. Writeback ran BEFORE stripping and completed the entire ScenarioRun cleanly.
        const savedRun = (await runs.get(run.id)).run;
        assert.equal(savedRun.brief.brandName, 'SNOWMAN');
        assert.equal(savedRun.brief.productName, '白鹅绒冬被');
        assert.equal(savedRun.brief.salePrice, '¥1288');
        assert.equal(savedRun.steps.social.iterations.length, 1);
        assert.equal(savedRun.pool.filter(item => item.stepId === 'product-images').length, 1);
        assert.equal(savedRun.pool.filter(item => item.stepId === 'detail-page').length, 1);
        assert.equal(savedRun.pool.filter(item => item.stepId === 'sales-film').length, 1);
        assert.equal(savedRun.pool.length, 3);
        assert.ok(!indexedPaths.includes('.refs/scraped-product.jpg'), 'hidden .refs/ product photos must stay excluded from library indexing and deliverable pool');
        assert.equal(savedRun.pool.find(item => item.stepId === 'detail-page')?.label, 'pdp-banner.png');
        const progress = buildScenarioRunProgress(savedRun, findScenario('black-friday')!, {
          agentState: 'idle',
          agentSync: 'verified',
        });
        assert.equal(progress.lifecycle, 'completed');
        assert.equal(progress.counts.missingSteps, 0);
      } finally {
        unsub();
      }
    });
  } finally {
    setScenarioAccess(store.directory, undefined);
    setLibraryAccess(store.directory, undefined);
    setGameShelfForTesting(null);
    await service.close();
    await new Promise<void>(resolve => pilot.server.close(() => resolve()));
  }
}));

test('cloud e2e non-regression: ordinary SuperAgent turn receives zero workflow context and preserves normal ```json code blocks', () => fixture(async store => {
  const service = new SuperAgentConversations(store);
  const outputsShelfId = 'shelf-outputs-e2e-plain';
  setGameShelfForTesting({
    async createProject() { return { projectId: outputsShelfId }; },
    async list() { return { revision: 'rev-plain-0', entries: [] }; },
  } as unknown as ShelfClient);

  const pilot = startWorkflowPilotServer({
    turnItems: () => [
      {
        type: 'assistant',
        text: 'Here is the requested JSON config:\n\n```json\n{"example": 123}\n```',
        calls: [],
        usage: { input: 5, output: 12, total: 17, cost: 0 },
        outcome: 'stop',
      },
    ],
  });

  await new Promise<void>(resolve => pilot.server.listen(0, '127.0.0.1', resolve));
  try {
    await withCloudDeploymentMode(async () => {
      const port = (pilot.server.address() as AddressInfo).port;
      const client = createPilotClient({
        PILOT_URLS: `http://127.0.0.1:${port}`,
        PILOT_TICKET: 'ticket-plain-e2e',
      })!;
      const runtime = {
        origin: 'http://127.0.0.1:4173',
        phase1: () => { throw new Error('not used'); },
        pilotAccess: testPilotAccess(client),
      };
      const chat = await service.create({});
      await service.start(chat.id, {
        requestId: 'req-e2e-plain-1',
        text: 'Return an example JSON config for my game level.',
      }, runtime);
      const finished = await service.waitForChat(chat.id);
      assert.equal(finished.state, 'idle', finished.error);

      assert.equal(pilot.received.length, 1);
      assert.doesNotMatch(pilot.received[0].text, /<opendesign_workflow_context>/);
      assert.doesNotMatch(pilot.received[0].text, /aigc-poster-banner/);
      assert.ok(pilot.received[0].text.startsWith('Return an example JSON config for my game level.'));

      const loaded = await service.get(chat.id);
      const assistantText = loaded.messages.find(m => m.role === 'assistant')?.text ?? '';
      assert.match(assistantText, /```json\n\{"example": 123\}\n```/);
    });
  } finally {
    setGameShelfForTesting(null);
    await service.close();
    await new Promise<void>(resolve => pilot.server.close(() => resolve()));
  }
}));

test('cloud e2e: unbound template-only Marketing Studio handoff (fail-open when no runId exists) still injects AIGC L4 context without 400 error', () => fixture(async store => {
  const service = new SuperAgentConversations(store);
  const outputsShelfId = 'shelf-outputs-e2e-unbound';
  setGameShelfForTesting({
    async createProject() { return { projectId: outputsShelfId }; },
    async list() { return { revision: 'rev-unbound-0', entries: [] }; },
  } as unknown as ShelfClient);

  const pilot = startWorkflowPilotServer({
    turnItems: () => [
      {
        type: 'assistant',
        text: '已生成电商宣传海报套图与 AIGC 宣传短视频。',
        calls: [],
        usage: { input: 8, output: 14, total: 22, cost: 0 },
        outcome: 'stop',
      },
    ],
  });

  await new Promise<void>(resolve => pilot.server.listen(0, '127.0.0.1', resolve));
  try {
    await withCloudDeploymentMode(async () => {
      const port = (pilot.server.address() as AddressInfo).port;
      const client = createPilotClient({
        PILOT_URLS: `http://127.0.0.1:${port}`,
        PILOT_TICKET: 'ticket-unbound-e2e',
      })!;
      const runtime = {
        origin: 'http://127.0.0.1:4173',
        phase1: () => { throw new Error('not used'); },
        pilotAccess: testPilotAccess(client),
      };
      const chat = await service.create({});
      await service.start(chat.id, {
        requestId: 'req-e2e-unbound-1',
        text: 'https://brand.example.com/p/lotion',
        attachments: [{ id: 'black-friday', kind: 'workflow', title: 'E-commerce Promo Kit' }],
        contextTags: [
          { kind: 'mode', label: 'Marketing Studio · All-channel kit', source: 'explicit' },
          { kind: 'param', label: 'Style · Clean Studio', source: 'explicit' },
        ],
      }, runtime);
      const finished = await service.waitForChat(chat.id);
      assert.equal(finished.state, 'idle', finished.error);

      assert.equal(pilot.received.length, 1);
      const sentText = pilot.received[0].text;
      assert.match(sentText, /<opendesign_workflow_context>/);
      assert.match(sentText, /aigc-image-set/);
      assert.match(sentText, /aigc-poster-banner/);
      assert.match(sentText, /aigc-video/);
      assert.match(sentText, /Style · Clean Studio/);
      assert.equal(sentText.match(/verified product difference/g)?.length, 1);
      assert.doesNotMatch(sentText, /opendesign-workflow-summary/);
    });
  } finally {
    setGameShelfForTesting(null);
    await service.close();
    await new Promise<void>(resolve => pilot.server.close(() => resolve()));
  }
}));

test('PR 1347 seams: design-full-chain accepts aspect, channel packs tailor AIGC guidance, uploaded photos deduplicate, and late/skipped-image detail posters route cleanly', () =>
  fixture(async store => {
    const records = createInMemoryScenarioStore();
    const runs = new ScenarioRuns(store.directory, undefined, undefined, records);

    // 1. PR 1347 `launch-x` (`design-full-chain`) + `social-seed` (`3:4`) + `short-video` (`9:16`) create payloads and channel-tailored L4 guidance.
    const launchCreated = await runs.create({
      scenarioId: 'design-full-chain',
      requestId: 'pr1347-launch-x',
      locale: 'zh-CN',
      brief: {
        idea: 'Launch smart lamp',
        aspect: '16:9',
        language: 'zh-CN',
        visualStyle: 'Quiet Luxury — Editorial lighting & clean grid',
      },
    });
    assert.equal(launchCreated.run.brief.aspect, '16:9');

    const socialCreated = await runs.create({
      scenarioId: 'black-friday',
      requestId: 'pr1347-social-seed',
      locale: 'zh-CN',
      brief: { idea: 'Lotion seeding', aspect: '3:4', language: 'zh-CN' },
    });
    socialCreated.run.steps['detail-page'].status = 'skipped';
    socialCreated.run.steps['sales-film'].status = 'skipped';
    const socialCtx = buildPilotWorkflowContext({
      scenario: findScenario('black-friday')!,
      run: socialCreated.run,
      designStudioEnabled: true,
      locale: 'zh-CN',
    });
    assert.match(socialCtx, /Social visual set:.*3:4/i);
    assert.match(socialCtx, /verified product difference/);

    const shortVideoRun = (await runs.create({
      scenarioId: 'black-friday',
      requestId: 'pr1347-short-video',
      locale: 'en',
      brief: { idea: 'TikTok video', aspect: '9:16' },
    })).run;
    shortVideoRun.steps['detail-page'].status = 'skipped';
    shortVideoRun.steps.social.status = 'skipped';
    const shortVideoCtx = buildPilotWorkflowContext({
      scenario: findScenario('black-friday')!,
      run: shortVideoRun,
      designStudioEnabled: true,
      locale: 'en',
    });
    assert.match(shortVideoCtx, /Cover\/anchor frame: 1 high-impact raster PNG\/JPG key cover \(9:16\)/i);
    assert.doesNotMatch(shortVideoCtx, /selling-point callout poster/i);
    assert.match(shortVideoCtx, /verified product difference/);

    // 2. Uploaded product photo present in BOTH run.pool and explicit `kind: 'asset'` attachment deduplicates to 1 copy and 1 AttachmentRef.
    const UPLOADED_ASSET_ID = '66666666-6666-4666-8666-666666666666';
    const UPLOADED_VERSION_ID = '77777777-7777-4777-8777-777777777777';
    const dedupRun = (await runs.create({
      scenarioId: 'black-friday',
      requestId: 'pr1347-dedup-photo',
      locale: 'zh-CN',
      brief: { idea: 'Photo kit' },
    })).run;
    dedupRun.pool.push({
      id: 'pool-photo-1',
      kind: 'image',
      ref: { type: 'asset', assetId: UPLOADED_ASSET_ID, versionId: UPLOADED_VERSION_ID },
      label: 'bottle.png',
      stepId: null,
      source: 'upload',
      tags: ['product'],
      pinned: true,
      addedAt: 100,
    });
    const copiedCounts: number[] = [];
    const preparedDedup = await preparePilotAttachments(
      [
        { kind: 'workflow', id: 'black-friday', runId: dedupRun.id, title: 'E-commerce Promo Kit' },
        { kind: 'asset', id: UPLOADED_ASSET_ID, versionId: UPLOADED_VERSION_ID, title: 'bottle.png' },
      ],
      {
        upload: async () => null,
        screenshot: async () => null,
        hasGame: async () => false,
        libraryVersion: async () => ({
          filename: 'bottle.png',
          mimeType: 'image/png',
          sizeBytes: 1024,
          shelf: { projectId: 'sh-lib', path: 'assets/bottle.png', revision: 'r1' },
        }),
        workflowRun: async () => ({ scenario: findScenario('black-friday')!, run: dedupRun, designStudioEnabled: true, locale: 'zh-CN' }),
        copyToGame: async (_projectId, files) => { copiedCounts.push(files.length); },
      },
    );
    const handedDedup = await preparedDedup!.handOver({
      target: { shelfProjectId: 'sh-att', mountDir: '/workspace/refs/_attachments/' },
      showImages: true,
    });
    assert.deepEqual(copiedCounts, [1]);
    assert.equal(handedDedup.attachments.length, 1);
    assert.match(handedDedup.text, /verified product difference/);

    // 3. Late 1-by-1 image confirmation without banner keyword routes second image to `detail-page`.
    const scenario = findScenario('black-friday')!;
    const lateRun = (await runs.create({
      scenarioId: 'black-friday',
      requestId: 'late-detail-poster',
      locale: 'en',
      brief: { productName: 'Kettle' },
    })).run;
    lateRun.steps['sales-film'].status = 'skipped';
    lateRun.steps.social.status = 'skipped';
    await records.save(lateRun);

    const IMG_1 = 'cccccccc-1111-4111-8111-111111111101';
    const VER_1 = 'dddddddd-1111-4111-8111-111111111101';
    const IMG_2 = 'cccccccc-1111-4111-8111-111111111102';
    const VER_2 = 'dddddddd-1111-4111-8111-111111111102';
    const lateMeta = new Map([
      [IMG_1, { versionId: VER_1, name: 'shot-01.png' }],
      [IMG_2, { versionId: VER_2, name: 'shot-02.png' }],
    ]);
    let latePolls = 0;
    const lateWb = await writeBackPilotWorkflowTurn({
      chat: {
        id: 'chat-late-split',
        messages: [
          { id: 'u1', role: 'user', text: 'Make posters', createdAt: 100, attachments: [{ kind: 'workflow', id: 'black-friday', runId: lateRun.id, title: 'Kit' }] },
          { id: 'a1', role: 'assistant', text: 'Done', createdAt: 200 },
        ],
        artifacts: [],
      },
      directory: store.directory,
      turnStartedAt: 100,
      turnUserMessageId: 'u1',
      pilotRequestId: 'req-late-split',
      outcomeState: 'idle',
      outputsProjectId: 'sh-out',
      outputsCommittedRevision: 'rev-1',
      turnChangedOutputPaths: new Set(['assets/shot-01.png', 'assets/shot-02.png']),
      indexedReceipts: [
        { path: 'assets/shot-01.png', status: 'confirmed', assetId: IMG_1, versionId: VER_1 },
        { path: 'assets/shot-02.png', status: 'pending', jobId: 'job-shot-02' },
      ],
      foregroundDelaysMs: [],
      backgroundDelaysMs: [1],
      libraryAccess: {
        index: async () => {
          latePolls += 1;
          return { receipts: [{ path: 'assets/shot-02.png', status: 'confirmed', assetId: IMG_2, versionId: VER_2 }] };
        },
        queueCancelledOutputs: async () => {},
        versionFile: async () => null,
      },
      scenarioAccess: {
        records,
        designStudioEnabled: true,
        publicOrigin: 'https://studio.example.com',
        resolveAsset: async ({ assetId }) => {
          const item = lateMeta.get(assetId);
          if (!item) return null;
          return {
            asset: { id: assetId, name: item.name, modality: 'image', currentVersionId: item.versionId, versions: [], tags: [], createdAt: 150, updatedAt: 150, trashed: false } as any,
            version: { id: item.versionId, number: 1, filename: item.name, mimeType: 'image/png', sizeBytes: 1024, createdAt: 150 } as any,
          };
        },
      },
    });
    assert.ok(lateWb.reconcilePromise);
    await lateWb.reconcilePromise;
    assert.equal(latePolls, 1);
    const savedLate = (await runs.get(lateRun.id)).run;
    assert.equal(savedLate.pool.filter(item => item.stepId === 'product-images').length, 1);
    assert.equal(savedLate.pool.filter(item => item.stepId === 'detail-page').length, 1);
    assert.equal(buildScenarioRunProgress(savedLate, scenario, { agentState: 'idle', agentSync: 'verified' }).lifecycle, 'completed');

    // 4. Skipped `product-images` + active `detail-page` routes generated poster straight to `detail-page`.
    const detailOnlyRun = (await runs.create({
      scenarioId: 'black-friday',
      requestId: 'detail-only-poster',
      locale: 'en',
      brief: { productName: 'Kettle' },
    })).run;
    detailOnlyRun.steps['product-images'].status = 'skipped';
    detailOnlyRun.steps['sales-film'].status = 'skipped';
    detailOnlyRun.steps.social.status = 'skipped';
    await records.save(detailOnlyRun);

    await writeBackPilotWorkflowTurn({
      chat: {
        id: 'chat-detail-only',
        messages: [
          { id: 'u2', role: 'user', text: 'Banner only', createdAt: 100, attachments: [{ kind: 'workflow', id: 'black-friday', runId: detailOnlyRun.id, title: 'Kit' }] },
          { id: 'a2', role: 'assistant', text: 'Done', createdAt: 200 },
        ],
        artifacts: [],
      },
      directory: store.directory,
      turnStartedAt: 100,
      turnUserMessageId: 'u2',
      pilotRequestId: 'req-detail-only',
      outcomeState: 'idle',
      turnChangedOutputPaths: new Set(['assets/pdp-banner.png']),
      indexedReceipts: [{ path: 'assets/pdp-banner.png', status: 'confirmed', assetId: IMG_1, versionId: VER_1 }],
      scenarioAccess: {
        records,
        designStudioEnabled: true,
        publicOrigin: 'https://studio.example.com',
        resolveAsset: async () => ({
          asset: { id: IMG_1, name: 'pdp-banner.png', modality: 'image', currentVersionId: VER_1, versions: [], tags: [], createdAt: 150, updatedAt: 150, trashed: false } as any,
          version: { id: VER_1, number: 1, filename: 'pdp-banner.png', mimeType: 'image/png', sizeBytes: 1024, createdAt: 150 } as any,
        }),
      },
    });
    const savedDetailOnly = (await runs.get(detailOnlyRun.id)).run;
    assert.equal(savedDetailOnly.pool.filter(item => item.stepId === 'detail-page').length, 1);
    assert.equal(buildScenarioRunProgress(savedDetailOnly, scenario, { agentState: 'idle', agentSync: 'verified' }).lifecycle, 'completed');
  }));

test('cloud e2e: unbound design-full-chain template respects scenarioAccess.designStudioEnabled=false', () => fixture(async store => {
  const service = new SuperAgentConversations(store);
  const records = createInMemoryScenarioStore();
  const outputsShelfId = 'shelf-outputs-e2e-design-off';
  setGameShelfForTesting({
    async createProject() { return { projectId: outputsShelfId }; },
    async list() { return { revision: 'rev-design-off-0', entries: [] }; },
  } as unknown as ShelfClient);
  setScenarioAccess(store.directory, {
    records,
    designStudioEnabled: false,
    publicOrigin: 'https://studio.example.com',
  });

  const pilot = startWorkflowPilotServer({
    turnItems: () => [
      {
        type: 'assistant',
        text: 'Prepared the launch visuals and noted that Design Studio web pages are unavailable here.',
        calls: [],
        usage: { input: 6, output: 10, total: 16, cost: 0 },
        outcome: 'stop',
      },
    ],
  });

  await new Promise<void>(resolve => pilot.server.listen(0, '127.0.0.1', resolve));
  try {
    await withCloudDeploymentMode(async () => {
      const port = (pilot.server.address() as AddressInfo).port;
      const client = createPilotClient({
        PILOT_URLS: `http://127.0.0.1:${port}`,
        PILOT_TICKET: 'ticket-design-off-e2e',
      })!;
      const runtime = {
        origin: 'http://127.0.0.1:4173',
        phase1: () => { throw new Error('not used'); },
        pilotAccess: testPilotAccess(client),
      };
      const chat = await service.create({});
      await service.start(chat.id, {
        requestId: 'req-e2e-design-off-1',
        text: 'Launch smart lamp',
        attachments: [{ id: 'design-full-chain', kind: 'workflow', title: 'Landing Page & Launch Kit' }],
      }, runtime);
      const finished = await service.waitForChat(chat.id);
      assert.equal(finished.state, 'idle', finished.error);

      assert.equal(pilot.received.length, 1);
      const sentText = pilot.received[0].text;
      const match = sentText.match(/<opendesign_workflow_context>\n([\s\S]*?)\n<\/opendesign_workflow_context>/);
      assert.ok(match);
      const parsed = JSON.parse(match[1]) as {
        designStudioAvailable: boolean;
        unavailableDeliverables?: string[];
      };
      assert.equal(parsed.designStudioAvailable, false);
      assert.deepEqual(parsed.unavailableDeliverables, ['landing-page', 'embed-images']);
    });
  } finally {
    setScenarioAccess(store.directory, undefined);
    setGameShelfForTesting(null);
    await service.close();
    await new Promise<void>(resolve => pilot.server.close(() => resolve()));
  }
}));

test('edge cases: compacted storefront omits MP4 video, outer code fences stay intact, info-string/mixed-case summaries parse, and Turn 2 PDP banner routes to detail-page', () =>
  fixture(async store => {
    const scenario = findScenario('black-friday')!;
    const records = createInMemoryScenarioStore();
    const runs = new ScenarioRuns(store.directory, undefined, undefined, records);

    // 1. Under Stage 3/4/5 byte-budget compaction, storefront (sales-film skipped) omits MP4 promo video and preserves (1:1).
    const hugeStorefrontRun = (await runs.create({
      scenarioId: 'black-friday',
      requestId: 'edge-huge-storefront',
      locale: 'zh-CN',
      brief: {
        pageUrl: 'https://item.example.com/down-duvet',
        aspect: '1:1',
        productName: 'Snowman Goose Down Duvet',
        brandName: 'SNOWMAN',
        idea: 'Warm winter down duvet '.repeat(80),
        productDescription: '95% white goose down, 650g fill weight, breathable cotton shell '.repeat(40),
        buyerReviews: 'Super warm and lightweight '.repeat(60),
        visualStyle: 'Quiet Luxury editorial grid '.repeat(10),
        audience: 'Winter home shoppers '.repeat(10),
      },
    })).run;
    hugeStorefrontRun.steps['sales-film'].status = 'skipped';
    hugeStorefrontRun.steps.social.status = 'skipped';
    hugeStorefrontRun.pool = Array.from({ length: 10 }, (_, idx) => ({
      id: `pool-huge-${idx}`,
      kind: 'image' as const,
      ref: {
        type: 'asset' as const,
        assetId: `11111111-1111-4111-8111-11111111110${idx}`,
        versionId: `22222222-2222-4222-8222-22222222220${idx}`,
      },
      label: `long-product-reference-photo-angle-${idx}-studio-high-res.png`,
      source: 'upload' as const,
      stepId: null,
      tags: ['product'],
      pinned: true,
      addedAt: idx + 1,
    }));
    const hugePaths = new Map(
      hugeStorefrontRun.pool.map(item => [
        `${item.ref.assetId}:${item.ref.versionId}`,
        `/workspace/refs/_attachments/.openmotion/attachments/library/${item.ref.assetId}/${item.ref.versionId}/${item.label}`,
      ]),
    );
    const compactedStorefront = buildPilotWorkflowContext({
      scenario,
      run: hugeStorefrontRun,
      designStudioEnabled: true,
      locale: 'zh-CN',
      poolAssetPaths: hugePaths,
    });
    assert.ok(Buffer.byteLength(compactedStorefront, 'utf8') <= WORKFLOW_CONTEXT_MAX_BYTES);
    const compactedParsed = JSON.parse(compactedStorefront.split('\n').slice(1, -1).join('\n')) as { guidance: string[] };
    assert.ok(!compactedParsed.guidance.some(line => /MP4|promo video/i.test(line)));
    assert.equal(compactedParsed.guidance.join(' ').match(/verified product difference/g)?.length, 1);
    assert.match(compactedStorefront, /Quiet Luxury/);
    assert.ok(compactedStorefront.includes([...hugePaths.values()].at(-1)!));
    assert.ok(compactedParsed.guidance.some(line => line.includes('(1:1)') && line.includes('output_role="deliverable"')));

    // 2. CommonMark-aware summary fence scanner preserves outer code blocks & mid-line non-protocol ticks while parsing info-string/mixed-case/4-tick closures.
    const nestedDoc = 'Example:\n\n````markdown\n```opendesign-workflow-summary\n{"brief":{"productName":"Demo"}}\n```\n````';
    assert.equal(stripWorkflowSummaryFence(nestedDoc), nestedDoc);
    assert.equal(parseWorkflowSummaryBlock(nestedDoc, scenario), null);
    assert.equal(stripWorkflowSummaryFence('Do not type ```open'), 'Do not type ```open');
    assert.equal(stripWorkflowSummaryFence('Done!```opendesign-work'), 'Done!');

    const fourTickClose = 'Intro.\n\n```opendesign-workflow-summary\n{"brief":{"productName":"Mug"}}\n````\n\nVisible outro!';
    assert.equal(stripWorkflowSummaryFence(fourTickClose), 'Intro.\n\nVisible outro!');
    assert.equal(parseWorkflowSummaryBlock(fourTickClose, scenario)?.brief?.productName, 'Mug');

    const infoJsonSuffix = 'Done!\n\n```opendesign-workflow-summary json\n{"brief":{"productName":"Ceramic Mug"}}\n```';
    assert.equal(stripWorkflowSummaryFence(infoJsonSuffix), 'Done!');
    assert.equal(parseWorkflowSummaryBlock(infoJsonSuffix, scenario)?.brief?.productName, 'Ceramic Mug');

    const mixedCaseFence = 'Done!\n\n```OpenDesign-Workflow-Summary\n{"brief":{"productName":"Mixed Mug"}}\n```';
    assert.equal(stripWorkflowSummaryFence(mixedCaseFence), 'Done!');
    assert.equal(parseWorkflowSummaryBlock(mixedCaseFence, scenario)?.brief?.productName, 'Mixed Mug');

    // 3. Follow-up Turn 2 regeneration: a new PDP banner still routes to `detail-page` while ordinary shots stay on `product-images`.
    const regenRun = (await runs.create({
      scenarioId: 'black-friday',
      requestId: 'edge-regen-banner',
      locale: 'en',
      brief: { productName: 'Ceramic Mug' },
    })).run;
    const HERO_1 = 'eeeeeeee-1111-4111-8111-111111111101';
    const HERO_1_V = 'ffffffff-1111-4111-8111-111111111101';
    const BANNER_1 = 'eeeeeeee-1111-4111-8111-111111111102';
    const BANNER_1_V = 'ffffffff-1111-4111-8111-111111111102';
    const BANNER_2 = 'eeeeeeee-1111-4111-8111-111111111103';
    const BANNER_2_V = 'ffffffff-1111-4111-8111-111111111103';
    const LIFESTYLE_2 = 'eeeeeeee-1111-4111-8111-111111111104';
    const LIFESTYLE_2_V = 'ffffffff-1111-4111-8111-111111111104';
    regenRun.pool.push(
      {
        id: 'pool-t1-hero',
        kind: 'image',
        ref: { type: 'asset', assetId: HERO_1, versionId: HERO_1_V },
        label: 'hero.png',
        source: 'agent',
        stepId: 'product-images',
        tags: [],
        pinned: false,
        addedAt: 100,
      },
      {
        id: 'pool-t1-banner',
        kind: 'image',
        ref: { type: 'asset', assetId: BANNER_1, versionId: BANNER_1_V },
        label: 'pdp-banner.png',
        source: 'agent',
        stepId: 'detail-page',
        tags: [],
        pinned: false,
        addedAt: 100,
      },
    );
    await records.save(regenRun);
    const meta = new Map([
      [BANNER_2, { versionId: BANNER_2_V, name: 'pdp-banner-v2.png' }],
      [LIFESTYLE_2, { versionId: LIFESTYLE_2_V, name: 'lifestyle-v2.png' }],
    ]);
    const turn2 = await writeBackPilotWorkflowTurn({
      chat: {
        id: 'chat-regen-banner',
        messages: [
          {
            id: 'u-t2',
            role: 'user',
            text: 'Regenerate PDP banner and a lifestyle shot',
            createdAt: 300,
            attachments: [{ kind: 'workflow', id: 'black-friday', runId: regenRun.id, title: 'Mug Kit' }],
          },
          { id: 'a-t2', role: 'assistant', text: 'Updated both.', createdAt: 350 },
        ],
        artifacts: [],
      },
      directory: store.directory,
      turnStartedAt: 300,
      turnUserMessageId: 'u-t2',
      pilotRequestId: 'req-regen-banner-2',
      outcomeState: 'idle',
      turnChangedOutputPaths: new Set(['assets/pdp-banner-v2.png', 'assets/lifestyle-v2.png']),
      indexedReceipts: [
        { path: 'assets/pdp-banner-v2.png', status: 'confirmed', assetId: BANNER_2, versionId: BANNER_2_V },
        { path: 'assets/lifestyle-v2.png', status: 'confirmed', assetId: LIFESTYLE_2, versionId: LIFESTYLE_2_V },
      ],
      scenarioAccess: {
        records,
        designStudioEnabled: true,
        publicOrigin: 'https://studio.example.com',
        resolveAsset: async ({ assetId }) => {
          const item = meta.get(assetId);
          if (!item) return null;
          return {
            asset: { id: assetId, name: item.name, modality: 'image', currentVersionId: item.versionId, versions: [], tags: [], createdAt: 320, updatedAt: 320, trashed: false } as any,
            version: { id: item.versionId, number: 1, filename: item.name, mimeType: 'image/png', sizeBytes: 2048, createdAt: 320 } as any,
          };
        },
      },
    });
    assert.equal(turn2.addedPoolCount, 2);
    const savedRegen = (await runs.get(regenRun.id)).run;
    assert.equal(
      savedRegen.pool.find(item => item.ref.type === 'asset' && item.ref.assetId === BANNER_2)?.stepId,
      'detail-page',
    );
    assert.equal(
      savedRegen.pool.find(item => item.ref.type === 'asset' && item.ref.assetId === LIFESTYLE_2)?.stepId,
      'product-images',
    );
  }));
