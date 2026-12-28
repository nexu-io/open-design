import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { appId, internalName } from '../../apps/desktop/src/next-identity.ts';
import { mounted } from '../rehearsal/dmg.mjs';
import { plan } from './beta.mjs';
import { system, verifyMacApp } from './mac-update.mjs';
import { proofInputs, reviewedRun } from './proof.mjs';
import { publicAssets } from './public-assets.mjs';

const repo = 'nexu-io/open-design';
const pins = JSON.parse(readFileSync(new URL('../rehearsal/public.json', import.meta.url)));

export async function downloadPublic(run, file, dir, read) {
  const download = await publicAssets(run, read);
  mkdirSync(dir);
  for (const name of ['SHA256SUMS', file.name])
    writeFileSync(join(dir, name), await download(name), { flag: 'wx' });
  writeFileSync(join(dir, 'expected.json'), JSON.stringify(run.signed[file.slot].bom), { flag: 'wx' });
}

export async function verifyProofs(dir, file, sha, exec = spawnSync, sleep = delay) {
  const expected = JSON.parse(readFileSync(join(dir, 'expected.json')));
  const policy = ['-R', repo, '--signer-workflow', repo + '/.github/workflows/next-beta-proof.yml',
    '--source-ref', 'refs/heads/next-beta-publish', '--source-digest', sha, '--deny-self-hosted-runners'];
  for (const [name, sbom] of [['SHA256SUMS'], [file.name], [file.name, true]]) {
    const args = ['attestation', 'verify', name, ...policy];
    if (sbom) args.push('--predicate-type', 'https://cyclonedx.org/bom', '--format', 'json');
    // Indexing can lag the write. Retry reads only. Never print CLI responses.
    const backoff = [5000, 15000, 45000];
    for (let attempt = 0; ; attempt++) {
      const result = exec('gh', args, { cwd: dir, encoding: 'utf8', timeout: 90000, maxBuffer: 4 * 1024 * 1024 });
      if (result.status === 0 && !result.error) {
        if (sbom) assert(JSON.parse(result.stdout).some(entry =>
          isDeepStrictEqual(entry.verificationResult.statement.predicate, expected)), 'Attested SBOM differs');
        break;
      }
      if (attempt === backoff.length) throw Error('GitHub attestation verification failed');
      await sleep(backoff[attempt]);
    }
  }
}

export function installMac(image, dir, version, arch, run = system, exec = spawnSync) {
  const team = pins.appleTeamId;
  assert.match(team, /^[A-Z0-9]{10}$/);
  run('codesign', '--verify', '--strict', '-R',
    '=anchor apple generic and certificate leaf[subject.OU] = "' + team + '"', image);
  run('xcrun', 'stapler', 'validate', image);
  run('spctl', '--assess', '-t', 'open', '--context', 'context:primary-signature', '-vv', image);
  const applications = join(dir, 'Applications');
  mkdirSync(applications);
  const app = join(applications, 'OpenDesign.app');
  try {
    mounted(run, image, join(dir, 'volume'), '-readonly', source => run('ditto', source, app));
    verifyMacApp(app, version, arch, run);
    const result = exec(join(app, 'Contents/MacOS/OpenDesign'), ['--internal-install-smoke'], {
      cwd: dir, timeout: 90000, stdio: 'ignore', env: { HOME: dir, TMPDIR: dir, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
    });
    assert(!result.error && result.status === 0 && statSync(join(dir, 'installed.png')).size > 1024);
  } finally {
    rmSync(app, { recursive: true, force: true });
    assert(!existsSync(app));
  }
}

function installWindows(setup, dir, version) {
  const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-File', join(import.meta.dirname, 'recheck.ps1'),
    setup, dir, version, internalName, appId], { timeout: 600000, stdio: 'ignore' });
  assert(!result.error && result.status === 0, 'Windows verification failed');
}

if (import.meta.main) {
  const inputs = proofInputs();
  const [step, target] = process.argv.slice(2);
  const data = plan(JSON.parse(readFileSync('packaging/release/beta.json')));
  const file = data.files.find(f => f.target === target);
  assert(file && inputs.hosted);
  const actual = process.platform + '-' + process.arch;
  const dir = join(inputs.temp, 'public-installer');
  let label = { download: 'Anonymous inventory and SHA-256', verify: 'Provenance and CycloneDX',
    install: (file.group === 'apple' ? 'Developer ID, notarization' : 'Authenticode, timestamp') + ', clean install, launch and uninstall' }[step];
  let passed = false;
  try {
    if (actual !== target) throw Error('Wrong runner architecture');
    if (step === 'download') await downloadPublic(reviewedRun(inputs), file, dir);
    else if (step === 'verify') await verifyProofs(dir, file, inputs.sha);
    else {
      assert.equal(step, 'install');
      const path = join(dir, file.name);
      if (file.group === 'apple') installMac(path, dir, data.version, process.arch);
      else installWindows(path, dir, data.version);
      appendFileSync(inputs.output, 'verified=true\n');
    }
    passed = true;
  } catch (error) {
    if (actual !== target) label = 'Runner architecture mismatch (expected ' + target + ', got ' + actual + ')';
    else if (error.code === 'ERR_DMG_ARCH' || existsSync(join(dir, 'wrong-architecture')))
      label = 'Installed application architecture mismatch (expected ' + target + ')';
    console.error('::error::' + target + ' failed ' + label);
    process.exitCode = 1;
  } finally {
    appendFileSync(inputs.summary, '- ' + file.name + ' · ' + label + ' · **' + (passed ? 'PASS' : 'FAIL') + '**\n');
  }
}
