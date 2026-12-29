import assert from 'node:assert/strict';
import test from 'node:test';
import { manifestDigest } from '../src/shelf/digest.js';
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

test('entry commits bind the Shelf CommitResult to the requested project, next revision and UTF-8 bytes', async () => {
  const entry = { projectId: 'sample', requestId: 'edit', baseRevision: '1', path: file.path,
    content: '<main>新</main>', async beforePost() {} };
  // amr-shelf CommitResult and FileMetadata from services/shelf/pkg/contract/contract.go.
  const edited = { path: entry.path, size: 16, contentType: 'text/html',
    etag: '"sha256:857bbfe65cf7b3351e29b8f31c5ab547b84d7a68fec070bbf0448dc157adba63"' };
  const css = { path: 'style.css', size: 159, etag: '"sha256:' + sha + '"' };
  const receipt = { revision: '2', files: [css, edited] };
  const send = (body: unknown) => new ShelfClient({ baseUrl: 'https://shelf.invalid', fetch: async (url, init) => {
    assert.equal(String(url), 'https://shelf.invalid/v1/projects/sample/commits');
    assert.equal(init?.method, 'POST');
    return Response.json(body);
  } }).commitEntry(entry);
  const expected = { projectId: entry.projectId, revision: '2' };
  assert.deepEqual(await send(receipt), expected);
  assert.deepEqual(await send(expected), expected);
  assert.deepEqual(await send({ ...receipt, projectId: 'sample' }), expected);
  const asset = { ...css, path: '资源/主题 v2/style.css' };
  assert.deepEqual(await send({ ...receipt, files: [edited, asset, css] }), expected);
  for (const path of [
    '../style.css', '/style.css', './style.css', 'assets/../style.css', 'assets/./style.css',
    'assets//style.css', 'assets/', 'assets\\style.css', 'style\0.css', 'C:/style.css',
    'file:/style.css', 'https://other/style.css', 'index.html/style.css', 'assets/ /style.css',
    'style\n.css', 'style\ud800.css', '.', '..', '',
  ]) {
    const sibling = { ...css, path };
    await assert.rejects(send({ ...receipt, files: [edited, sibling] }), { status: 502, code: 'invalid_response' }, path);
    await assert.rejects(send({ ...expected, files: [sibling, edited] }), { status: 502, code: 'invalid_response' }, path);
  }
  await assert.rejects(send({ ...receipt, files: [asset, edited, { ...css, path: '资源' }] }),
    { status: 502, code: 'invalid_response' });
  for (const invalid of [
    null, { revision: '2' }, { ...receipt, projectId: null }, { ...receipt, projectId: 'other' },
    { ...expected, files: [css] }, { ...expected, files: null },
    ...['1', '3', '02', 2, null].map(revision => ({ ...receipt, revision })),
    ...[null, {}, [], [css], [edited, edited], [edited, null], [edited, css, css],
      [edited, { ...css, size: -1 }], [edited, { ...css, etag: 'invalid' }],
      [{ ...edited, size: entry.content.length }], [{ ...edited, etag: css.etag }],
      [{ ...edited, path: 'other.html' }], [{ ...edited, contentType: 1 }],
    ].map(files => ({ ...receipt, files })),
  ]) {
    await assert.rejects(send(invalid), { status: 502, code: 'invalid_response' }, JSON.stringify(invalid));
  }
});

test('legacy manifest digests accept complete Shelf tags and reject corrupt or missing hashes', () => {
  for (const value of [sha, sha.toUpperCase(), 'sha256:' + sha, '"sha256:' + sha.toUpperCase() + '"']) {
    assert.equal(manifestDigest(value), sha);
  }
  for (const value of [null, undefined, [sha], '', 'sha256:', sha + '0', sha.slice(1), 'g' + sha.slice(1),
    '"sha256:' + sha, 'sha256:' + sha + '"', 'sha256:sha256:' + sha, 'md5:' + sha, sha + '\n']) {
    assert.throws(() => manifestDigest(value), { code: 'INVALID_ARGUMENT' });
  }
});
