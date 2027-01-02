import test from 'node:test';
import { Script } from 'node:vm';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyChanges, checkDocs, collectGamePackageClosure, documentationContract } from '../.github/scripts/ci-scope.mjs';
import { planStudioTestRun } from '../.github/scripts/run-changed-studio-tests.mjs';
import { evaluateBudget, evaluateWorkflowBudget, fetchWorkflowAttemptJobs } from '../.github/scripts/ci-timing.mjs';

test('README installation instructions and executable examples retain their full gate', () => {
  const before = '# Overview\nOriginal copy\n## Install\nChoose your host.\n### Manual\nKeep the configuration.\n## Showcase\nA film.\n```sh\nnpm ci\n```\n';
  assert.equal(documentationContract(before), documentationContract(before.replace('Original copy', 'New copy')));
  for (const [from, to] of [['Choose your host.', 'Infer the host.'], ['Keep the configuration.', 'Remove the configuration.'], ['npm ci', 'npm install']]) {
    assert.notEqual(documentationContract(before), documentationContract(before.replace(from, to)));
  }
  assert.notEqual(documentationContract('[Guide](install.md)'), documentationContract('[Guide](other.md)'));
  assert.notEqual(documentationContract('~~~sh\nnode a.mjs\n~~~'), documentationContract('~~~sh\nnode b.mjs\n~~~'));
});

test('presentation documents and game template content skip product regressions', () => {
  assert.equal(classifyChanges(['README.md', 'docs/README.ja.md']).full, false);
  assert.equal(classifyChanges(['README.md']).maintainability, false);
  assert.deepEqual(classifyChanges(['templates/games/racer/game.js', 'README.md']), {
    full: false, opentvOnly: false, opengameRuntime: false, cloudApiChecks: false, studioMode: 'none', maintainability: false, documents: ['README.md'], gameRules: true, dockerSmoke: false,
    gamePackage: false, windowsShim: false,
  });
  assert.deepEqual(classifyChanges(['templates/games/racer/game.js', 'templates/game-sdk-baseline.json']), {
    full: false, opentvOnly: false, opengameRuntime: false, cloudApiChecks: false, studioMode: 'none', maintainability: false, documents: [], gameRules: true, dockerSmoke: false,
    gamePackage: false, windowsShim: false,
  });
  assert.deepEqual(classifyChanges(['services/opentv-api/server/cloud/routes/templates/index.ts', 'packages/opentv-studio/web/src/store/useAppStore.ts']), {
    full: false, opentvOnly: true, opengameRuntime: false, cloudApiChecks: false, studioMode: 'none', maintainability: true, documents: [], gameRules: false, dockerSmoke: false,
    gamePackage: false, windowsShim: false,
  });
  assert.equal(classifyChanges(['packages/opentv-contracts/quote-scope.ts']).full, true, 'Shared OpenTV contracts retain full gate');
  assert.equal(classifyChanges(['packages/opentv-contracts/quote-scope.ts']).opentvOnly, false);
  assert.equal(classifyChanges(['packages/opentv-contracts/quote-scope.ts']).opengameRuntime, false, 'OpenTV contracts skip OpenGame runtime regression on integration PRs');
  assert.equal(classifyChanges(['packages/opentv-contracts/quote-scope.ts']).cloudApiChecks, true, 'OpenTV contracts trigger fast cloud API/TV kernel checks when distribution is skipped');
  assert.equal(classifyChanges(['packages/opentv-contracts/quote-scope.ts']).studioMode, 'changed', 'OpenTV contracts run changed Studio tests on integration PRs');
  assert.equal(classifyChanges(['src/auth/middleware.ts', 'src/db/migrations/0029_workspace_resource_visibility.sql']).opengameRuntime, false, 'Cloud auth/db changes skip heavy local OpenGame runtime on integration PRs');
  assert.equal(classifyChanges(['src/auth/middleware.ts', 'src/db/migrations/0029_workspace_resource_visibility.sql']).cloudApiChecks, true, 'Cloud auth/db changes run fast cloud ownership & TV kernel checks in Source checks');
  assert.equal(classifyChanges(['src/auth/middleware.ts', 'src/db/migrations/0029_workspace_resource_visibility.sql']).studioMode, 'none', 'Pure backend auth/db changes skip Studio Vitest on integration PRs');
  assert.equal(classifyChanges(['src/services/opendesign-adapter.ts']).opengameRuntime, true, 'opendesign-adapter.ts is imported by runtime browser tests and retains opengameRuntime');
  assert.equal(classifyChanges(['shared/design-catalog.ts']).gamePackage, false, 'Non-game shared design catalog does not trigger Game contracts');
  assert.equal(classifyChanges(['shared/design-catalog.ts']).opengameRuntime, true, 'shared/design-catalog.ts is imported by gateway/super-agent.ts and retains opengameRuntime');
  assert.equal(classifyChanges(['shared/deleted-module.ts']).gamePackage, true, 'Deleted/unknown shared modules fail closed to Game contracts');
  assert.equal(classifyChanges(['shared/workspace-switch-guard.ts']).gamePackage, true, 'Workspace switch guard is in packages/game import closure and retains Game contracts');
  assert.equal(classifyChanges(['studio/src/super-agent/superAgentClient.ts']).opengameRuntime, true, 'superAgentClient is imported by distribution cross-tab browser test');
  assert.equal(classifyChanges(['studio/src/super-agent/useReadTaskResults.ts']).opengameRuntime, true, 'useReadTaskResults is imported by distribution cross-tab browser test');
  for (const gameDep of [
    'studio/src/gameHostBoundary/account.ts',
    'studio/src/super-agent/SuperAgentWorkspace.tsx',
    'studio/src/super-agent/ComposerPromptEditor.tsx',
    'studio/src/super-agent/ComposerHandoff.ts',
    'studio/src/components/StudioToastViewport.tsx',
    'studio/src/hooks/useToast.ts',
  ]) {
    assert.equal(classifyChanges([gameDep]).gamePackage, true, `${gameDep} is imported by packages/game and must retain Game contracts`);
  }
  const gameClosure = collectGamePackageClosure();
  assert.ok(gameClosure.size > 100, 'Expected non-trivial packages/game transitive import closure');
  for (const protectedTarget of [true]) {
    const protectedOpenTv = classifyChanges(['packages/opentv-shared/cloud-contracts.ts'], { protectedTarget });
    assert.equal(protectedOpenTv.full, true, 'Protected PR targets must enforce full gate on OpenTV-only changes');
    assert.equal(protectedOpenTv.opentvOnly, false, 'Protected PR targets must not route OpenTV-only changes to opentv_only');
    assert.equal(protectedOpenTv.opengameRuntime, true, 'Protected PR targets must retain opengameRuntime');
    assert.equal(protectedOpenTv.studioMode, 'full', 'Protected PR targets must retain full Studio suite');
  }
  assert.equal(classifyChanges(['studio/src/motion/AppSidebar.tsx']).studioMode, 'changed', 'Targeted Studio component edit uses changed Vitest mode');
  assert.equal(classifyChanges(['studio/src/i18n/design-ui.json']).studioMode, 'changed', 'Locale JSON edits keep fast changed Studio mode');
  assert.equal(classifyChanges(['studio/src/i18n/design-ui.json']).opengameRuntime, false, 'Locale JSON edits skip OpenGame runtime regression');
  assert.equal(classifyChanges(['shared/design-project.ts']).studioMode, 'full', 'High-fanout shared modules promote to sharded full Studio mode');
  assert.equal(classifyChanges(['shared/design-project.ts']).opengameRuntime, true, 'Sharded full Studio mode retains runtime-core shard');
  assert.equal(classifyChanges(['shared/tv-capabilities.ts']).studioMode, 'full', 'High-fanout shared/tv-capabilities.ts promotes to sharded full Studio mode');
  assert.equal(classifyChanges(['shared/tv-capabilities.ts']).opengameRuntime, true, 'Full Studio mode never runs unsharded inside Source checks');
  assert.equal(classifyChanges(['studio/src/i18n/I18n.tsx']).studioMode, 'full', 'Core I18n runtime edit promotes to sharded full Studio mode');
  assert.equal(classifyChanges(['studio/src/i18n/I18n.tsx']).opengameRuntime, true, 'Core I18n runtime full Studio mode retains runtime-core shard');
  assert.equal(classifyChanges(['shared/workspace-switch-guard.ts']).studioMode, 'changed', 'Small leaf shared/workspace-switch-guard.ts stays in fast changed mode');
  assert.equal(classifyChanges(['studio/vitest.config.ts']).studioMode, 'full', 'Vitest config edit forces full Studio suite');
  assert.equal(classifyChanges(['packages/design-system/tokens.css']).studioMode, 'full', 'Design system edit forces full Studio suite');
  assert.equal(classifyChanges(['packages/observability/browser.ts']).studioMode, 'full', 'Observability edit (transitively imported by Studio tests) promotes to sharded full Studio mode');
  assert.equal(classifyChanges(['packages/observability/browser.ts']).opengameRuntime, true, 'Observability full Studio mode retains runtime-core shard');
  assert.equal(classifyChanges([]).studioMode, 'full', 'Unknown diff must retain full Studio suite');
  assert.equal(classifyChanges(['packages/opendesign-studio/src/App.tsx', 'studio/src/super-agent/ConversationStream.tsx']).opengameRuntime, false, 'Cloud OpenDesign/SuperAgent Studio UI skips OpenGame runtime regression');
  assert.equal(classifyChanges(['services/opentv-api/server/cloud/pilot/quotes.ts', 'tests/cloud/tv-run-cloud.test.ts']).opengameRuntime, false, 'OpenTV cloud service + tv cloud test skips OpenGame runtime regression');
  assert.equal(classifyChanges(['studio/src/super-agent/gamePublish/GamePublishPanel.tsx']).opengameRuntime, true, 'Game publish UI retains OpenGame runtime regression');
  assert.equal(classifyChanges(['src/routes/games.ts']).opengameRuntime, true, 'OpenGame backend routes retain OpenGame runtime regression');
  assert.equal(classifyChanges(['studio/src/App.tsx']).opengameRuntime, true, 'Studio shell entrypoint retains OpenGame runtime regression');
  assert.equal(classifyChanges([]).opengameRuntime, true, 'An unknown diff must retain opengameRuntime');
  assert.equal(classifyChanges(['studio/src/motion/TvStudioPage.tsx']).gamePackage, false, 'TV Studio host page does not trigger Game contracts');
  assert.equal(classifyChanges(['studio/src/motion/game/GameStudio.tsx']).gamePackage, true, 'Game Studio page retains Game contracts');
  assert.equal(classifyChanges(['templates/games/racer/game.js', 'game-projects.ts']).full, true);
  assert.equal(classifyChanges(['studio/src/App.tsx']).dockerSmoke, false);
  assert.equal(classifyChanges(['src/routes/games.ts']).dockerSmoke, false);
  for (const file of ['deploy/Dockerfile', 'package.json', 'package-lock.json', 'server.ts', 'tests/compose-chromium-sandbox.sh', '.github/workflows/ci.yml']) {
    assert.equal(classifyChanges([file]).dockerSmoke, true, file);
  }
  assert.equal(classifyChanges([]).dockerSmoke, true, 'An unknown diff must retain dockerSmoke');
  assert.equal(classifyChanges(['templates/games/racer/cover.webp']).gameRules, false);
  assert.equal(classifyChanges(['templates/games/racer/index.html']).gameRules, true);
  for (const file of [
    'skills/openmotion-video/SKILL.md', 'skills/openmotion-video/references/shared/native.md',
    'install.md', 'docs/install.md', 'docs/npm-installation.md', 'AGENTS.md', 'CLAUDE.md',
    'docs/examples/product-launch.MOTION.md', 'examples/demo/README.md',
    'docs/readme/hero.png', 'library/templates/catalog/demo/guide.md', 'unknown.md',
  ]) assert.equal(classifyChanges(['README.md', file]).full, true, file);
  assert.equal(classifyChanges([]).full, true, 'An unknown diff must retain the full gate');
});

test('code, dependency and analysis configuration changes retain maintainability checks', () => {
  for (const file of ['server.ts', 'studio/src/App.tsx', 'scripts/runtime-assets.mjs',
    'package.json', 'package-lock.json', 'knip.json', 'studio/tsconfig.json',
    '.github/maintainability/jscpd.json', '.github/workflows/ci.yml']) {
    assert.equal(classifyChanges([file]).maintainability, true, file);
  }
  assert.equal(classifyChanges(['skills/openmotion-video/SKILL.md']).maintainability, false);
  assert.equal(classifyChanges(['docs/readme/live-product/manifest.json']).maintainability, false);
});

test('Harness compares the checked-out merge with its first parent and cancels superseded PR runs', async () => {
  const workflow = await readFile(new URL('../.github/workflows/harness.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('group: harness-pr-${{ github.event.pull_request.number }}'));
  assert.ok(workflow.includes('cancel-in-progress: true'));
  assert.ok(workflow.includes('base=$(git rev-parse HEAD^1)'));
  assert.ok(workflow.includes('npm run verify -- --ci --base "$base"'));
  assert.ok(!workflow.includes('github.event.pull_request.base.sha'));
});

test('documentation checks validate real local references and reject product inputs', async () => {
  await checkDocs(['README.md', 'README.zh-CN.md', 'docs/README.md', 'docs/README.ja.md', 'docs/README.zh-CN.md']);
  await assert.rejects(checkDocs(['install.md']), /Not a presentation document/);
});

test('Git selection covers all push commits, renames, missing history and manual runs', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'motion-ci-scope-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid' }, stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
  const commit = () => { git('add', '.'); git('commit', '-m', 'fixture'); return git('rev-parse', 'HEAD'); };
  git('init', '--initial-branch=main');
  await writeFile(path.join(dir, 'README.md'), 'Initial\n');
  const base = commit();
  await writeFile(path.join(dir, 'README.md'), 'Updated\n');
  const docs = commit();
  const script = fileURLToPath(new URL('../.github/scripts/ci-scope.mjs', import.meta.url));
  const select = async (revision, event = 'push', baseRef = '') => {
    const output = path.join(dir, '.git', 'ci-output');
    await writeFile(output, '');
    const result = JSON.parse(execFileSync(process.execPath, [script], { cwd: dir, encoding: 'utf8',
      env: { ...process.env, BASE_SHA: revision, GITHUB_EVENT_NAME: event, PR_BASE_REF: baseRef, GITHUB_BASE_REF: baseRef, GITHUB_OUTPUT: output },
    }));
    const emitted = await readFile(output, 'utf8');
    assert(emitted.includes(`full=${result.full}\n`));
    return result;
  };
  assert.equal((await select(base)).full, false);
  assert.equal((await select(base, 'workflow_dispatch')).full, true);
  assert.equal((await select('a'.repeat(40))).full, true);
  await mkdir(path.join(dir, 'skills'));
  await writeFile(path.join(dir, 'skills/SKILL.md'), 'Product guidance\n');
  commit();
  await writeFile(path.join(dir, 'README.md'), 'Another update\n');
  commit();
  assert.equal((await select(docs)).full, true, 'Earlier product changes in a push must not disappear');
  const beforeRename = git('rev-parse', 'HEAD');
  git('mv', 'skills/SKILL.md', 'README.zh-CN.md');
  commit();
  assert.equal((await select(beforeRename)).full, true, 'A rename out of product guidance includes its deletion');
  // PRs compare the actual merge result with its first parent, even if the event base is stale.
  git('checkout', '-b', 'feature');
  await writeFile(path.join(dir, 'README.md'), 'PR copy\n');
  commit();
  git('checkout', 'main');
  git('merge', '--no-ff', 'feature', '-m', 'merge fixture');
  assert.equal((await select(base, 'pull_request')).full, false);
  const beforeInstructions = git('rev-parse', 'HEAD');
  await writeFile(path.join(dir, 'README.md'), 'PR copy\n```sh\nnpm ci\n```\n');
  commit();
  const instructionsScope = await select(beforeInstructions);
  assert.equal(instructionsScope.full, true, 'README command changes keep the full gate');
  assert.equal(instructionsScope.gamePackage, true, 'README command promotion enables gamePackage');
  assert.equal(instructionsScope.windowsShim, true, 'README command promotion enables windowsShim');
  // Protected PR branches (main, cloud/main, pilot/mfe) must force full gate even for OpenTV-only changes.
  git('checkout', '-b', 'opentv-pr');
  await mkdir(path.join(dir, 'packages/opentv-shared'), { recursive: true });
  await writeFile(path.join(dir, 'packages/opentv-shared/cloud-contracts.ts'), 'export const v = 1;\n');
  commit();
  git('checkout', 'main');
  git('merge', '--no-ff', 'opentv-pr', '-m', 'merge opentv-pr');
  const integrationOpenTv = await select(base, 'pull_request', 'cloud/opendesign');
  assert.equal(integrationOpenTv.opentvOnly, true, 'Integration PR keeps fast opentvOnly scope');
  assert.equal(integrationOpenTv.full, false);
  for (const protectedRef of ['main', 'cloud/main', 'pilot/mfe']) {
    const protectedOpenTv = await select(base, 'pull_request', protectedRef);
    assert.equal(protectedOpenTv.full, true, `${protectedRef} PR must force full scope on OpenTV-only changes`);
    assert.equal(protectedOpenTv.opentvOnly, false, `${protectedRef} PR must disable opentvOnly`);
    assert.equal(protectedOpenTv.opengameRuntime, true, `${protectedRef} PR must enforce opengameRuntime`);
    assert.equal(protectedOpenTv.studioMode, 'full', `${protectedRef} PR must enforce full Studio suite`);
  }
});

const ciPath = new URL('../.github/workflows/ci.yml', import.meta.url);
const jobBody = (ci, job) => ci.split(`  ${job}:\n`)[1].split(/\n  [\w-]+:\n/)[0];
const stepBody = (job, name) => job.split(`      - name: ${name}\n`)[1].split('      - name:')[0];

test('daily SDK access requires a same-repository PR and active QA protection', async t => {
  const policy = jobBody(await readFile(ciPath, 'utf8'), 'policy');
  const step = stepBody(policy, 'Verify protected daily SDK target');
  assert(policy.includes('daily_sdk: ${{ steps.daily.outputs.trusted }}'));
  assert(policy.indexOf('id: daily') < policy.indexOf('uses: actions/checkout'));
  assert(step.includes("if: github.event_name == 'pull_request' && github.repository == 'nexu-io/opengame' && github.event.pull_request.head.repo.full_name == github.repository && startsWith(github.base_ref, 'daily/')"));
  const dir = await mkdtemp(path.join(tmpdir(), 'daily-sdk-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const rules = [
    { type: 'update', ruleset_id: 29571411 },
    { type: 'pull_request', ruleset_id: 29571432 },
    { type: 'required_status_checks', ruleset_id: 29571432, parameters: { required_status_checks: [{ context: 'standalone' }] } },
  ];
  const verify = async (ref, response) => {
    const output = path.join(dir, 'output');
    await writeFile(output, '');
    const mock = 'gh() { [[ "$*" == "api repos/nexu-io/opengame/rules/branches/daily%2F261216" ]] || exit 2; echo "$RULES"; }';
    const result = spawnSync('bash', ['-c', mock + '\n' + step.split('        run: |\n')[1]], {
      env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, GITHUB_BASE_REF: ref, RULES: JSON.stringify(response) },
    });
    return [result.status, await readFile(output, 'utf8')];
  };
  assert.deepEqual(await verify('daily/261216', rules), [0, 'trusted=true\n']);
  for (const ref of ['daily/26121', 'daily/2612167', 'daily/261216/extra', 'daily/------', 'other/261216']) {
    assert.deepEqual(await verify(ref, rules), [0, '']);
  }
  for (const invalid of [[], ...rules.map(r => rules.filter(x => x !== r)), [...rules, { ruleset_id: 29571429 }], { message: 'Forbidden' }]) {
    const [status, output] = await verify('daily/261216', invalid);
    assert.notEqual(status, 0);
    assert.equal(output, '');
  }
});

test('Harness verifies pull requests into main and pilot/mfe', async () => {
  const harness = await readFile(new URL('harness.yml', ciPath), 'utf8');
  assert(harness.includes('types: [opened, synchronize, reopened, ready_for_review]'));
  assert.match(jobBody(harness, 'harness-gates'), /^    if: github\.event\.pull_request\.draft != true$/m);
  assert.match(jobBody(harness, 'harness-gates'), /^    runs-on: ubuntu-24\.04$/m);
  const ignored = [...harness.matchAll(/^      - '([^']+)'$/gm)].map(match => match[1]);
  assert(harness.includes('    paths-ignore:'));
  assert.deepEqual(ignored, [
    'README.md', 'README.zh-CN.md', 'README.REVERSE-ENGINEERING.md',
    'docs/README.md', 'docs/README.zh-CN.md', 'docs/README.ja.md', 'templates/games/**/cover.webp',
  ]);
  assert.match(harness, /^on:\n  pull_request:\n    branches: \[main, pilot\/mfe\]$/m);
});

test('Windows installs only the locked public connector for forks and integration targets', async () => {
  const workflow = await readFile(new URL('connector-windows.yml', ciPath), 'utf8');
  assert.doesNotMatch(workflow, /\benvironment\s*:|\bsecrets\b/);
  const steps = jobBody(workflow, 'connector').split(/^      - /m);
  const installs = steps.filter(step => step.includes('cloud-npm-ci.sh') || step.includes('npm install --prefix'));
  assert.equal(installs.length, 2);
  const [privateInstall, publicInstall] = installs;
  const head = 'github.event.pull_request.head.repo.full_name';
  const targets = ['main', 'cloud/main', 'pilot/mfe', 'feat/site-merge-1222', 'cloud/opendesign'];
  const privateGuard = [`${head} == github.repository`, ...targets.map(ref => `github.base_ref != '${ref}'`)].join(' && ');
  const publicGuard = [`${head} != github.repository`, ...targets.map(ref => `github.base_ref == '${ref}'`)].join(' || ');
  const guard = step => step.match(/^ *if: (.+)$/m)?.[1];
  assert.equal(guard(privateInstall), privateGuard);
  assert.match(jobCommands(privateInstall), /^sh scripts\/cloud-npm-ci\.sh --include=optional$/m);
  assert.equal(guard(publicInstall), publicGuard);
  assert.ok(publicInstall.includes("require('./package-lock.json').packages['node_modules/@powerformer/vela-cli'].version"));
  assert.ok(jobCommands(publicInstall).includes('"@powerformer/vela-cli@$version"'));
  assert.doesNotMatch(publicInstall, /OPENGAME_NPM_REGISTRY/);
});

test('CI uses the locked Studio and Game installs for the Game contract tests', async () => {
  const ci = await readFile(ciPath, 'utf8');
  assert.ok(ci.includes('\n  game:\n'), 'Missing Game package CI job');
  const game = jobBody(ci, 'game');
  assert.equal(classifyChanges(['packages/game/src/App.tsx']).full, true);
  assert.equal(classifyChanges(['packages/game/src/App.tsx']).gamePackage, true);
  assert.equal(classifyChanges(['packages/game/src/App.tsx']).windowsShim, false);
  assert.equal(classifyChanges(['src/routes/games.ts']).gamePackage, false);
  assert.equal(classifyChanges(['src/routes/games.ts']).windowsShim, false);
  assert.equal(classifyChanges(['gateway/agent-discovery.ts']).windowsShim, true);
  assert.equal(classifyChanges(['gateway/agent-discovery.ts']).gamePackage, false);
  assert.equal(classifyChanges(['shared/local-agents.ts']).windowsShim, true);
  assert.equal(classifyChanges(['tests/agent-cmd-shim.test.ts']).windowsShim, true);
  assert.equal(classifyChanges(['tracking/tool-field-enums.ts']).windowsShim, true, 'Transitive runtime import of agent-cmd-shim retains Windows shim check');
  assert.equal(classifyChanges(['shared/agent-quota.ts']).windowsShim, true, 'Transitive shared runtime import of agent-cmd-shim retains Windows shim check');
  assert.equal(classifyChanges(['gateway/cloud/pilot/models.ts']).windowsShim, false, 'Cloud pilot gateway files do not need Windows cmd-shim runner');
  assert.equal(classifyChanges(['shared/tv-studio-host.ts']).windowsShim, false, 'Unrelated shared files do not need Windows cmd-shim runner');
  assert.equal(classifyChanges(['tracking/device.ts']).windowsShim, false, 'Unrelated tracking files do not need Windows cmd-shim runner');
  assert.equal(classifyChanges(['.github/CODEOWNERS']).full, false);
  // Enforce that windowsShimPath covers the full transitive runtime import closure of tests/agent-cmd-shim.test.ts.
  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  const visited = new Set();
  const walkRuntimeImports = async rel => {
    const normalized = rel.replaceAll('\\', '/');
    if (visited.has(normalized)) return;
    const abs = path.join(repoRoot, normalized);
    if (!existsSync(abs) || !statSync(abs).isFile()) return;
    visited.add(normalized);
    const raw = await readFile(abs, 'utf8');
    const stripped = normalized.endsWith('.ts') ? stripTypeScriptTypes(raw) : raw;
    for (const match of stripped.matchAll(/(?:from|import)\s*['"](\.[^'"]+)['"]/g)) {
      const base = path.posix.normalize(path.posix.join(path.posix.dirname(normalized), match[1]));
      for (const ext of ['', '.ts', '.mts', '.js', '.mjs', '/index.ts']) {
        const cand = base + ext;
        const candAbs = path.join(repoRoot, cand);
        if (existsSync(candAbs) && statSync(candAbs).isFile()) {
          await walkRuntimeImports(cand);
          break;
        }
      }
    }
  };
  await walkRuntimeImports('tests/agent-cmd-shim.test.ts');
  const uncovered = [...visited].sort().filter(file => !classifyChanges([file]).windowsShim);
  assert.deepEqual(uncovered, [], 'Every transitive runtime import of tests/agent-cmd-shim.test.ts must trigger windowsShim');
  assert.match(game, /^    needs: policy$/m);
  assert.ok(game.includes("\n    if: needs.policy.outputs.full == 'true' && (needs.policy.outputs.game_package == 'true' || (github.event_name == 'pull_request' && github.base_ref == 'pilot/mfe'))\n"));
  assert.match(game, /^    runs-on: ubuntu-24\.04$/m);
  assert.ok(game.includes("node-version: '26.11.1'") && game.includes('persist-credentials: false'));
  assert.doesNotMatch(game, /secrets\./);
  assert(game.includes("github.base_ref == 'pilot/mfe' && 12 || 5"));
  assert(game.includes("PR_BUDGET_SECONDS: '600'"));
  assert(stepBody(game, 'Install locked Game dependencies and verify the package').includes('timeout-minutes: 5'));
  assert.match(game, /environment: \*ci-environment[\s\S]*- \*warp-tarballs[\s\S]*env: \*ci-install-env\n        run: \*ci-install\n      - name: Studio regression on the shared install[\s\S]*- name: Install locked Game dependencies/);
  assert.match(jobCommands(game), /^npm ci --prefix packages\/game\nnpm run test:game\nnpm run build:game:hosted\nnode --test packages\/game\/hosted\.test\.mjs$/m);
});

test('drafts run the tracked source scan and ready events replay the normal PR checks', async () => {
  for (const file of ['ci', 'connector-windows', 'device-identity-check']) {
    const workflow = await readFile(new URL(`../.github/workflows/${file}.yml`, import.meta.url), 'utf8');
    const events = 'opened, synchronize, reopened, ready_for_review' + (file === 'ci' ? ', edited' : '');
    assert(workflow.includes('pull_request:\n    types: [' + events + ']'));
    assert(workflow.includes('github.event.pull_request.number'));
    if (file === 'connector-windows') {
      assert(workflow.includes('cancel-in-progress: true'));
    } else {
      assert(workflow.includes('github.event.pull_request.number || github.run_id'));
      assert(workflow.includes("cancel-in-progress: ${{ github.event_name == 'pull_request' }}"));
    }
    const firstJob = { ci: 'policy', 'connector-windows': 'connector', 'device-identity-check': 'native' }[file];
    assert.match(jobBody(workflow, firstJob), /^    if: github\.event\.pull_request\.draft != true$/m);
  }
  const ci = await readFile(ciPath, 'utf8');
  const gate = jobBody(ci, 'standalone');
  for (const [name, anchor] of [['Install scanner', 'install-scanner'], ['Scan tracked source without publication credentials', 'scan-source']]) {
    const step = stepBody(gate, name);
    assert(step.includes('if: github.event.pull_request.draft == true'));
    assert(step.includes(`run: *${anchor}`));
    assert(stepBody(jobBody(ci, 'policy'), name).includes(`run: &${anchor} node .github/scripts/motion-scan.mjs`));
  }
  for (const name of ['Require every validation lane', 'Checkout CI timing and policy files',
    'Report workflow timing and warn on PR budget overruns']) {
    assert(stepBody(gate, name).includes('github.event.pull_request.draft != true'));
  }
  const sdkFetch = stepBody(gate, 'Fetch main base and PR commits for internal SDK check');
  const condition = step => step.match(/^        if: (.+)$/m)?.[1];
  const nonDraft = 'github.event.pull_request.draft != true';
  assert.equal(condition(sdkFetch), `${nonDraft} && github.event_name == 'pull_request' && github.event.pull_request.base.ref == 'main'`);
  assert.match(sdkFetch, /^        shell: bash$/m);
  assert.equal(condition(stepBody(gate, 'Check internal SDK policy')), nonDraft);
});

test('daily routing uses full history and read-only access, with staged enforcement on main', async () => {
  const policy = jobBody(await readFile(ciPath, 'utf8'), 'policy');
  const select = stepBody(policy, 'Select daily history checks');
  assert.match(policy, /permissions:\n      contents: read\n      pull-requests: read\n/);
  assert(select.includes("github.event_name == 'pull_request' && github.repository == 'nexu-io/opengame'"));
  assert(select.includes("startsWith(github.base_ref, 'daily/') ||"));
  assert(select.includes("github.base_ref == 'main' && (startsWith(github.head_ref, 'daily/') ||"));
  assert(select.includes("vars.OPENGAME_DAILY_ROUTING == 'enforce'"));
  assert(policy.indexOf('id: routing') < policy.indexOf('uses: actions/checkout'));
  const verify = stepBody(policy, 'Verify daily intake or release history');
  assert(verify.includes("if: steps.routing.outputs.enabled == 'true'"));
  assert(verify.includes('run: node .github/scripts/daily-policy.mjs "$GITHUB_EVENT_PATH" "$GITHUB_STEP_SUMMARY"'));
  assert(policy.includes('tests/daily-policy.test.mjs'));
});

test('CI computes scope once without credentials and gates each full job before environment selection', async () => {
  const ci = await readFile(ciPath, 'utf8');
  const policy = jobBody(ci, 'policy');
  assert.equal(ci.match(/run: node \.github\/scripts\/ci-scope\.mjs$/gm)?.length, 1);
  assert(policy.includes('run: node .github/scripts/ci-scope.mjs\n'));
  assert(policy.includes('full: ${{ steps.scope.outputs.full }}'));
  assert(policy.includes('fetch-depth: 0') && policy.includes('persist-credentials: false'));
  assert(policy.includes("fetch-depth: ${{ github.event_name == 'pull_request' && steps.routing.outputs.enabled != 'true' && 5 || 0 }}"));
  assert(policy.includes("if: steps.history.outputs.missing == 'true'"));
  assert.doesNotMatch(policy, /^    needs:|environment:|secrets\.|warp-tarballs|ci-install|Install locked dependencies/m);

  const validation = stepBody(policy, 'Validate scope outputs');
  assert(validation.includes('FULL: ${{ steps.scope.outputs.full }}'));
  assert(validation.includes('OPENTV_ONLY: ${{ steps.scope.outputs.opentvOnly }}'));
  assert(validation.includes('OPENGAME_RUNTIME: ${{ steps.scope.outputs.opengameRuntime }}'));
  assert(validation.includes('CLOUD_API_CHECKS: ${{ steps.scope.outputs.cloudApiChecks }}'));
  assert(validation.includes('STUDIO_MODE: ${{ steps.scope.outputs.studioMode }}'));
  assert(validation.includes('DOCUMENTS: ${{ steps.scope.outputs.documents }}'));
  assert(validation.includes('GAME_PACKAGE: ${{ steps.scope.outputs.gamePackage }}'));
  assert(validation.includes('WINDOWS_SHIM: ${{ steps.scope.outputs.windowsShim }}'));
  const validate = (full, documents, gamePackage = full, windowsShim = full, opentvOnly = 'false', opengameRuntime = full, cloudApiChecks = 'false', studioMode = full === 'true' ? 'full' : 'none') => spawnSync(process.execPath, ['-e', validation.split('        run: |\n')[1]], {
    env: { FULL: full, OPENTV_ONLY: opentvOnly, OPENGAME_RUNTIME: opengameRuntime, CLOUD_API_CHECKS: cloudApiChecks, STUDIO_MODE: studioMode, DOCUMENTS: documents, GAME_PACKAGE: gamePackage, WINDOWS_SHIM: windowsShim }, encoding: 'utf8',
  }).status;
  assert.equal(validate('true', '[]', 'true', 'false', 'false', 'true', 'false', 'changed'), 0);
  assert.equal(validate('true', '[]', 'false', 'false', 'false', 'false', 'true', 'none'), 0);
  assert.equal(validate('false', '["README.md"]', 'false', 'false', 'false', 'false', 'false', 'none'), 0);
  assert.equal(validate('false', '[]', 'false', 'false', 'true', 'false', 'false', 'none'), 0);
  for (const [full, docs, gp, ws, otv, ogr, cac, sm] of [
    ['', '[]', 'false', 'false', 'false', 'false', 'false', 'none'], ['TRUE', '[]', 'false', 'false', 'false', 'false', 'false', 'none'], ['invalid', '[]', 'false', 'false', 'false', 'false', 'false', 'none'],
    ['false', '', 'false', 'false', 'false', 'false', 'false', 'none'], ['true', 'null', 'true', 'true', 'false', 'true', 'false', 'full'], ['false', '[123]', 'false', 'false', 'false', 'false', 'false', 'none'],
    ['true', '[]', '', 'false', 'false', 'true', 'false', 'full'], ['true', '[]', 'true', 'invalid', 'false', 'true', 'false', 'full'],
    ['true', '[]', 'false', 'false', 'true', 'false', 'false', 'none'], ['false', '[]', 'false', 'false', 'invalid', 'false', 'false', 'none'],
    ['true', '[]', 'false', 'false', 'false', 'invalid', 'false', 'full'],
    ['true', '[]', 'false', 'false', 'false', 'false', 'invalid', 'none'],
    ['true', '[]', 'false', 'false', 'false', 'false', 'false', 'partial'],
  ]) {
    assert.equal(validate(full, docs, gp, ws, otv, ogr, cac, sm), 1, `${full}, ${docs}, ${gp}, ${ws}, ${otv}, ${ogr}, ${cac}, ${sm}`);
  }

  for (const job of ['checks', 'game', 'platform-reliability', 'studio', 'distribution']) {
    const lane = jobBody(ci, job);
    assert.match(lane, /^    needs: policy$/m, job);
    const platform = ['platform-reliability', 'studio'].includes(job) ? "github.event_name != 'pull_request' && " : '';
    const suffix = job === 'checks'
      ? " || needs.policy.outputs.game_rules == 'true'"
      : job === 'game'
        ? " && (needs.policy.outputs.game_package == 'true' || (github.event_name == 'pull_request' && github.base_ref == 'pilot/mfe'))"
        : job === 'distribution'
          ? " && (needs.policy.outputs.opengame_runtime == 'true' || github.event_name != 'pull_request' || github.base_ref == 'main' || github.base_ref == 'cloud/main' || github.base_ref == 'pilot/mfe')"
          : '';
    assert(lane.includes(`\n    if: ${platform}needs.policy.outputs.full == 'true'${suffix}\n`), job);
    assert(!lane.includes('steps.scope.'), job);
  }
  const checks = jobBody(ci, 'checks');
  const installEnv = checks.split('env: &ci-install-env\n')[1].split('        run: &ci-install')[0];
  assert.deepEqual(installEnv.match(/OPENGAME_NPM_REGISTRY: .+/g), [
    "OPENGAME_NPM_REGISTRY: ${{ (github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository) && vars.OPENGAME_NPM_REGISTRY || '' }}",
  ]);
  const trusted = "(github.event_name == 'push' && (github.ref == 'refs/heads/main' || github.ref == 'refs/heads/cloud/main')) || (github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository)";
  assert(checks.includes(`environment: &ci-environment\n      name: \${{ (${trusted}) && 'opengame-ci-npm' || 'opengame-ci-public' }}\n      deployment: false\n`));
  assert(checks.includes(`id: warp\n        if: ${trusted}\n`));
  // The environment and fetch step share the same condition on ready and synchronize.
  const access = new Script(trusted);
  const repository = 'nexu-io/opengame';
  const needs = { policy: { outputs: { daily_sdk: '' } } };
  for (const action of ['ready_for_review', 'synchronize']) {
    for (const full_name of [repository, 'contributor/fork']) {
      const pull_request = { base: { ref: 'pilot/mfe' }, head: { ref: 'topic', repo: { full_name } }, draft: false };
      const github = { repository, event_name: 'pull_request', event: { action, pull_request } };
      assert.equal(access.runInNewContext({ github, needs }), full_name === repository);
    }
  }
  // Every same-repository PR base is eligible, while forks never qualify.
  for (const [base, head] of [
    ['main', 'topic'],
    ['feat/opendesign-2-0-strategy', 'topic'],
    ['pilot/mfe', 'topic'],
    ['feat/site-merge-1222', 'topic'],
    ['topic-under-review', 'feat/site-merge-mount-api-prefix'],
    ['unlisted-target', 'topic'],
  ]) {
    for (const full_name of [repository, 'contributor/fork']) {
      const pull_request = { base: { ref: base }, head: { ref: head, repo: { full_name } }, draft: false };
      const github = { repository, event_name: 'pull_request', event: { action: 'synchronize', pull_request } };
      assert.equal(access.runInNewContext({ github, needs }), full_name === repository, `${base} <- ${head} (${full_name})`);
    }
  }
  assert.equal(access.runInNewContext({ github: { event_name: 'push', ref: 'refs/heads/cloud/opendesign' }, needs }), false);
  for (const job of ['game', 'cloud', 'cloud-unit', 'platform-reliability', 'studio', 'distribution']) {
    const lane = jobBody(ci, job);
    assert(lane.includes('environment: *ci-environment') && lane.includes('- *warp-tarballs'), job);
  }
  const cloud = jobBody(ci, 'cloud');
  assert.match(cloud, /^    needs: policy$/m);
  assert(cloud.includes('postgres:16-alpine'));
  assert(cloud.includes('npm run db:migrate'));
  assert(cloud.includes('npm run test:cloud'));
  const cloudUnit = jobBody(ci, 'cloud-unit');
  assert.match(cloudUnit, /^    needs: policy$/m);
  assert.match(cloudUnit, /^    if: needs.policy.outputs.full == 'true' && github.event_name == 'push' && /m);
  const unitStep = stepBody(cloud, 'Run cloud unit and pilot regressions');
  assert(unitStep.includes("if: github.event_name == 'pull_request'"));
  assert(unitStep.includes('run: &cloud-unit-tests |'));
  assert(unitStep.includes('tests/cloud-pilot-send.test.ts'));
  assert(stepBody(cloudUnit, 'Run cloud unit and pilot regressions').includes('run: *cloud-unit-tests'));
  assert(!cloudUnit.includes('postgres:16-alpine'), 'cloud-unit must not start a PostgreSQL service container');
  assert(!cloudUnit.includes('npm run build:studio'), 'cloud-unit must not run Studio build');
  assert(!cloudUnit.includes('apt-get'), 'cloud-unit must not install apt packages');
  assert(!cloudUnit.includes('tests/cloud/'), 'cloud-unit must not duplicate tests/cloud/*.test.ts already run by npm run test:cloud');
});

test('OpenGame CI covers source and runtime regressions independently of OpenMotion releases', async () => {
  const ci = await readFile(ciPath, 'utf8');
  const policy = jobBody(ci, 'policy');
  const checks = jobBody(ci, 'checks');
  const studio = jobBody(ci, 'studio');
  const distribution = jobBody(ci, 'distribution');
  const motionRelease = await readFile(new URL('../.github/workflows/motion-release-checks.yml', import.meta.url), 'utf8');
  const dshIntegration = await readFile(new URL('../.github/workflows/dsh-integration.yml', import.meta.url), 'utf8');
  assert(jobBody(motionRelease, 'controls').includes("if: github.repository == 'nexu-io/openmotion'"));
  assert(jobBody(dshIntegration, 'plugin').includes("if: github.repository == 'nexu-io/openmotion'"));
  assert(!ci.includes('\n  maintainability:\n'), 'Advisory maintainability job should not consume a PR runner');
  assert(!ci.includes('\n  distribution-browser:\n'), 'Workspace browser regression shares setup with distribution');
  assert(!ci.includes('\n  template-library:\n'), 'Template policy checks share the policy runner');
  for (const name of ['Check the final merge tree and media policy', 'Install scanner',
    'Scan tracked source without publication credentials', 'Check template publication and source scanning']) {
    assert(!stepBody(policy, name).includes('        if:'), name);
  }
  assert(!policy.includes('lfs pull') && !checks.includes('lfs pull'), 'Source checks must not download LFS media');
  const mediaStep = stepBody(distribution, 'Download regression media and install rendering test tools');
  assert(mediaStep.includes('wait "$media_pid" || status=1'));
  assert(mediaStep.includes('wait "$tools_pid" || status=1'));
  assert(mediaStep.includes('exit "$status"'));
  assert(!mediaStep.includes('templates/games'), 'Runtime CI must not pull all on-demand game template LFS assets');
  assert(mediaStep.includes('--include="docs/readme/**,library/**,examples/**"'), 'LFS pull must stay aligned with the cached media-key trees');
  for (const command of ['scripts/package-npm.mjs', 'scripts/test-package.mjs', 'tests/npm-package.test.ts',
    'tests/packaged-game-download.mjs', 'tests/npm-installer.test.ts', 'tests/install-guide.test.ts', 'tests/stable-release.test.mjs']) {
    assert(!runCommands(ci).includes(command), `OpenGame CI must not validate the OpenMotion installer: ${command}`);
  }
  assert(policy.includes("studio_mode: ${{ (github.event_name != 'pull_request' || github.base_ref == 'main' || github.base_ref == 'cloud/main' || github.base_ref == 'pilot/mfe') && (steps.scope.outputs.full == 'true' && 'full' || 'none') || steps.scope.outputs.studioMode }}"));
  assert(policy.includes("studio_shards: ${{ (github.base_ref == 'main' || github.base_ref == 'cloud/main' || github.base_ref == 'pilot/mfe') && '3' || ((steps.scope.outputs.opengameRuntime == 'true' && steps.scope.outputs.studioMode == 'full') && '2' || '1') }}"));
  for (const [lane, shard, scope] of [
    [checks, 1, " && needs.policy.outputs.full == 'true'"],
    [distribution, 2, " && matrix.suite == 'runtime-core' && needs.policy.outputs.studio_mode == 'full'"],
    [jobBody(ci, 'cloud'), 3, ''],
    [jobBody(ci, 'game'), 3, " && github.base_ref == 'pilot/mfe'"],
  ]) {
    const shared = stepBody(lane, 'Studio regression on the shared install');
    assert(shared.includes(`if: github.event_name == 'pull_request'${scope}\n`));
    assert(shared.includes(`npm run test:studio -- --maxWorkers="\${STUDIO_MAX_WORKERS:-3}" --shard=${shard}/\${{ needs.policy.outputs.studio_shards }}`));
    assert(lane.indexOf('Install locked dependencies') < lane.indexOf('Studio regression on the shared install'));
  }
  assert(stepBody(checks, 'Studio regression on the shared install').includes('node .github/scripts/run-changed-studio-tests.mjs --base "$(git rev-parse HEAD^1 2>/dev/null || true)"'));
  const fastCloudStep = stepBody(checks, 'Check cloud read ownership and TV kernel (fast integration path)');
  assert(fastCloudStep.includes("if: github.event_name == 'pull_request' && needs.policy.outputs.cloud_api_checks == 'true' && needs.policy.outputs.opengame_runtime == 'false'"));
  assert(fastCloudStep.includes('tests/cloud/api-integration.test.ts'));
  assert(fastCloudStep.includes('tests/cloud/tv-studio-kernel.test.ts'));
  for (const job of ['policy', 'checks', 'opentv', 'distribution', 'cloud', 'cloud-unit', 'studio']) {
    assert.match(jobBody(ci, job), /^    runs-on: ubuntu-24\.04$/m, `${job} must use GitHub-hosted Ubuntu for all events including forks`);
  }
  assert.match(checks, /^          STUDIO_MAX_WORKERS: '3'$/m);
  assert.match(distribution, /^      NODE_TEST_CONCURRENCY: '4'$/m);

  const windowsShimJob = jobBody(ci, 'windows-shim');
  assert.match(windowsShimJob, /^    needs: policy$/m);
  assert(windowsShimJob.includes("\n    if: needs.policy.outputs.windows_shim == 'true'\n"));
  assert.match(windowsShimJob, /^    runs-on: windows-2025$/m);
  assert(windowsShimJob.includes('timeout-minutes: 7'));
  assert(windowsShimJob.includes("PR_BUDGET_SECONDS: '300'"));
  assert.doesNotMatch(windowsShimJob, /environment:|secrets\.|warp-tarballs/);
  const shim = stepBody(windowsShimJob, 'Check real batch argument handling and shim resolution');
  assert(shim.includes('node --experimental-strip-types --test tests/agent-cmd-shim.test.ts'));

  const gate = jobBody(ci, 'standalone');
  assert.match(gate, /^    runs-on: ubuntu-24\.04$/m);
  assert(!gate.includes('windows-2025'), 'standalone gate must stay on fast Linux while windows-shim runs in parallel');
  const smoke = stepBody(checks, 'Studio regression on the shared install');
  assert(stepBody(checks, 'Build standalone Chromium test image').includes('id: image'));
  assert(smoke.includes('"${{ steps.image.outcome }}" == success'));
  assert(smoke.includes('timeout 6m bash tests/compose-chromium-sandbox.sh &'));
  assert(smoke.includes('wait "$smoke_pid" || status=1'));
  assert(smoke.includes('exit "$status"'));
  assert(stepBody(checks, 'Verify sandboxed Chromium in Docker Compose').includes("if: github.event_name != 'pull_request' && needs.policy.outputs.full == 'true'"));
  const docs = stepBody(policy, 'Check presentation documentation');
  assert(docs.includes("if: steps.scope.outputs.full == 'false' && steps.scope.outputs.documents != '[]'"));
  assert(docs.includes('ci-scope.mjs --check-docs'));
  assert(stepBody(policy, 'Check the final merge tree and media policy').includes('tests/ci-scope.test.mjs'));
  const sourceStep = stepBody(checks, 'Check source and Studio types');
  assert(sourceStep.includes('npm run check'));
  assert(sourceStep.includes('npm run design:test'));
  assert(sourceStep.includes('npm run typecheck:studio'));
  assert(sourceStep.includes('npm run typecheck:backend'));
  assert(!distribution.includes('npm run typecheck:backend'));
  assert(stepBody(distribution, 'OpenGame runtime regression').includes('tests/inline-video.test.ts'));
  assert(stepBody(distribution, 'Validate two-round inline rendering').includes('tests/inline-video-runtime.test.ts'));
  assert(!distribution.includes('npm run design:test'));
  for (const [suite, names] of Object.entries({
    runtime: ['Related template preview browser regression', 'Repository template runtime regression',
      'Workspace, wrapper and session regression', 'Built-in template playback and export regression'],
    transcript: ['Transcript workflow browser regression', 'Brand Kit capture, package and showcase regression'],
    export: ['Video review comments and annotation regression', 'Platform export Studio and MCP end-to-end regression'],
  })) {
    for (const name of names) assert(stepBody(distribution, name).includes(`if: matrix.suite == '${suite}'`), name);
  }
  const regressionBuild = stepBody(distribution, 'Build regression inputs');
  assert(regressionBuild.includes('npm run build:studio') && regressionBuild.includes('npm run build:tracking'));
  assert(stepBody(distribution, 'Validate tracking').includes('tests/design-system.test.ts'));
  const matrix = distribution.match(/suite: \$\{\{ fromJSON\(github\.event_name == 'pull_request' && '([^']+)' \|\| '([^']+)'\) \}\}/);
  const prSuites = JSON.parse(matrix[1]);
  const fullSuites = JSON.parse(matrix[2]);
  assert.deepEqual(prSuites, ['runtime', 'runtime-core']);
  assert.deepEqual(fullSuites, ['runtime', 'rendering', 'transcript', 'export']);
  const suites = new Set([...prSuites, ...fullSuites]);
  for (const [, suite] of distribution.matchAll(/matrix\.suite == '([\w-]+)'/g)) assert(suites.has(suite), `Unknown suite: ${suite}`);
  assert(stepBody(distribution, 'OpenGame runtime regression').includes(
    "if: matrix.suite == 'runtime-core' || (github.event_name != 'pull_request' && matrix.suite == 'runtime')",
  ));
  assert(distribution.includes('fail-fast: false'));
  assert(stepBody(distribution, 'Super Agent regression').includes("matrix.suite == 'runtime'"));
  assert(stepBody(distribution, 'Workspace, wrapper and session regression').includes("matrix.suite == 'runtime'"));
  assert(studio.includes('shard: [1, 2]'));
  assert(studio.includes('fail-fast: false'));
  const studioStep = stepBody(studio, 'Studio regression');
  assert(studioStep.includes('npm run test:studio -- --maxWorkers="${STUDIO_MAX_WORKERS:-3}" --shard=${{ matrix.shard }}/2'));
  assert(!studio.includes('lfs pull'));
  assert(!studio.includes('apt-get'));
  // Leave time for the advisory summary before the hard job timeout.
  assert(policy.includes('timeout-minutes: 7'));
  assert(policy.includes("PR_BUDGET_SECONDS: '300'"));
  assert(policy.includes('node .github/scripts/ci-timing.mjs'));
  for (const job of ['checks', 'studio', 'distribution', 'cloud', 'cloud-unit']) {
    const lane = jobBody(ci, job);
    if (job === 'checks') {
      assert.match(lane, /^    timeout-minutes: 15$/m);
    } else {
      const cap = job === 'distribution' ? 20 : 12;
      assert(lane.includes("timeout-minutes: ${{ github.event_name == 'pull_request' && " + cap + " || "), `${job} missing ${cap}m PR timeout safety cap`);
    }
    assert(lane.includes("PR_BUDGET_SECONDS: '600'"), `${job} missing 600s PR budget`);
    assert(lane.includes('node .github/scripts/ci-timing.mjs'), `${job} missing ci-timing budget check`);
  }
  assert(!checks.includes('fetch-depth: 0'), 'checks only compares HEAD^1 and HEAD^2');
  assert(!studio.includes('docker build'), 'studio regression must not build docker images');
  assert(!jobBody(ci, 'cloud').includes('docker build'), 'cloud backend job must not build docker images');
  assert(!jobBody(ci, 'cloud-unit').includes('docker build'), 'cloud-unit job must not build docker images');
  assert(!distribution.includes('docker build'), 'distribution runtime keeps docker smoke in checks');
});

test('CI timing flags pull_request jobs over 10 minutes and stays informational on push', () => {
  const within = evaluateBudget({ jobLabel: 'Studio regression (1/2)', eventName: 'pull_request', runnerOs: 'Linux', startEpochSeconds: 1000, nowEpochSeconds: 1600, prBudgetSeconds: 600 });
  assert.equal(within.exceeded, false);
  assert.equal(within.elapsedSeconds, 600);
  assert(within.summaryLine.includes('within budget'));

  const exceeded = evaluateBudget({ jobLabel: 'OpenGame regression (runtime)', eventName: 'pull_request', runnerOs: 'Linux', startEpochSeconds: 1000, nowEpochSeconds: 1601, prBudgetSeconds: 600 });
  assert.equal(exceeded.exceeded, true);
  assert.equal(exceeded.elapsedSeconds, 601);
  assert(exceeded.summaryLine.includes('EXCEEDED'));

  const pushSlow = evaluateBudget({ jobLabel: 'OpenGame regression (runtime)', eventName: 'push', runnerOs: 'Linux', startEpochSeconds: 1000, nowEpochSeconds: 2500, prBudgetSeconds: 600 });
  assert.equal(pushSlow.exceeded, false);
  assert(pushSlow.summaryLine.includes('informational'));

  const missing = evaluateBudget({ jobLabel: 'Source checks', eventName: 'pull_request', startEpochSeconds: '' });
  assert.equal(missing.skipped, true);
  assert.equal(missing.exceeded, false);
});

test('timing CLI annotates slow PRs without failing jobs or standalone', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'ci-timing-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const summary = path.join(directory, 'summary.md');
  const timing = fileURLToPath(new URL('../.github/scripts/ci-timing.mjs', import.meta.url));
  const run = (args, env) => {
    const result = spawnSync(process.execPath, args, {
      encoding: 'utf8',
      env: { GITHUB_EVENT_NAME: 'pull_request', GITHUB_STEP_SUMMARY: summary, ...env },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stderr, /::error::/);
    return result.stderr;
  };

  for (const [label, budget] of [['Source policy checks', 300], ['Source checks', 600]]) {
    const warnings = run([timing], {
      JOB_LABEL: label,
      JOB_START_EPOCH: String(Math.floor(Date.now() / 1000) - budget - 1),
      PR_BUDGET_SECONDS: String(budget),
    });
    assert(warnings.includes(`::warning::PR CI budget exceeded for "${label}"`));
  }

  const fixture = path.join(directory, 'jobs.mjs');
  const jobs = [105, 571, 550, 550, 550, 550].map((seconds, i) => ({
    name: i === 0 ? 'Source policy checks' : `Lane ${i}`,
    status: 'completed', conclusion: 'success',
    started_at: new Date(0).toISOString(), completed_at: new Date(seconds * 1000).toISOString(),
  }));
  await writeFile(fixture, `globalThis.fetch = async () => Response.json(${JSON.stringify({ jobs })});`);
  const warnings = run(['--import', fixture, timing, '--workflow-budget'], {
    GITHUB_REPOSITORY: 'owner/repo', GITHUB_RUN_ID: '1', GITHUB_TOKEN: 'fixture',
  });
  assert.match(warnings, /::warning::PR CI critical-path .*676s > 600s/);
  assert.match(warnings, /::warning::PR CI total runner .*2876s > 2700s/);
  const markdown = await readFile(summary, 'utf8');
  assert.match(markdown, /Source policy checks.*EXCEEDED/);
  assert.match(markdown, /Source checks.*EXCEEDED/);
  assert.match(markdown, /Critical path.*676s.*EXCEEDED/);
  assert.match(markdown, /Total runner execution.*2876s.*EXCEEDED/);
});

test('workflow critical-path budget excludes runner queue wait and flags PR overruns', async () => {
  const mkJob = (name, createdAt, startedAt, completedAt, conclusion = 'success', status = 'completed') => ({
    name,
    status,
    conclusion,
    created_at: createdAt,
    started_at: startedAt,
    completed_at: completedAt,
  });

  // Heavy queue wait (5m queued before starting), but pure execution critical path = 110s + 440s = 550s <= 600s.
  const queuedButFast = evaluateWorkflowBudget({
    eventName: 'pull_request',
    criticalPathBudgetSeconds: 600,
    totalRunnerBudgetSeconds: 2700,
    jobs: [
      mkJob('Source policy checks', '2026-12-15T07:00:00Z', '2026-12-15T07:01:00Z', '2026-12-15T07:02:50Z'), // 110s exec, 60s queue
      mkJob('OpenGame regression (runtime)', '2026-12-15T07:02:50Z', '2026-12-15T07:08:50Z', '2026-12-15T07:16:10Z'), // 440s exec, 360s queue
      mkJob('Studio regression (1/2)', '2026-12-15T07:02:50Z', '2026-12-15T07:07:50Z', '2026-12-15T07:12:50Z'), // 300s exec
      mkJob('Workspace reliability (macos-15)', '2026-12-15T07:02:50Z', '2026-12-15T07:02:50Z', '2026-12-15T07:02:50Z', 'skipped'),
      mkJob('standalone', '2026-12-15T07:16:10Z', '2026-12-15T07:16:11Z', null, null, 'in_progress'),
    ],
  });
  assert.equal(queuedButFast.skipped, false);
  assert.equal(queuedButFast.policySeconds, 110);
  assert.equal(queuedButFast.slowestDownstream?.name, 'OpenGame regression (runtime)');
  assert.equal(queuedButFast.criticalPathSeconds, 550);
  assert.equal(queuedButFast.totalRunnerSeconds, 850);
  assert.equal(queuedButFast.exceeded, false);
  assert(queuedButFast.summaryMarkdown.includes('within budget'));
  assert(queuedButFast.summaryMarkdown.includes('6m 0s (360s)'));

  // Critical path exceeds 600s (120s policy + 481s runtime = 601s).
  const slowCriticalPath = evaluateWorkflowBudget({
    eventName: 'pull_request',
    criticalPathBudgetSeconds: 600,
    totalRunnerBudgetSeconds: 2700,
    jobs: [
      mkJob('Source policy checks', '2026-12-15T07:00:00Z', '2026-12-15T07:00:00Z', '2026-12-15T07:02:00Z'), // 120s
      mkJob('OpenGame regression (runtime)', '2026-12-15T07:02:00Z', '2026-12-15T07:02:00Z', '2026-12-15T07:10:01Z'), // 481s
    ],
  });
  assert.equal(slowCriticalPath.criticalPathSeconds, 601);
  assert.equal(slowCriticalPath.criticalPathExceeded, true);
  assert.equal(slowCriticalPath.totalRunnerExceeded, false);
  assert.equal(slowCriticalPath.exceeded, true);
  assert(slowCriticalPath.summaryMarkdown.includes('EXCEEDED'));

  const serialWindows = evaluateWorkflowBudget({
    eventName: 'pull_request',
    windowsSeconds: 21,
    jobs: [
      mkJob('Source policy checks', '2026-12-15T07:00:00Z', '2026-12-15T07:00:00Z', '2026-12-15T07:01:20Z'),
      mkJob('Source checks', '2026-12-15T07:01:20Z', '2026-12-15T07:01:20Z', '2026-12-15T07:09:40Z'),
    ],
  });
  assert.equal(serialWindows.criticalPathSeconds, 601);
  assert.equal(serialWindows.totalRunnerSeconds, 601);
  assert.equal(serialWindows.criticalPathExceeded, true);

  // Many parallel lanes keep critical path under 600s (100s + 300s = 400s), but total runner time exceeds 2700s.
  const runnerBloat = evaluateWorkflowBudget({
    eventName: 'pull_request',
    criticalPathBudgetSeconds: 600,
    totalRunnerBudgetSeconds: 2700,
    jobs: [
      mkJob('Source policy checks', '2026-12-15T07:00:00Z', '2026-12-15T07:00:00Z', '2026-12-15T07:01:40Z'), // 100s
      ...Array.from({ length: 9 }, (_, i) =>
        mkJob(`Parallel lane ${i + 1}`, '2026-12-15T07:01:40Z', '2026-12-15T07:01:40Z', '2026-12-15T07:06:40Z'), // 300s each = 2700s
      ),
    ],
  });
  assert.equal(runnerBloat.criticalPathSeconds, 400);
  assert.equal(runnerBloat.criticalPathExceeded, false);
  assert.equal(runnerBloat.totalRunnerSeconds, 2800);
  assert.equal(runnerBloat.totalRunnerExceeded, true);
  assert.equal(runnerBloat.exceeded, true);

  // Push runs remain informational even when over PR budgets.
  const pushInformational = evaluateWorkflowBudget({
    eventName: 'push',
    criticalPathBudgetSeconds: 600,
    totalRunnerBudgetSeconds: 2700,
    jobs: [
      mkJob('Source policy checks', '2026-12-15T07:00:00Z', '2026-12-15T07:00:00Z', '2026-12-15T07:03:00Z'),
      mkJob('OpenGame regression (export)', '2026-12-15T07:03:00Z', '2026-12-15T07:03:00Z', '2026-12-15T07:25:00Z'),
    ],
  });
  assert.equal(pushInformational.exceeded, false);
  assert(pushInformational.summaryMarkdown.includes('informational'));

  // Docs-only PR skips downstream lanes and counts policy only.
  const docsOnly = evaluateWorkflowBudget({
    eventName: 'pull_request',
    criticalPathBudgetSeconds: 600,
    totalRunnerBudgetSeconds: 2700,
    jobs: [
      mkJob('Source policy checks', '2026-12-15T07:00:00Z', '2026-12-15T07:00:00Z', '2026-12-15T07:01:15Z'),
      mkJob('Source checks', '2026-12-15T07:01:15Z', '2026-12-15T07:01:15Z', '2026-12-15T07:01:15Z', 'skipped'),
    ],
  });
  assert.equal(docsOnly.criticalPathSeconds, 75);
  assert.equal(docsOnly.slowestDownstream, null);
  assert.equal(docsOnly.exceeded, false);

  // fetchWorkflowAttemptJobs queries attempt-scoped jobs endpoint with auth headers.
  const requestedUrls = [];
  const fetched = await fetchWorkflowAttemptJobs({
    apiUrl: 'https://api.github.com',
    repository: 'nexu-io/opengame',
    runId: '12345',
    runAttempt: '2',
    token: 'tok-test',
    fetchImpl: async (url, init) => {
      requestedUrls.push({ url, auth: init.headers.Authorization });
      return { ok: true, status: 200, json: async () => ({ total_count: 1, jobs: [{ name: 'Source policy checks' }] }) };
    },
  });
  assert.equal(fetched.length, 1);
  assert.equal(requestedUrls[0].url, 'https://api.github.com/repos/nexu-io/opengame/actions/runs/12345/attempts/2/jobs?per_page=100&page=1');
  assert.equal(requestedUrls[0].auth, 'Bearer tok-test');
});

test('standalone accepts exactly the expected outcomes for each scope and event', async () => {
  const gate = jobBody(await readFile(ciPath, 'utf8'), 'standalone');
  const jobs = ['policy', 'checks', 'opentv', 'atlas', 'game', 'cloud', 'cloud-unit', 'platform-reliability', 'studio', 'distribution', 'windows-shim'];
  assert(gate.includes("if: ${{ github.event_name != 'pull_request' || !cancelled() }}"));
  assert(gate.includes(`needs: [${jobs.join(', ')}]`));
  assert(gate.includes('actions: read'));
  assert(gate.includes('VALIDATION_RESULTS: ${{ toJSON(needs) }}'));
  assert(gate.includes("PR_CRITICAL_PATH_BUDGET_SECONDS: '600'"));
  assert(gate.includes("PR_TOTAL_RUNNER_BUDGET_SECONDS: '2700'"));
  assert(gate.includes('node .github/scripts/ci-timing.mjs --workflow-budget'));
  const script = gate.split("node --input-type=module <<'NODE'\n")[1].split('          NODE')[0];
  // Exercise the actual module once per scenario. Isolate each negative case
  // in a fresh context without starting hundreds of separate Node processes.
  const compiled = new Script(script);
  const run = (results, event, target, cli = false) => {
    const env = {
      VALIDATION_RESULTS: JSON.stringify(results),
      GITHUB_EVENT_NAME: event,
      GITHUB_REF: target.ref ?? '',
      PR_BASE_REF: target.baseRef ?? '',
    };
    if (cli) return spawnSync(process.execPath, ['--input-type=module'], { input: script, encoding: 'utf8', env });
    const proc = { env, exitCode: 0 };
    const errors = [];
    try {
      compiled.runInNewContext({ process: proc, console: { error: message => errors.push(message) } });
    } catch (error) {
      return { status: 1, stderr: error.message };
    }
    return { status: proc.exitCode, stderr: errors.join('\n') };
  };
  for (const target of [
    { label: 'main', ref: 'refs/heads/main', baseRef: 'main', cloud: true },
    { label: 'cloud/main', ref: 'refs/heads/cloud/main', baseRef: 'cloud/main', cloud: true },
    { label: 'pilot/mfe', ref: 'refs/heads/pilot/mfe', baseRef: 'pilot/mfe', cloud: false },
    { label: 'other', ref: 'refs/heads/release/other', baseRef: 'release/other', cloud: false },
  ]) {
    for (const [event, full, gameRules = 'false', gamePackage = full, windowsShim = full, opentvOnly = 'false', opengameRuntime = full] of [
      ['push', 'true'], ['pull_request', 'true'], ['pull_request', 'true', 'false', 'false', 'false', 'false', 'true'],
      ['pull_request', 'true', 'false', 'false', 'false', 'false', 'false'],
      ['pull_request', 'false', 'false', 'false', 'false', 'true', 'false'],
      ['workflow_dispatch', 'true'],
      ['push', 'false'], ['pull_request', 'false'], ['pull_request', 'false', 'true'],
    ]) {
      const studioMode = full === 'true' ? 'full' : 'none';
      const cloudApiChecks = 'false';
      const results = Object.fromEntries(jobs.map(job => [job, { result: full === 'true' ? 'success' : 'skipped' }]));
      results.policy = { result: 'success', outputs: { full, opentv_only: opentvOnly, opengame_runtime: opengameRuntime, cloud_api_checks: cloudApiChecks, studio_mode: studioMode, game_rules: gameRules, game_package: gamePackage, windows_shim: windowsShim } };
      if (opentvOnly === 'true') results.atlas.result = 'success';
      results.opentv = { result: opentvOnly === 'true' ? 'success' : 'skipped' };
      results['windows-shim'] = { result: windowsShim === 'true' ? 'success' : 'skipped' };
      if (gameRules === 'true') results.checks.result = 'success';
      if (full === 'true' && gamePackage === 'false' && !(event === 'pull_request' && target.baseRef === 'pilot/mfe')) {
        results.game.result = 'skipped';
      }
      if (full === 'true' && opengameRuntime === 'false' && event === 'pull_request' && !target.cloud && target.baseRef !== 'pilot/mfe') {
        results.distribution.result = 'skipped';
      }
      if (event === 'pull_request') {
        results['platform-reliability'].result = 'skipped';
        results.studio.result = 'skipped';
        results['cloud-unit'].result = 'skipped';
      }
      if (!target.cloud || event === 'workflow_dispatch') {
        results.cloud.result = 'skipped';
        results['cloud-unit'].result = 'skipped';
      }
      assert.equal(run(results, event, target, true).status, 0, `${target.label} ${event}, full=${full}, opentvOnly=${opentvOnly}, opengameRuntime=${opengameRuntime}, gamePackage=${gamePackage}`);
      for (const job of jobs) {
        for (const result of ['failure', 'cancelled', 'skipped', 'success', undefined]) {
          if (result === results[job].result) continue;
          const invalid = { ...results, [job]: result === undefined ? undefined : { ...results[job], result } };
          const rejected = run(invalid, event, target);
          assert.equal(rejected.status, 1, `${target.label} ${event}, full=${full}, ${job}: ${result}`);
          assert(rejected.stderr.includes(job));
        }
      }
      for (const invalid of [undefined, '', 'FALSE', 'invalid']) {
        assert.equal(run({ ...results, policy: { result: 'success', outputs: { full: invalid, opentv_only: opentvOnly, opengame_runtime: opengameRuntime, cloud_api_checks: cloudApiChecks, studio_mode: studioMode, game_rules: gameRules, game_package: gamePackage, windows_shim: windowsShim } } }, event, target).status, 1);
        assert.equal(run({ ...results, policy: { result: 'success', outputs: { full, opentv_only: invalid, opengame_runtime: opengameRuntime, cloud_api_checks: cloudApiChecks, studio_mode: studioMode, game_rules: gameRules, game_package: gamePackage, windows_shim: windowsShim } } }, event, target).status, 1);
        assert.equal(run({ ...results, policy: { result: 'success', outputs: { full, opentv_only: opentvOnly, opengame_runtime: invalid, cloud_api_checks: cloudApiChecks, studio_mode: studioMode, game_rules: gameRules, game_package: gamePackage, windows_shim: windowsShim } } }, event, target).status, 1);
        assert.equal(run({ ...results, policy: { result: 'success', outputs: { full, opentv_only: opentvOnly, opengame_runtime: opengameRuntime, cloud_api_checks: invalid, studio_mode: studioMode, game_rules: gameRules, game_package: gamePackage, windows_shim: windowsShim } } }, event, target).status, 1);
        assert.equal(run({ ...results, policy: { result: 'success', outputs: { full, opentv_only: opentvOnly, opengame_runtime: opengameRuntime, cloud_api_checks: cloudApiChecks, studio_mode: invalid, game_rules: gameRules, game_package: gamePackage, windows_shim: windowsShim } } }, event, target).status, 1);
        assert.equal(run({ ...results, policy: { result: 'success', outputs: { full, opentv_only: opentvOnly, opengame_runtime: opengameRuntime, cloud_api_checks: cloudApiChecks, studio_mode: studioMode, game_rules: invalid, game_package: gamePackage, windows_shim: windowsShim } } }, event, target).status, 1);
        assert.equal(run({ ...results, policy: { result: 'success', outputs: { full, opentv_only: opentvOnly, opengame_runtime: opengameRuntime, cloud_api_checks: cloudApiChecks, studio_mode: studioMode, game_rules: gameRules, game_package: invalid, windows_shim: windowsShim } } }, event, target).status, 1);
        assert.equal(run({ ...results, policy: { result: 'success', outputs: { full, opentv_only: opentvOnly, opengame_runtime: opengameRuntime, cloud_api_checks: cloudApiChecks, studio_mode: studioMode, game_rules: gameRules, game_package: gamePackage, windows_shim: invalid } } }, event, target).status, 1);
      }
    }
  }
});

test('planStudioTestRun maps changed Studio/shared/CSS/i18n files to absolute vitest related targets and fails closed above cap', () => {
  const repoRoot = fileURLToPath(new URL('..', import.meta.url));
  assert.equal(planStudioTestRun(['src/auth/middleware.ts', 'services/opentv-api/server/cloud/routes/internal.ts'], repoRoot).mode, 'skip');
  const componentPlan = planStudioTestRun(['studio/src/motion/AppSidebar.tsx'], repoRoot);
  assert.equal(componentPlan.mode, 'changed');
  assert.deepEqual(componentPlan.relatedTargets, [path.join(repoRoot, 'studio/src/motion/AppSidebar.tsx')]);
  const i18nPlan = planStudioTestRun(['studio/src/i18n/design-ui.json'], repoRoot);
  assert.equal(i18nPlan.mode, 'changed');
  assert.ok(i18nPlan.directTests.some(f => f.startsWith('src/i18n/') && f.endsWith('.test.tsx') || f.endsWith('.test.ts')), 'i18n changes run i18n test files directly');
  const cssPlan = planStudioTestRun(['studio/src/super-agent/superAgent.css'], repoRoot);
  assert.equal(cssPlan.mode, 'changed');
  assert.ok(cssPlan.directTests.includes('src/super-agent/SuperAgentWorkspace.test.tsx'), 'CSS changes run sibling tests in the same directory');
  const dedupedList = Array.from({ length: 85 }, () => 'studio/src/motion/AppSidebar.tsx');
  // Deduplication keeps 1 file, whereas >80 distinct existing files fall back to full.
  assert.equal(planStudioTestRun(dedupedList, repoRoot).mode, 'changed');
  const walkStudioSrc = (dir, out = []) => {
    for (const entry of readdirSync(path.join(repoRoot, dir), { withFileTypes: true })) {
      if (out.length >= 81) break;
      const rel = path.posix.join(dir, entry.name);
      if (entry.isDirectory()) walkStudioSrc(rel, out);
      else if (entry.isFile() && /\.[cm]?[jt]sx?$/.test(entry.name) && !rel.includes('.browser.test.')) out.push(rel);
    }
    return out;
  };
  const overCap = walkStudioSrc('studio/src');
  assert.equal(overCap.length, 81);
  assert.equal(planStudioTestRun(overCap, repoRoot).mode, 'full');
});

// Root test files without an OpenGame workflow command.
const unscheduledSuites = [
  'asset-routing.test.ts', 'assets-use.test.ts', 'brand-story-tracking.test.ts', 'bundled-npm-runtime.test.ts',
  'codex-host-handoff.test.ts', 'cold-start.test.ts', 'dsh-distribution.test.ts', 'dsh-integration.test.ts',
  'dsh-release.test.ts', 'dsh-template-cards.test.ts', 'final-video-delivery.test.ts', 'final-video-ui.test.ts',
  'game-3d-vendor-kits.test.ts', 'game-harness-generalization.test.ts', 'game-projects.test.ts',
  'html-community-detail-browser.test.mjs',
  'inline-video-preview.test.ts', 'inline-video-result.test.ts', 'install-guide.test.ts', 'install-public-skill.test.ts', 'integration.test.ts',
  'legacy.test.ts', 'library-skill-catalog.test.ts', 'lint.test.ts', 'mcp-client.test.ts', 'mcp-config.test.ts', 'mcp.test.ts', 'media-save.test.ts',
  'npm-distribution-selection.test.ts', 'npm-installer.test.ts', 'npm-package.test.ts', 'onboarding-recovery.test.ts',
  'package.test.ts', 'page-metadata.test.ts', 'phase1-runtime.test.ts', 'phase1-shared.test.ts',
  'prebuilt-bootstrap.test.ts', 'recreate-rendering.test.ts', 'registry-download.test.mjs', 'registry-material-compat.test.ts', 'registry.test.ts',
  'release-notes.test.mjs', 'release-workflows.test.mjs', 'shared-editor.test.ts', 'slacking-and-fruit-gym.test.ts',
  'source-native-runtime.test.ts',
  'stable-release.test.mjs', 'studio-csp-previews-browser.test.mjs', 'studio-history-availability.test.ts',
  'template-cards-build.test.ts', 'template-metadata.test.ts', 'template-playback.test.ts', 'template-registry-consumer.test.mjs',
  'templates.test.ts', 'test-package.test.ts', 'tracking-task-ledger.test.ts',
  'verify-export.test.ts', 'video-compare.test.ts', 'vision-runtime-native.test.mjs', 'vision-runtime.test.mjs',
  'welcome-template.test.ts', 'work-generation.test.ts', 'workflow-layering.test.ts',
];

// Only shell bodies execute. A suite mentioned in a comment, a `paths:` filter or a
// job name is documentation, not a scheduled run, so the scan reads `run:` bodies only.
function runCommands(workflow) {
  const jobs = workflow.split(/^jobs:\s*$/m)[1] ?? '';
  return jobs.split(/^  [\w-]+:\s*$/m).filter(job => {
    const gate = job.match(/^    if:\s*(?:\$\{\{\s*)?github\.repository\s*==\s*'([^']+)'\s*(?:&&|\}\}|$)/m);
    return !gate || gate[1] === 'nexu-io/opengame';
  }).map(jobCommands).join('\n');
}

function jobCommands(job) {
  const commands = [];
  let blockIndent = null;
  for (const raw of job.split(/\r?\n/)) {
    const line = raw.replace(/(^|\s)#.*$/, '');
    if (!line.trim()) continue;
    const indent = line.match(/^\s*/)[0].length;
    if (blockIndent !== null) {
      if (indent > blockIndent) { commands.push(line.trim()); continue; }
      blockIndent = null;
    }
    const block = line.match(/^\s*(?:-\s+)?run:\s*(?:&[\w-]+\s+)?\|\s*$/);
    if (block) { blockIndent = indent; continue; }
    const inline = line.match(/^\s*(?:-\s+)?run:\s*(\S.*)$/);
    if (inline) commands.push(inline[1].trim());
  }
  return commands.join('\n');
}

test('change detection gives the same result when the project is a subdirectory of the repository', async t => {
  const results = [];
  for (const prefix of ['', 'products/cloud']) {
    const repo = await mkdtemp(path.join(tmpdir(), 'openmotion-ci-prefix-'));
    t.after(() => rm(repo, { recursive: true, force: true }));
    const project = path.join(repo, prefix);
    const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' }).trim();
    git('-c', 'init.templateDir=', 'init', '-q', '-b', 'main');
    await mkdir(path.join(project, 'studio/src'), { recursive: true });
    await writeFile(path.join(project, 'studio/src/a.ts'), 'export {};\n');
    git('add', '.'); git('commit', '-qm', 'base');
    await writeFile(path.join(project, 'studio/src/a.ts'), 'export const a = 1;\n');
    git('commit', '-qam', 'change');
    const output = path.join(repo, 'output');
    execFileSync(process.execPath, [fileURLToPath(new URL('../.github/scripts/ci-scope.mjs', import.meta.url))], {
      cwd: project, encoding: 'utf8',
      env: { ...process.env, GITHUB_EVENT_NAME: 'pull_request', PR_BASE_REF: 'feature', GITHUB_OUTPUT: output },
    });
    results.push(await readFile(output, 'utf8'));
  }
  assert.match(results[0], /^studioMode=(?!none)/m);
  assert.equal(results[1], results[0]);
});

test('root test suites are either scheduled by a workflow or recorded as unscheduled', async () => {
  const suites = (await readdir(fileURLToPath(new URL('../tests/', import.meta.url))))
    .filter(file => /\.(test|spec)\.(ts|mjs|js)$/.test(file)).sort();
  const directory = fileURLToPath(new URL('../.github/workflows/', import.meta.url));
  const workflows = await Promise.all((await readdir(directory)).filter(file => /\.ya?ml$/.test(file))
    .map(file => readFile(path.join(directory, file), 'utf8')));
  const corpus = workflows.map(runCommands).join('\n');
  const unscheduled = suites.filter(file => !corpus.includes('tests/' + file));
  assert.deepEqual(unscheduled, unscheduledSuites,
    'Every root suite must be named by a workflow or listed in unscheduledSuites');
  assert.ok(suites.length > unscheduled.length, 'Expected scheduled suites to exist');
});
