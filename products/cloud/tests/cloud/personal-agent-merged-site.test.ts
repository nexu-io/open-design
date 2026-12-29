/**
 * Regression tests for merged-site Personal Agent (Odi) URL rewriting and
 * `/super-agent/file-content` download links.
 *
 * Ensures that requests served under a merged-site host (e.g.
 * `https://open-design.ai/studio/odi`) rewrite absolute `appOrigin` URLs
 * (`https://apps.open-design.ai/...`) to the merged host's public paths while
 * preserving standalone requests, `links[].internalPath`, root-relative
 * `artifacts[]` paths, and third-party URLs.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono, type MiddlewareHandler } from 'hono';
import { apiUrl } from '../../shared/api-paths.ts';
import { assetMediaUrl } from '../../shared/asset-library.ts';
import type {
  ManagedSessionDetail,
  PersonalAgentCompactResult,
  PersonalAgentExportResult,
  PersonalAgentHistoryHit,
  PersonalAgentMessagesAroundResult,
  PersonalAgentMessagesPage,
  PersonalAgentStateSnapshot,
  PersonalAgentTurnResponse,
} from '../../shared/personal-agent.ts';
import { createPublicBase, type PublicBase } from '../../shared/public-base.ts';
import type { AuthEnv } from '../../src/auth/middleware.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { buildFeishuCardPayload } from '../../src/channels/adapters/feishu-cards.ts';
import {
  buildOpenDesignCtaLinks,
  buildOpenDesignMinimalPortals,
  buildOpenDesignStudioPortals,
  OPENDESIGN_BRAND,
} from '../../src/channels/brand.ts';
import { createTurnJobConsumerHandler } from '../../src/channels/cloud-turn-job-bridge.ts';
import { createChannelInteraction } from '../../src/channels/interaction.ts';
import { rewriteOutboundChannelMessageForMergedSite } from '../../src/channels/merged-site-urls.ts';
import {
  buildPersonalAgentOutboundMessage,
  formatDirectTurnResult,
  type ChannelRouterDeps,
} from '../../src/channels/router-helpers.ts';
import type {
  DecryptedChannel,
  InboundChannelEvent,
  OutboundChannelMessage,
} from '../../src/channels/types.ts';
import { createChannelsAndOdiWiring } from '../../src/entrypoints/channels-odi-wiring.ts';
import {
  deliverChannelCallback,
  resolveChannelsWorkerMergedSiteBase,
} from '../../src/entrypoints/worker-channels.ts';
import { createMemoryPersonalAgentStore } from '../../src/personal-agent/memory-store.ts';
import {
  rewriteAppOriginUrlForMergedSite,
  rewriteAppOriginUrlsInTextForMergedSite,
  rewritePersonalAgentPayloadForMergedSite,
} from '../../src/personal-agent/merged-site-urls.ts';
import { buildSessionLinks } from '../../src/personal-agent/meta-tools.ts';
import { createPersonalAgentRoutes } from '../../src/personal-agent/routes.ts';
import { createPersonalAgentRuntime } from '../../src/personal-agent/runtime.ts';
import type {
  PersonalAgentOwner,
  PersonalAgentSessionsPort,
} from '../../src/personal-agent/types.ts';

const APP_ORIGIN = 'https://apps.open-design.ai';
const MERGED_ORIGIN = 'https://open-design.ai';
const OWNER: PersonalAgentOwner = { workspaceId: 'ws-merged-1', ownerId: 'user-merged-1' };

const PASSTHROUGH_BASE: PublicBase = createPublicBase({
  origin: MERGED_ORIGIN,
  pagePrefix: '/studio',
  apiPrefix: '/studio',
  authPrefix: '/studio',
  assetPrefix: '/studio',
})!;

const SPLIT_PREFIX_BASE: PublicBase = createPublicBase({
  origin: MERGED_ORIGIN,
  pagePrefix: '/studio',
  apiPrefix: '/studio/_api/site',
  authPrefix: '/studio/_api/game',
  assetPrefix: '/studio-assets/game/build123',
})!;

const FILE_CONTENT_PATH =
  '/cloud-api/super-agent/file-content?chatId=chat-odi-1&rootKey=workspace%3Achat-odi-1&path=assets%2Fhero.png&raw=1&download=1';
const ASSET_FILE_PATH = assetMediaUrl('asset-hero-1', 'ver-hero-1');
const ASSET_DOWNLOAD_PATH = `${ASSET_FILE_PATH}?download=1`;
const PA_BASE = apiUrl('personal-agent');

function makeAuthMiddleware(): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    const auth: AuthContext = {
      workspaceId: OWNER.workspaceId,
      userId: OWNER.ownerId,
      role: 'owner',
      scopes: ['projects:read', 'projects:write'],
      authMode: 'oidc',
      authMethod: 'session_cookie',
      entry: 'web',
      effectiveWriteAccess: 'writable',
    };
    c.set('auth', auth);
    await next();
  };
}

function makeMergedSiteHeaderMiddleware(
  bases: Record<string, PublicBase>,
): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    const mode = c.req.header('x-test-merged-mode');
    if (mode && bases[mode]) {
      c.set('mergedSiteBase', bases[mode]);
    }
    await next();
  };
}

function createFixtureSessions(): PersonalAgentSessionsPort {
  const detail: ManagedSessionDetail = {
    chatId: 'chat-odi-1',
    title: 'Hero Poster Pack',
    state: 'idle',
    updatedAt: '2026-12-20T10:00:00.000Z',
    messageCount: 2,
    artifactCount: 3,
    pendingApprovalCount: 0,
    latestProjectKind: 'motion',
    latestProjectId: 'proj-motion-1',
    previewText: `Preview ready at ${APP_ORIGIN}/editor/proj-motion-1.`,
    digest: `Exported hero at ${APP_ORIGIN}${FILE_CONTENT_PATH} and docs at https://example.com/guide.`,
    artifacts: [
      {
        id: 'art-rel-1',
        kind: 'asset-image',
        title: 'Relative Library Image',
        assetId: 'asset-hero-1',
        versionId: 'ver-hero-1',
        url: ASSET_FILE_PATH,
        previewUrl: ASSET_FILE_PATH,
        downloadUrl: ASSET_DOWNLOAD_PATH,
      },
      {
        id: 'art-abs-1',
        kind: 'asset-image',
        title: 'Absolute AppOrigin Image',
        url: `${APP_ORIGIN}${FILE_CONTENT_PATH}`,
        previewUrl: `${APP_ORIGIN}${FILE_CONTENT_PATH}`,
        downloadUrl: `${APP_ORIGIN}${ASSET_DOWNLOAD_PATH}`,
      },
      {
        id: 'art-ext-1',
        kind: 'asset-image',
        title: 'Third-Party Image',
        url: 'https://example.com/image.png',
        previewUrl: 'https://example.com/image.png',
        downloadUrl: 'https://example.com/image.png?download=1',
      },
    ],
    approvals: [],
  };

  return {
    async listSessions() {
      return [
        {
          chatId: detail.chatId,
          title: detail.title,
          state: detail.state,
          updatedAt: detail.updatedAt,
          messageCount: detail.messageCount,
          artifactCount: detail.artifactCount,
          pendingApprovalCount: detail.pendingApprovalCount,
          latestProjectKind: detail.latestProjectKind,
          latestProjectId: detail.latestProjectId,
          previewText: detail.previewText,
        },
      ];
    },
    async inspectSession(_owner, chatId) {
      return chatId === detail.chatId ? detail : null;
    },
    async searchSessions() {
      return await this.listSessions(OWNER);
    },
    async createAndRunSession(_owner, input) {
      return {
        chatId: detail.chatId,
        state: 'idle',
        assistantText: `Done: ${input.text}`,
        artifacts: [],
        approvals: [],
      };
    },
    async sendToSession(_owner, input) {
      return {
        chatId: input.chatId,
        state: 'idle',
        assistantText: `Continued: ${input.text}`,
        artifacts: [],
        approvals: [],
      };
    },
    async stopSession() {},
    async answerSessionApproval(_owner, chatId) {
      return { chatId, state: 'idle', assistantText: 'Approved', artifacts: [], approvals: [] };
    },
    async renameSession() {
      return true;
    },
  };
}

async function seedSampleMessages(store: ReturnType<typeof createMemoryPersonalAgentStore>) {
  const m1 = await store.appendMessage(OWNER, {
    role: 'user',
    text: 'Please render the hero poster.',
    source: { kind: 'web' },
  });
  const m2 = await store.appendMessage(OWNER, {
    role: 'assistant',
    title: 'Finished: Hero Poster Pack',
    text: [
      `Download workspace file: [Hero](${APP_ORIGIN}${FILE_CONTENT_PATH}).`,
      `Library file (${APP_ORIGIN}${ASSET_DOWNLOAD_PATH}) and editor ${APP_ORIGIN}/editor/proj-motion-1,`,
      `parens test: [Asset](${APP_ORIGIN}/cloud-api/super-agent/file-content?path=hero(1).png&raw=1)!`,
      'External ref: https://example.com/docs and lookalike https://apps.open-design.ai.evil.com/steal.',
    ].join('\n'),
    source: { kind: 'worker', workerChatId: 'chat-odi-1' },
    links: [
      { label: 'Download Hero.png', url: `${APP_ORIGIN}${FILE_CONTENT_PATH}` },
      { label: 'Download Asset.png', url: `${APP_ORIGIN}${ASSET_DOWNLOAD_PATH}` },
      { label: 'Edit Hero', url: `${APP_ORIGIN}/editor/proj-motion-1`, internalPath: '/editor/proj-motion-1' },
      { label: 'View task', url: `${APP_ORIGIN}/agent/chat-odi-1`, internalPath: '/agent/chat-odi-1' },
      { label: 'External Docs', url: 'https://example.com/docs' },
    ],
    artifacts: [
      {
        id: 'art-rel-1',
        kind: 'asset-image',
        title: 'Relative Asset',
        assetId: 'asset-hero-1',
        versionId: 'ver-hero-1',
        url: ASSET_FILE_PATH,
        previewUrl: ASSET_FILE_PATH,
        downloadUrl: ASSET_DOWNLOAD_PATH,
      },
      {
        id: 'art-abs-1',
        kind: 'asset-image',
        title: 'Absolute AppOrigin Asset',
        url: `${APP_ORIGIN}${FILE_CONTENT_PATH}`,
        previewUrl: `${APP_ORIGIN}${FILE_CONTENT_PATH}`,
        downloadUrl: `${APP_ORIGIN}${ASSET_DOWNLOAD_PATH}`,
      },
      {
        id: 'art-ext-1',
        kind: 'asset-image',
        title: 'External Asset',
        url: 'https://example.com/image.png',
        previewUrl: 'https://example.com/image.png',
        downloadUrl: 'https://example.com/image.png?download=1',
      },
    ],
  });
  return { m1, m2 };
}

test('createChannelsAndOdiWiring rewrites Odi JSON responses for merged-site requests and leaves standalone requests untouched', async () => {
  const store = createMemoryPersonalAgentStore();
  const { m2 } = await seedSampleMessages(store);
  const sessions = createFixtureSessions();

  const wiring = createChannelsAndOdiWiring({
    deps: {
      personalAgentStore: store,
      personalAgentBrain: {
        async runTurn() {
          return {
            text: `Fresh output at ${APP_ORIGIN}${FILE_CONTENT_PATH} and https://example.com/ref.`,
            links: [
              { label: 'Download Fresh.png', url: `${APP_ORIGIN}${FILE_CONTENT_PATH}` },
              { label: 'View task', url: `${APP_ORIGIN}/agent/chat-odi-1`, internalPath: '/agent/chat-odi-1' },
            ],
            artifacts: [
              {
                id: 'art-turn-rel',
                kind: 'asset-image',
                url: ASSET_FILE_PATH,
                previewUrl: ASSET_FILE_PATH,
                downloadUrl: ASSET_DOWNLOAD_PATH,
              },
              {
                id: 'art-turn-abs',
                kind: 'asset-image',
                url: `${APP_ORIGIN}${FILE_CONTENT_PATH}`,
                previewUrl: `${APP_ORIGIN}${FILE_CONTENT_PATH}`,
                downloadUrl: `${APP_ORIGIN}${ASSET_DOWNLOAD_PATH}`,
              },
            ],
          };
        },
      },
    },
    config: {
      AUTH_MODE: 'oidc',
      NODE_ENV: 'test',
      ALLOW_INSECURE_DEV_AUTH: false,
      CHANNEL_CREDENTIAL_ENCRYPTION_KEY: 'v1:' + 'b'.repeat(32),
    },
    db: {} as never,
    eventBus: undefined,
    defaultFetch: fetch,
    cloudBridgeEnabled: false,
    loadBridge: async () => { throw new Error('unused'); },
    authStore: { findMembership: async () => null },
    assets: { openAssetVersionFile: async () => { throw new Error('unused'); } },
    publishApprovals: {
      createApproval: async () => { throw new Error('unused'); },
      getApproval: async () => null,
      decideApproval: async () => { throw new Error('unused'); },
    } as never,
    appOrigin: APP_ORIGIN,
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  });

  // Also mount a direct routes instance with fixture sessions so session inspection is deterministic.
  const runtime = createPersonalAgentRuntime({
    store,
    sessions,
    publicOrigin: APP_ORIGIN,
    cloudMode: true,
    schedulerSupported: false,
    brain: {
      async runTurn() {
        return {
          text: `Fresh output: [Hero](${APP_ORIGIN}${FILE_CONTENT_PATH}) and https://example.com/ref.`,
        };
      },
    },
  });

  const app = new Hono<AuthEnv>();
  app.use('*', makeMergedSiteHeaderMiddleware({
    passthrough: PASSTHROUGH_BASE,
    split: SPLIT_PREFIX_BASE,
  }));
  wiring.mountRoutes(app, makeAuthMiddleware());

  const directApp = new Hono<AuthEnv>();
  directApp.use('*', makeMergedSiteHeaderMiddleware({
    passthrough: PASSTHROUGH_BASE,
    split: SPLIT_PREFIX_BASE,
  }));
  directApp.route(PA_BASE, createPersonalAgentRoutes({
    runtime,
    auth: makeAuthMiddleware(),
    appOrigin: APP_ORIGIN,
  }));

  // 1. GET / via createChannelsAndOdiWiring under merged-site passthrough mode
  const mergedStateRes = await app.request(PA_BASE, {
    headers: { 'x-test-merged-mode': 'passthrough' },
  });
  assert.equal(mergedStateRes.status, 200);
  const mergedState = await mergedStateRes.json() as PersonalAgentStateSnapshot;
  const mergedMsg = mergedState.messages.find((m) => m.id === m2.id)!;
  assert.ok(mergedMsg, 'Expected seeded assistant message in GET /');

  assert.deepEqual(mergedMsg.links, [
    { label: 'Download Hero.png', url: `${MERGED_ORIGIN}/studio${FILE_CONTENT_PATH}` },
    { label: 'Download Asset.png', url: `${MERGED_ORIGIN}/studio${ASSET_DOWNLOAD_PATH}` },
    { label: 'Edit Hero', url: `${MERGED_ORIGIN}/studio/editor/proj-motion-1`, internalPath: '/editor/proj-motion-1' },
    { label: 'View task', url: `${MERGED_ORIGIN}/studio/agent/chat-odi-1`, internalPath: '/agent/chat-odi-1' },
    { label: 'External Docs', url: 'https://example.com/docs' },
  ]);

  // Relative artifacts stay untouched; absolute appOrigin artifacts rewrite; third-party stays untouched.
  assert.equal(mergedMsg.artifacts?.[0]?.url, ASSET_FILE_PATH);
  assert.equal(mergedMsg.artifacts?.[0]?.previewUrl, ASSET_FILE_PATH);
  assert.equal(mergedMsg.artifacts?.[0]?.downloadUrl, ASSET_DOWNLOAD_PATH);
  assert.equal(mergedMsg.artifacts?.[1]?.url, `${MERGED_ORIGIN}/studio${FILE_CONTENT_PATH}`);
  assert.equal(mergedMsg.artifacts?.[1]?.previewUrl, `${MERGED_ORIGIN}/studio${FILE_CONTENT_PATH}`);
  assert.equal(mergedMsg.artifacts?.[1]?.downloadUrl, `${MERGED_ORIGIN}/studio${ASSET_DOWNLOAD_PATH}`);
  assert.equal(mergedMsg.artifacts?.[2]?.url, 'https://example.com/image.png');
  assert.equal(mergedMsg.artifacts?.[2]?.downloadUrl, 'https://example.com/image.png?download=1');

  // Inline text URLs rewrite while preserving trailing punctuation and balanced parens.
  assert.ok(mergedMsg.text.includes(`[Hero](${MERGED_ORIGIN}/studio${FILE_CONTENT_PATH}).`));
  assert.ok(mergedMsg.text.includes(`(${MERGED_ORIGIN}/studio${ASSET_DOWNLOAD_PATH})`));
  assert.ok(mergedMsg.text.includes(`${MERGED_ORIGIN}/studio/editor/proj-motion-1,`));
  assert.ok(mergedMsg.text.includes(`[Asset](${MERGED_ORIGIN}/studio/cloud-api/super-agent/file-content?path=hero(1).png&raw=1)!`));
  assert.ok(mergedMsg.text.includes('https://example.com/docs'));
  assert.ok(mergedMsg.text.includes('https://apps.open-design.ai.evil.com/steal'));

  // 2. Standalone GET / (no mergedSiteBase) stays completely unchanged
  const standaloneRes = await app.request(PA_BASE);
  assert.equal(standaloneRes.status, 200);
  const standaloneState = await standaloneRes.json() as PersonalAgentStateSnapshot;
  const standaloneMsg = standaloneState.messages.find((m) => m.id === m2.id)!;
  assert.equal(standaloneMsg.links?.[0]?.url, `${APP_ORIGIN}${FILE_CONTENT_PATH}`);
  assert.equal(standaloneMsg.links?.[1]?.url, `${APP_ORIGIN}${ASSET_DOWNLOAD_PATH}`);
  assert.equal(standaloneMsg.links?.[2]?.url, `${APP_ORIGIN}/editor/proj-motion-1`);
  assert.equal(standaloneMsg.links?.[2]?.internalPath, '/editor/proj-motion-1');
  assert.equal(standaloneMsg.artifacts?.[1]?.url, `${APP_ORIGIN}${FILE_CONTENT_PATH}`);
  assert.ok(standaloneMsg.text.includes(`[Hero](${APP_ORIGIN}${FILE_CONTENT_PATH}).`));

  // 3. Split-prefix merged-site mode routes API paths under apiPrefix and pages under pagePrefix
  const splitRes = await app.request(PA_BASE, {
    headers: { 'x-test-merged-mode': 'split' },
  });
  assert.equal(splitRes.status, 200);
  const splitState = await splitRes.json() as PersonalAgentStateSnapshot;
  const splitMsg = splitState.messages.find((m) => m.id === m2.id)!;
  assert.equal(splitMsg.links?.[0]?.url, `${MERGED_ORIGIN}/studio/_api/site${FILE_CONTENT_PATH}`);
  assert.equal(splitMsg.links?.[1]?.url, `${MERGED_ORIGIN}/studio/_api/site${ASSET_DOWNLOAD_PATH}`);
  assert.equal(splitMsg.links?.[2]?.url, `${MERGED_ORIGIN}/studio/editor/proj-motion-1`);
  assert.equal(splitMsg.links?.[2]?.internalPath, '/editor/proj-motion-1');

  // 4. POST /turns rewrites assistantMessage and state.messages
  const turnRes = await directApp.request(`${PA_BASE}/turns`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-test-merged-mode': 'passthrough' },
    body: JSON.stringify({ text: 'Summarize the latest asset' }),
  });
  assert.equal(turnRes.status, 200);
  const turnBody = await turnRes.json() as PersonalAgentTurnResponse;
  assert.ok(turnBody.assistantMessage.text.includes(`[Hero](${MERGED_ORIGIN}/studio${FILE_CONTENT_PATH})`));
  assert.ok(turnBody.assistantMessage.text.includes('https://example.com/ref.'));
  assert.equal(
    turnBody.state.messages.find((m) => m.id === m2.id)?.links?.[0]?.url,
    `${MERGED_ORIGIN}/studio${FILE_CONTENT_PATH}`,
  );

  // 5. GET /messages
  const pageRes = await directApp.request(`${PA_BASE}/messages?limit=20`, {
    headers: { 'x-test-merged-mode': 'passthrough' },
  });
  assert.equal(pageRes.status, 200);
  const pageBody = await pageRes.json() as PersonalAgentMessagesPage;
  assert.equal(
    pageBody.messages.find((m) => m.id === m2.id)?.links?.[0]?.url,
    `${MERGED_ORIGIN}/studio${FILE_CONTENT_PATH}`,
  );

  // 6. GET /messages/search
  const searchRes = await directApp.request(`${PA_BASE}/messages/search?q=Hero`, {
    headers: { 'x-test-merged-mode': 'passthrough' },
  });
  assert.equal(searchRes.status, 200);
  const searchBody = await searchRes.json() as { query: string; hits: PersonalAgentHistoryHit[] };
  assert.ok(searchBody.hits.some((h) => h.snippet.includes(`${MERGED_ORIGIN}/studio${FILE_CONTENT_PATH}`)));
  assert.ok(searchBody.hits.every((h) => !h.snippet.includes(`${APP_ORIGIN}/`)));

  // 7. GET /messages/around/:messageId
  const aroundRes = await directApp.request(`${PA_BASE}/messages/around/${m2.id}?radius=2`, {
    headers: { 'x-test-merged-mode': 'passthrough' },
  });
  assert.equal(aroundRes.status, 200);
  const aroundBody = await aroundRes.json() as PersonalAgentMessagesAroundResult;
  assert.equal(
    aroundBody.messages.find((m) => m.id === m2.id)?.links?.[0]?.url,
    `${MERGED_ORIGIN}/studio${FILE_CONTENT_PATH}`,
  );

  // 8. GET /messages/export (json + jsonl)
  const exportJsonRes = await directApp.request(`${PA_BASE}/messages/export?format=json`, {
    headers: { 'x-test-merged-mode': 'passthrough' },
  });
  assert.equal(exportJsonRes.status, 200);
  const exportJsonBody = await exportJsonRes.json() as PersonalAgentExportResult;
  assert.equal(
    exportJsonBody.messages.find((m) => m.id === m2.id)?.links?.[0]?.url,
    `${MERGED_ORIGIN}/studio${FILE_CONTENT_PATH}`,
  );

  const exportJsonlRes = await directApp.request(`${PA_BASE}/messages/export?format=jsonl`, {
    headers: { 'x-test-merged-mode': 'passthrough' },
  });
  assert.equal(exportJsonlRes.status, 200);
  const exportJsonlText = await exportJsonlRes.text();
  assert.ok(exportJsonlText.includes(`${MERGED_ORIGIN}/studio${FILE_CONTENT_PATH}`));

  // 9. GET /sessions/:chatId
  const sessionRes = await directApp.request(`${PA_BASE}/sessions/chat-odi-1`, {
    headers: { 'x-test-merged-mode': 'passthrough' },
  });
  assert.equal(sessionRes.status, 200);
  const sessionBody = await sessionRes.json() as { session: ManagedSessionDetail };
  assert.equal(sessionBody.session.previewText, `Preview ready at ${MERGED_ORIGIN}/studio/editor/proj-motion-1.`);
  assert.equal(
    sessionBody.session.digest,
    `Exported hero at ${MERGED_ORIGIN}/studio${FILE_CONTENT_PATH} and docs at https://example.com/guide.`,
  );
  assert.equal(sessionBody.session.artifacts[0]?.url, ASSET_FILE_PATH);
  assert.equal(sessionBody.session.artifacts[0]?.downloadUrl, ASSET_DOWNLOAD_PATH);
  assert.equal(sessionBody.session.artifacts[1]?.url, `${MERGED_ORIGIN}/studio${FILE_CONTENT_PATH}`);
  assert.equal(sessionBody.session.artifacts[1]?.downloadUrl, `${MERGED_ORIGIN}/studio${ASSET_DOWNLOAD_PATH}`);
  assert.equal(sessionBody.session.artifacts[2]?.url, 'https://example.com/image.png');

  // 10. POST /sessions/:chatId/action (inspect) + state-returning mutations
  const actionRes = await directApp.request(`${PA_BASE}/sessions/chat-odi-1/action`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-test-merged-mode': 'passthrough' },
    body: JSON.stringify({ action: 'inspect' }),
  });
  assert.equal(actionRes.status, 200);
  const actionState = await actionRes.json() as PersonalAgentStateSnapshot;
  const inspectedEvent = actionState.messages.at(-1)!;
  assert.ok(
    inspectedEvent.links?.some((l) => l.url === `${MERGED_ORIGIN}/studio${ASSET_DOWNLOAD_PATH}`),
    'Inspected event download link must be rewritten for merged site',
  );
  assert.ok(
    inspectedEvent.links?.some((l) => l.internalPath === '/agent/chat-odi-1' && l.url === `${MERGED_ORIGIN}/studio/agent/chat-odi-1`),
  );

  // 11. PATCH /profile and POST /compact return rewritten state snapshots
  const profileRes = await directApp.request(`${PA_BASE}/profile`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', 'x-test-merged-mode': 'passthrough' },
    body: JSON.stringify({ name: 'Odi' }),
  });
  assert.equal(profileRes.status, 200);
  const profileState = await profileRes.json() as PersonalAgentStateSnapshot;
  assert.equal(
    profileState.messages.find((m) => m.id === m2.id)?.links?.[0]?.url,
    `${MERGED_ORIGIN}/studio${FILE_CONTENT_PATH}`,
  );

  const compactRes = await directApp.request(`${PA_BASE}/compact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-test-merged-mode': 'passthrough' },
    body: JSON.stringify({}),
  });
  assert.equal(compactRes.status, 200);
  const compactBody = await compactRes.json() as PersonalAgentCompactResult;
  assert.equal(
    compactBody.state.messages.find((m) => m.id === m2.id)?.links?.[0]?.url,
    `${MERGED_ORIGIN}/studio${FILE_CONTENT_PATH}`,
  );
});

test('buildSessionLinks appends download=1 idempotently on /super-agent/file-content fallback download links', () => {
  const rawFileContent =
    '/cloud-api/super-agent/file-content?chatId=chat-1&rootKey=workspace%3Achat-1&path=assets%2Fposter.png&raw=1&v=rev-2';
  const alreadyDownload =
    '/cloud-api/super-agent/file-content?chatId=chat-1&rootKey=workspace%3Achat-1&path=assets%2Ftheme.mp3&raw=1&download=1';
  const missingRaw =
    '/cloud-api/super-agent/file-content?chatId=chat-1&rootKey=workspace%3Achat-1&path=assets%2Fclip.mp4';
  const exportFileContent =
    '/cloud-api/super-agent/file-content?chatId=chat-1&rootKey=workspace%3Achat-1&path=assets%2Fexport.mp4&raw=1';

  const links = buildSessionLinks('chat-1', APP_ORIGIN, [
    { kind: 'asset-image', title: 'Poster.png', previewUrl: rawFileContent },
    { kind: 'asset-audio', title: 'Theme.mp3', downloadUrl: alreadyDownload },
    { kind: 'asset-video', title: 'Clip.mp4', url: missingRaw },
    { kind: 'motion-export', title: 'Export.mp4', url: exportFileContent },
  ]);

  const poster = links.find((l) => l.label === 'Download Poster.png');
  assert.ok(poster);
  const posterUrl = new URL(poster.url);
  assert.equal(posterUrl.origin, APP_ORIGIN);
  assert.equal(posterUrl.pathname, '/cloud-api/super-agent/file-content');
  assert.equal(posterUrl.searchParams.get('chatId'), 'chat-1');
  assert.equal(posterUrl.searchParams.get('rootKey'), 'workspace:chat-1');
  assert.equal(posterUrl.searchParams.get('path'), 'assets/poster.png');
  assert.equal(posterUrl.searchParams.get('raw'), '1');
  assert.equal(posterUrl.searchParams.get('v'), 'rev-2');
  assert.equal(posterUrl.searchParams.get('download'), '1');

  const audio = links.find((l) => l.label === 'Download Theme.mp3');
  assert.ok(audio);
  assert.deepEqual(new URL(audio.url).searchParams.getAll('download'), ['1']);

  const clip = links.find((l) => l.label === 'Download Clip.mp4');
  assert.ok(clip);
  const clipUrl = new URL(clip.url);
  assert.equal(clipUrl.searchParams.get('raw'), '1');
  assert.equal(clipUrl.searchParams.get('download'), '1');

  const exp = links.find((l) => l.label === 'Download Export.mp4');
  assert.ok(exp);
  assert.equal(new URL(exp.url).searchParams.get('download'), '1');
});

test('rewritePersonalAgentPayloadForMergedSite is pure, no-ops without base/appOrigin, and handles edge-case inline URLs', () => {
  const payload = {
    messages: [
      {
        id: 'msg-edge-1',
        role: 'assistant' as const,
        text: [
          `Upper: HTTPS://APPS.OPEN-DESIGN.AI/editor/p1.`,
          `CJK: 打开 ${APP_ORIGIN}${FILE_CONTENT_PATH}）。`,
          `Brackets: [link ${APP_ORIGIN}/studios/game?game=g1] and (${APP_ORIGIN}/editor/p2?x=(1)).`,
          `Lookalikes: https://apps.open-design.ai.evil.com/x https://apps.open-design.ai:8443/x https://apps.open-design.ai@evil.com/x`,
        ].join('\n'),
        source: { kind: 'web' as const },
        links: [
          { label: 'Edit', url: `${APP_ORIGIN}/editor/p1`, internalPath: '/editor/p1' },
          { label: 'Third party', url: 'https://cdn.example.org/file.png' },
        ],
        artifacts: [
          { id: 'a1', kind: 'asset-image', url: ASSET_FILE_PATH, previewUrl: ASSET_FILE_PATH, downloadUrl: ASSET_DOWNLOAD_PATH },
          { id: 'a2', kind: 'asset-image', url: `${APP_ORIGIN}${ASSET_FILE_PATH}`, downloadUrl: `${APP_ORIGIN}${ASSET_DOWNLOAD_PATH}` },
        ],
        createdAt: '2026-12-20T10:00:00.000Z',
      },
    ],
  };

  // No-op returns original reference untouched when base or appOrigin is missing or invalid.
  assert.equal(rewritePersonalAgentPayloadForMergedSite(payload, null, APP_ORIGIN), payload);
  assert.equal(rewritePersonalAgentPayloadForMergedSite(payload, PASSTHROUGH_BASE, undefined), payload);
  assert.equal(rewritePersonalAgentPayloadForMergedSite(payload, PASSTHROUGH_BASE, 'not-a-url'), payload);

  // Trailing slash on appOrigin is normalized cleanly; original payload is not mutated.
  const rewritten = rewritePersonalAgentPayloadForMergedSite(payload, PASSTHROUGH_BASE, `${APP_ORIGIN}/`);
  assert.notEqual(rewritten, payload);
  assert.equal(payload.messages[0]!.links[0]!.url, `${APP_ORIGIN}/editor/p1`, 'Original payload must remain unmutated');

  const msg = rewritten.messages[0]!;
  assert.equal(msg.links[0]!.url, `${MERGED_ORIGIN}/studio/editor/p1`);
  assert.equal(msg.links[0]!.internalPath, '/editor/p1');
  assert.equal(msg.links[1]!.url, 'https://cdn.example.org/file.png');
  assert.equal(msg.artifacts[0]!.url, ASSET_FILE_PATH);
  assert.equal(msg.artifacts[1]!.url, `${MERGED_ORIGIN}/studio${ASSET_FILE_PATH}`);
  assert.equal(msg.artifacts[1]!.downloadUrl, `${MERGED_ORIGIN}/studio${ASSET_DOWNLOAD_PATH}`);

  assert.ok(msg.text.includes(`Upper: ${MERGED_ORIGIN}/studio/editor/p1.`));
  assert.ok(msg.text.includes(`CJK: 打开 ${MERGED_ORIGIN}/studio${FILE_CONTENT_PATH}）。`));
  assert.ok(msg.text.includes(`[link ${MERGED_ORIGIN}/studio/game/?game=g1]`));
  assert.ok(msg.text.includes(`(${MERGED_ORIGIN}/studio/editor/p2?x=(1)).`));
  assert.ok(msg.text.includes('https://apps.open-design.ai.evil.com/x'));
  assert.ok(msg.text.includes('https://apps.open-design.ai:8443/x'));
  assert.ok(msg.text.includes('https://apps.open-design.ai@evil.com/x'));

  // Direct URL and text helpers preserve root-relative paths and non-appOrigin links.
  assert.equal(rewriteAppOriginUrlForMergedSite(ASSET_FILE_PATH, PASSTHROUGH_BASE, APP_ORIGIN), ASSET_FILE_PATH);
  assert.equal(rewriteAppOriginUrlForMergedSite('https://example.com/a', PASSTHROUGH_BASE, APP_ORIGIN), 'https://example.com/a');
  assert.equal(
    rewriteAppOriginUrlsInTextForMergedSite(`See ${APP_ORIGIN}/agent/c1;`, PASSTHROUGH_BASE, APP_ORIGIN),
    `See ${MERGED_ORIGIN}/studio/agent/c1;`,
  );
});

test('outbound Feishu/channel cards, brand portals, and callbacks rewrite appOrigin URLs when mergedSiteBase is configured', async () => {
  // 1. brand.ts portals & CTAs with and without mergedSiteBase
  const mergedMinimal = buildOpenDesignMinimalPortals(true, PASSTHROUGH_BASE);
  assert.deepEqual(mergedMinimal, [
    { label: '云端工作台', url: `${MERGED_ORIGIN}/studio/agent` },
    { label: 'GitHub', url: OPENDESIGN_BRAND.githubOpenDesignUrl },
  ]);
  const standaloneMinimal = buildOpenDesignMinimalPortals(true);
  assert.equal(standaloneMinimal[0]?.url, OPENDESIGN_BRAND.cloudAppUrl);

  const mergedStudioPortals = buildOpenDesignStudioPortals(APP_ORIGIN, true, PASSTHROUGH_BASE);
  assert.deepEqual(
    mergedStudioPortals.map((p) => p.url),
    [
      `${MERGED_ORIGIN}/studio/explore`,
      `${MERGED_ORIGIN}/studio/game`,
      `${MERGED_ORIGIN}/studio/design`,
      `${MERGED_ORIGIN}/studio/motion`,
      OPENDESIGN_BRAND.githubOpenDesignUrl,
    ],
  );
  assert.ok(!mergedStudioPortals.some((p) => p.url.startsWith(APP_ORIGIN)));

  const mergedCta = buildOpenDesignCtaLinks(
    'https://staging.example.test',
    true,
    [{ label: '打开 Odi', url: `${MERGED_ORIGIN}/studio/odi` }],
    { includeCloud: true, maxButtons: 4, mergedSiteBase: PASSTHROUGH_BASE },
  );
  assert.deepEqual(
    mergedCta.map((c) => c.url),
    [`${MERGED_ORIGIN}/studio/odi`, OPENDESIGN_BRAND.githubOpenDesignUrl],
  );

  // 2. buildPersonalAgentOutboundMessage + Feishu Card 2.0 payload (merged vs standalone)
  const channel: DecryptedChannel = {
    id: 'ch-feishu-1',
    workspaceId: OWNER.workspaceId,
    ownerId: OWNER.ownerId,
    platform: 'feishu',
    name: 'Feishu Bot',
    enabled: true,
    transport: 'feishu_ws',
    config: {
      accessPolicy: 'pairing',
      allowedSenders: ['ou_sender_1'],
      collaboratorSenders: [],
      routingMode: 'personal_agent',
      groupRequireMention: true,
      paidGenerationPolicy: 'auto',
      allowWebDeploy: true,
      requireDeployApproval: true,
    },
    credentialsKeyVersion: 1,
    credentialsEncrypted: '',
    webhookSecretHash: null,
    botIdentity: null,
    status: 'connected',
    lastError: null,
    lastConnectedAt: null,
    lastEventAt: null,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    credentials: {},
  };
  const inboundEvent: InboundChannelEvent = {
    channelId: channel.id,
    platform: 'feishu',
    eventId: 'ev-1',
    chatId: 'oc_chat_1',
    threadKey: 'oc_chat_1',
    senderId: 'ou_sender_1',
    chatType: 'dm',
    isMentioned: true,
    text: '查看我的任务列表和海报结果',
  };
  const baseRouterDeps: ChannelRouterDeps = {
    store: {} as never,
    coordinator: {} as never,
    runner: {} as never,
    publicOrigin: APP_ORIGIN,
    previewOrigin: 'https://preview.open-design.app',
  };

  const paRes = {
    title: '任务清单',
    text: [
      `任务 1：[查看任务](${APP_ORIGIN}/agent/chat-task-1)`,
      `预览链接：https://preview.open-design.app/p/demo-1`,
      `外部文档：https://example.com/help`,
    ].join('\n'),
    links: [
      { label: 'View task', url: `${APP_ORIGIN}/agent/chat-task-1` },
      { label: 'View task', url: `${APP_ORIGIN}/agent/chat-task-2` },
      { label: 'Download Image', url: `${APP_ORIGIN}${ASSET_DOWNLOAD_PATH}` },
    ],
    actions: [],
  };

  const mergedOutbound = await buildPersonalAgentOutboundMessage({
    deps: { ...baseRouterDeps, mergedSiteBase: PASSTHROUGH_BASE },
    owner: OWNER,
    channel,
    event: inboundEvent,
    dryRun: true,
    paRes,
  });

  assert.deepEqual(mergedOutbound.links, [
    { label: '查看 OpenDesign 任务 1', url: `${MERGED_ORIGIN}/studio/agent/chat-task-1` },
    { label: '查看 OpenDesign 任务 2', url: `${MERGED_ORIGIN}/studio/agent/chat-task-2` },
    { label: '下载图片', url: `${MERGED_ORIGIN}/studio${ASSET_DOWNLOAD_PATH}` },
    { label: '打开 Odi', url: `${MERGED_ORIGIN}/studio/odi` },
  ]);
  assert.deepEqual(mergedOutbound.brandPortals, [
    { label: '云端工作台', url: `${MERGED_ORIGIN}/studio/agent` },
    { label: 'GitHub', url: OPENDESIGN_BRAND.githubOpenDesignUrl },
  ]);
  assert.ok(mergedOutbound.text.includes(`[查看任务](${MERGED_ORIGIN}/studio/agent/chat-task-1)`));
  assert.ok(mergedOutbound.text.includes('https://preview.open-design.app/p/demo-1'));
  assert.ok(mergedOutbound.text.includes('https://example.com/help'));

  const feishuCardJson = JSON.stringify(buildFeishuCardPayload(mergedOutbound));
  assert.ok(!feishuCardJson.includes(APP_ORIGIN), 'Merged-site Feishu card must not leak raw appOrigin URLs');
  assert.ok(feishuCardJson.includes(`${MERGED_ORIGIN}/studio/agent/chat-task-1`));
  assert.ok(feishuCardJson.includes(`${MERGED_ORIGIN}/studio/odi`));
  assert.ok(feishuCardJson.includes(`${MERGED_ORIGIN}/studio/agent)`));

  // Standalone (no mergedSiteBase) stays 100% unchanged
  const standaloneOutbound = await buildPersonalAgentOutboundMessage({
    deps: baseRouterDeps,
    owner: OWNER,
    channel,
    event: inboundEvent,
    dryRun: true,
    paRes,
  });
  assert.equal(standaloneOutbound.links?.[0]?.url, `${APP_ORIGIN}/agent/chat-task-1`);
  assert.equal(standaloneOutbound.links?.[3]?.url, `${APP_ORIGIN}/odi`);
  assert.equal(standaloneOutbound.brandPortals?.[0]?.url, OPENDESIGN_BRAND.cloudAppUrl);

  // 3. formatDirectTurnResult + pa_start_async callback enqueue rewrites ensureOdiWorkspaceLink too
  const directMerged = await formatDirectTurnResult(
    { ...baseRouterDeps, mergedSiteBase: PASSTHROUGH_BASE },
    OWNER,
    inboundEvent,
    {
      chatId: 'chat-direct-1',
      state: 'idle',
      assistantText: `已完成，点击 ${APP_ORIGIN}/editor/proj-1 查看。`,
      artifacts: [
        {
          id: 'art-img-1',
          kind: 'asset-image',
          title: 'Hero',
          assetId: 'asset-hero-1',
          versionId: 'ver-hero-1',
          url: ASSET_FILE_PATH,
          downloadUrl: ASSET_DOWNLOAD_PATH,
        },
      ],
      approvals: [],
    },
    true,
  );
  assert.ok(directMerged.links?.some((l) => l.url === `${MERGED_ORIGIN}/studio${ASSET_DOWNLOAD_PATH}`));
  assert.ok(directMerged.links?.some((l) => l.url === `${MERGED_ORIGIN}/studio/agent/chat-direct-1`));
  assert.ok(directMerged.text.includes(`${MERGED_ORIGIN}/studio/editor/proj-1`));
  assert.ok(directMerged.brandPortals?.every((p) => !p.url.startsWith(APP_ORIGIN)));

  const enqueuedCallbacks: Array<{ payload: OutboundChannelMessage }> = [];
  const consumer = createTurnJobConsumerHandler({
    turnJobs: {
      submit: async () => { throw new Error('unused'); },
      heartbeat: async () => true,
      cancel: async () => true,
      completeJob: async () => null,
      failJob: async () => null,
      enqueueCallback: async (entry) => {
        enqueuedCallbacks.push({ payload: entry.payload as OutboundChannelMessage });
        return {
          deliveryId: entry.deliveryId ?? 'cb-1',
          jobId: entry.jobId,
          channelId: entry.channelId,
          status: 'pending',
          attempts: 0,
          payload: entry.payload,
          updatedAt: new Date().toISOString(),
        };
      },
    },
    routerDeps: {
      ...baseRouterDeps,
      store: {
        upsertSession: async () => {},
        getByIdPublic: async () => channel,
      } as never,
      mergedSiteBase: PASSTHROUGH_BASE,
    },
    runner: {} as never,
    sessions: {
      ...createFixtureSessions(),
      createAndRunSession: async () => ({
        chatId: 'chat-async-1',
        state: 'idle',
        assistantText: `生成完成：${APP_ORIGIN}/agent/chat-async-1`,
        artifacts: [],
        approvals: [],
      }),
    },
  });
  await consumer({
    id: 'job-async-1',
    idempotencyKey: 'idem-1',
    workspaceId: OWNER.workspaceId,
    channelId: channel.id,
    originSenderId: 'ou_sender_1',
    status: 'running',
    createdAt: new Date().toISOString(),
    lastHeartbeatAt: new Date().toISOString(),
    payload: {
      kind: 'pa_start_async',
      owner: OWNER,
      input: {
        title: 'Async task',
        text: '帮我画一张海报',
        requestId: 'req-async-1',
        channelId: channel.id,
        inboundContext: {
          platform: 'feishu',
          chatId: 'oc_chat_1',
          threadKey: 'oc_chat_1',
          senderId: 'ou_sender_1',
          chatType: 'dm',
        },
      },
    },
  });
  assert.equal(enqueuedCallbacks.length, 1);
  const asyncCb = enqueuedCallbacks[0]!.payload;
  assert.ok(asyncCb.links?.some((l) => l.url === `${MERGED_ORIGIN}/studio/agent/chat-async-1`));
  assert.ok(asyncCb.links?.some((l) => l.url === `${MERGED_ORIGIN}/studio/odi`));
  assert.ok(!JSON.stringify(asyncCb).includes(APP_ORIGIN));

  // 4. deliverChannelCallback rewrites legacy appOrigin callback payloads when mergedSiteBase is passed
  const deliveredBodies: string[] = [];
  const legacyOutbound: OutboundChannelMessage = {
    chatId: 'oc_chat_1',
    title: 'OpenDesign · Odi',
    text: `查看 ${APP_ORIGIN}/agent/chat-legacy-1`,
    links: [
      { label: '查看 OpenDesign 任务', url: `${APP_ORIGIN}/agent/chat-legacy-1` },
      { label: '打开 Odi', url: `${APP_ORIGIN}/odi` },
    ],
    brandPortals: [
      { label: 'GitHub', url: OPENDESIGN_BRAND.githubOpenDesignUrl },
    ],
  };
  assert.equal(
    rewriteOutboundChannelMessageForMergedSite(legacyOutbound, null, APP_ORIGIN),
    legacyOutbound,
  );
  const deliveredStatus = await deliverChannelCallback(
    {
      deliveryId: 'cb-legacy-1',
      jobId: 'job-legacy-1',
      channelId: channel.id,
      platform: 'feishu',
      originSenderId: 'ou_sender_1',
      status: 'pending',
      attempts: 1,
      updatedAt: new Date().toISOString(),
      payload: legacyOutbound,
    },
    {
      turnJobs: { markCallbackDelivered: async () => ({}) as never },
      store: {
        getByIdPublic: async () => ({
          ...channel,
          credentials: { appId: 'cli_test', appSecret: 'sec_test' },
        }),
      },
      workerId: 'worker-test-1',
      mergedSiteBase: PASSTHROUGH_BASE,
      appOrigin: APP_ORIGIN,
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('tenant_access_token')) {
          return new Response(JSON.stringify({ code: 0, tenant_access_token: 't-tok', expire: 7200 }), { status: 200 });
        }
        deliveredBodies.push(String(init?.body ?? ''));
        return new Response(JSON.stringify({ code: 0, data: { message_id: 'om_sent_1' } }), { status: 200 });
      }) as typeof fetch,
    },
  );
  assert.equal(deliveredStatus, 'delivered');
  assert.equal(deliveredBodies.length, 1);
  assert.ok(deliveredBodies[0]!.includes(`${MERGED_ORIGIN}/studio/agent/chat-legacy-1`));
  assert.ok(deliveredBodies[0]!.includes(`${MERGED_ORIGIN}/studio/odi`));
  assert.ok(!deliveredBodies[0]!.includes(APP_ORIGIN));
});

test('resolveChannelsWorkerMergedSiteBase parses APP_MERGED_SITE_* env and fails open to null when unset', () => {
  assert.equal(resolveChannelsWorkerMergedSiteBase({}, APP_ORIGIN), null);
  assert.equal(
    resolveChannelsWorkerMergedSiteBase({ APP_MERGED_SITE_ORIGIN: '   ' }, APP_ORIGIN),
    null,
  );
  assert.equal(
    resolveChannelsWorkerMergedSiteBase(
      {
        APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN,
        APP_MERGED_SITE_PASSTHROUGH: 'true',
        APP_MERGED_SITE_PAGE_PREFIX: '/studio',
        TRUST_PROXY_HOPS: '0',
      },
      APP_ORIGIN,
    ),
    null,
  );

  const passthrough = resolveChannelsWorkerMergedSiteBase(
    {
      APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN,
      APP_MERGED_SITE_PASSTHROUGH: 'true',
      APP_MERGED_SITE_PAGE_PREFIX: '/studio',
      TRUST_PROXY_HOPS: '1',
    },
    APP_ORIGIN,
  );
  assert.deepEqual(passthrough, {
    origin: MERGED_ORIGIN,
    pagePrefix: '/studio',
    apiPrefix: '/studio',
    authPrefix: '/studio',
    assetPrefix: '/studio',
  });

  const split = resolveChannelsWorkerMergedSiteBase(
    {
      APP_MERGED_SITE_ORIGIN: MERGED_ORIGIN,
      APP_MERGED_SITE_PASSTHROUGH: 'false',
      APP_MERGED_SITE_PAGE_PREFIX: '/studio',
      APP_MERGED_SITE_API_PREFIX: '/studio/_api/site',
      APP_MERGED_SITE_AUTH_PREFIX: '/studio/_api/game',
      APP_MERGED_SITE_ASSET_PREFIX: '/studio-assets/game',
      APP_COMMIT: 'abcdef0',
      TRUST_PROXY_HOPS: '1',
    },
    APP_ORIGIN,
  );
  assert.deepEqual(split, {
    origin: MERGED_ORIGIN,
    pagePrefix: '/studio',
    apiPrefix: '/studio/_api/site',
    authPrefix: '/studio/_api/game',
    assetPrefix: '/studio-assets/game/abcdef0',
  });
});

test('inline URL scanner preserves CJK text, adjacent Markdown links, bold bare origins, balanced parens, and Turkish index parity', () => {
  const cases: ReadonlyArray<readonly [string, string]> = [
    [
      `点击[查看任务](${APP_ORIGIN}/agent/c1)即可查看详情`,
      `点击[查看任务](${MERGED_ORIGIN}/studio/agent/c1)即可查看详情`,
    ],
    [
      `点击${APP_ORIGIN}/agent/chat-1查看详情`,
      `点击${MERGED_ORIGIN}/studio/agent/chat-1查看详情`,
    ],
    [
      `[任务1](${APP_ORIGIN}/agent/c1)和[任务2](${APP_ORIGIN}/agent/c2)`,
      `[任务1](${MERGED_ORIGIN}/studio/agent/c1)和[任务2](${MERGED_ORIGIN}/studio/agent/c2)`,
    ],
    [
      `[A](${APP_ORIGIN}/agent/1)/[B](${APP_ORIGIN}/agent/2)`,
      `[A](${MERGED_ORIGIN}/studio/agent/1)/[B](${MERGED_ORIGIN}/studio/agent/2)`,
    ],
    [
      `**${APP_ORIGIN}**`,
      `**${MERGED_ORIGIN}/studio/**`,
    ],
    [
      `[Asset](${APP_ORIGIN}/cloud-api/super-agent/file-content?path=hero(1).png&raw=1)查看`,
      `[Asset](${MERGED_ORIGIN}/studio/cloud-api/super-agent/file-content?path=hero(1).png&raw=1)查看`,
    ],
    [
      `İstanbul: ${APP_ORIGIN}/agent/tr-1 and ~~${APP_ORIGIN}/editor/p1~~`,
      `İstanbul: ${MERGED_ORIGIN}/studio/agent/tr-1 and ~~${MERGED_ORIGIN}/studio/editor/p1~~`,
    ],
    [
      `Spoofed ${APP_ORIGIN}.evil.com/agent/1 and ${APP_ORIGIN}:8443/agent/2 and ${APP_ORIGIN}@evil.com/agent/3`,
      `Spoofed ${APP_ORIGIN}.evil.com/agent/1 and ${APP_ORIGIN}:8443/agent/2 and ${APP_ORIGIN}@evil.com/agent/3`,
    ],
  ];

  for (const [input, expected] of cases) {
    assert.equal(
      rewriteAppOriginUrlsInTextForMergedSite(input, PASSTHROUGH_BASE, APP_ORIGIN),
      expected,
      input,
    );
  }
});

test('Personal Agent routes and payload rewriter cover GET /memories, GET /compactions, profile.compactedDigest, briefs, and summary', async () => {
  const store = createMemoryPersonalAgentStore();
  await store.upsertMemory(OWNER, {
    scope: 'working_memory',
    key: 'hero_link',
    content: `Latest asset: ${APP_ORIGIN}${FILE_CONTENT_PATH}`,
    origin: 'manual',
  });
  await store.updateProfile(OWNER, {
    compactedDigest: `Earlier task at ${APP_ORIGIN}/agent/chat-old-1`,
  });
  await store.appendCompaction(OWNER, {
    summary: `Compacted chapter referencing ${APP_ORIGIN}/editor/proj-1`,
    coveredCount: 4,
    fromMessageId: 'msg-1',
    toMessageId: 'msg-4',
    fromCreatedAt: '2026-12-19T10:00:00.000Z',
    toCreatedAt: '2026-12-19T10:05:00.000Z',
    mode: 'extractive',
    trigger: 'manual',
  });

  const runtime = createPersonalAgentRuntime({
    store,
    sessions: createFixtureSessions(),
    publicOrigin: APP_ORIGIN,
    cloudMode: true,
    schedulerSupported: false,
  });
  const app = new Hono<AuthEnv>();
  app.use('*', makeMergedSiteHeaderMiddleware({ passthrough: PASSTHROUGH_BASE }));
  app.route(PA_BASE, createPersonalAgentRoutes({
    runtime,
    auth: makeAuthMiddleware(),
    appOrigin: APP_ORIGIN,
  }));

  const memRes = await app.request(`${PA_BASE}/memories`, {
    headers: { 'x-test-merged-mode': 'passthrough' },
  });
  assert.equal(memRes.status, 200);
  const memBody = await memRes.json() as { memories: Array<{ content: string }> };
  assert.equal(memBody.memories[0]?.content, `Latest asset: ${MERGED_ORIGIN}/studio${FILE_CONTENT_PATH}`);

  const compRes = await app.request(`${PA_BASE}/compactions`, {
    headers: { 'x-test-merged-mode': 'passthrough' },
  });
  assert.equal(compRes.status, 200);
  const compBody = await compRes.json() as {
    compactedDigest: string | null;
    compactions: Array<{ summary: string }>;
    contextStatus: { latestCompaction?: { summary: string } | null };
  };
  assert.equal(compBody.compactedDigest, `Earlier task at ${MERGED_ORIGIN}/studio/agent/chat-old-1`);
  assert.equal(compBody.compactions[0]?.summary, `Compacted chapter referencing ${MERGED_ORIGIN}/studio/editor/proj-1`);
  assert.equal(
    compBody.contextStatus.latestCompaction?.summary,
    `Compacted chapter referencing ${MERGED_ORIGIN}/studio/editor/proj-1`,
  );

  // Direct payload helper check for profile.compactedDigest, memoryDigest, briefs[].body, and top-level summary (copy-on-write).
  const snapshot = {
    profile: { compactedDigest: `Digest ${APP_ORIGIN}/agent/c1` },
    memories: [{ id: 'm1', scope: 'working_memory', key: 'k', content: `Ref ${APP_ORIGIN}/odi`, updatedAt: '2026-12-20T00:00:00.000Z' }],
    memoryDigest: `Memo ${APP_ORIGIN}/editor/p1`,
    briefs: [{ id: 'b1', kind: 'creative_spark', title: 'Idea', body: `Open ${APP_ORIGIN}/studios/game?game=g1` }],
    summary: `Summary ${APP_ORIGIN}${ASSET_DOWNLOAD_PATH}`,
  };
  const rewritten = rewritePersonalAgentPayloadForMergedSite(snapshot, PASSTHROUGH_BASE, APP_ORIGIN);
  assert.notEqual(rewritten, snapshot);
  assert.equal(snapshot.profile.compactedDigest, `Digest ${APP_ORIGIN}/agent/c1`, 'Original snapshot must not be mutated');
  assert.equal(rewritten.profile.compactedDigest, `Digest ${MERGED_ORIGIN}/studio/agent/c1`);
  assert.equal(rewritten.memories[0]?.content, `Ref ${MERGED_ORIGIN}/studio/odi`);
  assert.equal(rewritten.memoryDigest, `Memo ${MERGED_ORIGIN}/studio/editor/p1`);
  assert.equal(rewritten.briefs[0]?.body, `Open ${MERGED_ORIGIN}/studio/game/?game=g1`);
  assert.equal(rewritten.summary, `Summary ${MERGED_ORIGIN}/studio${ASSET_DOWNLOAD_PATH}`);
});

test('createChannelInteraction rewrites progress/handoff cards and deliverChannelCallback rewrites webhook payloads without mutation', async () => {
  const channel: DecryptedChannel = {
    id: 'ch-int-1',
    workspaceId: OWNER.workspaceId,
    ownerId: OWNER.ownerId,
    platform: 'feishu',
    name: 'Feishu Bot',
    enabled: true,
    transport: 'feishu_ws',
    config: {
      accessPolicy: 'pairing',
      allowedSenders: ['ou_sender_1'],
      collaboratorSenders: [],
      routingMode: 'personal_agent',
      groupRequireMention: true,
      paidGenerationPolicy: 'auto',
      allowWebDeploy: true,
      requireDeployApproval: true,
    },
    credentialsKeyVersion: 1,
    credentialsEncrypted: '',
    webhookSecretHash: null,
    botIdentity: null,
    status: 'connected',
    lastError: null,
    lastConnectedAt: null,
    lastEventAt: null,
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    credentials: {},
  };
  const event: InboundChannelEvent = {
    channelId: channel.id,
    platform: 'feishu',
    eventId: 'ev-int-1',
    chatId: 'oc_chat_1',
    threadKey: 'oc_chat_1',
    senderId: 'ou_sender_1',
    chatType: 'dm',
    isMentioned: true,
    text: '生成一张海报',
  };

  // 1. Editable adapter (sendMessage + updateMessage on handOffBackground)
  const sent: OutboundChannelMessage[] = [];
  const updated: OutboundChannelMessage[] = [];
  const editableInteraction = createChannelInteraction({
    channel,
    event,
    adapter: {
      platform: 'feishu',
      testConnection: async () => ({ ok: true }),
      sendMessage: async (_ch, msg) => {
        sent.push(msg);
        return { messageId: 'om_prog_1' };
      },
      updateMessage: async (_ch, _id, msg) => {
        updated.push(msg);
      },
    },
    fetchImpl: fetch,
    dryRun: false,
    ackDelayMs: 0,
    transformOutbound: (msg) => rewriteOutboundChannelMessageForMergedSite(msg, PASSTHROUGH_BASE, APP_ORIGIN),
  });
  await editableInteraction.start();
  await editableInteraction.handOffBackground({
    chatId: event.chatId,
    text: `后台处理中：${APP_ORIGIN}/agent/chat-bg-1`,
    links: [
      { label: 'View task', url: `${APP_ORIGIN}/agent/chat-bg-1` },
      { label: '打开 Odi', url: `${APP_ORIGIN}/odi` },
    ],
  });
  assert.equal(sent.length, 1);
  assert.equal(updated.length, 1);
  assert.ok(updated[0]!.text.includes(`${MERGED_ORIGIN}/studio/agent/chat-bg-1`));
  assert.deepEqual(
    updated[0]!.links?.map((l) => l.url),
    [`${MERGED_ORIGIN}/studio/agent/chat-bg-1`, `${MERGED_ORIGIN}/studio/odi`],
  );

  // 2. Non-editable adapter handOffBackground fallback
  const fallbackSent: OutboundChannelMessage[] = [];
  const nonEditableInteraction = createChannelInteraction({
    channel,
    event,
    adapter: {
      platform: 'feishu',
      testConnection: async () => ({ ok: true }),
      sendMessage: async (_ch, msg) => {
        fallbackSent.push(msg);
        return { messageId: 'om_fb_1' };
      },
    },
    fetchImpl: fetch,
    dryRun: false,
    transformOutbound: (msg) => rewriteOutboundChannelMessageForMergedSite(msg, PASSTHROUGH_BASE, APP_ORIGIN),
  });
  await nonEditableInteraction.handOffBackground({
    chatId: event.chatId,
    text: `后台任务：${APP_ORIGIN}/agent/chat-bg-2`,
    links: [{ label: 'View task', url: `${APP_ORIGIN}/agent/chat-bg-2` }],
  });
  assert.equal(fallbackSent.length, 1);
  assert.equal(fallbackSent[0]!.links?.[0]?.url, `${MERGED_ORIGIN}/studio/agent/chat-bg-2`);
  assert.ok(fallbackSent[0]!.text.includes(`${MERGED_ORIGIN}/studio/agent/chat-bg-2`));

  // 3. deliverChannelCallback webhook branch rewrites payload without mutating caller object
  const webhookBodies: Array<{ payload: OutboundChannelMessage }> = [];
  const originalWebhookPayload: OutboundChannelMessage = {
    chatId: 'oc_chat_1',
    text: `点击[查看任务](${APP_ORIGIN}/agent/chat-wh-1)即可查看`,
    links: [
      { label: '查看 OpenDesign 任务', url: `${APP_ORIGIN}/agent/chat-wh-1` },
      { label: '打开 Odi', url: `${APP_ORIGIN}/odi` },
    ],
    brandPortals: [
      { label: 'GitHub', url: OPENDESIGN_BRAND.githubOpenDesignUrl },
    ],
  };
  const status = await deliverChannelCallback(
    {
      deliveryId: 'cb-wh-1',
      jobId: 'job-wh-1',
      channelId: channel.id,
      platform: 'feishu',
      status: 'pending',
      attempts: 1,
      updatedAt: new Date().toISOString(),
      payload: originalWebhookPayload,
    },
    {
      turnJobs: { markCallbackDelivered: async () => ({}) as never },
      store: { getByIdPublic: async () => channel },
      workerId: 'worker-wh-1',
      callbackWebhookUrl: 'https://hooks.example.test/callback',
      mergedSiteBase: PASSTHROUGH_BASE,
      appOrigin: APP_ORIGIN,
      fetchImpl: (async (_input: RequestInfo | URL, init?: RequestInit) => {
        webhookBodies.push(JSON.parse(String(init?.body ?? '{}')) as { payload: OutboundChannelMessage });
        return new Response('ok', { status: 200 });
      }) as typeof fetch,
    },
  );
  assert.equal(status, 'delivered');
  assert.equal(webhookBodies.length, 1);
  assert.equal(
    webhookBodies[0]!.payload.text,
    `点击[查看任务](${MERGED_ORIGIN}/studio/agent/chat-wh-1)即可查看`,
  );
  assert.deepEqual(
    webhookBodies[0]!.payload.links?.map((l) => l.url),
    [`${MERGED_ORIGIN}/studio/agent/chat-wh-1`, `${MERGED_ORIGIN}/studio/odi`],
  );
  assert.equal(
    originalWebhookPayload.links?.[0]?.url,
    `${APP_ORIGIN}/agent/chat-wh-1`,
    'Webhook callback delivery must not mutate the original payload object',
  );
});
