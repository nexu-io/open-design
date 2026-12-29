import { localRuntimeSourceFiles } from '../scripts/local-package-manifest.mjs';
import { verifyStudioClips } from './studio-package-media.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { access, cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { buildTemplatePublication } from '../.github/scripts/publish-template-catalog.mjs';
import { pathToFileURL } from 'node:url';
import { checkReleaseLocks, packageNpm } from '../scripts/package-npm.mjs';
import { exportAdapters } from '../scripts/export-adapters.ts';
import { resolvePublicSkillRef } from '../scripts/install-public-skill.ts';
import { extractArchive, runFile, sha256 } from '../scripts/runtime-assets.mjs';
import { protocolClient } from '../scripts/smoke-test-package.mjs';
import { opendesignKernelSkills, packagedSkills } from '../shared/workflow.ts';
import { mcpRegistry } from '../mcp.ts';
import { nativeReports } from '../.github/scripts/motion-release.mjs';
import { onboardingSourceFiles, onboardingTemplateIds } from '../shared/onboarding-templates.ts';

const json = async (file: string) => JSON.parse(await readFile(file, 'utf8'));
async function verifyTrackingPolicy(application: string, mode: 'test' | 'stable' | 'local') {
  await symlink(path.resolve('node_modules'), path.join(application, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  const result = JSON.parse(await runFile(process.execPath, ['--experimental-strip-types', path.resolve('tests/tracking-package.ts'), application, mode]));
  assert.equal(result.passed, true); assert.equal(result.external_requests, 0);
}

async function verifyPackagedLegacyIntegration(application: string) {
  const directory = await mkdtemp(path.join(tmpdir(), 'motion-npm-legacy-'));
  try {
    const script = path.join(directory, 'legacy-integration.mjs');
    const url = (file: string) => JSON.stringify(pathToFileURL(path.join(application, file)).href);
    await writeFile(script, `import {createServer} from 'node:http';
import {handler} from ${url('server.ts')};
import {WorkspaceStore} from ${url('workspace.ts')};
const store = new WorkspaceStore(process.env.APP_DATA_DIR);
const server = createServer((req,res) => handler(req,res,store,{}));
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
try {
  const origin = 'http://127.0.0.1:' + server.address().port;
  const integration = await (await fetch(origin + '/api/integration')).json();
  const guide = await (await fetch(origin + '/connect/guide?host=codex')).text();
  // Anonymous loopback clients only see read tools. Validate the full legacy registry in this temporary workspace.
  const { McpTokenStore } = await import(${url('gateway/mcp-http.ts')});
  const { token } = await new McpTokenStore(store.directory).create('Package test', 'admin', origin + '/mcp');
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + token };
  const initRes = await fetch(origin + '/mcp', {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', clientInfo: { name: 'codex', version: '1.0' }, capabilities: {} } }),
  });
  const sessionId = initRes.headers.get('mcp-session-id');
  const listRes = await fetch(origin + '/mcp', {
    method: 'POST',
    headers: { ...headers, ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
  });
  const listed = await listRes.json();
  console.log(JSON.stringify({
    name: integration.name,
    kernelMode: integration.kernelMode,
    mcpProfile: integration.mcpProfile,
    integrationTools: integration.tools.map(t => t.name),
    guide,
    mcpTools: (listed.result?.tools ?? []).map(t => t.name),
  }));
} finally { server.close(); }`);
    const env = {
      ...process.env,
      APP_DATA_DIR: path.join(directory, 'data'),
      APP_TELEMETRY: '0',
      OPENDESIGN_MCP_KERNEL: 'legacy',
      APP_SHARED_EDITOR: '0',
    };
    const out = JSON.parse(await runFile(process.execPath, ['--experimental-strip-types', script], { env }));
    const expectedLegacy = mcpRegistry('phase1').tools.map(tool => tool.name);
    assert.equal(out.name, 'OpenMotion');
    assert.equal(out.kernelMode, 'legacy');
    assert.equal(out.mcpProfile, 'phase1');
    assert.deepEqual(out.integrationTools, expectedLegacy,
      'Packaged opendesign app running with OPENDESIGN_MCP_KERNEL=legacy must advertise phase1 legacy tools in /api/integration');
    assert.deepEqual(out.mcpTools, expectedLegacy,
      'Packaged opendesign app running with OPENDESIGN_MCP_KERNEL=legacy must expose the matching phase1 legacy tools on /mcp');
    assert(out.guide.includes('openmotion_get_project'), 'Legacy rollback guide must reference openmotion_get_project');
    assert(!out.guide.includes('opendesign_discover'), 'Legacy rollback guide must not reference v2 opendesign_discover');
  } finally { await rm(directory, { recursive: true, force: true }); }
}

async function verifyHostedTemplates(application: string, commit: string) {
  const built = await buildTemplatePublication(path.resolve('.'), commit);
  const directory = await mkdtemp(path.join(tmpdir(), 'motion-npm-hosted-'));
  try {
    const hook = path.join(directory, 'hosted.mjs');
    const files = built.uploads.map(file => ['https://releases.open-design.ai/' + file.key, file.body]);
    files.push(['https://releases.open-design.ai/open-game/templates/main/catalog.json', built.uploads.find(file => file.key.endsWith('/catalog.json'))!.body]);
    await writeFile(hook, `import {readFile} from 'node:fs/promises';
const files = new Map(${JSON.stringify(files)}), original = globalThis.fetch;
globalThis.fetch = async (input, init) => {
 const url = String(input), filename = files.get(url);
 if (filename) return new Response(await readFile(filename));
 if (url.startsWith('http://127.0.0.1:')) return original(input, init);
 throw new Error('Unexpected network request: ' + url);
};`);
    const env = { ...process.env, APP_DATA_DIR: path.join(directory, 'data'), APP_TELEMETRY: '0' };
    delete env.APP_TEMPLATE_SOURCE;
    const firstId = built.catalog.templateIds[0];
    const messages = ['openmotion_list_templates', 'openmotion_get_template'].map((name, index) => ({ jsonrpc: '2.0', id: index + 1, method: 'tools/call', params: { name, arguments: index ? { templateId: firstId } : {} } }));
    const replies = execFileSync(process.execPath, ['--import', hook, path.join(application, 'mcp.ts')], { cwd: directory, env, input: messages.map(value => JSON.stringify(value)).join('\n') + '\n', encoding: 'utf8', timeout: 30_000 }).trim().split('\n').map(line => JSON.parse(line));
    for (const reply of replies) assert.equal(reply.result.isError, undefined, JSON.stringify(reply));
    const index = replies[0].result.structuredContent, detail = replies[1].result.structuredContent;
    assert.equal(index.source, 'hosted');
    assert.equal(index.total, built.catalog.templateIds.length + 4);
    const rows = (await readFile(index.indexPath, 'utf8')).trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(rows.slice(0, built.catalog.templateIds.length).map(row => row.templateId).sort(), [...built.catalog.templateIds].sort());
    assert.equal(detail.id, firstId); assert.equal(detail.localSource, undefined);
    assert.equal(detail.motionDocument.content, await readFile(path.join('library/templates/catalog', firstId, 'source/motion.md'), 'utf8'));
    const script = path.join(directory, 'http.mjs');
    const url = file => JSON.stringify(pathToFileURL(path.join(application, file)).href);
    await writeFile(script, `import {createServer} from 'node:http';
import {handler} from ${url('server.ts')};
import {WorkspaceStore} from ${url('workspace.ts')};
const store = new WorkspaceStore(process.env.APP_DATA_DIR);
const server = createServer((req,res) => handler(req,res,store,{}));
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
try {
 const origin='http://127.0.0.1:'+server.address().port;
 const response = await fetch(origin+'/motion-api/template-catalog?category=all&locale=en&limit=60');
 const page = await response.json();
 const guide = await fetch(origin+page.items[0].motionGuideUrl);
 const css = await fetch(origin+'/api/template-source/${firstId}/manifest.json');
 console.log(JSON.stringify({status:response.status,source:page.source,total:page.catalogTotal,version:page.catalogVersion,guide:guide.status,manifest:css.status}));
} finally { server.closeAllConnections(); await new Promise(resolve=>server.close(resolve)); }`);
    const http = JSON.parse(await runFile(process.execPath, ['--import', hook, script], { cwd: directory, env }));
    assert.equal(http.status, 200); assert.equal(http.source, 'hosted');
    assert.equal(http.total, index.total); assert.equal(http.version, index.catalogVersion);
    assert.equal(http.guide, 200); assert.equal(http.manifest, 200);
  } finally {
    await rm(built.staging, { recursive: true, force: true });
    await rm(directory, { recursive: true, force: true });
  }
}

async function verifyBundledTemplates(application: string) {
  const { copyTemplate, templates } = await import(pathToFileURL(path.join(application, 'template-library.ts')).href);
  const directory = await mkdtemp(path.join(tmpdir(), 'motion-bundled-templates-'));
  try {
    for (const template of templates) {
      const project = path.join(directory, template.id);
      await copyTemplate(template.id, project, application);
      // Match MCP preview preflight before Studio can rewrite the copied source.
      const checked = JSON.parse(await runFile(process.execPath, [path.join(application, 'scripts/lint-project.mjs'), application, project]));
      assert.equal(checked.errorCount, 0, `${template.id}: ${JSON.stringify(checked.findings)}`);
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
}

test('Claude Code imports the shared Agent instructions and release controls', async () => {
  const instructions = await readFile(new URL('../AGENTS.md', import.meta.url), 'utf8');
  const shared = instructions.split('## Candidate and publication controls\n')[1].split('\n## ')[0].trim();
  assert(shared.includes('New repository installations use the source bootstrap in docs/install.md'));
  assert(shared.includes('Published npm application installation is optional') && shared.includes('explicit user choice'));
  assert(shared.includes('Never silently substitute npm for source or mix installations'));
  assert(shared.includes('Require both macOS and Windows candidate installs') && shared.includes('before publishing npm'));
  assert(shared.includes('Test uploads under `candidate` and stable under `stage`'));
  assert(shared.includes('Verify the public tarball hash before advancing'));
  assert(shared.includes('npm publication and release snapshot recovery require separate manual authorization'));
  assert(shared.includes('Main-branch template synchronization is explicitly authorized to run automatically'));
  assert(shared.includes('scoped in the workflow to the final upload step'));
  assert(shared.includes('These are shared bucket credentials, not template-only credentials'));
  assert(shared.includes('Consumer jobs receive neither npm OIDC nor R2 credentials'));
  assert(shared.includes('Preserve existing installations, projects, credentials'));
  assert(shared.includes('npm remains the source dependency/build tool'));
  const claude = await readFile(new URL('../CLAUDE.md', import.meta.url), 'utf8');
  assert.equal(claude.trim(), '@AGENTS.md');
});

test('release packaging rejects floating npm versions, lock drift, unpinned native assets and a mismatched browser', async () => {
  const pkg = await json('package.json'), lock = await json('package-lock.json'), runtime = await json('scripts/runtime-lock.json');
  checkReleaseLocks(pkg, lock, runtime);
  assert.equal(runtime.targets['mac-arm64'].minimumOS, undefined);
  const missingCPU = structuredClone(runtime); missingCPU.targets['mac-arm64'].arch = '';
  assert.throws(() => checkReleaseLocks(pkg, lock, missingCPU), /OS\/CPU/);
  const missingWindowsMinimum = structuredClone(runtime); missingWindowsMinimum.targets['win-x64'].minimumOS = '';
  assert.throws(() => checkReleaseLocks(pkg, lock, missingWindowsMinimum), /minimum system version/);
  const floating = structuredClone(pkg); floating.dependencies.gsap = '^' + pkg.dependencies.gsap;
  const floatingLock = structuredClone(lock); floatingLock.packages[''].dependencies = floating.dependencies;
  assert.throws(() => checkReleaseLocks(floating, floatingLock, runtime), /exact npm/);
  const drift = structuredClone(lock); drift.packages['node_modules/gsap'].version = '0.0.1';
  assert.throws(() => checkReleaseLocks(pkg, drift, runtime), /Resolved npm/);
  const unpinned = structuredClone(runtime); unpinned.targets['mac-arm64'].ffprobe.sha256 = '';
  assert.throws(() => checkReleaseLocks(pkg, lock, unpinned), /SHA256/);
  const browser = structuredClone(runtime); browser.chromium = '1.2.3.4';
  assert.throws(() => checkReleaseLocks(pkg, lock, browser), /Browser must match/);
});

test('checkReleaseLocks accepts pinned npm package aliases and rejects floating or mismatched aliases', async () => {
  const pkg = await json('package.json'), lock = await json('package-lock.json'), runtime = await json('scripts/runtime-lock.json');
  const pinned = structuredClone(pkg), pinnedLock = structuredClone(lock);
  for (const group of ['dependencies', 'devDependencies']) {
    for (const [name, version] of Object.entries(pinned[group] || {})) {
      if (typeof version === 'string' && /^[\^~]/.test(version)) {
        const resolved = pinnedLock.packages['node_modules/' + name].version;
        pinned[group][name] = resolved;
        pinnedLock.packages[''][group][name] = resolved;
      }
    }
  }
  const aliasSpec = 'npm:open-design-ui@0.3.0';
  pinned.devDependencies['test-ui-alias'] = aliasSpec;
  pinnedLock.packages[''].devDependencies['test-ui-alias'] = aliasSpec;
  pinnedLock.packages['node_modules/test-ui-alias'] = {
    name: 'open-design-ui',
    version: '0.3.0',
  };
  checkReleaseLocks(pinned, pinnedLock, runtime);
  const floatingAlias = structuredClone(pinned), floatingAliasLock = structuredClone(pinnedLock);
  floatingAlias.devDependencies['test-ui-alias'] = 'npm:open-design-ui@^0.3.0';
  floatingAliasLock.packages[''].devDependencies['test-ui-alias'] = 'npm:open-design-ui@^0.3.0';
  assert.throws(() => checkReleaseLocks(floatingAlias, floatingAliasLock, runtime), /exact npm/);
  const wrongTargetLock = structuredClone(pinnedLock);
  wrongTargetLock.packages['node_modules/test-ui-alias'].name = 'other-ui';
  assert.throws(() => checkReleaseLocks(pinned, wrongTargetLock, runtime), /Resolved npm package/);
});

test('test npm artifacts contain their application, locked manifest and no bundled native runtime', { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'motion-npm-pack-'));
  const before = await readFile('package.json', 'utf8');
  const beforeMcpRelease = await readFile('shared/mcp-release.json', 'utf8');
  // Sentinels must be names that cannot exist in a contributor checkout: the suite writes
  // them and deletes them again, so reusing a real local-only file name would destroy it.
  const unapproved = ['docs/private-sentinel.md', 'scripts/private-sentinel.mjs', 'private-sentinel.ts',
    'AGENTS_PR_RULE.local-sentinel.md', 'PR_SKILLS.local-sentinel.md', 'PRE-PR.local-sentinel.md', '.env.private-sentinel',
    // shared is recursively walked and JSON is admitted, so dropping the hidden-file
    // exclusion would leak this sentinel instead of leaving this assertion vacuous.
    'shared/.env.private-sentinel.json'];
  for (const file of unapproved) await writeFile(file, 'must not ship');
  try {
    const version = '0.6.4-test.42812345678.1', output = path.join(directory, 'build');
    const built = await packageNpm(output, version), release = await json(built.manifest);
    assert.equal(release.version, version); assert.equal(release.installer.version, version); assert.equal(release.format, 'npm');
    assert.equal(release.templateEnvironment, 'dev');
    assert.equal(release.runtime.targets['mac-arm64'].minimumOS, undefined);
    assert.equal(release.runtime.targets['win-x64'].minimumOS, 'Windows 11');
    assert.equal(release.mcp.profile, 'opendesign');
    assert.deepEqual(release.mcp.tools, mcpRegistry('opendesign').tools.map(tool => tool.name));
    assert.deepEqual(release.mcp.optionalExtensions.map((ext: any) => ext.name), ['opendesign_show_templates', 'opendesign_show_video']);
    const expectedSkills = [...packagedSkills, ...opendesignKernelSkills].sort();
    assert.deepEqual(release.skills, expectedSkills);
    assert.equal(release.installer.sha256, await sha256(built.installer)); assert.equal(release.application.sha256, await sha256(built.application));
    assert.match(release.commit, /^[a-f0-9]{40}$/);
    const expectedSkillRef = await resolvePublicSkillRef(path.resolve('.'));
    assert.equal(release.publicSkillRef, expectedSkillRef);
    const application = path.join(directory, 'app'), installer = path.join(directory, 'installer');
    await extractArchive(built.application, application); await extractArchive(built.installer, installer);
    // The installer ships only scripts/, and Node cannot strip TypeScript inside node_modules.
    for (const name of await readdir(path.join(installer, 'package/scripts'))) {
      const source = await readFile(path.join(installer, 'package/scripts', name), 'utf8');
      assert.ok(!source.includes('../shared/runtime-env.ts'), `${name} must import the generated runtime-env.mjs`);
    }
    const installerEnv = await import(pathToFileURL(path.join(installer, 'package/scripts/runtime-env.mjs')).href);
    assert.equal(installerEnv.RuntimeEnv.nameOf('dataDir'), 'APP_DATA_DIR');
    assert.equal((await json(path.join(application, 'shared/mcp-release.json'))).profile, 'opendesign',
      'Packaged npm application must ship shared/mcp-release.json aligned with release.mcp.profile');
    assert.equal(await readFile('shared/mcp-release.json', 'utf8'), beforeMcpRelease,
      'Packaging must not mutate the source checkout shared/mcp-release.json');
    const exportedAdapters = path.join(directory, 'exported-adapters');
    await exportAdapters(application, path.join(directory, 'adapter-data'), exportedAdapters);
    assert.equal((await json(path.join(exportedAdapters, 'codex/openmotion/scope.json'))).mcpProfile, 'opendesign');
    assert.equal((await json(path.join(exportedAdapters, 'launch-spec.json'))).env.OPENDESIGN_MCP_KERNEL, 'v2');
    const gameIndex = await json(path.join(application, 'templates/game-downloads.json'));
    assert.deepEqual(gameIndex, release.gameTemplates, 'Public readback must check the objects pinned inside this application');
    for (const [id, bundle] of Object.entries(gameIndex.games) as [string, { sha256: string }][]) {
      assert.match(bundle.sha256, /^[a-f0-9]{64}$/);
      const dir = path.join(application, 'templates/games', id);
      const card = await json(path.join(dir, 'game.json'));
      assert.equal(card.id, id);
      if (card.cover && !/^(?:[a-z]+:|\/)/i.test(card.cover)) await access(path.join(dir, card.cover));
      await assert.rejects(access(path.join(dir, 'index.html')), { code: 'ENOENT' });
    }
    assert(Object.hasOwn(gameIndex.games, 'sky-runner'));
    await access(path.join(application, 'templates/games/tidebreaker/index.html'));
    const sourceEnv = { ...process.env }; delete sourceEnv.APP_TEMPLATE_SOURCE;
    const sourceMode = await runFile(process.execPath, ['--input-type=module', '-e', `import {templateConfig} from ${JSON.stringify(pathToFileURL(path.join(application, 'shared/template-config.ts')).href)}; process.stdout.write(templateConfig().source);`], { env: sourceEnv });
    assert.equal(sourceMode, 'hosted', 'An npm application without repository templates must read the latest hosted catalog');
    await assert.rejects(readFile(path.join(application, 'library/templates/catalog/catalog.json')), { code: 'ENOENT' });
    for (const file of onboardingSourceFiles) assert.equal(await sha256(path.join(application, file)), await sha256(file));
    const cards = JSON.parse(await runFile(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e',
      `import {loadTemplatePresentation,showTemplateRecommendations} from ${JSON.stringify(pathToFileURL(path.join(application, 'shared/mcp-template-recommendations.ts')).href)}; console.log(JSON.stringify(showTemplateRecommendations(loadTemplatePresentation(),{templateIds:${JSON.stringify(onboardingTemplateIds.slice(-3))}})));`]));
    assert.deepEqual(cards.cards.map((card: any) => card.templateId), onboardingTemplateIds.slice(-3));
    assert(cards.cards.every((card: any) => card.templateKind === 'reference' && !card.createArgs));
    const readme = await readFile(path.join(installer, 'package/README.md'), 'utf8');
    const raw = `https://raw.githubusercontent.com/nexu-io/opengame/${release.commit}/`;
    const browse = `https://github.com/nexu-io/opengame/blob/${release.commit}/`;
    assert(readme.includes('The First Super Game Agent'));
    for (const asset of ['opengame-logo.svg', 'opengame-hero.webp', 'agents/local-agents.png']) {
      assert(readme.includes(`src="${raw}docs/readme/${asset}"`), asset);
    }
    assert(readme.includes(`srcset="${raw}docs/readme/agents/local-agents.mobile.png"`));
    assert(readme.includes(`src="${raw}templates/games/tidebreaker/cover.webp"`));
    assert(readme.includes(`](${browse}docs/opengame-setup.md)`));
    assert(readme.includes(`](${browse}docs/opengame-architecture.md)`));
    assert(readme.includes('](#choose-agent)'));
    assert(readme.includes('https://github.com/nexu-io/opengame/issues'));
    assert(readme.includes(`href="${browse}LICENSE"`));
    assert(!readme.includes('](docs/') && !readme.includes('](templates/'));
    assert(!readme.includes(`https://raw.githubusercontent.com/nexu-io/openmotion/${release.commit}/`));
    const embeddedReadme = await readFile(path.join(application, 'README.md'), 'utf8');
    for (const guide of ['opengame-setup.md', 'opengame-architecture.md']) {
      assert(embeddedReadme.includes(`](docs/${guide})`), 'Installed documentation keeps local links to shipped guides');
      await access(path.join(application, 'docs', guide));
    }
    assert(embeddedReadme.includes(`src="${raw}docs/readme/opengame-logo.svg"`));
    assert(embeddedReadme.includes(`src="${raw}docs/readme/opengame-hero.webp"`));
    assert(embeddedReadme.includes(`srcset="${raw}docs/readme/agents/local-agents.mobile.png"`));
    assert(embeddedReadme.includes('src="templates/games/tidebreaker/cover.webp"'));
    await assert.rejects(readdir(path.join(application, 'docs/readme/opengame')), { code: 'ENOENT' });
    await assert.rejects(readdir(path.join(application, 'docs/readme/media')), { code: 'ENOENT' });
    await assert.rejects(readFile(path.join(application, 'scripts/install-library-skill.mjs')), { code: 'ENOENT' });
    assert.equal((await json(path.join(application, 'package.json'))).version, version);
    await verifyTrackingPolicy(application, 'test');
    await verifyPackagedLegacyIntegration(application);
    await verifyHostedTemplates(application, release.commit);
    await verifyBundledTemplates(application);
    assert.equal((await json(path.join(application, 'shared/template-config.json'))).environment, 'dev');
    assert.equal((await json(path.join(application, '.codex-plugin/plugin.json'))).version, version);
    assert.equal((await json(path.join(application, '.codex-plugin/plugin.json'))).description,
      (await json('.codex-plugin/plugin.json')).description);
    const pluginInterface = (await json(path.join(application, '.codex-plugin/plugin.json'))).interface;
    for (const field of ['logo', 'logoDark', 'composerIcon', 'composerIconDark']) {
      const filename = pluginInterface[field];
      assert.equal(await readFile(path.join(application, filename), 'utf8'), await readFile(filename, 'utf8'));
    }
    assert.equal((await json(path.join(application, 'package-lock.json'))).packages[''].version, version);
    const installedLock = await json(path.join(application, 'package-lock.json'));
    for (const name of ['@aws-sdk/client-s3', 'bullmq', 'drizzle-orm', 'ioredis', 'pg']) {
      assert(!Object.hasOwn(installedLock.packages[''].dependencies, name), `Hosted service dependency in local manifest: ${name}`);
    }
    for (const name of ['@powerformer-internal/pilot-sdk', '@powerformer-internal/shelf-sdk']) {
      assert(!Object.hasOwn(installedLock.packages, `node_modules/${name}`), `Private SDK in local dependency tree: ${name}`);
    }
    for (const name of ['@phosphor-icons/react', '@base-ui/react', '@codemirror/view', 'dockview-react', 'mediabunny']) {
      assert.equal(installedLock.packages['node_modules/' + name].dev, true,
        'Prebuilt Studio must not redownload its build-only dependency at setup: ' + name);
    }
    for (const name of ['hyperframes', '@hyperframes/core', '@hyperframes/studio-server', 'gsap', 'puppeteer-core', 'fontkit', '@powerformer/vela-cli']) {
      assert.notEqual(installedLock.packages['node_modules/' + name].dev, true,
        'Editing/export runtime must remain installable in production: ' + name);
    }
    assert.equal((await json(path.join(installer, 'package/package.json'))).version, version);
    assert.equal((await json(path.join(installer, 'package/package.json'))).private, false);
    const bundled = path.join(installer, 'package/payload');
    const embedded = await json(path.join(bundled, 'release-npm.json'));
    assert.equal(embedded.installer, undefined, 'The containing archive cannot include its own hash');
    assert.equal(embedded.version, version);
    assert.equal(embedded.publicSkillRef, release.publicSkillRef);
    assert.equal(await sha256(path.join(bundled, embedded.application.url)), release.application.sha256);
    const metadata = await json(path.join(installer, 'package/package.json'));
    assert.equal(metadata.name, (await json('packages/npm/package.json')).name);
    assert.equal(metadata.publishConfig.tag, 'candidate'); assert.equal(metadata.publishConfig.access, 'public');
    assert.equal(metadata.bin.openmotion, 'scripts/npm-installer.mjs');
    const cli = path.join(installer, 'package', metadata.bin.openmotion);
    assert.equal((await runFile(process.execPath, [cli, '--version'])).trim(), version);
    const installedPackage = path.join(directory, 'node_modules/@openmotion/app');
    await mkdir(path.join(installedPackage, 'scripts'), { recursive: true });
    await cp(path.join(installer, 'package/scripts'), path.join(installedPackage, 'scripts'), { recursive: true });
    await cp(path.join(installer, 'package/package.json'), path.join(installedPackage, 'package.json'));
    assert.equal((await runFile(process.execPath, [path.join(installedPackage, 'scripts/npm-installer.mjs'), '--version'])).trim(), version,
      'The outer npm entry must execute inside node_modules without TypeScript stripping');

    const help = await runFile(process.execPath, [cli, 'setup', '--help']);
    assert(help.includes('--onboarding-output'), 'The prebuilt installer must expose the no-reload presentation route');
    for (const host of ['codex', 'claude', 'deepseek', 'workbuddy']) assert(help.includes(host), host);
    await readFile(path.join(installer, 'package/LICENSE'));
    assert.deepEqual((await readdir(path.join(application, 'skills'))).sort(), expectedSkills);
    assert.equal(release.skills.length, expectedSkills.length);
    assert(release.skills.includes('opendesign'));
    assert(release.skills.every((name: string) => name === 'opendesign' || name.startsWith('openmotion-')));
    assert.equal(await readFile(path.join(application, 'skills/opendesign/SKILL.md'), 'utf8'), await readFile('skills/opendesign/SKILL.md', 'utf8'));
    assert.match(await readFile(path.join(application, 'skills/openmotion-video/agents/openai.yaml'), 'utf8'), /OpenMotion Video/);
    assert.match(await readFile(path.join(application, 'skills/openmotion-media/agents/openai.yaml'), 'utf8'), /OpenMotion Media/);
    for (const document of ['skills/openmotion-video/SKILL.md', 'skills/openmotion-video/workflows/director.md', 'skills/openmotion-media/SKILL.md', 'skills/openmotion-media/references/materials.md', 'skills/openmotion-video/references/shared/context.md', 'skills/openmotion-video/references/shared/native.md', 'skills/openmotion-video/references/shared/typography.md', 'skills/openmotion-video/references/shared/fonts.md', 'skills/openmotion-video/fonts/catalog.json', 'scripts/prepare-font.ts', 'scripts/font-specimen.ts', 'skills/openmotion-video/references/shared/verification.md', 'skills/openmotion-video/workflows/recreate.md', 'phase1.ts', 'shared/phase1-tools.ts', 'shared/mcp-profiles.json']) {
      assert.equal(await readFile(path.join(application, document), 'utf8'), await readFile(document, 'utf8'));
    }
    assert.equal(await sha256(path.join(application, 'package-lock.json')), release.locks.npm);
    assert.equal(await sha256(path.join(application, 'scripts/runtime-lock.json')), release.locks.native);
    const entries = await runFile('tar', ['-tf', built.application]);
    assert(!/\/(node_modules|runtime)\//.test(entries));
    assert(entries.includes('skills/openmotion-video/SKILL.md'));
    for (const file of ['shared/provider-registry.ts', 'gateway/connections.ts', 'gateway/media-use.ts', 'gateway/opendesign.ts', 'skills/openmotion-media/references/providers/fal.md', 'skills/openmotion-media/references/providers/opendesign.md', 'skills/openmotion-media/references/providers/atlascloud.md', 'skills/openmotion-media/references/providers/wavespeed.md']) assert(entries.includes(file), 'BYOK runtime and guidance must ship: ' + file);
    assert(!entries.includes('skills/openmotion-debug-media/'), 'Removed debugging Skill must not ship');
    const entryNames = entries.trim().split('\n').map(file => file.replace(/^\.\//, ''));
    for (const file of unapproved) assert(!entryNames.includes(file), 'Unapproved file shipped: ' + file);
    // Check complete path segments, including nested support folders and tar's ./ prefix.
    const entryPaths = entryNames.map(file => file.split('/'));
    for (const local of ['AGENTS_PR_RULE.md', 'PR_SKILLS.md', 'PRE-PR.md', 'codex-security', 'superpowers', 'humanizer', 'AUDIT_PR']) {
      assert(!entryPaths.some(parts => parts.includes(local)), 'Local agent support must not ship: ' + local);
    }
    assert(!entryPaths.some(parts => parts.some(part => part.startsWith('.env'))), 'Environment files must not ship');
    assert(!entryPaths.some(parts => parts.includes('.motion-data')), 'Workspace data must not ship');
    for (const file of entryNames) {
      if (file.endsWith('/')) continue;
      assert(!/(^|\/)tests\//.test(file), 'Test fixtures must not ship: ' + file);
      if (!/(^|\/)src\//.test(file) || localRuntimeSourceFiles.includes(file)) continue;
      assert(/^packages\/(multimodal-models|opengame-sdk)\/src\/|^templates\/games\/[^/]+\/src\//.test(file),
        'Unexpected development source: ' + file);
    }
    for (const script of ['measure_frame.mjs', 'register_motion.py', 'measure_motion.py', 'observe_marks.py', 'vision-tools.mjs']) {
      const filename = 'skills/openmotion-video/scripts/' + script;
      assert(entries.includes(filename), 'Missing recreation helper: ' + script);
      assert.equal(await readFile(path.join(application, filename), 'utf8'), await readFile(filename, 'utf8'));
    }
    for (const file of ['rebuild.md', 'reconstruction.md', 'rendering.md', 'verify.md']) assert(entries.includes('skills/openmotion-video/references/recreate/' + file), 'Missing recreation reference: ' + file);
    assert(entries.includes('skills/openmotion-video/assets/reconstruction.js'));
    assert(entries.includes('studio/build/index.html'));
    assert.doesNotMatch(entries, /studio\/build\/editor-assets\/three-js-.*\.webp/);
    assert.doesNotMatch(entries, /studio\/(?:public|build)\/editor-assets\/epm-/);
    const studioClips = entries.match(/studio\/build\/[^\r\n]*\.(?:mp4|webm|gif)$/gm) ?? [];
    await verifyStudioClips(studioClips, application);
    assert(entries.includes('studio/skill-cover-attribution.md'));
    assert(entries.includes('scripts/inline-onboarding.mjs'));
    assert(entries.includes('mcp-ui/template-recommendations/inline.fragment.html'));
    assert(entries.includes('shared/editor-launch.pl'), 'macOS shared editor launcher must ship');
    for (const script of ['vision-runtime.mjs', 'lint-project.mjs', 'recover-workspace-lock.ts', 'cleanup-harness-bundles.mjs', 'npm-installer.mjs', 'npm-hosts.mjs', 'workbuddy-config.mjs', 'check-installed-mcp.mjs', 'mcp-client.mjs', 'diagnostics.mjs', 'zip.mjs', 'diagnostic-redaction.mjs', 'install-onboarding.mjs', 'onboarding-catalog.ts', 'open-template-library.ts']) assert(entries.includes('scripts/' + script), 'Runtime diagnostic and lint entry must ship: ' + script);
    await readFile(path.join(installer, 'package/scripts/check-installed-mcp.mjs'));
    await access(path.join(installer, 'package/scripts/workbuddy-config.mjs'));
    const diagnosticFile = path.join(directory, 'packaged-diagnostics.zip');
    await runFile(process.execPath, [cli, 'diagnostics', '--home', path.join(directory, 'not-installed'), '--output', diagnosticFile]);
    assert.match(await runFile('unzip', ['-p', diagnosticFile, 'metadata.json']), new RegExp(version.replaceAll('.', '\\.')));
    assert.equal((await json(path.join(application, 'shared/build-info.json'))).commit, release.commit);
    assert(entries.includes('shared/workflow-entry.js'), 'Workflow discovery must ship with the packaged Skills');
    assert(!entries.split('\n').some(file => file.split('/').some(part => part.startsWith('._'))), 'Do not distribute macOS file metadata');
    assert(entries.includes('template-library/NOTICE.md'));
    assert(!entries.includes('studio/build/index.html.map'));
    await assert.rejects(packageNpm(output, version), /immutable/);
    await assert.rejects(packageNpm(path.join(directory, 'invalid'), 'latest'), /MAJOR.MINOR.PATCH/);
    assert.equal(await readFile('package.json', 'utf8'), before, 'Packaging must not bump the checkout');
  } finally {
    for (const file of unapproved) await rm(file, { force: true });
    await rm(directory, { recursive: true, force: true });
  }
});

test('DEV npm packages carry their catalog environment without changing the checkout', { timeout: 180_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'motion-npm-dev-'));
  try {
    const before = await readFile('shared/template-config.json', 'utf8');
    const built = await packageNpm(path.join(directory, 'build'), '0.6.4-test.2', 'dev');
    assert.equal((await json(built.manifest)).templateEnvironment, 'dev');
    const unpacked = path.join(directory, 'npm'); await extractArchive(built.installer, unpacked);
    assert.equal((await json(path.join(unpacked, 'package/package.json'))).private, false);
    assert.equal((await json(built.manifest)).installer.version, (await json(built.manifest)).version);
    assert.match(built.application, /-dev\.tar\.gz$/);
    const application = path.join(directory, 'app');
    await extractArchive(built.application, application);
    assert.equal((await json(path.join(application, 'shared/template-config.json'))).environment, 'dev');
    assert.equal(await readFile('shared/template-config.json', 'utf8'), before);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('stable artifacts stage publication instead of replacing latest and retain source publish guards', { timeout: 300_000 }, async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'motion-npm-stable-'));
  try {
    const built = await packageNpm(path.join(directory, 'build'), '0.6.4');
    await extractArchive(built.installer, path.join(directory, 'npm'));
    const metadata = await json(path.join(directory, 'npm/package/package.json'));
    const release = await json(built.manifest);
    assert.equal(release.templateEnvironment, 'prod');
    const identity = { version: release.version, sourceCommit: release.commit, tgzSHA256: release.installer.sha256 };
    for (const platform of ['darwin-arm64', 'win32-x64']) await writeFile(path.join(path.dirname(built.manifest), `registry-${platform}.json`), JSON.stringify({
      ...identity, platform, status: 'passed', templateEnvironment: release.templateEnvironment,
      registryColdInstall: 'passed', nativePreparation: 'passed', repeatSetup: 'passed', resources: 'passed',
      mcpTools: release.mcp.tools.length, skills: release.skills.length,
    }));
    assert.equal((await nativeReports(path.dirname(built.manifest), identity, 'registryColdInstall')).length, 2);
    const application = path.join(directory, 'app'); await extractArchive(built.application, application);
    const diagnosticFile = path.join(directory, 'stable-diagnostics.zip');
    await runFile(process.execPath, [path.join(application, 'scripts/diagnostics.mjs'), '--data-dir', path.join(directory, 'missing-data'), '--output', diagnosticFile]);
    assert.match(await runFile('unzip', ['-p', diagnosticFile, 'metadata.json']), /"version": "0\.6\.4"/);
    await verifyTrackingPolicy(application, 'stable');
    await verifyBundledTemplates(application);
    assert.equal(metadata.version, '0.6.4'); assert.equal(metadata.private, false); assert.equal(metadata.publishConfig.tag, 'stage');
    assert.equal((await json('package.json')).private, true);
    assert.equal((await json('packages/npm/package.json')).private, true);
    for (const [version, environment] of [['0.6.4-test.3', 'prod'], ['0.6.4', 'dev']]) {
      const alternate = await packageNpm(path.join(directory, version + '-' + environment), version, environment);
      const unpacked = path.join(directory, version + '-' + environment + '-npm');
      await extractArchive(alternate.installer, unpacked);
      assert.equal((await json(path.join(unpacked, 'package/package.json'))).private, true, 'Non-channel environment builds stay private');
    }
    const local = await packageNpm(path.join(directory, 'local'));
    await extractArchive(local.installer, path.join(directory, 'local-npm'));
    const localPkg = await json(path.join(directory, 'local-npm/package/package.json'));
    assert.equal(localPkg.private, true); assert.match(localPkg.version, /-local\.1$/);
    assert.equal((await json(local.manifest)).version, localPkg.version);
    const localApplication = path.join(directory, 'local-app'); await extractArchive(local.application, localApplication);
    await verifyTrackingPolicy(localApplication, 'local');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('the shared native acceptance client propagates a child failure instead of reporting a successful check', async () => {
  const client = protocolClient({ command: process.execPath, args: ['-e', 'console.error("fixture startup failed"); process.exit(1)'] }, process.env);
  try { await assert.rejects(client.rpc('initialize', {}), /MCP exited 1.*fixture startup failed/); }
  finally { client.child.kill('SIGTERM'); }
});
