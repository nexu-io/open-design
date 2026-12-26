import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { createHash, generateKeyPairSync, X509Certificate } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { signUpdateFeedV2 } from '../../packages/desktop-adapters/dist/index.js';
import { after, classify, cleanup, phase, prepare, receive } from './handoff.mjs';

async function fixture(t, respond) {
  const server = createServer((req, res) => {
    assert.match(req.headers['cache-control'], /no-cache/);
    assert.equal(req.headers.pragma, 'no-cache');
    respond(req, res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  return 'http://127.0.0.1:' + server.address().port + '/';
}

test('one-time CMS delivery, late upload, digest rejection, timeout and cleanup', async t => {
  const parent = mkdtempSync(join(tmpdir(), 'intel-'));
  t.after(() => cleanup(parent));
  const dir = join(parent, 'session');
  for (const scenario of ['ok', 'mismatch', 'timeout', 'corrupt']) {
    prepare(dir);
    assert.equal(statSync(dir).mode & 0o777, 0o700);
    assert.deepEqual(readdirSync(join(dir, 'public')).sort(), ['filename', 'receiver.pem']);
    const cert = new X509Certificate(readFileSync(join(dir, 'public/receiver.pem')));
    assert.equal(cert.publicKey.asymmetricKeyDetails.modulusLength, 3072);
    const name = readFileSync(join(dir, 'public/filename'), 'utf8').trim();
    assert.match(name, /^[a-f0-9]{32}$/);
    writeFileSync(join(dir, 'sample'), 'fake package');
    execFileSync('zip', ['-q', 'sample.zip', 'sample'], { cwd: dir });
    const bytes = readFileSync(join(dir, 'sample.zip'));
    const digest = createHash('sha256').update(bytes).digest('hex');
    const cms = execFileSync('openssl', ['cms', '-encrypt', '-binary', '-aes-256-gcm', '-keyid',
      '-outform', 'DER', '-in', 'sample.zip', '-recip', 'public/receiver.pem', '-keyopt', 'rsa_padding_mode:oaep'], { cwd: dir });
    let count = 0;
    const url = await fixture(t, (req, res) => {
      assert.equal(req.url, '/' + name);
      if (++count === 1 || scenario === 'timeout') return res.writeHead(404).end();
      res.end(scenario === 'corrupt' ? cms.subarray(0, 20) : cms);
    });
    const run = receive(dir, scenario === 'mismatch' ? 'a'.repeat(64) : digest, url, scenario === 'timeout' ? 100 : 3000, 10);
    if (scenario === 'ok') assert.deepEqual(readFileSync(await run), bytes);
    else await assert.rejects(run, scenario === 'mismatch' ? /digest/ : /deadline|timeout|openssl/i);
    assert.ok(count >= 2);
    assert.ok(!existsSync(join(dir, 'receiver.key')));
    cleanup(dir);
    cleanup(dir);
    assert.ok(!existsSync(dir));
  }
});

test('signed feed progression, drift, invalid signature, future start and timeout', async t => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519', {
    publicKeyEncoding: { format: 'pem', type: 'spki' }, privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  });
  const now = Date.now();
  function signed(sequence, start, paused, percentage) {
    const target = { arch: 'x64', version: after, sha256: 'a'.repeat(64), size: 100,
      filename: 'OpenDesign-' + after + '-darwin-x64.zip' };
    const os = { paused: false, percentage: 0, minVersion: null, revoked: [], targets: [] };
    return signUpdateFeedV2({ schema: 2, channel: 'test', product: 'opendesign-next-test', sequence,
      notBeforeMs: start, notAfterMs: start + 60000, darwin: { ...os, paused, percentage, targets: [target] }, win32: os }, privateKey);
  }
  const feeds = { empty: Buffer.alloc(0), expired: signed(1, now - 120000, false, 100),
    paused: signed(2, now, true, 0), valid: signed(3, now, false, 100) };
  let current;
  const url = await fixture(t, (req, res) => {
    assert.equal(req.url, '/feed-v2.json');
    if (!current) return res.writeHead(404).end();
    res.end(current);
  });
  const pin = { url, publicKeyPem: publicKey };
  for (const [state, bytes] of Object.entries(feeds)) {
    setTimeout(() => { current = bytes; }, 30);
    const found = await phase(state, first => assert.equal(first.state, state), pin, 2000, 10);
    assert.equal(found.state, state);
  }
  await assert.rejects(phase('empty', assert.fail, pin, 100, 10), /deadline|timeout/i);
  await assert.rejects(phase('valid', () => { current = signed(4, now, false, 100); }, pin, 2000, 10), /changed/);
  assert.equal(classify(signed(5, now, false, 90), publicKey).state, 'other');
  assert.throws(() => classify(feeds.valid, publicKey, now - 1), /Future/);
  assert.throws(() => classify(feeds.expired), /signature/);
});

test('a stuck tool is killed and receiver material blocks desktop diagnostics', t => {
  const temp = mkdtempSync(join(tmpdir(), 'intel-guard-'));
  t.after(() => cleanup(temp));
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
    import { join } from 'node:path';
    import { command, diagnose } from './launch.mjs';
    import { temp, out } from './ui.mjs';
    mkdirSync(out);
    mkdirSync(join(temp, 'intel-private'));
    writeFileSync(join(temp, 'intel-private', 'receiver.key'), 'fixture');
    await diagnose();
    assert.deepEqual(readdirSync(out), []);
    assert.throws(() => command(process.execPath, ['-e',
      'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)'], 300), /timeout/);
  `, 'probe', 'guard', temp], { cwd: import.meta.dirname, timeout: 5000, killSignal: 'SIGKILL' });
});
