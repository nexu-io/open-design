import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import policy from './daily-policy.json' with { type: 'json' };

export const repo = policy.repository;
export const daily = /^daily\/[0-9]{6}$/;
export const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).trimEnd();
export const api = path => JSON.parse(execFileSync('gh', ['api', 'repos/' + repo + '/' + path], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }));
export function requireThat(ok, message) {
  if (!ok) throw new Error(message);
}

export function windowAt(now = new Date()) {
  // Shanghai uses UTC+8 year-round. Advance the acceptance date at 20:00.
  const local = new Date(now.getTime() + 8 * 3600_000);
  const hour = local.getUTCHours();
  if (hour >= 20) local.setUTCDate(local.getUTCDate() + 1);
  return { lane: 'daily/' + local.toISOString().slice(2, 10).replaceAll('-', ''), open: hour < 18 || hour >= 20 };
}

export function checkRules(rules, frozen) {
  const has = (id, kind) => rules.some(r => r.ruleset_id === id && r.type === kind);
  requireThat(has(policy.rules.qa, 'update') && has(policy.rules.creation, 'creation') && has(policy.rules.checks, 'pull_request') &&
    has(policy.rules.checks, 'non_fast_forward') && has(policy.rules.checks, 'deletion') &&
    rules.some(r => r.ruleset_id === policy.rules.checks && r.type === 'required_status_checks' &&
      r.parameters.required_status_checks.some(c => c.context === policy.requiredCheck.context && c.integration_id === policy.requiredCheck.integration)),
  'Daily branch protection is incomplete. Ask QA to inspect the rules.');
  requireThat(has(policy.rules.freeze, 'update') === frozen, frozen ? 'QA must freeze this lane before release.' : 'Lane is frozen.');
}

export function verifyLane(lane, frozen = false, request = api) {
  requireThat(daily.test(lane), 'Invalid lane name.');
  checkRules(request('rules/branches/' + encodeURIComponent(lane)), frozen);
}

function forkPoint(a, b) {
  const sha = git('merge-base', '--all', a, b);
  requireThat(/^[0-9a-f]{40}$/.test(sha), 'Ambiguous branch history. Rebuild from the daily branch.');
  return sha;
}

export function checkHistory({ base, head, main, hotfix = false }) {
  const start = forkPoint(main, base);
  requireThat(forkPoint(start, head) === start, 'Missing the lane baseline. Start from the current lane and replay only your work.');
  const range = base + '..' + head;
  const count = Number(git('rev-list', '--count', range));
  requireThat(count > 0, 'No new commits to submit.');
  if (!hotfix) {
    const extra = git('rev-list', '--count', forkPoint(main, head), '--not', base);
    requireThat(extra === '0', 'Includes ' + extra + ' main commit(s) outside the lane. Replay only the feature commits.');
  }
  requireThat(!git('rev-list', '--merges', '-1', range), 'Unexpected merge commit. Replay the intended changes on a clean branch.');
  // All daily merges are squashes. A commit shared with another lane but
  // missing from the target is not part of this feature.
  const first = git('rev-list', '--reverse', range).split('\n')[0];
  const shared = git('for-each-ref', '--contains=' + first, '--format=%(refname)', 'refs/remotes/origin/daily/');
  requireThat(!shared, 'Includes commits from a different daily branch. Replay only the feature commits.');
  return count;
}

export function route(pr, now) {
  const { lane, open } = windowAt(now);
  const target = pr.base.ref;
  const source = pr.head.ref;
  if (target === 'main') {
    requireThat(pr.head.repo?.full_name === repo, 'Release and emergency branches must belong to ' + repo + '.');
    if (/^hotfix\/[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(source)) return 'hotfix';
    requireThat(source === lane && !open, 'Only the frozen release lane (18:00–20:00 Shanghai) or a QA emergency hotfix/* can target main.');
    return 'release';
  }
  requireThat(open && target === lane, open ? 'Target ' + lane + '. Check the diff before changing the base.' : 'Daily intake is closed until 20:00 Shanghai.');
  requireThat(source !== 'main' && !source.startsWith('daily/'), 'Use a separate feature branch.');
  return 'feature';
}

export function releaseSummary(pr, request = api) {
  const { base, head } = pr;
  const commits = git('rev-list', '--reverse', base.sha + '..' + head.sha).split('\n');
  requireThat(commits[0] && !git('rev-list', '--merges', '-1', base.sha + '..' + head.sha), 'Expected a nonempty, squash-only release.');
  // A daily squash may never appear on the default branch. Index the lane itself.
  const bySha = new Map(commits.map(sha => [sha, []]));
  for (let page = 1; ; page++) {
    requireThat(page <= 100, 'Incomplete lane PR history. Inspect before release.');
    const pulls = request('pulls?state=closed&base=' + encodeURIComponent(head.ref) + '&per_page=100&page=' + page);
    for (const pull of pulls) {
      if (!pull.merged_at || pull.base.repo.full_name !== repo || pull.base.ref !== head.ref) continue;
      bySha.get(pull.merge_commit_sha)?.push(pull.number);
    }
    if (pulls.length < 100) break;
  }
  const rows = commits.map(sha => {
    const matches = bySha.get(sha);
    requireThat(matches.length === 1, 'No unique merged lane PR for ' + sha + '. Inspect before release.');
    return '- [#' + matches[0] + '](https://github.com/' + repo + '/pull/' + matches[0] + ') · ' + sha.slice(0, 12);
  });
  return ['### ' + head.ref + ' → main · ' + rows.length + ' PRs', git('diff', '--shortstat', base.sha, 'HEAD'), ...rows,
    '', 'QA must verify the deployed revision and acceptance results before manually merging.'].join('\n');
}

export function checkPull(pr, now = new Date(), request = api) {
  const kind = route(pr, now);
  const { base, head } = pr;
  requireThat(git('rev-parse', 'HEAD^1') === base.sha && git('rev-parse', 'HEAD^2') === head.sha,
    'The PR merge revision changed. Run CI again on the latest revision.');
  if (kind === 'release') {
    verifyLane(head.ref, true, request);
    requireThat(git('rev-parse', 'refs/remotes/origin/' + head.ref) === head.sha, 'Release head moved.');
    return releaseSummary(pr, request);
  }
  const hotfix = kind === 'hotfix';
  if (!hotfix) verifyLane(base.ref, false, request);
  const count = checkHistory({ base: base.sha, head: head.sha, main: 'refs/remotes/origin/main', hotfix });
  return (hotfix ? 'Emergency change for manual QA confirmation' : base.ref) + ' · ' + count + ' feature commit(s)';
}

if (import.meta.main) {
  const [eventPath, summaryPath] = process.argv.slice(2);
  const pr = JSON.parse(readFileSync(eventPath, 'utf8')).pull_request;
  const summary = checkPull(pr);
  console.log(summary);
  appendFileSync(summaryPath, summary + '\n');
}
