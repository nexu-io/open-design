import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { publicAssets } from './public-assets.mjs';
import { plan } from './beta.mjs';

const sha = 'f'.repeat(40);
const data = plan({ version: '1.0.0-beta.3', platforms: ['apple', 'windows'] });
const hash = str => createHash('sha256').update(str).digest('hex');
const signed = Object.fromEntries(data.files.map(({ slot, name }, i) =>
  [slot, { id: i + 1, name, size: 1, hash: hash(String(i)) }]));
const sums = Object.values(signed).map(f => f.hash + '  ' + f.name + '\n').join('');
const run = { plan: data, sha, id: 42, signed, sumsId: 9 };
const release = { id: 42, tag_name: data.tag, draft: false, prerelease: true,
  assets: [...Object.values(signed), { name: 'SHA256SUMS', id: 9, size: sums.length, hash: hash(sums) }]
    .map(f => ({ ...f, state: 'uploaded', digest: 'sha256:' + f.hash })) };

test('tag, exact public inventory and downloads match signing evidence', async () => {
  const download = await publicAssets(run, async (url, opts) => {
    if (url.includes('/releases/tags/')) return JSON.stringify(release);
    if (url.includes('/git/ref/')) return JSON.stringify({ object: { type: 'tag', sha: 'a'.repeat(40) } });
    if (url.includes('/git/tags/')) return JSON.stringify({ object: { type: 'commit', sha } });
    assert(url.startsWith('https://github.com/nexu-io/open-design/releases/download/' + data.tag + '/'));
    const file = release.assets.find(f => url.endsWith('/' + f.name));
    assert.deepEqual(opts, { maxBytes: file.size, size: file.size, sha256: file.hash });
    return file.name;
  });
  for (const file of release.assets) assert.equal(await download(file.name), file.name);
  await assert.rejects(download('other'));
});

test('reject missing, extra, replaced, stale or private releases', async () => {
  for (const patch of [r => r.assets.pop(), r => r.assets.push({}), r => r.assets[1].id++,
    r => r.assets[0].digest = 'sha256:' + '0'.repeat(64), r => r.assets[2].size++,
    r => r.draft = true, r => r.id++, r => r.tag_name += 'x', r => r.sha = '0'.repeat(40)]) {
    const r = structuredClone(release);
    patch(r);
    await assert.rejects(publicAssets(run, async url => JSON.stringify(url.includes('/git/') ?
      { object: { type: 'commit', sha: r.sha ?? sha } } : r)));
  }
});

test('proof workflow restricts issuance to the dedicated caller and pins every action', async () => {
  const { readFileSync } = await import('node:fs');
  const workflow = readFileSync(new URL('../../.github/workflows/next-beta-proof.yml', import.meta.url), 'utf8');
  assert.match(workflow, /workflow_call:/);
  assert.match(workflow, /github.workflow_ref == 'nexu-io\/open-design\/.github\/workflows\/next-beta-publish.yml@refs\/heads\/next-beta-publish'/);
  assert.doesNotMatch(workflow, /workflow_dispatch|secrets\.|contents: write|upload-artifact/);
  assert.equal(workflow.match(/actions\/attest@1e69f48acb82d1966a394da916b4c1698aa569d6/g).length, 4);
  for (const { slot } of data.files) {
    assert(workflow.includes('subject-path: subjects/${{ fromJSON(inputs.' + slot + ').name }}'));
    assert(workflow.includes('sbom-path: ' + slot + '.cdx.json'));
  }
  const preflight = workflow.indexOf('run: node packaging/release/proof.mjs');
  assert(preflight >= 0 && preflight < workflow.indexOf('uses: actions/attest@'));
  assert.doesNotMatch(workflow, /continue-on-error|always\(|!cancelled\(/);
  // Project the full matrix. Only exact selection flags from the validated
  // preflight can omit a platform. Provenance must never have a condition.
  let full = workflow.slice(preflight);
  for (const [slot, title] of [['arm64', 'Apple silicon'], ['intel', 'Intel'], ['windows', 'Windows']]) {
    const step = '      - name: Attest ' + title + ' inventory\n';
    const selected = step + "        if: steps.prepare.outputs." + slot + " == 'true'\n";
    assert(full.includes(selected + '        uses: actions/attest@'));
    full = full.replace(selected, step);
  }
  assert.doesNotMatch(full, /\n +if:/);
  const recheck = workflow.split('\n  attest:')[0];
  assert.match(recheck, /needs: attest/);
  assert(recheck.includes('name: Verify ${{ matrix.name }} sha256:${{ matrix.hash }}'));
  assert.match(recheck, /fromJSON\(needs.attest.outputs.matrix\)/);
  assert.doesNotMatch(recheck, /: write|\n +if:/);
  assert.equal(recheck.match(/GH_TOKEN:/g).length, 1);
  assert.match(recheck, /recheck.mjs download[^]*GH_TOKEN:[^]*recheck.mjs verify[^]*recheck.mjs install/);
});

test('native recheck rejects corrupt bytes or failed proof before trusting an installer', async t => {
  const { mkdtempSync, rmSync, existsSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { downloadPublic, verifyProofs } = await import('./recheck.mjs');
  const { readBack } = await import('./read-back.mjs');
  const root = mkdtempSync(join(tmpdir(), 'proof-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [i, file] of data.files.entries()) {
    const bom = { specVersion: '1.6', target: file.target };
    const batch = { ...run, signed: { ...signed, [file.slot]: { ...signed[file.slot], bom } } };
    const fetch = corrupt => (url, bounds) => readBack(url, { ...bounds, fetchImpl: async (u, init) => {
      assert.equal(init.credentials, 'omit');
      if (u.pathname.includes('/releases/tags/')) return Response.json(release);
      if (u.pathname.includes('/git/ref/')) return Response.json({ object: { type: 'commit', sha } });
      if (u.pathname.endsWith('/SHA256SUMS')) return new Response(sums);
      return new Response(corrupt ? 'x' : String(i));
    } });
    const dir = join(root, file.target);
    await assert.rejects(downloadPublic(batch, file, dir + '-bad', fetch(true)), /digest mismatch/);
    assert(!existsSync(join(dir + '-bad', file.name)));
    await downloadPublic(batch, file, dir, fetch(false));
    for (const fault of ['', 'proof', 'predicate']) {
      const calls = [];
      const gh = (tool, args, opts) => {
        assert.equal(opts.cwd, dir);
        assert.equal(tool, 'gh');
        assert.deepEqual(args.slice(0, 2), ['attestation', 'verify']);
        assert.deepEqual(args.slice(3, 12), ['-R', 'nexu-io/open-design', '--signer-workflow',
          'nexu-io/open-design/.github/workflows/next-beta-proof.yml', '--source-ref', 'refs/heads/next-beta-publish',
          '--source-digest', sha, '--deny-self-hosted-runners']);
        calls.push(args[2]);
        if (fault === 'proof') return { status: 1, stderr: 'private' };
        if (calls.length < 3) return { status: 0 };
        assert.deepEqual(args.slice(12), ['--predicate-type', 'https://cyclonedx.org/bom', '--format', 'json']);
        const predicate = fault === 'predicate' ? {} : bom;
        return { status: 0, stdout: JSON.stringify([{ verificationResult: { statement: { predicate } } }]) };
      };
      const check = verifyProofs(dir, file, sha, gh, () => {});
      if (fault) await assert.rejects(check, fault === 'proof' ? /verification failed/ : /SBOM differs/);
      else await check;
      assert.deepEqual(calls, fault === 'proof' ? Array(4).fill('SHA256SUMS') : ['SHA256SUMS', file.name, file.name]);
    }
  }
});

test('Windows checks trust before execution and verifies clean removal after the first window', async () => {
  const { readFileSync } = await import('node:fs');
  const ps = readFileSync(new URL('recheck.ps1', import.meta.url), 'utf8');
  let offset = 0;
  for (const part of ['verify /pa /all /tw', 'Get-AuthenticodeSignature', 'TimeStamperCertificate',
    'Confirm-Publisher', 'Expected clean runner', 'Confirm-ReleaseFile $Setup', 'Start-Process $Setup',
    'Confirm-ReleaseFile $uninstall', 'Confirm-ReleaseFile $copy', 'Confirm-ReleaseFile $exe', 'Amd64',
    '$pkg.version -cne $Version', 'Start-Process $exe', '--internal-install-smoke', 'installed.png',
    'finally', 'Start-Process $copy', '"/S _?=$root"', '$result.ExitCode -ne 0', 'Test-Path -LiteralPath $root',
    'Test-Path -LiteralPath $key', 'finally', 'foreach ($path in $copy, $root, $key)', 'Remove-Item -LiteralPath $path']) {
    const found = ps.indexOf(part, offset);
    assert(found >= offset, part);
    offset = found + part.length;
  }
});

test('wrong runner architecture is visible in the summary before download', async t => {
  const { spawnSync } = await import('node:child_process');
  const { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const root = mkdtempSync(join(tmpdir(), 'wrong-runner-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'packaging/release'), { recursive: true });
  writeFileSync(join(root, 'packaging/release/beta.json'), JSON.stringify({ version: '1.0.0-beta.5', platforms: ['apple'] }));
  const summary = join(root, 'summary');
  const target = process.arch === 'arm64' ? 'darwin-x64' : 'darwin-arm64';
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('recheck.mjs', import.meta.url)), 'download', target], {
    cwd: root, env: { RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_TEMP: root, GITHUB_STEP_SUMMARY: summary },
  });
  assert.equal(result.status, 1);
  assert.match(readFileSync(summary, 'utf8'), /Runner architecture mismatch.*FAIL/);
});
