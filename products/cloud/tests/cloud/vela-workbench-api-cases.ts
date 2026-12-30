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
import type { createApiFixture as createFixture } from './api-integration.test.ts';

export function registerVelaWorkbenchCases(createApiFixture: typeof createFixture, product: string) {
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
    const { app, authStore, pgClient, gateway, enqueued, config } = createApiFixture({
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
    const rollout = { enabled: true, allowed: new Set<string>([externalWorkspaceId]) };
    const reads: string[][] = [];
    const adapter = new OpenDesignModelGateway({
      apiUrl: 'https://amr.example.test', linkUrl: 'https://link.example.test', internalToken: randomUUID(),
      fetcher: async (url, init) => {
        const headers = new Headers(init?.headers);
        const team = headers.get('x-workspace-team-id') ?? '';
        reads.push([String(init?.method), new URL(String(url)).pathname, team, headers.get('x-workspace-member-id') ?? '']);
        const enabled = rollout.enabled && rollout.allowed.has(team);
        return Response.json({ enabled, designEnabled: !enabled });
      },
    });
    Object.assign(gateway, { resolveMediaSdk: adapter.resolveMediaSdk.bind(adapter) });
    const expectedRead = ['GET', OPEN_DESIGN_MEDIA_PATH + '/sdk-rollout', externalWorkspaceId, workspaceMemberId];
    async function request(mediaWorkbench?: unknown, args: Record<string, unknown> = {}, envelope: Record<string, unknown> = {}) {
      return app.request(phaseOneCallPath, {
        method: 'POST', headers: { Origin: config.APP_PUBLIC_ORIGIN, Cookie: `${SESSION_COOKIE_NAME}=${session.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: assetUseTool.name, channel: 'gui', mediaWorkbench, ...envelope, arguments: {
          action: 'generate', requestId: randomUUID(), modality: 'image', model: 'opendesign:mock-image-1',
          mode: 'text-to-image', prompt: 'Ocean waves', parameters: {}, ...args,
        } }),
      });
    }
    async function submit(...input: Parameters<typeof request>) {
      const response = await request(...input);
      const body = await response.json();
      assert.equal(response.status, 200, JSON.stringify(body));
      const job = pgClient.rows('jobs').find(row => row.id === body.job.id);
      assert.ok(job);
      return (job.input_payload as Record<string, unknown>).__velaRoute;
    }
    return { request, submit, reads, expectedRead, rollout, enqueued, pgClient, membership };
  }

  describe('Game media admission', () => {
    it('keeps other unified workbenches and untrusted hints off the Game rollout', async () => {
      const { submit, reads } = await fixture();
      for (const hint of ['design', 'unknown', undefined, { game: true }]) {
        assert.equal(await submit(hint), 'legacy');
      }
      assert.equal(await submit('cinema', { modality: 'video', mode: 'text-to-video', model: 'opendesign:mock-video-1' }), 'legacy');
      assert.equal(await submit('sound', { modality: 'audio', mode: 'text-to-audio', model: 'opendesign:mock-music-1' }), 'legacy');
      assert.equal(await submit(undefined, {}, { directMediaWorkbench: true, __velaRoute: 'sdk', mediaSdkEnabled: true }), 'legacy');
      assert.equal(await submit('game', {}, { channel: 'api' }), 'legacy');
      assert.equal(await submit('game', { modality: 'video', mode: 'text-to-video', model: 'opendesign:mock-video-1' }), 'legacy');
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

    it('rejects a read-only workspace before checking Game rollout or queuing work', async () => {
      const { request, reads, enqueued, pgClient } = await fixture({ writable: false });
      assert.equal((await request('game')).status, 403);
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
