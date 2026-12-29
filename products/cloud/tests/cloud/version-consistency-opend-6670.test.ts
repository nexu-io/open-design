import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import { cloudDataDir } from '../../shared/cloud-data-dir.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { createGamePlayRoutes } from '../../src/routes/games/play.ts';
import { GameBundleFiles } from '../../src/services/game-bundle-files.ts';
import { freezeProjectSnapshot } from '../../src/services/project-snapshot.ts';
import { createStudioFileMutationsRoutes } from '../../src/studio/routes/file-mutations.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import type { DbTransaction } from '../../src/db/client.ts';
import type { DisklessStudioDeps } from '../../src/studio/context.ts';
import type { GamePlayService } from '../../src/services/game-play-service.ts';

const TEST_AUTH: AuthContext = {
  userId: '11111111-1111-4111-8111-111111111111',
  workspaceId: '22222222-2222-4222-8222-222222222222',
  role: 'owner',
  scopes: ['projects:read', 'projects:write', 'assets:read'],
  authMode: 'oidc',
  authMethod: 'session_cookie',
};

describe('OPEND-6670 version consistency regressions', () => {
  it('freezeProjectSnapshot allocates versionNumber strictly above MAX(project_versions.version_number) after Undo', async () => {
    const insertedVersions: Array<Record<string, unknown>> = [];
    const updatedProjects: Array<Record<string, unknown>> = [];

    const fakeTx = {
      select: () => ({
        from: () => ({
          where: async () => [{ maxVer: 3 }],
        }),
      }),
      insert: () => ({
        values: async (row: Record<string, unknown>) => {
          insertedVersions.push(row);
        },
      }),
      update: () => ({
        set: (values: Record<string, unknown>) => ({
          where: async () => {
            updatedProjects.push(values);
          },
        }),
      }),
    } as unknown as DbTransaction;

    const project = {
      id: 'proj-undo-1',
      workspaceId: 'ws-1',
      revision: 'rev-after-undo',
      currentVersionNumber: 1, // Rolled back by Undo while version_number 2 and 3 still exist for Redo.
    } as unknown as Parameters<typeof freezeProjectSnapshot>[1];

    const versionId = await freezeProjectSnapshot(fakeTx, project, [], 'Export snapshot');
    assert.ok(versionId);
    assert.equal(insertedVersions[0]?.versionNumber, 4);
    assert.equal(updatedProjects[0]?.currentVersionNumber, 4);
    assert.equal(updatedProjects[0]?.currentVersionId, versionId);
  });

  it('redirects untokenized ?revision=<rev> play entry to /.revision/<rev>/index.html and pins relative subresources', async () => {
    const serveCalls: Array<{ relativePath: string; rev?: string }> = [];
    const fakePlay = {
      verifyPreviewToken: () => null,
      resolvePublishedTemplate: async () => {
        throw new Error('not expected');
      },
      resolveAuthorizedPlayKind: async (input: { gameId: string }) => {
        if (input.gameId === 'revoked-share') {
          throw new CloudError('NOT_FOUND', 'Shared game link is no longer active', { status: 410, applied: false });
        }
        return 'project' as const;
      },
      servePlayFile: async (input: { relativePath: string; query: { rev?: string } }) => {
        serveCalls.push({ relativePath: input.relativePath, rev: input.query.rev });
        const body = Buffer.from(`served:${input.relativePath}@${input.query.rev ?? 'latest'}`, 'utf8');
        return {
          status: 200,
          body,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        };
      },
    } as unknown as GamePlayService;

    const app = new Hono();
    app.onError((err, c) => {
      if (err instanceof CloudError) return c.json({ code: err.code, error: err.message }, err.status as 400);
      return c.json({ error: String(err) }, 500);
    });
    app.route('/motion-api/games', createGamePlayRoutes({ play: fakePlay }));

    const redirectRes = await app.request(
      'https://app.example.test/motion-api/games/game-1/play/index.html?revision=rev-42&omBridge=tok12345',
    );
    assert.equal(redirectRes.status, 302);
    assert.equal(
      redirectRes.headers.get('location'),
      '/motion-api/games/game-1/play/.revision/rev-42/index.html?omBridge=tok12345',
    );
    assert.equal(serveCalls.length, 0);

    const entryRes = await app.request(
      'https://app.example.test/motion-api/games/game-1/play/.revision/rev-42/index.html?omBridge=tok12345',
    );
    assert.equal(entryRes.status, 200);
    assert.equal(await entryRes.text(), 'served:index.html@rev-42');

    const assetRes = await app.request(
      'https://app.example.test/motion-api/games/game-1/play/.revision/rev-42/assets/app.js',
    );
    assert.equal(assetRes.status, 200);
    assert.equal(await assetRes.text(), 'served:assets/app.js@rev-42');
    assert.deepEqual(serveCalls, [
      { relativePath: 'index.html', rev: 'rev-42' },
      { relativePath: 'assets/app.js', rev: 'rev-42' },
    ]);

    const conflictRes = await app.request(
      'https://app.example.test/motion-api/games/game-1/play/.revision/rev-42/index.html?revision=rev-99',
    );
    assert.equal(conflictRes.status, 400);

    const revokedShareRes = await app.request(
      'https://app.example.test/motion-api/games/revoked-share/play/index.html?revision=rev-42',
    );
    assert.equal(revokedShareRes.status, 410);
  });

  it('GameBundleFiles pins snapshot revision for default ZIP export and rejects torn file byte lengths', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'opend-6670-bundle-'));
    try {
      const game = { id: 'g1', workspaceId: TEST_AUTH.workspaceId, ownerUserId: TEST_AUTH.userId };
      const gameDir = path.join(cloudDataDir(tmpDir, { workspaceId: game.workspaceId, userId: game.ownerUserId }), 'games', game.id);
      await mkdir(gameDir, { recursive: true });
      await writeFile(path.join(gameDir, 'index.html'), '<html><body>v1</body></html>');
      await writeFile(path.join(gameDir, 'app.js'), 'console.log("v1");');

      const bundle = new GameBundleFiles(tmpDir, null);
      const originalInspect = bundle.inspect.bind(bundle);
      let inspectPinnedCount = 0;
      bundle.inspect = async (...args) => {
        if (args[1] === true) inspectPinnedCount += 1;
        return originalInspect(...args);
      };

      const zipBytes = await bundle.export(TEST_AUTH, game, undefined, 'default');
      assert.ok(zipBytes.length > 0);
      assert.equal(inspectPinnedCount, 1, 'default ZIP export must pin a snapshot revision before reading entries');

      // Simulate a torn read when file length changes between listing and reading without an explicit revision.
      const tornBundle = new GameBundleFiles(tmpDir, null);
      tornBundle.read = async () => Buffer.from('mutated-different-length-payload');
      await assert.rejects(
        () => tornBundle.entries(game, undefined, 'web'),
        (err: unknown) => err instanceof CloudError && err.code === 'STORAGE_ERROR',
      );
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('enforces optimistic locking (409) on /file-mutations/batch and legacy single-file mutation routes', async () => {
    const patAuth: AuthContext = { ...TEST_AUTH, authMethod: 'pat' };
    const currentHtml = '<div id="box-1" data-hf-id="hf-1">Hello</div>';
    const currentVersion = '"sha256:current-v1"';
    let commitCalled = 0;

    const fakeDeps = {
      resolveAuth: async () => patAuth,
      files: {
        loadVirtualProject: async () => ({
          readText: (p: string) => (p === 'index.html' ? currentHtml : null),
          getFileVersion: (p: string) => (p === 'index.html' ? currentVersion : null),
          listFiles: () => [{ path: 'index.html', isText: true }],
        }),
        readTextFile: async (_auth: AuthContext, _pid: string, p: string) =>
          p === 'index.html' ? { content: currentHtml, version: currentVersion } : null,
        commitChanges: async (_auth: AuthContext, input: { expectedRevision?: string; filePreconditions?: Array<{ path: string; ifMatch?: string }> }) => {
          commitCalled += 1;
          if (input.expectedRevision && input.expectedRevision !== 'rev-current') {
            throw new CloudError('VERSION_CONFLICT', 'Stale revision', { status: 409, applied: false });
          }
          if (input.filePreconditions?.some((pre) => pre.ifMatch && pre.ifMatch !== currentVersion)) {
            throw new CloudError('VERSION_CONFLICT', 'Stale file version', { status: 409, applied: false });
          }
          return {
            revision: 'rev-next',
            versionId: 'ver-next',
            versionsByPath: { 'index.html': '"sha256:next-v2"' },
            writeToken: 'wt-1',
          };
        },
      },
      agentTurns: undefined,
    } as unknown as DisklessStudioDeps;

    const app = new Hono();
    app.use('*', async (c, next) => {
      c.set('auth' as never, TEST_AUTH as never);
      await next();
    });
    app.onError((err, c) => {
      if (err instanceof CloudError) return c.json({ code: err.code, error: err.message }, err.status as 400);
      return c.json({ error: String(err) }, 500);
    });
    app.route('/', createStudioFileMutationsRoutes(fakeDeps));

    // 1. /file-mutations/batch rejects stale expectedRevision and stale per-file expectedVersion with 409.
    const batchStaleRev = await app.request('http://studio.test/api/projects/p1/file-mutations/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        expectedRevision: 'rev-stale',
        files: [{ path: 'index.html', content: '<div>next</div>' }],
      }),
    });
    assert.equal(batchStaleRev.status, 409);

    const batchStaleFile = await app.request('http://studio.test/api/projects/p1/file-mutations/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        files: [{ path: 'index.html', content: '<div>next</div>', expectedVersion: '"sha256:stale"' }],
      }),
    });
    assert.equal(batchStaleFile.status, 409);

    const batchOk = await app.request('http://studio.test/api/projects/p1/file-mutations/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'If-Match': 'rev-current' },
      body: JSON.stringify({
        files: [{ path: 'index.html', content: '<div>next</div>', expectedVersion: currentVersion }],
      }),
    });
    assert.equal(batchOk.status, 200);

    // 2. Legacy single-file mutation routes reject stale If-Match with 409 before mutating.
    const legacyChecks: Array<{ path: string; body: Record<string, unknown> }> = [
      { path: '/api/projects/p1/file-mutations/patch-elements-batch/index.html', body: { edits: [] } },
      { path: '/api/projects/p1/file-mutations/remove-element/index.html', body: { target: { elementId: 'box-1' } } },
      { path: '/api/projects/p1/file-mutations/split-element/index.html', body: { target: { elementId: 'box-1' }, splitTime: 1 } },
      { path: '/api/projects/p1/file-mutations/wrap-elements/index.html', body: { targets: [{ elementId: 'box-1' }] } },
      { path: '/api/projects/p1/file-mutations/unwrap-elements/index.html', body: { target: { elementId: 'box-1' } } },
      { path: '/api/projects/p1/file-mutations/duplicate-element/index.html', body: { target: { elementId: 'box-1' } } },
      { path: '/api/projects/p1/file-mutations/relink-split-halves/index.html', body: { rightHalfIds: ['box-1'] } },
    ];
    const commitsBeforeLegacy = commitCalled;
    for (const check of legacyChecks) {
      const res = await app.request(`http://studio.test${check.path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'If-Match': '"sha256:stale-version"' },
        body: JSON.stringify(check.body),
      });
      assert.equal(res.status, 409, `expected 409 for stale If-Match on ${check.path}`);
    }
    assert.equal(commitCalled, commitsBeforeLegacy);
  });
});
