import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createReadStream, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { prepare, receive, request } from '../intel/handoff.mjs';
import { command } from '../intel/launch.mjs';
import { temp } from '../intel/ui.mjs';

export const dir = join(temp, 'intel-private');
const { head_commit: { message: commitText } } = JSON.parse(readFileSync(process.argv[4]));
export const signed = commitText.includes('[run-signed-check]');
export const arch = process.arch;
export const target = signed ? '1.0.0-beta.4' : '1.0.0-beta.3';
export const baseline = '1.0.0-beta.3';
const published = {
  arm64: '604cd5161aeb491857f040ac2bb29bc66f02d7cd05d688139dd1d5777d24fdc7',
  x64: '61befc2d7157ae24ec54afed01b03b5e0774612eed180f22e1ef9ca2862434c2',
};
const pin = signed ? JSON.parse(readFileSync('scripts/signed/sha256.json'))[arch] : published[arch];
export const digest = path => command('shasum', ['-a', '256', path], 60000).split(' ')[0];
export function init() {
  assert.equal(process.argv[5], '1');
  assert.equal(process.argv[6], arch);
  assert.equal(command('uname', ['-m']), arch === 'x64' ? 'x86_64' : 'arm64');
  assert.match(pin, /^(?!0{64})[a-f0-9]{64}$/);
  prepare(dir, arch);
  return { arch, target };
}
export function download() {
  const name = 'OpenDesign-' + baseline + '-darwin-' + arch + '.dmg';
  const root = 'https://github.com/nexu-io/open-design/releases/download/desktop-next-v' + baseline + '/';
  for (const file of ['SHA256SUMS', name]) {
    command('curl', ['--proto', '=https', '--proto-redir', '=https', '-fsSL', '--retry', '2', '--max-time', '120',
      '-o', join(dir, file), root + file], 180000);
  }
  const path = join(dir, name);
  assert.ok(readFileSync(join(dir, 'SHA256SUMS'), 'utf8').split(/\r?\n/).includes(published[arch] + '  ' + name));
  assert.equal(digest(path), published[arch]);
  return path;
}
export async function delivery(publicImage) {
  let server;
  let base;
  let expected;
  const cipher = join(dir, 'sample');
  if (!signed) {
    command('openssl', ['cms', '-encrypt', '-binary', '-aes-256-gcm', '-keyid', '-outform', 'DER',
      '-in', publicImage, '-out', cipher, '-recip', join(dir, 'public/receiver.pem'), '-keyopt', 'rsa_padding_mode:oaep'], 90000);
    const localDigest = digest(cipher);
    const path = '/' + readFileSync(join(dir, 'public/filename'), 'utf8').trim();
    server = createServer((req, res) => {
      if (req.url === path) createReadStream(cipher).pipe(res);
      else if (req.url === path + '.sha256') res.end(localDigest + '\n');
      else res.writeHead(404).end();
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = 'http://127.0.0.1:' + server.address().port + '/';
  }
  try {
    const image = await receive(dir, pin, base, 1500000, 15000, async (file, url) => {
      const response = await request(url + '.sha256', AbortSignal.timeout(15000));
      assert.equal(response.statusCode, 200);
      let body = '';
      for await (const chunk of response) { body += chunk; assert.ok(body.length <= 66); }
      expected = body.trim();
      assert.match(expected, /^[a-f0-9]{64}$/);
      assert.equal(digest(file), expected);
    });
    return { image, ciphertext: expected, plaintext: pin };
  } finally {
    server?.close();
    for (const name of ['receiver.key', 'package.cms', 'sample']) rmSync(join(dir, name), { force: true });
  }
}
