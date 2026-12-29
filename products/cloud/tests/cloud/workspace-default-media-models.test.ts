import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkspaceDefaultMediaModelsResolver } from '../../src/services/workspace-default-media-models.ts';
import { bindCloudBridgeMediaObserver } from '../../src/services/cloud-media-observer.ts';
import { pilotTurnIdentity } from '../../gateway/cloud/pilot/turn-identity.ts';
import type { MembershipResolution } from '../../src/auth/store.ts';
import type { Model } from '../../shared/gateway.ts';
import type { GatewayBillingSummary, GatewayCallContext } from '../../src/services/model-gateway.ts';

const OWNER = { workspaceId: 'ws-1', userId: 'user-1' };

const PLUS_BILLING: GatewayBillingSummary = {
  plan: 'plus',
  mediaEntitlement: 'included',
  hasBalance: true,
  hasWalletBalance: true,
};

function makeMembership(overrides: {
  defaultModels?: { image?: string; video?: string; audio?: string };
  externalWorkspaceId?: string;
  oidcSub?: string;
} = {}): MembershipResolution {
  return {
    workspace: {
      id: OWNER.workspaceId,
      name: 'Test Workspace',
      slug: 'test-ws',
      externalWorkspaceId: overrides.externalWorkspaceId ?? 'amr-ws-1',
      ownerUserId: OWNER.userId,
      defaultModels: overrides.defaultModels ?? {},
    },
    user: {
      id: OWNER.userId,
      email: 'dev@example.test',
      oidcSub: overrides.oidcSub ?? 'oidc-sub-1',
      appUserId: 'app-user-1',
      displayName: 'Dev User',
      avatarUrl: null,
      planTier: 'pro',
    },
    role: 'owner',
  };
}

function liveEntry(
  modelId: string,
  modality: 'image' | 'video' | 'audio',
  extra: Partial<Model> = {},
): Model {
  return {
    id: `opendesign:${modelId}`,
    provider: 'opendesign',
    modelId,
    label: modelId,
    modality,
    mode: modality === 'image' ? 'text-to-image' : modality === 'video' ? 'text-to-video' : 'text-to-speech',
    source: 'live',
    ...extra,
  };
}

test('resolves entitled workspace defaults, strips opendesign: prefix, and populates gateway call context via AMR identity', async () => {
  const record = makeMembership({
    defaultModels: {
      image: 'opendesign:gpt-image-2.6-sunburst',
      video: 'opendesign:magi-2',
      audio: 'elevenlabs-v3',
    },
  });
  const capturedContexts: GatewayCallContext[] = [];
  let identityCalls = 0;

  const resolver = createWorkspaceDefaultMediaModelsResolver({
    authStore: {
      findWorkspaceById: async id => (id === OWNER.workspaceId ? record.workspace : null),
      findMembership: async (wsId, userId) => (wsId === OWNER.workspaceId && userId === OWNER.userId ? record : null),
    },
    amrIdentity: {
      lookupIdentity: async (sub, opts) => {
        identityCalls += 1;
        assert.equal(sub, 'oidc-sub-1');
        assert.equal(opts?.externalWorkspaceId, 'amr-ws-1');
        return {
          kind: 'ok',
          data: {
            active: true,
            authUserId: 'auth-u-1',
            appUserId: 'app-u-1',
            workspace: {
              workspaceId: 'amr-ws-1',
              workspaceMemberId: 'member-1',
              role: 'owner',
              lifecycleState: 'active',
            },
          },
        } as never;
      },
    },
    gateway: {
      listMediaModels: async ctx => {
        capturedContexts.push(ctx);
        return [
          liveEntry('gpt-image-2.6-sunburst', 'image', { label: 'GPT Image 2.6 Sunburst' }),
          liveEntry('magi-2', 'video', { label: 'Magi-2' }),
          liveEntry('elevenlabs-v3', 'audio', { label: 'ElevenLabs V3' }),
        ];
      },
      getBillingSummary: async () => PLUS_BILLING,
    },
  });

  const first = await resolver(OWNER);
  assert.deepEqual(first, [
    { modality: 'image', modelId: 'gpt-image-2.6-sunburst', label: 'GPT Image 2.6 Sunburst' },
    { modality: 'video', modelId: 'magi-2', label: 'Magi-2' },
    { modality: 'audio', modelId: 'elevenlabs-v3', label: 'ElevenLabs V3' },
  ]);
  assert.equal(capturedContexts.length, 1);
  assert.equal(capturedContexts[0].externalWorkspaceId, 'amr-ws-1');
  assert.equal(capturedContexts[0].amrWorkspaceMemberId, 'member-1');
  assert.equal(capturedContexts[0].amrWorkspaceRole, 'owner');

  // Second call reuses cached identity context
  await resolver(OWNER);
  assert.equal(identityCalls, 1);
});

test('drops live-but-unentitled models on Go/Free downgrade, fails closed on unavailable billing, and allows Free wallet access (OPEND-8683)', async () => {
  const record = makeMembership({
    defaultModels: {
      image: 'opendesign:gpt-image-2.6-sunburst',
    },
  });
  const liveModels = [
    liveEntry('gpt-image-2.6-sunburst', 'image', { label: 'GPT Image 2.6 Sunburst' }),
    liveEntry('nano-banana-3-lite', 'image', { label: 'Nano Banana 3 Lite' }),
  ];

  // Go plan (`not-included`) still receives live flagship in catalog, but flagship is NOT runnable
  const goResolver = createWorkspaceDefaultMediaModelsResolver({
    authStore: {
      findWorkspaceById: async () => record.workspace,
      findMembership: async () => record,
    },
    gateway: {
      listMediaModels: async () => liveModels,
      getBillingSummary: async () => ({
        plan: 'go',
        mediaEntitlement: 'not-included',
        hasBalance: false,
        hasWalletBalance: false,
      }),
    },
  });
  assert.deepEqual(await goResolver(OWNER), []);

  // Unavailable billing fails closed to []
  const outageResolver = createWorkspaceDefaultMediaModelsResolver({
    authStore: {
      findWorkspaceById: async () => record.workspace,
      findMembership: async () => record,
    },
    gateway: {
      listMediaModels: async () => liveModels,
      getBillingSummary: async () => ({
        plan: 'plus',
        mediaEntitlement: 'unknown',
        unavailable: true,
      }),
    },
  });
  assert.deepEqual(await outageResolver(OWNER), []);

  // Free workspace with positive spendable wallet balance unlocks live models (ODC-144)
  const freeWalletResolver = createWorkspaceDefaultMediaModelsResolver({
    authStore: {
      findWorkspaceById: async () => record.workspace,
      findMembership: async () => record,
    },
    gateway: {
      listMediaModels: async () => liveModels,
      getBillingSummary: async () => ({
        plan: 'free',
        mediaEntitlement: 'not-included',
        hasBalance: true,
        hasWalletBalance: true,
      }),
    },
  });
  assert.deepEqual(await freeWalletResolver(OWNER), [
    { modality: 'image', modelId: 'gpt-image-2.6-sunburst', label: 'GPT Image 2.6 Sunburst' },
  ]);
});

test('drops preview-only and wrong-modality defaults with zero fallback', async () => {
  const record = makeMembership({
    defaultModels: {
      image: 'opendesign:gpt-image-2.6-sunburst',
      video: 'opendesign:gpt-image-2.6-flare',
      audio: 'opendesign:elevenlabs-v3',
    },
  });

  const resolver = createWorkspaceDefaultMediaModelsResolver({
    authStore: {
      findWorkspaceById: async () => record.workspace,
      findMembership: async () => record,
    },
    gateway: {
      listMediaModels: async () => [
        liveEntry('gpt-image-2.6-sunburst', 'image', { source: 'builtin' }),
        liveEntry('gpt-image-2.6-flare', 'image'),
      ],
      getBillingSummary: async () => PLUS_BILLING,
    },
  });

  assert.deepEqual(await resolver(OWNER), []);
});

test('fast-paths to [] with zero AMR or membership calls when workspace has no saved defaults', async () => {
  const record = makeMembership({ defaultModels: {} });
  let membershipCalls = 0;
  let gatewayCalls = 0;

  const resolver = createWorkspaceDefaultMediaModelsResolver({
    authStore: {
      findWorkspaceById: async () => record.workspace,
      findMembership: async () => {
        membershipCalls += 1;
        return record;
      },
    },
    gateway: {
      listMediaModels: async () => {
        gatewayCalls += 1;
        return [];
      },
      getBillingSummary: async () => {
        gatewayCalls += 1;
        return PLUS_BILLING;
      },
    },
  });

  assert.deepEqual(await resolver(OWNER), []);
  assert.equal(membershipCalls, 0);
  assert.equal(gatewayCalls, 0);
});

test('fails open to [] on AMR error, shared timeout aborts in-flight calls, and aborted caller signal short-circuits', async () => {
  const record = makeMembership({
    defaultModels: { image: 'opendesign:gpt-image-2.6-sunburst' },
  });

  const throwing = createWorkspaceDefaultMediaModelsResolver({
    authStore: {
      findWorkspaceById: async () => record.workspace,
      findMembership: async () => record,
    },
    gateway: {
      listMediaModels: async () => {
        throw new Error('AMR unavailable');
      },
      getBillingSummary: async () => PLUS_BILLING,
    },
  });
  assert.deepEqual(await throwing(OWNER), []);

  let innerAborted = false;
  const slow = createWorkspaceDefaultMediaModelsResolver({
    timeoutMs: 60,
    authStore: {
      findWorkspaceById: async () => record.workspace,
      findMembership: async () => record,
    },
    gateway: {
      listMediaModels: ctx => new Promise(() => {
        ctx.signal?.addEventListener('abort', () => {
          innerAborted = true;
        });
      }),
      getBillingSummary: async () => PLUS_BILLING,
    },
  });
  assert.deepEqual(await slow(OWNER), []);
  assert.equal(innerAborted, true, 'shared timeout must abort in-flight gateway calls');

  const aborted = new AbortController();
  aborted.abort();
  assert.deepEqual(await throwing(OWNER, { signal: aborted.signal }), []);
});

test('bindCloudBridgeMediaObserver wires workspace default resolution per tenant store directory (ignoring external grant IDs) and clears when disabled', async () => {
  const wsA = '00000000-0000-4000-8000-00000000000a';
  const wsB = '00000000-0000-4000-8000-00000000000b';
  const u1 = '00000000-0000-4000-8000-000000000001';
  const u2 = '00000000-0000-4000-8000-000000000002';
  const recA = makeMembership({ defaultModels: { image: 'opendesign:gpt-image-2.6-sunburst' } });
  recA.workspace.id = wsA;
  const recB = makeMembership({ defaultModels: { image: 'opendesign:seedream-5.5' } });
  recB.workspace.id = wsB;

  bindCloudBridgeMediaObserver({
    enabled: true,
    authStore: {
      findWorkspaceById: async id => (id === wsA ? recA.workspace : id === wsB ? recB.workspace : null),
      findMembership: async wsId => (wsId === wsA ? recA : wsId === wsB ? recB : null),
    },
    gateway: {
      listMediaModels: async () => [
        liveEntry('gpt-image-2.6-sunburst', 'image', { label: 'GPT Image 2.6 Sunburst' }),
        liveEntry('seedream-5.5', 'image', { label: 'Seedream 5.5' }),
      ],
      getBillingSummary: async () => PLUS_BILLING,
    },
  });
  try {
    // Even with a Pilot grant carrying external workspace/actor IDs, workspace defaults resolve by local store owner
    const idA = pilotTurnIdentity(`/data/ws/${wsA}/u/${u1}`, '/data', {
      workspace: 'ext-amr-ws-999',
      actor: 'ext-amr-actor-999',
    } as never);
    const idB = pilotTurnIdentity(`/data/ws/${wsB}/u/${u2}`, '/data');
    assert.ok(idA.resolveWorkspaceDefaultMediaModels);
    assert.ok(idB.resolveWorkspaceDefaultMediaModels);
    assert.deepEqual(await idA.resolveWorkspaceDefaultMediaModels(), [
      { modality: 'image', modelId: 'gpt-image-2.6-sunburst', label: 'GPT Image 2.6 Sunburst' },
    ]);
    assert.deepEqual(await idB.resolveWorkspaceDefaultMediaModels(), [
      { modality: 'image', modelId: 'seedream-5.5', label: 'Seedream 5.5' },
    ]);
  } finally {
    bindCloudBridgeMediaObserver({
      enabled: false,
      authStore: { findMembership: async () => null },
      gateway: {},
    });
  }
  assert.equal(pilotTurnIdentity(`/data/ws/${wsA}/u/${u1}`, '/data').resolveWorkspaceDefaultMediaModels, undefined);
});
