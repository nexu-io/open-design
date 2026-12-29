import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import type { ShelfClient } from '../../gateway/cloud/shelf/client.ts';
import { DEFAULT_PAT_SCOPES, type AuthContext } from '../../src/contracts/auth.ts';
import { gameFileRoutes } from '../../src/routes/games/publication.ts';
import { GameBundleFiles, type GameFileLocation } from '../../src/services/game-bundle-files.ts';
import { ProjectArchiveService } from '../../src/services/project-archive-service.ts';
import { PROJECT_ARCHIVE_LIMITS } from '../../shared/project-archive.ts';
import { readProjectZip } from '../../shared/project-zip.ts';

const auth: AuthContext = {
  userId: 'user-1',
  appUserId: 'user-1',
  workspaceId: 'ws-1',
  workspaceType: 'personal',
  role: 'owner',
  authMode: 'oidc',
  authMethod: 'session_cookie',
  entry: 'web',
  scopes: [...DEFAULT_PAT_SCOPES],
};

function makeFakeShelf(initialFiles: Record<string, string>, initialRevision = 'rev-1') {
  let revision = initialRevision;
  const files = new Map<string, Buffer>(
    Object.entries(initialFiles).map(([p, content]) => [p, Buffer.from(content, 'utf8')]),
  );
  let readCount = 0;
  let maxInflightReads = 0;
  let inflightReads = 0;

  const client = {
    async getRevision() {
      return { revision };
    },
    async list() {
      return {
        revision,
        entries: [...files.entries()].map(([path, buf]) => ({
          kind: 'file' as const,
          path,
          size: buf.byteLength,
          etag: `${revision}:${path}`,
        })),
      };
    },
    async read({ path }: { path: string }) {
      readCount += 1;
      inflightReads += 1;
      maxInflightReads = Math.max(maxInflightReads, inflightReads);
      await new Promise(resolve => setTimeout(resolve, 15));
      inflightReads -= 1;
      const body = files.get(path);
      if (!body) return { status: 'not_found' as const };
      return { status: 'ok' as const, revision, body };
    },
  } as unknown as ShelfClient;

  return {
    client,
    getReadCount: () => readCount,
    getMaxInflightReads: () => maxInflightReads,
    updateFile(path: string, content: string, nextRevision: string) {
      files.set(path, Buffer.from(content, 'utf8'));
      revision = nextRevision;
    },
  };
}

describe('OPEND-6710: cloud game export concurrency, singleflight, LRU cache, and ETag/304', () => {
  it('coalesces 5 concurrent exports into a single Shelf read pass and invalidates when revision changes', async () => {
    const fileMap: Record<string, string> = { 'index.html': '<!doctype html><h1>v1</h1>' };
    for (let i = 0; i < 10; i += 1) {
      fileMap[`assets/chunk-${i}.js`] = `export const v = ${i};`;
    }
    const shelf = makeFakeShelf(fileMap, 'rev-1');
    const bundleFiles = new GameBundleFiles('/tmp/unused-data-dir', shelf.client);
    const game: GameFileLocation = {
      id: 'game-1',
      workspaceId: 'ws-1',
      ownerUserId: 'user-1',
      shelfProjectId: 'shelf-proj-1',
    };

    const results = await Promise.all(
      Array.from({ length: 5 }, () => bundleFiles.exportWithMeta(auth, game, undefined, 'default')),
    );
    assert.equal(shelf.getReadCount(), 11, '5 concurrent exports should only read the 11 files once');
    assert.ok(shelf.getMaxInflightReads() > 1, 'file reads inside a single export should run concurrently');
    assert.ok(shelf.getMaxInflightReads() <= 8, 'file read concurrency must stay bounded at <= 8');
    for (const result of results) {
      assert.equal(result.revision, 'rev-1');
      assert.equal(result.etag, results[0].etag);
      assert.deepEqual(result.data, results[0].data);
    }

    // Repeated call on the same revision hits the bounded LRU cache with zero additional Shelf reads.
    const cached = await bundleFiles.exportWithMeta(auth, game, undefined, 'default');
    assert.equal(shelf.getReadCount(), 11);
    assert.equal(cached.etag, results[0].etag);

    // Updating the game revision invalidates the cache key automatically.
    shelf.updateFile('index.html', '<!doctype html><h1>v2</h1>', 'rev-2');
    const updated = await bundleFiles.exportWithMeta(auth, game, undefined, 'default');
    assert.equal(updated.revision, 'rev-2');
    assert.notEqual(updated.etag, results[0].etag);
    assert.equal(shelf.getReadCount(), 22);
    const unzipped = readProjectZip(updated.data);
    assert.equal(unzipped.get('index.html')?.toString('utf8'), '<!doctype html><h1>v2</h1>');
  });

  it('serves ETag, private Cache-Control, and 304 Not Modified on GET /:id/export after auth', async () => {
    const shelf = makeFakeShelf({ 'index.html': '<!doctype html><p>hi</p>' }, 'rev-10');
    const bundleFiles = new GameBundleFiles('/tmp/unused-data-dir', shelf.client);
    const game = {
      id: 'game-etag',
      title: 'ETag Game',
      workspaceId: 'ws-1',
      ownerUserId: 'user-1',
      shelfProjectId: 'shelf-etag',
    };
    let projectChecks = 0;
    const fakeService = {
      files: bundleFiles,
      async project(_actor: AuthContext, id: string) {
        projectChecks += 1;
        if (id !== game.id) throw new Error('NOT_FOUND');
        return game;
      },
    } as unknown as Parameters<typeof gameFileRoutes>[0];

    const app = new Hono();
    app.use('*', async (c, next) => {
      (c as unknown as { set: (k: string, v: unknown) => void }).set('auth', auth);
      await next();
    });
    app.route('/games', gameFileRoutes(fakeService));

    const first = await app.request('http://localhost/games/game-etag/export');
    assert.equal(first.status, 200);
    const etag = first.headers.get('etag');
    assert.ok(etag, 'response must include ETag');
    assert.equal(first.headers.get('cache-control'), 'private, max-age=30, must-revalidate');
    assert.equal(first.headers.get('vary'), 'Authorization, Cookie');
    assert.equal(projectChecks, 1);

    const second = await app.request('http://localhost/games/game-etag/export', {
      headers: { 'If-None-Match': etag! },
    });
    assert.equal(second.status, 304);
    assert.equal(second.headers.get('etag'), etag);
    assert.equal(projectChecks, 2, 'tenant ownership check must still execute before returning 304');
    assert.equal(shelf.getReadCount(), 1, 'conditional 304 must be served from cache without re-reading Shelf');
  });

  it('aborts concurrent entries() reads early when cumulative bytes exceed the ZIP limit', async () => {
    const fileMap: Record<string, string> = { 'index.html': '<!doctype html>' };
    for (let i = 0; i < 6; i += 1) {
      fileMap[`assets/blob-${i}.bin`] = 'x'.repeat(200);
    }
    const shelf = makeFakeShelf(fileMap, 'rev-budget');
    const bundleFiles = new GameBundleFiles('/tmp/unused-data-dir', shelf.client);
    const game: GameFileLocation = {
      id: 'game-budget',
      workspaceId: 'ws-1',
      ownerUserId: 'user-1',
      shelfProjectId: 'shelf-budget',
    };

    await assert.rejects(
      bundleFiles.entries(game, 'rev-budget', 'web', 500),
      (error: unknown) => error instanceof Error && /limited to/i.test(error.message),
    );
    assert.equal(shelf.getReadCount(), 0, 'pre-flight header + declared size check must fail fast before reading blobs');
  });

  it('ProjectArchiveService.exportProjects rejects oversized projects with 413 before reading all blobs', async () => {
    const projectId = '11111111-1111-4111-8111-111111111111';
    const uuidAuth: AuthContext = {
      ...auth,
      workspaceId: '22222222-2222-4222-8222-222222222222',
      userId: '33333333-3333-4333-8333-333333333333',
    };
    const fakeProject = {
      id: projectId,
      workspaceId: uuidAuth.workspaceId,
      title: 'Oversized Project',
      templateId: null,
      namingLanguage: 'en',
      trashed: false,
    };
    const selectResponses: unknown[][] = [
      [], // no existing idempotency receipt
      [fakeProject], // workspace projects
    ];
    const fakeDb = {
      select() {
        const chain: Record<string, unknown> = {
          from: () => chain,
          where: () => chain,
          limit: () => chain,
          then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) =>
            Promise.resolve(selectResponses.shift() ?? []).then(ok, err),
        };
        return chain;
      },
    };
    let blobReads = 0;
    const oversizePerFile = Math.ceil(PROJECT_ARCHIVE_LIMITS.bytes / 2) + 1024;
    const fakeFiles = {
      async listFiles() {
        return [
          { path: 'index.html', blobScope: 'project', sha256: 'a'.repeat(64), sizeBytes: oversizePerFile },
          { path: 'assets/huge.bin', blobScope: 'project', sha256: 'b'.repeat(64), sizeBytes: oversizePerFile },
        ];
      },
      async readBinaryBlob() {
        blobReads += 1;
        return Buffer.alloc(16);
      },
    };
    const archiveService = new ProjectArchiveService({
      db: fakeDb as unknown as ConstructorParameters<typeof ProjectArchiveService>[0]['db'],
      storage: {} as unknown as ConstructorParameters<typeof ProjectArchiveService>[0]['storage'],
      workspace: {} as unknown as ConstructorParameters<typeof ProjectArchiveService>[0]['workspace'],
      files: fakeFiles as unknown as ConstructorParameters<typeof ProjectArchiveService>[0]['files'],
      publicOrigin: 'https://studio.example.com',
    });

    await assert.rejects(
      archiveService.exportProjects(uuidAuth, { requestId: 'req-oversized-1', all: true }),
      (error: unknown) => Boolean(error && typeof error === 'object' && (error as { status?: number }).status === 413),
    );
    assert.equal(blobReads, 0, 'declared oversized project must fail with 413 before allocating blob buffers');
  });
});
