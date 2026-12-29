import assert from 'node:assert/strict';
import { setTimeout } from 'node:timers/promises';

const repository = 'nexu-io/opengame';
const [owner, name] = repository.split('/');
const query = `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){
  pullRequest(number:$number){state isDraft headRefOid baseRefName baseRefOid mergeable reviewDecision
    labels(first:100){nodes{name} pageInfo{hasNextPage}}
    latestReviews(first:100){nodes{state} pageInfo{hasNextPage}}
    reviewThreads(first:100){nodes{isResolved} pageInfo{hasNextPage}}
    commits(last:1){nodes{commit{oid statusCheckRollup{contexts(first:100){pageInfo{hasNextPage} nodes{
      ... on CheckRun{name status conclusion}
      ... on StatusContext{context state}
    }}}}}}
  }
}}`;

export function cleanupMergeStatus(pr: any, expectedSHA: string, sourceSHA: string): 'ready' | 'waiting' | 'merged' {
  assert.equal(pr.headRefOid, expectedSHA, 'PR changed after publication; rerun on current main');
  if (pr.state === 'MERGED') return 'merged';
  assert.equal(pr.state, 'OPEN', 'PR is no longer open');
  assert.equal(pr.baseRefOid, sourceSHA, 'main advanced while cleanup waited; publish its latest source before cleanup');
  assert(!pr.isDraft && pr.baseRefName === 'main', 'Require a ready PR targeting main');
  for (const page of [pr.labels, pr.latestReviews, pr.reviewThreads]) {
    assert(page && !page.pageInfo.hasNextPage, 'Too many PR records for automatic merge; inspect manually');
  }
  assert(!pr.labels.nodes.some((label: any) => /^(?:hold|do[ -]not[ -]merge|blocked)$/i.test(label.name)), 'PR is on hold');
  assert(pr.mergeable !== 'CONFLICTING', 'Resolve merge conflicts before retrying cleanup');
  assert(!pr.latestReviews.nodes.some((review: any) => review.state === 'CHANGES_REQUESTED'), 'A reviewer requested changes');
  const commit = pr.commits.nodes[0]?.commit;
  assert.equal(commit?.oid, expectedSHA, 'Checks must belong to the cleanup commit');
  const contexts = commit.statusCheckRollup?.contexts;
  if (!contexts) return 'waiting';
  assert(!contexts.pageInfo.hasNextPage, 'Too many checks for automatic merge; inspect manually');
  const checks = contexts.nodes;
  const failed = checks.find((check: any) => check.state === 'FAILURE' || check.state === 'ERROR'
    || ['FAILURE', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE'].includes(check.conclusion));
  assert(!failed, 'CI failed: ' + (failed?.name || failed?.context));
  const standalone = checks.find((check: any) => (check.name || check.context) === 'standalone');
  if (!standalone || (standalone.context ? standalone.state !== 'SUCCESS'
    : standalone.status !== 'COMPLETED' || standalone.conclusion !== 'SUCCESS')) return 'waiting';
  if (checks.some((check: any) => check.context ? check.state !== 'SUCCESS'
    : check.status !== 'COMPLETED' || !['SUCCESS', 'SKIPPED', 'NEUTRAL'].includes(check.conclusion))) return 'waiting';
  if (pr.reviewDecision === 'CHANGES_REQUESTED') throw new Error('A reviewer requested changes');
  if (pr.reviewDecision === 'REVIEW_REQUIRED' || pr.reviewThreads.nodes.some((thread: any) => !thread.isResolved)) return 'waiting';
  return pr.mergeable === 'MERGEABLE' ? 'ready' : 'waiting';
}

export async function mergeCleanupPullRequest(number: number, expectedSHA: string, sourceSHA: string, {
  request = fetch, token = process.env.OPENGAME_MEDIA_MAINTAINER_TOKEN,
  wait = (milliseconds: number) => setTimeout(milliseconds), now = Date.now, timeout = 30 * 60_000,
} = {}): Promise<void> {
  assert(Number.isSafeInteger(number) && number > 0 && /^[a-f0-9]{40}$/.test(expectedSHA) && /^[a-f0-9]{40}$/.test(sourceSHA), 'Require a PR number, cleanup commit and published source commit');
  assert(token, 'Missing maintainer token');
  const api = async (route: string, method: string, body: object): Promise<any> => {
    const response = await request('https://api.github.com/' + route, {
      method, headers: { authorization: 'Bearer ' + token, accept: 'application/vnd.github+json', 'content-type': 'application/json' },
      body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(30_000),
    });
    assert(response.ok, `GitHub ${method} ${route} failed (HTTP ${response.status})`);
    const result = await response.json();
    assert(!result.errors, 'GitHub query failed');
    return result;
  };
  const deadline = now() + timeout;
  while (now() < deadline) {
    const state = await api('graphql', 'POST', { query, variables: { owner, name, number } });
    const pr = state.data?.repository?.pullRequest;
    assert(pr, 'PR not found');
    const status = cleanupMergeStatus(pr, expectedSHA, sourceSHA);
    if (status === 'merged') return;
    if (status === 'ready') {
      // GitHub enforces branch rules and rejects a contributor push racing this request.
      const result = await api(`repos/${repository}/pulls/${number}/merge`, 'PUT', { merge_method: 'squash', sha: expectedSHA });
      assert(result.merged, 'GitHub did not merge the cleanup commit');
      console.log(`Merged PR #${number} at cleanup head ${expectedSHA}`);
      return;
    }
    await wait(15_000);
  }
  throw new Error('Timed out waiting for CI/review; PR remains open. Rerun after resolving the blocker.');
}
