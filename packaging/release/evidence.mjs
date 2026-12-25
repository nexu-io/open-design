// Adapted from nexu-io/opentv@f8ce87cc scripts/release/evidence.ts (Apache-2.0).
import assert from 'node:assert/strict';
import { readBack } from './read-back.mjs';

const repo = 'nexu-io/open-design';
const api = 'https://api.github.com/repos/' + repo;
const json = async (read, path) => JSON.parse(await read(api + path, { maxBytes: 4 * 1024 * 1024 }));
const validId = id => Number.isSafeInteger(id) && id > 0;

export async function requireNextCI(sha, read = readBack) {
  assert.match(sha, /^[0-9a-f]{40}$/);
  const result = await json(read, '/actions/workflows/next-ci.yml/runs?branch=next&event=push&head_sha=' + sha);
  const latest = result.workflow_runs[0];
  assert(latest && latest.path === '.github/workflows/next-ci.yml' && latest.head_sha === sha &&
    latest.event === 'push' && latest.head_branch === 'next' && latest.head_repository?.full_name === repo &&
    latest.status === 'completed' && latest.conclusion === 'success', 'No successful next CI for this commit');
}

// Call immediately before each conditional pointer write, including the v1
// bridge. Native upgrade evidence for the exact update bytes is also required.
export async function requirePublicChecks({ sha, runId, releaseId, tag }, read = readBack) {
  assert.match(sha, /^[0-9a-f]{40}$/);
  assert(validId(runId) && validId(releaseId));
  assert.match(tag, /^desktop-next-v\d+\.\d+\.\d+-beta\.\d+$/);
  const release = await json(read, '/releases/tags/' + tag);
  assert(release.id === releaseId && release.tag_name === tag && release.draft === false &&
    release.prerelease === true && release.author?.login === 'github-actions[bot]' &&
    release.body.endsWith('OpenDesign desktop beta · ' + sha + ' · run ' + runId), 'Unrelated public release');
  const path = '/actions/runs/' + runId;
  const run = await json(read, path);
  assert(run.id === runId && run.run_attempt === 1 && run.path === '.github/workflows/next-beta-publish.yml' &&
    run.head_repository?.full_name === repo && run.head_sha === sha && run.head_branch === 'next-beta-publish' &&
    run.event === 'push' && run.status === 'completed' && run.conclusion === 'success', 'Unverified publication run');
  const result = await json(read, path + '/attempts/1/jobs');
  assert.equal(result.total_count, result.jobs.length, 'Incomplete job evidence');
  const required = new Map([
    ['publish', ['Recheck reviewed draft bytes and publish only as a prerelease']],
    ['proof / attest', ['Verify the public release and every bound inventory', 'Attest public provenance',
      'Attest Apple silicon inventory', 'Attest Intel inventory', 'Attest Windows inventory']],
  ]);
  for (const target of ['darwin-arm64', 'darwin-x64', 'win32-x64'])
    required.set('public-check (' + target + ')', ['Verify public installer and launch']);
  for (const [name, steps] of required) {
    const matches = result.jobs.filter(job => job.name === name);
    assert(matches.length === 1 && matches[0].run_id === runId && matches[0].head_sha === sha &&
      matches[0].status === 'completed' && matches[0].conclusion === 'success', 'Missing green job: ' + name);
    for (const step of steps) {
      const hits = matches[0].steps.filter(item => item.name === step);
      assert(hits.length === 1 && hits[0].conclusion === 'success', 'Missing green step: ' + step);
    }
  }
}

if (import.meta.main) await requireNextCI(process.env.GITHUB_SHA);
