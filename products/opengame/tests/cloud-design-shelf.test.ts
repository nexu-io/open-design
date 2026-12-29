// Cloud Design Studio storage (OPEND-6489): design records stay with the service while project files live in Shelf,
// one Shelf project per design project, and each version names the Shelf revision its files were saved at.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { DesignError, designHttp, designPreviewBody, designProjectsFor, diskDesignRecords, dispatchDesignTool } from '../design-projects.ts';
import { loadShelfSdk, type ShelfClient } from '../gateway/cloud/shelf/client.ts';
import { shelfDesignAssets, shelfDesignFiles } from '../gateway/cloud/shelf/design-files.ts';
import { shelfDesignExports } from '../gateway/cloud/shelf/design-exports.ts';
import type { DesignExportIndex, StoredDesignExport } from '../src/contracts/design-store.ts';
import { libraryStorageLimit } from '../src/services/shelf-asset-store.ts';

/** A Shelf stand-in with revisions, request deduplication and base-revision checks, as Shelf has. */
function fakeShelf() {
  const { ShelfError } = loadShelfSdk();
  const projects = new Map<string, Map<string, Buffer>[]>();
  const requests = new Map<string, unknown>();
  const commits: { puts: string[]; deletes: string[] }[] = [];
  /** Shelf projects that are unavailable for now. */
  const down = new Set<string>();
  const etag = (body: Buffer) => `e-${body.length}-${body.toString('base64').slice(0, 12)}`;
  const at = (projectId: string, revision?: string) => {
    if (down.has(projectId)) throw new ShelfError('unavailable', 'Shelf is unavailable');
    const revisions = projects.get(projectId);
    if (!revisions) throw new ShelfError('not_found', 'project not found');
    const index = revision === undefined ? revisions.length - 1 : Number(revision) - 1;
    if (!revisions[index]) throw new ShelfError('not_found', 'revision not found');
    return { files: revisions[index], revision: String(index + 1) };
  };
  const client = {
    async createProject(input: { requestId: string; files?: { path: string; body: Uint8Array | string }[] }) {
      const seen = requests.get(input.requestId);
      if (seen) return seen;
      const projectId = `shelf-${projects.size + 1}`;
      projects.set(projectId, [new Map((input.files ?? []).map(file => [file.path, Buffer.from(file.body)]))]);
      const result = { projectId, revision: '1' };
      requests.set(input.requestId, result);
      return result;
    },
    async commit(input: { projectId: string; requestId: string; baseRevision?: string; puts: { path: string; body: Uint8Array | string }[]; deletes?: string[] }) {
      const seen = requests.get(input.requestId);
      if (seen) return seen;
      const current = at(input.projectId);
      if (input.baseRevision !== undefined && current.revision !== input.baseRevision) throw new ShelfError('conflict', 'base revision moved');
      const next = new Map(current.files);
      for (const file of input.puts) next.set(file.path, Buffer.from(file.body));
      for (const file of input.deletes ?? []) next.delete(file);
      projects.get(input.projectId)!.push(next);
      commits.push({ puts: input.puts.map(file => file.path), deletes: input.deletes ?? [] });
      const result = { revision: String(projects.get(input.projectId)!.length), files: [] };
      requests.set(input.requestId, result);
      return result;
    },
    async read(input: { projectId: string; path: string; revision?: string }) {
      const { files, revision } = at(input.projectId, input.revision);
      const body = files.get(input.path);
      if (!body) throw new ShelfError('not_found', 'file not found');
      return { status: 'ok', body: new Uint8Array(body), revision, etag: etag(body), contentType: 'application/octet-stream' };
    },
    async getRevision(input: { projectId: string }) {
      return { revision: at(input.projectId).revision };
    },
    async list(input: { projectId: string; revision?: string }) {
      const { files, revision } = at(input.projectId, input.revision);
      return { revision, entries: [...files].map(([filePath, body]) => ({ kind: 'file', path: filePath, size: body.length, etag: etag(body) })) };
    },
  } as unknown as ShelfClient;
  return { client, projects, commits, down };
}

/** The PostgreSQL export index, in memory. */
function memoryExportIndex() {
  const rows: StoredDesignExport[] = [];
  const index: DesignExportIndex = {
    async add(entry) { rows.push(entry); },
    async read(exportId) { return rows.find(row => row.record.exportId === exportId) ?? null; },
    async latest(projectId, format) {
      return rows.filter(row => row.record.projectId === projectId && row.record.format === format)
        .sort((a, b) => b.record.createdAt - a.record.createdAt)[0] ?? null;
    },
    async removeProject(projectId) {
      for (let i = rows.length - 1; i >= 0; i--) if (rows[i]!.record.projectId === projectId) rows.splice(i, 1);
    },
  };
  return { rows, index };
}

async function cloudDesigns() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'og-design-shelf-'));
  const shelf = fakeShelf();
  const service = designProjectsFor(dir);
  const records = diskDesignRecords(path.join(dir, 'design'));
  /** Record saves that fail, as a database write can after the Shelf step succeeded. */
  const failSaves = { count: 0 };
  const failVersions = { count: 0 };
  const exportIndex = memoryExportIndex();
  /** The person's asset library in Shelf: an image, and a video over the import limit. */
  const assetBytes = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const library = await shelf.client.createProject({ requestId: 'library', files: [
    { path: 'v/hero-shot.png', body: assetBytes },
    { path: 'v/launch.mp4', body: Buffer.from('not really 30 MB') },
  ] });
  /** The fake's etag of the image; versions recorded at revision 99 point at a revision Shelf has pruned (OPEND-6655). */
  const assetEtag = `e-${assetBytes.length}-${assetBytes.toString('base64').slice(0, 12)}`;
  const libraryFiles: Record<string, { filename: string; sizeBytes: number; path: string; revision?: string; etag?: string }> = {
    'ver-12345678': { filename: 'hero-shot.png', sizeBytes: assetBytes.length, path: 'v/hero-shot.png' },
    'ver-pruned00': { filename: 'hero-shot.png', sizeBytes: assetBytes.length, path: 'v/hero-shot.png', revision: '99', etag: assetEtag },
    'ver-changed0': { filename: 'hero-shot.png', sizeBytes: assetBytes.length, path: 'v/hero-shot.png', revision: '99', etag: 'e-stale' },
    'ver-big00000': { filename: 'launch.mp4', sizeBytes: 30 * 1024 * 1024, path: 'v/launch.mp4' },
    'ver-pdf00000': { filename: 'brief.pdf', sizeBytes: 1024, path: 'v/brief.pdf' },
  };
  const libraryReads: string[] = [];
  const readingClient = { ...shelf.client, read: async (input: { path: string }) => { libraryReads.push(input.path); return shelf.client.read(input as never); } } as ShelfClient;
  service.setStores({
    records: { ...records, save: async project => { if (failSaves.count > 0) { failSaves.count--; throw new Error('database unavailable'); } return records.save(project); },
      addVersion: async (id, version) => { if (failVersions.count > 0) { failVersions.count--; throw new Error('database unavailable'); } return records.addVersion(id, version); } },
    files: shelfDesignFiles({ client: shelf.client, ownerKey: 'ws/w1/u/u1' }),
    exports: shelfDesignExports({ client: shelf.client, ownerKey: 'ws/w1/u/u1', index: exportIndex.index }),
    previewBase: projectId => `https://preview.example/motion-api/design/raw/${projectId}/~t/token/`,
    readAsset: shelfDesignAssets({
      client: readingClient,
      versionFile: async (assetId, versionId) => {
        const file = assetId === 'asset-1' ? libraryFiles[versionId] : undefined;
        return file ? {
          filename: file.filename, sizeBytes: file.sizeBytes,
          shelf: { projectId: library.projectId, path: file.path, revision: file.revision ?? '1', ...(file.etag ? { etag: file.etag } : {}) },
        } : null;
      },
    }),
    local: false,
  });
  return { dir, shelf, service, failSaves, failVersions, exportIndex, assetBytes, libraryReads };
}

test('cloud design projects keep files in Shelf and versions by Shelf revision', async () => {
  const { dir, shelf, service } = await cloudDesigns();
  try {
    const created = await service.create({ requestId: 'create-1', scenario: 'web', title: 'Launch page' });
    assert.equal(shelf.projects.size, 2, 'one Shelf project per design project, beside the library');
    assert.equal((await service.create({ requestId: 'create-1', scenario: 'web', title: 'Launch page' })).id, created.id, 'a retried create returns the same project');
    assert.equal(shelf.projects.size, 2);
    assert.equal(created.previewBase, `https://preview.example/motion-api/design/raw/${created.id}/~t/token/`);
    assert.equal(created.previewUrl, `${created.previewBase}${created.entry}`);
    assert.equal((created as Record<string, unknown>).shelfProjectId, undefined, 'the Shelf project stays internal');
    assert.equal(created.revision, '1');
    assert.ok(created.files.some(file => file.path === created.entry));

    const firstHtml = (await service.readRawFile(created.id, created.entry)).body.toString();
    const written = await service.write(created.id, {
      requestId: 'write-1', expectedRevision: created.revision, files: [{ path: created.entry, content: '<h1>Second</h1>' }],
    });
    assert.equal(written.project.revision, '2');
    assert.equal(written.version.revision, '2');
    await assert.rejects(service.write(created.id, {
      requestId: 'write-2', expectedRevision: created.revision, files: [{ path: created.entry, content: '<h1>Stale</h1>' }],
    }), (error: unknown) => error instanceof DesignError && error.code === 'VERSION_CONFLICT', 'a write based on an older revision is refused');

    // Earlier versions are read back from Shelf by revision and restored by a new commit.
    const { versions } = await service.listVersions(created.id);
    const first = versions.find(version => version.revision === '1')!;
    assert.equal((await service.readRawFile(created.id, created.entry, first.id)).body.toString(), firstHtml);
    assert.equal((await service.readRawFile(created.id, created.entry)).body.toString(), '<h1>Second</h1>');
    const restored = await service.restoreVersion(created.id, first.id, { requestId: 'restore-1', expectedRevision: '2' });
    assert.equal(restored.changed, true);
    assert.deepEqual(shelf.commits.at(-1), { puts: [created.entry], deletes: [] }, 'a restore writes back only the files that differ');
    assert.equal(restored.project.revision, '3');
    assert.equal((await service.readRawFile(created.id, created.entry)).body.toString(), firstHtml);

    const renamed = await service.rename(created.id, { title: 'Renamed', requestId: 'rename-1' });
    assert.equal(renamed.title, 'Renamed');
    const copy = await service.duplicate(created.id, { requestId: 'dup-1' });
    assert.notEqual(copy.id, created.id);
    assert.equal(shelf.projects.size, 3, 'a copy gets its own Shelf project');
    assert.equal((await service.readRawFile(copy.id, copy.entry)).body.toString(), firstHtml);
    assert.deepEqual((await service.list()).map(project => project.id).sort(), [created.id, copy.id].sort());

    await service.trash(copy.id, 'trash-1');
    assert.deepEqual((await service.list({ trashed: true })).map(project => project.id), [copy.id]);
    await service.remove(copy.id, 'remove-1');
    assert.deepEqual((await service.list()).map(project => project.id), [created.id]);
    await assert.rejects(service.readRawFile(copy.id, copy.entry), (error: unknown) => error instanceof DesignError && error.code === 'NOT_FOUND');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a create retried after a failure part-way keeps one Shelf project', async () => {
  const { dir, shelf, service, failSaves, failVersions } = await cloudDesigns();
  try {
    failSaves.count = 1;
    await assert.rejects(service.create({ requestId: 'create-retry', scenario: 'web', title: 'Retry' }), /database unavailable/);
    assert.equal(shelf.projects.size, 2, 'the files were stored before the record failed');
    failVersions.count = 1;
    await assert.rejects(service.create({ requestId: 'create-retry', scenario: 'web', title: 'Retry' }), /database unavailable/);
    const created = await service.create({ requestId: 'create-retry', scenario: 'web', title: 'Retry' });
    assert.equal(shelf.projects.size, 2, 'the retry reuses the Shelf project');
    assert.equal((await service.listVersions(created.id)).versions.length, 1);
    assert.equal((await service.readRawFile(created.id, created.entry)).body.length > 0, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the project list still shows a project whose Shelf files are unavailable for now', async () => {
  const { dir, shelf, service } = await cloudDesigns();
  try {
    const reachable = await service.create({ requestId: 'list-1', scenario: 'web', title: 'Reachable' });
    const unreachable = await service.create({ requestId: 'list-2', scenario: 'web', title: 'Unreachable' });
    shelf.down.add('shelf-3');
    const listed = await service.list();
    assert.deepEqual(listed.map(project => project.id).sort(), [reachable.id, unreachable.id].sort());
    assert.equal(listed.find(project => project.id === unreachable.id)?.revision, '1', 'it shows its current version');
    await assert.rejects(service.get(unreachable.id), (error: unknown) => error instanceof DesignError && error.status === 503);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cloud comments are kept in the record store and count as open comments', async () => {
  const { dir, service } = await cloudDesigns();
  try {
    const created = await service.create({ requestId: 'c-1', scenario: 'web', title: 'Commented' });
    const anchor = { filePath: created.entry, viewport: { id: 'desktop' as const, width: 1280, height: 800 }, region: { x: 10, y: 20, width: 100, height: 50 } };
    const { comment } = await service.createComment(created.id, { text: 'Bigger title', anchor, expectedRevision: created.revision, requestId: 'cm-1' });
    assert.equal((await service.get(created.id)).openComments, 1);
    assert.deepEqual((await service.listComments(created.id)).comments.map(item => item.id), [comment.id]);
    await service.updateComment(created.id, comment.id, { status: 'resolved', expectedCommentRevision: comment.commentRevision });
    assert.equal((await service.state(created.id)).openComments, 0);
    await assert.rejects(service.renderCommentPreview(created.id, comment.id),
      (error: unknown) => error instanceof DesignError && error.status === 501, 'the cloud renders no comment snapshots');
    await service.deleteComment(created.id, comment.id);
    assert.deepEqual((await service.listComments(created.id)).comments, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cloud exports are kept in their own Shelf project and read back from any replica', async () => {
  const { dir, shelf, service, exportIndex } = await cloudDesigns();
  try {
    const created = await service.create({ requestId: 'e-1', scenario: 'web', title: 'Exported' });
    const exported = await service.exportProject(created.id, { format: 'html' });
    const saved = await service.saveExportRecord(created.id, exported, { format: 'html', projectRevision: exported.projectRevision });
    assert.equal(shelf.projects.size, 3, 'exports go to a Shelf project of their own, not the design files');
    const again = await service.saveExportRecord(created.id, exported, { format: 'html', projectRevision: exported.projectRevision });
    assert.equal(shelf.projects.size, 3, 'later exports reuse it');
    assert.equal((await service.listVersions(created.id)).versions.length, 1, 'an export is not a design version');

    const read = await service.readExportRecord(saved.exportId, created.id);
    assert.deepEqual(read.data, exported.data);
    assert.equal(read.record.filename, exported.filename);
    assert.equal((await service.findLatestExport(created.id, 'html'))?.record.exportId, again.exportId);
    await assert.rejects(service.readExportRecord(saved.exportId, 'c2c86ddd-8b4d-4e14-ac5d-b5bcdb50e435'),
      (error: unknown) => error instanceof DesignError && error.code === 'NOT_FOUND');

    for (const format of ['pdf', 'png', 'pptx'] as const) {
      await assert.rejects(service.exportProject(created.id, { format }),
        (error: unknown) => error instanceof DesignError && error.status === 501, `${format} needs a headless browser`);
    }
    await assert.rejects(service.saveExportRecord(created.id, exported, { format: 'html', outputPath: path.join(dir, 'out.html') }),
      (error: unknown) => error instanceof DesignError && error.status === 501, 'the cloud writes no export to a file path');

    // A copy keeps its exports apart from the original's.
    const copy = await service.duplicate(created.id, { requestId: 'e-dup' });
    await service.saveExportRecord(copy.id, exported, { format: 'html' });
    assert.equal(shelf.projects.size, 5, 'the copy gets its own files and its own exports');

    // An export made in the editor is kept too, and its download comes back from the kept bytes.
    const server = http.createServer(async (req, res) => {
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const body = await new Promise<string>(resolve => { let text = ''; req.on('data', c => { text += c; }); req.on('end', () => resolve(text)); });
      if (!await designHttp(req, res, url, dir, 'http://127.0.0.1', async () => (body ? JSON.parse(body) : {}))) res.writeHead(404).end();
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()));
    try {
      const { port } = server.address() as { port: number };
      const response = await fetch(`http://127.0.0.1:${port}/api/design/projects/${created.id}/export`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ format: 'zip' }),
      });
      assert.equal(response.status, 200);
      const exportId = response.headers.get('x-openmotion-export-id')!;
      assert.ok(exportId, 'the response names the kept export');
      const bytes = Buffer.from(await response.arrayBuffer());
      assert.deepEqual((await service.readExportRecord(exportId, created.id)).data, bytes);
      const download = await fetch(`http://127.0.0.1:${port}/api/design/projects/${created.id}/exports/${exportId}`);
      assert.equal(download.status, 200);
      assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes);
    } finally {
      server.close();
    }

    await service.trash(created.id, 'e-trash');
    await service.remove(created.id, 'e-remove');
    assert.equal(exportIndex.rows.filter(row => row.record.projectId === created.id).length, 0, 'a deleted project forgets its exports');
    await assert.rejects(service.readExportRecord(saved.exportId), (error: unknown) => error instanceof DesignError && error.code === 'NOT_FOUND');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('cloud asset imports read the asset bytes from the library, never a local file', async () => {
  const { dir, service, assetBytes, libraryReads } = await cloudDesigns();
  try {
    const created = await service.create({ requestId: 'a-1', scenario: 'web', title: 'With image' });
    await assert.rejects(service.importBinaryFile(created.id, { requestId: 'a-local', expectedRevision: created.revision, sourcePath: path.join(dir, 'x.png') }),
      (error: unknown) => error instanceof DesignError && error.status === 501);
    const importAsset = (args: Record<string, unknown>) => dispatchDesignTool('motion_design_edit', {
      action: 'import_asset', projectId: created.id, ...args,
    }, dir, '', () => { throw new Error('the desktop resolver is not used in the cloud'); });
    const imported = await importAsset({ requestId: 'a-2', expectedRevision: created.revision, assetId: 'asset-1', versionId: 'ver-12345678' }) as {
      path: string; project: { revision: string };
    };
    assert.equal(imported.path, 'assets/hero-shot-ver-1234.png');
    assert.deepEqual((await service.readRawFile(created.id, imported.path)).body, assetBytes);
    assert.deepEqual(libraryReads, ['v/hero-shot.png']);
    // Versions too large or of an unsupported type are refused before their bytes are read.
    for (const versionId of ['ver-big00000', 'ver-pdf00000']) {
      await assert.rejects(importAsset({ requestId: `a-${versionId}`, expectedRevision: imported.project.revision, assetId: 'asset-1', versionId }),
        (error: unknown) => error instanceof DesignError && error.code === 'INVALID_ARGUMENT');
    }
    assert.deepEqual(libraryReads, ['v/hero-shot.png'], 'refused versions are never read');
    await assert.rejects(importAsset({ requestId: 'a-3', expectedRevision: imported.project.revision, assetId: 'asset-2', versionId: 'ver-12345678' }),
      (error: unknown) => error instanceof DesignError && error.code === 'NOT_FOUND');
    // A version whose recorded revision Shelf pruned imports the unchanged file from the latest revision (OPEND-6655);
    // when the file there is a different one, the import is refused as not found.
    const fallback = await importAsset({ requestId: 'a-4', expectedRevision: imported.project.revision, assetId: 'asset-1', versionId: 'ver-pruned00' }) as {
      path: string; project: { revision: string };
    };
    assert.deepEqual((await service.readRawFile(created.id, fallback.path)).body, assetBytes);
    await assert.rejects(importAsset({ requestId: 'a-5', expectedRevision: fallback.project.revision, assetId: 'asset-1', versionId: 'ver-changed0' }),
      (error: unknown) => error instanceof DesignError && error.code === 'NOT_FOUND');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a comment thumbnail page scrolls itself to where the comment was made', () => {
  const page = Buffer.from('<html><head></head><body style="min-height:100vh"></body></html>');
  const body = (query: string) => designPreviewBody(page, 'text/html; charset=utf-8', new URLSearchParams(query)).toString();
  assert.match(body('thumb=1&scrollY=1200'), /data-om-thumb-guard[\s\S]*scrollTo\(\{top:1200,/);
  for (const query of ['thumb=1', 'thumb=1&scrollY=1e3', 'thumb=1&scrollY=-5', 'thumb=1&scrollY=12</script>', 'scrollY=1200']) {
    assert.doesNotMatch(body(query), /data-om-thumb-scroll/, query);
  }
});

test('cloud design applyDesignSystem commits DESIGN.md + tokens.css + linked entry to Shelf with optimistic concurrency', async () => {
  const { dir, shelf, service } = await cloudDesigns();
  try {
    const created = await service.create({ requestId: 'ds-shelf-create', scenario: 'prototype', title: 'Cloud Shelf App' });
    assert.equal(created.designSystemId, null);

    const applied = await service.applyDesignSystem(created.id, 'stripe', {
      requestId: 'ds-shelf-apply-1',
      expectedRevision: created.revision,
    });
    assert.equal(applied.designSystemId, 'stripe');
    assert.equal(applied.project.designSystemId, 'stripe');
    assert.equal(applied.linkedEntry, 'index.html');
    assert.deepEqual(applied.files.sort(), ['DESIGN.md', 'index.html', 'tokens.css']);
    assert.notEqual(applied.revision, created.revision);

    // Check Shelf commit directly
    assert.ok(shelf.commits.some(c => c.puts.includes('DESIGN.md') && c.puts.includes('tokens.css') && c.puts.includes('index.html')));
    const html = (await service.readFile(created.id, 'index.html')).content;
    assert.match(html, /href="\.\/tokens\.css"/);

    // Stale expectedRevision fails with 409 VERSION_CONFLICT without mutating Shelf.
    const commitCountBefore = shelf.commits.length;
    await assert.rejects(
      () => service.applyDesignSystem(created.id, 'apple', {
        requestId: 'ds-shelf-apply-stale',
        expectedRevision: created.revision,
      }),
      (error: unknown) => error instanceof DesignError && error.code === 'VERSION_CONFLICT',
    );
    assert.equal(shelf.commits.length, commitCountBefore);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('OPEND-9284: shelfDesignAssets maps Shelf file_bytes 413 to DesignError INVALID_ARGUMENT 413 instead of 503', async () => {
  const reader = shelfDesignAssets({
    client: {} as ShelfClient,
    versionFile: async () => { throw libraryStorageLimit(undefined, 'file_bytes'); },
  });
  await assert.rejects(
    () => reader({ assetId: '66666666-6666-4666-8666-666666666666', versionId: '77777777-7777-4777-8777-777777777777' }),
    (error: unknown) => error instanceof DesignError && error.code === 'INVALID_ARGUMENT' && error.status === 413,
  );
});
