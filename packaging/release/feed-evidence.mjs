import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { plan } from './beta.mjs';
import { verifyUpdateZip } from './mac-update.mjs';
import { readBack } from './read-back.mjs';

const api = 'https://api.github.com/repos/nexu-io/open-design';
const json = async path => JSON.parse(await readBack(api + path, { maxBytes: 1024 * 1024 }));

// Use the completed first attempt's step record as the independent digest.
// Release assets and descriptions can change after a successful public check.
export async function checkFeedSource({ version, target, run, file, copy, sha256, size }) {
  assert(/^[1-9]\d*$/.test(run) && Number.isSafeInteger(Number(run)));
  const { tag, files } = plan({ version, platforms: ['apple', 'windows'] });
  const installer = files.find(f => f.target === target);
  const path = '/actions/runs/' + run;
  const attempt = await json(path);
  const sha = attempt.head_sha;
  assert(attempt.id === Number(run) && attempt.run_attempt === 1 && attempt.event === 'push' &&
    attempt.path === '.github/workflows/next-beta-publish.yml' && attempt.head_branch === 'next-beta-publish' &&
    attempt.status === 'completed' && attempt.conclusion === 'success' && /^[a-f0-9]{40}$/.test(sha));

  const release = await json('/releases/tags/' + tag);
  assert(release.tag_name === tag && release.prerelease === true && release.draft === false &&
    release.body.endsWith('\n\nOpenDesign desktop beta · ' + sha + ' · run ' + run));
  let { object } = await json('/git/ref/tags/' + tag);
  if (object.type === 'tag') {
    assert.match(object.sha, /^[a-f0-9]{40}$/);
    ({ object } = await json('/git/tags/' + object.sha));
  }
  assert(object.type === 'commit' && object.sha === sha);
  const assets = release.assets.filter(a => a.name === installer.name);
  assert.equal(assets.length, 1);
  const asset = assets[0];
  assert(asset.state === 'uploaded' && /^sha256:[a-f0-9]{64}$/.test(asset.digest));

  const { jobs, total_count } = await json(path + '/attempts/1/jobs?per_page=100');
  assert.equal(jobs.length, total_count);
  const success = job => job.conclusion === 'success' && job.run_id === attempt.id &&
    job.run_attempt === 1 && job.head_sha === sha;
  const passed = (job, name) => job.steps.some(s => s.name === name && s.conclusion === 'success');
  assert.equal(jobs.filter(job => job.name === 'public-check' && success(job) &&
    passed(job, 'Require proofs and all public installer checks')).length, 1);
  assert.equal(jobs.filter(job => success(job) && passed(job, 'Verify ' + installer.name + ' ' + asset.digest) &&
    passed(job, 'Check native trust, install, launch offline and uninstall')).length, 1);

  if (installer.group === 'windows') {
    assert(asset.size === size && asset.digest === 'sha256:' + sha256);
  } else {
    // The update ZIP is derived locally. Compare the exact staged bytes against
    // the signed app in a fresh, hash-checked snapshot of this run's DMG.
    await verifyUpdateZip(join(dirname(file), installer.name), asset.digest.slice(7),
      version, target.split('-')[1], copy);
  }
}
