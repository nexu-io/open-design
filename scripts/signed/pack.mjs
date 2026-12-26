// Local publisher helper. No network or signing operations. Never log a path or recipient.
import { execFileSync } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { createReadStream, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

process.umask(0o077);
async function sha(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
try {
  const [, , arch, dmg, recipient, output] = process.argv;
  assert.ok(['arm64', 'x64'].includes(arch));
  const pinned = JSON.parse(readFileSync(new URL('sha256.json', import.meta.url)))[arch];
  assert.match(pinned, /^(?!0{64})[0-9a-f]{64}$/);
  assert.equal(await sha(dmg), pinned);
  const pem = join(recipient, 'receiver.pem');
  const cert = new X509Certificate(readFileSync(pem));
  assert.equal(cert.subject, 'CN=Ephemeral ' + arch + ' receiver');
  assert.equal(cert.publicKey.asymmetricKeyDetails.modulusLength, 3072);
  assert.ok(cert.verify(cert.publicKey) && Date.parse(cert.validTo) > Date.now());
  const name = readFileSync(join(recipient, 'filename'), 'utf8').trim();
  assert.match(name, /^[a-f0-9]{32}$/);
  mkdirSync(output, { mode: 0o700 });
  const path = join(output, name);
  try {
    execFileSync('openssl', ['cms', '-encrypt', '-binary', '-aes-256-gcm', '-keyid', '-outform', 'DER',
      '-in', dmg, '-out', path, '-recip', pem, '-keyopt', 'rsa_padding_mode:oaep'],
    { timeout: 120000, killSignal: 'SIGKILL', stdio: 'ignore' });
    writeFileSync(path + '.sha256', await sha(path) + '\n', { flag: 'wx' });
  } catch {
    rmSync(path, { force: true });
    throw Error();
  }
  console.log(arch, 'verified and encrypted');
} catch {
  console.error('Packaging failed. Check architecture, pinned digest, recipient, OpenSSL 3 and fresh output directory.');
  process.exitCode = 1;
}
