import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Server } from 'node:http';
import test, { type TestContext } from 'node:test';
import { createApp } from '../src/app.js';
import { createProbes } from '../src/health.js';
import { createRuntimeAuthorizer, isInternalApiRequest } from '../src/runtime.js';
import type { DesignProjectRecord, DesignVersionRecord, TransactionalDb } from '../src/db/types.js';
import type { authRoutes } from '../src/auth/routes.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

async function listen(t: TestContext, server: Server) {
  server.listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  return 'http://127.0.0.1:' + address.port;
}

const projectRow: DesignProjectRecord = {
  project_id: 'proj-1',
  workspace_id: 'ws-team',
  owner_app_user_id: 'user-owner',
  owner_member_id: 'member-owner',
  visibility: 'team',
  project_mode: 'editable',
  title: 'Landing Page',
  description: '',
  template_id: 'saas-landing',
  entry_path: 'index.html',
  shelf_project_id: 'shelf-secret-999',
  shelf_scope_path: '/ws-team/proj-1',
  head_revision: '4',
  current_version_id: 'ver-4',
  source_archive_key: null,
  forked_from_project_id: null,
  forked_from_workspace_id: null,
  forked_from_revision: null,
  created_at: new Date('2026-01-01T00:00:00.000Z'),
  updated_at: new Date('2026-01-02T00:00:00.000Z'),
  deleted_at: null,
};

const privateRow: DesignProjectRecord = {
  ...projectRow,
  project_id: 'proj-private',
  visibility: 'private',
  shelf_project_id: 'shelf-private-777',
};

const archivedRow: DesignProjectRecord = {
  ...projectRow,
  project_id: 'proj-archived',
  project_mode: 'archived',
  shelf_project_id: 'shelf-archived-555',
};

const versionRow: DesignVersionRecord = {
  version_id: 'ver-4',
  project_id: 'proj-1',
  shelf_revision: '4',
  files_manifest: [{ path: 'index.html', contentType: 'text/html', blobSha256: 'abc', sizeBytes: 12 }],
  source: 'manual',
  created_by_app_user_id: 'user-owner',
  created_by_member_id: 'member-owner',
  restored_from_version_id: null,
  request_id: 'req-init',
  summary: '',
  label: '',
  created_at: new Date('2026-01-02T00:00:00.000Z'),
};

function memoryDb(rows: DesignProjectRecord[]): TransactionalDb {
  const byId = new Map(rows.map(row => [`${row.workspace_id}:${row.project_id}`, row]));
  const query: TransactionalDb['query'] = async (sql, params = []) => {
    if (sql.includes('FROM design_projects')) {
      const row = byId.get(`${params[0]}:${params[1]}`);
      return { rows: (row ? [row] : []) as never[], rowCount: row ? 1 : 0 };
    }
    if (sql.includes('FROM design_project_versions')) {
      return { rows: [versionRow] as never[], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };
  return { query, withTransaction: async fn => fn({ query }) };
}

test('shelf-binding returns Shelf identity and rw/ro access only for verified internal S2S callers', async t => {
  const env = { OPENDESIGN_INTERNAL_API_TOKEN: 'internal-s2s-secret-token-32bytes' };
  const db = memoryDb([projectRow, privateRow, archivedRow]);
  const shelf = createMemoryShelf();
  const server = createApp(
    undefined,
    createProbes({}),
    {
      db,
      shelf,
      bindAuthorize: createRuntimeAuthorizer(env),
      isInternalCaller: req => isInternalApiRequest(env, req),
    },
    undefined,
  );
  const base = await listen(t, server);

  const s2sHeaders = (role: string, userId = 'user-owner', memberId = 'member-owner') => ({
    'x-internal-api-token': env.OPENDESIGN_INTERNAL_API_TOKEN,
    'x-od-user-id': userId,
    'x-od-workspace-id': 'ws-team',
    'x-od-workspace-role': role,
    'x-od-workspace-member-id': memberId,
  });

  // Editable project + project owner with write access -> rw access with shelfProjectId.
  const rwRes = await fetch(`${base}/api/design/projects/proj-1/shelf-binding`, {
    headers: s2sHeaders('owner', 'user-owner', 'member-owner'),
  });
  assert.equal(rwRes.status, 200);
  const rwBody = await rwRes.json() as Record<string, unknown>;
  assert.equal(rwBody.projectId, 'proj-1');
  assert.equal(rwBody.shelfProjectId, 'shelf-secret-999');
  assert.equal(rwBody.shelfScopePath, '/ws-team/proj-1');
  assert.equal(rwBody.headRevision, '4');
  assert.equal(rwBody.access, 'rw');

  // Non-owner team collaborator -> ro access (must fork to write).
  const collabRes = await fetch(`${base}/api/design/projects/proj-1/shelf-binding`, {
    headers: s2sHeaders('editor', 'user-editor', 'member-editor'),
  });
  assert.equal(collabRes.status, 200);
  assert.equal((await collabRes.json() as Record<string, unknown>).access, 'ro');

  // Mismatched app user ID claiming owner member ID -> ro access (owner_app_user_id must match).
  const mismatchOwnerRes = await fetch(`${base}/api/design/projects/proj-1/shelf-binding`, {
    headers: s2sHeaders('owner', 'user-spoof', 'member-owner'),
  });
  assert.equal(mismatchOwnerRes.status, 200);
  assert.equal((await mismatchOwnerRes.json() as Record<string, unknown>).access, 'ro');

  // Viewer -> ro access.
  const roRes = await fetch(`${base}/api/design/projects/proj-1/shelf-binding`, {
    headers: s2sHeaders('viewer', 'user-owner', 'member-owner'),
  });
  assert.equal(roRes.status, 200);
  assert.equal((await roRes.json() as Record<string, unknown>).access, 'ro');

  // Archived project -> ro access even for owner.
  const archivedRes = await fetch(`${base}/api/design/projects/proj-archived/shelf-binding`, {
    headers: s2sHeaders('owner'),
  });
  assert.equal(archivedRes.status, 200);
  const archivedBody = await archivedRes.json() as Record<string, unknown>;
  assert.equal(archivedBody.shelfProjectId, 'shelf-archived-555');
  assert.equal(archivedBody.access, 'ro');

  // Private project belonging to another member -> 404 (no existence or shelfProjectId leak).
  const privateDenied = await fetch(`${base}/api/design/projects/proj-private/shelf-binding`, {
    headers: s2sHeaders('editor', 'user-other', 'member-other'),
  });
  assert.equal(privateDenied.status, 404);
  assert.equal((await privateDenied.text()).includes('shelf-private-777'), false);

  // Regular GET /api/design/projects/:id still withholds shelfProjectId.
  const detailRes = await fetch(`${base}/api/design/projects/proj-1`, {
    headers: s2sHeaders('owner'),
  });
  assert.equal(detailRes.status, 200);
  const detailBody = await detailRes.json() as Record<string, unknown>;
  assert.equal('shelfProjectId' in detailBody, false);
  assert.equal('shelf_project_id' in detailBody, false);

  // Rejects cookie-bearing (including empty Cookie), browser/proxy/gateway headers, wrong token, path traversal, and POST with 404.
  for (const [path, method, headers] of [
    ['/api/design/projects/proj-1/shelf-binding', 'GET', { ...s2sHeaders('owner'), cookie: 'od_session=abc' }],
    ['/api/design/projects/proj-1/shelf-binding', 'GET', { ...s2sHeaders('owner'), cookie: '' }],
    ['/api/design/projects/proj-1/shelf-binding', 'GET', { ...s2sHeaders('owner'), origin: 'https://evil.example' }],
    ['/api/design/projects/proj-1/shelf-binding', 'GET', { ...s2sHeaders('owner'), referer: 'https://evil.example/' }],
    ['/api/design/projects/proj-1/shelf-binding', 'GET', { ...s2sHeaders('owner'), 'sec-fetch-site': 'same-origin' }],
    ['/api/design/projects/proj-1/shelf-binding', 'GET', { ...s2sHeaders('owner'), 'sec-fetch-dest': 'empty' }],
    ['/api/design/projects/proj-1/shelf-binding', 'GET', { ...s2sHeaders('owner'), 'x-forwarded-for': '1.2.3.4' }],
    ['/api/design/projects/proj-1/shelf-binding', 'GET', { ...s2sHeaders('owner'), 'x-od-design-assertion': 'v1.fake' }],
    ['/api/design/projects/proj-1/shelf-binding', 'GET', { ...s2sHeaders('owner'), 'x-internal-api-token': 'wrong-token' }],
    ['/api/design/projects/proj-1/shelf-binding', 'GET', { 'x-od-workspace-id': 'ws-team' }],
    ['/api/design/projects/x/../proj-1/shelf-binding', 'GET', { 'x-od-workspace-id': 'ws-team' }],
    ['/api/design/projects/proj-1/shelf-binding', 'POST', s2sHeaders('owner')],
  ] as const) {
    const blocked = await fetch(`${base}${path}`, { method, headers });
    assert.equal(blocked.status, 404, `Expected 404 for ${method} ${path} ${JSON.stringify(Object.keys(headers))}`);
  }
});

test('shelf-binding always returns 404 when a browser session lookup is active', async t => {
  const env = { OPENDESIGN_INTERNAL_API_TOKEN: 'internal-s2s-secret-token-32bytes' };
  const db = memoryDb([projectRow]);
  const shelf = createMemoryShelf();
  const fakeAuth = {
    browserWorkspace: async () => async () => ({
      authUserId: 'auth-1',
      appUserId: 'user-owner',
      workspace: {
        workspaceId: 'ws-team',
        workspaceMemberId: 'member-owner',
        workspaceType: 'team' as const,
        role: 'owner' as const,
      },
    }),
    requireSession: async () => { throw new Error('unused'); },
    handle: async () => undefined,
    close: async () => undefined,
  } as unknown as ReturnType<typeof authRoutes>;
  const server = createApp(
    undefined,
    createProbes({}),
    {
      db,
      shelf,
      bindAuthorize: createRuntimeAuthorizer(env),
      isInternalCaller: req => isInternalApiRequest(env, req),
    },
    fakeAuth,
  );
  const base = await listen(t, server);

  const res = await fetch(`${base}/api/design/projects/proj-1/shelf-binding`, {
    headers: {
      'x-internal-api-token': env.OPENDESIGN_INTERNAL_API_TOKEN,
      'x-od-user-id': 'user-owner',
      'x-od-workspace-id': 'ws-team',
      'x-od-workspace-role': 'owner',
      'x-od-workspace-member-id': 'member-owner',
    },
  });
  assert.equal(res.status, 404);
});
