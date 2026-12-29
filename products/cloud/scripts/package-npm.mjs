import { cp, mkdir, mkdtemp, readFile, readdir, rm, chmod } from 'node:fs/promises';
import path from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { nativeComponents, runFile, sha256, writeAtomic, writeJSON } from './runtime-assets.mjs';
import assert from 'node:assert/strict';
import { PUPPETEER_REVISIONS } from 'puppeteer-core';
import { distributionFiles } from './distribution.ts';
import { welcomeSharedAssets } from '../template-library.ts';
import { packageTemplateConfig } from '../shared/template-config.ts';
import { checkVisionLock } from './vision-runtime.mjs';
import { checkReleaseVersion, releaseTemplateEnvironment } from './release-version.mjs';
import { onboardingSourceFiles } from '../shared/onboarding-templates.ts';
import { buildGameTemplateBundles, offlineGame } from './game-template-publication.ts';
import { resolvePublicSkillRef } from './install-public-skill.ts';
import { resolveNodeProductId } from '../shared/product-identity.ts';
import { localPackageManifests } from './local-package-manifest.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
// GitHub serves the full showcase. npm ships the application and its technical documentation.
function isShowcaseAsset(file) {
  if (onboardingSourceFiles.includes(file)) return false;
  // The welcome film needs these exact maintained runtime assets and licenses.
  if (welcomeSharedAssets.some(([source]) => source === file)) return false;
  // Plugin and MCP branding reads these symbols from the installed application.
  if (/^docs\/readme\/opendesign-symbol(?:-dark|-auto)?\.svg$/.test(file)) return false;
  return file === 'scripts/install-library-skill.mjs' || /^(?:examples|library)\//.test(file) || file.startsWith('docs/readme/');
}

async function removeDependencySourceMaps(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) await removeDependencySourceMaps(file);
    else if (entry.isFile() && entry.name.endsWith('.map')) await rm(file);
  }
}

function rewriteGuideLinks(text, file, commit, localPaths = new Set()) {
  const directory = path.posix.dirname(file);
  const link = (target, image = false) => {
    if (/^(?:#|[a-z][a-z\d+.-]*:|\/\/)/i.test(target)) return target;
    const pathname = target.split(/[?#]/, 1)[0];
    if (localPaths.has(path.posix.join(directory, pathname).replace(/\/$/, ''))) return target;
    const base = image ? 'https://raw.githubusercontent.com/nexu-io/opengame/' : 'https://github.com/nexu-io/opengame/blob/';
    return new URL(target, base + commit + '/' + (directory === '.' ? '' : directory + '/')).href;
  };
  return text
    .replace(/(!\[[^\]\n]*\]\()([^\s)]+)(\))/g, (_, start, target, end) => start + link(target, true) + end)
    .replace(/(\]\()([^\s)]+)(\))/g, (_, start, target, end) => start + link(target) + end)
    .replace(/(<img\b[^>]*\bsrc=["'])([^"']+)(["'])/g, (_, start, target, end) => start + link(target, true) + end)
    .replace(/(<source\b[^>]*\bsrcset=["'])([^"']+)(["'])/g, (_, start, targets, end) =>
      start + targets.replace(/(^|,\s*)([^,\s]+)/g, (_m, sep, url) => sep + link(url, true)) + end)
    .replace(/(<a\b[^>]*\bhref=["'])([^"']+)(["'])/g, (_, start, target, end) => start + link(target) + end);
}

const EXACT_NPM_VERSION = /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/;
const EXACT_NPM_ALIAS = /^npm:((?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*)@(\d+\.\d+\.\d+(?:-[\w.-]+)?)$/;

export function checkReleaseLocks(pkg, lockfile, runtime) {
  assert.equal(lockfile.packages[''].version, pkg.version, 'npm root version differs from lockfile');
  for (const group of ['dependencies', 'devDependencies']) {
    assert.deepEqual(lockfile.packages[''][group], pkg[group], 'npm dependency declarations differ from lockfile');
    for (const [name, version] of Object.entries(pkg[group] || {})) {
      const lockEntry = lockfile.packages['node_modules/' + name];
      const alias = EXACT_NPM_ALIAS.exec(version);
      if (alias) {
        const [, targetName, targetVersion] = alias;
        assert.equal(lockEntry?.name, targetName, 'Resolved npm package differs: ' + name);
        assert.equal(lockEntry?.version, targetVersion, 'Resolved npm version differs: ' + name);
      } else {
        assert.match(version, EXACT_NPM_VERSION, 'Pin an exact npm version: ' + name);
        if (lockEntry?.name !== undefined) {
          assert.equal(lockEntry.name, name, 'Resolved npm package differs: ' + name);
        }
        assert.equal(lockEntry?.version, version, 'Resolved npm version differs: ' + name);
      }
    }
  }
  for (const key of ['node', 'chromium', 'ffmpeg', 'hyperframes']) assert.match(runtime[key], /^\d+\.\d+\.\d+(?:\.\d+)?$/, 'Pin native runtime version: ' + key);
  checkVisionLock(runtime);
  assert.equal(runtime.hyperframes, pkg.dependencies.hyperframes);
  assert.equal(runtime.chromium, PUPPETEER_REVISIONS['chrome-headless-shell'], 'Browser must match the locked Puppeteer release');
  assert(Object.keys(runtime.targets || {}).length, 'At least one native target is required');
  for (const target of Object.values(runtime.targets)) {
    assert(target.platform && target.arch && (target.platform === 'darwin' || target.minimumOS), 'Native runtime requires an OS/CPU and, outside macOS, a minimum system version');
    for (const key of ['node', ...nativeComponents(target)]) {
      assert.equal(new URL(target[key].url).protocol, 'https:', 'Native sources require HTTPS');
      assert.match(target[key].sha256, /^[a-f0-9]{64}$/, 'Pin native SHA256: ' + key);
    }
  }
}

export async function packageNpm(output = path.join(root, 'dist/npm-local'), version, templateEnvironment, { bundleRuntime = false } = {}) {
  output = path.resolve(output);
  const explicitVersion = version !== undefined;
  if (explicitVersion) checkReleaseVersion(version);
  const templateConfig = packageTemplateConfig(templateEnvironment ?? (explicitVersion ? releaseTemplateEnvironment(version) : 'prod'), 'hosted');
  const sourcePackage = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const sourceLock = JSON.parse(await readFile(path.join(root, 'package-lock.json'), 'utf8'));
  const runtime = JSON.parse(await readFile(path.join(root, 'scripts/runtime-lock.json'), 'utf8'));
  checkReleaseLocks(sourcePackage, sourceLock, runtime);
  const { pkg, lockfile } = await localPackageManifests(sourcePackage, sourceLock);
  checkReleaseLocks(pkg, lockfile, runtime);
  const { checkTemplateCardsBuild } = await import('./build-template-cards.mjs');
  await checkTemplateCardsBuild();
  const { loadTemplatePresentation } = await import('../shared/mcp-template-recommendations.ts');
  // Also validate direct function/CLI callers that skipped the npm build wrapper.
  loadTemplatePresentation();
  version ??= pkg.version + '-local.1';
  const npmProfile = 'opendesign';
  const { mcpRegistry } = await import('../mcp.ts');
  const registry = mcpRegistry(npmProfile);
  await mkdir(output, { recursive: true });
  assert.equal((await readdir(output)).length, 0, 'Use a new output directory; artifacts are immutable');
  const temporary = await mkdtemp(path.join(output, '.build-'));
  try {
    const application = path.join(temporary, 'application'), installer = path.join(temporary, 'installer');
    await mkdir(application); await mkdir(path.join(installer, 'scripts'), { recursive: true });
    const commit = (await runFile('git', ['rev-parse', 'HEAD'], { cwd: root })).trim();
    const publicSkillRef = await resolvePublicSkillRef(root);
    const gameCards = new Set();
    const gamesRoot = path.join(root, 'templates/games');
    const games = await buildGameTemplateBundles(gamesRoot);
    for (const id of Object.keys(games)) {
      const prefix = `templates/games/${id}/`;
      const card = JSON.parse(await readFile(path.join(gamesRoot, id, 'game.json'), 'utf8'));
      gameCards.add(prefix + 'game.json');
      if (card.cover && !/^(?:[a-z]+:|\/)/i.test(card.cover)) gameCards.add(prefix + card.cover);
    }
    const files = await distributionFiles(npmProfile, file => !isShowcaseAsset(file) && (!bundleRuntime || !file.endsWith('.map'))
      && (!file.startsWith('templates/games/') || file.startsWith(`templates/games/${offlineGame}/`) || gameCards.has(file)));
    const localPaths = new Set(files);
    for (const file of files) {
      let directory = path.posix.dirname(file);
      while (directory !== '.' && !localPaths.has(directory)) {
        localPaths.add(directory);
        directory = path.posix.dirname(directory);
      }
    }
    for (const name of files) {
      const destination = path.join(application, name);
      await mkdir(path.dirname(destination), { recursive: true });
      if (/^(?:README|CONTRIBUTING|docs\/).*\.md$/.test(name)) {
        const guide = await readFile(path.join(root, name), 'utf8');
        await writeAtomic(destination, rewriteGuideLinks(guide, name, commit, localPaths));
      } else {
        await cp(path.join(root, name), destination);
      }
    }
    await writeJSON(path.join(application, 'shared/template-config.json'), templateConfig);
    await writeJSON(path.join(application, 'shared/mcp-release.json'), { profile: npmProfile });
    const gameTemplates = { schemaVersion: 1, games };
    await writeJSON(path.join(application, 'templates/game-downloads.json'), gameTemplates);
    await writeJSON(path.join(application, 'shared/build-info.json'), { commit, product: resolveNodeProductId() });
    const skills = (await readdir(path.join(application, 'skills'))).sort();
    for (const name of ['runtime-assets.mjs', 'npm-runtime.mjs', 'npm-hosts.mjs', 'workbuddy-config.mjs', 'npm-installer.mjs', 'check-installed-mcp.mjs', 'mcp-client.mjs', 'diagnostics.mjs', 'diagnostic-redaction.mjs', 'zip.mjs']) await cp(path.join(root, 'scripts', name), path.join(installer, 'scripts', name));
    // Node cannot strip TypeScript inside node_modules. Ship generated JavaScript
    // for this outer npm entry; the application retains the TypeScript source.
    await writeAtomic(path.join(installer, 'scripts/install-public-skill.mjs'),
      stripTypeScriptTypes(await readFile(path.join(root, 'scripts/install-public-skill.ts'), 'utf8')));
    const installerEntry = path.join(installer, 'scripts/npm-installer.mjs');
    await writeAtomic(installerEntry, (await readFile(installerEntry, 'utf8')).replace("'./install-public-skill.ts'", "'./install-public-skill.mjs'"));
    // The installer package only ships scripts/, so the runtime environment class goes next to
    // the scripts as generated JavaScript and their imports point at it.
    await writeAtomic(path.join(installer, 'scripts/runtime-env.mjs'),
      stripTypeScriptTypes(await readFile(path.join(root, 'shared/runtime-env.ts'), 'utf8')));
    for (const name of await readdir(path.join(installer, 'scripts'))) {
      const file = path.join(installer, 'scripts', name);
      const source = await readFile(file, 'utf8');
      if (source.includes("'../shared/runtime-env.ts'")) await writeAtomic(file, source.replaceAll("'../shared/runtime-env.ts'", "'./runtime-env.mjs'"));
    }
    await chmod(path.join(installer, 'scripts/npm-installer.mjs'), 0o755);
    const installerPkg = JSON.parse(await readFile(path.join(root, 'packages/npm/package.json'), 'utf8'));
    assert.equal(installerPkg.private, true, 'Keep the source package protected; publish only an explicitly versioned artifact');
    installerPkg.version = version;
    installerPkg.private = !explicitVersion || templateConfig.environment !== releaseTemplateEnvironment(version);
    installerPkg.publishConfig = { access: 'public', registry: 'https://registry.npmjs.org/', tag: version.includes('-test.') ? 'candidate' : 'stage' };
    await writeJSON(path.join(installer, 'package.json'), installerPkg);
    const readme = rewriteGuideLinks(await readFile(path.join(root, 'README.md'), 'utf8'), 'README.md', commit);
    await writeAtomic(path.join(installer, 'README.md'), readme);
    await cp(path.join(root, 'LICENSE'), path.join(installer, 'LICENSE'));
    pkg.version = version; lockfile.version = version; lockfile.packages[''].version = version;
    await writeJSON(path.join(application, 'package.json'), pkg);
    await writeJSON(path.join(application, 'package-lock.json'), lockfile);
    let bundledDependencies;
    if (bundleRuntime) {
      assert(Object.values(runtime.targets).some(target => target.platform === process.platform && target.arch === process.arch),
        'Build prebuilt npm dependencies on a supported target machine');
      const npm = process.env.npm_execpath || path.join(path.dirname(process.execPath), process.platform === 'win32' ? 'node_modules/npm/bin/npm-cli.js' : '../lib/node_modules/npm/bin/npm-cli.js');
      await runFile(process.execPath, [npm, 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: application });
      await removeDependencySourceMaps(path.join(application, 'node_modules'));
      bundledDependencies = { platform: process.platform, arch: process.arch,
        lockSHA256: await sha256(path.join(application, 'package-lock.json')) };
      await writeJSON(path.join(application, '.bundled-dependencies.json'), bundledDependencies);
    }
    const plugin = JSON.parse(await readFile(path.join(application, '.codex-plugin/plugin.json'), 'utf8'));
    plugin.version = version;
    await writeJSON(path.join(application, '.codex-plugin/plugin.json'), plugin);
    const archive = path.join(output, `openmotion-application-${pkg.version}${templateConfig.environment === 'dev' ? '-dev' : ''}.tar.${bundleRuntime ? 'xz' : 'gz'}`);
    await runFile(process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32/tar.exe') : 'tar', [bundleRuntime ? '-cJf' : '-czf', archive, '-C', application, '.'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
    const manifest = { schemaVersion: 1, version: pkg.version, format: 'npm', templateEnvironment: templateConfig.environment,
      commit, publicSkillRef, gameTemplates, run: process.env.GITHUB_RUN_ID || null, attempt: process.env.GITHUB_RUN_ATTEMPT || '1',
      application: { url: './' + path.basename(archive), sha256: await sha256(archive) },
      ...(bundledDependencies ? { bundledDependencies } : {}),
      locks: { npm: await sha256(path.join(application, 'package-lock.json')), native: await sha256(path.join(root, 'scripts/runtime-lock.json')) },
      mcp: {
        profile: registry.profile,
        tools: registry.tools.map(tool => tool.name),
        optionalExtensions: registry.profile === 'opendesign'
          ? [
            { name: 'opendesign_show_templates', capability: 'io.modelcontextprotocol/ui', mimeType: 'text/html;profile=mcp-app' },
            { name: 'opendesign_show_video', capability: 'io.modelcontextprotocol/ui', mimeType: 'text/html;profile=mcp-app' },
          ]
          : registry.profile === 'phase1'
            ? [{ name: 'openmotion_show_template_recommendations', capability: 'io.modelcontextprotocol/ui', mimeType: 'text/html;profile=mcp-app' }]
            : [],
      }, skills, runtime };
    // The embedded manifest omits the containing tgz's identity to avoid a self-hash cycle.
    await mkdir(path.join(installer, 'payload'));
    await cp(archive, path.join(installer, 'payload', path.basename(archive)));
    await writeJSON(path.join(installer, 'payload/release-npm.json'), manifest);
    const npm = process.env.npm_execpath || path.join(path.dirname(process.execPath), process.platform === 'win32' ? 'node_modules/npm/bin/npm-cli.js' : '../lib/node_modules/npm/bin/npm-cli.js');
    const packed = JSON.parse(await runFile(process.execPath, [npm, 'pack', '--json', '--ignore-scripts', '--pack-destination', output], { cwd: installer }))[0];
    const installerFile = path.join(output, packed.filename);
    manifest.installer = { version, url: './' + packed.filename, sha256: await sha256(installerFile) };
    const manifestPath = path.join(output, explicitVersion ? 'release-npm.json' : 'release.local.json');
    await writeJSON(manifestPath, manifest);
    for (const file of [archive, installerFile, manifestPath]) await writeAtomic(file + '.sha256', `${await sha256(file)}  ${path.basename(file)}\n`);
    return { installer: installerFile, installerBytes: packed.size, application: archive, manifest: manifestPath };
  } finally { await rm(temporary, { recursive: true, force: true }); }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), flag = args.find(arg => arg.startsWith('--template-env='));
  const positional = args.filter(arg => arg !== flag && arg !== '--bundle-runtime');
  console.log(JSON.stringify(await packageNpm(positional[0], positional[1], flag?.split('=')[1], { bundleRuntime: args.includes('--bundle-runtime') }), null, 2));
}
