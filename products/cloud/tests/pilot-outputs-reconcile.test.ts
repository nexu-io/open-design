import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createPilotClient } from '../gateway/cloud/pilot/client.ts';
import { pilotInputRequestId } from '../gateway/cloud/pilot/run.ts';
import {
  clearPendingWorkflowOutputBaselinesForTesting,
  indexAndWriteBackPilotTurnOutputs,
  setScenarioAccess,
  snapshotWorkflowOutputsBeforeTurn,
} from '../gateway/cloud/scenario-runs.ts';
import { setGameShelfForTesting, type ShelfClient } from '../gateway/cloud/shelf/client.ts';
import { setLibraryAccess } from '../gateway/cloud/shelf/library-index.ts';
import { chatOutputsFileUrl, reconcilePilotOutputArtifacts } from '../gateway/cloud/shelf/outputs.ts';
import { ScenarioRuns } from '../gateway/scenario-runs.ts';
import {
  SuperAgentConversations,
  setConversationStores,
  setPilotTurnStore,
} from '../gateway/super-agent.ts';
import { assetMediaUrl } from '../shared/asset-library.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';
import { buildScenarioRunProgress, scenarioDeliveryIssues } from '../shared/scenario-delivery.ts';
import { findScenario } from '../shared/scenarios.ts';
import type { PilotTurnStore, StoredPilotGrant } from '../src/contracts/pilot-turns.ts';
import type { ScenarioRecordStore } from '../src/contracts/scenario-store.ts';
import { turnHolderValue } from '../src/services/agent-turns.ts';
import { fixture } from './fixtures.ts';
import { sharedConversations } from './shared-conversations.ts';

function memoryScenarioStore(): ScenarioRecordStore {
  const runs = new Map<string, Record<string, unknown>>();
  const receipts = new Map<string, { inputHash: string; result: unknown }>();
  return {
    async list() {
      return [...runs.values()].map(item => structuredClone(item));
    },
    async read(runId) {
      const found = runs.get(runId);
      return found ? structuredClone(found) : null;
    },
    async save(run) {
      runs.set(run.id, structuredClone(run));
    },
    async readReceipt(scope, requestId) {
      const hit = receipts.get(`${scope}:${requestId}`);
      return hit ? structuredClone(hit) : null;
    },
    async writeReceipt(scope, requestId, receipt) {
      receipts.set(`${scope}:${requestId}`, structuredClone(receipt));
    },
    async withLock(work) {
      return work();
    },
    bundles: {
      async saveBundle() { return { storageKey: 'unused' }; },
      async hasBundle() { return false; },
      async readBundleMetadata() { return null; },
      async openBundleStream() { return null; },
    },
  };
}

test('reconciles a standalone GLB as a versioned download without an image preview', () => {
  const chat: Parameters<typeof reconcilePilotOutputArtifacts>[0]['chat'] = { id: 'glb-chat', artifacts: [] };
  const path = 'assets/tree.glb';
  const listedFiles = [
    { path, size: 256, etag: 'tree' },
    { path: 'assets/.hidden/tree.glb', size: 256, etag: 'hidden' },
    { path: 'assets/empty.glb', size: 0, etag: 'empty' },
    { path: 'assets/provenance.json', size: 42, etag: 'license' },
  ];
  const first = reconcilePilotOutputArtifacts({ chat, listedFiles, committedRevision: '1' });
  assert.deepEqual(first.addedIds, [`pilot-asset:${chat.id}:${path}`]);
  const [card] = chat.artifacts;
  assert.equal(card.kind, 'asset-3d');
  assert.equal(card.mimeType, 'model/gltf-binary');
  assert.equal(card.filePath, path);
  assert.equal(card.url, chatOutputsFileUrl(chat.id, path) + '&v=rev-1');
  assert.ok(!('previewUrl' in card));
  const updated = reconcilePilotOutputArtifacts({ chat, listedFiles, committedRevision: '2' });
  assert.deepEqual(updated.addedIds, []);
  assert.equal(card.url, chatOutputsFileUrl(chat.id, path) + '&v=rev-2');
  assert.ok(!('previewUrl' in card));
});

test('reconcilePilotOutputArtifacts prunes moved _outputs cards and surfaces synthesized deliverables while preserving game cards', () => {
  const chatId = 'chat-reconcile-1';
  const movedUrl = `${chatOutputsFileUrl(chatId, 'assets/bf_hero_base.png')}&v=bf-hero-01`;
  const keptUrl = `${chatOutputsFileUrl(chatId, 'assets/kept_clip.mp4')}&v=clip-01`;
  const chat = {
    id: chatId,
    activeArtifactId: `pilot-asset:${chatId}:assets/bf_hero_base.png`,
    artifacts: [
      {
        id: 'game:g1',
        kind: 'game-project' as const,
        title: 'Unrelated Game',
        projectId: 'g1',
        url: '/play/g1',
        createdAt: 10,
        updatedAt: 10,
        presentedAt: 10,
      },
      {
        id: `pilot-asset:${chatId}:assets/bf_hero_base.png`,
        kind: 'asset-image' as const,
        title: 'Raw Hero Plate',
        filePath: 'assets/bf_hero_base.png',
        url: movedUrl,
        previewUrl: movedUrl,
        createdAt: 20,
        updatedAt: 20,
        presentedAt: 20,
      },
      {
        id: `pilot-asset:${chatId}:assets/kept_clip.mp4`,
        kind: 'asset-video' as const,
        title: 'Kept Promo Clip',
        filePath: 'assets/kept_clip.mp4',
        url: keptUrl,
        previewUrl: keptUrl,
        sizeBytes: 1000,
        createdAt: 30,
        updatedAt: 30,
        presentedAt: 30,
      },
    ],
  };

  const turnArtifactIds = new Set([`pilot-asset:${chatId}:assets/bf_hero_base.png`]);
  const presentedArtifactIds = new Set([`pilot-asset:${chatId}:assets/bf_hero_base.png`]);
  const res = reconcilePilotOutputArtifacts({
    chat,
    committedRevision: '12',
    outputsBeforeTurn: new Map(),
    turnArtifactIds,
    presentedArtifactIds,
    listedFiles: [
      { path: 'assets/bf01_hero_poster.png', size: 2800000, etag: 'e1' },
      { path: 'assets/pdp_hero_banner.png', size: 1500000, etag: 'e2' },
      { path: 'assets/bf_sales_film.mp4', size: 3200000, etag: 'e3' },
      { path: 'assets/kept_clip.mp4', size: 1200, etag: 'e4' },
      { path: 'assets/notes.json', size: 120, etag: 'e5' },
      { path: 'README.md', size: 80, etag: 'e6' },
    ],
  });

  assert.equal(res.changed, true);
  assert.deepEqual(res.prunedIds, [`pilot-asset:${chatId}:assets/bf_hero_base.png`]);
  assert.deepEqual(res.addedIds, [
    `pilot-asset:${chatId}:assets/bf01_hero_poster.png`,
    `pilot-asset:${chatId}:assets/bf_sales_film.mp4`,
    `pilot-asset:${chatId}:assets/pdp_hero_banner.png`,
  ]);
  assert.ok(!chat.artifacts.some(item => item.filePath === 'assets/bf_hero_base.png'));
  assert.ok(chat.artifacts.some(item => item.id === 'game:g1'));
  const kept = chat.artifacts.find(item => item.filePath === 'assets/kept_clip.mp4');
  assert.equal(kept?.title, 'Kept Promo Clip', 'existing rich metadata is preserved');
  assert.equal(kept?.sizeBytes, 1200);
  const poster = chat.artifacts.find(item => item.filePath === 'assets/bf01_hero_poster.png');
  assert.equal(poster?.kind, 'asset-image');
  assert.match(poster?.url ?? '', /path=assets%2Fbf01_hero_poster\.png.*&v=rev-12/);
  const video = chat.artifacts.find(item => item.filePath === 'assets/bf_sales_film.mp4');
  assert.equal(video?.kind, 'asset-video');
  assert.ok(!chat.artifacts.some(item => item.filePath === 'assets/notes.json' || item.filePath === 'README.md'));
  assert.ok(!turnArtifactIds.has(`pilot-asset:${chatId}:assets/bf_hero_base.png`));
  assert.ok(presentedArtifactIds.has(`pilot-asset:${chatId}:assets/bf01_hero_poster.png`));
  assert.equal(chat.activeArtifactId, `pilot-asset:${chatId}:assets/pdp_hero_banner.png`);
});

test('interrupted workflow turn preserves unsettled _outputs baseline so resumed turn writes back prior deliverables and reconciles cards', () => fixture(async store => {
  const scenario = findScenario('black-friday')!;
  const records = memoryScenarioStore();
  const runs = new ScenarioRuns(store.directory, undefined, undefined, records);
  const { run } = await runs.create({
    scenarioId: 'black-friday',
    requestId: 'req-create-kinto-resume-test',
    brief: { pageUrl: 'https://kinto-usa.com/products/20931' },
  });

  const POSTER_1_ID = 'aaaa1111-1111-4111-8111-111111111111';
  const POSTER_1_VER = 'aaaa1111-1111-4111-8111-111111111112';
  const BANNER_ID = 'aaaa2222-2222-4222-8222-222222222221';
  const BANNER_VER = 'aaaa2222-2222-4222-8222-222222222222';
  const VIDEO_ID = 'aaaa3333-3333-4333-8333-333333333331';
  const VIDEO_VER = 'aaaa3333-3333-4333-8333-333333333332';

  const assetMeta: Record<string, { name: string; modality: 'image' | 'video'; createdAt: number }> = {
    [`${POSTER_1_ID}:${POSTER_1_VER}`]: { name: 'bf01_hero_poster.png', modality: 'image', createdAt: 100 },
    [`${BANNER_ID}:${BANNER_VER}`]: { name: 'pdp_hero_banner.png', modality: 'image', createdAt: 110 },
    [`${VIDEO_ID}:${VIDEO_VER}`]: { name: 'bf_sales_film.mp4', modality: 'video', createdAt: 220 },
  };
  const receiptByPath: Record<string, { assetId: string; versionId: string }> = {
    'assets/bf01_hero_poster.png': { assetId: POSTER_1_ID, versionId: POSTER_1_VER },
    'assets/pdp_hero_banner.png': { assetId: BANNER_ID, versionId: BANNER_VER },
    'assets/bf_sales_film.mp4': { assetId: VIDEO_ID, versionId: VIDEO_VER },
  };

  let shelfRevision = '2';
  let shelfFiles: Array<{ path: string; size: number; etag: string }> = [
    { path: 'assets/bf_hero_base.png', size: 4000, etag: 'etag-raw-1' },
    { path: 'assets/bf01_hero_poster.png', size: 2800, etag: 'etag-p1' },
    { path: 'assets/pdp_hero_banner.png', size: 1500, etag: 'etag-banner' },
  ];

  setGameShelfForTesting({
    async list({ revision }: { revision?: string }) {
      if (revision === '1') return { revision: '1', entries: [] };
      return { revision: shelfRevision, entries: shelfFiles.map(file => ({ kind: 'file' as const, ...file })) };
    },
  } as never);
  setLibraryAccess(store.directory, {
    async index({ files }) {
      return {
        receipts: files
          .filter(file => receiptByPath[file.path])
          .map(file => ({
            path: file.path,
            status: 'confirmed' as const,
            ...receiptByPath[file.path],
          })),
      };
    },
    async queueCancelledOutputs() {},
  });
  setScenarioAccess(store.directory, {
    records,
    designStudioEnabled: false,
    publicOrigin: 'https://studio.example.com',
    async resolveAsset({ assetId, versionId }) {
      const meta = assetMeta[`${assetId}:${versionId}`];
      if (!meta) return null;
      return {
        asset: { id: assetId, name: meta.name, modality: meta.modality } as never,
        version: { id: versionId, createdAt: meta.createdAt } as never,
      };
    },
  });

  const chatId = 'chat-interrupted-resume';
  const staleRawUrl = `${chatOutputsFileUrl(chatId, 'assets/bf_hero_base.png')}&v=raw-1`;
  const chat: any = {
    id: chatId,
    title: 'kinto-usa.com',
    engine: 'pilot',
    state: 'running',
    createdAt: 50,
    updatedAt: 50,
    remote: {
      session: {
        id: 'sess-1',
        mounts: [{ projectId: '_outputs', shelfProjectId: 'shelf-out-kinto', access: 'rw' }],
      },
    },
    messages: [
      {
        id: 'u-1',
        role: 'user',
        text: 'Generate full campaign kit for https://kinto-usa.com/products/20931',
        attachments: [{ kind: 'workflow', id: 'black-friday', runId: run.id, title: scenario.title }],
        createdAt: 50,
      },
    ],
    artifacts: [
      {
        id: `pilot-asset:${chatId}:assets/bf_hero_base.png`,
        kind: 'asset-image',
        title: 'Raw Hero Plate',
        filePath: 'assets/bf_hero_base.png',
        url: staleRawUrl,
        previewUrl: staleRawUrl,
        createdAt: 90,
        updatedAt: 90,
        presentedAt: 90,
      },
    ],
    activeArtifactId: `pilot-asset:${chatId}:assets/bf_hero_base.png`,
  };

  try {
    // Turn 1 starts before `_outputs` project exists; baseline is empty and immediately recorded on chat.remote.
    const t1Baseline = await snapshotWorkflowOutputsBeforeTurn(store.directory, chat, 'u-1', 'req-turn-1');
    assert.equal(t1Baseline?.size, 0);
    assert.deepEqual(chat.remote.workflowOutputsUnsettledBaseline, { empty: true, requestId: 'req-turn-1' });

    // During Turn 1, Pilot creates `_outputs` and writes posters, then times out / cancels.
    chat.remote.outputsShelfProjectId = 'shelf-out-kinto';
    // Interim `onCancelled` callback (`skipWriteback: true`) must not drop the baseline.
    await indexAndWriteBackPilotTurnOutputs({
      directory: store.directory,
      chat,
      hasPilotStop: true,
      setCancelledOutputs: () => {},
      turnStartedAt: 50,
      turnUserMessageId: 'u-1',
      pilotRequestId: 'req-turn-1',
      outcome: { state: 'cancelled' },
      skipWriteback: true,
    });
    await indexAndWriteBackPilotTurnOutputs({
      directory: store.directory,
      chat,
      hasPilotStop: true,
      setCancelledOutputs: () => {},
      turnStartedAt: 50,
      turnUserMessageId: 'u-1',
      pilotRequestId: 'req-turn-1',
      outcome: { state: 'cancelled' },
    });
    assert.deepEqual(chat.remote.workflowOutputsUnsettledBaseline, { empty: true, requestId: 'req-turn-1' });

    // Turn 2 (`Continue`) moves raw plate to `.components/`, adds `bf_sales_film.mp4`, and emits social summary.
    shelfRevision = '3';
    shelfFiles = [
      { path: '.components/bf_hero_base.png', size: 4000, etag: 'etag-raw-1' },
      { path: 'assets/bf01_hero_poster.png', size: 2800, etag: 'etag-p1' },
      { path: 'assets/pdp_hero_banner.png', size: 1500, etag: 'etag-banner' },
      { path: 'assets/bf_sales_film.mp4', size: 3200, etag: 'etag-vid' },
    ];
    chat.messages.push(
      { id: 'u-2', role: 'user', text: 'Continue', createdAt: 200 },
      {
        id: 'a-2',
        role: 'assistant',
        text: [
          'All deliverables ready.',
          '```opendesign-workflow-summary',
          JSON.stringify({
            brandName: 'KINTO',
            productName: 'TRAVEL TUMBLER 350ml',
            socialPosts: [{ platform: 'xiaohongshu', title: 'KINTO 随行杯', body: '65℃ 保温 6 小时', hashtags: ['KINTO'] }],
          }),
          '```',
        ].join('\n'),
        createdAt: 250,
      },
    );

    const t2Baseline = await snapshotWorkflowOutputsBeforeTurn(store.directory, chat, 'u-2', 'req-turn-2');
    assert.equal(t2Baseline?.size, 0, 'resumed turn restores the carried pre-interruption empty baseline');

    // Even if Turn 2 reported no new `_outputs` revision in `outcome.revisions`, unsettled baseline still indexes & reconciles!
    const t2End = await indexAndWriteBackPilotTurnOutputs({
      directory: store.directory,
      chat,
      setCancelledOutputs: () => {},
      turnStartedAt: 200,
      turnUserMessageId: 'u-2',
      pilotRequestId: 'req-turn-2',
      outcome: { state: 'idle', revisions: {} },
    });
    assert.equal(t2End.chatMutated, true);
    assert.equal(chat.remote.workflowOutputsUnsettledBaseline, undefined, 'cleared after settled idle turn');

    // Moved raw plate card was pruned; all 3 final deliverables have working preview cards.
    assert.ok(!chat.artifacts.some((a: any) => a.filePath === 'assets/bf_hero_base.png'));
    assert.deepEqual(
      chat.artifacts.map((a: any) => a.filePath).sort(),
      ['assets/bf01_hero_poster.png', 'assets/bf_sales_film.mp4', 'assets/pdp_hero_banner.png'],
    );

    // All 4 Ads Studio steps (`product-images`, `detail-page`, `sales-film`, `social`) wrote back cleanly!
    const saved = (await runs.get(run.id)).run;
    assert.equal(saved.pool.filter(item => item.stepId === 'product-images').length, 1);
    assert.equal(saved.pool.filter(item => item.stepId === 'detail-page').length, 1);
    assert.equal(saved.pool.filter(item => item.stepId === 'sales-film').length, 1);
    assert.equal(saved.steps.social.iterations.length, 1);
    assert.deepEqual(scenarioDeliveryIssues(saved, scenario), []);
    assert.equal(buildScenarioRunProgress(saved, scenario, { agentState: 'idle', agentSync: 'verified' }).lifecycle, 'completed');

    // Turn 3 after user deletes a pool item must NOT resurrect previously synced Turn 1/2 assets.
    const posterPoolItem = saved.pool.find(item => item.stepId === 'product-images')!;
    await runs.removePool({ runId: run.id, expectedRevision: saved.revision, poolItemId: posterPoolItem.id, requestId: 'req-del-1' });
    chat.messages.push({ id: 'u-3', role: 'user', text: 'Minor wording tweak', createdAt: 300 });
    const t3Baseline = await snapshotWorkflowOutputsBeforeTurn(store.directory, chat, 'u-3', 'req-turn-3');
    assert.equal(t3Baseline?.size, 4, 'settled chat snapshots current Shelf state cleanly');
    await indexAndWriteBackPilotTurnOutputs({
      directory: store.directory,
      chat,
      setCancelledOutputs: () => {},
      turnStartedAt: 300,
      turnUserMessageId: 'u-3',
      pilotRequestId: 'req-turn-3',
      outcome: { state: 'idle', revisions: { 'shelf-out-kinto': '3' } },
    });
    const afterT3 = (await runs.get(run.id)).run;
    assert.equal(afterT3.pool.filter(item => item.stepId === 'product-images').length, 0, 'deleted pool item stays deleted');
  } finally {
    setGameShelfForTesting(undefined);
    setLibraryAccess(store.directory, undefined);
    setScenarioAccess(store.directory, undefined);
  }
}));

type ControlledPilotInput = {
  state: 'processing' | 'completed' | 'failed' | 'cancelled';
  reason: string | null;
  replyText?: string;
  revisions?: Record<string, string>;
};

function createTurnLeaseStore() {
  const holds = new Map<string, string>();
  const grants = new Map<string, StoredPilotGrant>();
  const replica = (holder: string): PilotTurnStore => ({
    hold: async (chatId, token) => {
      const owner = turnHolderValue(holder, token);
      const current = holds.get(chatId);
      if (current && current !== owner) return false;
      holds.set(chatId, owner);
      return true;
    },
    release: async (chatId, token) => {
      const current = holds.get(chatId);
      if (!current) return;
      const matches = token ? current === turnHolderValue(holder, token) : current.split('#', 1)[0] === holder;
      if (matches) holds.delete(chatId);
    },
    heldElsewhere: async (chatId, token) => {
      const current = holds.get(chatId);
      if (!current) return false;
      return token ? current !== turnHolderValue(holder, token) : current.split('#', 1)[0] !== holder;
    },
    readGrant: async chatId => grants.get(chatId) ?? null,
    saveGrant: async (chatId, stored, token) => {
      if (holds.get(chatId) !== turnHolderValue(holder, token)) return false;
      grants.set(chatId, stored);
      return true;
    },
    removeGrant: async (chatId, grantId) => {
      if (grants.get(chatId)?.grant.id === grantId) grants.delete(chatId);
    },
    listGrants: async () => [...grants.keys()],
  });
  return { holds, grants, replica };
}

function startControllablePilotServer(
  onInput: (requestId: string) => ControlledPilotInput,
) {
  type SessionState = {
    sessionId: string;
    projects: Array<{ shelfProjectId: string; name: string; access: 'rw' | 'ro' }>;
    inputs: Map<string, ControlledPilotInput>;
    streams: Set<ServerResponse>;
  };
  const sessionsByReq = new Map<string, SessionState>();
  const sessionsById = new Map<string, SessionState>();
  let seq = 0;

  const sendJson = (res: ServerResponse, status: number, payload: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(payload));
  };
  const readJson = async (req: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  };
  const buildEvents = (session: SessionState) => {
    const events: Array<Record<string, unknown> & { cursor: string }> = [];
    const finals = new Map<string, string>();
    let cursor = 0;
    for (const [reqId, entry] of session.inputs.entries()) {
      if (entry.state === 'processing') continue;
      if (entry.replyText) {
        cursor += 1;
        events.push({
          v: 1,
          cursor: String(cursor),
          entryId: cursor,
          type: 'assistant',
          text: entry.replyText,
          calls: [],
          usage: { input: 1, output: 1, total: 2, cost: 0 },
          outcome: 'stop',
        });
        finals.set(reqId, String(cursor));
      }
    }
    return { events, finals };
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://pilot.reconcile.test');
    if (req.method === 'GET' && url.pathname === '/v1/models') {
      return sendJson(res, 200, { models: [{ provider: 'vela', id: 'claude-haiku-5.5', label: 'Haiku', default: true }] });
    }
    if (req.method === 'POST' && url.pathname === '/v1/sessions') {
      const body = await readJson(req) as { requestId: string; projects?: SessionState['projects'] };
      let session = sessionsByReq.get(body.requestId);
      if (!session) {
        seq += 1;
        session = { sessionId: `sess-${seq}`, projects: body.projects ?? [], inputs: new Map(), streams: new Set() };
        sessionsByReq.set(body.requestId, session);
        sessionsById.set(session.sessionId, session);
      }
      return sendJson(res, 200, { sessionId: session.sessionId });
    }
    const getSess = /^\/v1\/sessions\/([^/]+)$/.exec(url.pathname);
    if (req.method === 'GET' && getSess) {
      const session = sessionsById.get(decodeURIComponent(getSess[1]));
      if (!session) return sendJson(res, 404, { error: { code: 'not_found' } });
      const mounts = session.projects.map(project => ({
        name: project.name,
        shelfProjectId: project.shelfProjectId,
        path: `${project.access === 'rw' ? '/workspace/projects' : '/workspace/refs'}/${project.name}/`,
        writable: project.access === 'rw',
      }));
      return sendJson(res, 200, { sessionId: session.sessionId, state: 'idle', createdBy: null, reason: null, queuedInput: false, mounts });
    }
    const approvals = /^\/v1\/sessions\/([^/]+)\/inputs\/([^/]+)\/approvals$/.exec(url.pathname);
    if (req.method === 'GET' && approvals) {
      return sendJson(res, 200, {
        sessionId: decodeURIComponent(approvals[1]),
        requestId: decodeURIComponent(approvals[2]),
        runId: `run-${decodeURIComponent(approvals[2])}`,
        inputState: 'completed',
        effectiveMediaPolicy: { version: 1, mode: 'ask', failFastOnApproval: false, approvalTimeoutMs: 300_000 },
        scopeRevisions: { workspace: 0, actor: 0, session: 0 },
        approvalsRevision: 0,
        consentRevision: 0,
        approvals: [],
      });
    }
    const route = /^\/v1\/sessions\/([^/]+)\/(inputs|controlled-inputs|events|history)$/.exec(url.pathname);
    const session = route ? sessionsById.get(decodeURIComponent(route[1])) : undefined;
    if (!route || !session) return sendJson(res, 404, { error: { code: 'not_found' } });

    if (req.method === 'GET' && (route[2] === 'events' || route[2] === 'history')) {
      const after = Number(url.searchParams.get('after') ?? '0');
      const { events } = buildEvents(session);
      const visible = events.filter(item => Number(item.cursor) > after);
      if (route[2] === 'history') return sendJson(res, 200, { items: visible, next: null });
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.flushHeaders();
      for (const item of visible) res.write(`id: ${item.cursor}\nevent: settled\ndata: ${JSON.stringify(item)}\n\n`);
      const hasProcessing = [...session.inputs.values()].some(item => item.state === 'processing');
      if (hasProcessing) {
        session.streams.add(res);
        req.on('close', () => session.streams.delete(res));
      } else {
        res.end();
      }
      return;
    }
    if (req.method === 'POST') {
      const body = await readJson(req) as { requestId: string; mediaPolicy?: Record<string, unknown> };
      if (!session.inputs.has(body.requestId)) session.inputs.set(body.requestId, onInput(body.requestId));
      if (route[2] === 'controlled-inputs') {
        return sendJson(res, 200, {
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
      return sendJson(res, 200, { commandId: `cmd-${body.requestId}` });
    }
    const requestId = url.searchParams.get('requestId') ?? '';
    const entry = session.inputs.get(requestId);
    if (!entry) return sendJson(res, 404, { error: { code: 'not_found' } });
    const { finals } = buildEvents(session);
    return sendJson(res, 200, {
      requestId,
      state: entry.state,
      finalCursor: entry.state === 'completed' ? (finals.get(requestId) ?? null) : null,
      reason: entry.reason,
      ...(entry.revisions ? { revisions: entry.revisions } : {}),
    });
  });

  const settleInput = (requestId: string, next: ControlledPilotInput) => {
    for (const session of sessionsById.values()) {
      if (!session.inputs.has(requestId)) continue;
      session.inputs.set(requestId, next);
      const { events } = buildEvents(session);
      for (const stream of session.streams) {
        for (const item of events) stream.write(`id: ${item.cursor}\nevent: settled\ndata: ${JSON.stringify(item)}\n\n`);
        stream.end();
      }
      session.streams.clear();
    }
  };
  const hasInput = (requestId: string) => [...sessionsById.values()].some(session => session.inputs.has(requestId));

  return { server, settleInput, hasInput };
}

async function waitForCondition(predicate: () => boolean, label: string, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await delay(15);
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

async function withCloudMode<T>(work: () => Promise<T>): Promise<T> {
  const prev = runtimeEnv.raw('deploymentMode');
  runtimeEnv.set('deploymentMode', 'cloud');
  try {
    return await work();
  } finally {
    runtimeEnv.set('deploymentMode', prev);
  }
}

function buildPilotAccess(client: ReturnType<typeof createPilotClient>) {
  const grant = {
    id: 'grant-reconcile-e2e',
    token: `amr-grant-${'r'.repeat(43)}`,
    actor: 'actor-reconcile',
    workspace: 'ws-reconcile',
    expires: '9999-01-01T00:00:00Z',
  };
  const lease = () => ({ client: client as never, grant, revoke: async () => {}, release: () => {} });
  return { sessionKey: 'session-reconcile-e2e', open: async () => lease(), adopt: async () => lease(), discard: async () => {} };
}

test('real endPilotTurn/stop save path persists unsettled baseline before turn hold release and recovers on Continue', () => fixture(async store => {
  await withCloudMode(async () => {
    const scenario = findScenario('black-friday')!;
    const records = memoryScenarioStore();
    const runs = new ScenarioRuns(store.directory, undefined, undefined, records);
    const { run } = await runs.create({
      scenarioId: 'black-friday',
      requestId: 'req-create-p1-real-stop',
      brief: { pageUrl: 'https://kinto-usa.com/products/20931' },
    });

    const POSTER_ID = 'bbbb1111-1111-4111-8111-111111111111';
    const POSTER_VER = 'bbbb1111-1111-4111-8111-111111111112';
    const BANNER_ID = 'bbbb2222-2222-4222-8222-222222222221';
    const BANNER_VER = 'bbbb2222-2222-4222-8222-222222222222';
    const VIDEO_ID = 'bbbb3333-3333-4333-8333-333333333331';
    const VIDEO_VER = 'bbbb3333-3333-4333-8333-333333333332';

    const assetMeta: Record<string, { name: string; modality: 'image' | 'video'; createdAt: number }> = {
      [`${POSTER_ID}:${POSTER_VER}`]: { name: 'bf01_hero_poster.png', modality: 'image', createdAt: 100 },
      [`${BANNER_ID}:${BANNER_VER}`]: { name: 'pdp_hero_banner.png', modality: 'image', createdAt: 110 },
      [`${VIDEO_ID}:${VIDEO_VER}`]: { name: 'bf_sales_film.mp4', modality: 'video', createdAt: 220 },
    };
    const receiptByPath: Record<string, { assetId: string; versionId: string }> = {
      'assets/bf01_hero_poster.png': { assetId: POSTER_ID, versionId: POSTER_VER },
      'assets/pdp_hero_banner.png': { assetId: BANNER_ID, versionId: BANNER_VER },
      'assets/bf_sales_film.mp4': { assetId: VIDEO_ID, versionId: VIDEO_VER },
    };

    const shelfProjectId = 'shelf-out-p1-real';
    let shelfRev = '1';
    let shelfFiles: Array<{ path: string; size: number; etag: string }> = [
      { path: 'assets/bf01_hero_poster.png', size: 2400, etag: 'e-p1' },
      { path: 'assets/pdp_hero_banner.png', size: 1600, etag: 'e-b1' },
    ];

    let turnNumber = 0;
    const pilot = startControllablePilotServer(() => {
      turnNumber += 1;
      if (turnNumber === 1) {
        return { state: 'failed', reason: 'turn_timeout' };
      }
      shelfRev = '2';
      shelfFiles = [
        ...shelfFiles,
        { path: 'assets/bf_sales_film.mp4', size: 3200, etag: 'e-v1' },
      ];
      return {
        state: 'completed',
        reason: null,
        revisions: {},
        replyText: [
          'Finished the remaining deliverables.',
          '```opendesign-workflow-summary',
          JSON.stringify({
            brandName: 'KINTO',
            productName: 'TRAVEL TUMBLER 350ml',
            socialPosts: [{ platform: 'xiaohongshu', title: 'KINTO 随行杯', body: '保温 6 小时', hashtags: ['KINTO'] }],
          }),
          '```',
        ].join('\n'),
      };
    });

    await new Promise<void>(resolve => pilot.server.listen(0, '127.0.0.1', () => resolve()));
    const address = pilot.server.address() as AddressInfo;
    const client = createPilotClient({ PILOT_URLS: `http://127.0.0.1:${address.port}`, PILOT_TICKET: 'test-reconcile-ticket' })!;
    const turns = createTurnLeaseStore();
    const conversations = sharedConversations(chatId => turns.holds.get(chatId));

    setPilotTurnStore(store.directory, turns.replica('pod-a'));
    setConversationStores(store.directory, conversations.replica('pod-a'));
    setGameShelfForTesting({
      async createProject() { return { projectId: shelfProjectId }; },
      async list() {
        return { revision: shelfRev, entries: shelfFiles.map(file => ({ kind: 'file' as const, ...file })) };
      },
    } as unknown as ShelfClient);
    setLibraryAccess(store.directory, {
      async index({ files }) {
        return {
          receipts: files
            .filter(file => receiptByPath[file.path])
            .map(file => ({ path: file.path, status: 'confirmed' as const, ...receiptByPath[file.path] })),
        };
      },
      async queueCancelledOutputs() {},
    });
    setScenarioAccess(store.directory, {
      records,
      designStudioEnabled: false,
      publicOrigin: 'https://studio.example.com',
      async resolveAsset({ assetId, versionId }) {
        const meta = assetMeta[`${assetId}:${versionId}`];
        if (!meta) return null;
        return {
          asset: { id: assetId, name: meta.name, modality: meta.modality } as never,
          version: { id: versionId, createdAt: meta.createdAt } as never,
        };
      },
    });

    const service = new SuperAgentConversations(store, { pilotStopConfirmMs: 60 });
    const runtime = {
      origin: 'https://studio.example.com',
      phase1: () => { throw new Error('not used'); },
      pilotAccess: buildPilotAccess(client),
    };
    try {
      const chat = await service.create({ engine: 'codex', permissionMode: 'auto' });
      const t1ReqId = pilotInputRequestId(chat.id, 'req-t1');
      await service.start(chat.id, {
        requestId: 'req-t1',
        text: 'Generate full campaign kit for https://kinto-usa.com/products/20931',
        attachments: [{ kind: 'workflow', id: 'black-friday', runId: run.id, title: scenario.title }],
      }, runtime);

      const afterT1 = await service.waitForChat(chat.id);
      assert.equal(afterT1.state, 'failed');
      assert.equal(turns.holds.has(chat.id), false, 'turn hold was released by stop()');

      // Crucial P1 check: persisted ChatStore record (under strict CHAT_TURN_HELD_ELSEWHERE) kept the baseline!
      const storedAfterT1 = conversations.stored(chat.id);
      assert.equal(storedAfterT1.state, 'failed');
      assert.deepEqual(
        storedAfterT1.remote?.workflowOutputsUnsettledBaseline,
        { empty: true, requestId: t1ReqId },
        'unsettled baseline was durably persisted before stop() released the turn hold',
      );

      // Turn 2 (`Continue`) returns `revisions: {}` yet still indexes, reconciles cards, and writes back Turn 1 + Turn 2 deliverables.
      await service.start(chat.id, { requestId: 'req-t2', text: 'Continue' }, runtime);
      const afterT2 = await service.waitForChat(chat.id);
      assert.equal(afterT2.state, 'idle');

      const storedAfterT2 = conversations.stored(chat.id);
      assert.equal(storedAfterT2.remote?.workflowOutputsUnsettledBaseline, undefined, 'cleared in ChatStore on settled idle turn');
      assert.deepEqual(
        storedAfterT2.artifacts.map(item => item.filePath).sort(),
        ['assets/bf01_hero_poster.png', 'assets/bf_sales_film.mp4', 'assets/pdp_hero_banner.png'],
      );

      const savedRun = (await runs.get(run.id)).run;
      assert.equal(savedRun.pool.filter(item => item.stepId === 'product-images').length, 1);
      assert.equal(savedRun.pool.filter(item => item.stepId === 'detail-page').length, 1);
      assert.equal(savedRun.pool.filter(item => item.stepId === 'sales-film').length, 1);
      assert.equal(savedRun.steps.social.iterations.length, 1);
      assert.deepEqual(scenarioDeliveryIssues(savedRun, scenario), []);
      assert.equal(buildScenarioRunProgress(savedRun, scenario, { agentState: 'idle', agentSync: 'verified' }).lifecycle, 'completed');
    } finally {
      await service.close();
      await new Promise<void>(resolve => pilot.server.close(() => resolve()));
      setPilotTurnStore(store.directory, undefined);
      setConversationStores(store.directory, undefined);
      setGameShelfForTesting(undefined);
      setLibraryAccess(store.directory, undefined);
      setScenarioAccess(store.directory, undefined);
    }
  });
}));

test('picked-up workflow turn after pod restart keeps snapshot baseline across cancellation and recovers on Continue', () => fixture(async store => {
  await withCloudMode(async () => {
    const scenario = findScenario('black-friday')!;
    const records = memoryScenarioStore();
    const runs = new ScenarioRuns(store.directory, undefined, undefined, records);
    const { run } = await runs.create({
      scenarioId: 'black-friday',
      requestId: 'req-create-p2-restart',
      brief: { pageUrl: 'https://kinto-usa.com/products/20931' },
    });

    const OLD_ID = 'cccc0000-0000-4000-8000-000000000001';
    const OLD_VER = 'cccc0000-0000-4000-8000-000000000002';
    const POSTER_ID = 'cccc1111-1111-4111-8111-111111111111';
    const POSTER_VER = 'cccc1111-1111-4111-8111-111111111112';

    const assetMeta: Record<string, { name: string; modality: 'image' | 'video'; createdAt: number }> = {
      [`${OLD_ID}:${OLD_VER}`]: { name: 'pre_existing.png', modality: 'image', createdAt: 10 },
      [`${POSTER_ID}:${POSTER_VER}`]: { name: 'bf01_hero_poster.png', modality: 'image', createdAt: 150 },
    };
    const receiptByPath: Record<string, { assetId: string; versionId: string }> = {
      'assets/pre_existing.png': { assetId: OLD_ID, versionId: OLD_VER },
      'assets/bf01_hero_poster.png': { assetId: POSTER_ID, versionId: POSTER_VER },
    };

    const shelfProjectId = 'shelf-out-p2-restart';
    const rev1Files = [{ path: 'assets/pre_existing.png', size: 1200, etag: 'e-old' }];
    let currentRev = '1';
    let currentFiles = [...rev1Files];

    let reqCount = 0;
    const pilot = startControllablePilotServer(() => {
      reqCount += 1;
      if (reqCount === 1) return { state: 'processing', reason: null };
      return {
        state: 'completed',
        reason: null,
        revisions: {},
        replyText: 'Recovered deliverables after restart.',
      };
    });

    await new Promise<void>(resolve => pilot.server.listen(0, '127.0.0.1', () => resolve()));
    const address = pilot.server.address() as AddressInfo;
    const client = createPilotClient({ PILOT_URLS: `http://127.0.0.1:${address.port}`, PILOT_TICKET: 'test-reconcile-ticket' })!;
    const turns = createTurnLeaseStore();
    const conversations = sharedConversations(chatId => turns.holds.get(chatId));

    setPilotTurnStore(store.directory, turns.replica('pod-a'));
    setConversationStores(store.directory, conversations.replica('pod-a'));
    setGameShelfForTesting({
      async createProject() { return { projectId: shelfProjectId }; },
      async list({ revision }: { revision?: string }) {
        const list = revision === '1' ? rev1Files : currentFiles;
        const rev = revision === '1' ? '1' : currentRev;
        return { revision: rev, entries: list.map(file => ({ kind: 'file' as const, ...file })) };
      },
    } as unknown as ShelfClient);
    setLibraryAccess(store.directory, {
      async index({ files }) {
        return {
          receipts: files
            .filter(file => receiptByPath[file.path])
            .map(file => ({ path: file.path, status: 'confirmed' as const, ...receiptByPath[file.path] })),
        };
      },
      async queueCancelledOutputs() {},
    });
    setScenarioAccess(store.directory, {
      records,
      designStudioEnabled: false,
      publicOrigin: 'https://studio.example.com',
      async resolveAsset({ assetId, versionId }) {
        const meta = assetMeta[`${assetId}:${versionId}`];
        if (!meta) return null;
        return {
          asset: { id: assetId, name: meta.name, modality: meta.modality } as never,
          version: { id: versionId, createdAt: meta.createdAt } as never,
        };
      },
    });

    const runtime = {
      origin: 'https://studio.example.com',
      phase1: () => { throw new Error('not used'); },
      pilotAccess: buildPilotAccess(client),
    };
    const replicaA = new SuperAgentConversations(store, { pilotStopConfirmMs: 60 });
    let replicaB: SuperAgentConversations | undefined;
    try {
      const chat = await replicaA.create({ engine: 'codex', permissionMode: 'auto' });
      // Pre-seed existing `_outputs` project so Turn 1 snapshots revision `'1'` rather than `{ empty: true }`.
      conversations.saveElsewhere(chat.id, storedChat => {
        storedChat.remote = { ...storedChat.remote, outputsShelfProjectId: shelfProjectId };
      });

      const t1ReqId = pilotInputRequestId(chat.id, 'req-restart-1');
      await replicaA.start(chat.id, {
        requestId: 'req-restart-1',
        text: 'Create hero poster for https://kinto-usa.com/products/20931',
        attachments: [{ kind: 'workflow', id: 'black-friday', runId: run.id, title: scenario.title }],
      }, runtime);
      await waitForCondition(() => pilot.hasInput(t1ReqId), 'Pilot received Turn 1 input');

      // Baseline is already durable in ChatStore before any pod restart occurs.
      assert.deepEqual(
        conversations.stored(chat.id).remote?.workflowOutputsUnsettledBaseline,
        { projectId: shelfProjectId, revision: '1', requestId: t1ReqId },
      );

      // Simulate pod A shutting down / restarting and wiping all process-local baseline caches.
      await replicaA.close();
      clearPendingWorkflowOutputBaselinesForTesting();

      // Pod B starts fresh, picks up the detached Turn 1 via `resumePilot`, and observes Pilot cancel after writing poster.
      setPilotTurnStore(store.directory, turns.replica('pod-b'));
      setConversationStores(store.directory, conversations.replica('pod-b'));
      replicaB = new SuperAgentConversations(store, { pilotStopConfirmMs: 60 });
      await replicaB.resumePilot(chat.id, runtime);

      currentRev = '2';
      currentFiles = [
        ...rev1Files,
        { path: 'assets/bf01_hero_poster.png', size: 2600, etag: 'e-p2' },
      ];
      pilot.settleInput(t1ReqId, { state: 'cancelled', reason: 'cancelled_by_timeout' });

      const afterPickup = await replicaB.waitForChat(chat.id);
      assert.equal(afterPickup.state, 'failed');
      assert.deepEqual(
        conversations.stored(chat.id).remote?.workflowOutputsUnsettledBaseline,
        { projectId: shelfProjectId, revision: '1', requestId: t1ReqId },
        'picked-up interrupted turn on fresh pod keeps pre-Turn-1 revision baseline',
      );

      // Turn 2 (`Continue`) returns `revisions: {}`, yet recovers Turn 1's poster without re-importing pre-existing rev-1 file!
      await replicaB.start(chat.id, { requestId: 'req-restart-2', text: 'Continue' }, runtime);
      const afterT2 = await replicaB.waitForChat(chat.id);
      assert.equal(afterT2.state, 'idle');

      const storedAfterT2 = conversations.stored(chat.id);
      assert.equal(storedAfterT2.remote?.workflowOutputsUnsettledBaseline, undefined, 'cleared after settled idle turn');
      assert.deepEqual(
        storedAfterT2.artifacts.map(item => item.filePath),
        ['assets/bf01_hero_poster.png'],
        'only post-baseline deliverable is surfaced as a preview card',
      );

      const savedRun = (await runs.get(run.id)).run;
      assert.equal(savedRun.pool.length, 1, 'pre-existing rev-1 file is excluded from workflow writeback');
      assert.equal((savedRun.pool[0].ref as { assetId: string }).assetId, POSTER_ID);
    } finally {
      await replicaA.close();
      if (replicaB) await replicaB.close();
      await new Promise<void>(resolve => pilot.server.close(() => resolve()));
      setPilotTurnStore(store.directory, undefined);
      setConversationStores(store.directory, undefined);
      setGameShelfForTesting(undefined);
      setLibraryAccess(store.directory, undefined);
      setScenarioAccess(store.directory, undefined);
    }
  });
}));

test('reconcilePilotOutputArtifacts attaches confirmed library downloadUrl and rootKey from index receipts without mutating assetId (OPEND-8923)', () => {
  const chat: { id: string; artifacts: any[]; activeArtifactId?: string } = {
    id: 'chat-receipt-1',
    artifacts: [],
  };
  const res = reconcilePilotOutputArtifacts({
    chat,
    listedFiles: [
      { path: 'assets/purple-planet-poster-3x4.png', size: 12345, etag: 'etag-1' },
    ],
    receipts: [
      {
        path: 'assets/purple-planet-poster-3x4.png',
        status: 'confirmed',
        assetId: 'asset-uuid-1',
        versionId: 'ver-uuid-1',
      },
    ],
    committedRevision: '2',
  });
  assert.equal(res.changed, true);
  assert.equal(chat.artifacts.length, 1);
  assert.equal(chat.artifacts[0].assetId, undefined);
  assert.equal(chat.artifacts[0].versionId, undefined);
  assert.equal(chat.artifacts[0].rootKey, 'workspace:chat-receipt-1');
  assert.equal(
    chat.artifacts[0].downloadUrl,
    `${assetMediaUrl('asset-uuid-1', 'ver-uuid-1')}?download=1`,
  );

  // Overwriting the same _outputs file with pending re-index must clear stale prior-version downloadUrl
  const resOverwrite = reconcilePilotOutputArtifacts({
    chat,
    listedFiles: [
      { path: 'assets/purple-planet-poster-3x4.png', size: 23456, etag: 'etag-2' },
    ],
    receipts: [
      {
        path: 'assets/purple-planet-poster-3x4.png',
        status: 'pending',
        jobId: 'job-reindex-2',
      },
    ],
    outputsBeforeTurn: new Map([['assets/purple-planet-poster-3x4.png', 'etag-1']]),
    committedRevision: '3',
  });
  assert.equal(resOverwrite.changed, true);
  assert.equal(chat.artifacts[0].downloadUrl, undefined, 'Stale prior-version downloadUrl must be cleared on overwrite while re-index is pending');
  assert.match(chat.artifacts[0].url, /v=rev-3/);
});
