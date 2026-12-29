import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { atomicJson } from '../phase1-versions.ts';
import { WorkspaceStore } from '../workspace.ts';
import { webPublishOperation } from '../gateway/web-publish-ops.ts';
import { legacyDesignStateFilePath } from '../gateway/web-publish-legacy-path.ts';
import { WebPublishService } from '../gateway/web-publish.ts';

test('legacy design paths reject traversal and cross-workspace identifiers before reads', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'om-legacy-path-'));
  try {
    const validId = '22222222-2222-4222-8222-222222222222';
    const validPath = legacyDesignStateFilePath(root, validId);
    assert.equal(validPath, path.join(root, 'design-projects', 'deployments', `${validId}.json`));
    const invalidTargetIds = [
      '../x',
      '%2e%2e%2fx',
      '..\\x',
      'workspace/22222222-2222-4222-8222-222222222222',
      './../../../etc/passwd',
    ];
    for (const targetId of invalidTargetIds) {
      assert.equal(
        legacyDesignStateFilePath(root, targetId),
        null,
        `must reject ${targetId}`,
      );
    }
    await mkdir(path.dirname(validPath!), { recursive: true });
    await writeFile(validPath!, '{"not":"a publication"}', 'utf8');
    await atomicJson(path.join(root, 'design-projects', 'x.json'), {
      schemaVersion: 1,
      reservations: {},
      deployments: {
        'index.html': {
          projectId: '../x',
          filePath: 'index.html',
          entryPath: 'index.html',
          name: 'Outside',
          workspaceId: 'ws',
          ownerMemberId: 'member',
          resourceId: 'res',
          sourceFileId: 'sf',
          sourceKey: 'sk',
          slug: 'outside-secret',
          version: 1,
          versionId: 'ver',
          status: 'published',
          url: 'https://example.test/outside-secret',
          publishedAt: 1_700_000_000_000,
          updatedAt: 1_700_000_000_000,
          fileCount: 1,
          totalBytes: 1,
          sourceRevision: 'rev',
        },
      },
    });
    const service = new WebPublishService(root);
    assert.equal((await service.status({ kind: 'design', id: validId, entryPath: 'index.html' })).active, null);
    for (const targetId of invalidTargetIds.slice(0, 4)) {
      const status = await service.status({
        kind: 'design',
        id: targetId,
        entryPath: 'index.html',
      });
      assert.equal(
        status.active,
        null,
        `invalid target ${targetId} must not expose file contents`,
      );
    }
    const noReadService = {
      findStoredEntryPath: async () => {
        throw new Error('file read must not happen');
      },
    };
    await assert.rejects(
      () => webPublishOperation(
        new WorkspaceStore(root),
        {
          command: 'unpublish',
          targetKind: 'design',
          targetId: '../x',
        },
        'http://127.0.0.1:4173',
        noReadService as any,
      ),
      /targetId must be a UUID/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
