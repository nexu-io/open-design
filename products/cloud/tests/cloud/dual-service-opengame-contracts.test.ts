import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { checkServiceBoundaries } from '../../scripts/check-service-boundaries.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { InMemoryAuthStore } from '../../src/auth/store.ts';
import { createInternalSessionRoutes } from '../../src/routes/internal-session.ts';
import { OpenDesignHttpClient } from '../../src/services/opendesign-http-client.ts';
import { externalOpenDesignConfigured, externalOpenTvConfigured, cloudDesignStudioEnabled } from '../../src/entrypoints/api-origins.ts';

function baseEnv(extra: Record<string, string | undefined> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'test',
    APP_PRODUCT: 'opengame',
    APP_DEPLOYMENT_MODE: 'cloud',
    APP_TRACKING_ENV: 'test',
    AUTH_MODE: 'dev',
    ALLOW_INSECURE_DEV_AUTH: 'true',
    MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://user:pass@127.0.0.1:5432/opengame',
    REDIS_URL: 'redis://127.0.0.1:6379',
    APP_PUBLIC_ORIGIN: 'http://127.0.0.1:4173',
    ...extra,
  };
}

test('parseConfig enforces handshake contract rules for Contract 1 & Contract 2 tokens', () => {
  // Missing paired token throws
  assert.throws(
    () => parseConfig(baseEnv({ OPENDESIGN_INTERNAL_BASE_URL: 'http://127.0.0.1:4174' })),
    /OPENDESIGN_INTERNAL_BASE_URL and OPENDESIGN_SUPERAGENT_SERVICE_TOKEN must be set together/,
  );

  // Reusing the same token between Contract 1 and Contract 2 throws
  assert.throws(
    () => parseConfig(baseEnv({
      OPENGAME_SESSION_RESOLVE_TOKEN: 'shared_secret_token_0123456789ab',
      OPENDESIGN_INTERNAL_BASE_URL: 'http://127.0.0.1:4174',
      OPENDESIGN_SUPERAGENT_SERVICE_TOKEN: 'shared_secret_token_0123456789ab',
    })),
    /must be independent credentials/,
  );

  // Distinct strong tokens succeed and enable externalOpenDesignConfigured
  const cfg = parseConfig(baseEnv({
    OPENGAME_SESSION_RESOLVE_TOKEN: 'contract1_session_token_0123456789',
    OPENDESIGN_INTERNAL_BASE_URL: 'http://127.0.0.1:4174',
    OPENDESIGN_SUPERAGENT_SERVICE_TOKEN: 'contract2_superagent_token_9876543',
  }));
  assert.equal(externalOpenDesignConfigured(cfg), true);
  assert.equal(cloudDesignStudioEnabled(cfg, false), true);
});

test('OpenTV stays disabled without both service settings', () => {
  assert.equal(externalOpenTvConfigured({}), false);
  assert.equal(externalOpenTvConfigured({ OPENTV_INTERNAL_BASE_URL: 'https://tv.example.test' }), false);
  assert.equal(externalOpenTvConfigured({ OPENTV_SUPERAGENT_SERVICE_TOKEN: 'test-tv-service-token' }), false);
});

test('parseConfig enforces OpenTV Contract 2 pairing, min length, and token independence', () => {
  assert.throws(
    () => parseConfig(baseEnv({ OPENTV_INTERNAL_BASE_URL: 'http://127.0.0.1:4175' })),
    /OPENTV_INTERNAL_BASE_URL and OPENTV_SUPERAGENT_SERVICE_TOKEN must be set together/,
  );

  assert.throws(
    () => parseConfig(baseEnv({ OPENTV_SUPERAGENT_SERVICE_TOKEN: 'test-opentv-contract2-token-0000' })),
    /OPENTV_INTERNAL_BASE_URL and OPENTV_SUPERAGENT_SERVICE_TOKEN must be set together/,
  );

  assert.throws(
    () => parseConfig(baseEnv({
      OPENTV_INTERNAL_BASE_URL: 'http://127.0.0.1:4175',
      OPENTV_SUPERAGENT_SERVICE_TOKEN: 'too-short',
    })),
    /OPENTV_SUPERAGENT_SERVICE_TOKEN/,
  );

  assert.throws(
    () => parseConfig(baseEnv({
      OPENGAME_SESSION_RESOLVE_TOKEN: 'test-shared-contract-token-0000',
      OPENTV_INTERNAL_BASE_URL: 'http://127.0.0.1:4175',
      OPENTV_SUPERAGENT_SERVICE_TOKEN: 'test-shared-contract-token-0000',
    })),
    /OPENGAME_SESSION_RESOLVE_TOKEN and OPENTV_SUPERAGENT_SERVICE_TOKEN must be independent credentials/,
  );

  assert.throws(
    () => parseConfig(baseEnv({
      OPENDESIGN_INTERNAL_BASE_URL: 'http://127.0.0.1:4174',
      OPENDESIGN_SUPERAGENT_SERVICE_TOKEN: 'test-shared-superagent-token-0000',
      OPENTV_INTERNAL_BASE_URL: 'http://127.0.0.1:4175',
      OPENTV_SUPERAGENT_SERVICE_TOKEN: 'test-shared-superagent-token-0000',
    })),
    /OPENDESIGN_SUPERAGENT_SERVICE_TOKEN and OPENTV_SUPERAGENT_SERVICE_TOKEN must be independent credentials/,
  );

  const cfg = parseConfig(baseEnv({
    OPENGAME_SESSION_RESOLVE_TOKEN: 'test-contract1-resolve-token-0000',
    OPENDESIGN_INTERNAL_BASE_URL: 'http://127.0.0.1:4174',
    OPENDESIGN_SUPERAGENT_SERVICE_TOKEN: 'test-opendesign-superagent-0000',
    OPENTV_INTERNAL_BASE_URL: 'http://127.0.0.1:4175',
    OPENTV_SUPERAGENT_SERVICE_TOKEN: 'test-opentv-superagent-token-0000',
  }));
  assert.equal(externalOpenTvConfigured(cfg), true);
  assert.equal(cfg.OPENTV_INTERNAL_BASE_URL, 'http://127.0.0.1:4175');
  assert.equal(cfg.OPENTV_SUPERAGENT_SERVICE_TOKEN, 'test-opentv-superagent-token-0000');
});

test('Contract 1 internal session routes enforce token auth and resolve/switch canonical workspaces', async () => {
  const token = randomUUID();
  const cfg = parseConfig(baseEnv({ OPENGAME_SESSION_RESOLVE_TOKEN: token }));

  let updatedWorkspaceId: string | null = null;
  let activeInternalWorkspace = '00000000-0000-4000-8000-000000000001';
  const workspaces = [
    {
      id: '00000000-0000-4000-8000-000000000001',
      slug: 'personal',
      name: 'Personal',
      role: 'owner' as const,
      externalWorkspaceId: 'ws_canon_personal',
      workspaceType: 'personal' as const,
    },
    {
      id: '00000000-0000-4000-8000-000000000099',
      slug: 'team-alpha',
      name: 'Team Alpha',
      role: 'editor' as const,
      externalWorkspaceId: 'ws_canon_team',
      workspaceType: 'team' as const,
    },
  ];

  const fakeStore = {
    ensureDevTenant: async () => ({
      user: {
        id: '00000000-0000-4000-8000-000000000002',
        oidcSub: 'dev-sub',
        appUserId: 'app_canon_user',
        email: 'dev@example.com',
        displayName: 'Dev User',
        avatarUrl: null,
        planTier: 'pro',
      },
      workspace: {
        id: activeInternalWorkspace,
        slug: 'personal',
        externalWorkspaceId: activeInternalWorkspace === workspaces[1]!.id ? 'ws_canon_team' : 'ws_canon_personal',
        workspaceType: 'personal',
        name: 'Personal',
        ownerUserId: '00000000-0000-4000-8000-000000000002',
        defaultModels: {},
      },
      role: 'owner' as const,
    }),
    findUserById: async () => ({
      id: '00000000-0000-4000-8000-000000000002',
      oidcSub: 'dev-sub',
      appUserId: 'app_canon_user',
      email: 'dev@example.com',
      displayName: 'Dev User',
      avatarUrl: null,
      planTier: 'pro',
    }),
    listUserWorkspaces: async () => workspaces,
    updateSessionWorkspace: async (_sid: string, wsId: string) => {
      updatedWorkspaceId = wsId;
      activeInternalWorkspace = wsId;
      return true;
    },
  };

  const routes = createInternalSessionRoutes({
    config: cfg,
    db: {} as never,
    store: fakeStore as never,
  });

  // Missing token -> 401
  const unauth = await routes.request('/api/internal/session/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(unauth.status, 401);

  // Valid token -> resolves canonical workspace IDs
  const resolved = await routes.request('/api/internal/session/resolve', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-internal-service-token': token,
    },
    body: JSON.stringify({}),
  });
  assert.equal(resolved.status, 200);
  const body = (await resolved.json()) as {
    authenticated: boolean;
    activeWorkspaceId: string;
    user: { appUserId: string };
    workspaces: Array<{ workspaceId: string }>;
  };
  assert.equal(body.authenticated, true);
  assert.equal(body.activeWorkspaceId, 'ws_canon_personal');
  assert.equal(body.user.appUserId, 'app_canon_user');
  assert.deepEqual(body.workspaces.map(w => w.workspaceId), ['ws_canon_personal', 'ws_canon_team']);

  // Workspace switch accepts canonical ID and returns canonical ID
  const switched = await routes.request('/api/internal/session/workspace', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-internal-service-token': token,
    },
    body: JSON.stringify({ workspaceId: 'ws_canon_team' }),
  });
  assert.equal(switched.status, 200);
  assert.deepEqual(await switched.json(), { ok: true, activeWorkspaceId: 'ws_canon_team' });
  assert.equal(updatedWorkspaceId, null); // dev-session has no persistent DB cookie row
});

test('Contract 2 OpenDesignHttpClient communicates over HTTP and maps revision conflicts', async () => {
  const token = randomUUID();
  const receivedTokens: string[] = [];

  const mockOpenDesign = createServer(async (req, res) => {
    receivedTokens.push(String(req.headers['x-internal-service-token'] ?? ''));
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
    const send = (status: number, data: object) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };

    if (req.url === '/api/internal/design/projects/create') {
      return send(200, {
        project: { ...body.project, shelfProjectId: 'shelf_remote_1' },
        revision: '1',
        versionId: 'ver_1',
      });
    }
    if (req.url === '/api/internal/design/projects/list') {
      return send(200, {
        projects: [
          {
            id: 'proj_team',
            title: 'Team Deck',
            scenario: 'deck',
            entry: 'index.html',
            createdAt: 1000,
            updatedAt: 2000,
            templateId: null,
            designSystemId: null,
            trashedAt: null,
            shelfProjectId: 'shelf_team',
            visibility: 'team',
            writable: true,
            ownerAppUserId: 'app_owner_1',
            ownerMemberId: 'mem_owner_1',
            isOwner: true,
          },
          {
            id: 'proj_private',
            title: 'Private Draft',
            scenario: 'prototype',
            entry: 'index.html',
            createdAt: 1000,
            updatedAt: 1500,
            templateId: null,
            designSystemId: null,
            trashedAt: null,
            shelfProjectId: 'shelf_private',
            visibility: 'private',
            writable: true,
            ownerAppUserId: 'app_owner_1',
            ownerMemberId: 'mem_owner_1',
            isOwner: true,
          },
        ],
      });
    }
    if (req.url === '/api/internal/design/projects/visibility') {
      return send(200, {
        project: {
          id: body.projectId,
          title: 'Team Deck',
          scenario: 'deck',
          entry: 'index.html',
          createdAt: 1000,
          updatedAt: 2500,
          templateId: null,
          designSystemId: null,
          trashedAt: null,
          shelfProjectId: 'shelf_team',
          visibility: body.visibility,
          writable: true,
          ownerAppUserId: 'app_owner_1',
          ownerMemberId: 'mem_owner_1',
          isOwner: true,
        },
      });
    }
    if (req.url === '/api/internal/design/projects/comments/sync') {
      return send(409, { error: { code: 'REVISION_CONFLICT', message: 'Stale comment' } });
    }
    if (req.url === '/api/internal/design/projects/commit') {
      if (body.basis === 'stale') {
        return send(409, { code: 'REVISION_CONFLICT', message: 'Stale revision' });
      }
      return send(200, {
        revision: '2',
        files: [{ path: 'index.html', size: 10, sha256: 'abc', mime: 'text/html' }],
      });
    }
    return send(404, { code: 'NOT_FOUND' });
  });

  await new Promise<void>(resolve => mockOpenDesign.listen(0, '127.0.0.1', () => resolve()));
  const addr = mockOpenDesign.address() as AddressInfo;

  try {
    const client = new OpenDesignHttpClient({
      baseUrl: `http://127.0.0.1:${addr.port}`,
      serviceToken: token,
      authStore: {
        findMembership: async () => null,
        findUsersByAppUserIds: async () => [
          {
            id: 'u_1',
            oidcSub: 'sub_1',
            appUserId: 'app_owner_1',
            email: 'alice@example.com',
            displayName: 'Alice Designer',
            avatarUrl: 'https://cdn.example.com/alice.png',
            planTier: 'team',
          },
        ],
      },
    });
    const stores = client.createStoresForOwner({ workspaceId: 'ws_1', userId: 'u_1' });
    const created = await stores.files.create(
      {
        id: 'proj_1',
        title: 'Test',
        scenario: 'prototype',
        entry: 'index.html',
        designSystemId: null,
        templateId: null,
        source: 'blank',
        createdAt: Date.now(),
        updatedAt: Date.now(),
        trashedAt: null,
      },
      new Map([['index.html', Buffer.from('<h1>hi</h1>')]]),
    );
    assert.equal(created.shelfProjectId, 'shelf_remote_1');

    const listed = await stores.records.list();
    assert.deepEqual(
      listed.map(item => ({
        id: item.id,
        visibility: item.visibility,
        ownerName: item.ownerName,
        ownerAvatarUrl: item.ownerAvatarUrl,
        isOwner: item.isOwner,
      })),
      [
        {
          id: 'proj_team',
          visibility: 'team',
          ownerName: 'Alice Designer',
          ownerAvatarUrl: 'https://cdn.example.com/alice.png',
          isOwner: true,
        },
        {
          id: 'proj_private',
          visibility: 'private',
          ownerName: 'Alice Designer',
          ownerAvatarUrl: 'https://cdn.example.com/alice.png',
          isOwner: true,
        },
      ],
    );

    const toggled = await stores.records.updateVisibility?.('proj_team', 'private');
    assert.equal(toggled?.visibility, 'private');
    assert.equal(toggled?.ownerName, 'Alice Designer');
    assert.equal(toggled?.isOwner, true);

    // Stale commit maps 409 REVISION_CONFLICT -> VERSION_CONFLICT
    await assert.rejects(
      () => stores.files.commit(
        {
          id: 'proj_1',
          title: 'Test',
          scenario: 'prototype',
          entry: 'index.html',
          designSystemId: null,
          templateId: null,
          source: 'blank',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          trashedAt: null,
        },
        { basis: 'stale', puts: new Map(), deletes: [], requestKey: 'req_1' },
      ),
      (err: Error & { code?: string; status?: number }) => err.code === 'VERSION_CONFLICT' && err.status === 409,
    );

    await assert.rejects(
      () => stores.records.setComments('proj_1', [], { kind: 'update', id: 'note', text: 'Stale' }),
      (err: Error & { code?: string; status?: number }) => err.code === 'COMMENT_CONFLICT' && err.status === 409,
    );
    assert.ok(receivedTokens.every(t => t === token));
  } finally {
    await new Promise<void>(resolve => mockOpenDesign.close(() => resolve()));
  }
});

test('checkServiceBoundaries rejects deliberate cross-service import violations', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'boundary-test-'));
  try {
    await mkdir(path.join(scratch, 'src'), { recursive: true });
    await mkdir(path.join(scratch, 'services/opendesign-api/src'), { recursive: true });
    await mkdir(path.join(scratch, 'packages/opendesign-studio/src'), { recursive: true });
    await mkdir(path.join(scratch, 'packages/opendesign-contracts/src'), { recursive: true });

    await writeFile(
      path.join(scratch, 'src/illegal.ts'),
      "import { createApp } from '../services/opendesign-api/src/app.js';\nexport { createApp };\n",
    );
    await writeFile(
      path.join(scratch, 'packages/opendesign-studio/src/illegal.ts'),
      "import { useI18n } from '../../../studio/src/i18n/I18n';\nexport { useI18n };\n",
    );
    await writeFile(
      path.join(scratch, 'packages/opendesign-contracts/src/illegal.ts'),
      'export const runtimeValue = 42;\n',
    );

    await assert.rejects(
      () => checkServiceBoundaries(scratch),
      /Service boundary hard gate failed \(3 violation\(s\)\)/,
    );
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test('review delivery sends only a freshly authorized actor and the saved version over Contract 2', async () => {
  const store = new InMemoryAuthStore();
  const { user, workspace } = store.seedWorkspace({ role: 'editor', oidcSub: 'subject' });
  user.appUserId = 'app';
  workspace.externalWorkspaceId = 'team';
  const owner = { workspaceId: workspace.id, userId: user.id };
  let revoked = false;
  const sent: unknown[] = [];
  const client = new OpenDesignHttpClient({
    baseUrl: 'https://internal.test', serviceToken: 'fixture', authMode: 'oidc', authStore: store,
    amrIdentity: {
      lookupIdentity: async (_subject, options) => {
        assert.equal(options?.externalWorkspaceId, 'team');
        assert.equal(options?.bypassCache, true);
        if (revoked) return { kind: 'workspace_not_found' };
        return { kind: 'ok', data: {
          active: true, status: 'active', authUserId: 'subject', appUserId: 'app',
          email: null, name: null, image: null,
          workspace: { workspaceId: 'team', workspaceName: 'Team', workspaceType: 'team',
            workspaceMemberId: 'member', role: 'member', lifecycleState: 'active', effectiveWriteAccess: 'writable' },
        } };
      },
    },
    fetcher: async (url, init) => {
      assert.equal(String(url), 'https://internal.test/api/internal/design/projects/comments/review');
      sent.push(JSON.parse(String(init?.body)));
      return Response.json({ ok: true });
    },
  });
  const { records } = client.createStoresForOwner(owner);
  const note = { id: 'note', body: 'Edit title' };
  await records.reviewSavedComments!('project', 'version', [note, note]);
  revoked = true;
  await records.reviewSavedComments!('project', 'version', [note]);
  assert.deepEqual(sent, [{
    actor: { workspaceId: 'team', workspaceMemberId: 'member', appUserId: 'app',
      userId: user.id, workspaceType: 'team', effectiveWriteAccess: 'writable' },
    projectId: 'project', versionId: 'version', comments: [note],
  }]);
});
