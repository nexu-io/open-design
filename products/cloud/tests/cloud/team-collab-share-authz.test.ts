import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { canManageWorkspaceResourceShare } from '../../src/auth/resource-visibility.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import type { GameReadersByOwner, StoredGameRecord } from '../../src/contracts/game-store.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { gameFileRoutes } from '../../src/routes/games/publication.ts';
import type { GameBundleFiles } from '../../src/services/game-bundle-files.ts';
import { canReadGameDraft } from '../../src/services/game-ports.ts';
import type { GamePublication, GamePublicationStore, PublicationOwnerScope } from '../../src/services/game-publication-store.ts';
import { GameWebPublishService } from '../../src/services/game-web-publish.ts';
import type { MotionShareSource } from '../../src/services/motion-share-source.ts';
import { MotionWebPublishService } from '../../src/services/motion-web-publish.ts';
import { OpenDesignHttpClient } from '../../src/services/opendesign-http-client.ts';
import { ShelfGameSource } from '../../src/services/shelf-game-source.ts';
import { WechatCloudPublishService } from '../../src/services/wechat-cloud-publish.ts';
import type { WechatCredentialCipher } from '../../src/services/wechat-credentials.ts';
import type { WechatPublishStore } from '../../src/services/wechat-publish-store.ts';
import type { MotionShareStorage } from '../../src/services/motion-share-storage.ts';
import { PublishError } from '../../shared/wechat-publish.ts';

function makeAuth(overrides: Partial<AuthContext>): AuthContext {
  return {
    workspaceId: '11111111-1111-4111-8111-111111111111',
    userId: '22222222-2222-4222-8222-222222222222',
    role: 'editor',
    scopes: ['projects:read', 'projects:write', 'assets:read'],
    authMode: 'oidc',
    authMethod: 'session_cookie',
    workspaceType: 'team',
    effectiveWriteAccess: 'writable',
    ...overrides,
  };
}

function createMemoryPublicationStore(targetKind: 'game' | 'motion'): GamePublicationStore & { rows: GamePublication[] } {
  const rows: GamePublication[] = [];
  const matches = (row: GamePublication, id: string, owner?: PublicationOwnerScope) =>
    row.targetKind === targetKind &&
    row.gameId === id &&
    (!owner || (row.workspaceId === owner.workspaceId && row.ownerId === owner.ownerId));
  return {
    rows,
    async byGame(id, owner) {
      return rows.find(row => matches(row, id, owner)) ?? null;
    },
    async bySlug(slug) {
      return rows.find(row => row.targetKind === targetKind && row.slug === slug) ?? null;
    },
    async mutate(id, update, owner) {
      const idx = rows.findIndex(row => matches(row, id, owner));
      const prev = idx >= 0 ? rows[idx]! : null;
      const next = await update(prev);
      if (idx >= 0) rows[idx] = next;
      else rows.push(next);
      return next;
    },
  };
}

describe('Team collaboration share/publish authorization matrix (OPEND-8964 / OPEND-8965 / OPEND-8962)', () => {
  const wsTeam = '11111111-1111-4111-8111-111111111111';
  const wsPersonal = '99999999-9999-4999-8999-999999999999';
  const ownerA = makeAuth({ workspaceId: wsTeam, userId: 'aaaa0000-0000-4000-8000-000000000001', role: 'owner', amrWorkspaceRole: 'owner' });
  const adminA = makeAuth({ workspaceId: wsTeam, userId: 'aaaa0000-0000-4000-8000-000000000002', role: 'admin', amrWorkspaceRole: 'admin' });
  const memberB = makeAuth({ workspaceId: wsTeam, userId: 'bbbb0000-0000-4000-8000-000000000001', role: 'editor', amrWorkspaceRole: 'member' });
  const memberC = makeAuth({ workspaceId: wsTeam, userId: 'cccc0000-0000-4000-8000-000000000001', role: 'editor', amrWorkspaceRole: 'member' });
  const viewerD = makeAuth({ workspaceId: wsTeam, userId: 'dddd0000-0000-4000-8000-000000000001', role: 'viewer', amrWorkspaceRole: 'member' });
  const personalOwner = makeAuth({ workspaceId: wsPersonal, userId: ownerA.userId, role: 'owner', workspaceType: 'personal' });
  const personalOther = makeAuth({ workspaceId: wsPersonal, userId: memberB.userId, role: 'owner', workspaceType: 'personal' });

  it('canManageWorkspaceResourceShare enforces creator OR team owner/admin on team-visible resources only', () => {
    const teamResource = { workspaceId: wsTeam, ownerUserId: memberB.userId, visibility: 'team' as const };
    const privateResource = { workspaceId: wsTeam, ownerUserId: memberB.userId, visibility: 'private' as const };
    const personalResource = { workspaceId: wsPersonal, ownerUserId: personalOwner.userId, visibility: 'private' as const };

    assert.equal(canManageWorkspaceResourceShare(memberB, teamResource), true);
    assert.equal(canManageWorkspaceResourceShare(ownerA, teamResource), true);
    assert.equal(canManageWorkspaceResourceShare(adminA, teamResource), true);
    assert.equal(canManageWorkspaceResourceShare(memberC, teamResource), false);
    assert.equal(canManageWorkspaceResourceShare(viewerD, teamResource), false);

    // Private team projects remain strictly owner-only even for workspace owner/admin.
    assert.equal(canManageWorkspaceResourceShare(memberB, privateResource), true);
    assert.equal(canManageWorkspaceResourceShare(ownerA, privateResource), false);
    assert.equal(canManageWorkspaceResourceShare(adminA, privateResource), false);

    // Personal workspaces remain strictly owner-only.
    assert.equal(canManageWorkspaceResourceShare(personalOwner, personalResource), true);
    assert.equal(canManageWorkspaceResourceShare(personalOther, personalResource), false);
  });

  it('OPEND-8964: MotionWebPublishService allows workspace owner/admin to manage teammate team-visible project while preserving creator ownerId', async () => {
    const store = createMemoryPublicationStore('motion');
    const savedBundles = new Map<string, Map<string, Buffer>>();
    const storage = {
      async save(bundle: { contentFingerprint: string; files: Array<{ path: string; data: Buffer }> }) {
        const files = new Map<string, Buffer>();
        for (const f of bundle.files) files.set(f.path, f.data);
        savedBundles.set(bundle.contentFingerprint, files);
      },
      async read(fingerprint: string, name: string) {
        const data = savedBundles.get(fingerprint)?.get(name);
        if (!data) throw new CloudError('NOT_FOUND', 'Missing');
        return data;
      },
      async readMeta() {
        return { entryPath: 'index.html' };
      },
    } as unknown as MotionShareStorage;

    const teamMotionId = randomUUID();
    const privateMotionId = randomUUID();
    const projectsMeta = new Map<string, { owner: string; workspace: string; visibility: 'team' | 'private'; title: string }>([
      [teamMotionId, { owner: memberB.userId, workspace: wsTeam, visibility: 'team', title: 'Member B Motion' }],
      [privateMotionId, { owner: memberB.userId, workspace: wsTeam, visibility: 'private', title: 'Member B Private Motion' }],
    ]);

    const service = new MotionWebPublishService({
      origin: 'https://share.test',
      store,
      storage,
      source: async (auth, id): Promise<MotionShareSource> => {
        const meta = projectsMeta.get(id);
        if (!meta) throw new CloudError('PROJECT_NOT_FOUND', 'Motion project was not found.');
        if (
          !canManageWorkspaceResourceShare(auth, {
            workspaceId: meta.workspace,
            ownerUserId: meta.owner,
            visibility: meta.visibility,
          })
        ) {
          throw new CloudError('FORBIDDEN', 'Only the project owner can manage this preview.');
        }
        const html = Buffer.from(
          '<!doctype html><html><body><main data-composition-id="main" data-duration="3">Motion Preview</main></body></html>',
          'utf8',
        );
        return {
          title: meta.title,
          ownerUserId: meta.owner,
          visibility: meta.visibility,
          files: async () => [{ path: 'index.html', size: html.length, read: async () => html }],
          resolveAsset: async () => {
            throw new CloudError('NOT_FOUND', 'No asset');
          },
        };
      },
    });

    // Regular peer Member C is blocked (403) on Member B's team Motion project.
    await assert.rejects(
      () => service.status(memberC, teamMotionId),
      (err: unknown) => err instanceof CloudError && err.status === 403,
    );
    await assert.rejects(
      () => service.change(memberC, teamMotionId, 'publish'),
      (err: unknown) => err instanceof CloudError && err.status === 403,
    );

    // Workspace Owner A CAN inspect status and publish Member B's team Motion project.
    const beforeStatus = await service.status(ownerA, teamMotionId);
    assert.equal(beforeStatus.active, null);
    const published = await service.change(ownerA, teamMotionId, 'publish');
    assert.equal(published.publication.status, 'published');
    // Persisted publication row stays attributed to the project creator (Member B), NOT Owner A.
    assert.equal(store.rows.length, 1);
    assert.equal(store.rows[0]!.ownerId, memberB.userId);

    // Creator Member B can still inspect and manage the publication created by Owner A.
    const creatorStatus = await service.status(memberB, teamMotionId);
    assert.equal(creatorStatus.active?.status, 'published');

    // Workspace Admin A can stop it; Member C still cannot.
    await assert.rejects(
      () => service.change(memberC, teamMotionId, 'stop'),
      (err: unknown) => err instanceof CloudError && err.status === 403,
    );
    const stopped = await service.change(adminA, teamMotionId, 'stop');
    assert.equal(stopped.publication.status, 'stopped');

    // Workspace Owner A CANNOT manage Member B's private Motion project.
    await assert.rejects(
      () => service.status(ownerA, privateMotionId),
      (err: unknown) => err instanceof CloudError && err.status === 403,
    );
  });

  it('OPEND-8965: ShelfGameSource preserves real creator ownerUserId so regular team members are blocked from Game share/publish while keeping play/read access', async () => {
    const gameId = 'drift-peak';
    const privateGameId = 'secret-drift';
    const gamesData = new Map<string, Record<string, unknown>>([
      [
        gameId,
        {
          id: gameId,
          title: '巅峰漂移',
          source: 'mine',
          status: 'ready',
          visibility: 'team',
          ownerUserId: ownerA.userId,
          updatedAt: '2026-12-24T10:00:00.000Z',
        },
      ],
      [
        privateGameId,
        {
          id: privateGameId,
          title: 'Private Drift',
          source: 'mine',
          status: 'ready',
          visibility: 'private',
          ownerUserId: ownerA.userId,
          updatedAt: '2026-12-24T10:00:00.000Z',
        },
      ],
    ]);

    const gamesReader: GameReadersByOwner = {
      forOwner(owner) {
        return {
          async read(id: string) {
            const rec = gamesData.get(id);
            if (!rec) return null;
            if (owner.workspaceId !== wsTeam) return null;
            if (rec.visibility === 'private' && rec.ownerUserId !== owner.userId) return null;
            return { ...rec, id, isOwner: rec.ownerUserId === owner.userId } as StoredGameRecord;
          },
          async ids() {
            return [...gamesData.keys()];
          },
        };
      },
      async ownersOf(id: string) {
        return gamesData.has(id) ? [{ workspaceId: wsTeam, userId: ownerA.userId }] : [];
      },
    };

    const indexHtml = Buffer.from('<!doctype html><html><body>Game</body></html>', 'utf8');
    const fakeFiles = {
      shelf: null,
      async inspect() {
        return { revision: 'rev-1', fileCount: 1, totalBytes: indexHtml.length };
      },
      async listWithRevision() {
        return { files: [{ path: 'index.html', size: indexHtml.length }], revision: 'rev-1' };
      },
      async read() {
        return indexHtml;
      },
      async export() {
        return Buffer.from('PK\x03\x04');
      },
      async playtestImage() {
        return null;
      },
    } as unknown as GameBundleFiles;

    const shelfSource = new ShelfGameSource({
      games: gamesReader,
      shelf: null,
      files: fakeFiles,
      getShelfBinding: async () => undefined,
    });

    // 1. ShelfGameSource preserves Owner A as ownerUserId even when loaded by Member B!
    const asMemberB = await shelfSource.getProject(memberB, gameId);
    assert.ok(asMemberB);
    assert.equal(asMemberB.ownerUserId, ownerA.userId);
    assert.equal(asMemberB.visibility, 'team');

    // Member B CAN still play/read the team-visible game under `resource-visibility`,
    // while `owner-only` returns false.
    assert.equal(canReadGameDraft(memberB, asMemberB, 'resource-visibility'), true);
    assert.equal(canReadGameDraft(memberB, asMemberB, 'owner-only'), false);

    // 2. GameWebPublishService blocks regular team Member B (403) on status/publish/stop!
    const pubStore = createMemoryPublicationStore('game');
    const gamePublish = new GameWebPublishService({
      projects: shelfSource,
      files: fakeFiles,
      store: pubStore,
      origin: 'https://share.test',
    });

    await assert.rejects(
      () => gamePublish.status(memberB, gameId),
      (err: unknown) => err instanceof CloudError && err.status === 403,
    );
    await assert.rejects(
      () => gamePublish.change(memberB, gameId, 'publish'),
      (err: unknown) => err instanceof CloudError && err.status === 403,
    );

    // Owner A publishes; Workspace Admin A can manage the SAME publication (no duplicate row!).
    const ownerPub = await gamePublish.change(ownerA, gameId, 'publish');
    assert.equal(ownerPub.publication.status, 'published');
    const adminStatus = await gamePublish.status(adminA, gameId);
    assert.equal(adminStatus.active?.slug, ownerPub.publication.slug);
    const adminStopped = await gamePublish.change(adminA, gameId, 'stop');
    assert.equal(adminStopped.publication.status, 'stopped');
    assert.equal(pubStore.rows.length, 1);
    assert.equal(pubStore.rows[0]!.ownerId, ownerA.userId);

    // 3. WechatCloudPublishService blocks regular team Member B (403)!
    const wechatStore = {
      list: async () => [],
      save: async () => ({ appid: 'wx123', hasKey: true, savedAt: new Date().toISOString() }),
      remove: async () => ({ appid: 'wx123', hasKey: false }),
      credential: async () => undefined,
      access: () => ({
        read: async () => ({ confirmed: {}, updatedAt: new Date().toISOString() }),
        write: async () => {},
        credential: async () => undefined,
      }),
      locked: async (_actor: AuthContext, _id: string, fn: (a: unknown) => Promise<unknown>) =>
        fn({
          read: async () => ({ confirmed: {}, updatedAt: new Date().toISOString() }),
          write: async () => {},
          credential: async () => undefined,
        }),
    } as unknown as WechatPublishStore;
    const wechatPublish = new WechatCloudPublishService({
      projects: shelfSource,
      files: fakeFiles,
      store: wechatStore,
      cipher: {} as WechatCredentialCipher,
    });
    await assert.rejects(
      () => wechatPublish.previewImage(memberB, gameId),
      (err: unknown) => err instanceof PublishError && err.status === 403,
    );

    // 4. gameFileRoutes allows Member B to inspect /files and plain ZIP /export,
    //    but blocks /compliance-audit and channel publish /export?format=wechat (403)!
    const router = gameFileRoutes(gamePublish, async (c, next) => {
      const role = c.req.header('x-test-actor');
      c.set('auth', role === 'admin' ? adminA : memberB);
      await next();
    });

    const filesRes = await router.request(`/${gameId}/files`, { headers: { 'x-test-actor': 'member' } });
    assert.equal(filesRes.status, 200);
    const zipRes = await router.request(`/${gameId}/export?format=zip`, { headers: { 'x-test-actor': 'member' } });
    assert.equal(zipRes.status, 200);
    const auditRes = await router.request(`/${gameId}/compliance-audit`, { headers: { 'x-test-actor': 'member' } });
    assert.equal(auditRes.status, 403);
    const wechatExportRes = await router.request(`/${gameId}/export?format=wechat`, { headers: { 'x-test-actor': 'member' } });
    assert.equal(wechatExportRes.status, 403);

    // Admin CAN still run compliance-audit on a teammate's team-visible game,
    // but NOT on Owner A's private game.
    const adminPrivateAudit = await router.request(`/${privateGameId}/compliance-audit`, { headers: { 'x-test-actor': 'admin' } });
    assert.ok(adminPrivateAudit.status === 403 || adminPrivateAudit.status === 404);
  });

  it('OPEND-8962: OpenDesignHttpClient.revokeShareAuthUserSessions posts to share-auth/revoke-user', async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const client = new OpenDesignHttpClient({
      baseUrl: 'http://opendesign.internal',
      serviceToken: 'svc-token-secret',
      fetcher: async (input, init) => {
        calls.push({
          url: String(input),
          headers: (init?.headers as Record<string, string>) ?? {},
          body: JSON.parse(String(init?.body ?? '{}')),
        });
        return new Response(JSON.stringify({ ok: true, revokedCount: 2 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });

    const res = await client.revokeShareAuthUserSessions({
      appUserId: 'app-user-1',
      authUserId: 'auth-user-1',
    });
    assert.deepEqual(res, { ok: true, revokedCount: 2 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.url, 'http://opendesign.internal/api/internal/design/share-auth/revoke-user');
    assert.equal(calls[0]!.headers['x-internal-service-token'], 'svc-token-secret');
    assert.deepEqual(calls[0]!.body, { appUserId: 'app-user-1', authUserId: 'auth-user-1' });

    // Empty identity is a safe no-op without firing HTTP traffic.
    const noop = await client.revokeShareAuthUserSessions({ appUserId: null, authUserId: '' });
    assert.deepEqual(noop, { ok: true, revokedCount: 0 });
    assert.equal(calls.length, 1);
  });
});
