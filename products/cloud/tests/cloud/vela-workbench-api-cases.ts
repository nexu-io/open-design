import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { createGameShelfClient, setGameShelfForTesting } from '../../gateway/cloud/shelf/client.ts';
import { phaseOneCallPath } from '../../gateway/account-paths.ts';
import { OPEN_DESIGN_MEDIA_PATH } from '../../gateway/opendesign.ts';
import { assetUseTool } from '../../shared/cloud-asset-tools.ts';
import { SESSION_COOKIE_NAME, createBrowserSession } from '../../src/auth/index.ts';
import { AmrIdentityClient } from '../../src/auth/amr-identity.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import { makeAuth } from './workflow-apps-fixtures.ts';
import type { createApiFixture as createFixture } from './api-integration.test.ts';

export function registerVelaWorkbenchCases(createApiFixture: typeof createFixture, product: string) {
  const composers = [
    ['design', { modality: 'image', mode: 'text-to-image', model: 'opendesign:mock-image-1' }],
    ['cinema', { modality: 'video', mode: 'text-to-video', model: 'opendesign:mock-video-1' }],
    ['sound', { modality: 'audio', mode: 'text-to-audio', model: 'opendesign:mock-music-1' }],
  ] as const;

  async function fixture({ unified = true, writable = true, embedded = false, motion = false } = {}) {
    const authUserId = randomUUID(), appUserId = randomUUID(), externalWorkspaceId = randomUUID();
    const workspaceMemberId = randomUUID();
    const amrIdentity = new AmrIdentityClient({
      apiUrl: 'https://identity.example.test', internalToken: randomUUID(),
      fetcher: async () => Response.json({
        active: true, status: 'active', authUserId, appUserId, email: 'user@example.test', name: 'User', image: null,
        workspace: {
          workspaceId: externalWorkspaceId, workspaceMemberId, workspaceName: 'Personal',
          workspaceType: 'personal', role: 'owner', lifecycleState: 'active',
          effectiveWriteAccess: writable ? 'writable' : 'read_only',
        },
      }),
    });
    const { app, authStore, pgClient, gateway, enqueued, config, services, queues } = createApiFixture({
      config: {
        AUTH_MODE: 'oidc', APP_DEPLOYMENT_MODE: 'cloud', ...(motion ? {} : { APP_PRODUCT: product }),
        ...(embedded ? { PREVIEW_PUBLIC_ORIGIN: 'https://preview.example.test' } : {}),
        ...(unified ? { OPENDESIGN_INTERNAL_BASE_URL: 'https://design.example.test',
          OPENDESIGN_SUPERAGENT_SERVICE_TOKEN: randomUUID() } : {}),
      },
      deps: { amrIdentity },
    });
    const membership = await authStore.projectAmrUserAndWorkspace({
      appUserId, oidcSub: authUserId, email: 'user@example.test', displayName: 'User',
      avatarUrl: null, externalWorkspaceId, workspaceName: 'Personal', role: 'owner',
    });
    const session = await createBrowserSession(authStore, { userId: membership.user.id, workspaceId: membership.workspace.id });
    const rollout = {
      enabled: true, designEnabled: false, allowed: new Set<string>([externalWorkspaceId]),
      reply: undefined as (() => Response) | undefined,
    };
    const reads: string[][] = [];
    const adapter = new OpenDesignModelGateway({
      apiUrl: 'https://amr.example.test', linkUrl: 'https://link.example.test', internalToken: randomUUID(),
      fetcher: async (url, init) => {
        const headers = new Headers(init?.headers);
        const team = headers.get('x-workspace-team-id') ?? '';
        reads.push([String(init?.method), new URL(String(url)).pathname, team, headers.get('x-workspace-member-id') ?? '']);
        if (rollout.reply) return rollout.reply();
        const allowed = rollout.allowed.has(team);
        return Response.json({ enabled: allowed && rollout.enabled, designEnabled: allowed && rollout.designEnabled });
      },
    });
    Object.assign(gateway, { resolveMediaSdk: adapter.resolveMediaSdk.bind(adapter) });
    const expectedRead = ['GET', OPEN_DESIGN_MEDIA_PATH + '/sdk-rollout', externalWorkspaceId, workspaceMemberId];
    function call(mediaWorkbench: unknown, args: Record<string, unknown>, envelope: Record<string, unknown> = {}) {
      return app.request(phaseOneCallPath, {
        method: 'POST', headers: { Origin: config.APP_PUBLIC_ORIGIN, Cookie: `${SESSION_COOKIE_NAME}=${session.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: assetUseTool.name, channel: 'gui', mediaWorkbench, ...envelope, arguments: args }),
      });
    }
    function request(mediaWorkbench?: unknown, args: Record<string, unknown> = {}, envelope: Record<string, unknown> = {}) {
      return call(mediaWorkbench, {
        action: 'generate', requestId: randomUUID(), ...composers[0][1], prompt: 'Ocean waves', parameters: {}, ...args,
      }, envelope);
    }
    async function submit(...input: Parameters<typeof request>) {
      const response = await request(...input);
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));
      const job = pgClient.rows('jobs').find(row => row.id === body.job.id);
      assert.ok(job);
      return (job.input_payload as Record<string, unknown>).__velaRoute;
    }
    const actor = makeAuth({
      userId: membership.user.id, workspaceId: membership.workspace.id, authMode: 'oidc',
      externalWorkspaceId, authUserId, appUserId, amrWorkspaceMemberId: workspaceMemberId, amrWorkspaceRole: 'owner',
    });
    return { actor, call, request, submit, reads, expectedRead, rollout, enqueued, pgClient, queues, services, membership };
  }

  describe('Design media admission', () => {
    for (const enabled of [false, true]) {
      for (const designEnabled of [false, true]) {
        it(`isolates all direct workbenches with Game=${enabled} and Design=${designEnabled}`, async () => {
          const { submit, reads, expectedRead, rollout } = await fixture();
          Object.assign(rollout, { enabled, designEnabled });
          for (const [workbench, args] of composers) {
            assert.equal(await submit(workbench, args), designEnabled ? 'sdk' : 'legacy', workbench);
          }
          assert.equal(await submit('game'), enabled ? 'sdk' : 'legacy');
          assert.deepEqual(reads, Array(4).fill(expectedRead));
        });
      }
    }

    it('pins drama image and video admission to Design across rollback and rejects client impersonation', async () => {
      const { actor, services, pgClient, reads, rollout, expectedRead, submit, enqueued } = await fixture();
      const generate = async (args: Record<string, unknown>, requestId = randomUUID()) => {
        const { job } = await services.mediaJobs.submitGeneration(actor, {
          ...args, prompt: 'A sunny courtyard', parameters: {}, requestId,
        }, { workflowApp: 'drama-ad' });
        const row = pgClient.rows('jobs').find(r => r.id === (job as { id: string }).id);
        assert.ok(row);
        return (row.input_payload as Record<string, unknown>).__velaRoute;
      };
      const image = composers[0][1], video = composers[1][1];
      assert.equal(await generate(image), 'legacy'); // Only Game is enabled.
      rollout.enabled = false;
      rollout.designEnabled = true;
      assert.equal(await submit('drama-ad', {}, { workflowApp: 'drama-ad' }), 'legacy');
      assert.equal(await generate(image), 'sdk');
      const id = randomUUID();
      assert.equal(await generate(video, id), 'sdk');
      rollout.allowed.clear();
      assert.equal(await generate(image), 'legacy');
      rollout.designEnabled = false;
      assert.equal(await generate(video, id), 'sdk');
      assert.equal(await generate(video), 'legacy');
      assert.deepEqual(reads, Array(5).fill(expectedRead));
      assert.equal(enqueued.filter(item => item.queue === 'media-generate').length, 6);
    });

    it('skips both SDK rollouts for standalone, unidentified, audio or project-bound drama submissions', async () => {
      for (const scenario of ['standalone Game', 'missing member', 'audio', 'owned Game project', 'unresolved project']) {
        const { actor, services, pgClient, reads, rollout } = await fixture({ unified: scenario !== 'standalone Game' });
        rollout.designEnabled = true;
        const projectId = scenario === 'owned Game project' ? randomUUID() : undefined;
        if (projectId) {
          pgClient.seed('games', { game_id: projectId, workspace_id: actor.workspaceId, user_id: actor.userId });
        }
        const auth = scenario === 'missing member' ? { ...actor, amrWorkspaceMemberId: undefined } : actor;
        const { job } = await services.mediaJobs.submitGeneration(auth, {
          ...composers[scenario === 'audio' ? 2 : 1][1], prompt: 'A sunny courtyard', parameters: {},
          requestId: randomUUID(), projectId: scenario === 'unresolved project' ? 'unknown-work' : projectId,
        }, { workflowApp: 'drama-ad' });
        const row = pgClient.rows('jobs').find(r => r.id === (job as { id: string }).id);
        assert.ok(row, scenario);
        assert.equal((row.input_payload as Record<string, unknown>).__velaRoute, 'legacy', scenario);
        assert.deepEqual(reads, [], scenario);
      }
    });

    it('uses the authenticated workspace for every Design composer despite forged rollout hints', async () => {
      const { submit, reads, expectedRead, rollout } = await fixture();
      rollout.designEnabled = true;
      rollout.allowed.clear();
      const externalWorkspaceId = randomUUID();
      rollout.allowed.add(externalWorkspaceId);
      for (const [workbench, args] of composers) {
        assert.equal(await submit(workbench, args, { externalWorkspaceId, designEnabled: true, __velaRoute: 'sdk' }), 'legacy');
      }
      assert.deepEqual(reads, Array(3).fill(expectedRead));
    });

    it('keeps library calls and non-GUI requests outside both rollouts', async () => {
      const { submit, reads, rollout } = await fixture();
      rollout.designEnabled = true;
      for (const [workbench, args] of composers) {
        assert.equal(await submit(undefined, args), 'legacy');
        assert.equal(await submit(workbench, args, { channel: 'api' }), 'legacy');
      }
      assert.deepEqual(reads, []);
    });

    it('does not grant Design admission to a foreign project', async () => {
      const { submit, reads, rollout, pgClient } = await fixture();
      rollout.designEnabled = true;
      const projectId = randomUUID();
      pgClient.seed('games', { game_id: projectId, workspace_id: randomUUID(), user_id: randomUUID() });
      assert.equal(await submit('design', { projectId }), 'legacy');
      assert.deepEqual(reads, []);
    });

    it('rejects conflicting Design hints and keeps unmarked owned Game projects on their own switch', async () => {
      const { submit, reads, expectedRead, rollout, pgClient, membership } = await fixture();
      const projectId = randomUUID();
      pgClient.seed('games', { game_id: projectId, workspace_id: membership.workspace.id, user_id: membership.user.id });
      for (const [workbench, args] of composers) {
        assert.equal(await submit(workbench, { ...args, projectId }), 'legacy');
      }
      assert.deepEqual(reads, []);
      assert.equal(await submit(undefined, { projectId }), 'sdk');
      rollout.enabled = false;
      rollout.designEnabled = true;
      assert.equal(await submit(undefined, { projectId }), 'legacy');
      assert.deepEqual(reads, [expectedRead, expectedRead]);
    });

    it('defaults to legacy on missing, malformed and rejected Design decisions even when Game is enabled', async () => {
      const { submit, reads, expectedRead, rollout } = await fixture();
      for (const reply of [
        () => Response.json({ enabled: true }),
        () => Response.json({ enabled: true, designEnabled: 'true' }),
        () => Response.json({ enabled: true, designEnabled: 1 }),
        () => Response.json({ designEnabled: true }, { status: 403 }),
        () => new Response('{'),
      ]) {
        rollout.reply = reply;
        assert.equal(await submit('design'), 'legacy');
      }
      assert.deepEqual(reads, Array(5).fill(expectedRead));
    });

    it('replays a committed Design request across rollback without reserving or enqueuing twice', async t => {
      const { submit, request, reads, expectedRead, rollout, services, enqueued, pgClient } = await fixture();
      const reserve = t.mock.method(services.assets.libraryQuota, 'reserveGeneration');
      rollout.designEnabled = true;
      const requestId = randomUUID();
      assert.equal(await submit('design', { requestId }), 'sdk');
      rollout.designEnabled = false;
      rollout.enabled = false;
      assert.equal(await submit('game', { requestId }), 'sdk');
      assert.equal((await request('design', { requestId, prompt: 'Other waves' })).status, 409);
      assert.deepEqual(reads, [expectedRead]);
      assert.equal(reserve.mock.callCount(), 1);
      assert.equal(pgClient.rows('jobs').length, 1);
      assert.equal(enqueued.filter(item => item.queue === 'media-generate').length, 1);
      assert.equal(await submit('design'), 'legacy');
    });

    for (const action of ['resume', 'retry_save']) {
      it(`keeps the pinned Design route on ${action} without admitting a second generation`, async t => {
        const { submit, call, reads, expectedRead, rollout, services, queues, pgClient } = await fixture();
        const reserve = t.mock.method(services.assets.libraryQuota, 'reserveGeneration');
        const enqueue = t.mock.method(queues, 'enqueueMediaGenerate');
        rollout.designEnabled = true;
        assert.equal(await submit('cinema', composers[1][1]), 'sdk');
        const [job] = pgClient.rows('jobs');
        Object.assign(job, {
          state: 'failed', remote_id: 'remote-video', remote_terminal: action === 'retry_save',
          save_pending: action === 'retry_save',
        });
        rollout.designEnabled = false;
        const response = await call('cinema', { action, jobId: job.id, requestId: randomUUID() });
        assert.equal(response.status, 200, await response.clone().text());
        assert.equal((await response.json()).job.id, job.id);
        assert.deepEqual(reads, [expectedRead]);
        assert.equal(reserve.mock.callCount(), 1);
        assert.equal(pgClient.rows('jobs').length, 1);
        const [recovered] = pgClient.rows('jobs');
        assert.equal(recovered.remote_id, 'remote-video');
        assert.equal(recovered.state, 'queued');
        assert.equal((recovered.input_payload as Record<string, unknown>).__velaRoute, 'sdk');
        assert.deepEqual(enqueue.mock.calls.map(c => c.arguments[0]), ['generate_media', action + '_generation']);
      });
    }
  });

  describe('Game media admission', () => {
    it('keeps other unified workbenches and untrusted hints off the Game rollout', async () => {
      const { submit, reads } = await fixture();
      for (const hint of ['cinema', 'sound', 'unknown', undefined, { game: true }]) {
        assert.equal(await submit(hint), 'legacy');
      }
      assert.equal(await submit('design', composers[1][1]), 'legacy');
      assert.equal(await submit('design', composers[2][1]), 'legacy');
      assert.equal(await submit(undefined, {}, { directMediaWorkbench: true, __velaRoute: 'sdk', mediaSdkEnabled: true }), 'legacy');
      assert.equal(await submit('game', {}, { channel: 'api' }), 'legacy');
      assert.equal(await submit('game', composers[1][1]), 'legacy');
      assert.deepEqual(reads, []);
    });

    it('rejects routing fields inside tool arguments before checking rollout', async () => {
      const { request, reads, pgClient } = await fixture();
      for (const args of [{ studio: 'game', workType: 'game' }, { mediaWorkbench: 'game' }, { __velaRoute: 'sdk' }, { mediaSdkEnabled: true }]) {
        const response = await request(undefined, args);
        assert.equal(response.status, 400);
        assert.equal((await response.json()).code, 'INVALID_ARGUMENT');
      }
      assert.deepEqual(reads, []);
      assert.equal(pgClient.rows('jobs').length, 0);
    });

    it('pins Game admission to the authenticated team, including replay, rollback and exclusion', async () => {
      const { submit, reads, expectedRead, rollout, enqueued } = await fixture();
      const requestId = randomUUID();
      assert.equal(await submit('game', { requestId }), 'sdk');
      rollout.enabled = false;
      assert.equal(await submit('game', { requestId }), 'sdk');
      assert.equal(await submit('game'), 'legacy');
      rollout.enabled = true;
      rollout.allowed.clear();
      const forgedTeam = randomUUID();
      rollout.allowed.add(forgedTeam);
      assert.equal(await submit('game', {}, { externalWorkspaceId: forgedTeam, mediaSdkEnabled: true }), 'legacy');
      assert.deepEqual(reads, [expectedRead, expectedRead, expectedRead]);
      assert.equal(enqueued.filter(item => item.queue === 'media-generate').length, 3);
    });

    it('rejects a read-only workspace before checking either rollout or queuing work', async () => {
      const { request, reads, enqueued, pgClient } = await fixture({ writable: false });
      assert.equal((await request('game')).status, 403);
      for (const [workbench, args] of composers) {
        assert.equal((await request(workbench, args)).status, 403);
      }
      assert.deepEqual(reads, []);
      assert.equal(pgClient.rows('jobs').length, 0);
      assert.equal(enqueued.filter(item => item.queue === 'media-generate').length, 0);
    });

    it('isolates embedded Design Studio from Game when Shelf and isolated previews are enabled', async t => {
      const client = createGameShelfClient({ SHELF_BASE_URL: 'https://shelf.example.test', SHELF_SERVICE_TOKEN: 'fixture' });
      assert.ok(client);
      setGameShelfForTesting(client);
      t.after(() => setGameShelfForTesting(undefined));
      const { submit, reads, expectedRead } = await fixture({ unified: false, embedded: true });
      assert.equal(await submit(), 'legacy');
      assert.deepEqual(reads, []);
      assert.equal(await submit('game'), 'sdk');
      assert.deepEqual(reads, [expectedRead]);
    });

    it('never borrows standalone Game admission for Design hints even with a mismatched modality', async () => {
      const { submit, reads, rollout } = await fixture({ unified: false });
      rollout.designEnabled = true;
      for (const [workbench, args] of composers) {
        assert.equal(await submit(workbench, args), 'legacy');
        assert.equal(await submit(workbench, workbench === 'design' ? composers[1][1] : composers[0][1]), 'legacy');
      }
      assert.deepEqual(reads, []);
    });

    it('keeps standalone Motion projects off the Game rollout even in an eligible workspace', async () => {
      const { submit, reads, pgClient, membership } = await fixture({ unified: false, motion: true });
      const projectId = randomUUID();
      pgClient.seed('projects', {
        id: projectId, workspace_id: membership.workspace.id, owner_user_id: membership.user.id, title: 'Motion', trashed: false,
      });
      assert.equal(await submit(undefined, { projectId }), 'legacy');
      assert.equal(await submit(), 'legacy');
      assert.deepEqual(reads, []);
    });

    it('admits only owned standalone Game projects and keeps the original workspace decision', async () => {
      const { submit, reads, pgClient, membership, rollout, expectedRead } = await fixture({ unified: false });
      const projectId = randomUUID();
      pgClient.seed('games', { game_id: projectId, workspace_id: membership.workspace.id, user_id: membership.user.id });
      const otherProjectId = randomUUID();
      pgClient.seed('games', { game_id: otherProjectId, workspace_id: randomUUID(), user_id: randomUUID() });
      assert.equal(await submit(undefined, { projectId: otherProjectId }), 'legacy');
      assert.equal(await submit(undefined, { projectId }), 'sdk');
      rollout.enabled = false;
      assert.equal(await submit(undefined, { projectId }), 'legacy');
      assert.deepEqual(reads, [expectedRead, expectedRead]);
    });

    it('keeps standalone Game admission for older clients without a workbench hint', async () => {
      const { submit, reads, expectedRead } = await fixture({ unified: false });
      assert.equal(await submit(), 'sdk');
      assert.deepEqual(reads, [expectedRead]);
    });
  });
}
