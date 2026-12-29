import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import {
  HOST_SESSION_RESOLVE_PATH,
  INTERNAL_SERVICE_TOKEN_HEADER,
} from '../packages/opentv-contracts/index.ts';
import { createCloudBridge } from '../gateway/cloud-bridge.ts';
import {
  attachedTvProjectIds,
  preparePilotAttachments,
  type PilotAttachmentSources,
} from '../gateway/cloud/pilot/attachments.ts';
import { enabledCloudPilotStudios, isCloudTvStudioEnabled } from '../gateway/cloud/pilot/sessions.ts';
import { buildPilotInput } from '../gateway/cloud/pilot/input.ts';
import { parseTvCanvasArtifactUrl } from '../shared/tv-studio-host.ts';
import { RuntimeEnv } from '../shared/runtime-env.ts';
import { parseConfig } from '../src/infra/config.ts';
import { createInternalSessionRoutes } from '../src/routes/internal-session.ts';
import type { AuthStore, PatRecord } from '../src/auth/store.ts';

const PUBLIC_ORIGIN = 'https://app.example.test';
const WORKSPACE_A = '00000000-0000-4000-8000-00000000000a';
const USER_1 = '00000000-0000-4000-8000-000000000001';

describe('Cloud TV Evaluation Contract (Capabilities, PAT Session Resolve, TV Attachments)', () => {
  it('advertises tv studio and tvArchiveImport in /cloud-api/super-agent/capabilities iff OpenTV Contract 2 env is configured', async () => {
    const offEnv = new RuntimeEnv({});
    assert.equal(isCloudTvStudioEnabled(offEnv), false);
    assert.deepEqual(enabledCloudPilotStudios(offEnv), ['game', 'design', 'motion']);

    const onEnv = new RuntimeEnv({
      OPENTV_INTERNAL_BASE_URL: 'http://opentv-api.internal:3210',
      OPENTV_SUPERAGENT_SERVICE_TOKEN: 'svc-tok-123',
    });
    assert.equal(isCloudTvStudioEnabled(onEnv), true);
    assert.deepEqual(enabledCloudPilotStudios(onEnv), ['game', 'design', 'motion', 'tv']);

    const dir = await mkdtemp(path.join(tmpdir(), 'og-tv-eval-caps-'));
    const prevBase = process.env.OPENTV_INTERNAL_BASE_URL;
    const prevTok = process.env.OPENTV_SUPERAGENT_SERVICE_TOKEN;
    try {
      delete process.env.OPENTV_INTERNAL_BASE_URL;
      delete process.env.OPENTV_SUPERAGENT_SERVICE_TOKEN;
      const bridge = await createCloudBridge({ dataDir: path.join(dir, 'cloud'), publicOrigin: PUBLIC_ORIGIN });
      const server = createServer((req, res) => {
        bridge.handleRequest(req, res, { workspaceId: WORKSPACE_A, userId: USER_1 }).catch(err => {
          res.writeHead(500).end(String(err));
        });
      });
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      try {
        const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        const offResp = await fetch(`${base}/cloud-api/super-agent/capabilities`, {
          headers: { origin: PUBLIC_ORIGIN },
        });
        assert.equal(offResp.status, 200);
        const offCaps = (await offResp.json()) as { studios: string[]; features: Record<string, boolean> };
        assert.deepEqual(offCaps.studios, ['game', 'design', 'motion']);
        assert.equal(offCaps.features.tvArchiveImport, false);

        process.env.OPENTV_INTERNAL_BASE_URL = 'http://opentv-api.internal:3210';
        process.env.OPENTV_SUPERAGENT_SERVICE_TOKEN = 'svc-tok-123';
        const onResp = await fetch(`${base}/cloud-api/super-agent/capabilities`, {
          headers: { origin: PUBLIC_ORIGIN },
        });
        assert.equal(onResp.status, 200);
        const onCaps = (await onResp.json()) as { studios: string[]; features: Record<string, boolean> };
        assert.deepEqual(onCaps.studios, ['game', 'design', 'motion', 'tv']);
        assert.equal(onCaps.features.tvArchiveImport, true);
      } finally {
        await new Promise<void>(resolve => server.close(() => resolve()));
      }
    } finally {
      if (prevBase === undefined) delete process.env.OPENTV_INTERNAL_BASE_URL;
      else process.env.OPENTV_INTERNAL_BASE_URL = prevBase;
      if (prevTok === undefined) delete process.env.OPENTV_SUPERAGENT_SERVICE_TOKEN;
      else process.env.OPENTV_SUPERAGENT_SERVICE_TOKEN = prevTok;
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('Contract 1 internal session routes verify PATs with strict workspace isolation and write-scope parity', async () => {
    const rwToken = `om_pat_deadbeef_${'a'.repeat(36)}`;
    const roToken = `om_pat_cafebabe_${'b'.repeat(36)}`;
    const rwHash = createHash('sha256').update(rwToken).digest('hex');
    const roHash = createHash('sha256').update(roToken).digest('hex');

    const patRows = new Map<string, PatRecord>([
      [rwHash, {
        id: 'pat-rw-1',
        workspaceId: WORKSPACE_A,
        userId: USER_1,
        name: 'Eval RW',
        tokenPrefix: rwToken.slice(0, 14),
        tokenHash: rwHash,
        scopes: ['projects:read', 'projects:write', 'media:generate'],
        expiresAt: null,
        lastUsedAt: null,
        revokedAt: null,
        createdAt: new Date(),
      }],
      [roHash, {
        id: 'pat-ro-2',
        workspaceId: WORKSPACE_A,
        userId: USER_1,
        name: 'Eval RO',
        tokenPrefix: roToken.slice(0, 14),
        tokenHash: roHash,
        scopes: ['projects:read'],
        expiresAt: null,
        lastUsedAt: null,
        revokedAt: null,
        createdAt: new Date(),
      }],
    ]);

    const fakeAuthStore = {
      async findActivePatByHash(hash: string) {
        return patRows.get(hash) ?? null;
      },
      async findMembership(workspaceId: string, userId: string) {
        if (workspaceId !== WORKSPACE_A || userId !== USER_1) return null;
        return {
          role: 'editor',
          workspace: { id: WORKSPACE_A, externalWorkspaceId: 'ext-ws-a', slug: 'ws-a', name: 'WS A' },
          user: { id: USER_1, oidcSub: 'oidc-u1', appUserId: 'app-u1', email: 'eval@test', displayName: 'Eval', avatarUrl: null },
        };
      },
      async touchPat() {},
      async listUserWorkspaces() {
        throw new Error('listUserWorkspaces must NOT be called for workspace-scoped PATs');
      },
    } as unknown as AuthStore;

    const resolveToken = 'test-pat-resolve-token-0000';
    const cfg = parseConfig({
      NODE_ENV: 'test',
      APP_PRODUCT: 'opengame',
      APP_DEPLOYMENT_MODE: 'cloud',
      APP_TRACKING_ENV: 'test',
      AUTH_MODE: 'oidc',
      OIDC_ISSUER: 'https://auth.example.test',
      OIDC_CLIENT_ID: 'client-test',
      SESSION_SECRET: 'test-session-secret-0000000000000000',
      MODEL_GATEWAY_MODE: 'mock',
      DATABASE_URL: 'postgres://user:pass@127.0.0.1:5432/opengame',
      REDIS_URL: 'redis://127.0.0.1:6379',
      APP_PUBLIC_ORIGIN: PUBLIC_ORIGIN,
      OPENGAME_SESSION_RESOLVE_TOKEN: resolveToken,
    });
    const app = createInternalSessionRoutes({
      config: cfg,
      db: {} as never,
      store: fakeAuthStore,
    });

    // 1. RW PAT resolves active workspace with effectiveWriteAccess='writable' and stable pat sessionId
    const rwRes = await app.request(`http://internal.test${HOST_SESSION_RESOLVE_PATH}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [INTERNAL_SERVICE_TOKEN_HEADER]: resolveToken,
        authorization: `Bearer ${rwToken}`,
      },
      body: JSON.stringify({ workspaceId: 'ext-ws-a' }),
    });
    assert.equal(rwRes.status, 200);
    const rwBody = (await rwRes.json()) as {
      authenticated: boolean;
      activeWorkspaceId: string;
      sessionId: string;
      workspaces: Array<{ workspaceId: string; effectiveWriteAccess: 'writable' | 'read_only' }>;
    };
    assert.equal(rwBody.authenticated, true);
    assert.equal(rwBody.activeWorkspaceId, 'ext-ws-a');
    assert.equal(rwBody.sessionId, 'pat:pat-rw-1');
    assert.equal(rwBody.workspaces.find(w => w.workspaceId === 'ext-ws-a')?.effectiveWriteAccess, 'writable');

    // 2. Read-only PAT resolves with effectiveWriteAccess='read_only' (never elevates editor role past PAT scopes)
    const roRes = await app.request(`http://internal.test${HOST_SESSION_RESOLVE_PATH}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [INTERNAL_SERVICE_TOKEN_HEADER]: resolveToken,
        authorization: `Bearer ${roToken}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(roRes.status, 200);
    const roBody = (await roRes.json()) as {
      workspaces: Array<{ workspaceId: string; effectiveWriteAccess: 'writable' | 'read_only' }>;
    };
    assert.equal(roBody.workspaces[0]?.effectiveWriteAccess, 'read_only');

    // 3. Cross-workspace PAT request is rejected with 403
    const crossRes = await app.request(`http://internal.test${HOST_SESSION_RESOLVE_PATH}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [INTERNAL_SERVICE_TOKEN_HEADER]: resolveToken,
        authorization: `Bearer ${rwToken}`,
      },
      body: JSON.stringify({ workspaceId: 'ws-unauthorized' }),
    });
    assert.equal(crossRes.status, 403);
  });

  it('resolves tv-project attachments into cloud turn context and parses TV canvas artifact URLs', async () => {
    const sources: PilotAttachmentSources = {
      upload: async () => null,
      screenshot: async () => null,
      hasGame: async () => false,
      copyToGame: async () => null,
    };

    const prepared = await preparePilotAttachments(
      [{ kind: 'tv-project', id: 'tv-proj-123', title: 'Neon Rain' }],
      sources,
    );
    assert.ok(prepared);
    const handed = await prepared.handOver({ showImages: false });
    assert.ok(handed.text.includes('"type": "tv-project"'));
    assert.ok(handed.text.includes('"studio": "tv"'));
    assert.ok(handed.text.includes('"projectId": "tv-proj-123"'));
    assert.deepEqual(
      attachedTvProjectIds([
        { kind: 'tv-project', id: 'tv-proj-123', title: 'Neon Rain' },
        { kind: 'tv-project', id: '../bad', title: 'Invalid' },
      ]),
      ['tv-proj-123'],
    );

    const secondaryTarget = parseTvCanvasArtifactUrl('/opentv-app/projects/tv-proj-123/canvas/canvas-2?cloud=1&embed=studio');
    assert.deepEqual(secondaryTarget, { projectId: 'tv-proj-123', canvasId: 'canvas-2' });
    const promptWithCanvas = buildPilotInput({
      text: 'Tighten shot 2 lighting',
      tvCanvas: { projectId: secondaryTarget!.projectId, canvasId: secondaryTarget!.canvasId },
    });
    assert.ok(promptWithCanvas.includes('<opendesign_tv_canvas>'));
    assert.ok(promptWithCanvas.includes('TV project=tv-proj-123 canvas=canvas-2'));
    assert.equal(parseTvCanvasArtifactUrl('https://example.com/other'), null);
  });
});
