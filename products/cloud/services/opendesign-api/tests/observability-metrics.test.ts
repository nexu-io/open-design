import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request as httpRequest, type IncomingMessage } from 'node:http';
import { test, type TestContext } from 'node:test';
import { createApp } from '../src/app.js';
import { DesignAccessError } from '../src/auth/design-authorize.js';
import { createProjectAccess } from '../src/auth/project-access.js';
import { bindDesignTool } from '../src/auth/tools.js';
import type { DesignAuthContext } from '../src/contracts/auth.js';
import { CloudError } from '../src/contracts/errors.js';
import { ExternalMcpError } from '../src/contracts/external-mcp.js';
import type { Queryable, QueryResultRow, TransactionalDb } from '../src/db/types.js';
import { handleProjectExport } from '../src/export/http.js';
import { createSuperAgentInternalHandler } from '../src/internal/superagent-http.js';
import { createCloudObservability, normalizeHttpRoute } from '../src/observability/lens.js';
import {
  classifyDesignExportError,
  classifyProjectSaveError,
  classifyVersionRegisterError,
  DRAFT_LOSS_REASONS,
  SHARE_STOP_SURFACES,
} from '../src/observability/metrics.js';
import { handlePublicShareApiRequest, handlePublicShareRequest, managePublication } from '../src/share/http.js';
import { createShareAuthService } from '../src/share-auth/service.js';
import { ShelfError } from '../src/shelf/client.js';
import { commitSnapshot } from '../src/write/agent-snapshot.js';
import { handleWriteRequest } from '../src/write/http.js';
import { closeMcpIncident, type FrozenRestore } from '../src/write/mcp-reconciliation.js';
import { createMcpRequests } from '../src/write/mcp-requests.js';
import { createSqlitePgDb } from './helpers/design-db.js';
import { createMockAuthorizeDesign } from './helpers/fake-auth.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

const OWNER: DesignAuthContext = {
  workspaceId: 'ws-metrics',
  workspaceMemberId: 'member-metrics',
  appUserId: 'user-metrics',
  effectiveWriteAccess: 'writable',
  role: 'owner',
  workspaceType: 'team',
  membershipVersion: null,
};

async function metricValue(
  obs: ReturnType<typeof createCloudObservability>,
  name: string,
  labels: Record<string, string>,
): Promise<number> {
  const rendered = await obs.renderMetrics();
  const pairs = Object.entries(labels).map(([k, v]) => `${k}="${v}"`);
  for (const line of rendered.body.split('\n')) {
    if (!line.startsWith(`${name}{`)) continue;
    if (pairs.every(pair => line.includes(pair))) {
      const value = Number(line.slice(line.lastIndexOf(' ') + 1));
      return Number.isFinite(value) ? value : 0;
    }
  }
  return 0;
}

async function seedProject(t: TestContext, projectId = 'proj-metrics') {
  const db = createSqlitePgDb(t);
  const shelf = createMemoryShelf();
  const created = await shelf.createProject({
    title: 'Metrics Test',
    requestId: `init-${projectId}`,
    scopePath: 'team',
    files: [
      { path: 'index.html', data: '<!doctype html><h1>Hello</h1>' },
      { path: 'assets/app.js', data: 'console.log(1);' },
    ],
  });
  const manifest = await shelf.listFiles(created);
  await db.query(
    `INSERT INTO design_projects (project_id, workspace_id, owner_app_user_id, owner_member_id,
      title, visibility, shelf_project_id, shelf_scope_path, head_revision, current_version_id)
     VALUES ($1,$2,$3,$4,$5,'team',$6,'team',1,'ver-1')`,
    [projectId, OWNER.workspaceId, OWNER.appUserId, OWNER.workspaceMemberId, 'Metrics Test', created.projectId],
  );
  await db.query(
    `INSERT INTO design_project_versions (version_id, project_id, shelf_revision, source,
      created_by_app_user_id, created_by_member_id, files_manifest)
     VALUES ('ver-1',$1,1,'init',$2,$3,$4)`,
    [projectId, OWNER.appUserId, OWNER.workspaceMemberId, JSON.stringify(manifest.files)],
  );
  return { db, shelf, projectId, shelfProjectId: created.projectId };
}

test('OPEND-8246: single-event P0 counters pre-initialize zero baseline series immediately on startup', async () => {
  const obs = createCloudObservability({ NODE_ENV: 'test' }, { accessLogs: false });
  const rendered = await obs.renderMetrics();

  for (const reason of DRAFT_LOSS_REASONS) {
    assert.match(
      rendered.body,
      new RegExp(`opendesign_cloud_api_draft_loss_confirmed_total\\{reason="${reason}",stability_module="work_load"\\} 0`),
    );
  }
  for (const surface of SHARE_STOP_SURFACES) {
    for (const statusCode of ['200', 'other']) {
      assert.match(
        rendered.body,
        new RegExp(
          `opendesign_cloud_api_share_stop_enforcement_total\\{surface="${surface}",outcome="leaked",status_code="${statusCode}",stability_module="export_share"\\} 0`,
        ),
      );
    }
    for (const statusCode of ['404', '410']) {
      assert.match(
        rendered.body,
        new RegExp(
          `opendesign_cloud_api_share_stop_enforcement_total\\{surface="${surface}",outcome="enforced",status_code="${statusCode}",stability_module="export_share"\\} 0`,
        ),
      );
    }
  }
});

test('OPEND-8246: registers backend metrics on /metrics, enforces bounded enum labels, and normalizes internal routes', async () => {
  const obs = createCloudObservability({ NODE_ENV: 'test' }, { accessLogs: false });

  obs.metrics.recordDraftLossConfirmed('unrecognized_reason_xyz');
  obs.metrics.recordProjectSave({
    operation: 'unknown_op',
    outcome: 'weird_outcome',
    failureCode: 'free_text_error_123',
  });
  obs.metrics.recordVersionRegister({
    source: 'random_source',
    outcome: 'bogus_outcome',
    failureCode: 'raw_pg_msg',
  });
  obs.metrics.recordDesignExport({
    format: 'mp4_motion',
    outcome: 'weird',
    failureCode: 'stack_trace_leak',
  });
  obs.metrics.recordPublicShareAccess({
    surface: 'unknown_surface',
    outcome: 'weird',
    failureCode: 'raw_err',
  });
  const leaked = obs.metrics.recordShareStopEnforcement({
    surface: 'unknown_surface',
    statusCode: 502,
  });
  assert.equal(leaked, 'leaked');

  const rendered = await obs.renderMetrics();
  for (const name of [
    'opendesign_cloud_api_draft_loss_confirmed_total',
    'opendesign_cloud_api_project_save_total',
    'opendesign_cloud_api_version_register_total',
    'opendesign_cloud_api_design_export_total',
    'opendesign_cloud_api_public_share_access_total',
    'opendesign_cloud_api_share_stop_enforcement_total',
  ]) {
    assert.match(rendered.body, new RegExp(`# TYPE ${name} counter`));
  }

  // Unknown enum labels must collapse to 'other' and never leak raw input text.
  assert.doesNotMatch(rendered.body, /unrecognized_reason_xyz|free_text_error_123|raw_pg_msg|mp4_motion|stack_trace_leak/);
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_draft_loss_confirmed_total', {
      reason: 'other',
      stability_module: 'work_load',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_project_save_total', {
      operation: 'other',
      outcome: 'other',
      failure_code: 'other',
      stability_module: 'work_load',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_share_stop_enforcement_total', {
      surface: 'other',
      outcome: 'leaked',
      status_code: 'other',
      stability_module: 'export_share',
    }),
    1,
  );

  // Internal Design API routes are bounded in normalizeHttpRoute.
  assert.equal(normalizeHttpRoute('/api/internal/design/projects/save'), '/api/internal/design/projects/save');
  assert.equal(normalizeHttpRoute('/api/internal/design/projects/versions/add'), '/api/internal/design/projects/versions/add');
  assert.equal(normalizeHttpRoute('/api/internal/design/custom/user-123'), '/api/internal/design/:unmatched');

  // HTTP 501 errors are excluded by all classifiers.
  const notImplemented = new CloudError('SERVICE_UNAVAILABLE', 'Unlaunched', { status: 501 });
  assert.equal(classifyProjectSaveError(notImplemented), null);
  assert.equal(classifyVersionRegisterError(notImplemented), null);
  assert.equal(classifyDesignExportError(notImplemented), null);
});

test('OPEND-8246: project save and version registration outcomes are tracked and strictly separated from confirmed draft loss', async t => {
  const { db, shelf, projectId } = await seedProject(t);
  const obs = createCloudObservability({ NODE_ENV: 'test' }, { accessLogs: false });
  const authorize = createMockAuthorizeDesign(OWNER);
  const deps = { db, shelf, authorize, metrics: obs.metrics };

  const post = (suffix: string, body: Record<string, unknown>) =>
    handleWriteRequest(
      deps,
      new Request(`http://localhost/api/design/projects/${projectId}/${suffix}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workspaceId: OWNER.workspaceId, ...body }),
      }),
    );

  // 1. Successful manual snapshot save -> project_save success + version_register registered
  const saveOk = await post('snapshot', {
    requestId: 'req-save-1',
    expectedRevision: '1',
    source: 'manual',
    puts: [{ path: 'index.html', content: '<h1>v2</h1>' }],
  });
  assert.equal(saveOk.status, 200);

  // 2. Idempotent replay of the same requestId -> project_save success + version_register idempotent_replay
  const replay = await post('snapshot', {
    requestId: 'req-save-1',
    expectedRevision: '1',
    source: 'manual',
    puts: [{ path: 'index.html', content: '<h1>v2</h1>' }],
  });
  assert.equal(replay.status, 200);

  // 3. Revision conflict -> project_save client_error/revision_conflict + version_register conflict/revision_conflict
  const conflictRes = await post('snapshot', {
    requestId: 'req-save-conflict',
    expectedRevision: '1',
    source: 'visual',
    puts: [{ path: 'index.html', content: '<h1>stale</h1>' }],
  });
  assert.equal(conflictRes.status, 409);

  // 4. Shelf unavailable during snapshot -> project_save failed/shelf_unavailable + version_register failed/shelf_unavailable
  const origCommit = shelf.commit.bind(shelf);
  shelf.commit = async () => {
    throw new ShelfError(503, 'unavailable', 'shelf_down');
  };
  const shelfFail = await post('snapshot', {
    requestId: 'req-save-shelf-fail',
    expectedRevision: '2',
    source: 'manual',
    puts: [{ path: 'index.html', content: '<h1>down</h1>' }],
  });
  assert.equal(shelfFail.status, 503);
  shelf.commit = origCommit;

  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_project_save_total', {
      operation: 'snapshot',
      outcome: 'success',
      failure_code: 'none',
      stability_module: 'work_load',
    }),
    2,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_project_save_total', {
      operation: 'snapshot',
      outcome: 'client_error',
      failure_code: 'revision_conflict',
      stability_module: 'work_load',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_project_save_total', {
      operation: 'snapshot',
      outcome: 'failed',
      failure_code: 'shelf_unavailable',
      stability_module: 'work_load',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_version_register_total', {
      source: 'manual',
      outcome: 'registered',
      failure_code: 'none',
      stability_module: 'work_load',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_version_register_total', {
      source: 'manual',
      outcome: 'idempotent_replay',
      failure_code: 'none',
      stability_module: 'work_load',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_version_register_total', {
      source: 'visual',
      outcome: 'conflict',
      failure_code: 'revision_conflict',
      stability_module: 'work_load',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_version_register_total', {
      source: 'manual',
      outcome: 'failed',
      failure_code: 'shelf_unavailable',
      stability_module: 'work_load',
    }),
    1,
  );

  // Normal save failures and conflicts MUST NOT trigger confirmed draft loss (P0).
  for (const reason of DRAFT_LOSS_REASONS) {
    assert.equal(
      await metricValue(obs, 'opendesign_cloud_api_draft_loss_confirmed_total', {
        reason,
        stability_module: 'work_load',
      }),
      0,
    );
  }
});

test('OPEND-8246: version registration does not double-count when transaction COMMIT fails', async t => {
  const { db: baseDb, shelf, projectId } = await seedProject(t, 'proj-commit-fail');
  const obs = createCloudObservability({ NODE_ENV: 'test' }, { accessLogs: false });
  const failingCommitDb: TransactionalDb = {
    query: baseDb.query.bind(baseDb),
    async withTransaction(fn) {
      await baseDb.withTransaction(fn);
      throw Object.assign(new Error('serialization_failure'), { code: '40001' });
    },
  };
  const res = await handleWriteRequest(
    { db: failingCommitDb, shelf, authorize: createMockAuthorizeDesign(OWNER), metrics: obs.metrics },
    new Request(`http://localhost/api/design/projects/${projectId}/snapshot`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        workspaceId: OWNER.workspaceId,
        requestId: 'req-commit-fail-1',
        expectedRevision: '1',
        source: 'manual',
        puts: [{ path: 'index.html', content: '<h1>commit-fail</h1>' }],
      }),
    }),
  ).catch(() => null);
  assert.equal(res, null);
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_version_register_total', {
      source: 'manual',
      outcome: 'registered',
      failure_code: 'none',
      stability_module: 'work_load',
    }),
    0,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_version_register_total', {
      source: 'manual',
      outcome: 'failed',
      failure_code: 'db_error',
      stability_module: 'work_load',
    }),
    1,
  );
});

test('OPEND-8246: confirmed draft loss fires on MCP reconciliation/lost_authority anomalies', async t => {
  const { db, projectId } = await seedProject(t, 'proj-mcp-loss');
  const obs = createCloudObservability({ NODE_ENV: 'test' }, { accessLogs: false });
  const requests = createMcpRequests(db, obs.metrics);

  const binding = {
    source: 'mcp' as const,
    credentialKind: 'mcp' as const,
    tool: 'design_write_entry' as const,
    action: 'project.write' as const,
    credentialId: 'cred-1',
    credentialRevision: '1',
    authUserId: 'auth-1',
    appUserId: OWNER.appUserId,
    workspaceId: OWNER.workspaceId,
    workspaceMemberId: OWNER.workspaceMemberId,
    projectId,
  };

  // Claim a lease and fail with committed + FORBIDDEN (lost_authority).
  const claim = await requests.claim(binding, {
    requestId: '11111111-1111-4111-8111-111111111111',
    expectedRevision: '1',
    path: 'index.html',
    content: '<h1>orphan</h1>',
  });
  assert.equal(claim.state, 'acquired');
  await requests.fail(claim.lease, {
    code: 'FORBIDDEN',
    outcome: 'committed',
    shelfRevision: '2',
  });

  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_draft_loss_confirmed_total', {
      reason: 'lost_authority',
      stability_module: 'work_load',
    }),
    1,
  );

  // Verify reconciliation_required and quarantined reasons are also emitted cleanly.
  obs.metrics.recordDraftLossConfirmed('reconciliation_required');
  obs.metrics.recordDraftLossConfirmed('quarantined');
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_draft_loss_confirmed_total', {
      reason: 'reconciliation_required',
      stability_module: 'work_load',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_draft_loss_confirmed_total', {
      reason: 'quarantined',
      stability_module: 'work_load',
    }),
    1,
  );
});

test('OPEND-8246: confirmed draft loss is recorded post-COMMIT and does not double-count on COMMIT failure', async t => {
  // 1. Direct requests.fail COMMIT failure must not increment before COMMIT (tx rolls back).
  {
    const { db: baseDb, projectId } = await seedProject(t, 'proj-mcp-fail-commit-err');
    const obs = createCloudObservability({ NODE_ENV: 'test' }, { accessLogs: false });
    let failNextCommit = false;
    const controlledDb: TransactionalDb = {
      query: baseDb.query.bind(baseDb),
      withTransaction(fn) {
        return baseDb.withTransaction(async tx => {
          const result = await fn(tx);
          if (failNextCommit) {
            failNextCommit = false;
            throw Object.assign(new Error('serialization_failure'), { code: '40001' });
          }
          return result;
        });
      },
    };
    const requests = createMcpRequests(controlledDb, obs.metrics);
    const binding = {
      source: 'mcp' as const,
      credentialKind: 'mcp' as const,
      tool: 'design_write_entry' as const,
      action: 'project.write' as const,
      credentialId: 'cred-commit-fail',
      credentialRevision: '1',
      authUserId: 'auth-1',
      appUserId: OWNER.appUserId,
      workspaceId: OWNER.workspaceId,
      workspaceMemberId: OWNER.workspaceMemberId,
      projectId,
    };

    const claim = await requests.claim(binding, {
      requestId: '22222222-2222-4222-8222-222222222222',
      expectedRevision: '1',
      path: 'index.html',
      content: '<h1>orphan-commit-fail</h1>',
    });
    assert.equal(claim.state, 'acquired');

    failNextCommit = true;
    await assert.rejects(
      () => requests.fail(claim.lease, { code: 'FORBIDDEN', outcome: 'committed', shelfRevision: '2' }),
      /serialization_failure/,
    );
    const afterRollback = await baseDb.query<{ state: string }>(
      'SELECT state FROM design_mcp_requests WHERE project_id = $1 AND request_id = $2',
      [projectId, '22222222-2222-4222-8222-222222222222'],
    );
    assert.equal(afterRollback.rows[0]?.state, 'acquired');
    assert.equal(
      await metricValue(obs, 'opendesign_cloud_api_draft_loss_confirmed_total', {
        reason: 'lost_authority',
        stability_module: 'work_load',
      }),
      0,
    );
    assert.equal(
      await metricValue(obs, 'opendesign_cloud_api_draft_loss_confirmed_total', {
        reason: 'reconciliation_required',
        stability_module: 'work_load',
      }),
      0,
    );

    // Retry succeeds and commits -> increments once.
    await requests.fail(claim.lease, { code: 'FORBIDDEN', outcome: 'committed', shelfRevision: '2' });
    assert.equal(
      await metricValue(obs, 'opendesign_cloud_api_draft_loss_confirmed_total', {
        reason: 'lost_authority',
        stability_module: 'work_load',
      }),
      1,
    );
  }

  // 2. commitSnapshot catching a requests.fail COMMIT failure must record reconciliation_required once (not twice).
  {
    const { db: baseDb, shelf, projectId } = await seedProject(t, 'proj-mcp-snapshot-commit-err');
    const obs = createCloudObservability({ NODE_ENV: 'test' }, { accessLogs: false });
    let failRequestsCommit = false;
    const requestsDb: TransactionalDb = {
      query: baseDb.query.bind(baseDb),
      withTransaction(fn) {
        return baseDb.withTransaction(async tx => {
          const result = await fn(tx);
          if (failRequestsCommit) {
            failRequestsCommit = false;
            throw Object.assign(new Error('serialization_failure'), { code: '40001' });
          }
          return result;
        });
      },
    };
    const requests = createMcpRequests(requestsDb, obs.metrics);
    const binding = {
      source: 'mcp' as const,
      credentialKind: 'mcp' as const,
      tool: 'design_write_entry' as const,
      action: 'project.write' as const,
      credentialId: 'cred-snap-fail',
      credentialRevision: '1',
      authUserId: 'auth-1',
      appUserId: OWNER.appUserId,
      workspaceId: OWNER.workspaceId,
      workspaceMemberId: OWNER.workspaceMemberId,
      projectId,
    };

    await assert.rejects(
      () => commitSnapshot(
        {
          db: baseDb,
          shelf: {
            listFiles: shelf.listFiles.bind(shelf),
            async commitEntry({ projectId: physical, requestId, baseRevision, path, content, beforePost }) {
              await beforePost();
              return shelf.commit({
                projectId: physical,
                requestId,
                baseRevision,
                puts: [{ path, data: Buffer.from(content, 'utf8') }],
              });
            },
          },
          bindTool: (actor, resolveCredential) => bindDesignTool({
            resolveCredential,
            resources: createProjectAccess(baseDb),
            transactionResources: tx => createProjectAccess(tx),
            authority: {
              async membership() {
                return {
                  workspaceId: OWNER.workspaceId,
                  workspaceType: OWNER.workspaceType,
                  role: OWNER.role,
                  appUserId: OWNER.appUserId,
                  workspaceMemberId: OWNER.workspaceMemberId,
                  membershipVersion: null,
                  effectiveWriteAccess: 'writable',
                };
              },
              async preflight() {
                assert.fail('unexpected billing preflight');
              },
            },
          }, actor),
          credentials: {
            async resolveCredential() {
              return {
                ...binding,
                allows: req => 'projectId' in req && req.projectId === binding.projectId,
                allowsTool: (source, name) => source === 'mcp' && name === binding.tool,
              };
            },
            async lockForPublication() {
              // Trigger lost-authority failure after Shelf commit, and force requests.fail COMMIT to fail.
              failRequestsCommit = true;
              throw new DesignAccessError('FORBIDDEN', 'Credential revoked');
            },
          },
          requests,
          metrics: obs.metrics,
          async recordSuccess() {
            assert.fail('unexpected recordSuccess');
          },
        },
        binding,
        {
          requestId: '33333333-3333-4333-8333-333333333333',
          expectedRevision: '1',
          path: 'index.html',
          content: '<h1>double-count-guard</h1>',
        },
      ),
      error => error instanceof ExternalMcpError && error.failure.error.code === 'RECONCILIATION_REQUIRED',
    );

    assert.equal(
      await metricValue(obs, 'opendesign_cloud_api_draft_loss_confirmed_total', {
        reason: 'lost_authority',
        stability_module: 'work_load',
      }),
      0,
    );
    assert.equal(
      await metricValue(obs, 'opendesign_cloud_api_draft_loss_confirmed_total', {
        reason: 'reconciliation_required',
        stability_module: 'work_load',
      }),
      1,
    );
  }

  // 3. closeMcpIncident COMMIT failure must not increment quarantined; succeeding commits once and retry stays idempotent.
  {
    const obs = createCloudObservability({ NODE_ENV: 'test' }, { accessLogs: false });
    const shelf = createMemoryShelf();
    const projectId = 'proj-mcp-close-commit-err';
    const requestId = '44444444-4444-4444-8444-444444444444';
    const requestKey = `mcp-v1-${createHash('sha256').update(JSON.stringify(['v1', projectId, requestId])).digest('hex')}`;
    const entryContent = '<h1>orphan</h1>';
    const entrySha256 = createHash('sha256').update(entryContent).digest('hex');

    const created = await shelf.createProject({
      title: 'Close Metrics Test',
      requestId: 'init-close-metrics',
      scopePath: 'team',
      files: [{ path: 'index.html', data: '<!doctype html><h1>Base</h1>' }],
    });
    const baseManifest = (await shelf.listFiles({ projectId: created.projectId, revision: '1', recursive: true })).files;
    // Revision 2: orphan MCP write; Revision 3: maintenance restore back to baseline.
    await shelf.commit({
      projectId: created.projectId,
      requestId: requestKey,
      baseRevision: '1',
      puts: [{ path: 'index.html', data: Buffer.from(entryContent, 'utf8') }],
    });
    await shelf.commit({
      projectId: created.projectId,
      requestId: 'mcp-v1-restore-op-1',
      baseRevision: '2',
      puts: [{ path: 'index.html', data: Buffer.from('<!doctype html><h1>Base</h1>', 'utf8') }],
    });

    let persistedState: 'committed' | 'quarantined' = 'committed';
    let failNextCommit = true;
    const closeDb: TransactionalDb = {
      async query<R extends QueryResultRow>() {
        return { rows: [] as R[], rowCount: 0 };
      },
      async withTransaction(fn) {
        let stagedState = persistedState;
        const tx: Queryable = {
          async query<R extends QueryResultRow>(sql: string) {
            if (sql.startsWith('SET LOCAL lock_timeout')) return { rows: [] as R[], rowCount: null };
            if (sql.includes('FROM design_projects')) {
              return {
                rows: [{
                  project_id: projectId,
                  workspace_id: OWNER.workspaceId,
                  owner_app_user_id: OWNER.appUserId,
                  owner_member_id: OWNER.workspaceMemberId,
                  shelf_project_id: created.projectId,
                  entry_path: 'index.html',
                  head_revision: '3',
                  current_version_id: 'ver-3',
                  deleted_at: null,
                  project_mode: 'editable',
                }] as unknown as R[],
                rowCount: 1,
              };
            }
            if (sql.includes('SELECT * FROM design_mcp_requests')) {
              return {
                rows: [{
                  project_id: projectId,
                  request_key: requestKey,
                  request_id: requestId,
                  workspace_id: OWNER.workspaceId,
                  app_user_id: OWNER.appUserId,
                  workspace_member_id: OWNER.workspaceMemberId,
                  shelf_project_id: created.projectId,
                  entry_path: 'index.html',
                  entry_sha256: entrySha256,
                  expected_revision: '1',
                  base_version_id: 'ver-1',
                  design_version_id: 'ver-1',
                  design_revision: '1',
                  shelf_revision: '2',
                  failure_code: 'FORBIDDEN',
                  generation: '1',
                  state: stagedState,
                }] as unknown as R[],
                rowCount: 1,
              };
            }
            if (sql.includes('SELECT b.files_manifest')) {
              return {
                rows: [{ files_manifest: baseManifest, restored: baseManifest }] as unknown as R[],
                rowCount: 1,
              };
            }
            if (sql.includes("UPDATE design_mcp_requests SET state='quarantined'")) {
              if (stagedState !== 'committed') return { rows: [] as R[], rowCount: 0 };
              stagedState = 'quarantined';
              return { rows: [] as R[], rowCount: 1 };
            }
            throw new Error(`Unexpected SQL in closeMcpIncident test: ${sql}`);
          },
        };
        const outcome = await fn(tx);
        if (failNextCommit) {
          failNextCommit = false;
          throw Object.assign(new Error('serialization_failure'), { code: '40001' });
        }
        persistedState = stagedState;
        return outcome;
      },
    };

    const proof: FrozenRestore = {
      operationId: 'mcp-v1-restore-op-1',
      shelfProjectId: created.projectId,
      requestKey,
      generation: '1',
      baseRevision: '1',
      orphanRevision: '2',
      restoredRevision: '3',
      entrySha256,
      frozen: true,
      orphanIsolated: true,
      replayDisabled: true,
    };
    const incident = { projectId, requestId, generation: '1' };

    await assert.rejects(
      () => closeMcpIncident(closeDb, shelf, incident, async () => proof, obs.metrics),
      /serialization_failure/,
    );
    assert.equal(persistedState, 'committed');
    assert.equal(
      await metricValue(obs, 'opendesign_cloud_api_draft_loss_confirmed_total', {
        reason: 'quarantined',
        stability_module: 'work_load',
      }),
      0,
    );

    assert.equal(await closeMcpIncident(closeDb, shelf, incident, async () => proof, obs.metrics), 'closed');
    assert.equal(
      await metricValue(obs, 'opendesign_cloud_api_draft_loss_confirmed_total', {
        reason: 'quarantined',
        stability_module: 'work_load',
      }),
      1,
    );

    // Retry after closure returns already_closed without re-incrementing.
    assert.equal(await closeMcpIncident(closeDb, shelf, incident, async () => proof, obs.metrics), 'already_closed');
    assert.equal(
      await metricValue(obs, 'opendesign_cloud_api_draft_loss_confirmed_total', {
        reason: 'quarantined',
        stability_module: 'work_load',
      }),
      1,
    );
  }
});

test('export tracking counts delivery outcomes independently of the HTTP response', { timeout: 5000 }, async t => {
  const obs = createCloudObservability({ NODE_ENV: 'test' }, { accessLogs: false });
  const name = 'opendesign_cloud_api_tracking_v2_events_total';
  const baseline = await obs.renderMetrics();
  for (const outcome of ['sent', 'skipped', 'failed']) {
    assert.ok(baseline.body.includes(`${name}{event_name="export_finished",outcome="${outcome}"} 0\n`));
  }
  const { db, shelf, projectId } = await seedProject(t);
  const deps: Parameters<typeof handleProjectExport>[2] = {
    workspaceId: OWNER.workspaceId, authorizeDesign: createMockAuthorizeDesign(OWNER),
    db, shelf, metrics: obs.metrics, trackExport: () => 'sent',
  };
  const server = createServer((req, res) => handleProjectExport(req, res, deps));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const url = `http://127.0.0.1:${addr.port}/api/design/projects/${projectId}/export?format=html`;
  const verifyExport = async () => {
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /<h1>Hello<\/h1>/);
  };
  await verifyExport();
  deps.trackExport = () => 'skipped';
  await verifyExport();
  deps.trackExport = () => 'invalid';
  await verifyExport();
  deps.trackExport = () => { throw new Error('load failed'); };
  await verifyExport();
  deps.trackExport = async () => { throw new Error('network failure'); };
  await verifyExport();
  for (const [outcome, count] of Object.entries({ sent: 1, skipped: 1, failed: 3 })) {
    assert.equal(await metricValue(obs, name, { event_name: 'export_finished', outcome }), count);
  }

  obs.metrics.recordTrackingV2Event({ eventName: 'unbounded-event', outcome: 'unbounded-outcome' } as never);
  const rendered = await obs.renderMetrics();
  assert.doesNotMatch(rendered.body, /unbounded-/);
  assert.ok(rendered.body.includes(`${name}{event_name="other",outcome="failed"} 1\n`));
  const brokenMetric = t.mock.method(obs.metrics, 'recordTrackingV2Event', () => { throw new Error('metric failed'); });
  deps.trackExport = () => 'sent';
  await verifyExport();
  assert.equal(brokenMetric.mock.callCount(), 1);
});

test('OPEND-8246: design export records HTML/ZIP success, mid-stream ZIP stream_error, and client_aborted', async t => {
  const obs = createCloudObservability({ NODE_ENV: 'test' }, { accessLogs: false });
  const shelf = createMemoryShelf();
  const created = await shelf.createProject({
    title: 'Export Metrics',
    requestId: 'init-export',
    scopePath: 'team',
    files: [
      { path: 'index.html', data: '<!doctype html><p>ok</p>' },
      { path: 'z-big.bin', data: Buffer.alloc(64 * 1024, 65) },
    ],
  });
  const db: Queryable = {
    async query<R extends QueryResultRow>(sql: string) {
      if (sql.includes('FROM design_projects')) {
        return {
          rows: [{
            project_id: 'design-exp',
            workspace_id: OWNER.workspaceId,
            owner_member_id: OWNER.workspaceMemberId,
            title: 'Export Metrics',
            visibility: 'team',
            project_mode: 'editable',
            head_revision: '1',
            shelf_project_id: created.projectId,
            entry_path: 'index.html',
            deleted_at: null,
          }] as unknown as R[],
          rowCount: 1,
        };
      }
      return { rows: [] as R[], rowCount: 0 };
    },
  };

  let mode: 'ok' | 'mid_stream_error' | 'hang_for_abort' = 'ok';
  const origReadStream = shelf.readFileStream.bind(shelf);
  shelf.readFileStream = async input => {
    if (mode === 'mid_stream_error' && input.path === 'z-big.bin') {
      return {
        status: 'ok',
        revision: input.revision ?? '1',
        etag: '"mid-stream-error"',
        stream: new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.error(new Error('disk read interrupted'));
          },
        }),
      };
    }
    if (mode === 'hang_for_abort' && input.path === 'z-big.bin') {
      return {
        status: 'ok',
        revision: input.revision ?? '1',
        etag: '"hang-for-abort"',
        stream: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3, 4]));
            input.signal?.addEventListener('abort', () => controller.error(new Error('aborted')));
          },
        }),
      };
    }
    return origReadStream(input);
  };

  const server = createServer(async (req, res) => {
    if (!await handleProjectExport(req, res, {
      workspaceId: OWNER.workspaceId,
      authorizeDesign: createMockAuthorizeDesign(OWNER),
      db,
      shelf,
      metrics: obs.metrics,
    })) {
      res.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const base = `http://127.0.0.1:${addr.port}/api/design/projects/design-exp/export`;

  // HTML + ZIP success
  assert.equal((await fetch(`${base}?format=html`)).status, 200);
  assert.equal((await fetch(`${base}?format=zip`)).status, 200);

  // Mid-stream ZIP failure after headersSent
  mode = 'mid_stream_error';
  await assert.rejects(async () => {
    const res = await fetch(`${base}?format=zip`);
    await res.arrayBuffer();
  });

  // Client abort mid-ZIP
  mode = 'hang_for_abort';
  const ac = new AbortController();
  const abortedReq = fetch(`${base}?format=zip`, { signal: ac.signal }).then(r => r.arrayBuffer());
  setTimeout(() => ac.abort(), 30);
  await assert.rejects(abortedReq);
  await new Promise(resolve => setTimeout(resolve, 40));

  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_design_export_total', {
      format: 'html',
      outcome: 'success',
      failure_code: 'none',
      stability_module: 'export_share',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_design_export_total', {
      format: 'zip',
      outcome: 'success',
      failure_code: 'none',
      stability_module: 'export_share',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_design_export_total', {
      format: 'zip',
      outcome: 'failed',
      failure_code: 'stream_error',
      stability_module: 'export_share',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_design_export_total', {
      format: 'zip',
      outcome: 'aborted',
      failure_code: 'client_aborted',
      stability_module: 'export_share',
    }),
    1,
  );
});

test('OPEND-8246: public share access and stopped publication enforcement (410/404 enforced vs 200 leaked guard)', async t => {
  const { db, shelf, projectId } = await seedProject(t, 'proj-share-metrics');
  const obs = createCloudObservability({ NODE_ENV: 'test' }, { accessLogs: false });
  const origins = { previewPublicOrigin: 'https://preview.example', appPublicOrigin: 'https://app.example' };
  const pubDeps = {
    ...origins,
    db,
    shelf,
    authorizeDesign: createMockAuthorizeDesign(OWNER),
    metrics: obs.metrics,
  };

  const published = await managePublication(pubDeps, {
    projectId,
    workspaceId: OWNER.workspaceId,
    action: 'publish',
    requestId: 'pub-1',
  });
  assert(published);
  const token = published.publicToken;

  const shareAuth = createShareAuthService({
    db,
    config: {
      shellOrigin: 'https://share.example',
      authorKeySecret: 'a'.repeat(32),
    },
  });

  const server = createServer(async (req, res) => {
    if (req.url?.startsWith('/api/design/shares/')) {
      await handlePublicShareApiRequest(req, res, {
        db,
        shareAuth,
        previewPublicOrigin: origins.previewPublicOrigin,
        shareShellOrigin: 'https://share.example',
        metrics: obs.metrics,
      });
      return;
    }
    await handlePublicShareRequest(req, res, {
      ...origins,
      db,
      shelf,
      metrics: obs.metrics,
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const addr = server.address();
  assert(addr && typeof addr !== 'string');

  const call = async (path: string, host = 'preview.example') => {
    const req = httpRequest({ host: '127.0.0.1', port: addr.port, path, method: 'GET', headers: { host } });
    req.end();
    const [res] = (await once(req, 'response')) as [IncomingMessage];
    for await (const _ of res) {
      // drain
    }
    return res.statusCode ?? 0;
  };

  // Active publication: visitor, meta, asset, missing token
  assert.equal(await call(`/s/${token}`), 200);
  assert.equal(await call(`/s/${token}/meta`), 200);
  assert.equal(await call(`/p/${token}/v1/index.html`), 200);
  assert.equal(await call(`/s/${'0'.repeat(32)}`), 404);

  // Stop publication -> HTTP 410 unchanged, enforcement recorded as enforced
  await managePublication(pubDeps, {
    projectId,
    workspaceId: OWNER.workspaceId,
    action: 'stop',
    requestId: 'pub-stop-1',
  });
  assert.equal(await call(`/s/${token}`), 410);
  assert.equal(await call(`/p/${token}/v1/index.html`), 410);
  assert.equal(await call(`/api/design/shares/${token}/meta`, 'share.example'), 410);

  // Explicit guard check: 404 is enforced, 200 is leaked (P0)
  assert.equal(obs.metrics.recordShareStopEnforcement({ surface: 'visitor', statusCode: 404 }), 'enforced');
  assert.equal(obs.metrics.recordShareStopEnforcement({ surface: 'visitor', statusCode: 200 }), 'leaked');

  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_public_share_access_total', {
      surface: 'visitor',
      outcome: 'success',
      failure_code: 'none',
      stability_module: 'export_share',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_public_share_access_total', {
      surface: 'visitor',
      outcome: 'not_found',
      failure_code: 'not_found',
      stability_module: 'export_share',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_public_share_access_total', {
      surface: 'visitor',
      outcome: 'blocked_stopped',
      failure_code: 'publication_stopped',
      stability_module: 'export_share',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_share_stop_enforcement_total', {
      surface: 'visitor',
      outcome: 'enforced',
      status_code: '410',
      stability_module: 'export_share',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_share_stop_enforcement_total', {
      surface: 'asset',
      outcome: 'enforced',
      status_code: '410',
      stability_module: 'export_share',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_share_stop_enforcement_total', {
      surface: 'meta',
      outcome: 'enforced',
      status_code: '410',
      stability_module: 'export_share',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_share_stop_enforcement_total', {
      surface: 'visitor',
      outcome: 'enforced',
      status_code: '404',
      stability_module: 'export_share',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_share_stop_enforcement_total', {
      surface: 'visitor',
      outcome: 'leaked',
      status_code: '200',
      stability_module: 'export_share',
    }),
    1,
  );
});

test('OPEND-8246: internal SuperAgent routes record save/commit, version registration, and export metrics', async t => {
  const { db: baseDb, shelf, projectId } = await seedProject(t, 'proj-sa-metrics');
  await baseDb.query("ALTER TABLE design_projects ADD COLUMN scenario TEXT NOT NULL DEFAULT 'prototype'");
  await baseDb.query('ALTER TABLE design_projects ADD COLUMN design_system_id TEXT');
  await baseDb.query("ALTER TABLE design_projects ADD COLUMN origin_source TEXT NOT NULL DEFAULT 'blank'");
  await baseDb.query('ALTER TABLE design_projects ADD COLUMN exports_shelf_project_id TEXT');
  await baseDb.query('ALTER TABLE design_project_versions ADD COLUMN prompt TEXT');
  await baseDb.query(`CREATE TABLE IF NOT EXISTS design_superagent_exports (
    export_id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    workspace_id TEXT NOT NULL,
    owner_app_user_id TEXT NOT NULL,
    format TEXT NOT NULL,
    shelf_project_id TEXT NOT NULL,
    shelf_path TEXT NOT NULL,
    shelf_revision TEXT NOT NULL,
    record JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  const rewrite = (sql: string) => sql.replace(/\bGREATEST\s*\(/gi, 'MAX(');
  const db: TransactionalDb = {
    query<R extends QueryResultRow>(text: string, values?: readonly unknown[]) {
      return baseDb.query<R>(rewrite(text), values);
    },
    withTransaction(fn) {
      return baseDb.withTransaction(tx => fn({
        query<R extends QueryResultRow>(text: string, values?: readonly unknown[]) {
          return tx.query<R>(rewrite(text), values);
        },
      }));
    },
  };
  const obs = createCloudObservability({ NODE_ENV: 'test' }, { accessLogs: false });
  const token = 'superagent-secret-token-123456';
  const handler = createSuperAgentInternalHandler({ db, shelf, serviceToken: token, metrics: obs.metrics });
  const server = createServer(async (req, res) => {
    const path = req.url?.split('?', 1)[0] ?? '';
    if (!await handler(req, res, path)) {
      res.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const addr = server.address();
  assert(addr && typeof addr !== 'string');
  const actor = {
    workspaceId: OWNER.workspaceId,
    userId: OWNER.appUserId,
    appUserId: OWNER.appUserId,
    workspaceMemberId: OWNER.workspaceMemberId,
    workspaceType: 'team' as const,
    effectiveWriteAccess: 'writable' as const,
  };

  const postInternal = (action: string, body: Record<string, unknown>) =>
    fetch(`http://127.0.0.1:${addr.port}/api/internal/design/${action}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-internal-service-token': token,
      },
      body: JSON.stringify({ actor, ...body }),
    });

  // internal_save
  assert.equal(
    (await postInternal('projects/save', { project: { id: projectId, title: 'Renamed' } })).status,
    200,
  );
  // internal_commit
  assert.equal(
    (await postInternal('projects/commit', {
      projectId,
      requestKey: 'sa-req-1',
      puts: [{ path: 'index.html', contentBase64: Buffer.from('<h1>sa</h1>').toString('base64') }],
    })).status,
    200,
  );
  // projects/versions/add (idempotent replay on existing revision 2)
  assert.equal(
    (await postInternal('projects/versions/add', {
      projectId,
      version: { id: 'v-sa-2', revision: '2', source: 'agent', label: 'v2', files: [] },
    })).status,
    200,
  );
  // projects/versions/add conflict (requireCurrent with older revision)
  assert.equal(
    (await postInternal('projects/versions/add', {
      projectId,
      requireCurrent: true,
      version: { id: 'v-stale', revision: '1', source: 'agent', files: [] },
    })).status,
    409,
  );
  // exports/save + exports/read
  assert.equal(
    (await postInternal('exports/save', {
      projectId,
      record: { exportId: 'exp-1', format: 'html', filename: 'out.html', mime: 'text/html' },
      dataBase64: Buffer.from('<h1>exported</h1>').toString('base64'),
    })).status,
    200,
  );
  assert.equal((await postInternal('exports/read', { exportId: 'exp-1' })).status, 200);

  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_project_save_total', {
      operation: 'internal_save',
      outcome: 'success',
      failure_code: 'none',
      stability_module: 'work_load',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_project_save_total', {
      operation: 'internal_commit',
      outcome: 'success',
      failure_code: 'none',
      stability_module: 'work_load',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_version_register_total', {
      source: 'internal',
      outcome: 'idempotent_replay',
      failure_code: 'none',
      stability_module: 'work_load',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_version_register_total', {
      source: 'internal',
      outcome: 'conflict',
      failure_code: 'revision_conflict',
      stability_module: 'work_load',
    }),
    1,
  );
  assert.equal(
    await metricValue(obs, 'opendesign_cloud_api_design_export_total', {
      format: 'internal',
      outcome: 'success',
      failure_code: 'none',
      stability_module: 'export_share',
    }),
    2,
  );
});

test('OPEND-8246: trusted synthetic requests are excluded from all Design backend counters', async t => {
  const { db, shelf, projectId } = await seedProject(t, 'proj-synthetic');
  const syntheticToken = 'synthetic-probe-secret-token-123456';
  const obs = createCloudObservability(
    { NODE_ENV: 'production', SYNTHETIC_PROBE_TOKEN: syntheticToken },
    { accessLogs: false },
  );
  const authorize = createMockAuthorizeDesign(OWNER);
  const app = createApp(
    'https://preview.example',
    { postgres: undefined, redis: undefined, storage: undefined },
    {
      db,
      shelf,
      bindAuthorize: () => authorize,
      appPublicOrigin: 'https://app.example',
    },
    undefined,
    obs,
  );
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');
  t.after(() => { app.close(); app.closeAllConnections(); });
  const addr = app.address();
  assert(addr && typeof addr !== 'string');

  const res = await fetch(`http://127.0.0.1:${addr.port}/api/design/projects/${projectId}/export?format=html&workspaceId=${OWNER.workspaceId}`, {
    headers: {
      'x-od-synthetic': '1',
      'x-od-synthetic-token': syntheticToken,
    },
  });
  assert.equal(res.status, 200);

  const rendered = await obs.renderMetrics();
  assert.doesNotMatch(rendered.body, /opendesign_cloud_api_design_export_total\{/);
});
