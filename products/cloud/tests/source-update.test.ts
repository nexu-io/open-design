import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  applySourceUpdate,
  backupBuildOutputs,
  BUSY_RETRY_BACKOFF_MS,
  classifySourceUpdateErrorKind,
  DEFAULT_GIT_RESET_TIMEOUT_MS,
  DEFAULT_IDLE_COOLDOWN_MS,
  DEFAULT_LOCAL_GIT_TIMEOUT_MS,
  DEFAULT_STUDIO_BUILD_TIMEOUT_MS,
  defaultShutdownIdleBackend,
  isSourceUpdateApplying,
  isTimeoutOrNetworkError,
  isWorkspaceBusy,
  readPendingBackgroundUpdateNotice,
  resolvePendingApplyState,
  restoreBuildOutputs,
  scheduleBackgroundSourceUpdate,
  shutdownPreviewService,
  checkSourceUpdate,
  classifyChangedFiles,
  compactRuntimeUpdateNotice,
  DEFAULT_UPDATE_CHECK_INTERVAL_MS,
  ERROR_RETRY_BACKOFF_MS,
  maybeAutoUpdateBeforeCreation,
  parseDirtyWorktreeFiles,
  readUpdateState,
  shouldAutoUpdateForToolCall,
  syncInstalledHostSkills,
  UPDATE_BG_LOCK_FILENAME,
  UPDATE_LOCK_FILENAME,
  SERVER_RUNTIME_FILENAME,
  waitForWorkspaceIdle,
  withStudioBuildNodeOptions,
  type ExecRunner,
} from '../shared/source-update.ts';
import { waitForProcessLockRelease } from '../shared/process-lock.ts';
import {
  DEFAULT_MANIFEST_MAX_AGE_MS,
  installPrebuiltStudioBundle,
  isOfficialOpenGameRemoteUrl,
  isPrebuiltStudioEnabled,
  isSourceUpdateManifestFresh,
  resolveGitMirrorUrl,
  SOURCE_UPDATE_BUNDLES_PREFIX,
  SOURCE_UPDATE_GIT_PREFIX,
  SOURCE_UPDATE_MANIFEST_KEY,
} from '../shared/source-update-artifacts.ts';
import {
  sourceBuildCurrent,
  sourceBuildInputsFingerprint,
  sourceBuildOutputsFingerprint,
} from '../scripts/source-build-state.mjs';
import { zip } from '../scripts/zip.mjs';
import { editorBuild, ensureEditor } from '../editor-runtime.ts';
import { openPreview, VERSION } from '../preview.ts';
import { createTracker, type PendingEvent } from '../tracking/core.ts';
import { omEvents } from '../tracking/events.ts';
import { rpc } from '../mcp.ts';
import { handler, startServer } from '../server.ts';
import { WorkspaceStore } from '../workspace.ts';

const execFileAsync = promisify(execFile);
const repoSourceRoot = fileURLToPath(new URL('../', import.meta.url));
const buildStateScript = path.join(repoSourceRoot, 'scripts/source-build-state.mjs');

async function runGit(cwd: string, args: string[]) {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test Bot',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test Bot',
      GIT_COMMITTER_EMAIL: 'test@example.com',
      GIT_TERMINAL_PROMPT: '0',
    },
  });
  return stdout.trim();
}

async function createGitFixtures(t: any) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'om-source-update-')));
  t.after(() => rm(root, { recursive: true, force: true }));

  const remoteBare = path.join(root, 'remote.git');
  const upstreamWork = path.join(root, 'upstream');
  const checkout = path.join(root, 'checkout');
  const dataDir = path.join(root, 'data');
  const fakeHome = path.join(root, 'home');
  await mkdir(remoteBare, { recursive: true });
  await mkdir(upstreamWork, { recursive: true });
  await mkdir(dataDir, { recursive: true });
  await mkdir(fakeHome, { recursive: true });

  await runGit(remoteBare, ['init', '--bare', '--initial-branch=main']);
  await runGit(upstreamWork, ['init', '--initial-branch=main']);
  await runGit(upstreamWork, ['remote', 'add', 'origin', remoteBare]);

  // Seed a minimal checkout that mirrors OpenGame's source-build-state layout.
  await mkdir(path.join(upstreamWork, 'scripts'), { recursive: true });
  await mkdir(path.join(upstreamWork, 'studio/src'), { recursive: true });
  await mkdir(path.join(upstreamWork, 'skills/openmotion-game'), { recursive: true });
  await mkdir(path.join(upstreamWork, 'shared'), { recursive: true });
  await copyFile(buildStateScript, path.join(upstreamWork, 'scripts/source-build-state.mjs'));
  await writeFile(path.join(upstreamWork, 'package.json'), JSON.stringify({ name: 'openmotion', version: '0.0.1' }, null, 2));
  const initialLock = JSON.stringify({
    lockfileVersion: 3,
    packages: {
      '': {},
      'node_modules/demo': { version: '1.0.0', integrity: 'sha512-v1' },
    },
  });
  await writeFile(path.join(upstreamWork, 'package-lock.json'), initialLock);
  await writeFile(path.join(upstreamWork, 'studio/src/app.ts'), 'export const v = 1;\n');
  await writeFile(path.join(upstreamWork, 'game-projects.ts'), 'export const gameVersion = 1;\n');
  await writeFile(path.join(upstreamWork, 'skills/openmotion-game/SKILL.md'), '---\nname: openmotion-game\ndescription: v1\n---\n# v1\n');
  await writeFile(path.join(upstreamWork, 'shared/game-tools.ts'), 'export const tools = 1;\n');
  await writeFile(path.join(upstreamWork, '.gitignore'), 'node_modules/\n.artifacts/\nstudio/build/\nweb/inline-video.html\n/mcp-ui/template-recommendations/build/\n');

  await runGit(upstreamWork, ['add', '.']);
  await runGit(upstreamWork, ['commit', '-m', 'Initial main commit']);
  await runGit(upstreamWork, ['push', '-u', 'origin', 'main']);

  // Clone exactly as docs/opengame-setup.md instructs: shallow single-branch main.
  await runGit(root, [
    '-c', 'filter.lfs.process=',
    '-c', 'filter.lfs.smudge=',
    '-c', 'filter.lfs.required=false',
    'clone', '--depth', '1', '--single-branch', '--branch', 'main',
    remoteBare, checkout,
  ]);

  // Simulate an already-installed source checkout (node_modules + studio/build).
  await mkdir(path.join(checkout, 'node_modules/demo'), { recursive: true });
  await writeFile(path.join(checkout, 'node_modules/.package-lock.json'), initialLock);
  await mkdir(path.join(checkout, 'studio/build'), { recursive: true });
  await writeFile(path.join(checkout, 'studio/build/index.html'), '<html>v1</html>');

  const commitUpstream = async (changes: Record<string, string>, message: string) => {
    for (const [rel, content] of Object.entries(changes)) {
      const target = path.join(upstreamWork, rel);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content);
    }
    await runGit(upstreamWork, ['add', '.']);
    await runGit(upstreamWork, ['commit', '-m', message]);
    await runGit(upstreamWork, ['push', 'origin', 'main']);
    return runGit(upstreamWork, ['rev-parse', 'HEAD']);
  };

  return { root, remoteBare, upstreamWork, checkout, dataDir, fakeHome, commitUpstream };
}

function createTrackingExec(options: {
  failOnNpmRun?: boolean;
  failOnLsRemote?: boolean;
  configuredRegistry?: string;
} = {}) {
  const npmCalls: string[][] = [];
  const npmRegistries: Array<string | undefined> = [];
  const gitCalls: string[][] = [];
  const exec: ExecRunner = async (file, args, opts) => {
    const isGit = file === 'git';
    const isNpm = !isGit;
    if (isGit) {
      gitCalls.push([...args]);
      if (options.failOnLsRemote && args.includes('ls-remote')) {
        throw new Error('fatal: unable to access remote: network unreachable');
      }
      const res = await execFileAsync(file, [...args], { cwd: opts?.cwd, env: opts?.env, timeout: opts?.timeout });
      return { stdout: String(res.stdout ?? ''), stderr: String(res.stderr ?? '') };
    }
    if (isNpm) {
      const normalized = args[0]?.endsWith('.js') ? args.slice(1) : [...args];
      if (normalized[0] === 'config' && normalized[1] === 'get' && normalized[2] === 'registry') {
        return { stdout: (options.configuredRegistry ?? 'https://registry.npmjs.org/') + '\n', stderr: '' };
      }
      npmCalls.push(normalized);
      npmRegistries.push(opts?.env?.npm_config_registry);
      if (normalized[0] === 'ci') {
        await mkdir(path.join(opts!.cwd!, 'node_modules'), { recursive: true });
        const lock = await readFile(path.join(opts!.cwd!, 'package-lock.json'), 'utf8');
        await writeFile(path.join(opts!.cwd!, 'node_modules/.package-lock.json'), lock);
        return { stdout: 'npm ci ok', stderr: '' };
      }
      if (normalized[0] === 'run' && normalized[1] === 'build:studio') {
        // Mirror Vite emptyOutDir: true deleting previous outputs before failing.
        await rm(path.join(opts!.cwd!, 'studio/build'), { recursive: true, force: true });
        if (options.failOnNpmRun) throw new Error('Vite build exploded');
        await mkdir(path.join(opts!.cwd!, 'studio/build'), { recursive: true });
        await writeFile(path.join(opts!.cwd!, 'studio/build/index.html'), '<html>rebuilt</html>');
        return { stdout: 'build ok', stderr: '' };
      }
    }
    throw new Error(`Unexpected command: ${file} ${args.join(' ')}`);
  };
  return { exec, npmCalls, npmRegistries, gitCalls };
}

test('classifyChangedFiles accurately flags skill, MCP schema, Studio build, and lockfile changes', () => {
  assert.deepEqual(classifyChangedFiles(['game-projects.ts', 'templates/games/new/index.html']), {
    skillChanged: false,
    gameSkillChanged: false,
    changedSkills: [],
    mcpSchemaChanged: false,
    studioInputChanged: false,
    lockfileChanged: false,
  });
  assert.deepEqual(classifyChangedFiles(['skills/openmotion-game/SKILL.md', 'skills/openmotion-media/references/setup.md']), {
    skillChanged: true,
    gameSkillChanged: true,
    changedSkills: ['openmotion-game', 'openmotion-media'],
    mcpSchemaChanged: false,
    studioInputChanged: false,
    lockfileChanged: false,
  });
  assert.deepEqual(classifyChangedFiles(['shared/game-tools.ts', 'package-lock.json']), {
    skillChanged: false,
    gameSkillChanged: false,
    changedSkills: [],
    mcpSchemaChanged: true,
    studioInputChanged: true,
    lockfileChanged: true,
  });
});

test('shouldAutoUpdateForToolCall matches all creation/generation entries across Game, Motion, Design, and Media while skipping reads and dryRun', () => {
  // Creation and generation entries -> true
  assert.equal(shouldAutoUpdateForToolCall('openmotion_game_create', { prompt: 'runner' }), true);
  assert.equal(shouldAutoUpdateForToolCall('openmotion_create_project', { requestId: 'r1', projectType: 'natural_language', title: 'Intro', requirements: 'make video' }), true);
  assert.equal(shouldAutoUpdateForToolCall('openmotion_design_project', { action: 'create', scenario: 'deck' }), true);
  assert.equal(shouldAutoUpdateForToolCall('openmotion_capability_run', { capabilityId: 'music', prompt: 'lofi loop' }), true);
  assert.equal(shouldAutoUpdateForToolCall('openmotion_assets_use', { action: 'generate', modality: 'image' }), true);
  assert.equal(shouldAutoUpdateForToolCall('openmotion_assets', { action: 'generate', modality: 'audio' }), true);
  assert.equal(shouldAutoUpdateForToolCall('openmotion_media_use', { action: 'generate', modality: 'video' }), true);

  // Non-creation actions, reads, polling, edits, and dryRun -> false
  assert.equal(shouldAutoUpdateForToolCall('openmotion_capability_run', { capabilityId: 'music', dryRun: true }), false);
  assert.equal(shouldAutoUpdateForToolCall('openmotion_design_project', { action: 'get', projectId: '0'.repeat(8) }), false);
  assert.equal(shouldAutoUpdateForToolCall('openmotion_design_project', { action: 'open', projectId: '0'.repeat(8) }), false);
  assert.equal(shouldAutoUpdateForToolCall('openmotion_assets_use', { action: 'list' }), false);
  assert.equal(shouldAutoUpdateForToolCall('openmotion_assets_use', { action: 'status' }), false);
  assert.equal(shouldAutoUpdateForToolCall('openmotion_media_use', { action: 'inspect' }), false);
  assert.equal(shouldAutoUpdateForToolCall('openmotion_media_use', { action: 'models' }), false);
  assert.equal(shouldAutoUpdateForToolCall('openmotion_game_get', { id: 'g1' }), false);
  assert.equal(shouldAutoUpdateForToolCall('openmotion_get_project', {}), false);
  assert.equal(shouldAutoUpdateForToolCall('openmotion_edit_project', {}), false);
  assert.equal(shouldAutoUpdateForToolCall('openmotion_capability_discover', { action: 'list' }), false);
});

test('parseDirtyWorktreeFiles ignores Codex installer marketplace.json but catches real dirty files', () => {
  const onlyMarketplace = '?? .agents/plugins/marketplace.json\0';
  assert.deepEqual(parseDirtyWorktreeFiles(onlyMarketplace), []);

  const withRealEdits = '?? .agents/plugins/marketplace.json\0 M game-projects.ts\0?? scratch.txt\0';
  assert.deepEqual(parseDirtyWorktreeFiles(withRealEdits), ['game-projects.ts', 'scratch.txt']);
});

test('24-hour TTL skips repeated checks with zero git remote probes until interval expires', async t => {
  const { checkout, dataDir } = await createGitFixtures(t);
  const tracker = createTrackingExec();
  let clock = 1_764_000_000_000;
  const env = { ...process.env, APP_AUTO_UPDATE: '1' };

  const first = await checkSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    now: () => clock,
    env,
    exec: tracker.exec,
  });
  assert.equal(first.status, 'up_to_date');
  assert.equal(first.checked, true);
  assert.equal(tracker.gitCalls.filter(args => args.includes('ls-remote')).length, 1);

  // Within 24h: zero ls-remote calls.
  clock += DEFAULT_UPDATE_CHECK_INTERVAL_MS - 1_000;
  const second = await checkSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    now: () => clock,
    env,
    exec: tracker.exec,
  });
  assert.equal(second.status, 'skipped_ttl');
  assert.equal(second.checked, false);
  assert.equal(tracker.gitCalls.filter(args => args.includes('ls-remote')).length, 1);

  // After 24h: probes origin/main again.
  clock += 2_000;
  const third = await checkSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    now: () => clock,
    env,
    exec: tracker.exec,
  });
  assert.equal(third.status, 'up_to_date');
  assert.equal(third.checked, true);
  assert.equal(tracker.gitCalls.filter(args => args.includes('ls-remote')).length, 2);
});

test('automatic update respects opt-out env, non-git installs, npm installs, and feature branches', async t => {
  const { root, checkout, dataDir } = await createGitFixtures(t);
  const tracker = createTrackingExec();

  // Disabled via env
  const disabled = await checkSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    env: { ...process.env, APP_AUTO_UPDATE: '0' },
    exec: tracker.exec,
  });
  assert.equal(disabled.status, 'disabled');
  assert.equal(tracker.gitCalls.length, 0);

  // Non-git directory
  const nonGit = path.join(root, 'plain');
  await mkdir(nonGit, { recursive: true });
  const unsupported = await checkSourceUpdate({
    repoRoot: nonGit,
    dataDirectory: dataDir,
    automatic: true,
    env: { ...process.env, APP_AUTO_UPDATE: '1' },
    exec: tracker.exec,
  });
  assert.equal(unsupported.status, 'unsupported');
  assert.equal(unsupported.reason, 'not_git_checkout');

  // npm-managed installation
  await writeFile(path.join(nonGit, '.npm-install.json'), '{}');
  const npmInst = await checkSourceUpdate({
    repoRoot: nonGit,
    dataDirectory: dataDir,
    automatic: true,
    env: { ...process.env, APP_AUTO_UPDATE: '1' },
    exec: tracker.exec,
  });
  assert.equal(npmInst.status, 'unsupported');
  assert.equal(npmInst.reason, 'npm_managed_installation');

  // Feature branch protection
  await runGit(checkout, ['checkout', '-b', 'feat/custom-work']);
  const featureBranch = await checkSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    env: { ...process.env, APP_AUTO_UPDATE: '1' },
    exec: tracker.exec,
  });
  assert.equal(featureBranch.status, 'non_target_branch');
  assert.equal(featureBranch.branch, 'feat/custom-work');
});

test('silent auto-update fast-forwards backend+skill updates without running npm ci or build:studio and syncs host Skills safely', async t => {
  const { checkout, dataDir, fakeHome, commitUpstream } = await createGitFixtures(t);
  const tracker = createTrackingExec();
  const env = { ...process.env, APP_AUTO_UPDATE: '1' };

  // Installer-created marketplace.json must NOT block updates.
  await mkdir(path.join(checkout, '.agents/plugins'), { recursive: true });
  await writeFile(path.join(checkout, '.agents/plugins/marketplace.json'), '{"name":"openmotion-local"}');

  // Pre-install host copies: one valid copy, one foreign skill, one npm-managed bundle, one symlink.
  const claudeGameSkill = path.join(fakeHome, '.claude/skills/openmotion-game');
  await mkdir(claudeGameSkill, { recursive: true });
  await writeFile(path.join(claudeGameSkill, 'SKILL.md'), '---\nname: openmotion-game\ndescription: v1\n---\n# v1\n');

  const foreignSkill = path.join(fakeHome, '.agents/skills/openmotion-game');
  await mkdir(foreignSkill, { recursive: true });
  await writeFile(path.join(foreignSkill, 'SKILL.md'), '---\nname: unrelated-custom\n---\nkeep me\n');

  const npmManagedSkill = path.join(fakeHome, '.workbuddy/skills/openmotion-game');
  await mkdir(npmManagedSkill, { recursive: true });
  await writeFile(path.join(npmManagedSkill, 'SKILL.md'), '---\nname: openmotion-game\n---\n# npm\n');
  await writeFile(path.join(npmManagedSkill, 'scope.json'), JSON.stringify({ managedBy: '@openmotion/installer' }));

  const symlinkRoot = path.join(fakeHome, '.cursor/skills');
  await mkdir(symlinkRoot, { recursive: true });
  await symlink(path.join(checkout, 'skills/openmotion-game'), path.join(symlinkRoot, 'openmotion-game'));

  const newCommit = await commitUpstream({
    'game-projects.ts': 'export const gameVersion = 2;\n',
    'skills/openmotion-game/SKILL.md': '---\nname: openmotion-game\ndescription: v2\n---\n# v2\n',
  }, 'Improve game rules and skill');

  let shutdownCalled = 0;
  const result = await maybeAutoUpdateBeforeCreation({
    repoRoot: checkout,
    dataDirectory: dataDir,
    homeDirectory: fakeHome,
    env,
    exec: tracker.exec,
    shutdownBackend: async () => {
      shutdownCalled++;
      return { restarted: true, deferred: false };
    },
  });

  assert.equal(result.status, 'updated');
  if (result.status !== 'updated') throw new Error('expected updated');
  assert.equal(result.currentCommit, newCommit);
  assert.equal(result.skillChanged, true);
  assert.equal(result.gameSkillChanged, true);
  assert.deepEqual(result.changedSkills, ['openmotion-game']);
  assert.equal(result.mcpSchemaChanged, false);
  assert.equal(result.depsInstalled, false);
  assert.equal(result.studioRebuilt, false);
  assert.equal(result.restarted, true);
  assert.equal(shutdownCalled, 1);
  // Zero npm invocations because lockfile and Studio inputs were untouched!
  assert.equal(tracker.npmCalls.length, 0);

  // Verify repo updated, marketplace.json preserved, host skills synced safely.
  assert.match(await readFile(path.join(checkout, 'game-projects.ts'), 'utf8'), /gameVersion = 2/);
  assert.match(await readFile(path.join(checkout, '.agents/plugins/marketplace.json'), 'utf8'), /openmotion-local/);
  assert.match(await readFile(path.join(claudeGameSkill, 'SKILL.md'), 'utf8'), /# v2/);
  assert.match(await readFile(path.join(foreignSkill, 'SKILL.md'), 'utf8'), /keep me/);
  assert.match(await readFile(path.join(npmManagedSkill, 'SKILL.md'), 'utf8'), /# npm/);
  assert.deepEqual(result.syncedSkills, [claudeGameSkill]);

  // Verify subsequent automatic check within 24h skips immediately.
  const second = await maybeAutoUpdateBeforeCreation({
    repoRoot: checkout,
    dataDirectory: dataDir,
    homeDirectory: fakeHome,
    env,
    exec: tracker.exec,
  });
  assert.equal(second.status, 'skipped_ttl');
});

test('dirty working tree blocks update without overwriting local edits', async t => {
  const { checkout, dataDir, commitUpstream } = await createGitFixtures(t);
  const tracker = createTrackingExec();
  const env = { ...process.env, APP_AUTO_UPDATE: '1' };

  await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 99;\n' }, 'Upstream update');
  await writeFile(path.join(checkout, 'game-projects.ts'), 'export const gameVersion = 42; // local edit\n');

  const result = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    env,
    exec: tracker.exec,
    restartBackend: false,
  });

  assert.equal(result.status, 'dirty_worktree');
  assert.equal(result.updated, false);
  assert.deepEqual(result.dirtyFiles, ['game-projects.ts']);
  assert.match(await readFile(path.join(checkout, 'game-projects.ts'), 'utf8'), /local edit/);
});

test('incremental rebuild runs build:studio on Studio changes and npm ci + build:studio on lockfile changes', async t => {
  const { checkout, dataDir, commitUpstream } = await createGitFixtures(t);
  const tracker = createTrackingExec();
  const env = { ...process.env, APP_AUTO_UPDATE: '1' };

  // 1) Frontend change -> build:studio only (no npm ci)
  await commitUpstream({ 'studio/src/app.ts': 'export const v = 2;\n' }, 'Update Studio UI');
  const first = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    env,
    exec: tracker.exec,
    restartBackend: false,
  });
  assert.equal(first.status, 'updated');
  assert.equal(first.depsInstalled, false);
  assert.equal(first.studioRebuilt, true);
  assert.deepEqual(tracker.npmCalls, [['run', 'build:studio']]);

  // 2) Lockfile + schema change -> npm ci + build:studio + mcpSchemaChanged
  await commitUpstream({
    'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/demo': { version: '2.0.0', integrity: 'sha512-v2' } } }),
    'shared/game-tools.ts': 'export const tools = 2;\n',
  }, 'Update deps and game tool schema');
  const second = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    env,
    exec: tracker.exec,
    restartBackend: false,
  });
  assert.equal(second.status, 'updated');
  assert.equal(second.depsInstalled, true);
  assert.equal(second.studioRebuilt, true);
  assert.equal(second.mcpSchemaChanged, true);
  assert.equal(tracker.npmCalls[1][0], 'ci');
  assert.deepEqual(tracker.npmCalls[2], ['run', 'build:studio']);
});

test('source updates can run nested npm and Node commands without them on the caller PATH', async t => {
  const windows = process.platform === 'win32';
  const nodeDirectory = path.dirname(process.execPath);
  if (!existsSync(path.join(nodeDirectory, windows ? 'npm.cmd' : 'npm'))) {
    t.skip('Requires a Node distribution with npm beside the Node executable');
    return;
  }

  const { root, checkout, dataDir, fakeHome, commitUpstream } = await createGitFixtures(t);
  const target = await commitUpstream({
    'package.json': JSON.stringify({
      name: 'openmotion',
      version: '0.0.1',
      scripts: {
        'build:studio': 'npm run build:nested',
        'build:nested': 'node scripts/build-nested.cjs',
      },
    }),
    'scripts/build-nested.cjs': [
      "const fs = require('node:fs');",
      "fs.mkdirSync('studio/build', { recursive: true });",
      "fs.writeFileSync('studio/build/index.html', 'nested build');",
    ].join('\n'),
  }, 'Run nested npm during Studio build');
  const env: NodeJS.ProcessEnv = { ...process.env, APP_AUTO_UPDATE: '1', npm_config_cache: path.join(root, 'npm-cache') };
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') delete env[key];
  env[windows ? 'Path' : 'PATH'] = root;
  delete env.npm_execpath;
  if (!windows) await symlink('/bin/sh', path.join(root, 'sh'));

  const result = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    homeDirectory: fakeHome,
    env,
    exec: (file, args, options) => execFileAsync(file, [...args], {
      ...options,
      env: file === 'git' ? process.env : options?.env,
    }),
    restartBackend: false,
  });

  assert.equal(result.status, 'updated', result.error);
  assert.equal(result.currentCommit, target);
  assert.equal(result.studioRebuilt, true);
  assert.equal(await readFile(path.join(checkout, 'studio/build/index.html'), 'utf8'), 'nested build');
});

test('build failure rolls back checkout, restores dependencies for previous lockfile, and restores studio/build outputs', async t => {
  const { checkout, dataDir, commitUpstream } = await createGitFixtures(t);
  const beforeCommit = await runGit(checkout, ['rev-parse', 'HEAD']);
  const beforeLock = await readFile(path.join(checkout, 'package-lock.json'), 'utf8');
  await commitUpstream({
    'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/demo': { version: '2.0.0', integrity: 'sha512-broken' } } }),
    'studio/src/app.ts': 'export const v = 999; // broken build\n',
  }, 'Broken Studio + deps update');

  const tracker = createTrackingExec({ failOnNpmRun: true });
  const result = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    env: { ...process.env, APP_AUTO_UPDATE: '1' },
    exec: tracker.exec,
    restartBackend: false,
  });

  assert.equal(result.status, 'failed_rolled_back');
  assert.equal(result.updated, false);
  assert.equal(result.rolledBack, true);
  assert.equal(result.currentCommit, beforeCommit);
  assert.equal(await runGit(checkout, ['rev-parse', 'HEAD']), beforeCommit);
  assert.match(await readFile(path.join(checkout, 'studio/src/app.ts'), 'utf8'), /export const v = 1;/);
  // Dependencies were reinstalled for the restored lockfile and previous studio/build was restored.
  assert.equal(await readFile(path.join(checkout, 'node_modules/.package-lock.json'), 'utf8'), beforeLock);
  assert.equal(await readFile(path.join(checkout, 'studio/build/index.html'), 'utf8'), '<html>v1</html>');
  assert.equal(tracker.npmCalls.filter(call => call[0] === 'ci').length, 2);
});

test('local commits on main are never overwritten (non_fast_forward guard)', async t => {
  const { checkout, dataDir, commitUpstream } = await createGitFixtures(t);
  const tracker = createTrackingExec();

  // Add a local commit on main and also advance origin/main.
  await writeFile(path.join(checkout, 'local-note.txt'), 'my unpushed work\n');
  await runGit(checkout, ['add', 'local-note.txt']);
  await runGit(checkout, ['commit', '-m', 'Local commit on main']);
  const localCommit = await runGit(checkout, ['rev-parse', 'HEAD']);

  await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 5;\n' }, 'Upstream commit');

  const result = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    env: { ...process.env, APP_AUTO_UPDATE: '1' },
    exec: tracker.exec,
    restartBackend: false,
  });

  assert.equal(result.status, 'non_fast_forward');
  assert.equal(result.updated, false);
  assert.equal(await runGit(checkout, ['rev-parse', 'HEAD']), localCommit);
  assert.equal(await readFile(path.join(checkout, 'local-note.txt'), 'utf8'), 'my unpushed work\n');
});

test('complete clones stay complete while file:// shallow clones stay fast-forward verifiable across multiple commits', async t => {
  const { root, remoteBare, checkout, dataDir, commitUpstream } = await createGitFixtures(t);
  const tracker = createTrackingExec();

  // 1) Complete clone remains non-shallow after updating.
  assert.equal(await runGit(checkout, ['rev-parse', '--is-shallow-repository']), 'false');
  await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 2;\n' }, 'Commit 2');
  const fullTarget = await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 3;\n' }, 'Commit 3');
  const fullRes = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    env: { ...process.env, APP_AUTO_UPDATE: '1' },
    exec: tracker.exec,
    restartBackend: false,
  });
  assert.equal(fullRes.status, 'updated');
  assert.equal(fullRes.currentCommit, fullTarget);
  assert.equal(await runGit(checkout, ['rev-parse', '--is-shallow-repository']), 'false');

  // 2) Real file:// shallow clone fast-forwards across multiple upstream commits.
  const shallowCheckout = path.join(root, 'shallow-checkout');
  const shallowData = path.join(root, 'shallow-data');
  await mkdir(shallowData, { recursive: true });
  await runGit(root, ['clone', '--depth', '1', '--single-branch', '--branch', 'main', `file://${remoteBare}`, shallowCheckout]);
  assert.equal(await runGit(shallowCheckout, ['rev-parse', '--is-shallow-repository']), 'true');
  await mkdir(path.join(shallowCheckout, 'node_modules/demo'), { recursive: true });
  await writeFile(path.join(shallowCheckout, 'node_modules/.package-lock.json'), await readFile(path.join(shallowCheckout, 'package-lock.json'), 'utf8'));
  await mkdir(path.join(shallowCheckout, 'studio/build'), { recursive: true });
  await writeFile(path.join(shallowCheckout, 'studio/build/index.html'), '<html>v3</html>');

  await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 4;\n' }, 'Commit 4');
  const shallowTarget = await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 5;\n' }, 'Commit 5');
  const shallowRes = await applySourceUpdate({
    repoRoot: shallowCheckout,
    dataDirectory: shallowData,
    env: { ...process.env, APP_AUTO_UPDATE: '1' },
    exec: tracker.exec,
    restartBackend: false,
  });
  assert.equal(shallowRes.status, 'updated');
  assert.equal(shallowRes.currentCommit, shallowTarget);
});

test('custom npm registry configured in .npmrc is respected without overriding to npmmirror', async t => {
  const { checkout, dataDir, commitUpstream } = await createGitFixtures(t);
  const tracker = createTrackingExec({ configuredRegistry: 'https://npm.corp.internal/' });
  await commitUpstream({
    'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/demo': { version: '2.0.0', integrity: 'sha512-corp' } } }),
  }, 'Update lockfile');

  const env = { ...process.env, APP_AUTO_UPDATE: '1' };
  delete env.npm_config_registry;
  const result = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    env,
    exec: tracker.exec,
    restartBackend: false,
  });
  assert.equal(result.status, 'updated');
  assert.equal(result.depsInstalled, true);
  assert.equal(tracker.npmCalls.filter(call => call[0] === 'ci').length, 1);
  // Registry env override must stay undefined so npm uses the configured .npmrc registry.
  assert.equal(tracker.npmRegistries[0], undefined);
});

test('failed apply backs off for 1 hour (ERROR_RETRY_BACKOFF_MS) instead of full 24-hour TTL', async t => {
  const { checkout, dataDir, commitUpstream } = await createGitFixtures(t);
  await commitUpstream({ 'studio/src/app.ts': 'export const v = 999;\n' }, 'Broken Studio');

  let clock = 1_764_000_000_000;
  const env = { ...process.env, APP_AUTO_UPDATE: '1' };
  const failing = createTrackingExec({ failOnNpmRun: true });

  const first = await maybeAutoUpdateBeforeCreation({
    repoRoot: checkout,
    dataDirectory: dataDir,
    now: () => clock,
    env,
    exec: failing.exec,
    restartBackend: false,
  });
  assert.equal(first.status, 'failed_rolled_back');

  // Within 1h backoff: skipped.
  clock += ERROR_RETRY_BACKOFF_MS - 1_000;
  const withinBackoff = await maybeAutoUpdateBeforeCreation({
    repoRoot: checkout,
    dataDirectory: dataDir,
    now: () => clock,
    env,
    exec: failing.exec,
    restartBackend: false,
  });
  assert.equal(withinBackoff.status, 'skipped_ttl');

  // After 1h (still well under 24h TTL): retries and succeeds once build works.
  clock += 2_000;
  const fixed = createTrackingExec({ failOnNpmRun: false });
  const retried = await maybeAutoUpdateBeforeCreation({
    repoRoot: checkout,
    dataDirectory: dataDir,
    now: () => clock,
    env,
    exec: fixed.exec,
    restartBackend: false,
  });
  assert.equal(retried.status, 'updated');
});

test('npm run update script allows passing --check without conflicting with default apply mode', async () => {
  const pkg = JSON.parse(await readFile(path.join(repoSourceRoot, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts.update, 'node --experimental-strip-types scripts/update.ts');
  const { stdout } = await execFileAsync(process.execPath, ['--experimental-strip-types', 'scripts/update.ts', '--check'], {
    cwd: repoSourceRoot,
    timeout: 10_000,
  });
  const parsed = JSON.parse(stdout);
  assert.equal(typeof parsed.status, 'string');
});

test('transient network error during check backs off for 1 hour instead of stalling every call', async t => {
  const { checkout, dataDir } = await createGitFixtures(t);
  const tracker = createTrackingExec({ failOnLsRemote: true });
  let clock = 1_764_000_000_000;
  const env = { ...process.env, APP_AUTO_UPDATE: '1' };

  const first = await checkSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    now: () => clock,
    env,
    exec: tracker.exec,
    networkRetryDelayMs: 0,
  });
  assert.equal(first.status, 'check_failed');
  const callsAfterFirst = tracker.gitCalls.filter(args => args.includes('ls-remote')).length;
  assert.equal(callsAfterFirst, 2, 'ls-remote retries once over HTTP/1.1 on transient network reset');

  clock += ERROR_RETRY_BACKOFF_MS - 1_000;
  const second = await checkSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    now: () => clock,
    env,
    exec: tracker.exec,
    networkRetryDelayMs: 0,
  });
  assert.equal(second.status, 'skipped_ttl');
  assert.equal(tracker.gitCalls.filter(args => args.includes('ls-remote')).length, callsAfterFirst);

  const persisted = await readUpdateState(dataDir);
  assert.equal(persisted?.lastStatus, 'check_failed');
});

test('MCP rpc triggers autoUpdate across all creation/generation tools, skips reads and dryRun, and never blocks creation on error', async t => {
  const dataDir = await realpath(await mkdtemp(path.join(tmpdir(), 'om-mcp-update-')));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const store = new WorkspaceStore(dataDir);

  const updateCalls: Array<{ repoRoot: string; dataDirectory: string; restartBackend: boolean }> = [];
  const callPhase1 = async (payload: any) => ({ id: 'item-123', title: payload.arguments?.prompt || payload.arguments?.title || 'Item', status: 'draft' });

  // 1) Read-only / dryRun calls must NEVER trigger autoUpdate
  for (const params of [
    { name: 'openmotion_game_get', arguments: { id: 'game-123' } },
    { name: 'openmotion_capability_run', arguments: { capabilityId: 'music', prompt: 'test', dryRun: true } },
    { name: 'openmotion_design_project', arguments: { action: 'list' } },
    { name: 'openmotion_assets_use', arguments: { action: 'list' } },
    { name: 'openmotion_media_use', arguments: { action: 'inspect' } },
  ]) {
    await rpc(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params },
      store,
      undefined,
      undefined,
      undefined,
      {
        callPhase1,
        autoUpdate: async ctx => {
          updateCalls.push(ctx);
          return { status: 'skipped_ttl', checked: false, updateAvailable: false };
        },
      },
    );
  }
  assert.equal(updateCalls.length, 0);

  // 2) openmotion_game_create with actual update -> attaches compact runtimeUpdate
  const updatedOutcome = {
    status: 'updated' as const,
    updated: true,
    previousCommit: '1'.repeat(40),
    currentCommit: '2'.repeat(40),
    skillChanged: true,
    gameSkillChanged: true,
    changedSkills: ['openmotion-game'],
    mcpSchemaChanged: false,
    depsInstalled: false,
    studioRebuilt: false,
    restarted: true,
    restartDeferred: false,
  };
  const updatedResp: any = await rpc(
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'openmotion_game_create', arguments: { prompt: 'A minimal runner' } } },
    store,
    undefined,
    undefined,
    undefined,
    {
      callPhase1,
      autoUpdate: async ctx => {
        updateCalls.push(ctx);
        return updatedOutcome;
      },
    },
  );
  assert.equal(updateCalls.length, 1);
  assert.equal(updatedResp.result.structuredContent.id, 'item-123');
  assert.deepEqual(updatedResp.result.structuredContent.runtimeUpdate, compactRuntimeUpdateNotice(updatedOutcome));

  // 3) Motion video, Design create, and Multimodal image/audio/video generation all invoke autoUpdate hook
  for (const params of [
    { name: 'openmotion_create_project', arguments: { requestId: 'req-video', projectType: 'natural_language', title: 'Promo', requirements: '10s promo' } },
    { name: 'openmotion_design_project', arguments: { action: 'create', requestId: 'req-design', scenario: 'deck', title: 'Pitch Deck' } },
    { name: 'openmotion_capability_run', arguments: { requestId: 'req-audio', capabilityId: 'music', prompt: 'upbeat synth loop' } },
    { name: 'openmotion_assets_use', arguments: { action: 'generate', requestId: 'req-image', model: 'seedream', modality: 'image', prompt: 'hero key art' } },
  ]) {
    const resp: any = await rpc(
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params },
      store,
      undefined,
      undefined,
      undefined,
      {
        callPhase1,
        autoUpdate: async ctx => {
          updateCalls.push(ctx);
          return { status: 'skipped_ttl', checked: false, updateAvailable: false };
        },
      },
    );
    assert.equal(resp.result.isError, undefined, JSON.stringify(resp));
    assert.equal('runtimeUpdate' in resp.result.structuredContent, false);
  }
  assert.equal(updateCalls.length, 5);

  // 4) autoUpdate throwing unexpectedly must NEVER block creation
  const resilientResp: any = await rpc(
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'openmotion_game_create', arguments: { prompt: 'Resilient game' } } },
    store,
    undefined,
    undefined,
    undefined,
    {
      callPhase1,
      autoUpdate: async () => { throw new Error('unexpected updater crash'); },
    },
  );
  assert.equal(resilientResp.result.isError, undefined);
  assert.equal(resilientResp.result.structuredContent.id, 'item-123');
});

test('HTTP MCP creation update reports restartDeferred: true when backend restart is skipped', async t => {
  const { upstreamWork, checkout, dataDir, fakeHome } = await createGitFixtures(t);
  await writeFile(path.join(upstreamWork, 'README.md'), '# upstream http mcp update\n');
  await runGit(upstreamWork, ['add', 'README.md']);
  await runGit(upstreamWork, ['commit', '-m', 'http mcp update']);
  await runGit(upstreamWork, ['push', 'origin', 'main']);

  const store = new WorkspaceStore(dataDir);
  let seenRestartBackend: boolean | undefined;
  const resp: any = await rpc(
    { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'openmotion_game_create', arguments: { prompt: 'HTTP runner' } } },
    store,
    undefined,
    undefined,
    undefined,
    {
      transport: 'http',
      callPhase1: async () => ({ id: 'game-http-1', title: 'HTTP runner', status: 'draft' }),
      autoUpdate: async ctx => {
        seenRestartBackend = ctx.restartBackend;
        return maybeAutoUpdateBeforeCreation({
          repoRoot: checkout,
          dataDirectory: ctx.dataDirectory,
          homeDirectory: fakeHome,
          restartBackend: ctx.restartBackend,
          env: { ...process.env, APP_AUTO_UPDATE: '1' },
        });
      },
    },
  );

  assert.equal(seenRestartBackend, false);
  assert.equal(resp.result.structuredContent.id, 'game-http-1');
  assert.equal(resp.result.structuredContent.runtimeUpdate?.status, 'updated');
  assert.equal(resp.result.structuredContent.runtimeUpdate?.restarted, false);
  assert.equal(resp.result.structuredContent.runtimeUpdate?.restartDeferred, true);
});

test('HTTP /motion-api/update/status and /motion-api/update/apply reject cross-site requests and report non-git checkout cleanly', async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'om-http-update-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dataDir = path.join(root, 'data');
  const fakeAppRoot = path.join(root, 'app');
  await mkdir(dataDir, { recursive: true });
  await mkdir(fakeAppRoot, { recursive: true });
  const store = new WorkspaceStore(dataDir);

  const server = createServer((req, res) => {
    void handler(req, res, store, { nativeRoot: fakeAppRoot });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const port = (server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;

  // Cross-site GET rejected
  const crossGet = await fetch(`${origin}/motion-api/update/status`, {
    headers: { 'Sec-Fetch-Site': 'cross-site' },
  });
  assert.equal(crossGet.status, 403);

  // Local GET reports unsupported on non-git app root
  const okGet = await fetch(`${origin}/motion-api/update/status`);
  assert.equal(okGet.status, 200);
  const statusJson = await okGet.json();
  assert.equal(statusJson.status, 'unsupported');
  assert.equal(statusJson.reason, 'not_git_checkout');

  // Cross-site POST rejected
  const crossPost = await fetch(`${origin}/motion-api/update/apply`, {
    method: 'POST',
    headers: { Origin: origin, 'Sec-Fetch-Site': 'cross-site' },
  });
  assert.equal(crossPost.status, 403);

  // Same-origin POST returns unsupported cleanly without error
  const okPost = await fetch(`${origin}/motion-api/update/apply`, {
    method: 'POST',
    headers: { Origin: origin },
  });
  assert.equal(okPost.status, 200);
  const applyJson = await okPost.json();
  assert.equal(applyJson.status, 'unsupported');
  assert.equal(applyJson.restartRequired, false);

  // Automatic status check honors APP_AUTO_UPDATE=0 while explicit apply stays opt-in
  const prevAutoUpdate = process.env.APP_AUTO_UPDATE;
  process.env.APP_AUTO_UPDATE = '0';
  try {
    const autoGet = await fetch(`${origin}/motion-api/update/status?automatic=1`);
    assert.equal(autoGet.status, 200);
    const autoJson = await autoGet.json();
    assert.equal(autoJson.status, 'disabled');
    assert.equal(autoJson.reason, 'disabled_by_env');
    assert.equal(autoJson.updateAvailable, false);

    const optInPost = await fetch(`${origin}/motion-api/update/apply`, {
      method: 'POST',
      headers: { Origin: origin },
    });
    assert.equal(optInPost.status, 200);
    const optInJson = await optInPost.json();
    assert.equal(optInJson.status, 'unsupported');
    assert.equal(optInJson.reason, 'not_git_checkout');
  } finally {
    if (prevAutoUpdate === undefined) delete process.env.APP_AUTO_UPDATE;
    else process.env.APP_AUTO_UPDATE = prevAutoUpdate;
  }
});

test('rollback restores studio/build and leaves no untracked .rollback-* leftovers even when rollback npm ci fails', async t => {
  const { checkout, dataDir, commitUpstream } = await createGitFixtures(t);
  const beforeCommit = await runGit(checkout, ['rev-parse', 'HEAD']);
  await commitUpstream({
    'package-lock.json': JSON.stringify({ lockfileVersion: 3, packages: { '': {}, 'node_modules/demo': { version: '2.0.0', integrity: 'sha512-broken' } } }),
    'studio/src/app.ts': 'export const v = 999;\n',
  }, 'Broken update with failing rollback reinstall');

  let ciAttempts = 0;
  const exec: ExecRunner = async (file, args, opts) => {
    if (file === 'git') {
      const res = await execFileAsync(file, [...args], { cwd: opts?.cwd, env: opts?.env, timeout: opts?.timeout });
      return { stdout: String(res.stdout ?? ''), stderr: String(res.stderr ?? '') };
    }
    const normalized = args[0]?.endsWith('.js') ? args.slice(1) : [...args];
    if (normalized[0] === 'config' && normalized[1] === 'get' && normalized[2] === 'registry') {
      return { stdout: 'https://npm.corp.internal/\n', stderr: '' };
    }
    if (normalized[0] === 'ci') {
      ciAttempts++;
      if (ciAttempts === 1) {
        const lock = await readFile(path.join(opts!.cwd!, 'package-lock.json'), 'utf8');
        await writeFile(path.join(opts!.cwd!, 'node_modules/.package-lock.json'), lock);
        return { stdout: 'ok', stderr: '' };
      }
      throw new Error('registry temporarily unreachable during rollback');
    }
    if (normalized[0] === 'run' && normalized[1] === 'build:studio') {
      await rm(path.join(opts!.cwd!, 'studio/build'), { recursive: true, force: true });
      throw new Error('Vite build failed');
    }
    throw new Error(`Unexpected command: ${file} ${args.join(' ')}`);
  };

  const result = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    env: { ...process.env, APP_AUTO_UPDATE: '1' },
    exec,
    restartBackend: false,
  });

  assert.equal(result.status, 'failed_rolled_back');
  assert.equal(result.rolledBack, true);
  assert.equal(result.currentCommit, beforeCommit);
  assert.equal(await runGit(checkout, ['rev-parse', 'HEAD']), beforeCommit);
  // Studio build is restored and worktree stays clean (no leftover .rollback-* untracked dirs).
  assert.equal(await readFile(path.join(checkout, 'studio/build/index.html'), 'utf8'), '<html>v1</html>');
  assert.equal(await runGit(checkout, ['status', '--porcelain=v1', '--untracked-files=all']), '');
  const state = await readUpdateState(dataDir);
  assert.equal(state?.currentCommit, beforeCommit);
  assert.equal(state?.lastStatus, 'failed_rolled_back');
});

test('shallow fetch fallback preserves ancestry proof and non-1 merge-base errors return retryable failed instead of non_fast_forward', async t => {
  const { root, remoteBare, checkout, dataDir, commitUpstream } = await createGitFixtures(t);

  // 1) Shallow clone where --shallow-since is rejected falls back to --unshallow and still succeeds.
  const shallowCheckout = path.join(root, 'shallow-unshallow');
  const shallowData = path.join(root, 'shallow-unshallow-data');
  await mkdir(shallowData, { recursive: true });
  await runGit(root, ['clone', '--depth', '1', '--single-branch', '--branch', 'main', `file://${remoteBare}`, shallowCheckout]);
  await mkdir(path.join(shallowCheckout, 'node_modules/demo'), { recursive: true });
  await writeFile(path.join(shallowCheckout, 'node_modules/.package-lock.json'), await readFile(path.join(shallowCheckout, 'package-lock.json'), 'utf8'));
  await mkdir(path.join(shallowCheckout, 'studio/build'), { recursive: true });
  await writeFile(path.join(shallowCheckout, 'studio/build/index.html'), '<html>v1</html>');

  await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 10;\n' }, 'Commit 10');
  const targetCommit = await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 11;\n' }, 'Commit 11');

  const unshallowTracker: string[][] = [];
  const execRejectSince: ExecRunner = async (file, args, opts) => {
    if (file === 'git') {
      unshallowTracker.push([...args]);
      if (args.some(arg => arg.startsWith('--shallow-since='))) {
        throw new Error('fatal: server does not support shallow-since');
      }
      const res = await execFileAsync(file, [...args], { cwd: opts?.cwd, env: opts?.env, timeout: opts?.timeout });
      return { stdout: String(res.stdout ?? ''), stderr: String(res.stderr ?? '') };
    }
    throw new Error(`Unexpected non-git command: ${file}`);
  };

  const shallowRes = await applySourceUpdate({
    repoRoot: shallowCheckout,
    dataDirectory: shallowData,
    env: { ...process.env, APP_AUTO_UPDATE: '1' },
    exec: execRejectSince,
    restartBackend: false,
  });
  assert.equal(shallowRes.status, 'updated');
  assert.equal(shallowRes.currentCommit, targetCommit);
  assert.ok(unshallowTracker.some(args => args.includes('--unshallow')));

  // 2) merge-base --is-ancestor exiting with non-1 error returns retryable failed (no lastCheckedAt).
  const execMergeBaseTimeout: ExecRunner = async (file, args, opts) => {
    if (file === 'git' && args.includes('--is-ancestor')) {
      throw Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' });
    }
    const res = await execFileAsync(file, [...args], { cwd: opts?.cwd, env: opts?.env, timeout: opts?.timeout });
    return { stdout: String(res.stdout ?? ''), stderr: String(res.stderr ?? '') };
  };
  const errRes = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    env: { ...process.env, APP_AUTO_UPDATE: '1' },
    exec: execMergeBaseTimeout,
    restartBackend: false,
  });
  assert.equal(errRes.status, 'failed');
  const persisted = await readUpdateState(dataDir);
  assert.equal(persisted?.lastStatus, 'failed');
  assert.equal(persisted?.lastCheckedAt, undefined);
});

test('backupBuildOutputs stores backups under gitignored .artifacts/install and restores partial moves on mid-loop failure', async t => {
  const { checkout } = await createGitFixtures(t);
  await mkdir(path.join(checkout, 'web'), { recursive: true });
  await writeFile(path.join(checkout, 'web/inline-video.html'), '<html>inline</html>');

  let calls = 0;
  await assert.rejects(
    () => backupBuildOutputs(checkout, async (src, dest) => {
      calls++;
      if (calls === 2) throw new Error('EPERM: simulated second rename failure');
      const { rename } = await import('node:fs/promises');
      await rename(src, dest);
    }),
    /simulated second rename failure/,
  );

  // First moved output (studio/build) was restored and git status stays clean.
  assert.equal(await readFile(path.join(checkout, 'studio/build/index.html'), 'utf8'), '<html>v1</html>');
  assert.equal(await readFile(path.join(checkout, 'web/inline-video.html'), 'utf8'), '<html>inline</html>');
  assert.equal(await runGit(checkout, ['status', '--porcelain=v1', '--untracked-files=all']), '');

  // Even an uncleaned backup left in .artifacts/install (e.g. SIGKILL mid-build) stays gitignored.
  const kept = await backupBuildOutputs(checkout);
  assert.ok(kept.rootDir.startsWith(path.join(checkout, '.artifacts/install/')));
  assert.equal(await runGit(checkout, ['status', '--porcelain=v1', '--untracked-files=all']), '');
});

test('restoreBuildOutputs retains backup directory when a restore move fails and removes it when all succeed', async t => {
  const { checkout } = await createGitFixtures(t);
  await mkdir(path.join(checkout, 'web'), { recursive: true });
  await writeFile(path.join(checkout, 'web/inline-video.html'), '<html>inline</html>');

  const backups = await backupBuildOutputs(checkout);
  const { existsSync } = await import('node:fs');
  const { rename } = await import('node:fs/promises');

  // Fail restoring studio/build while allowing web/inline-video.html to restore.
  const partialOk = await restoreBuildOutputs(backups, async (src, dest) => {
    if (dest.endsWith(path.join('studio', 'build'))) {
      throw new Error('EBUSY: simulated locked studio/build');
    }
    await rename(src, dest);
  });

  assert.equal(partialOk, false);
  assert.equal(await readFile(path.join(checkout, 'web/inline-video.html'), 'utf8'), '<html>inline</html>');
  assert.equal(existsSync(backups.rootDir), true);
  assert.equal(await readFile(path.join(backups.rootDir, 'studio/build/index.html'), 'utf8'), '<html>v1</html>');
  assert.equal(await runGit(checkout, ['status', '--porcelain=v1', '--untracked-files=all']), '');

  // Retrying restore once the lock clears restores studio/build and removes rootDir.
  const fullOk = await restoreBuildOutputs(backups);
  assert.equal(fullOk, true);
  assert.equal(await readFile(path.join(checkout, 'studio/build/index.html'), 'utf8'), '<html>v1</html>');
  assert.equal(existsSync(backups.rootDir), false);
});

test('applySourceUpdate aborts without overwriting tracked edits saved during git fetch', async t => {
  const { upstreamWork, checkout, dataDir, fakeHome } = await createGitFixtures(t);

  await writeFile(path.join(upstreamWork, 'README.md'), '# upstream v2\n');
  await runGit(upstreamWork, ['add', 'README.md']);
  await runGit(upstreamWork, ['commit', '-m', 'update readme']);
  await runGit(upstreamWork, ['push', 'origin', 'main']);

  const before = await runGit(checkout, ['rev-parse', 'HEAD']);
  let mutatedDuringFetch = false;

  const result = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    homeDirectory: fakeHome,
    restartBackend: false,
    exec: async (file, args, options) => {
      const { stdout, stderr } = await execFileAsync(file, [...args], {
        cwd: options?.cwd,
        env: options?.env,
      });
      if (file === 'git' && args.includes('fetch') && !mutatedDuringFetch) {
        mutatedDuringFetch = true;
        await writeFile(path.join(checkout, 'README.md'), '# local edit saved mid-fetch\n');
      }
      return { stdout: String(stdout ?? ''), stderr: String(stderr ?? '') };
    },
  });

  assert.equal(mutatedDuringFetch, true);
  assert.equal(result.status, 'dirty_worktree');
  assert.equal(result.updated, false);
  assert.equal(result.currentCommit, before);
  assert.equal(await runGit(checkout, ['rev-parse', 'HEAD']), before);
  assert.equal(await readFile(path.join(checkout, 'README.md'), 'utf8'), '# local edit saved mid-fetch\n');
  assert.ok(result.dirtyFiles?.includes('README.md'));
});

test('non-macOS backend shutdown stops matching idle preview service, defers when busy or unmanaged, and ignores unrelated servers', async t => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'om-preview-shutdown-')));
  t.after(() => rm(root, { recursive: true, force: true }));

  // 1) Idle matching preview service with valid PID -> SIGTERM + waits for shutdown -> restarted: true
  const dataIdle = path.join(root, 'idle');
  await mkdir(dataIdle, { recursive: true });
  const idleServer = createServer((req, res) => {
    if (req.url === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        service: 'motion-preview',
        protocol: 2,
        dataDirectory: dataIdle,
        activeWork: false,
      }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>(resolve => idleServer.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    idleServer.closeAllConnections();
    idleServer.close();
  });
  const idlePort = (idleServer.address() as { port: number }).port;
  await writeFile(path.join(dataIdle, 'preview.json'), JSON.stringify({ port: idlePort, pid: 424242, version: '0.0.1' }));

  const killed: Array<{ pid: number; signal: NodeJS.Signals }> = [];
  const idleOutcome = await defaultShutdownIdleBackend(dataIdle, {
    useSharedEditor: false,
    previewDeps: {
      killProcess: (pid, signal) => {
        killed.push({ pid, signal });
        idleServer.closeAllConnections();
        idleServer.close();
      },
      waitMs: 1_500,
      pollIntervalMs: 25,
    },
  });
  assert.deepEqual(idleOutcome, { restarted: true, deferred: false });
  assert.deepEqual(killed, [{ pid: 424242, signal: 'SIGTERM' }]);

  // 2) Busy matching preview service (activeWork: true) -> never kills, defers restart
  const dataBusy = path.join(root, 'busy');
  await mkdir(dataBusy, { recursive: true });
  const busyServer = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ service: 'motion-preview', dataDirectory: dataBusy, activeWork: true }));
  });
  await new Promise<void>(resolve => busyServer.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    busyServer.closeAllConnections();
    busyServer.close();
  });
  const busyPort = (busyServer.address() as { port: number }).port;
  await writeFile(path.join(dataBusy, 'preview.json'), JSON.stringify({ port: busyPort, pid: 525252 }));

  const busyKills: number[] = [];
  const busyOutcome = await shutdownPreviewService(dataBusy, {
    killProcess: pid => { busyKills.push(pid); },
    waitMs: 200,
  });
  assert.deepEqual(busyOutcome, { restarted: false, deferred: true });
  assert.deepEqual(busyKills, []);

  // 3) Matching live preview service with no PID recorded -> defers restart without killing
  await writeFile(path.join(dataBusy, 'preview.json'), JSON.stringify({ port: busyPort }));
  const noPidOutcome = await shutdownPreviewService(dataBusy, {
    probeHealth: async () => ({ service: 'motion-preview', dataDirectory: dataBusy, activeWork: false }),
    killProcess: pid => { busyKills.push(pid); },
  });
  assert.deepEqual(noPidOutcome, { restarted: false, deferred: true });
  assert.deepEqual(busyKills, []);

  const fixedNow = 1_800_000_000_000;

  // 3b) Pre-update backend (omits health.activeWork) with active export in jobs/<id>/job.json
  // (future expiresAt + live workerPid) -> defers without killing
  const dataExportJob = path.join(root, 'export-job');
  await mkdir(path.join(dataExportJob, 'jobs', '11111111-1111-1111-1111-111111111111'), { recursive: true });
  await writeFile(path.join(dataExportJob, 'preview.json'), JSON.stringify({ port: busyPort, pid: 626262 }));
  await writeFile(
    path.join(dataExportJob, 'jobs', '11111111-1111-1111-1111-111111111111', 'job.json'),
    JSON.stringify({
      id: '11111111-1111-1111-1111-111111111111',
      state: 'running',
      expiresAt: fixedNow + 60_000,
      workerPid: 77777,
    }),
  );
  const exportJobOutcome = await shutdownPreviewService(dataExportJob, {
    now: () => fixedNow,
    isPidAlive: pid => pid === 77777,
    probeHealth: async () => ({ service: 'motion-preview', dataDirectory: dataExportJob }),
    killProcess: pid => { busyKills.push(pid); },
  });
  assert.deepEqual(exportJobOutcome, { restarted: false, deferred: true });
  assert.deepEqual(busyKills, []);

  // 3c) Pre-update backend with live pending export in export.json mirror only (future expiresAt) -> defers
  const dataExportMirror = path.join(root, 'export-mirror');
  await mkdir(dataExportMirror, { recursive: true });
  await writeFile(path.join(dataExportMirror, 'preview.json'), JSON.stringify({ port: busyPort, pid: 636363 }));
  await writeFile(
    path.join(dataExportMirror, 'export.json'),
    JSON.stringify({ id: '22222222-2222-2222-2222-222222222222', state: 'pending', expiresAt: fixedNow + 60_000 }),
  );
  const exportMirrorOutcome = await shutdownPreviewService(dataExportMirror, {
    now: () => fixedNow,
    probeHealth: async () => ({ service: 'motion-preview', dataDirectory: dataExportMirror }),
    killProcess: pid => { busyKills.push(pid); },
  });
  assert.deepEqual(exportMirrorOutcome, { restarted: false, deferred: true });
  assert.deepEqual(busyKills, []);

  // 3d) Pre-update backend with queued Model Gateway job -> defers without killing
  const dataGatewayJob = path.join(root, 'gateway-job');
  await mkdir(path.join(dataGatewayJob, 'model-gateway', 'jobs'), { recursive: true });
  await writeFile(path.join(dataGatewayJob, 'preview.json'), JSON.stringify({ port: busyPort, pid: 646464 }));
  await writeFile(
    path.join(dataGatewayJob, 'model-gateway', 'jobs', '33333333-3333-3333-3333-333333333333.json'),
    JSON.stringify({ id: '33333333-3333-3333-3333-333333333333', state: 'queued' }),
  );
  const gatewayJobOutcome = await shutdownPreviewService(dataGatewayJob, {
    now: () => fixedNow,
    probeHealth: async () => ({ service: 'motion-preview', dataDirectory: dataGatewayJob }),
    killProcess: pid => { busyKills.push(pid); },
  });
  assert.deepEqual(gatewayJobOutcome, { restarted: false, deferred: true });
  assert.deepEqual(busyKills, []);

  // 3e) Abandoned export records (expired expiresAt or dead workerPid) and dead-worker gateway jobs
  // are ignored so pre-update backends still stop cleanly instead of deferring forever.
  const dataAbandoned = path.join(root, 'abandoned-jobs');
  await mkdir(path.join(dataAbandoned, 'jobs', '44444444-4444-4444-4444-444444444444'), { recursive: true });
  await mkdir(path.join(dataAbandoned, 'jobs', '55555555-5555-5555-5555-555555555555'), { recursive: true });
  await mkdir(path.join(dataAbandoned, 'model-gateway', 'jobs'), { recursive: true });
  await writeFile(path.join(dataAbandoned, 'preview.json'), JSON.stringify({ port: busyPort, pid: 656565 }));
  // Expired export with live workerPid
  await writeFile(
    path.join(dataAbandoned, 'jobs', '44444444-4444-4444-4444-444444444444', 'job.json'),
    JSON.stringify({ id: '44444444-4444-4444-4444-444444444444', state: 'running', expiresAt: fixedNow - 1_000, workerPid: 77777 }),
  );
  // Future expiresAt export whose workerPid died
  await writeFile(
    path.join(dataAbandoned, 'jobs', '55555555-5555-5555-5555-555555555555', 'job.json'),
    JSON.stringify({ id: '55555555-5555-5555-5555-555555555555', state: 'running', expiresAt: fixedNow + 60_000, workerPid: 88888 }),
  );
  // Running gateway job whose workerPid died
  await writeFile(
    path.join(dataAbandoned, 'model-gateway', 'jobs', '66666666-6666-6666-6666-666666666666.json'),
    JSON.stringify({ id: '66666666-6666-6666-6666-666666666666', state: 'running', workerPid: 99999 }),
  );
  let abandonedBackendAlive = true;
  const abandonedKills: number[] = [];
  const abandonedOutcome = await shutdownPreviewService(dataAbandoned, {
    now: () => fixedNow,
    isPidAlive: pid => pid === 77777,
    probeHealth: async () => (abandonedBackendAlive ? { service: 'motion-preview', dataDirectory: dataAbandoned } : null),
    killProcess: pid => {
      abandonedKills.push(pid);
      abandonedBackendAlive = false;
    },
    waitMs: 500,
    pollIntervalMs: 10,
  });
  assert.deepEqual(abandonedOutcome, { restarted: true, deferred: false });
  assert.deepEqual(abandonedKills, [656565]);

  // 3f) Once export job completes (even if export.json still lags with future expiresAt), backend stops cleanly
  await writeFile(
    path.join(dataExportJob, 'jobs', '11111111-1111-1111-1111-111111111111', 'job.json'),
    JSON.stringify({ id: '11111111-1111-1111-1111-111111111111', state: 'completed', expiresAt: fixedNow + 60_000, workerPid: 77777 }),
  );
  await writeFile(
    path.join(dataExportJob, 'export.json'),
    JSON.stringify({ id: '11111111-1111-1111-1111-111111111111', state: 'running', expiresAt: fixedNow + 60_000, workerPid: 77777 }),
  );
  let exportBackendAlive = true;
  const completedKills: number[] = [];
  const completedOutcome = await shutdownPreviewService(dataExportJob, {
    now: () => fixedNow,
    isPidAlive: pid => pid === 77777,
    probeHealth: async () => (exportBackendAlive ? { service: 'motion-preview', dataDirectory: dataExportJob } : null),
    killProcess: pid => {
      completedKills.push(pid);
      exportBackendAlive = false;
    },
    waitMs: 500,
    pollIntervalMs: 10,
  });
  assert.deepEqual(completedOutcome, { restarted: true, deferred: false });
  assert.deepEqual(completedKills, [626262]);

  // 4) Different workspace or unrelated service on registered port -> ignored without killing
  const otherOutcome = await shutdownPreviewService(dataBusy, {
    probeHealth: async () => ({ service: 'motion-preview', dataDirectory: path.join(root, 'someone-else'), activeWork: false }),
    killProcess: pid => { busyKills.push(pid); },
  });
  assert.deepEqual(otherOutcome, { restarted: false, deferred: false });
  assert.deepEqual(busyKills, []);
});

for (const input of ['scripts/build-template-guide.mjs', 'scripts/build-flow-capabilities.ts', 'src/entrypoints/flow-capabilities.ts']) {
  test(`${input} is hashed by source-build-state and triggers Studio rebuild classification`, async t => {
    const { sourceBuildCurrent, recordSourceBuild, SOURCE_BUILD_INPUTS } = await import('../scripts/source-build-state.mjs');
    assert.ok(SOURCE_BUILD_INPUTS.includes(input));
    assert.equal(classifyChangedFiles([input]).studioInputChanged, true);
    const root = await mkdtemp(path.join(tmpdir(), 'om-guide-input-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    await mkdir(path.join(root, 'studio/build'), { recursive: true });
    await mkdir(path.dirname(path.join(root, input)), { recursive: true });
    await writeFile(path.join(root, 'studio/build/index.html'), '<html>ok</html>');
    await writeFile(path.join(root, input), 'export const v = 1;');
    await recordSourceBuild(root);
    assert.equal(await sourceBuildCurrent(root), true);
    await writeFile(path.join(root, input), 'export const v = 2;');
    assert.equal(await sourceBuildCurrent(root), false);
  });
}

test('syncInstalledHostSkills does not create missing host directories', async t => {
  const { checkout, fakeHome } = await createGitFixtures(t);
  const synced = await syncInstalledHostSkills(checkout, { homeDirectory: fakeHome, env: {} });
  assert.deepEqual(synced, []);
});

test('syncInstalledHostSkills refreshes consolidated openmotion-video copies in host directories', async t => {
  const { checkout, fakeHome } = await createGitFixtures(t);
  await mkdir(path.join(checkout, 'skills/openmotion-video/workflows'), { recursive: true });
  await writeFile(path.join(checkout, 'skills/openmotion-video/SKILL.md'), '---\nname: openmotion-video\ndescription: updated\n---\nupdated body\n');
  await writeFile(path.join(checkout, 'skills/openmotion-video/workflows/director.md'), '# director\n');

  const installedDir = path.join(fakeHome, '.codex/skills/openmotion-video');
  await mkdir(installedDir, { recursive: true });
  await writeFile(path.join(installedDir, 'SKILL.md'), '---\nname: openmotion-video\ndescription: stale\n---\nstale body\n');

  const synced = await syncInstalledHostSkills(checkout, { homeDirectory: fakeHome, env: {} });
  assert.ok(synced.some(entry => entry.endsWith('openmotion-video')), synced.join(', '));
  assert.match(await readFile(path.join(installedDir, 'SKILL.md'), 'utf8'), /updated body/);
  assert.match(await readFile(path.join(installedDir, 'workflows/director.md'), 'utf8'), /# director/);
});

test('source update classifies Kernel v2 schemas, triggers on opendesign creation calls, and syncs opendesign Skill without clobbering npm-managed entries', async t => {
  assert.equal(classifyChangedFiles(['shared/opendesign-kernel-tools.ts']).mcpSchemaChanged, true);
  assert.equal(classifyChangedFiles(['kernel-dispatcher.ts']).mcpSchemaChanged, true);
  assert.equal(shouldAutoUpdateForToolCall('opendesign_project_write', { action: 'create', studio: 'game' }), true);
  assert.equal(shouldAutoUpdateForToolCall('opendesign_project_write', { action: 'update_meta', studio: 'game' }), false);
  assert.equal(shouldAutoUpdateForToolCall('opendesign_capability_run', { capabilityId: 'remove-background' }), true);
  assert.equal(shouldAutoUpdateForToolCall('opendesign_capability_run', { capabilityId: 'remove-background', dryRun: true }), false);

  const { checkout, fakeHome } = await createGitFixtures(t);
  await mkdir(path.join(checkout, 'skills/opendesign/references/game'), { recursive: true });
  await writeFile(path.join(checkout, 'skills/opendesign/SKILL.md'), '---\nname: opendesign\ndescription: fresh\n---\nfresh opendesign\n');
  await writeFile(path.join(checkout, 'skills/opendesign/references/game/start.md'), '# game v2\n');

  const sourceInstalled = path.join(fakeHome, '.codex/skills/opendesign');
  await mkdir(sourceInstalled, { recursive: true });
  await writeFile(path.join(sourceInstalled, 'SKILL.md'), '---\nname: opendesign\ndescription: stale\n---\nstale\n');

  const npmManaged = path.join(fakeHome, '.claude/skills/opendesign');
  await mkdir(npmManaged, { recursive: true });
  await writeFile(path.join(npmManaged, 'SKILL.md'), '---\nname: opendesign\ndescription: npm\n---\nkeep npm copy\n');
  await writeFile(path.join(npmManaged, 'openmotion-install.json'), JSON.stringify({ managedBy: '@openmotion/installer' }));

  const synced = await syncInstalledHostSkills(checkout, { homeDirectory: fakeHome, env: {} });
  assert.ok(synced.some(entry => entry === sourceInstalled), synced.join(', '));
  assert.ok(!synced.some(entry => entry === npmManaged), 'npm-managed flat Skill must not be overwritten by source sync');
  assert.match(await readFile(path.join(sourceInstalled, 'SKILL.md'), 'utf8'), /fresh opendesign/);
  assert.match(await readFile(path.join(npmManaged, 'SKILL.md'), 'utf8'), /keep npm copy/);
});

test('status-only update_available check does not poison 24h TTL for automatic apply', async t => {
  const { checkout, dataDir, fakeHome, commitUpstream } = await createGitFixtures(t);
  const tracker = createTrackingExec();
  let clock = 1_764_000_000_000;
  const env = { ...process.env, APP_AUTO_UPDATE: '1' };

  const targetCommit = await commitUpstream(
    { 'game-projects.ts': 'export const gameVersion = 22;\n' },
    'Upstream backend update',
  );

  // 1) Simulate Studio SourceUpdateNotice polling /api/update/status?automatic=1
  const noticeCheck = await checkSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    now: () => clock,
    env,
    exec: tracker.exec,
  });
  assert.equal(noticeCheck.status, 'update_available');
  assert.equal(noticeCheck.pendingApply, true);
  assert.equal(tracker.gitCalls.filter(args => args.includes('ls-remote')).length, 1);

  // 2) Minutes later (within 24h TTL), a second status check skips ls-remote but still signals pendingApply
  clock += 60_000;
  const secondNotice = await checkSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    now: () => clock,
    env,
    exec: tracker.exec,
  });
  assert.equal(secondNotice.status, 'skipped_ttl');
  assert.equal(secondNotice.pendingApply, true);
  assert.equal(tracker.gitCalls.filter(args => args.includes('ls-remote')).length, 1);

  // 3) Automatic apply proceeds immediately without waiting 24h or repeating ls-remote
  const applied = await maybeAutoUpdateBeforeCreation({
    repoRoot: checkout,
    dataDirectory: dataDir,
    homeDirectory: fakeHome,
    now: () => clock,
    env,
    exec: tracker.exec,
    restartBackend: false,
  });
  assert.equal(applied.status, 'updated');
  if (applied.status !== 'updated') throw new Error('expected updated');
  assert.equal(applied.currentCommit, targetCommit);
  assert.equal(tracker.gitCalls.filter(args => args.includes('ls-remote')).length, 1);

  // 4) After applying, TTL is respected cleanly
  clock += 60_000;
  const postApply = await maybeAutoUpdateBeforeCreation({
    repoRoot: checkout,
    dataDirectory: dataDir,
    homeDirectory: fakeHome,
    now: () => clock,
    env,
    exec: tracker.exec,
    restartBackend: false,
  });
  assert.equal(postApply.status, 'skipped_ttl');
  assert.equal('pendingApply' in postApply ? postApply.pendingApply : false, false);
});

test('shallow fetch timeout or network failure fails fast without escalating to heavier --unshallow', async t => {
  const { root, remoteBare, commitUpstream } = await createGitFixtures(t);
  const shallowCheckout = path.join(root, 'shallow-timeout');
  const shallowData = path.join(root, 'shallow-timeout-data');
  await mkdir(shallowData, { recursive: true });
  await runGit(root, ['clone', '--depth', '1', '--single-branch', '--branch', 'main', `file://${remoteBare}`, shallowCheckout]);
  await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 30;\n' }, 'Upstream commit');

  assert.equal(isTimeoutOrNetworkError(Object.assign(new Error('Command failed'), { killed: true, signal: 'SIGTERM' })), true);
  assert.equal(isTimeoutOrNetworkError(new Error('fatal: unable to access https://github.com/nexu-io/opengame.git/: Could not resolve host')), true);
  assert.equal(isTimeoutOrNetworkError(new Error('fatal: server does not support shallow-since')), false);

  const fetchCalls: string[][] = [];
  const execTimeout: ExecRunner = async (file, args, opts) => {
    if (file === 'git') {
      if (args.includes('fetch')) {
        fetchCalls.push([...args]);
        throw Object.assign(new Error('Command timed out'), { killed: true, signal: 'SIGTERM', code: 'ETIMEDOUT' });
      }
      const res = await execFileAsync(file, [...args], { cwd: opts?.cwd, env: opts?.env, timeout: opts?.timeout });
      return { stdout: String(res.stdout ?? ''), stderr: String(res.stderr ?? '') };
    }
    throw new Error(`Unexpected command: ${file}`);
  };

  const result = await applySourceUpdate({
    repoRoot: shallowCheckout,
    dataDirectory: shallowData,
    env: { ...process.env, APP_AUTO_UPDATE: '1' },
    exec: execTimeout,
    restartBackend: false,
  });
  assert.equal(result.status, 'failed');
  assert.equal(result.failureStage, 'fetch');
  assert.equal(result.errorKind, 'timeout');
  assert.equal(fetchCalls.length, 1);
  assert.ok(fetchCalls[0].some(arg => arg.startsWith('--shallow-since=')));
  assert.equal(fetchCalls.some(args => args.includes('--unshallow')), false);
});

test('fast registry probe prefers reachable mirror, passes --prefer-offline, and ensures 4GiB heap for build:studio', async t => {
  const { checkout, dataDir, commitUpstream } = await createGitFixtures(t);
  await commitUpstream({
    'package-lock.json': JSON.stringify({
      lockfileVersion: 3,
      packages: { '': {}, 'node_modules/demo': { version: '3.0.0', integrity: 'sha512-v3' } },
    }),
    'studio/src/app.ts': 'export const v = 3;\n',
  }, 'Deps + Studio update');

  assert.equal(withStudioBuildNodeOptions({}).NODE_OPTIONS, '--max-old-space-size=4096');
  assert.equal(withStudioBuildNodeOptions({ NODE_OPTIONS: '--max-old-space-size=8192' }).NODE_OPTIONS, '--max-old-space-size=8192');

  const npmInvocations: Array<{ args: string[]; registry?: string; nodeOptions?: string }> = [];
  const exec: ExecRunner = async (file, args, opts) => {
    if (file === 'git') {
      const res = await execFileAsync(file, [...args], { cwd: opts?.cwd, env: opts?.env, timeout: opts?.timeout });
      return { stdout: String(res.stdout ?? ''), stderr: String(res.stderr ?? '') };
    }
    const normalized = args[0]?.endsWith('.js') ? args.slice(1) : [...args];
    if (normalized[0] === 'config' && normalized[1] === 'get' && normalized[2] === 'registry') {
      return { stdout: 'https://registry.npmjs.org/\n', stderr: '' };
    }
    npmInvocations.push({
      args: normalized,
      registry: opts?.env?.npm_config_registry,
      nodeOptions: opts?.env?.NODE_OPTIONS,
    });
    if (normalized[0] === 'ci') {
      const lock = await readFile(path.join(opts!.cwd!, 'package-lock.json'), 'utf8');
      await writeFile(path.join(opts!.cwd!, 'node_modules/.package-lock.json'), lock);
      return { stdout: 'ok', stderr: '' };
    }
    if (normalized[0] === 'run' && normalized[1] === 'build:studio') {
      await mkdir(path.join(opts!.cwd!, 'studio/build'), { recursive: true });
      await writeFile(path.join(opts!.cwd!, 'studio/build/index.html'), '<html>v3</html>');
      return { stdout: 'ok', stderr: '' };
    }
    throw new Error(`Unexpected npm command: ${normalized.join(' ')}`);
  };

  const env = { ...process.env, APP_AUTO_UPDATE: '1' };
  delete env.npm_config_registry;
  delete env.NODE_OPTIONS;

  const result = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    env,
    exec,
    restartBackend: false,
    probeRegistry: async url => url.includes('npmmirror'),
  });

  assert.equal(result.status, 'updated');
  assert.equal(result.npmRegistryKind, 'npmmirror');
  assert.equal(npmInvocations.length, 2);
  assert.equal(npmInvocations[0].registry, 'https://registry.npmmirror.com');
  assert.ok(npmInvocations[0].args.includes('--prefer-offline'));
  assert.match(npmInvocations[1].nodeOptions ?? '', /--max-old-space-size=4096/);
});

test('automatic update defers cleanly without mutating checkout while workspace work is active, then retries when idle', async t => {
  const { checkout, dataDir, commitUpstream } = await createGitFixtures(t);
  const tracker = createTrackingExec();
  const initialCommit = await runGit(checkout, ['rev-parse', 'HEAD']);
  const nextCommit = await commitUpstream({
    'studio/src/app.ts': 'export const v = 4;\n',
  }, 'Studio update during active task');

  let clock = 1_764_000_000_000;
  let busy = true;
  const env = { ...process.env, APP_AUTO_UPDATE: '1' };

  const deferred = await maybeAutoUpdateBeforeCreation({
    repoRoot: checkout,
    dataDirectory: dataDir,
    now: () => clock,
    env,
    exec: tracker.exec,
    restartBackend: false,
    isBusy: async () => busy,
  });
  assert.equal(deferred.status, 'deferred_busy');
  assert.equal(deferred.updated, false);
  // Checkout and build outputs must remain untouched while user task is active.
  assert.equal(await runGit(checkout, ['rev-parse', 'HEAD']), initialCommit);
  assert.equal(tracker.npmCalls.length, 0);

  // Within 10-min busy backoff without bypass: skipped_ttl
  clock += BUSY_RETRY_BACKOFF_MS - 1_000;
  const coolingDown = await maybeAutoUpdateBeforeCreation({
    repoRoot: checkout,
    dataDirectory: dataDir,
    now: () => clock,
    env,
    exec: tracker.exec,
    restartBackend: false,
    isBusy: async () => false,
  });
  assert.equal(coolingDown.status, 'skipped_ttl');

  // When an idle transition explicitly passes bypassBusyBackoff: applies immediately
  busy = false;
  const applied = await maybeAutoUpdateBeforeCreation({
    repoRoot: checkout,
    dataDirectory: dataDir,
    now: () => clock,
    env,
    exec: tracker.exec,
    restartBackend: false,
    bypassBusyBackoff: true,
    isBusy: async () => busy,
  });
  assert.equal(applied.status, 'updated');
  if (applied.status !== 'updated') throw new Error('expected updated');
  assert.equal(applied.currentCommit, nextCommit);
  assert.equal(tracker.npmCalls.length, 1);
});

test('Windows apply stops idle backend BEFORE mutating node_modules/studio/build and defers when backend cannot stop', async t => {
  const { checkout, dataDir, commitUpstream } = await createGitFixtures(t);
  const beforeCommit = await runGit(checkout, ['rev-parse', 'HEAD']);
  const nextCommit = await commitUpstream({
    'studio/src/app.ts': 'export const v = 5;\n',
  }, 'Windows Studio update');

  const env = { ...process.env, APP_AUTO_UPDATE: '1' };

  // 1) If backend cannot stop (busy/unmanaged) on win32 automatic update -> defer before reset/build
  const orderDeferred: string[] = [];
  const tracker1 = createTrackingExec();
  const deferred = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    platform: 'win32',
    env,
    exec: async (file, args, opts) => {
      if (file === 'git' && args.includes('reset')) orderDeferred.push('git_reset');
      return tracker1.exec(file, args, opts);
    },
    shutdownBackend: async () => {
      orderDeferred.push('shutdown_backend');
      return { restarted: false, deferred: true };
    },
  });
  assert.equal(deferred.status, 'deferred_busy');
  assert.equal(deferred.errorKind, 'file_locked');
  assert.deepEqual(orderDeferred, ['shutdown_backend']);
  assert.equal(await runGit(checkout, ['rev-parse', 'HEAD']), beforeCommit);
  assert.equal(tracker1.npmCalls.length, 0);

  // 2) When backend stops cleanly on win32 -> shutdown happens strictly BEFORE git reset & build:studio (and is not called twice)
  const orderApplied: string[] = [];
  const tracker2 = createTrackingExec();
  const applied = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    platform: 'win32',
    env,
    exec: async (file, args, opts) => {
      if (file === 'git' && args.includes('reset')) orderApplied.push('git_reset');
      if (file !== 'git' && args.includes('build:studio')) orderApplied.push('build_studio');
      return tracker2.exec(file, args, opts);
    },
    shutdownBackend: async () => {
      orderApplied.push('shutdown_backend');
      return { restarted: true, deferred: false };
    },
  });
  assert.equal(applied.status, 'updated');
  assert.equal(applied.currentCommit, nextCommit);
  assert.equal(applied.restarted, true);
  assert.deepEqual(orderApplied, ['shutdown_backend', 'git_reset', 'build_studio']);
});

test('waitForWorkspaceIdle, scheduleBackgroundSourceUpdate, and readPendingBackgroundUpdateNotice coordinate safely without duplicating work', async t => {
  const { checkout, dataDir, commitUpstream } = await createGitFixtures(t);
  const tracker = createTrackingExec();
  const env = { ...process.env, APP_AUTO_UPDATE: '1' };

  // 1) waitForWorkspaceIdle requires consecutive idle polls and exits on timeout if continuously busy
  const states = [true, false, true, false, false];
  let idx = 0;
  let clock = 10_000;
  const idleResult = await waitForWorkspaceIdle(dataDir, {
    maxWaitMs: 60_000,
    pollIntervalMs: 1_000,
    requiredIdlePolls: 2,
    now: () => clock,
    sleep: async ms => { clock += ms; },
    isBusy: async () => states[Math.min(idx++, states.length - 1)],
  });
  assert.equal(idleResult.idle, true);
  assert.equal(idx, 5);

  const busyResult = await waitForWorkspaceIdle(dataDir, {
    maxWaitMs: 3_000,
    pollIntervalMs: 1_000,
    requiredIdlePolls: 2,
    now: () => clock,
    sleep: async ms => { clock += ms; },
    isBusy: async () => true,
  });
  assert.equal(busyResult.idle, false);

  // 2) scheduleBackgroundSourceUpdate honors pending update_available state without waiting 24h
  await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 44;\n' }, 'Background update');
  // Put scripts/update.ts in place before schedule check, then remove before apply so checkout stays clean
  await writeFile(path.join(checkout, 'scripts/update.ts'), '// stub\n');
  const nowMs = 1_764_100_000_000;
  await checkSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    now: () => nowMs,
    env,
    exec: tracker.exec,
  });

  const spawned: Array<{ cmd: string; args: string[] }> = [];
  const scheduled = await scheduleBackgroundSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    trigger: 'mcp_background',
    now: () => nowMs + 60_000,
    env,
    spawnBackground: (cmd, args) => { spawned.push({ cmd, args }); },
  });
  assert.equal(scheduled.scheduled, true);
  assert.equal(spawned.length, 1);
  assert.ok(spawned[0].args.includes('--auto'));
  assert.ok(spawned[0].args.includes('--wait-idle'));
  assert.ok(spawned[0].args.includes('mcp_background'));

  // 3) Live background lock prevents duplicate spawns
  await writeFile(
    path.join(dataDir, UPDATE_BG_LOCK_FILENAME),
    JSON.stringify({ pid: process.pid, token: crypto.randomUUID() }),
  );
  const dup = await scheduleBackgroundSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    trigger: 'server_idle',
    now: () => nowMs + 120_000,
    env,
    spawnBackground: (cmd, args) => { spawned.push({ cmd, args }); },
  });
  assert.equal(dup.scheduled, false);
  assert.equal(dup.reason, 'already_running');
  await rm(path.join(dataDir, UPDATE_BG_LOCK_FILENAME), { force: true });
  await rm(path.join(checkout, 'scripts/update.ts'), { force: true });

  // 4) After applySourceUpdate persists lastNotice, readPendingBackgroundUpdateNotice returns it once per commit
  const applied = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    now: () => nowMs + 180_000,
    env,
    exec: tracker.exec,
    restartBackend: false,
  });
  assert.equal(applied.status, 'updated');
  const notice = await readPendingBackgroundUpdateNotice(dataDir, { sinceMs: nowMs });
  assert.ok(notice);
  assert.equal(notice?.currentCommit, applied.currentCommit);
  const deduped = await readPendingBackgroundUpdateNotice(dataDir, {
    sinceMs: nowMs,
    lastSurfacedCommit: notice?.currentCommit,
  });
  assert.equal(deduped, undefined);
});

test('source update emits schema-valid check and apply telemetry and suppresses plain skipped_ttl noise', async t => {
  const { checkout, dataDir, commitUpstream } = await createGitFixtures(t);
  const trackerExec = createTrackingExec();
  const captured: PendingEvent[] = [];
  const telemetry = createTracker({
    registry: omEvents,
    entrypoint: 'worker',
    enabled: true,
    flushIntervalMs: 0,
    send: async batch => {
      captured.push(...batch);
      return 'accepted';
    },
  });

  const env = { ...process.env, APP_AUTO_UPDATE: '1' };
  let clock = 1_764_200_000_000;

  // 1) Up-to-date check emits one source_update_check_result
  const upToDate = await checkSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    trigger: 'studio_notice',
    tracking: telemetry,
    now: () => clock,
    env,
    exec: trackerExec.exec,
  });
  assert.equal(upToDate.status, 'up_to_date');

  // 2) Subsequent plain skipped_ttl emits ZERO events (no spam)
  clock += 5_000;
  const skipped = await checkSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    trigger: 'studio_notice',
    tracking: telemetry,
    now: () => clock,
    env,
    exec: trackerExec.exec,
  });
  assert.equal(skipped.status, 'skipped_ttl');

  // 3) Upstream commit + apply emits check + apply with 7-char SHAs and closed enums
  await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 55;\n' }, 'Telemetry test commit');
  clock += DEFAULT_UPDATE_CHECK_INTERVAL_MS + 1_000;
  const updated = await maybeAutoUpdateBeforeCreation({
    repoRoot: checkout,
    dataDirectory: dataDir,
    trigger: 'mcp_background',
    tracking: telemetry,
    now: () => clock,
    env,
    exec: trackerExec.exec,
    restartBackend: false,
  });
  assert.equal(updated.status, 'updated');
  await telemetry.flush();

  const checks = captured.filter(e => e.event === 'source_update_check_result');
  const applies = captured.filter(e => e.event === 'source_update_apply_result');
  assert.equal(checks.length, 2, 'plain skipped_ttl must not emit duplicate check telemetry');
  assert.equal(checks[0].properties.status, 'up_to_date');
  assert.equal(checks[0].properties.trigger, 'studio_notice');
  assert.equal(checks[1].properties.status, 'update_available');
  assert.equal(checks[1].properties.trigger, 'mcp_background');
  assert.match(String(checks[1].properties.from_commit), /^[0-9a-f]{7}$/);
  assert.match(String(checks[1].properties.remote_commit), /^[0-9a-f]{7}$/);

  assert.equal(applies.length, 1);
  assert.equal(applies[0].properties.status, 'updated');
  assert.equal(applies[0].properties.updated, true);
  assert.equal(applies[0].properties.failure_stage, 'none');
  assert.equal(applies[0].properties.error_kind, 'none');
  assert.match(String(applies[0].properties.from_commit), /^[0-9a-f]{7}$/);
  assert.match(String(applies[0].properties.to_commit), /^[0-9a-f]{7}$/);

  assert.equal(classifySourceUpdateErrorKind(new Error('JavaScript heap out of memory'), 'build'), 'oom');
  assert.equal(classifySourceUpdateErrorKind(Object.assign(new Error('busy'), { code: 'EBUSY' }), 'deps'), 'file_locked');
});

test('isWorkspaceBusy honors idle cooldown after recent MCP/API activity and waitForProcessLockRelease coordinates update mutations', async t => {
  const dataDir = await realpath(await mkdtemp(path.join(tmpdir(), 'om-idle-cooldown-')));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  await writeFile(path.join(dataDir, 'preview.json'), JSON.stringify({ port: 4199, pid: process.pid }));

  const baseNow = 1_764_300_000_000;
  const recentActivityProbe = async () => ({
    service: 'motion-preview',
    dataDirectory: dataDir,
    activeWork: false,
    lastActivityAt: baseNow - 30_000,
  });

  // Within 90s cooldown -> treated as busy for automatic background updates (protects LLM thinking gap between MCP calls)
  assert.equal(
    await isWorkspaceBusy(dataDir, {
      useSharedEditor: false,
      probeHealth: recentActivityProbe,
      now: () => baseNow,
      idleCooldownMs: DEFAULT_IDLE_COOLDOWN_MS,
    }),
    true,
  );
  // Manual apply (idleCooldownMs = 0) proceeds immediately when activeWork is false
  assert.equal(
    await isWorkspaceBusy(dataDir, {
      useSharedEditor: false,
      probeHealth: recentActivityProbe,
      now: () => baseNow,
      idleCooldownMs: 0,
    }),
    false,
  );
  // Once 90s silence elapses -> idle for automatic background updates too
  assert.equal(
    await isWorkspaceBusy(dataDir, {
      useSharedEditor: false,
      probeHealth: recentActivityProbe,
      now: () => baseNow + 65_000,
      idleCooldownMs: DEFAULT_IDLE_COOLDOWN_MS,
    }),
    false,
  );

  // isSourceUpdateApplying distinguishes active mutation lock (.source-update.lock) from idle-wait background lock
  await writeFile(
    path.join(dataDir, UPDATE_BG_LOCK_FILENAME),
    JSON.stringify({ pid: process.pid, token: crypto.randomUUID() }),
  );
  assert.equal(await isSourceUpdateApplying(dataDir), false);
  const mutationLock = path.join(dataDir, UPDATE_LOCK_FILENAME);
  await writeFile(mutationLock, JSON.stringify({ pid: process.pid, token: crypto.randomUUID() }));
  assert.equal(await isSourceUpdateApplying(dataDir), true);

  // waitForProcessLockRelease waits until the mutation lock is released before launching a backend
  let pollCount = 0;
  const released = await waitForProcessLockRelease(mutationLock, {
    maxWaitMs: 5_000,
    pollIntervalMs: 10,
    sleep: async () => {
      pollCount += 1;
      if (pollCount === 2) {
        await rm(mutationLock, { force: true });
      }
    },
  });
  assert.equal(released, true);
  assert.equal(pollCount, 2);
});

test('ensureEditor safely retires an idle outdated macOS daemon after a source update and refuses when active work is running', { skip: process.platform !== 'darwin' }, async t => {
  const data = await realpath(await mkdtemp(path.join(tmpdir(), 'om-macos-retire-update-')));
  t.after(() => rm(data, { recursive: true, force: true }));
  const runtimeDir = path.join(data, '.editor-runtime');
  await mkdir(runtimeDir, { recursive: true, mode: 0o700 });

  const oldToken = 'a'.repeat(64);
  const newToken = 'b'.repeat(64);
  const currentVersion = JSON.parse(await readFile(path.join(repoSourceRoot, 'package.json'), 'utf8')).version;

  // 1) Idle daemon with stale pre-update build hash is retired cleanly and replaced
  let shutdowns = 0;
  let launchedFresh = 0;
  const oldServer = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/editor-api/health') {
      res.end(JSON.stringify({
        service: 'opendesign-editor',
        protocol: 1,
        version: currentVersion,
        build: 'stale-pre-update-build',
        instanceId: 'old-instance',
        pid: process.pid,
        dataDirectory: data,
        activeWork: false,
      }));
      return;
    }
    if (req.url === '/editor-api/shutdown') {
      shutdowns += 1;
      res.end(JSON.stringify({ stopping: true }));
      void rm(path.join(runtimeDir, 'runtime.json'), { force: true }).finally(() => {
        oldServer.closeAllConnections();
        oldServer.close();
      });
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });
  await new Promise<void>(resolve => oldServer.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    oldServer.closeAllConnections();
    await new Promise<void>(resolve => oldServer.close(() => resolve()));
  });

  const freshServer = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/editor-api/health') {
      res.end(JSON.stringify({
        service: 'opendesign-editor',
        protocol: 1,
        version: currentVersion,
        build: editorBuild,
        instanceId: 'fresh-updated-instance',
        pid: process.pid,
        dataDirectory: data,
        activeWork: false,
      }));
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });
  await new Promise<void>(resolve => freshServer.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    freshServer.closeAllConnections();
    await new Promise<void>(resolve => freshServer.close(() => resolve()));
  });

  const oldPort = (oldServer.address() as { port: number }).port;
  const freshPort = (freshServer.address() as { port: number }).port;
  await writeFile(path.join(runtimeDir, 'runtime.json'), JSON.stringify({
    service: 'opendesign-editor',
    protocol: 1,
    version: currentVersion,
    build: 'stale-pre-update-build',
    instanceId: 'old-instance',
    pid: process.pid,
    dataDirectory: data,
    endpoint: `http://127.0.0.1:${oldPort}/`,
    token: oldToken,
  }), { mode: 0o600 });

  const resolved = await ensureEditor(data, undefined, {
    retirementTimeoutMs: 3_000,
    startDaemon: async () => {
      launchedFresh += 1;
      await writeFile(path.join(runtimeDir, 'runtime.json'), JSON.stringify({
        service: 'opendesign-editor',
        protocol: 1,
        version: currentVersion,
        build: editorBuild,
        instanceId: 'fresh-updated-instance',
        pid: process.pid,
        dataDirectory: data,
        endpoint: `http://127.0.0.1:${freshPort}/`,
        token: newToken,
      }), { mode: 0o600 });
    },
  });
  assert.equal(resolved.instanceId, 'fresh-updated-instance');
  assert.equal(shutdowns, 1);
  assert.equal(launchedFresh, 1);

  // 2) Busy stale daemon returning HTTP 409 is never interrupted
  const busyServer = createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/editor-api/health') {
      res.end(JSON.stringify({
        service: 'opendesign-editor',
        protocol: 1,
        version: currentVersion,
        build: 'stale-busy-build',
        instanceId: 'busy-old-instance',
        pid: process.pid,
        dataDirectory: data,
        activeWork: true,
      }));
      return;
    }
    if (req.url === '/editor-api/shutdown') {
      res.writeHead(409);
      res.end(JSON.stringify({ error: 'Editor has active work' }));
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });
  await new Promise<void>(resolve => busyServer.listen(0, '127.0.0.1', resolve));
  t.after(async () => {
    busyServer.closeAllConnections();
    await new Promise<void>(resolve => busyServer.close(() => resolve()));
  });
  const busyPort = (busyServer.address() as { port: number }).port;
  await writeFile(path.join(runtimeDir, 'runtime.json'), JSON.stringify({
    service: 'opendesign-editor',
    protocol: 1,
    version: currentVersion,
    build: 'stale-busy-build',
    instanceId: 'busy-old-instance',
    pid: process.pid,
    dataDirectory: data,
    endpoint: `http://127.0.0.1:${busyPort}/`,
    token: oldToken,
  }), { mode: 0o600 });

  await assert.rejects(
    ensureEditor(data),
    (err: any) => err?.code === 'EDITOR_RUNTIME_INCOMPATIBLE' && /active work/i.test(err.message),
  );
});

test('openPreview refuses to launch when .source-update.lock remains held past its wait budget', async t => {
  const dataDir = await realpath(await mkdtemp(path.join(tmpdir(), 'om-preview-update-lock-')));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const store = new WorkspaceStore(dataDir);
  await writeFile(
    path.join(dataDir, UPDATE_LOCK_FILENAME),
    JSON.stringify({ pid: process.pid, token: crypto.randomUUID() }),
  );

  let launches = 0;
  await assert.rejects(
    openPreview(
      store,
      {
        probe: async () => ({ kind: 'free' }),
        launch: async () => {
          launches += 1;
          return { pid: 9999, alive: () => true, error: () => '', stop: () => {} };
        },
        wait: async () => {},
        attempts: 1,
      },
      { editor: false, updateLockWaitMs: 30 },
    ),
    (err: any) => err?.code === 'SOURCE_UPDATE_IN_PROGRESS' && err?.retrySafe === true,
  );
  assert.equal(launches, 0, 'openPreview must never spawn a server while .source-update.lock is still held');
});

test('POST /motion-api/update/apply defers when a queued Model Gateway retry job exists with zero active workers', async t => {
  const { checkout, dataDir, commitUpstream } = await createGitFixtures(t);
  const initialCommit = await runGit(checkout, ['rev-parse', 'HEAD']);
  await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 88;\n' }, 'Queued gateway busy test');

  const gatewayJobsDir = path.join(dataDir, 'model-gateway', 'jobs');
  await mkdir(gatewayJobsDir, { recursive: true });
  await writeFile(
    path.join(gatewayJobsDir, 'retry-job-1.json'),
    JSON.stringify({
      id: 'retry-job-1',
      state: 'queued',
      nextAttemptAt: Date.now() + 60_000,
    }),
  );

  const store = new WorkspaceStore(dataDir);
  const server = createServer((req, res) => {
    void handler(req, res, store, { nativeRoot: checkout });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const port = (server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;

  const res = await fetch(`${origin}/motion-api/update/apply`, {
    method: 'POST',
    headers: { Origin: origin },
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'deferred_busy');
  assert.equal(body.updated, false);
  assert.equal(await runGit(checkout, ['rev-parse', 'HEAD']), initialCommit);
});

test('directly launched startServer registers .server-runtime.json so isWorkspaceBusy sees activeWork and cooldown without preview.json', async t => {
  const dataDir = await realpath(await mkdtemp(path.join(tmpdir(), 'om-direct-server-reg-')));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const store = new WorkspaceStore(dataDir);
  const running = await startServer(store, 0, { editor: false });
  const port = (running.server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;

  try {
    const reg = JSON.parse(await readFile(path.join(dataDir, SERVER_RUNTIME_FILENAME), 'utf8'));
    assert.equal(reg.port, port);
    assert.equal(reg.pid, process.pid);

    // Initially idle (no preview.json exists)
    assert.equal(
      await isWorkspaceBusy(dataDir, { useSharedEditor: false, idleCooldownMs: DEFAULT_IDLE_COOLDOWN_MS }),
      false,
    );

    // Send a mutating API request -> updates lastActivityAt -> detected via .server-runtime.json
    await fetch(`${origin}/motion-api/super-agent/chats`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ engine: 'codex', intent: 'game' }),
    });
    assert.equal(
      await isWorkspaceBusy(dataDir, { useSharedEditor: false, idleCooldownMs: DEFAULT_IDLE_COOLDOWN_MS }),
      true,
    );
    // Manual apply (idleCooldownMs = 0) still sees no in-flight work
    assert.equal(
      await isWorkspaceBusy(dataDir, { useSharedEditor: false, idleCooldownMs: 0 }),
      false,
    );
  } finally {
    await running.close();
  }

  // Closing the server cleans up its .server-runtime.json registration
  await assert.rejects(readFile(path.join(dataDir, SERVER_RUNTIME_FILENAME), 'utf8'), { code: 'ENOENT' });
  assert.equal(typeof VERSION, 'string');
});

test('pending-apply check telemetry deduplicates repeated polls and poll=1 emits zero extra check events', async t => {
  const { checkout, dataDir, commitUpstream } = await createGitFixtures(t);
  const trackerExec = createTrackingExec();
  const env = { ...process.env, APP_AUTO_UPDATE: '1' };
  const remoteSha = await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 91;\n' }, 'Pending apply dedupe');

  const events: PendingEvent[] = [];
  const tracking = createTracker({
    registry: omEvents,
    entrypoint: 'worker',
    enabled: true,
    flushIntervalMs: 0,
    send: async batch => {
      events.push(...batch);
      return 'accepted';
    },
  });

  const nowMs = 1_764_300_000_000;
  const first = await checkSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    trigger: 'studio_notice',
    tracking,
    now: () => nowMs,
    env,
    exec: trackerExec.exec,
  });
  assert.equal(first.status, 'update_available');

  // Shared helper agrees on pendingApply before HEAD catches up
  const cached = await readUpdateState(dataDir);
  assert.equal(resolvePendingApplyState(cached, checkout).pendingApply, true);
  assert.equal(resolvePendingApplyState(cached, checkout).remoteCommit, remoteSha);

  // Repeated automatic checks during the fresh TTL emit at most one skipped_ttl pending_apply event
  for (let i = 1; i <= 5; i += 1) {
    const polled = await checkSourceUpdate({
      repoRoot: checkout,
      dataDirectory: dataDir,
      automatic: true,
      trigger: 'studio_notice',
      tracking,
      now: () => nowMs + i * 5_000,
      env,
      exec: trackerExec.exec,
    });
    assert.equal(polled.status, 'skipped_ttl');
    assert.equal(polled.pendingApply, true);
  }

  await tracking.flush();
  const pendingSkips = events.filter(
    e => e.event === 'source_update_check_result' && e.properties.status === 'skipped_ttl',
  );
  assert.equal(pendingSkips.length, 1);

  // HTTP /motion-api/update/status?automatic=1&poll=1 emits zero check telemetry even on a fresh trigger
  const beforePollCount = events.length;
  const store = new WorkspaceStore(dataDir);
  const server = createServer((req, res) => {
    void handler(req, res, store, { nativeRoot: checkout, tracking });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const port = (server.address() as { port: number }).port;
  const pollRes = await fetch(`http://127.0.0.1:${port}/motion-api/update/status?automatic=1&poll=1`);
  assert.equal(pollRes.status, 200);
  await tracking.flush();
  assert.equal(events.length, beforePollCount);
  await tracking.close();
});

test('Windows pre-mutation backend stop also triggers when dependency receipt is missing on a non-lockfile commit', async t => {
  const { checkout, dataDir, commitUpstream } = await createGitFixtures(t);
  const env = { ...process.env, APP_AUTO_UPDATE: '1' };
  // Remove installed lockfile marker so dependenciesCurrent() returns false even though git diff only touches game-projects.ts
  await rm(path.join(checkout, 'node_modules/.package-lock.json'), { force: true });
  await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 92;\n' }, 'Backend-only commit with missing lock receipt');

  const order: string[] = [];
  const tracker = createTrackingExec();
  const applied = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    platform: 'win32',
    env,
    exec: async (file, args, opts) => {
      if (file === 'git' && args.includes('reset')) order.push('git_reset');
      if (file !== 'git' && args.includes('ci')) order.push('npm_ci');
      return tracker.exec(file, args, opts);
    },
    shutdownBackend: async () => {
      order.push('shutdown_backend');
      return { restarted: true, deferred: false };
    },
  });
  assert.equal(applied.status, 'updated');
  assert.equal(applied.depsInstalled, true);
  assert.deepEqual(order, ['shutdown_backend', 'git_reset', 'npm_ci']);
});

test('git status uses --untracked-files=normal with 30s timeout, still ignores Codex marketplace.json, and attributes status/reset timeouts accurately', async t => {
  const { checkout, dataDir, commitUpstream } = await createGitFixtures(t);
  const env = { ...process.env, APP_AUTO_UPDATE: '1' };

  // 1) Codex installer .agents/plugins/marketplace.json inside an untracked dir is still ignored
  //    while non-ignored untracked directories are NOT recursively expanded.
  await mkdir(path.join(checkout, '.agents/plugins'), { recursive: true });
  await writeFile(path.join(checkout, '.agents/plugins/marketplace.json'), '{"plugins":[]}\n');
  const nextCommit = await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 93;\n' }, 'Untracked normal mode test');

  const gitCalls: Array<{ args: readonly string[]; timeout?: number }> = [];
  const tracker = createTrackingExec();
  const applied = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    restartBackend: false,
    env,
    exec: async (file, args, opts) => {
      if (file === 'git') gitCalls.push({ args: [...args], timeout: opts?.timeout });
      return tracker.exec(file, args, opts);
    },
  });
  assert.equal(applied.status, 'updated');
  assert.equal(applied.currentCommit, nextCommit);
  const topStatusCall = gitCalls.find(c => c.args.includes('status') && c.args.includes('--untracked-files=normal'));
  assert.ok(topStatusCall, 'expected top-level git status to use --untracked-files=normal');
  assert.equal(topStatusCall.timeout, DEFAULT_LOCAL_GIT_TIMEOUT_MS);
  const resetCall = gitCalls.find(c => c.args.includes('reset'));
  assert.equal(resetCall?.timeout, DEFAULT_GIT_RESET_TIMEOUT_MS);

  // 2) A real user file inside .agents/plugins/ is still caught as dirty_worktree
  await writeFile(path.join(checkout, '.agents/plugins/custom.json'), '{}\n');
  const dirty = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    restartBackend: false,
    env,
    exec: tracker.exec,
  });
  assert.equal(dirty.status, 'dirty_worktree');
  assert.ok(dirty.dirtyFiles?.includes('.agents/plugins/custom.json'));
  await rm(path.join(checkout, '.agents/plugins/custom.json'), { force: true });

  // 3) Timeout during git status reports failureStage=dirty_worktree + errorKind=timeout (never unknown)
  const statusTimeout = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    restartBackend: false,
    env,
    exec: async (file, args, opts) => {
      if (file === 'git' && args.includes('status')) {
        throw Object.assign(new Error('Command timed out'), { killed: true, signal: 'SIGTERM' });
      }
      return tracker.exec(file, args, opts);
    },
  });
  assert.equal(statusTimeout.status, 'failed');
  assert.equal(statusTimeout.failureStage, 'dirty_worktree');
  assert.equal(statusTimeout.errorKind, 'timeout');
  assert.equal(statusTimeout.previousCommit, nextCommit);

  // 4) Timeout during git reset --hard reports failureStage=reset + errorKind=timeout and rolls back cleanly
  await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 94;\n' }, 'Reset timeout test');
  let resetAttempts = 0;
  const resetTimeout = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    restartBackend: false,
    env,
    exec: async (file, args, opts) => {
      if (file === 'git' && args.includes('reset')) {
        resetAttempts += 1;
        if (resetAttempts === 1) {
          throw Object.assign(new Error('Command timed out'), { killed: true, signal: 'SIGTERM' });
        }
      }
      return tracker.exec(file, args, opts);
    },
  });
  assert.equal(resetTimeout.status, 'failed_rolled_back');
  assert.equal(resetTimeout.failureStage, 'reset');
  assert.equal(resetTimeout.errorKind, 'timeout');
  assert.equal(resetTimeout.previousCommit, nextCommit);
  assert.equal(await runGit(checkout, ['rev-parse', 'HEAD']), nextCommit);
});

test('GET /motion-api/update/status suppresses restartRequired while .source-update.lock is held during build', async t => {
  const dataDir = await realpath(await mkdtemp(path.join(tmpdir(), 'om-update-status-lock-')));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const store = new WorkspaceStore(dataDir);
  const server = createServer((req, res) => {
    void handler(req, res, store, { startupCommit: '0000000000000000000000000000000000000000' });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const port = (server.address() as { port: number }).port;
  const origin = `http://127.0.0.1:${port}`;

  // Hold the active apply lock with our live PID -> simulates post-reset build:studio still running
  const lockPath = path.join(dataDir, UPDATE_LOCK_FILENAME);
  await writeFile(lockPath, JSON.stringify({ pid: process.pid, token: 'test-lock-1' }));
  try {
    const whileBuilding = await (await fetch(`${origin}/motion-api/update/status?automatic=1&poll=1`)).json();
    assert.equal(whileBuilding.updating, true);
    assert.notEqual(whileBuilding.restartRequired, true, 'must not advertise restartRequired while update lock is held');
  } finally {
    await rm(lockPath, { force: true });
  }

  // Once lock is released, restartRequired flips true cleanly
  const afterDone = await (await fetch(`${origin}/motion-api/update/status?automatic=1&poll=1`)).json();
  assert.notEqual(afterDone.updating, true);
  assert.equal(afterDone.restartRequired, true);
  assert.equal(afterDone.runningCommit, '0000000000000000000000000000000000000000');
});

test('P0: checkSourceUpdate prefers CDN manifest, guards against CI publish lag, and retries ls-remote once on network reset', async t => {
  assert.equal(isOfficialOpenGameRemoteUrl('https://github.com/nexu-io/opengame.git'), true);
  assert.equal(isOfficialOpenGameRemoteUrl('git@github.com:nexu-io/opengame.git'), true);
  assert.equal(isOfficialOpenGameRemoteUrl('https://github.com/my-fork/opengame.git'), false);
  assert.equal(resolveGitMirrorUrl({ OPENMOTION_UPDATE_GIT_MIRROR_URL: 'https://mirror.example.com/opengame.git' }), 'https://mirror.example.com/opengame.git');
  assert.equal(resolveGitMirrorUrl({ OPENMOTION_UPDATE_GIT_MIRROR_URL: 'file:///tmp/evil' }), null);
  assert.equal(resolveGitMirrorUrl({ OPENMOTION_UPDATE_GIT_MIRROR_URL: '--upload-pack=evil' }), null);

  const { checkout, dataDir, commitUpstream } = await createGitFixtures(t);
  const initialCommit = await runGit(checkout, ['rev-parse', 'HEAD']);
  const upstreamCommit = await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 50;\n' }, 'Upstream v50');
  const tracker = createTrackingExec();
  const cdnOrigin = 'https://cdn.test.invalid';
  const env = { ...process.env, APP_AUTO_UPDATE: '1' };
  const fixedNow = Date.parse('2026-12-03T02:00:00.000Z');

  // 1) CDN manifest advertises upstreamCommit -> update_available without hitting git ls-remote
  const cdnCheck = await checkSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    force: true,
    automatic: true,
    now: () => fixedNow,
    env,
    exec: tracker.exec,
    cdnOrigin,
    fetcher: async (url) => {
      assert.equal(String(url), `${cdnOrigin}/${SOURCE_UPDATE_MANIFEST_KEY}`);
      return new Response(JSON.stringify({
        schemaVersion: 1,
        repo: 'nexu-io/opengame',
        branch: 'main',
        commit: upstreamCommit,
        publishedAt: '2026-12-03T01:00:00.000Z',
      }), { status: 200 });
    },
  });
  assert.equal(cdnCheck.status, 'update_available');
  assert.equal(cdnCheck.remoteCommit, upstreamCommit);
  assert.equal(cdnCheck.checkSource, 'cdn_manifest');
  assert.equal(tracker.gitCalls.filter(args => args.includes('ls-remote')).length, 0);

  // 2) CI publish lag guard: local checkout already updated past fresh manifest.commit -> up_to_date (no false update_available)
  await runGit(checkout, ['fetch', 'origin', 'main']);
  await runGit(checkout, ['reset', '--hard', upstreamCommit]);
  const lagCheck = await checkSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    force: false,
    automatic: true,
    intervalMs: 0,
    now: () => fixedNow,
    env,
    exec: tracker.exec,
    cdnOrigin,
    fetcher: async () => new Response(JSON.stringify({
      schemaVersion: 1,
      repo: 'nexu-io/opengame',
      branch: 'main',
      commit: initialCommit, // older ancestor still cached on CDN
      publishedAt: '2026-12-03T01:55:00.000Z',
    }), { status: 200 }),
  });
  assert.equal(lagCheck.status, 'up_to_date');
  assert.equal(lagCheck.updateAvailable, false);
  assert.equal(lagCheck.checkSource, 'cdn_manifest');
  assert.equal(tracker.gitCalls.filter(args => args.includes('ls-remote')).length, 0);

  // 2b) A 24h-old manifest naming the current commit is still served from the CDN without falling back to git ls-remote
  const quietDayPublishedAt = new Date(fixedNow - DEFAULT_UPDATE_CHECK_INTERVAL_MS).toISOString();
  const quietDayCheck = await checkSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    force: false,
    automatic: true,
    intervalMs: 0,
    now: () => fixedNow,
    env,
    exec: tracker.exec,
    cdnOrigin,
    fetcher: async () => new Response(JSON.stringify({
      schemaVersion: 1,
      repo: 'nexu-io/opengame',
      branch: 'main',
      commit: upstreamCommit,
      publishedAt: quietDayPublishedAt,
    }), { status: 200 }),
  });
  assert.equal(quietDayCheck.status, 'up_to_date');
  assert.equal(quietDayCheck.updateAvailable, false);
  assert.equal(quietDayCheck.checkSource, 'cdn_manifest');
  assert.equal(tracker.gitCalls.filter(args => args.includes('ls-remote')).length, 0);

  // 3) Stale CDN manifest (older than manifestMaxAgeMs) + newer upstream commit -> falls through to git ls-remote
  const newerUpstreamCommit = await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 51;\n' }, 'Upstream v51');
  const stalePublishedAt = new Date(fixedNow - DEFAULT_MANIFEST_MAX_AGE_MS - 60_000).toISOString();
  const staleCheck = await checkSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    force: false,
    automatic: true,
    intervalMs: 0,
    now: () => fixedNow,
    env,
    exec: tracker.exec,
    cdnOrigin,
    fetcher: async () => new Response(JSON.stringify({
      schemaVersion: 1,
      repo: 'nexu-io/opengame',
      branch: 'main',
      commit: upstreamCommit, // stalled publisher still names current checkout commit
      publishedAt: stalePublishedAt,
    }), { status: 200 }),
  });
  assert.equal(staleCheck.status, 'update_available');
  assert.equal(staleCheck.remoteCommit, newerUpstreamCommit);
  assert.equal(staleCheck.checkSource, 'git_ls_remote');

  // 4) Explicit forced check bypasses a fresh manifest claiming up_to_date and verifies against git ls-remote
  const forcedCheck = await checkSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    force: true,
    automatic: false,
    now: () => fixedNow,
    env,
    exec: tracker.exec,
    cdnOrigin,
    fetcher: async () => new Response(JSON.stringify({
      schemaVersion: 1,
      repo: 'nexu-io/opengame',
      branch: 'main',
      commit: upstreamCommit,
      publishedAt: '2026-12-03T01:59:00.000Z',
    }), { status: 200 }),
  });
  assert.equal(forcedCheck.status, 'update_available');
  assert.equal(forcedCheck.remoteCommit, newerUpstreamCommit);
  assert.equal(forcedCheck.checkSource, 'git_ls_remote');

  // Bring checkout up to newerUpstreamCommit before testing CDN 404 -> ls-remote HTTP/1.1 retry
  await runGit(checkout, ['fetch', 'origin', 'main']);
  await runGit(checkout, ['reset', '--hard', newerUpstreamCommit]);

  // 5) CDN 404 falls back to git ls-remote and retries once with HTTP/1.1 on transient network reset
  let lsRemoteAttempts = 0;
  let sawHttp11Retry = false;
  const retryExec: ExecRunner = async (file, args, opts) => {
    if (file === 'git' && args.includes('ls-remote')) {
      lsRemoteAttempts += 1;
      if (lsRemoteAttempts === 1) {
        throw Object.assign(new Error('fatal: unable to access: Connection reset by peer'), { code: 'ECONNRESET' });
      }
      if (args.includes('http.version=HTTP/1.1')) sawHttp11Retry = true;
    }
    return tracker.exec(file, args, opts);
  };
  const fallbackCheck = await checkSourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    force: true,
    automatic: true,
    env,
    exec: retryExec,
    cdnOrigin,
    networkRetryDelayMs: 0,
    fetcher: async () => new Response('not found', { status: 404 }),
  });
  assert.equal(fallbackCheck.status, 'up_to_date');
  assert.equal(fallbackCheck.checkSource, 'git_ls_remote');
  assert.equal(lsRemoteAttempts, 2);
  assert.equal(sawHttp11Retry, true);
});

test('P0: applySourceUpdate retries mid-stream fetch reset over HTTP/1.1 and falls back to mirror or verified CDN git bundle', async t => {
  // Part A: mid-stream network reset recovers on HTTP/1.1 retry
  {
    const { checkout, dataDir, commitUpstream } = await createGitFixtures(t);
    const nextCommit = await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 60;\n' }, 'Upstream v60');
    const tracker = createTrackingExec();
    let fetchAttempts = 0;
    let sawHttp11 = false;
    const retryExec: ExecRunner = async (file, args, opts) => {
      if (file === 'git' && args.includes('fetch')) {
        fetchAttempts += 1;
        if (fetchAttempts === 1) {
          throw new Error('fatal: early EOF; Connection reset by peer');
        }
        if (args.includes('http.version=HTTP/1.1')) sawHttp11 = true;
      }
      return tracker.exec(file, args, opts);
    };
    const res = await applySourceUpdate({
      repoRoot: checkout,
      dataDirectory: dataDir,
      automatic: true,
      env: { ...process.env, APP_AUTO_UPDATE: '1' },
      exec: retryExec,
      restartBackend: false,
      cdnOrigin: null,
      networkRetryDelayMs: 0,
    });
    assert.equal(res.status, 'updated');
    assert.equal(res.currentCommit, nextCommit);
    assert.equal(res.fetchSource, 'origin_retry');
    assert.equal(fetchAttempts, 2);
    assert.equal(sawHttp11, true);
  }

  // Part B: origin persistently unreachable -> recovers from SHA-256 verified CDN git bundle without touching .git/config
  {
    const { root, checkout, dataDir, commitUpstream, remoteBare } = await createGitFixtures(t);
    const baseCommit = await runGit(checkout, ['rev-parse', 'HEAD']);
    const nextCommit = await commitUpstream({ 'game-projects.ts': 'export const gameVersion = 61;\n' }, 'Upstream v61');
    const bundlePath = path.join(root, 'recent.bundle');
    await runGit(remoteBare, ['bundle', 'create', bundlePath, `${baseCommit}..HEAD`]);
    const bundleBytes = await readFile(bundlePath);
    const bundleSha = createHash('sha256').update(bundleBytes).digest('hex');
    const cdnOrigin = 'https://cdn.test.invalid';
    const bundleUrl = `${cdnOrigin}/${SOURCE_UPDATE_GIT_PREFIX}${bundleSha}.bundle`;
    const originBefore = await runGit(checkout, ['remote', 'get-url', 'origin']);

    const tracker = createTrackingExec();
    const failOriginExec: ExecRunner = async (file, args, opts) => {
      if (file === 'git' && args.includes('fetch') && args.includes('origin')) {
        throw Object.assign(new Error('fatal: unable to access https://github.com/nexu-io/opengame.git/: Failed to connect'), { code: 'ECONNREFUSED' });
      }
      return tracker.exec(file, args, opts);
    };
    const tracked: PendingEvent[] = [];
    const tracking = createTracker({ registry: omEvents, entrypoint: 'worker', enabled: true, flushIntervalMs: 0, send: async batch => { tracked.push(...batch); return 'accepted'; } });

    const res = await applySourceUpdate({
      repoRoot: checkout,
      dataDirectory: dataDir,
      automatic: true,
      env: { ...process.env, APP_AUTO_UPDATE: '1' },
      exec: failOriginExec,
      restartBackend: false,
      cdnOrigin,
      networkRetryDelayMs: 0,
      tracking,
      fetcher: async (url) => {
        if (String(url) === `${cdnOrigin}/${SOURCE_UPDATE_MANIFEST_KEY}`) {
          return new Response(JSON.stringify({
            schemaVersion: 1,
            repo: 'nexu-io/opengame',
            branch: 'main',
            commit: nextCommit,
            publishedAt: '2026-12-03T01:00:00.000Z',
            gitBundle: {
              commit: nextCommit,
              baseCommit,
              commitCount: 1,
              url: bundleUrl,
              sha256: bundleSha,
              bytes: bundleBytes.length,
            },
          }), { status: 200 });
        }
        if (String(url) === bundleUrl) {
          return new Response(bundleBytes, { status: 200 });
        }
        return new Response('not found', { status: 404 });
      },
    });
    assert.equal(res.status, 'updated');
    assert.equal(res.currentCommit, nextCommit);
    assert.equal(res.fetchSource, 'cdn_bundle');
    assert.equal(await runGit(checkout, ['remote', 'get-url', 'origin']), originBefore, 'origin URL must never be mutated');
    await tracking.flush();
    assert.equal(tracked.at(-1)?.properties.fetch_source, 'cdn_bundle');
  }
});

test('P1: applySourceUpdate installs verified prebuilt Studio bundle without running local build:studio, and falls back to 300s local build on tamper/miss', async t => {
  const { root, checkout, dataDir, commitUpstream } = await createGitFixtures(t);
  await commitUpstream({
    'studio/src/app.ts': 'export const studioVersion = 99;\n',
  }, 'Studio source update v99');

  // Compute expected inputsSha256 on a temp copy of the updated checkout so we can build a matching prebuilt zip
  const expectedStage = path.join(root, 'prebuilt-stage-calc');
  await mkdir(path.join(expectedStage, 'studio/build'), { recursive: true });
  await mkdir(path.join(expectedStage, 'mcp-ui/template-recommendations/build'), { recursive: true });
  await mkdir(path.join(expectedStage, 'web'), { recursive: true });
  await writeFile(path.join(expectedStage, 'studio/build/index.html'), '<html>prebuilt-v99</html>\n');
  await writeFile(path.join(expectedStage, 'mcp-ui/template-recommendations/build/index.html'), '<div>cards-v99</div>\n');
  await writeFile(path.join(expectedStage, 'web/inline-video.html'), '<div>inline-v99</div>\n');
  const outputsSha = await sourceBuildOutputsFingerprint(expectedStage);

  const zipBytes = zip([
    { name: 'studio/build/index.html', data: Buffer.from('<html>prebuilt-v99</html>\n') },
    { name: 'mcp-ui/template-recommendations/build/index.html', data: Buffer.from('<div>cards-v99</div>\n') },
    { name: 'web/inline-video.html', data: Buffer.from('<div>inline-v99</div>\n') },
  ], { deflate: true });
  const zipSha = createHash('sha256').update(zipBytes).digest('hex');

  // Peek target inputsSha256 by running a quick temporary clone of remoteBare
  const probeClone = path.join(root, 'probe-clone');
  await runGit(root, ['clone', '--branch', 'main', `file://${path.join(root, 'remote.git')}`, probeClone]);
  const inputsSha = await sourceBuildInputsFingerprint(probeClone);

  const cdnOrigin = 'https://cdn.test.invalid';
  const metaUrl = `${cdnOrigin}/${SOURCE_UPDATE_BUNDLES_PREFIX}${inputsSha}.json`;
  const zipUrl = `${cdnOrigin}/${SOURCE_UPDATE_BUNDLES_PREFIX}${inputsSha}.zip`;
  const tracker = createTrackingExec();
  const tracked: PendingEvent[] = [];
  const tracking = createTracker({ registry: omEvents, entrypoint: 'worker', enabled: true, flushIntervalMs: 0, send: async batch => { tracked.push(...batch); return 'accepted'; } });

  // 1) Happy path: verified prebuilt bundle installs cleanly and local build:studio is NEVER invoked
  const prebuiltRes = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    env: { ...process.env, APP_AUTO_UPDATE: '1' },
    exec: tracker.exec,
    restartBackend: false,
    cdnOrigin,
    tracking,
    fetcher: async (url) => {
      if (String(url) === metaUrl) {
        return new Response(JSON.stringify({
          schemaVersion: 1,
          inputsSha256: inputsSha,
          outputsSha256: outputsSha,
          url: zipUrl,
          sha256: zipSha,
          bytes: zipBytes.length,
        }), { status: 200 });
      }
      if (String(url) === zipUrl) {
        return new Response(zipBytes, { status: 200 });
      }
      return new Response('not found', { status: 404 });
    },
  });
  assert.equal(prebuiltRes.status, 'updated');
  assert.equal(prebuiltRes.studioRebuilt, true);
  assert.equal(prebuiltRes.studioBuildSource, 'prebuilt_cdn');
  assert.equal(tracker.npmCalls.length, 0, 'Local npm run build:studio must NOT run when prebuilt bundle succeeds');
  assert.equal(await readFile(path.join(checkout, 'studio/build/index.html'), 'utf8'), '<html>prebuilt-v99</html>\n');
  assert.equal(await sourceBuildCurrent(checkout), true);
  await tracking.flush();
  assert.equal(tracked.at(-1)?.properties.studio_build_source, 'prebuilt_cdn');

  // 2) Tampered zip SHA-256 -> rejects prebuilt bundle safely and falls back to local build:studio with 300s timeout
  await commitUpstream({
    'studio/src/app.ts': 'export const studioVersion = 100;\n',
  }, 'Studio source update v100');
  let recordedBuildTimeout: number | undefined;
  const fallbackExec: ExecRunner = async (file, args, opts) => {
    if (args.includes('build:studio')) {
      recordedBuildTimeout = opts?.timeout;
    }
    return tracker.exec(file, args, opts);
  };
  const fallbackRes = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    env: { ...process.env, APP_AUTO_UPDATE: '1' },
    exec: fallbackExec,
    restartBackend: false,
    cdnOrigin,
    fetcher: async (url) => {
      if (String(url).endsWith('.json')) {
        const requestedInputs = String(url).match(/([a-f0-9]{64})\.json$/)?.[1] ?? inputsSha;
        return new Response(JSON.stringify({
          schemaVersion: 1,
          inputsSha256: requestedInputs,
          outputsSha256: outputsSha,
          url: `${cdnOrigin}/${SOURCE_UPDATE_BUNDLES_PREFIX}${requestedInputs}.zip`,
          sha256: zipSha,
          bytes: zipBytes.length,
        }), { status: 200 });
      }
      // Return corrupted bytes with mismatched SHA-256
      return new Response(Buffer.alloc(zipBytes.length, 0x41), { status: 200 });
    },
  });
  assert.equal(fallbackRes.status, 'updated');
  assert.equal(fallbackRes.studioRebuilt, true);
  assert.equal(fallbackRes.studioBuildSource, 'local_build');
  assert.equal(recordedBuildTimeout, DEFAULT_STUDIO_BUILD_TIMEOUT_MS);
  assert.equal(tracker.npmCalls.some(args => args.includes('build:studio')), true);

  // 3) Incomplete prebuilt archive (missing web/inline-video.html) must be rejected BEFORE deleting live outputs
  const incompleteStage = path.join(root, 'incomplete-stage-calc');
  await mkdir(path.join(incompleteStage, 'studio/build'), { recursive: true });
  await mkdir(path.join(incompleteStage, 'mcp-ui/template-recommendations/build'), { recursive: true });
  await writeFile(path.join(incompleteStage, 'studio/build/index.html'), '<html>incomplete</html>\n');
  await writeFile(path.join(incompleteStage, 'mcp-ui/template-recommendations/build/index.html'), '<div>cards</div>\n');
  const incompleteOutputsSha = await sourceBuildOutputsFingerprint(incompleteStage);
  const incompleteZip = zip([
    { name: 'studio/build/index.html', data: Buffer.from('<html>incomplete</html>\n') },
    { name: 'mcp-ui/template-recommendations/build/index.html', data: Buffer.from('<div>cards</div>\n') },
  ], { deflate: true });
  const incompleteZipSha = createHash('sha256').update(incompleteZip).digest('hex');
  await mkdir(path.join(checkout, 'web'), { recursive: true });
  await writeFile(path.join(checkout, 'web/inline-video.html'), '<div>live-inline-keep</div>\n');
  const currentInputsSha = await sourceBuildInputsFingerprint(checkout);
  await assert.rejects(
    () => installPrebuiltStudioBundle(checkout, currentInputsSha, {
      cdnOrigin,
      computeOutputsFingerprint: sourceBuildOutputsFingerprint,
      fetcher: async (url) => {
        if (String(url).endsWith('.json')) {
          return new Response(JSON.stringify({
            schemaVersion: 1,
            inputsSha256: currentInputsSha,
            outputsSha256: incompleteOutputsSha,
            url: `${cdnOrigin}/${SOURCE_UPDATE_BUNDLES_PREFIX}${currentInputsSha}.zip`,
            sha256: incompleteZipSha,
            bytes: incompleteZip.length,
          }), { status: 200 });
        }
        return new Response(incompleteZip, { status: 200 });
      },
    }),
    /missing required output: web\/inline-video\.html/,
  );
  assert.equal(
    await readFile(path.join(checkout, 'web/inline-video.html'), 'utf8'),
    '<div>live-inline-keep</div>\n',
    'Incomplete prebuilt archive must never delete live outputs',
  );

  // 4) Opt-out contract: OPENMOTION_UPDATE_PREBUILT_STUDIO=0 (and legacy OPENMOTION_PREBUILT_STUDIO=0) disables prebuilt lookup
  assert.equal(isPrebuiltStudioEnabled({}), true);
  assert.equal(isPrebuiltStudioEnabled({ OPENMOTION_UPDATE_PREBUILT_STUDIO: '0' }), false);
  assert.equal(isPrebuiltStudioEnabled({ OPENMOTION_PREBUILT_STUDIO: '0' }), false);
  assert.equal(
    isPrebuiltStudioEnabled({ OPENMOTION_UPDATE_PREBUILT_STUDIO: '1', OPENMOTION_PREBUILT_STUDIO: '0' }),
    true,
  );
  assert.equal(
    isSourceUpdateManifestFresh(
      { schemaVersion: 1, repo: 'nexu-io/opengame', branch: 'main', commit: 'a'.repeat(40), publishedAt: '2026-12-03T00:00:00.000Z' },
      Date.parse('2026-12-04T00:00:00.000Z'), // 24h old -> fresh within 30h bound
    ),
    true,
  );
  assert.equal(
    isSourceUpdateManifestFresh(
      { schemaVersion: 1, repo: 'nexu-io/opengame', branch: 'main', commit: 'a'.repeat(40), publishedAt: '2026-12-03T00:00:00.000Z' },
      Date.parse('2026-12-04T07:00:00.000Z'), // 31h old -> stale
    ),
    false,
  );

  await commitUpstream({
    'studio/src/app.ts': 'export const studioVersion = 101;\n',
  }, 'Studio source update v101');
  let cdnRequestsWhenOptedOut = 0;
  const optOutRes = await applySourceUpdate({
    repoRoot: checkout,
    dataDirectory: dataDir,
    automatic: true,
    env: { ...process.env, APP_AUTO_UPDATE: '1', OPENMOTION_UPDATE_PREBUILT_STUDIO: '0' },
    exec: tracker.exec,
    restartBackend: false,
    cdnOrigin,
    fetcher: async () => {
      cdnRequestsWhenOptedOut += 1;
      return new Response('unexpected', { status: 500 });
    },
  });
  assert.equal(optOutRes.status, 'updated');
  assert.equal(optOutRes.studioRebuilt, true);
  assert.equal(optOutRes.studioBuildSource, 'local_build');
  assert.equal(cdnRequestsWhenOptedOut, 0, 'OPENMOTION_UPDATE_PREBUILT_STUDIO=0 must skip CDN prebuilt fetches');
});
