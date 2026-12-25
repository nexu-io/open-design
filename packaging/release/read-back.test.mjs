import test from 'node:test';
import assert from 'node:assert/strict';
import { readBack } from './read-back.mjs';

const url = 'https://github.com/org/app/releases/download/v1/app';
const asset = 'https://release-assets.githubusercontent.com/a?token=hidden';
const redirect = location => new Response(null, { status: 302, headers: { location } });
const get = (fetchImpl, opts) => readBack(url, { maxBytes: 3, fetchImpl, ...opts });

test('anonymous, manually restricted redirects and bounded backoff', async () => {
  const waits = [];
  const queue = [404, 503, 500];
  const result = await get(async (u, opts) => {
    assert.equal(opts.credentials, 'omit');
    assert.equal(opts.redirect, 'manual');
    assert.deepEqual(opts.headers, { 'Accept-Encoding': 'identity' });
    if (queue.length) return new Response(null, { status: queue.shift() });
    return u.href === url ? redirect(asset) : new Response('abc');
  }, { sleep: ms => waits.push(ms), size: 3,
    sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' });
  assert.equal(result.toString(), 'abc');
  assert.deepEqual(waits, [5000, 15000, 45000]);
});

test('bad bytes, bounds, status and redirects never retry', async () => {
  for (const [response, options, message] of [
    [new Response('abc'), { sha256: '0'.repeat(64) }, /digest/],
    [new Response('a'), { size: 3 }, /length/],
    [new Response('a', { headers: { 'content-length': '4' } }), {}, /length/],
    [new Response('abcd'), {}, /too large/],
    [new Response(null, { status: 403 }), {}, /403/],
    [redirect('https://github.com.evil.test'), {}, /redirect/],
    [redirect(asset.replace('https:', 'http:')), {}, /redirect/],
    [null, {}, /request failed/],
  ]) await assert.rejects(get(async () => {
    if (!response) throw Error(asset);
    return response;
  }, { ...options, sleep: assert.fail }), message);
  await assert.rejects(get(async () => redirect(asset)), /redirect/);
  await assert.rejects(get(assert.fail, { maxBytes: NaN }), /bounds/);
  await assert.rejects(readBack('http://example.org', { maxBytes: 1 }), /URL/);
});

test('a timeout exhausts exactly four attempts', async () => {
  let count = 0;
  const keepAlive = setInterval(() => {}, 1000);
  try {
    await assert.rejects(get(async (_, { signal }) => {
      count++;
      await new Promise(resolve => signal.addEventListener('abort', resolve));
      throw signal.reason;
    }, { timeoutMs: 5, sleep() {} }), /exhausted/);
    assert.equal(count, 4);
  } finally { clearInterval(keepAlive); }
});

test('allow public GitHub API filters and reject query strings on asset URLs', async () => {
  const opts = { maxBytes: 2, fetchImpl: async () => new Response('[]') };
  assert.equal(String(await readBack('https://api.github.com/repos/org/app/actions/runs?branch=next', opts)), '[]');
  await assert.rejects(readBack(url + '?private=1', opts), /Invalid public URL/);
});

test('gzip transfer length is independent of the decoded size, limit and digest', async () => {
  const { gzipSync } = await import('node:zlib');
  const response = text => async () => {
    const wire = gzipSync(text);
    return new Response(new Blob([wire]).stream().pipeThrough(new DecompressionStream('gzip')), {
      headers: { 'content-length': String(wire.length), 'content-encoding': 'gzip' },
    });
  };
  const sha256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  assert.equal(String(await get(response('abc'), { size: 3, sha256 })), 'abc');
  await assert.rejects(get(response('ab'), { size: 3 }), /length mismatch/);
  await assert.rejects(get(response('abd'), { sha256 }), /digest mismatch/);
  await assert.rejects(get(response('a'.repeat(4096)), { maxBytes: 100 }), /too large/);
  await assert.rejects(get(async () => new Response('abc', { headers: { 'content-length': '2' } })), /length mismatch/);
});
