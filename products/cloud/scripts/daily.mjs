import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { api, checkHistory, daily, git, repo, requireThat, verifyLane, windowAt } from '../.github/scripts/daily-policy.mjs';

function canonicalRemote() {
  for (const name of ['origin', 'upstream']) {
    if (!git('remote').split('\n').includes(name)) continue;
    const url = git('remote', 'get-url', name);
    const slug = url.replace(/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)/i, '');
    if (slug !== url && slug.replace(/\/$/, '').replace(/\.git$/i, '').toLowerCase() === repo) return name;
  }
  throw new Error('Set origin or upstream to the official GitHub repository ' + repo + '.');
}

function activeLane() {
  const { lane, open } = windowAt();
  requireThat(open, 'Daily intake is closed from 18:00 to 20:00 Shanghai.');
  return lane;
}

function refresh(lane, remote) {
  verifyLane(lane);
  const ref = name => 'refs/remotes/' + remote + '/' + name;
  git('fetch', '--no-tags', remote, ...[lane, 'main'].map(name => 'refs/heads/' + name + ':' + ref(name)));
  requireThat(activeLane() === lane, 'Lane changed during fetch. Retry.');
  return { base: git('rev-parse', ref(lane)), main: git('rev-parse', ref('main')) };
}

function branchName(name) {
  requireThat(name && name !== 'main' && !name.startsWith('daily/') && !name.startsWith('hotfix/') &&
    !name.startsWith('-') && !name.startsWith('@') && git('check-ref-format', '--branch', name) === name,
  'Supply a feature branch name, for example feature/OPEND-123.');
  return name;
}

function record(name, lane, base) {
  git('config', '--local', 'branch.' + name + '.gh-merge-base', lane);
  git('config', '--local', 'branch.' + name + '.daily-start', base);
}

function optionalConfig(key, ...flags) {
  try {
    return git('config', ...flags, '--get', key);
  } catch (error) {
    if (error.status === 1 && !error.stderr?.trim()) return '';
    throw error;
  }
}

function recorded(name) {
  const key = 'branch.' + name + '.';
  const config = suffix => optionalConfig(key + suffix, '--local');
  const lane = config('gh-merge-base');
  const start = config('daily-start');
  requireThat(daily.test(lane) && /^[0-9a-f]{40}$/.test(start), 'Unknown branch origin. Use daily:start and replay only your feature commits.');
  requireThat(git('merge-base', start, 'HEAD') === start, 'Branch history changed. Inspect it manually.');
  return { lane, start };
}

function previousHead(name) {
  // daily:start uses --no-track. Prefer an explicit push remote, then tracking, then origin.
  const config = optionalConfig;
  const branch = 'branch.' + name + '.';
  const tracking = config(branch + 'remote');
  const remote = config(branch + 'pushRemote') || config('remote.pushDefault') || tracking || 'origin';
  const url = git('remote', 'get-url', '--push', '--all', '--', remote);
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([a-z0-9-]+)\/[a-z0-9_.-]+\/?$/i.exec(url);
  requireThat(match, 'Cannot determine a unique GitHub push owner. Check the branch remote before migrating.');
  const tracked = config(branch + 'merge');
  const ref = remote === tracking && tracked.startsWith('refs/heads/') ? tracked.slice('refs/heads/'.length) : name;
  return match[1] + ':' + encodeURIComponent(ref);
}

function migrate(name, old, lane, base, main, next) {
  requireThat(old.lane !== lane, 'Already on the current lane.');
  const email = git('config', 'user.email');
  const head = git('rev-parse', 'HEAD');
  const range = old.start + '..' + head;
  requireThat(git('rev-list', '--count', range) !== '0' && !git('rev-list', '--merges', '-1', range),
    'Expected unmerged linear feature work. Inspect the old branch manually.');
  requireThat(git('log', '--format=%ae', range).split('\n').every(author => author === email),
    'Mixed authorship. Select your own commits manually.');
  const prior = api('pulls?state=closed&head=' + previousHead(name) + '&per_page=100');
  requireThat(prior.length < 100 && !prior.some(pr => pr.merged_at), 'Previous merge or incomplete history. Check for duplicate work.');
  requireThat(git('cherry', base, head, old.start).split('\n').every(line => line.startsWith('+ ')) &&
    git('rev-list', '--count', head, '--not', base, old.start) === git('rev-list', '--count', range),
  'Some commits already landed. Inspect the patch before moving it.');
  const target = branchName(next ?? name + '-' + lane.slice(6));
  const commits = git('rev-list', '--reverse', range).split('\n');
  requireThat(activeLane() === lane, 'Lane changed during migration.');
  git('switch', '--no-track', '-c', target, base);
  record(target, lane, base);
  try {
    git('cherry-pick', ...commits);
  } catch (error) {
    console.error('Migration stopped on ' + target + '. Resolve and run git cherry-pick --continue, or git cherry-pick --abort and switch back to ' + name + '.');
    throw error;
  }
  checkHistory({ base, main, head: 'HEAD' });
  console.log('Review ' + target + ' against ' + lane + '. Original branch preserved: ' + name);
}

function run([command, ...args]) {
  requireThat(['start', 'pr', 'migrate'].includes(command), 'Expected start, pr or migrate.');
  requireThat(!git('status', '--porcelain') && !['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply', 'sequencer']
    .some(file => existsSync(git('rev-parse', '--git-path', file))), 'Finish pending Git operations and commit or stash changes first.');
  const lane = activeLane();
  const remote = canonicalRemote();
  const { base, main } = refresh(lane, remote);
  if (command === 'start') {
    requireThat(args.length === 1, 'Usage: npm run daily:start -- feature/OPEND-123');
    const name = branchName(args[0]);
    git('switch', '--no-track', '-c', name, base);
    record(name, lane, base);
    console.log(name + ' starts at ' + lane + ' @ ' + base.slice(0, 12));
    return;
  }
  const name = branchName(git('branch', '--show-current'));
  const old = recorded(name);
  if (command === 'migrate') {
    requireThat(args.length <= 1, 'Usage: npm run daily:migrate -- [new-branch]');
    return migrate(name, old, lane, base, main, args[0]);
  }
  requireThat(old.lane === lane, 'Run npm run daily:migrate before opening a PR for ' + lane + '.');
  requireThat(remote === 'origin', 'Fork checkout. Push to your fork and open a PR manually against ' + repo + ':' + lane + '.');
  requireThat(args.length === 0 || (args.length === 2 && args[0] === '--body-file' && existsSync(args[1])),
    'Usage: npm run daily:pr -- [--body-file path]');
  checkHistory({ base, main, head: 'HEAD' });
  const title = git('log', '-1', '--format=%s');
  const body = args.length ? args : ['--body', '## What changed\n\n' + git('log', '--reverse', '--format=- %s', base + '..HEAD') +
    '\n\n## Validation\n\nNo validation results supplied. Review the diff and record checks before merging.'];
  requireThat(activeLane() === lane, 'Lane closed. Check the next intake window.');
  execFileSync('odc', ['gh', 'pr', 'create', '--repo', repo, '--base', lane, '--head', name,
    '--title', title, ...body, '--no-ensure-ci'], { stdio: 'inherit' });
}

try { run(process.argv.slice(2)); } catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
