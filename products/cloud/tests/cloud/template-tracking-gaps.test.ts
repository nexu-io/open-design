import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { createCloudTracking } from '../../src/cloud-tracking.ts';
import { InMemoryAuthStore } from '../../src/auth/index.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';
import type { Database } from '../../src/db/client.ts';
import { createMcpDomainPorts } from '../../src/entrypoints/api.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { createProjectsRouter } from '../../src/routes/projects.ts';
import { MockModelGateway } from '../../src/services/mock-model-adapter.ts';
import { createOrCloneProject } from '../../src/services/project-creation.ts';
import { validateV2Event } from '../../tracking/v2/contract.ts';

interface CapturedPosthogEvent {
  event: string;
  uuid: string;
  timestamp: string;
  properties: Record<string, unknown>;
}

const TEST_RUN_ID = '44444444-4444-4444-8444-444444444444';

function createPosthogCapture() {
  const events: CapturedPosthogEvent[] = [];
  const fetchFn: typeof fetch = async (_input, init) => {
    const parsed = JSON.parse(String(init?.body ?? '{}')) as { batch?: CapturedPosthogEvent[] };
    events.push(...(parsed.batch ?? []));
    return Response.json({ status: 1 });
  };
  return { events, fetchFn };
}

function baseTestEnv(): NodeJS.ProcessEnv {
  return {
    APP_TRACKING_ENABLED: '1',
    APP_POSTHOG_TOKEN: 'phc_test_v2_token',
    APP_POSTHOG_HOST: 'https://us.i.posthog.com',
    APP_TRACKING_ENV: 'test',
    APP_TRACKING_TEST_RUN_ID: TEST_RUN_ID,
  };
}

describe('OpenDesign Tracking v2 — Template & Remix Lineage Regression Suite', () => {
  it('preserves template_id on work_created when create_mode=remix across createOrCloneProject, HTTP duplicate, and MCP duplicate', async () => {
    const capture = createPosthogCapture();
    const tracking = createCloudTracking('2.4.0', baseTestEnv(), { posthogFetch: capture.fetchFn });
    const recordedMilestones: Array<Record<string, unknown>> = [];
    const workUsableMilestones = {
      async recordWorkCreated(input: Record<string, unknown>) {
        recordedMilestones.push(input);
      },
    } as never;

    const auth: AuthContext = {
      userId: randomUUID(),
      appUserId: 'acct_remix_lineage_1',
      email: 'creator@example.test',
      workspaceId: randomUUID(),
      externalWorkspaceId: 'ws_ext_remix_1',
      workspaceType: 'personal',
      role: 'editor',
      authMode: 'oidc',
      authMethod: 'session_cookie',
      scopes: ['projects:read', 'projects:write', 'mcp:tools'],
    };

    // 1. createOrCloneProject with createMode=remix + sourceWorkId + templateId
    await createOrCloneProject(
      {
        workspace: {
          async createProject() {
            return {
              projectId: 'proj_remix_create_1',
              sessionId: 'sess_remix_1',
              artifactId: 'art_remix_1',
              title: 'Remixed Motion',
              revision: 'rev_1',
              versionId: 'ver_1',
              versionNumber: 1,
              historySeq: 1,
              activeProjectId: 'proj_remix_create_1',
              replayed: false,
            };
          },
        } as never,
        cloudTracking: tracking,
        workUsableMilestones,
      },
      auth,
      {
        title: 'Remixed Motion',
        templateId: 'kinetic-type-intro',
        createMode: 'remix',
        sourceWorkId: 'proj_parent_1',
        requestId: 'req-remix-create-1',
      },
    );

    // 2. HTTP POST /motion-api/projects/:id/duplicate forwarding duplicated.templateId
    const projectsRouter = createProjectsRouter({
      workspace: {} as never,
      files: {} as never,
      history: {} as never,
      assetNames: {} as never,
      workRounds: {} as never,
      cloudTracking: tracking,
      workUsableMilestones,
      resolveAuth: () => auth,
      archives: {
        async duplicateProject() {
          return {
            projectId: 'proj_http_dup_1',
            sessionId: 'sess_http_dup_1',
            artifactId: 'art_http_dup_1',
            title: 'Motion Copy',
            revision: 'rev_1',
            versionId: 'ver_1',
            versionNumber: 1,
            historySeq: 1,
            activeProjectId: 'proj_http_dup_1',
            replayed: false,
            templateId: 'kinetic-type-intro',
          };
        },
      } as never,
    });
    const duplicateRoutePath = ['', 'motion-api', 'projects', 'proj_parent_http', 'duplicate'].join('/');
    const dupRes = await projectsRouter.request(duplicateRoutePath, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requestId: 'req-http-dup-1' }),
    });
    assert.equal(dupRes.status, 201);

    // 3. MCP manageProject(action: 'duplicate') forwarding dup.templateId
    const ports = createMcpDomainPorts({
      config: parseConfig({
        NODE_ENV: 'test',
        WORKER_ROLE: 'api',
        APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai',
        AUTH_MODE: 'dev',
        SESSION_SECRET: '0'.repeat(32),
        MODEL_GATEWAY_MODE: 'mock',
        DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
        REDIS_URL: 'redis://127.0.0.1:6379',
      }),
      db: {} as Database,
      storage: {} as StoragePort,
      queues: {} as never,
      runtimeRoot: process.cwd(),
      authStore: new InMemoryAuthStore(),
      workspace: {} as never,
      files: {} as never,
      history: {} as never,
      catalog: {} as never,
      assets: {} as never,
      exports: {} as never,
      workRounds: {} as never,
      assetNames: {} as never,
      archives: {
        async duplicateProject() {
          return {
            projectId: 'proj_mcp_dup_tpl_1',
            sessionId: 'sess_mcp_dup_1',
            artifactId: 'art_mcp_dup_1',
            title: 'MCP Copy',
            revision: 'rev_1',
            versionId: 'ver_1',
            versionNumber: 1,
            historySeq: 1,
            activeProjectId: 'proj_mcp_dup_tpl_1',
            replayed: false,
            templateId: 'product-launch-hero',
          };
        },
      } as never,
      importAssets: {} as never,
      gateway: new MockModelGateway(),
      cloudTracking: tracking,
      workUsableMilestones,
      mediaJobs: {} as never,
    });
    await ports.projects!.manageProject(
      { ...auth, authMethod: 'pilot_turn' },
      { action: 'duplicate', projectId: 'proj_parent_mcp', requestId: 'req-mcp-dup-tpl-1' },
    );

    await tracking.shutdown({ timeoutMs: 2000 });
    assert.equal(capture.events.length, 3);
    assert.equal(recordedMilestones.length, 3);

    const byWorkId = new Map(capture.events.map((e) => [String(e.properties.work_id), e.properties]));
    assert.equal(byWorkId.get('proj_remix_create_1')!.create_mode, 'remix');
    assert.equal(byWorkId.get('proj_remix_create_1')!.source_work_id, 'proj_parent_1');
    assert.equal(byWorkId.get('proj_remix_create_1')!.template_id, 'kinetic-type-intro');

    assert.equal(byWorkId.get('proj_http_dup_1')!.create_mode, 'remix');
    assert.equal(byWorkId.get('proj_http_dup_1')!.source_work_id, 'proj_parent_http');
    assert.equal(byWorkId.get('proj_http_dup_1')!.template_id, 'kinetic-type-intro');

    assert.equal(byWorkId.get('proj_mcp_dup_tpl_1')!.create_mode, 'remix');
    assert.equal(byWorkId.get('proj_mcp_dup_tpl_1')!.source_work_id, 'proj_parent_mcp');
    assert.equal(byWorkId.get('proj_mcp_dup_tpl_1')!.template_id, 'product-launch-hero');

    const milestoneByWorkId = new Map(recordedMilestones.map((m) => [String(m.workId), m]));
    assert.equal(milestoneByWorkId.get('proj_http_dup_1')!.templateId, 'kinetic-type-intro');
    assert.equal(milestoneByWorkId.get('proj_mcp_dup_tpl_1')!.templateId, 'product-launch-hero');

    for (const evt of capture.events) {
      const flat = Object.fromEntries(Object.entries(evt.properties).filter(([k]) => !k.startsWith('$')));
      const check = validateV2Event(flat);
      assert.equal(check.ok, true, `unexpected validation error: ${check.errors.join('; ')}`);
    }
  });
});
