// Adapted from OpenTV scripts/release/{r2,verify-public}.ts (Apache-2.0).
// Restrict both ends to a single prefix. No unconditional copy or implicit credentials.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export function check(ok, reason) {
  if (!ok) throw Error(reason);
}

export const roots = Object.freeze({
  test: 'https://desktop-updates-test.open-design.ai/next/',
  beta: 'https://desktop-updates.open-design.ai/next/',
});

export function scope({ channel, bucket, prefix, publicRoot }) {
  check(['test', 'beta'].includes(channel) && /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket ?? '') &&
    prefix === 'next/' && publicRoot === roots[channel], 'Invalid bucket or prefix');
  return name => {
    check(name.split('/').every(part => /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(part)), 'Unsafe object name');
    return prefix + name;
  };
}

export async function retryPublic(run, backoff = [2000, 5000]) {
  for (let attempt = 0; ; attempt++) {
    try { return await run(); }
    catch (error) {
      if (attempt >= backoff.length) throw error;
      await delay(backoff[attempt]);
    }
  }
}

// Anonymous, bounded GET even on a chunked response. Never forward an origin session.
function anonymousRequest(url, { method, headers, signal }) {
  return new Promise((resolve, reject) => {
    httpsRequest(url, { method, headers, signal, agent: false, rejectUnauthorized: true }, response => {
      const body = method === 'HEAD' ? null : Readable.toWeb(response);
      if (!body) response.resume();
      resolve({ status: response.statusCode, headers: new Headers(response.headers), body });
    }).on('error', reject).end();
  });
}

export async function downloadPublic(url, size, cache, request = anonymousRequest) {
  const get = (method, headers) => request(url, {
    method, headers, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(180000),
  });
  const head = await get('HEAD');
  check(head.status === 200 && Number(head.headers.get('content-length')) === size, 'Public size mismatch');
  if (url.pathname.endsWith('.zip')) {
    const range = await get('GET', { Range: 'bytes=0-0' });
    await range.body?.cancel();
    check(range.status === 206 && range.headers.get('content-range') === 'bytes 0-0/' + size, 'Missing ZIP range');
  }
  const response = await get('GET');
  if (response.status !== 200 || (cache && response.headers.get('cache-control') !== cache)) {
    await response.body?.cancel();
    throw Error('Public status or cache mismatch');
  }
  const hash = createHash('sha256');
  let count = 0;
  for await (const chunk of response.body) {
    count += chunk.length;
    check(count <= size, 'Public overflow');
    hash.update(chunk);
  }
  check(count === size, 'Public truncation');
  return hash.digest('hex');
}

export function r2Store(config, execute = spawnSync) {
  const { bucket, endpoint, publicRoot, env, prefix } = config;
  const key = scope(config);
  check(/^https:\/\/[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/.test(endpoint) &&
    env && typeof env === 'object', 'Invalid release transport');
  function aws(operation, path, args) {
    const name = path.slice(prefix.length);
    check(path.startsWith(prefix) && key(name) === path, 'Outside authorized prefix');
    const result = execute('aws', ['s3api', operation, '--bucket', bucket, '--key', path,
      '--endpoint-url', endpoint, '--region', 'auto', '--output', 'json', ...args], {
      encoding: 'utf8', timeout: 180000,
      env: { ...env, AWS_MAX_ATTEMPTS: '1', AWS_EC2_METADATA_DISABLED: 'true',
        AWS_SHARED_CREDENTIALS_FILE: '/dev/null', AWS_CONFIG_FILE: '/dev/null' },
    });
    if (result.status === 0) return JSON.parse(result.stdout);
    if (operation === 'get-object' && /\(NoSuchKey\)/.test(result.stderr)) return null;
    throw Error('Conditional store operation failed: ' + operation);
  }
  function temp(run) {
    const dir = mkdtempSync(join(tmpdir(), 'next-sync-'));
    try { return run(join(dir, 'object')); }
    finally { rmSync(dir, { force: true, recursive: true }); }
  }
  return {
    get(path, limit) {
      return temp(file => {
        const result = aws('get-object', path, ['--range', 'bytes=0-' + limit, file]);
        if (!result) return null;
        check(result.ETag, 'Missing ETag');
        const bytes = readFileSync(file);
        check(bytes.length <= limit, 'Origin overflow');
        return { bytes, etag: result.ETag };
      });
    },
    put(path, bytes, etag, cache) {
      temp(file => {
        writeFileSync(file, bytes, { mode: 0o600 });
        const headers = path.endsWith('.json') ? ['--content-type', 'application/json'] :
          ['--content-type', 'application/octet-stream', '--content-disposition', 'attachment'];
        aws('put-object', path, ['--body', file, ...headers, '--cache-control', cache,
          ...(etag ? ['--if-match', etag] : ['--if-none-match', '*'])]);
      });
    },
    publicDigest(path, size, cache) {
      check(path === key(path.slice(prefix.length)), 'Outside authorized prefix');
      return downloadPublic(new URL(path.slice(prefix.length), publicRoot), size, cache);
    },
  };
}
