import assert from 'node:assert/strict';
import test from 'node:test';
import { ShelfClient } from '../src/shelf/client.js';

// Captured from amr-shelf GET /files?recursive=true&revision=1 on the Domain 3 lane.
const listing = String.raw`{"revision":"1","entries":[{"kind":"file","path":"index.html","size":159,"etag":"\"sha256:838936ee5927eed97c2dcadf849320ebbbfea084a0855908b0ed6fc706da52ac\"","contentType":"text/html"},{"kind":"file","path":"style.css","size":85,"etag":"\"sha256:9ecfd3bedaeafc325423e6fa4f3e96ae9f657c72ecc89d1d07a5a7c6c54aead7\"","contentType":"text/css"}]}`;
const sha = '838936ee5927eed97c2dcadf849320ebbbfea084a0855908b0ed6fc706da52ac';
const file = { projectId: 'sample', path: 'index.html', revision: '1' };

test('Shelf converts live list entries to CAS references for subsequent writes', async () => {
  const shelf = new ShelfClient({ baseUrl: 'http://shelf.invalid', fetch: async (url, init) => {
    if (init?.method !== 'POST') return new Response(listing);
    assert.equal(new URL(String(url)).pathname, '/v1/projects/sample/commits');
    assert.deepEqual(JSON.parse(String(init.body)).puts, [{ path: 'copy.html', blobSha256: sha }]);
    return Response.json({ revision: '2', files: JSON.parse(listing).entries });
  } });
  const { files } = await shelf.listFiles({ projectId: file.projectId, recursive: true, revision: '1' });
  assert.deepEqual(files[0], { path: file.path, sizeBytes: 159, blobSha256: sha, contentType: 'text/html' });
  assert.equal(files[1]?.blobSha256, '9ecfd3bedaeafc325423e6fa4f3e96ae9f657c72ecc89d1d07a5a7c6c54aead7');
  const result = await shelf.commit({ projectId: file.projectId, baseRevision: '1', requestId: 'copy',
    wirePuts: [{ path: 'copy.html', blobSha256: files[0]!.blobSha256 }] });
  assert.equal(result.revision, '2');
});

test('Shelf metadata accepts bare, quoted and weak SHA-256 tags without weakening outbound digest validation', async () => {
  for (const etag of [sha, '"' + sha + '"', 'W/"' + sha + '"', 'sha256:' + sha, '"sha256:' + sha + '"',
    'W/"sha256:' + sha + '"', '"sha256:' + sha.toUpperCase() + '"']) {
    const shelf = new ShelfClient({ baseUrl: 'http://shelf.invalid', fetch: async () =>
      Response.json({ path: file.path, size: 159, etag }) });
    assert.equal((await shelf.statFile(file))?.blobSha256, sha);
  }
  const shelf = new ShelfClient({ baseUrl: 'http://shelf.invalid', fetch: async () => assert.fail('invalid CAS request') });
  await assert.rejects(shelf.headBlob({ sha256: 'sha256:' + sha }), { status: 400 });
});

test('malformed Shelf validators are upstream errors, never accepted as content hashes', async () => {
  for (const etag of ['"md5:' + sha + '"', 'sha256:' + sha.slice(1), 'sha256:' + sha + '0',
    '"sha256:' + sha, 'W/sha256:' + sha, 'sha256:sha256:' + sha, 'sha256:' + 'z'.repeat(64)]) {
    const shelf = new ShelfClient({ baseUrl: 'http://shelf.invalid', fetch: async () =>
      Response.json({ path: file.path, size: 159, etag }) });
    await assert.rejects(shelf.statFile(file), { status: 502, code: 'invalid_response' });
  }
});

test('file reads round-trip the exact Shelf ETag with If-None-Match, including weak validators', async () => {
  for (const etag of ['"sha256:' + sha + '"', 'W/"sha256:' + sha + '"', '"' + sha + '"']) {
    const shelf = new ShelfClient({ baseUrl: 'http://shelf.invalid', fetch: async (_, init) => {
      const conditional = new Headers(init?.headers).get('if-none-match');
      const headers = { ETag: etag, 'X-Shelf-Revision': '1' };
      if (conditional === null) return new Response('body', { headers });
      assert.equal(conditional, etag);
      return new Response(null, { status: 304, headers });
    } });
    const read = await shelf.readFileStream(file);
    assert.equal(read.status, 'ok');
    assert.equal(read.etag, etag);
    await read.stream.cancel();
    assert.deepEqual(await shelf.readFileStream({ ...file, ifNoneMatch: read.etag }),
      { status: 'not_modified', etag, revision: '1' });
  }
});
