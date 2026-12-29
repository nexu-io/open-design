import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import { finalizeArchiveImport, uploadArchiveBlob } from '../src/archive/service.js';
import { createCollabHandlers } from '../src/collab/http.js';
import { createSqlitePgDb } from './helpers/design-db.js';
import { createMockAuthorizeDesign } from './helpers/fake-auth.js';
import { createMemoryShelf } from './helpers/memory-shelf.js';

describe('Archive import duplicate title disambiguation (OPEND-7754)', () => {
  it('appends （本地导入） suffix when importing a project with an existing title in the same workspace', async (t) => {
    const db = createSqlitePgDb(t);
    const shelf = createMemoryShelf();
    const authorize = createMockAuthorizeDesign({
      appUserId: 'u-import',
      workspaceId: 'ws-import',
      workspaceMemberId: 'm-import',
      workspaceType: 'personal',
      role: 'owner',
      effectiveWriteAccess: 'writable',
      membershipVersion: null,
    });

    // Existing cloud project titled "Portfolio"
    const collab = createCollabHandlers({ db, shelf, authorizeDesign: authorize });
    const seedRes = await collab.createProjectFromTemplate('ws-import', {
      templateId: 'portfolio',
      title: 'Portfolio',
      requestId: randomUUID(),
    });
    assert.equal(seedRes.status, 201);

    const html = Buffer.from('<!doctype html><html><body>Imported</body></html>', 'utf8');
    const sha = createHash('sha256').update(html).digest('hex');
    await uploadArchiveBlob(
      { db, shelf, authorize },
      { workspaceId: 'ws-import', sha256: sha, body: html, contentType: 'text/html' },
    );

    const first = await finalizeArchiveImport(
      { db, shelf, authorize },
      {
        workspaceId: 'ws-import',
        sourceProjectId: 'local-proj-1',
        title: 'Portfolio',
        entryPath: 'index.html',
        projectMode: 'editable',
        visibility: 'private',
        files: [{ path: 'index.html', blobSha256: sha, sizeBytes: html.byteLength, contentType: 'text/html' }],
      },
    );
    assert.equal(first.status, 'imported');
    assert.equal(first.project.title, 'Portfolio（本地导入）');

    const second = await finalizeArchiveImport(
      { db, shelf, authorize },
      {
        workspaceId: 'ws-import',
        sourceProjectId: 'local-proj-2',
        title: 'Portfolio',
        entryPath: 'index.html',
        projectMode: 'editable',
        visibility: 'private',
        files: [{ path: 'index.html', blobSha256: sha, sizeBytes: html.byteLength, contentType: 'text/html' }],
      },
    );
    assert.equal(second.status, 'imported');
    assert.equal(second.project.title, 'Portfolio（本地导入 2）');

    const unique = await finalizeArchiveImport(
      { db, shelf, authorize },
      {
        workspaceId: 'ws-import',
        sourceProjectId: 'local-proj-3',
        title: 'Brand New Deck',
        entryPath: 'index.html',
        projectMode: 'editable',
        visibility: 'private',
        files: [{ path: 'index.html', blobSha256: sha, sizeBytes: html.byteLength, contentType: 'text/html' }],
      },
    );
    assert.equal(unique.status, 'imported');
    assert.equal(unique.project.title, 'Brand New Deck');
  });
});
