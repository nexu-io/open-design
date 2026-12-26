import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { prepare, receive, cleanup } from '../intel/handoff.mjs';

const sha = file => createHash('sha256').update(readFileSync(file)).digest('hex');
test('publisher and one-time recipient agree on both digests, fail closed and never print filenames', async t => {
  const root = mkdtempSync(join(tmpdir(), 'signed-test-'));
  t.after(() => cleanup(root));
  const pack = join(root, 'pack.mjs');
  copyFileSync(new URL('pack.mjs', import.meta.url), pack);
  const sample = join(root, 'sample.dmg');
  writeFileSync(sample, 'synthetic test image');
  const pin = sha(sample);
  writeFileSync(join(root, 'sha256.json'), JSON.stringify({ x64: pin, arm64: 'a'.repeat(64) }));
  for (const scenario of ['ok', 'cipherMismatch', 'plainMismatch']) {
    const dir = join(root, scenario);
    prepare(dir, 'x64');
    const dest = join(dir, 'out');
    const publish = arch => execFileSync(process.execPath, [pack, arch, sample, join(dir, 'public'), dest],
      { encoding: 'utf8', stdio: 'pipe', timeout: 5000 });
    assert.throws(() => publish('arm64'));
    assert.ok(!existsSync(dest));
    assert.equal(publish('x64'), 'x64 verified and encrypted\n');
    const name = readFileSync(join(dir, 'public/filename'), 'utf8').trim();
    const file = join(dest, name);
    assert.ok(/^[a-f0-9]{32}$/.test(name) && readdirSync(dest).length === 2);
    const cipher = readFileSync(file + '.sha256', 'utf8').trim();
    assert.equal(cipher, sha(file));
    const server = createServer((req, res) => {
      if (req.url === '/' + name) res.end(readFileSync(file));
      else res.writeHead(404).end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const run = receive(dir, scenario === 'plainMismatch' ? 'b'.repeat(64) : pin,
        'http://127.0.0.1:' + server.address().port + '/', 3000, 10, async path => {
          assert.equal(sha(path), scenario === 'cipherMismatch' ? 'c'.repeat(64) : cipher);
        });
      if (scenario === 'ok') assert.equal(sha(await run), pin);
      else await assert.rejects(run);
      assert.ok(!existsSync(join(dir, 'receiver.key')));
      if (scenario === 'cipherMismatch') assert.ok(!existsSync(join(dir, 'initial.zip')));
      await assert.rejects(receive(dir, pin, 'http://127.0.0.1:' + server.address().port + '/', 1000, 10));
    } finally { server.close(); }
  }
});
