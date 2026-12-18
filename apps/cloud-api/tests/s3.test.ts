import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingHttpHeaders, type RequestListener } from 'node:http';
import test, { type TestContext } from 'node:test';
import { corsOrigins, initS3 } from '../src/db/init-s3.js';
import { createProbes } from '../src/health.js';
import { createRuntimeFromEnv } from '../src/runtime.js';
import { createS3Client, s3Options } from '../src/storage/s3.js';

const credentials = { S3_ACCESS_KEY_ID: 'access', S3_SECRET_ACCESS_KEY: 'secret' };
async function serve(t: TestContext, handler: RequestListener) {
  const server = createServer(handler).listen(0, '127.0.0.1');
  t.after(() => { server.close(); });
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address === 'object');
  return 'http://127.0.0.1:' + address.port;
}

// Reconstruct the canonical request from what the server actually received.
function verify(method: string, url: URL, headers: IncomingHttpHeaders = {}, body: string | Buffer = '') {
  const auth = headers.authorization;
  const query = url.searchParams;
  const date = String(headers['x-amz-date'] ?? query.get('X-Amz-Date'));
  const scope = date.slice(0, 8) + '/us-east-1/s3/aws4_request';
  const signed = auth?.match(/SignedHeaders=([^,]+)/)?.[1] ?? 'host';
  const signature = auth?.split('Signature=')[1] ?? query.get('X-Amz-Signature');
  const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
  if (auth) {
    assert.equal(headers['x-amz-content-sha256'], sha(body));
    assert(auth.includes('Credential=access/' + scope));
  } else {
    assert.equal(query.get('X-Amz-Credential'), 'access/' + scope);
    assert.equal(query.get('X-Amz-SignedHeaders'), 'host');
  }
  query.delete('X-Amz-Signature');
  query.sort();
  const fields = signed.split(';').map(h => h + ':' + (h === 'host' ? url.host : headers[h])).join('\n');
  const canonical = [method, url.pathname, query.toString(), fields, '', signed, auth ? sha(body) : 'UNSIGNED-PAYLOAD'].join('\n');
  let key: Buffer = Buffer.from('AWS4secret');
  for (const part of scope.split('/')) key = createHmac('sha256', key).update(part).digest();
  const input = ['AWS4-HMAC-SHA256', date, scope, sha(canonical)].join('\n');
  assert.equal(signature, createHmac('sha256', key).update(input).digest('hex'));
}

test('init creates a missing bucket, signs CORS with MD5, and probes the internal endpoint', async t => {
  const requests: string[] = [];
  let exists = false;
  let xml = '';
  const endpoint = await serve(t, async (req, res) => {
    requests.push(req.method + ' ' + req.url);
    let body = '';
    for await (const chunk of req) body += chunk;
    verify(req.method!, new URL(req.url!, 'http://' + req.headers.host), req.headers, body);
    if (body) {
      xml = body;
      assert.equal(req.headers['content-md5'], createHash('md5').update(xml).digest('base64'));
    } else if (req.method === 'PUT') exists = true;
    res.writeHead(exists ? 204 : 404).end();
  });
  const env = { ...credentials, S3_ENDPOINT: endpoint, PREVIEW_PUBLIC_ORIGIN: 'https://preview.example',
    S3_CORS_ALLOWED_ORIGINS: ' https://PREVIEW.example:443/,ftp://bad, https://a.test,invalid,https://a.test/path' };
  assert.deepEqual(corsOrigins(env), ['http://127.0.0.1:4173', 'https://preview.example', 'https://a.test']);
  await initS3(env);
  await initS3({ ...env, S3_SKIP_CORS: 'true' });
  await createProbes(env).storage!(AbortSignal.timeout(1000));
  assert.deepEqual(requests, ['HEAD /opendesign', 'PUT /opendesign', 'PUT /opendesign?cors=', 'HEAD /opendesign', 'HEAD /opendesign']);
  for (const [tag, values] of Object.entries({
    AllowedOrigin: corsOrigins(env), AllowedMethod: ['GET', 'HEAD', 'PUT'],
    AllowedHeader: ['Range', 'If-None-Match', 'If-Match', 'Content-Type', 'Content-Length'],
    ExposeHeader: ['Content-Range', 'Content-Length', 'Accept-Ranges', 'ETag', 'Content-Type'], MaxAgeSeconds: ['3600'],
  })) {
    assert.deepEqual([...xml.matchAll(new RegExp('<' + tag + '>(.*?)</' + tag + '>', 'g'))].map(m => m[1]), values);
  }
});

test('only creates after 404 and only accepts owned bucket conflicts', async t => {
  let status = 404;
  let code = 'BucketAlreadyOwnedByYou';
  let puts = 0;
  const endpoint = await serve(t, (req, res) => {
    if (req.method === 'HEAD') return res.writeHead(status).end();
    puts++;
    res.writeHead(409).end('<Error><Code>' + code + '</Code></Error>');
  });
  const env = { ...credentials, S3_ENDPOINT: endpoint, S3_SKIP_CORS: 'true' };
  await initS3(env);
  code = 'BucketAlreadyExists';
  await assert.rejects(initS3(env), /409/);
  status = 403;
  await assert.rejects(initS3(env), /403/);
  assert.equal(puts, 2);
});

test('public PUT and GET signatures cover the public host, addressing style and escaped bytes', async () => {
  for (const style of ['true', 'false']) {
    const client = createS3Client(s3Options({ ...credentials, S3_FORCE_PATH_STYLE: style,
      S3_ENDPOINT: 'http://rustfs:9000', S3_PUBLIC_ENDPOINT: 'https://s3.example:8443' }));
    const key = "a/文 +!'()*%";
    for (const method of ['GET', 'PUT']) {
      const url = new URL(await (method === 'GET' ? client.presignGetObject(key, 60) : client.presignPutObject(key, 60)));
      assert.equal(url.host, (style === 'false' ? 'opendesign.' : '') + 's3.example:8443');
      assert.equal(url.pathname, (style === 'true' ? '/opendesign' : '') + '/a/%E6%96%87%20%2B%21%27%28%29%2A%25');
      assert.equal(url.searchParams.get('X-Amz-Expires'), '60');
      verify(method, url);
    }
    await assert.rejects(client.presignPutObject('../bad'));
    await assert.rejects(client.presignGetObject(key, 604801));
  }
});

test('signed internal HEAD and GET stream objects and distinguish missing keys', async t => {
  const endpoint = await serve(t, (req, res) => {
    verify(req.method!, new URL(req.url!, 'http://' + req.headers.host), req.headers);
    if (req.url !== '/opendesign/a%20b') return res.writeHead(404).end();
    res.writeHead(200, { 'Content-Length': 3, ETag: '"abc"' }).end('abc');
  });
  const client = createS3Client(s3Options({ ...credentials, S3_ENDPOINT: endpoint, S3_PUBLIC_ENDPOINT: 'https://public.example' }));
  assert.equal(await client.headObject('missing'), null);
  assert.deepEqual(await client.headObject('a b'), { sizeBytes: 3, etag: '"abc"' });
  assert.equal(await new Response(await client.getObject('a b')).text(), 'abc');
});

test('AWS env credentials support bucket-only runtime, session tokens and addressing overrides', async t => {
  const env = { S3_BUCKET: 'native-cas', AWS_ACCESS_KEY_ID: 'access', AWS_SECRET_ACCESS_KEY: 'secret',
    AWS_SESSION_TOKEN: 'temp+/=', AWS_REGION: 'us-east-1' };
  const runtime = createRuntimeFromEnv({ ...env, DATABASE_URL: 'postgres://localhost/db', SHELF_BASE_URL: 'http://localhost' });
  t.after(runtime.close);
  const storage = runtime.design?.archiveStorage;
  assert(storage);
  const url = new URL(await storage.presignPutObject('key'));
  assert.equal(url.origin, 'https://native-cas.s3.us-east-1.amazonaws.com');
  assert.equal(url.pathname, '/key');
  assert.equal(url.searchParams.get('X-Amz-Security-Token'), env.AWS_SESSION_TOKEN);
  verify('PUT', url);
  const path = createS3Client(s3Options({ ...env, S3_FORCE_PATH_STYLE: 'true' }));
  assert.match(await path.presignGetObject('key'), /^https:\/\/s3\.us-east-1\.amazonaws\.com\/native-cas\/key\?/);
  const lane = createS3Client(s3Options({ ...env, ...credentials, S3_ENDPOINT: 'http://rustfs:9000' }));
  const laneUrl = new URL(await lane.presignGetObject('key'));
  assert.equal(laneUrl.pathname, '/native-cas/key');
  assert.equal(laneUrl.searchParams.has('X-Amz-Security-Token'), false);
  verify('GET', laneUrl);
});

test('IRSA shares refreshes, signs headers and URLs, rotates the token file and retries STS failures', async t => {
  const dir = await mkdtemp('./.irsa-test-');
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = dir + '/token';
  await writeFile(file, 'identity-1\n');
  const role = 'arn:aws:iam::123456789012:role/cloud-api';
  let time = Date.now();
  let calls = 0;
  let failure = false;
  const sts = await serve(t, async (req, res) => {
    calls++;
    assert.equal(req.method, 'POST');
    assert.equal(req.headers.accept, 'application/json');
    let body = '';
    for await (const chunk of req) body += chunk;
    const form = new URLSearchParams(body);
    assert.equal(form.get('Action'), 'AssumeRoleWithWebIdentity');
    assert.equal(form.get('Version'), '2011-06-15');
    assert.equal(form.get('RoleArn'), role);
    assert.equal(form.get('RoleSessionName'), 'test-session');
    assert.equal(form.get('WebIdentityToken'), calls === 1 ? 'identity-1' : 'identity-2');
    if (failure) return res.writeHead(403).end('sensitive body');
    const fields = { AccessKeyId: 'access', SecretAccessKey: 'secret', SessionToken: 'session+/=' + calls,
      Expiration: new Date(time + 3600_000).toISOString() };
    if (calls === 1) {
      res.end(JSON.stringify({ AssumeRoleWithWebIdentityResponse: { AssumeRoleWithWebIdentityResult: { Credentials: fields } } }));
    } else {
      res.end('<Credentials>' + Object.entries(fields).map(([k, v]) => '<' + k + '>' + v + '</' + k + '>').join('') + '</Credentials>');
    }
  });
  const endpoint = await serve(t, (req, res) => {
    assert.equal(req.headers['x-amz-security-token'], 'session+/=' + calls);
    assert.match(req.headers.authorization!, /SignedHeaders=[^,]*x-amz-security-token/);
    verify(req.method!, new URL(req.url!, 'http://' + req.headers.host), req.headers);
    res.writeHead(200, { 'Content-Length': 2 }).end('ok');
  });
  const env = { S3_BUCKET: 'test-cas', AWS_ROLE_ARN: role, AWS_WEB_IDENTITY_TOKEN_FILE: file,
    AWS_ENDPOINT_URL_STS: sts, AWS_ROLE_SESSION_NAME: 'test-session' };
  const runtime = createRuntimeFromEnv({ ...env, DATABASE_URL: 'postgres://localhost/db', SHELF_BASE_URL: 'http://localhost' });
  t.after(runtime.close);
  assert(runtime.design?.archiveStorage);
  assert.equal(calls, 0);
  const client = createS3Client(s3Options({ ...env, S3_ENDPOINT: endpoint }), () => new Date(time));
  const [put, get, head] = await Promise.all([
    client.presignPutObject('file'), client.presignGetObject('file'), client.headObject('file'),
  ]);
  assert.equal(head?.sizeBytes, 2);
  assert.equal(calls, 1);
  for (const [method, value] of [['PUT', put], ['GET', get]] as const) {
    const url = new URL(value);
    assert.equal(url.searchParams.get('X-Amz-Security-Token'), 'session+/=1');
    verify(method, url);
  }
  time += 3539_000;
  assert.equal(await new Response(await client.getObject('file')).text(), 'ok');
  assert.equal(calls, 1);
  await writeFile(file, 'identity-2');
  time += 1000;
  const refreshed = new URL(await client.presignGetObject('file'));
  assert.equal(refreshed.searchParams.get('X-Amz-Security-Token'), 'session+/=2');
  verify('GET', refreshed);
  assert.equal(calls, 2);
  time += 3600_000;
  failure = true;
  await assert.rejects(client.headObject('file'), { message: 'Unable to assume AWS web identity role' });
  failure = false;
  await client.headObject('file');
  assert.equal(calls, 4);
  const native = new URL(await runtime.design.archiveStorage.presignPutObject('file'));
  assert.equal(native.hostname, 'test-cas.s3.us-east-1.amazonaws.com');
  assert.equal(native.searchParams.get('X-Amz-Security-Token'), 'session+/=5');
  verify('PUT', native);
});

test('putObject signs raw binary bytes without cors query and supports optional GET 404 handling', async t => {
  const objects = new Map<string, { body: Buffer; contentType?: string; cacheControl?: string }>();
  const requests: Array<{ method: string; url: string; contentType?: string; cacheControl?: string }> = [];
  const endpoint = await serve(t, async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = Buffer.concat(chunks);
    const url = new URL(req.url!, 'http://' + req.headers.host);
    verify(req.method!, url, req.headers, body);
    requests.push({
      method: req.method!,
      url: url.pathname + url.search,
      ...(typeof req.headers['content-type'] === 'string' && { contentType: req.headers['content-type'] }),
      ...(typeof req.headers['cache-control'] === 'string' && { cacheControl: req.headers['cache-control'] }),
    });
    if (req.method === 'PUT') {
      assert.equal(url.search, '');
      objects.set(url.pathname, {
        body,
        ...(typeof req.headers['content-type'] === 'string' && { contentType: req.headers['content-type'] }),
        ...(typeof req.headers['cache-control'] === 'string' && { cacheControl: req.headers['cache-control'] }),
      });
      res.writeHead(200).end();
      return;
    }
    if (url.pathname === '/opendesign/error-key') {
      res.writeHead(500).end('internal error');
      return;
    }
    const stored = objects.get(url.pathname);
    if (!stored) {
      res.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>');
      return;
    }
    if (req.method === 'HEAD') {
      res.writeHead(200, { 'Content-Length': stored.body.byteLength, ETag: '"bin"' }).end();
      return;
    }
    res.writeHead(200, {
      'Content-Length': stored.body.byteLength,
      ...(stored.contentType && { 'Content-Type': stored.contentType }),
    }).end(stored.body);
  });

  const client = createS3Client(s3Options({ ...credentials, S3_ENDPOINT: endpoint }));
  // Non-UTF-8 binary payload (invalid UTF-8 sequences like 0xff, 0xfe, 0x80 must be hashed verbatim).
  const binary = Buffer.from([0x00, 0xff, 0xfe, 0x80, 0x90, 0x01, 0x02]);
  await client.putObject('web-static/_next/static/media/logo.png', binary, {
    contentType: 'image/png',
    cacheControl: 'public, max-age=31536000, immutable',
  });
  await client.putObject('web-static/_next/static/empty.js', Buffer.alloc(0));

  assert.equal(requests[0]?.url, '/opendesign/web-static/_next/static/media/logo.png');
  assert.equal(requests[0]?.contentType, 'image/png');
  assert.equal(requests[0]?.cacheControl, 'public, max-age=31536000, immutable');
  assert.equal(requests[1]?.url, '/opendesign/web-static/_next/static/empty.js');

  const hit = await client.getObjectOptional('web-static/_next/static/media/logo.png');
  assert(hit);
  assert.equal(hit.contentLength, binary.byteLength);
  assert.equal(hit.contentType, 'image/png');
  assert.deepEqual(Buffer.from(await new Response(hit.body).arrayBuffer()), binary);

  assert.equal(await client.getObjectOptional('web-static/_next/static/missing.js'), null);
  await assert.rejects(client.getObject('web-static/_next/static/missing.js'), /S3 GET failed \(404\)/);
  await assert.rejects(client.getObjectOptional('error-key'), /S3 GET failed \(500\)/);
});
