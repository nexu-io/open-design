import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkHistory, checkPull, checkRules, git, repo, route, windowAt } from '../.github/scripts/daily-policy.mjs';

const lane = 'daily/261216';
const open = new Date('2026-12-16T09:59:59Z');
const cutoff = new Date('2026-12-16T10:00:00Z');
const rules = [[29571411, 'update'], [29571422, 'creation'], [29571432, 'pull_request'],
  [29571432, 'non_fast_forward'], [29571432, 'deletion'], [29571432, 'required_status_checks']]
  .map(([ruleset_id, type]) => ({ ruleset_id, type, parameters: { required_status_checks: [{ context: 'standalone', integration_id: 15368 }] } }));
const frozen = [...rules, { ruleset_id: 29571429, type: 'update' }];
const pr = (base, head, owner = repo) => ({ base: { ref: base }, head: { ref: head, repo: { full_name: owner } } });

test('Shanghai acceptance dates roll over at 20:00 including leap days and year end', () => {
  assert.deepEqual(windowAt(open), { lane, open: true });
  assert.deepEqual(windowAt(cutoff), { lane, open: false });
  assert.deepEqual(windowAt(new Date('2026-12-16T11:59:59Z')), { lane, open: false });
  assert.deepEqual(windowAt(new Date('2026-12-16T12:00:00Z')), { lane: 'daily/261217', open: true });
  assert.equal(windowAt(new Date('2026-12-31T12:00Z')).lane, 'daily/270101');
  assert.equal(windowAt(new Date('2028-02-28T12:00Z')).lane, 'daily/280229');
});

test('intake, frozen release and emergency routes are distinct', () => {
  assert.equal(route(pr(lane, 'feature/x'), open), 'feature');
  assert.equal(route(pr('main', lane), cutoff), 'release');
  assert.equal(route(pr('main', 'hotfix/critical'), open), 'hotfix');
  for (const bad of [pr('main', 'feature/x'), pr('main', lane), pr(lane, 'main'), pr('daily/261215', 'feature/x'),
    pr(lane, 'daily/261215'), pr('main', 'hotfix/x', 'fork/opengame'), pr('daily/261216-extra', 'x')]) {
    assert.throws(() => route(bad, open));
  }
  assert.throws(() => route(pr(lane, 'feature/x'), cutoff));
  assert.throws(() => route(pr('main', lane, 'fork/opengame'), cutoff));
});

test('incomplete rules, a wrong check source or a mismatched freeze state fail closed', () => {
  checkRules(rules, false);
  checkRules(frozen, true);
  for (const bad of [[], null, frozen, ...rules.map(item => rules.filter(r => r !== item))]) {
    assert.throws(() => checkRules(bad, false));
  }
  assert.throws(() => checkRules(rules, true));
  const other = structuredClone(rules);
  other.at(-1).parameters.required_status_checks[0].integration_id = 42;
  assert.throws(() => checkRules(other, false));
});

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'daily-'));
  const original = process.cwd();
  process.chdir(dir);
  t.after(() => { process.chdir(original); rmSync(dir, { recursive: true, force: true }); });
  git('init', '-q', '-b', 'main');
  for (const [key, value] of Object.entries({ 'user.name': 'Test', 'user.email': 'qa@example.invalid',
    'core.hooksPath': '/dev/null', 'commit.gpgsign': 'false' })) git('config', key, value);
  return (file, data = file) => {
    writeFileSync(file, data + '\n');
    git('add', file);
    git('commit', '-qm', 'Change ' + file);
    return git('rev-parse', 'HEAD');
  };
}

test('rejects the #1024 graph, old work and daily contamination, but permits parallel PRs', t => {
  const commit = fixture(t);
  const older = commit('older');
  const seed = commit('seed');
  git('branch', lane);
  for (let i = 0; i < 5; i++) commit('main' + i);
  const main = git('rev-parse', 'HEAD');
  const contaminated = commit('explore');
  git('switch', '-q', lane);
  const base = commit('another-feature');
  const inspect = head => checkHistory({ base, main, head });
  assert.throws(() => inspect(contaminated), /5 main commit/);
  assert.throws(() => inspect(older), /baseline/);
  git('switch', '-qc', 'topic', seed);
  const topic = commit('clean');
  assert.equal(inspect(topic), 1);
  git('update-ref', 'refs/remotes/origin/daily/261215', topic);
  assert.throws(() => inspect(topic), /different daily/);
  git('merge', '--no-ff', '-qm', 'merge', lane);
  assert.throws(() => inspect('HEAD'), /merge commit/);
});

test('release requires the exact frozen revision and one merged PR per squash', t => {
  const commit = fixture(t);
  const base = commit('base');
  git('switch', '-qc', lane);
  const head = commit('feature');
  git('update-ref', 'refs/remotes/origin/' + lane, head);
  git('switch', '-q', 'main');
  git('merge', '--no-ff', '-qm', 'synthetic merge', lane);
  const release = pr('main', lane);
  release.base.sha = base;
  release.head.sha = head;
  const linked = { merged_at: '2026-12-16', merge_commit_sha: head, number: 17, base: { ref: lane, repo: { full_name: repo } } };
  const verify = (rows, next = []) => checkPull(release, cutoff, path => {
    if (path.startsWith('rules/')) return frozen;
    assert.match(path, /^pulls\?state=closed&base=daily%2F261216&per_page=100&page=[12]$/);
    return path.endsWith('=1') ? rows : next;
  });
  const page = Array(100).fill({ ...linked, merged_at: null });
  assert.match(verify(page, [linked]), /#17/);
  assert.throws(() => verify([linked, ...page.slice(1)], [linked]), /unique/);
  assert.throws(() => verify([{ ...linked, base: { ...linked.base, ref: 'daily/261215' } }]), /unique/);
  assert.throws(() => verify([{ ...linked, base: { ref: lane, repo: { full_name: 'fork/opengame' } } }]), /unique/);
  assert.match(verify([linked]), /#17/);
  for (const rows of [[], [linked, linked], [{ ...linked, merged_at: null }], [{ ...linked, merge_commit_sha: base }]]) {
    assert.throws(() => verify(rows), /unique/);
  }
  git('update-ref', 'refs/remotes/origin/' + lane, base);
  assert.throws(() => verify([linked]), /moved/);
});

const cli = fileURLToPath(new URL('../scripts/daily.mjs', import.meta.url));
function client(t) {
  const commit = fixture(t);
  const dir = process.cwd();
  const mock = (name, script) => writeFileSync(join(dir, '.git', name), '#!/bin/sh\n' + script + '\n', { mode: 0o755 });
  const real = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
  mock('git', 'if [ "$1" = fetch ]; then exit 0; fi\nexec "' + real + '" "$@"');
  mock('gh', 'case "$2" in */rules/*) echo "$RULES";; */pulls*) echo "$2" > .git/query; echo "$PRIOR";; *) exit 9;; esac');
  mock('odc', 'printf "%s\\n" "$@" > .git/submitted');
  git('remote', 'add', 'origin', 'https://github.com/nexu-io/opengame.git');
  const root = commit('shared');
  git('update-ref', 'refs/remotes/origin/main', root);
  git('update-ref', 'refs/remotes/origin/' + lane, root);
  const env = {
    HOME: dir, PATH: [join(dir, '.git'), dirname(process.execPath), dirname(real), '/usr/bin', '/bin'].join(':'),
    RULES: JSON.stringify(rules), PRIOR: '[]',
  };
  const run = (...args) => {
    const clock = 'globalThis.Date=class extends Date{constructor(){super("2026-12-16T09:00Z")}}';
    const result = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(clock), cli, ...args], { env, encoding: 'utf8' });
    return result.status === 0 ? 'ok' : result.stderr;
  };
  return { run, commit, env };
}

test('start and submit use the same lane and reject a dirty checkout or frozen lane', t => {
  const { run, commit, env } = client(t);
  assert.equal(run('start', 'feature/one'), 'ok');
  assert.equal(git('config', 'branch.feature/one.gh-merge-base'), lane);
  writeFileSync('change', 'pending');
  assert.match(run('pr'), /commit or stash/);
  commit('change');
  assert.equal(run('pr'), 'ok');
  assert.match(readFileSync('.git/submitted', 'utf8'), /--base\ndaily\/261216\n--head\nfeature\/one/);
  env.RULES = JSON.stringify(frozen);
  assert.match(run('pr'), /frozen/);
});

test('migration preserves the original and avoids mixed authors, merged work and duplicate patches', t => {
  const { run, commit, env } = client(t);
  assert.equal(run('start', 'feature/old'), 'ok');
  git('config', 'branch.feature/old.gh-merge-base', 'daily/261215');
  const old = commit('work');
  assert.match(run('pr'), /daily:migrate/);
  git('config', 'user.email', 'other@example.invalid');
  assert.match(run('migrate'), /Mixed authorship/);
  git('config', 'user.email', 'qa@example.invalid');
  env.PRIOR = '[{"merged_at":"today"}]';
  assert.match(run('migrate'), /Previous merge/);
  assert.match(readFileSync('.git/query', 'utf8'), /head=nexu-io:feature%2Fold&/);
  env.PRIOR = '[]';
  git('update-ref', 'refs/remotes/origin/' + lane, old);
  assert.match(run('migrate'), /already landed/);
  git('switch', '-q', 'main');
  const today = commit('new-day');
  git('update-ref', 'refs/remotes/origin/' + lane, today);
  git('switch', '-q', 'feature/old');
  assert.equal(run('migrate'), 'ok');
  assert.equal(git('rev-parse', 'feature/old'), old);
  assert.equal(git('rev-parse', 'HEAD^'), today);
  assert.equal(git('branch', '--show-current'), 'feature/old-261216');
});

test('conflicting migration stops on a separate branch with an abort path', t => {
  const { run, commit } = client(t);
  assert.equal(run('start', 'feature/two'), 'ok');
  git('config', 'branch.feature/two.gh-merge-base', 'daily/261215');
  const old = commit('shared', 'mine');
  git('switch', '-q', 'main');
  git('update-ref', 'refs/remotes/origin/' + lane, commit('shared', 'theirs'));
  git('switch', '-q', 'feature/two');
  assert.match(run('migrate'), /cherry-pick --abort/);
  assert.equal(git('rev-parse', 'feature/two'), old);
  git('cherry-pick', '--abort');
  assert.equal(git('status', '--porcelain'), '');
});

test('fork migration checks the push owner and stops on merged or truncated history', t => {
  const { run, commit, env } = client(t);
  git('remote', 'rename', 'origin', 'upstream');
  git('remote', 'add', 'origin', 'git@github.com:fork-owner/opengame.git');
  assert.equal(run('start', 'feature/fork'), 'ok');
  git('config', 'branch.feature/fork.gh-merge-base', 'daily/261215');
  commit('fork-work');
  env.PRIOR = '[{"merged_at":"today"}]';
  assert.match(run('migrate'), /Previous merge/);
  assert.match(readFileSync('.git/query', 'utf8'), /head=fork-owner:feature%2Ffork&/);
  git('remote', 'add', 'custom', 'https://github.com/another-owner/renamed.git');
  git('config', 'branch.feature/fork.remote', 'custom');
  git('config', 'branch.feature/fork.merge', 'refs/heads/feature/remote-name');
  assert.match(run('migrate'), /Previous merge/);
  assert.match(readFileSync('.git/query', 'utf8'), /head=another-owner:feature%2Fremote-name&/);
  git('config', 'branch.feature/fork.remote', 'upstream');
  git('config', 'branch.feature/fork.pushRemote', 'custom');
  env.PRIOR = JSON.stringify(Array(100).fill({ merged_at: null }));
  assert.match(run('migrate'), /incomplete history/);
  assert.match(readFileSync('.git/query', 'utf8'), /head=another-owner:feature%2Ffork&/);
  git('remote', 'set-url', '--push', 'custom', 'https://example.invalid/other/opengame.git');
  assert.match(run('migrate'), /unique GitHub push owner/);
  assert.equal(git('branch', '--show-current'), 'feature/fork');
});
