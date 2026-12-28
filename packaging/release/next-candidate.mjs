// Only public installer bytes enter the native jobs. No checkout of a candidate,
// arbitrary release URL, storage credential or signing key is needed.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { plan } from './beta.mjs';
import { makeUpdate } from './mac-update.mjs';
import { check, digest } from './next-store.mjs';
import { readBack } from './read-back.mjs';

const repo = 'nexu-io/open-design';
export function github(...args) {
  const result = spawnSync('gh', args, {
    encoding: 'utf8', timeout: 600000, maxBuffer: 8 * 1024 ** 2,
    env: { PATH: process.env.PATH, GH_TOKEN: process.env.GH_TOKEN, HOME: process.env.HOME,
      USERPROFILE: process.env.USERPROFILE, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMPDIR: process.env.TMPDIR },
  });
  check(result.status === 0, 'GitHub operation failed');
  return result.stdout;
}
export const api = path => JSON.parse(github('api', 'repos/' + repo + '/' + path));
export const jobs = run => api('actions/runs/' + run + '/jobs?per_page=100').jobs;

export function payload() {
  const { deployment } = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH));
  return typeof deployment.payload === 'string' ? JSON.parse(deployment.payload) : deployment.payload;
}

export async function inventory(request, get = api, download = readBack) {
  const { args, commit, sums } = request;
  const tag = args.tag;
  const run = Number(args['candidate-run']);
  check(Number.isSafeInteger(run) && run > 0 && /^[a-f0-9]{40}$/.test(commit) &&
    /^[a-f0-9]{64}$/.test(sums), 'Missing reviewed evidence');
  const manifest = get('contents/packaging/release/beta.json?ref=' + commit);
  const matrix = plan(JSON.parse(Buffer.from(manifest.content, 'base64')));
  check(matrix.tag === tag, 'Wrong candidate tag');
  const build = get('actions/runs/' + run);
  check(build.id === run && build.path === '.github/workflows/next-beta-publish.yml' &&
    build.run_attempt === 1 && build.event === 'push' && build.head_branch === 'next-beta-publish' &&
    build.head_sha === commit && build.status === 'completed' && build.conclusion === 'success', 'Wrong publishing run');
  const ref = get('git/ref/tags/' + tag).object;
  const page = get('releases/tags/' + tag);
  check(ref.type === 'commit' && ref.sha === commit && page.tag_name === tag && page.prerelease === true &&
    page.draft === false && page.assets.length === matrix.files.length + 1, 'Wrong prerelease');
  const read = async (name, hash) => {
    const asset = page.assets.find(a => a.name === name);
    check(asset?.state === 'uploaded' && asset.digest === 'sha256:' + hash, 'Unapproved release asset');
    return download('https://github.com/' + repo + '/releases/download/' + tag + '/' + name,
      { maxBytes: name === 'SHA256SUMS' ? 16384 : 2 ** 30, sha256: hash, size: asset.size });
  };
  const checksums = await read('SHA256SUMS', sums);
  const rows = checksums.toString().split('\n');
  check(rows.length === matrix.files.length + 1 && rows.pop() === '', 'Wrong checksum inventory');
  const files = matrix.files.map((file, index) => {
    const hash = rows[index].slice(0, 64);
    check(/^[a-f0-9]{64}$/.test(hash) && rows[index] === hash + '  ' + file.name, 'Wrong checksum');
    return { ...file, hash, download: () => read(file.name, hash) };
  });
  return { ...matrix, platforms: [...new Set(files.map(f => f.group))], files, checksums, run, commit };
}

async function native() {
  const { files, version } = await inventory(payload());
  const group = process.platform === 'darwin' ? 'apple' : 'windows';
  const proof = {};
  mkdirSync('verified');
  for (const file of files.filter(f => f.group === group)) {
    const path = join(process.env.RUNNER_TEMP, file.name);
    writeFileSync(path, await file.download(), { flag: 'wx' });
    if (group === 'apple') {
      const zip = file.name.replace(/\.dmg$/, '.zip');
      const result = await makeUpdate(path, file.hash, version, file.target.slice(7));
      writeFileSync(join('verified', zip), readFileSync(result.output), { flag: 'wx' });
      proof[zip] = { dmg: file.hash, zip: result.hash };
    } else {
      const { windowsPublisher } = JSON.parse(readFileSync('packaging/rehearsal/public.json'));
      const verify = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', `
        $ErrorActionPreference = 'Stop'
        $sig = Get-AuthenticodeSignature -LiteralPath $env:INSTALLER
        if ($sig.Status -ne 'Valid' -or !$sig.TimeStamperCertificate -or
          $sig.SignerCertificate.Issuer -notlike '*Certum*' -or
          $sig.SignerCertificate.GetNameInfo('SimpleName', $false) -cne $env:PUBLISHER) { exit 1 }
      `], { env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH,
        INSTALLER: path, PUBLISHER: windowsPublisher } });
      check(verify.status === 0, 'Windows publisher verification failed');
      proof[file.name] = file.hash;
    }
  }
  writeFileSync(join('verified', group + '.json'), JSON.stringify(proof), { flag: 'wx' });
}

export async function candidate(request, directory, readInventory = inventory, getJobs = jobs) {
  const { files, checksums, version, platforms, run, commit } = await readInventory(request);
  const data = { SHA256SUMS: checksums };
  const updates = {};
  for (const group of platforms) {
    const path = join(directory, group);
    const proof = JSON.parse(readFileSync(join(path, group + '.json')));
    for (const file of files.filter(f => f.group === group)) {
      data[file.name] = await file.download();
      const hash = digest(data[file.name]);
      if (group === 'windows') check(proof[file.name] === hash, 'Unverified installer');
      else {
        const zip = file.name.replace(/\.dmg$/, '.zip');
        data[zip] = readFileSync(join(path, zip));
        check(proof[zip]?.dmg === hash && proof[zip].zip === digest(data[zip]), 'Unverified Mac update');
        updates[zip] = proof[zip];
      }
    }
  }
  return { version, platforms, run, commit, baseline: request.args.baseline, verified: true,
    jobs: getJobs(run), files: data, updates };
}

export function downloadProof(bundle, directory, sha, branch, get = api, command = github) {
  check(Number.isSafeInteger(bundle) && bundle > 0, 'Invalid proof run');
  const run = get('actions/runs/' + bundle);
  check(run.id === bundle && run.head_sha === sha && run.head_branch === branch &&
    run.path === '.github/workflows/next-updates.yml' && run.run_attempt === 1 && run.event === 'deployment' &&
    (run.conclusion === 'success' || bundle === Number(process.env.GITHUB_RUN_ID)), 'Untrusted proof run');
  for (const group of ['apple', 'windows']) {
    command('run', 'download', String(bundle), '-R', repo, '--name', 'verified-' + group, '--dir', join(directory, group));
  }
}

if (import.meta.main) {
  try { await native(); }
  catch {
    console.error('Candidate verification failed. Check run identity, installer evidence and platform signatures.');
    process.exitCode = 1;
  }
}
