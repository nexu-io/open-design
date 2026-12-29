/**
 * Unit tests for Personal Agent (Odi) artifact URL canonicalization, media dimension
 * propagation, and Web Odi AMR 4-tuple billing/wiring integration.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { assetMediaUrl } from '../../shared/asset-library.ts';
import { SUPER_AGENT_API, type SuperAgentChat } from '../../shared/super-agent.ts';
import { mapChatToTurnResult } from '../../src/channels/cloud-bridge-turn.ts';
import {
  createOwnerAmrIdentityResolver,
  createOwnerPilotSession,
} from '../../src/channels/cloud-runtime-helpers.ts';
import { createChannelsAndOdiWiring } from '../../src/entrypoints/channels-odi-wiring.ts';
import { createAmrGatedBrainPort } from '../../src/personal-agent/amr-billing.ts';
import { createMemoryPersonalAgentStore } from '../../src/personal-agent/memory-store.ts';
import {
  extractAssetArtifactsFromText,
  mapArtifactsForMessage,
} from '../../src/personal-agent/meta-tools.ts';
import type { PersonalAgentOwner } from '../../src/personal-agent/types.ts';

test('Web Odi billing preflight forwards full AMR 4-tuple and prefers OPENDESIGN_INTERNAL_API_TOKEN over OPENGAME_INTERNAL_API_TOKEN (OPEND-8732)', async () => {
  const seenOwners: PersonalAgentOwner[] = [];
  const seenPreflight: Array<{ url: string; token: string | null }> = [];
  const amrToken = 'amr-internal-token-32-chars-minimum-ok';
  const opengameToken = 'opengame-pilot-token-32-chars-different';

  // 1. createAmrGatedBrainPort must forward full owner (including appUserId, externalWorkspaceId, amrWorkspaceMemberId) to resolveOwnerIdentity.
  const resolver = createOwnerAmrIdentityResolver({
    authStore: {
      findMembership: async () => ({
        user: { oidcSub: 'sub-fallback' },
        workspace: { externalWorkspaceId: 'ext-ws-fallback' },
      }) as never,
    },
    amrIdentity: {
      lookupIdentity: async () => ({
        kind: 'ok',
        data: {
          active: true,
          appUserId: 'app-user-lookup',
          workspace: {
            workspaceId: 'ext-ws-lookup',
            workspaceMemberId: 'member-lookup',
            role: 'owner',
            lifecycleState: 'active',
            effectiveWriteAccess: 'writable',
          },
        },
      }) as never,
    },
    authMode: 'oidc',
  });

  let capturedLlmIdentity: unknown = null;
  const gated = createAmrGatedBrainPort({
    inner: {
      runTurn: async (req) => {
        capturedLlmIdentity = await resolver(req.owner);
        return { text: 'ok', toolCalls: [] };
      },
    },
    amrBaseUrl: 'https://amr.internal.test',
    internalToken: amrToken,
    resolveOwnerIdentity: async (owner) => {
      seenOwners.push(owner);
      return resolver(owner);
    },
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      seenPreflight.push({ url: String(input), token: headers.get('x-internal-token') });
      return new Response(JSON.stringify({ totalAvailableCreditsUsd: 300.67, membershipTier: 'max' }), { status: 200 });
    }) as typeof fetch,
  });

  const fullWebOwner: PersonalAgentOwner = {
    workspaceId: 'local-ws-1',
    ownerId: 'local-user-1',
    authUserId: 'oidc-sub-web-1',
    appUserId: 'app-user-web-1',
    externalWorkspaceId: 'ext-ws-max-1',
    amrWorkspaceMemberId: 'amr-member-web-1',
    amrWorkspaceRole: 'owner',
    amrWorkspaceLifecycleState: 'active',
    effectiveWriteAccess: 'writable',
  };
  await gated.runTurn({
    owner: fullWebOwner,
    instructions: 'be helpful',
    contextBlock: '',
    history: [],
    userText: 'hello',
    tools: [],
    executeTool: async () => ({ ok: true, output: {} }),
    requestId: 'req-8732-full',
  });

  assert.equal(seenOwners[0]?.appUserId, 'app-user-web-1');
  assert.equal(seenOwners[0]?.externalWorkspaceId, 'ext-ws-max-1');
  assert.equal(seenOwners[0]?.amrWorkspaceMemberId, 'amr-member-web-1');
  assert.equal(
    seenPreflight[0]?.url,
    'https://amr.internal.test/api/internal/billing/summary/app-user-web-1?workspaceId=ext-ws-max-1',
  );
  assert.equal(seenPreflight[0]?.token, amrToken);
  assert.equal((capturedLlmIdentity as { amrWorkspaceMemberId?: string })?.amrWorkspaceMemberId, 'amr-member-web-1');

  // 2. When amrWorkspaceMemberId or effectiveWriteAccess is missing on owner, resolver fails closed to lookupIdentity.
  const partialResolved = await resolver({
    workspaceId: 'local-ws-1',
    ownerId: 'local-user-1',
    appUserId: 'app-user-partial',
    externalWorkspaceId: 'ext-ws-partial',
  });
  assert.equal(partialResolved?.amrWorkspaceMemberId, 'member-lookup');
  const missingWriteAccess = await resolver({
    workspaceId: 'local-ws-1',
    ownerId: 'local-user-1',
    authUserId: 'oidc-sub-no-wa',
    appUserId: 'app-user-no-wa',
    externalWorkspaceId: 'ext-ws-no-wa',
    amrWorkspaceMemberId: 'member-no-wa',
  });
  assert.equal(missingWriteAccess?.amrWorkspaceMemberId, 'member-lookup', 'Omitting effectiveWriteAccess must not short-circuit to writable');
  const missingAuthUserId = await resolver({
    workspaceId: 'local-ws-1',
    ownerId: 'local-user-1',
    appUserId: 'app-user-no-sub',
    externalWorkspaceId: 'ext-ws-no-sub',
    amrWorkspaceMemberId: 'member-no-sub',
    effectiveWriteAccess: 'writable',
  });
  assert.equal(missingAuthUserId?.amrWorkspaceMemberId, 'member-lookup', 'Omitting authUserId must fall back to lookupIdentity');

  // 2b. createOwnerPilotSession must always re-verify live AMR status rather than reusing frozen request-time effectiveWriteAccess.
  let revoked = false;
  const liveResolver = createOwnerAmrIdentityResolver({
    authStore: {
      findMembership: async () => ({
        user: { oidcSub: 'sub-live' },
        workspace: { externalWorkspaceId: 'ext-ws-live' },
      }) as never,
    },
    amrIdentity: {
      lookupIdentity: async () => ({
        kind: 'ok',
        data: {
          active: !revoked,
          appUserId: 'app-user-live',
          workspace: {
            workspaceId: 'ext-ws-live',
            workspaceMemberId: 'member-live',
            role: 'owner',
            lifecycleState: 'active',
            effectiveWriteAccess: revoked ? 'read_only' : 'writable',
          },
        },
      }) as never,
    },
    authMode: 'oidc',
  });
  const pilotSession = createOwnerPilotSession(fullWebOwner, liveResolver);
  const liveId = await pilotSession.readIdentity();
  assert.equal(typeof liveId === 'object' && liveId ? liveId.actor : null, 'app-user-live');
  revoked = true;
  assert.equal(await pilotSession.readIdentity(), null, 'Revoked owner must fail closed on Pilot grant renewal');

  // 3. createChannelsAndOdiWiring prefers OPENDESIGN_INTERNAL_API_TOKEN over OPENGAME_INTERNAL_API_TOKEN (input.internalServiceToken).
  const wiringFetches: Array<{ url: string; token: string | null; velaUserId: string | null }> = [];
  const wiring = createChannelsAndOdiWiring({
    deps: {
      personalAgentStore: createMemoryPersonalAgentStore(),
      channelFetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        wiringFetches.push({ url, token: headers.get('x-internal-token'), velaUserId: headers.get('x-vela-user-id') });
        if (url.includes('billing/summary/')) {
          return new Response(JSON.stringify({ totalAvailableCreditsUsd: 50, membershipTier: 'pro' }), { status: 200 });
        }
        return new Response(JSON.stringify({
          choices: [{ message: { role: 'assistant', content: 'RETEST_ODI_OK' } }],
        }), { status: 200 });
      }) as typeof fetch,
    },
    config: {
      AUTH_MODE: 'oidc',
      NODE_ENV: 'test',
      APP_DEPLOYMENT_MODE: 'cloud',
      ALLOW_INSECURE_DEV_AUTH: false,
      CHANNEL_CREDENTIAL_ENCRYPTION_KEY: 'v1:' + 'a'.repeat(32),
      OPENDESIGN_API_URL: 'https://amr.internal.test',
      OPENDESIGN_INTERNAL_API_TOKEN: amrToken,
      OPENDESIGN_LINK_URL: 'https://link.internal.test',
    },
    internalServiceToken: opengameToken,
    amrIdentity: {
      lookupIdentity: async () => { throw new Error('should use projected 4-tuple'); },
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
    appOrigin: 'https://studio.example.test',
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  });

  const turnRes = await wiring.services.personalAgentRuntime.handleTurn(fullWebOwner, {
    text: 'RETEST_ODI_OK',
  });
  assert.equal(turnRes.assistantMessage.text, 'RETEST_ODI_OK');
  const billingCall = wiringFetches.find((f) => f.url.includes('billing/summary/app-user-web-1'));
  assert.ok(billingCall, 'Must call AMR internal billing summary endpoint');
  assert.equal(billingCall.token, amrToken, 'Must authenticate AMR billing preflight with OPENDESIGN_INTERNAL_API_TOKEN, not OPENGAME_INTERNAL_API_TOKEN');
  const llmCall = wiringFetches.find((f) => f.url.includes('link.internal.test'));
  assert.ok(llmCall, 'Must call AMR Link LLM endpoint');
  assert.equal(llmCall.velaUserId, 'oidc-sub-web-1', 'Must forward authUserId (not local ownerId) in x-vela-user-id');
});

test('mapArtifactsForMessage promotes confirmed library URLs over internal file-content reads and preserves dimensions', () => {
  const assetId = 'asset-brand-bg-01';
  const versionId = 'ver-brand-bg-01';
  const canonicalFile = assetMediaUrl(assetId, versionId);
  const fileContentUrl = `${SUPER_AGENT_API}/file-content?chatId=chat-bg&rootKey=workspace%3Achat-bg&path=assets%2Fwallpaper.png&raw=1&v=rev-4`;

  const mapped = mapArtifactsForMessage([
    {
      id: 'pilot-asset:chat-bg:assets/wallpaper.png',
      kind: 'asset-image',
      title: 'OpenDesign brand wallpaper 16:9',
      mimeType: 'image/png',
      width: 2752,
      height: 1536,
      url: fileContentUrl,
      previewUrl: fileContentUrl,
      downloadUrl: `${canonicalFile}?download=1`,
    },
    {
      id: 'ext-image',
      kind: 'asset-image',
      title: 'External preview',
      url: `https://cdn.other-origin.example${canonicalFile}`,
      previewUrl: `https://cdn.other-origin.example${canonicalFile}`,
    },
    {
      id: 'legacy-media-artifact',
      kind: 'asset-image',
      title: 'Legacy media alias',
      assetId: 'asset-legacy-02',
      versionId: 'ver-legacy-02',
      url: '/cloud-api/assets/asset-legacy-02/versions/ver-legacy-02/media',
      previewUrl: '/cloud-api/assets/asset-legacy-02/versions/ver-legacy-02/media',
      downloadUrl: `${fileContentUrl}&download=1`,
    },
  ]);

  assert.equal(mapped.length, 3);
  assert.equal(mapped[0]?.assetId, assetId);
  assert.equal(mapped[0]?.versionId, versionId);
  assert.equal(mapped[0]?.previewUrl, canonicalFile);
  assert.equal(mapped[0]?.url, canonicalFile);
  assert.equal(mapped[0]?.downloadUrl, `${canonicalFile}?download=1`);
  assert.equal(mapped[0]?.width, 2752);
  assert.equal(mapped[0]?.height, 1536);

  assert.equal(mapped[1]?.assetId, undefined);
  assert.equal(mapped[1]?.versionId, undefined);
  assert.equal(mapped[1]?.previewUrl, `https://cdn.other-origin.example${canonicalFile}`);

  const legacyCanonical = assetMediaUrl('asset-legacy-02', 'ver-legacy-02');
  assert.equal(mapped[2]?.previewUrl, legacyCanonical);
  assert.equal(mapped[2]?.url, legacyCanonical);
  assert.equal(mapped[2]?.downloadUrl, `${legacyCanonical}?download=1`);
});

test('mapArtifactsForMessage preserves distinct library preview and download refs for asset-3d cover images', () => {
  const modelId = 'asset-model-3d-01';
  const modelVersionId = 'ver-model-3d-01';
  const coverId = 'asset-cover-image-01';
  const coverVersionId = 'ver-cover-image-01';
  const modelFile = assetMediaUrl(modelId, modelVersionId);
  const coverFile = assetMediaUrl(coverId, coverVersionId);

  const secondModelId = 'asset-model-3d-02';
  const secondModelVersionId = 'ver-model-3d-02';

  const mapped = mapArtifactsForMessage([
    {
      id: `asset:${modelId}:${modelVersionId}`,
      kind: 'asset-3d',
      title: 'Sculpted robot',
      assetId: modelId,
      versionId: modelVersionId,
      url: modelFile,
      previewUrl: coverFile,
      downloadUrl: `${modelFile}?download=1`,
    },
    {
      id: `asset:${secondModelId}:${secondModelVersionId}:cover-download`,
      kind: 'asset-3d',
      title: 'Sculpted robot cover download',
      assetId: secondModelId,
      versionId: secondModelVersionId,
      url: assetMediaUrl(secondModelId, secondModelVersionId),
      previewUrl: coverFile,
      downloadUrl: `${coverFile}?download=1`,
    },
  ]);

  assert.equal(mapped.length, 2);
  assert.equal(mapped[0]?.previewUrl, coverFile);
  assert.equal(mapped[0]?.previewUrl, assetMediaUrl(coverId, coverVersionId));
  assert.equal(mapped[0]?.downloadUrl, `${modelFile}?download=1`);
  assert.equal(mapped[1]?.previewUrl, coverFile);
  assert.equal(mapped[1]?.downloadUrl, `${coverFile}?download=1`);
});

test('extractAssetArtifactsFromText rejects cross-origin asset URLs and accepts root-relative or allowed-origin URLs', () => {
  const rootId = 'asset-root-img-01';
  const rootVersionId = 'ver-root-img-01';
  const allowedId = 'asset-allowed-img-01';
  const allowedVersionId = 'ver-allowed-img-01';
  const evilId = 'asset-evil-img-01';
  const evilVersionId = 'ver-evil-img-01';
  const protocolRelativeId = 'asset-protorel-img-01';
  const protocolRelativeVersionId = 'ver-protorel-img-01';

  const text = [
    `Root /motion-api/assets/${rootId}/versions/${rootVersionId}/file`,
    `Allowed https://app.example.com/motion-api/assets/${allowedId}/versions/${allowedVersionId}/file`,
    `Evil https://evil.example/motion-api/assets/${evilId}/versions/${evilVersionId}/file`,
    `Protocol relative //evil.example/motion-api/assets/${protocolRelativeId}/versions/${protocolRelativeVersionId}/file`,
  ].join('\n');

  const found = extractAssetArtifactsFromText(text, 'https://app.example.com');
  assert.deepEqual(
    found.map((art) => `${art.assetId}:${art.versionId}`),
    [`${rootId}:${rootVersionId}`, `${allowedId}:${allowedVersionId}`],
  );

  const absoluteWithoutAllowedOrigin = extractAssetArtifactsFromText(
    `https://app.example.com/motion-api/assets/${allowedId}/versions/${allowedVersionId}/file`,
  );
  assert.equal(absoluteWithoutAllowedOrigin.length, 0);

  const mapped = mapArtifactsForMessage(
    [],
    `https://evil.example/motion-api/assets/${evilId}/versions/${evilVersionId}/file /motion-api/assets/${rootId}/versions/${rootVersionId}/file`,
    'https://app.example.com',
  );
  assert.deepEqual(mapped.map((art) => `${art.assetId}:${art.versionId}`), [`${rootId}:${rootVersionId}`]);
});

test('extractAssetArtifactsFromText accepts CJK punctuation boundaries and rejects URL/host/path prefixes', () => {
  const cjkColonId = 'asset-cjk-colon-01';
  const cjkColonVersionId = 'ver-cjk-colon-01';
  const cjkParenId = 'asset-cjk-paren-01';
  const cjkParenVersionId = 'ver-cjk-paren-01';
  const markdownId = 'asset-markdown-01';
  const markdownVersionId = 'ver-markdown-01';
  const hostId = 'asset-host-prefix-01';
  const hostVersionId = 'ver-host-prefix-01';
  const protocolHostId = 'asset-protorel-host-01';
  const protocolHostVersionId = 'ver-protorel-host-01';
  const protocolRootId = 'asset-protorel-root-01';
  const protocolRootVersionId = 'ver-protorel-root-01';
  const pathId = 'asset-path-prefix-01';
  const pathVersionId = 'ver-path-prefix-01';
  const schemeId = 'asset-scheme-prefix-01';
  const schemeVersionId = 'ver-scheme-prefix-01';

  const text = [
    `图片：/motion-api/assets/${cjkColonId}/versions/${cjkColonVersionId}/file`,
    `见（/motion-api/assets/${cjkParenId}/versions/${cjkParenVersionId}/file）`,
    `![img](/motion-api/assets/${markdownId}/versions/${markdownVersionId}/file)`,
    `evil.example/motion-api/assets/${hostId}/versions/${hostVersionId}/file`,
    `//evil.example/motion-api/assets/${protocolHostId}/versions/${protocolHostVersionId}/file`,
    `//motion-api/assets/${protocolRootId}/versions/${protocolRootVersionId}/file`,
    `foo/motion-api/assets/${pathId}/versions/${pathVersionId}/file`,
    `file:/motion-api/assets/${schemeId}/versions/${schemeVersionId}/file`,
  ].join('\n');

  const found = extractAssetArtifactsFromText(text, 'https://app.example.com');
  assert.deepEqual(
    found.map((art) => `${art.assetId}:${art.versionId}`),
    [
      `${cjkColonId}:${cjkColonVersionId}`,
      `${cjkParenId}:${cjkParenVersionId}`,
      `${markdownId}:${markdownVersionId}`,
    ],
  );
});

test('mapChatToTurnResult preserves image and media dimensions (width, height, durationSec)', () => {
  const chat = {
    id: 'chat-dims-1',
    title: 'Brand Wallpaper',
    state: 'idle',
    updatedAt: 1_700_000_000_000,
    messages: [
      { id: 'u1', role: 'user', text: 'Make a 16:9 wallpaper', createdAt: 1 },
      { id: 'a1', role: 'assistant', text: 'Done.', createdAt: 2 },
    ],
    artifacts: [
      {
        id: 'asset:a1:v1',
        kind: 'asset-image',
        title: 'OpenDesign brand wallpaper 16:9',
        assetId: 'a1',
        versionId: 'v1',
        mimeType: 'image/png',
        width: 2752,
        height: 1536,
        url: assetMediaUrl('a1', 'v1'),
        downloadUrl: `${assetMediaUrl('a1', 'v1')}?download=1`,
        createdAt: 1,
        updatedAt: 2,
      },
      {
        id: 'asset:a2:v2',
        kind: 'asset-video',
        title: 'Launch teaser',
        assetId: 'a2',
        versionId: 'v2',
        mimeType: 'video/mp4',
        width: 1920,
        height: 1080,
        durationSec: 12.5,
        url: assetMediaUrl('a2', 'v2'),
        createdAt: 1,
        updatedAt: 2,
      },
    ],
    approvals: [],
  } as unknown as SuperAgentChat;

  const result = mapChatToTurnResult(chat);
  assert.equal(result.artifacts[0]?.width, 2752);
  assert.equal(result.artifacts[0]?.height, 1536);
  assert.equal(result.artifacts[1]?.width, 1920);
  assert.equal(result.artifacts[1]?.height, 1080);
  assert.equal(result.artifacts[1]?.durationSec, 12.5);
});
