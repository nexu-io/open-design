import test from 'node:test';
import assert from 'node:assert/strict';
import { requireNextCI, requirePublicChecks } from './evidence.mjs';

const sha = 'a'.repeat(40);
const tag = 'desktop-next-v1.0.0-beta.3';
const run = { id: 11, head_sha: sha, head_repository: { full_name: 'nexu-io/open-design' }, event: 'push',
  head_branch: 'next-beta-publish', path: '.github/workflows/next-beta-publish.yml', run_attempt: 1,
  status: 'completed', conclusion: 'success' };

test('require a successful next push for the requested SHA', async () => {
  const ci = { ...run, path: '.github/workflows/next-ci.yml', head_branch: 'next' };
  const check = patch => requireNextCI(sha, async () => JSON.stringify({ workflow_runs: [{ ...ci, ...patch }] }));
  await check({});
  for (const patch of [{ conclusion: 'failure' }, { head_sha: 'b'.repeat(40) }, { event: 'pull_request' }])
    await assert.rejects(check(patch));
});

test('reject unrelated, missing, skipped, duplicated or failed evidence before replacement', async () => {
  const args = { sha, runId: 11, releaseId: 23, tag };
  const release = { id: 23, tag_name: tag, draft: false, prerelease: true, author: { login: 'github-actions[bot]' },
    body: 'OpenDesign desktop beta · ' + sha + ' · run 11' };
  const jobs = ['publish', 'proof / attest', 'public-check (darwin-arm64)', 'public-check (darwin-x64)',
    'public-check (win32-x64)'].map((name, index) => ({ ...run, name, run_id: run.id,
      steps: (index === 0 ? ['Recheck reviewed draft bytes and publish only as a prerelease'] :
        index === 1 ? ['Verify the public release and every bound inventory', 'Attest public provenance',
          'Attest Apple silicon inventory', 'Attest Intel inventory', 'Attest Windows inventory'] :
          ['Verify public installer and launch']).map(step => ({ name: step, conclusion: 'success' })) }));
  let writes = 0;
  async function replace(patch) {
    const input = structuredClone({ release, run, jobs });
    patch(input);
    await requirePublicChecks(args, async url => JSON.stringify(url.includes('/releases/') ? input.release :
      url.endsWith('/jobs') ? { jobs: input.jobs, total_count: input.jobs.length } : input.run));
    writes++;
  }
  for (const patch of [x => x.release.id++, x => x.release.body += '0', x => x.run.run_attempt++,
    x => x.run.path = '.github/workflows/next-ci.yml', x => x.run.head_repository.full_name = 'fork/other',
    x => x.jobs[1].steps.pop(), x => x.jobs[2].steps[0].conclusion = 'skipped',
    x => x.jobs.pop(), x => x.jobs.push(x.jobs[0]), x => x.jobs[1].conclusion = 'skipped',
    ...jobs.map((_, i) => x => x.jobs[i].conclusion = 'failure')]) await assert.rejects(replace(patch));
  assert.equal(writes, 0);
  await replace(() => {});
  assert.equal(writes, 1);
});
