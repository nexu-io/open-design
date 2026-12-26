import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, createReadStream, createWriteStream, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { get } from 'node:https';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const packages = {
  3: [394892320, '6439fe8165645f82d35127aa5958afcee1508569c33c04450ecd3f98ef89e773'],
  4: [395087376, '7f14cd134c9bab2f7dd95e2da5d9d352871962704c9a59c2bb36e4bbcdbe8f44'],
};
const dir = join(process.env.RUNNER_TEMP, 'win-private');
const results = join(process.env.RUNNER_TEMP, 'win-results');
const report = (data) => appendFileSync(join(results, 'receive.jsonl'), JSON.stringify(data) + '\n');
const run = (file, args) => execFileSync(file, args, { cwd: dir, stdio: 'ignore', timeout: 120000, killSignal: 'SIGKILL' });
const signed = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH)).head_commit.message.includes('[run-signed-win]');
const file = name => join(dir, name);
const erase = name => rmSync(file(name), { force: true, maxRetries: 3, recursive: true });
let stage = process.argv[2];

async function verify(name, version) {
  stage = 'digest-' + version;
  const [size, digest] = packages[version];
  if (statSync(file(name)).size !== size) throw Error();
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file(name))) hash.update(chunk);
  if (hash.digest('hex') !== digest) throw Error();
  stage = 'publisher-' + version;
  run('pwsh', ['-NoProfile', '-Command', `
    $s = Get-AuthenticodeSignature -LiteralPath '${name}'
    if ($s.Status -ne 'Valid' -or $s.SignerCertificate.GetNameInfo('SimpleName',$false) -cne '上海智启心源人工智能科技有限公司') { exit 1 }
  `]);
  report({ version, size, digest, signature: 'Valid', publisherMatched: true });
}

async function receive() {
  const name = readFileSync(file('public/filename'), 'utf8').trim();
  if (!/^[a-f0-9]{32}$/.test(name)) throw Error();
  const signal = AbortSignal.timeout(1500000);
  // The bucket API caps one object at 300 MB, so one ciphertext arrives in two ordered halves.
  let count = 0;
  for (const part of ['a', 'b']) count = await fetchPart(name + part, part === 'a' ? 'wx' : 'a', count, signal);
}

async function fetchPart(name, flags, count, signal) {
  for (;;) {
    const response = await new Promise((resolve, reject) =>
      get('https://desktop-updates-test.open-design.ai/next/' + name, {
        signal, headers: { 'Cache-Control': 'no-cache, no-store', Pragma: 'no-cache' },
      }, resolve).on('error', reject));
    if (response.statusCode === 200) {
      response.on('data', chunk => {
        count += chunk.length;
        if (count > packages[4][0] + 65536) response.destroy(Error());
      });
      await pipeline(response, createWriteStream(file('package.cms'), { flags }), { signal });
      return count;
    }
    response.destroy();
    if (![403, 404, 429, 502, 503, 504].includes(response.statusCode)) throw Error();
    await sleep(15000, undefined, { signal });
  }
}

try {
  if (stage === 'prepare') {
    mkdirSync(results);
    mkdirSync(file('public'), { recursive: true });
    run('openssl', ['req', '-newkey', 'rsa:3072', '-x509', '-sha256', '-noenc', '-days', '1',
      '-subj', '/CN=Ephemeral Windows receiver', '-addext', 'subjectKeyIdentifier=hash',
      '-keyout', 'receiver.key', '-out', 'public/receiver.pem']);
    writeFileSync(file('public/filename'), randomBytes(16).toString('hex') + '\n');
    appendFileSync(process.env.GITHUB_OUTPUT, 'signed=' + signed + '\n');
    report({ signed, prepared: true });
  } else if (stage === 'receive') {
    if (signed) {
      stage = 'receive-cms';
      await receive();
    }
    if (!signed) await baseline();
    if (!signed) {
      stage = 'encrypt';
      run('openssl', ['cms', '-encrypt', '-binary', '-aes-256-gcm', '-keyid', '-outform', 'DER',
        '-in', 'base.exe', '-out', 'package.cms', '-recip', 'public/receiver.pem', '-keyopt', 'rsa_padding_mode:oaep']);
    }
    stage = 'decrypt';
    run('openssl', ['cms', '-decrypt', '-binary', '-inform', 'DER', '-in', 'package.cms',
      '-recip', 'public/receiver.pem', '-inkey', 'receiver.key', '-out', 'target.exe']);
    erase('receiver.key');
    erase('package.cms');
    await verify('target.exe', signed ? 4 : 3);
    if (signed) await baseline();
  } else throw Error();
} catch {
  console.error('Package check failed at ' + stage);
  process.exitCode = 1;
  erase('receiver.key');
  erase('package.cms');
  report({ failed: stage });
}

async function baseline() {
  stage = 'public-release';
  const base = 'https://github.com/nexu-io/open-design/releases/download/desktop-next-v1.0.0-beta.3/';
  const name = 'OpenDesign-1.0.0-beta.3-win32-x64.exe';
  const download = (asset, out) => run('curl.exe', ['--proto', '=https', '--proto-redir', '=https',
    '-fsSL', '--max-time', '110', '-o', out, base + asset]);
  download('SHA256SUMS', 'sums');
  if (!readFileSync(file('sums'), 'utf8').split(/\r?\n/).includes(packages[3][1] + '  ' + name)) throw Error();
  download(name, 'base.exe');
  await verify('base.exe', 3);
}
