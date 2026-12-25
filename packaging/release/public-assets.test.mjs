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
  assert.doesNotMatch(workflow.slice(preflight), /\n +if:/);
});
