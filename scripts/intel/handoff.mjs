import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createReadStream, createWriteStream, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { get as http } from 'node:http';
import { get as https } from 'node:https';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { join } from 'node:path';
import { verifyUpdateFeedV2 } from '../../packages/desktop-adapters/dist/index.js';
import { packagedSource } from '../../apps/desktop/dist/update-source.js';

export const before = '1.0.0-beta.999';
export const after = '1.0.0-beta.1000';
export const source = packagedSource(before);
export const headers = { 'Cache-Control': 'no-cache, no-store, max-age=0', Pragma: 'no-cache' };
export function request(url, signal) {
  const { protocol, hostname } = new URL(url);
  const get = protocol === 'http:' && hostname === '127.0.0.1' ? http : https;
  // Native requests do not follow redirects or carry browser credentials.
  return new Promise((resolve, reject) => get(url, { headers, signal }, resolve).on('error', reject));
}
export function expected() {
  const hash = readFileSync(new URL('999.sha256', import.meta.url), 'utf8').trim();
  if (!/^[a-f0-9]{64}$/.test(hash) || /^0+$/.test(hash)) throw Error('Missing verified digest');
  return hash;
}
export function prepare(dir, label = 'Intel') {
  mkdirSync(dir, { mode: 0o700 });
  mkdirSync(join(dir, 'public'), { mode: 0o700 });
  execFileSync('openssl', ['req', '-newkey', 'rsa:3072', '-x509', '-sha256', '-noenc',
    '-days', '1', '-subj', '/CN=Ephemeral ' + label + ' receiver', '-addext', 'subjectKeyIdentifier=hash',
    '-keyout', 'receiver.key', '-out', 'public/receiver.pem'], { cwd: dir, stdio: 'ignore', timeout: 30000, killSignal: 'SIGKILL' });
  writeFileSync(join(dir, 'public/filename'), randomBytes(16).toString('hex') + '\n');
}
export function cleanup(dir) {
  rmSync(dir, { force: true, recursive: true });
}
export async function poll(read, budget, interval = 15000) {
  const end = performance.now() + budget;
  while (performance.now() < end) {
    const started = performance.now();
    const deadline = AbortSignal.timeout(Math.max(1, Math.ceil(end - started)));
    let value;
    try { value = await read(deadline); }
    catch (error) {
      if (deadline.aborted) throw Error('Polling deadline exceeded', { cause: error });
      throw error;
    }
    if (value && performance.now() < end) return value;
    await sleep(Math.max(0, Math.min(end, started + interval) - performance.now()));
  }
  throw Error('Polling deadline exceeded');
}
export async function receive(dir, hash, base = source.url, budget = 1500000, interval = 15000, verifyCiphertext) {
  const key = join(dir, 'receiver.key');
  const zip = join(dir, 'initial.zip');
  try {
    const name = readFileSync(join(dir, 'public/filename'), 'utf8').trim();
    if (!/^[a-f0-9]{32}$/.test(name)) throw Error('Bad filename');
    await poll(async signal => {
      const response = await request(base + name, signal);
      if ([403, 404, 429, 502, 503, 504].includes(response.statusCode)) {
        response.destroy();
        return false;
      }
      if (response.statusCode !== 200) { response.destroy(); throw Error('Unexpected package status'); }
      await pipeline(response, createWriteStream(join(dir, 'package.cms'), { flags: 'wx', mode: 0o600 }), { signal });
      return true;
    }, budget, interval);
    if (verifyCiphertext) await verifyCiphertext(join(dir, 'package.cms'), base + name);
    execFileSync('openssl', ['cms', '-decrypt', '-binary', '-inform', 'DER', '-in', 'package.cms',
      '-recip', 'public/receiver.pem', '-inkey', 'receiver.key', '-out', 'initial.zip'],
    { cwd: dir, stdio: 'ignore', timeout: 90000, killSignal: 'SIGKILL' });
  } finally { rmSync(key, { force: true }); }
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(zip)) digest.update(chunk);
  if (digest.digest('hex') !== hash) throw Error('ZIP digest mismatch');
  return zip;
}
export function classify(bytes, publicKey = source.publicKeyPem, now = Date.now()) {
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (!bytes.length) return { state: 'empty', digest };
  // Authenticate expired fixtures at their signed start, then evaluate against wall time.
  const start = JSON.parse(bytes).payload.notBeforeMs;
  const { feed } = verifyUpdateFeedV2(bytes, publicKey, 'test', start, null);
  if (now < start) throw Error('Future feed');
  const { paused, percentage, targets } = feed.darwin;
  const target = targets.find(t => t.arch === 'x64' && t.version === after);
  const state = now >= feed.notAfterMs ? 'expired' : paused ? 'paused' :
    percentage === 100 && target ? 'valid' : 'other';
  return { state, digest, sequence: feed.sequence, target: target?.sha256 };
}
export async function observe(signal, pin = source) {
  const response = await request(pin.url + 'feed-v2.json', AbortSignal.any([signal, AbortSignal.timeout(15000)]));
  if (response.statusCode !== 200) { response.destroy(); return null; }
  const chunks = [];
  let size = 0;
  for await (const chunk of response) {
    size += chunk.length;
    if (size > 16384) throw Error('Oversized feed');
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  return classify(bytes, pin.publicKeyPem);
}
export async function phase(state, work, pin = source, budget = 900000, interval = 15000) {
  const first = await poll(async signal => {
    const value = await observe(signal, pin);
    return value?.state === state && value;
  }, budget, interval);
  const started = new Date().toISOString();
  async function confirm() {
    const last = await observe(AbortSignal.timeout(15000), pin);
    if (last?.state !== state || first.digest !== last.digest) throw Error('Feed changed during check');
  }
  try { await work(first); } finally { await confirm(); }
  return { ...first, started, confirmedUnchanged: new Date().toISOString() };
}
