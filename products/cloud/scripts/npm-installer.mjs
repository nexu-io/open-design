#!/usr/bin/env node
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { canonical, extractArchive, nativeComponents, obtainAsset, readJSON, relativePath, runFile, sha256, withLock, writeAtomic, writeJSON } from './runtime-assets.mjs';
import { defaultInstallationHome as defaultHome, nativeCacheDirectory, ensureNativeRuntime, startNativePreparation } from './npm-runtime.mjs';
import { hosts, hostPlan, skillTargets, obsoleteSkills, checkSkillOwner, copyHostSkills } from './npm-hosts.mjs';
import { installPublicSkill } from './install-public-skill.ts';
import { installedTool } from './mcp-client.mjs';
import { checkTransport, redact } from './check-installed-mcp.mjs';
import { exportDiagnostics, recordDiagnostic } from './diagnostics.mjs';
import { RuntimeEnv } from '../shared/runtime-env.ts';

// Keep ownership stable so earlier local installations remain upgradable.
export const managedBy = '@openmotion/installer';
const bundledManifest = fileURLToPath(new URL('../payload/release-npm.json', import.meta.url));
const contains = (parent, child) => { const rel = path.relative(parent, child); return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel)); };
const usage = `Usage:
  openmotion setup --host <${hosts.join('|')}|AGENT> [options]
  openmotion prepare [--home DIR]
  openmotion diagnose --host <${hosts.join('|')}|AGENT> [--home DIR] [host options]
  openmotion tools --host HOST [--home DIR]
  openmotion call TOOL --args-file FILE.json --host HOST [--home DIR]
  openmotion diagnostics [--home DIR] [--data-dir DIR] [--output FILE.zip]
  openmotion --version

Select the current Agent host explicitly; installed CLIs do not identify the current host.
Setup options:
  --host HOST        Registration adapters: ${hosts.join(', ')} (default: codex)
                     Any other Agent (for example opencode) gets the same application and Skills;
                     setup returns agentRegistration for that Agent to add to its own MCP configuration
  --utm-source NAME  Optional installation source; omitted upgrades retain the existing source
  --home DIR         Managed application home; reuse for prepare and upgrades
  --data-dir DIR     Project data outside application/cache directories
  --skills-dir DIR   Skills root for Codex, Claude Code, WorkBuddy or another Agent (default for other Agents: ~/.agents/skills)
  --codex FILE       Codex executable or JavaScript CLI entry
  --claude FILE      Claude Code executable
  --dsh FILE         Harness executable (macOS Desktop CLI is detected automatically)
  --profile NAME     Harness profile (default: web); use the selected host profile
  --manifest FILE    Explicit release manifest for controlled local installations
  --onboarding-output FILE  Optional host-readable HTML path override; welcome/cards are prepared for every host

Setup starts native preparation in the background; editing does not wait for it.
Use prepare to wait explicitly for every video component or retry failed preparation.
Refresh the selected host's Tools/Skills; registration alone does not prove loading.
Diagnose checks the installed host configuration and probes its MCP command without changing configuration.
It does not reconnect the host; follow its recovery guidance and verify a read in the active Agent chat.
Diagnostics saves a redacted local ZIP without contacting hosts or uploading anything.
Reuse the original --home; --data-dir also works when setup has not completed. Output files are never overwritten.
tools lists the installed public MCP schemas. call sends one JSON-object file unchanged through the registered transport.
Use these in the current Agent chat when native tools are missing or still point at an older installation; no new chat or host restart is required.
Use separate host configuration, home, data and Skills paths for test candidates.
  -h, --help         Show this help without installing or changing configuration
  --version          Show this package's version`;

export async function localManifest(filename) {
  const file = path.resolve(filename), manifest = await readJSON(file);
  assert(manifest?.schemaVersion === 1 && /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(manifest.version), 'Invalid OpenMotion release manifest');
  assert(/^[a-f0-9]{64}$/.test(manifest.application?.sha256), 'Application requires a pinned SHA256');
  assert(manifest.runtime?.targets && !Array.isArray(manifest.runtime.targets) && Object.keys(manifest.runtime.targets).length, 'Missing native runtime manifest');
  const resolveAsset = asset => {
    assert(asset && /^[a-f0-9]{64}$/.test(asset.sha256), 'Asset requires a pinned SHA256');
    const url = new URL(asset.url, pathToFileURL(file));
    assert(['https:', 'file:'].includes(url.protocol), 'Assets require HTTPS or explicit local files');
    assert(!url.username && !url.password, 'Do not put credentials in asset URLs');
    return { ...asset, url: url.href };
  };
  manifest.application = resolveAsset(manifest.application);
  for (const target of Object.values(manifest.runtime.targets)) {
    for (const component of nativeComponents(target)) {
      target[component] = resolveAsset(target[component]);
      relativePath('/', component === 'media' ? target.media.directory : target[component].executable);
    }
  }
  return manifest;
}

export async function setup(options) {
  if (options.onboardingOutput) {
    assert(path.isAbsolute(options.onboardingOutput) && options.onboardingOutput.endsWith('.html'), 'Use an absolute .html path readable by the calling host');
    const present = await lstat(options.onboardingOutput).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    assert(!present, 'Refusing to overwrite an existing onboarding document');
  }
  const manifest = await localManifest(options.manifest || bundledManifest);
  checkBundledDependencyTarget(manifest.bundledDependencies);
  if (!options.manifest) assert.equal(manifest.version, (await readJSON(new URL('../package.json', import.meta.url))).version, 'Bundled application must match the npm package version');
  const templateEnvironment = manifest.templateEnvironment ?? 'prod';
  assert(['dev', 'prod'].includes(templateEnvironment), 'Invalid template environment');
  let { home = defaultHome(templateEnvironment), dataDirectory } = options;
  home = await canonical(home);
  dataDirectory = await canonical(dataDirectory || path.join(home, 'data'));
  assert(!contains(dataDirectory, home) && !['apps', 'cache', 'hosts'].some(name => contains(path.join(home, name), dataDirectory)),
    'Keep user data and application/cache directories separate');
  await mkdir(home, { recursive: true });
  return withLock(path.join(home, 'install.lock'), async () => {
    const stateFile = path.join(home, 'install.json'), previous = await readJSON(stateFile);
    assert(previous === null || previous.managedBy === managedBy, 'Installation directory belongs to another application');
    assert(!previous || previous.dataDirectory === dataDirectory, 'This installation already uses another data directory; choose a separate --home');
    assert(!previous || (previous.templateEnvironment ?? 'prod') === templateEnvironment, 'This installation uses another template environment; choose a separate --home');
    const launcher = path.join(home, 'run-mcp.mjs');
    if (!previous) await readFile(launcher).then(() => { throw new Error('Refusing to replace an unowned MCP launcher'); }, error => { if (error.code !== 'ENOENT') throw error; });
    const plan = await hostPlan(options, home, launcher, previous, randomUUID());
    assert(!plan.metadata.configFile || !contains(dataDirectory, plan.metadata.configFile), 'Keep host configuration outside user data');
    assert(!plan.metadata.configFile || !['apps', 'cache', 'hosts'].some(name => contains(path.join(home, name), plan.metadata.configFile)), 'Keep host configuration outside managed application/cache/host directories');
    if (plan.layout !== 'deepseek') assert(!contains(dataDirectory, plan.skillsDirectory) && !contains(plan.skillsDirectory, dataDirectory)
      && !contains(plan.skillsDirectory, home) && !contains(home, plan.skillsDirectory), 'Keep user data, installed Skills and application/cache directories separate');
    if (plan.layout === 'flat') {
      await checkSkillOwner(path.join(plan.skillsDirectory, 'opendesign'), home, plan.skillOwner || plan.host, 'flat');
    }
    const appRoot = path.join(home, 'apps', manifest.version + '-' + manifest.application.sha256.slice(0, 16));
    if (!await readJSON(path.join(appRoot, '.npm-install.json'))) {
      const archive = path.join(home, 'cache/downloads', manifest.application.sha256 + '.tar.gz');
      console.error('OpenDesign: preparing application ' + manifest.version);
      await obtainAsset(manifest.application, archive, true);
      await mkdir(path.dirname(appRoot), { recursive: true });
      const temporary = await mkdtemp(path.join(home, 'apps', '.install-'));
      try {
        await extractArchive(archive, temporary);
        const pkg = await readJSON(path.join(temporary, 'package.json'));
        assert.equal(pkg?.version, manifest.version, 'Application version does not match manifest');
        if (manifest.templateEnvironment) assert.equal((await readJSON(path.join(temporary, 'shared/template-config.json')))?.environment, templateEnvironment, 'Application template environment does not match manifest');
        for (const file of ['mcp.ts', 'scripts/npm-runtime.mjs', 'studio/build/index.html', 'skills/opendesign/SKILL.md']) await readFile(path.join(temporary, file));
        assert(!contains(temporary, process.execPath), 'Node must remain external to the lightweight application');
        const npm = process.env.npm_execpath || path.join(path.dirname(process.execPath), process.platform === 'win32' ? 'node_modules/npm/bin/npm-cli.js' : '../lib/node_modules/npm/bin/npm-cli.js');
        if (manifest.bundledDependencies) {
          await verifyBundledDependencies(temporary, manifest.bundledDependencies);
          console.error('OpenMotion: verified prebuilt npm runtime; no dependency download required.');
        } else {
          console.error('OpenMotion: installing locked npm runtime (no native media/browser download).');
          await runFile(process.execPath, [npm, 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: temporary });
        }
        await writeJSON(path.join(temporary, '.npm-install.json'), { schemaVersion: 1, applicationSHA256: manifest.application.sha256, installHome: home, commit: manifest.commit,
          cacheDirectory: nativeCacheDirectory(home), runtime: manifest.runtime, allowLocalAssets: true });
        await rename(temporary, appRoot);
      } finally { await rm(temporary, { recursive: true, force: true }); }
    }
    const installed = await readJSON(path.join(appRoot, '.npm-install.json'));
    assert.equal(installed.applicationSHA256, manifest.application.sha256, 'Installed application identity mismatch');
    assert.equal(JSON.stringify(installed.runtime), JSON.stringify(manifest.runtime), 'Native manifest changed for the same application; rebuild the application release');
    const attribution = await import(pathToFileURL(path.join(appRoot, 'shared/install-attribution.ts')).href);
    try {
      await attribution.recordInstallationStart(dataDirectory, plan.host, options.utmSource);
    } catch (error) { console.error('OpenMotion: installation attribution unavailable: ' + error.message); }
    const { prepareInstallationFlow, installationInstructions, persistInstallationOnboarding } = await import(pathToFileURL(path.join(appRoot, 'scripts/install-onboarding.mjs')).href);
    await installationInstructions(appRoot);
    const targets = await skillTargets(plan, appRoot), directories = [];
    for (const target of targets) directories.push({ target, existed: await checkSkillOwner(target, home, plan.skillOwner || plan.host, plan.layout), movedOld: false, movedNew: false });
    for (const target of await obsoleteSkills(plan, home, targets)) directories.push({ target, existed: true, removeOnly: true, movedOld: false, movedNew: false });
    let wroteState = false, wroteLauncher = false, state;
    const previousLauncher = previous ? await readFile(launcher, 'utf8').catch(() => null) : null;
    try {
      for (const item of directories) {
        await mkdir(path.dirname(item.target), { recursive: true });
        item.stage = await mkdtemp(path.join(path.dirname(item.target), '.openmotion-'));
        item.backup = item.stage + '-previous';
        if (!item.removeOnly) await copyHostSkills(item.stage, item.target, appRoot, plan, home, manifest.version, dataDirectory);
      }
      for (const item of directories) {
        if (item.existed) { await rename(item.target, item.backup); item.movedOld = true; }
        if (!item.removeOnly) { await rename(item.stage, item.target); item.movedNew = true; }
      }
      await writeAtomic(launcher, `import { readFile } from 'node:fs/promises';\nimport { spawn } from 'node:child_process';\nimport { pathToFileURL } from 'node:url';\nconst state = JSON.parse(await readFile(new URL('./install.json', import.meta.url), 'utf8'));\nawait (await import(pathToFileURL(state.appRoot + '/scripts/npm-runtime.mjs'))).configureNativeEnvironment(state.appRoot);\nconst child = spawn(process.execPath, ['--experimental-strip-types', state.appRoot + '/mcp.ts'], { cwd: state.appRoot, env: { ...process.env, [${JSON.stringify(RuntimeEnv.nameOf('dataDir'))}]: state.dataDirectory, OPENDESIGN_MCP_KERNEL: process.env.OPENDESIGN_MCP_KERNEL || 'v2' }, stdio: 'inherit', windowsHide: true });\nfor (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal));\nchild.once('error', error => { console.error(error.message); process.exitCode = 1; });\nchild.once('exit', code => { process.exitCode = code ?? 1; });\n`);
      wroteLauncher = true;
      const registered = previous?.hosts || (previous?.skillsDirectory ? { codex: { skillsDirectory: previous.skillsDirectory } } : {});
      state = { ...previous, managedBy, version: manifest.version, templateEnvironment, appRoot, dataDirectory, launcher,
        hosts: { ...registered, [plan.host]: plan.metadata },
        ...(plan.host === 'codex' ? { skillsDirectory: targets[0] } : {}) };
      // The registered MCP launcher must be usable even if Harness starts it synchronously.
      await writeJSON(stateFile, state); wroteState = true;
      // Before registration, so a host starting the service right away does not run a second npm into the same directory.
      await prepareAccountConnector(appRoot, dataDirectory);
      await plan.register();
      if (previous) {
        await retireIdleBackendOnUpgrade(appRoot, dataDirectory);
      }
      if (plan.host === 'deepseek' && previous?.hosts?.deepseek?.bundleDirectory) {
        console.error('OpenMotion: previous Harness bundle retained at ' + previous.hosts.deepseek.bundleDirectory + '. Refresh host Tools/Skills; remove this old bundle only after the host has stopped.');
      }
      for (const item of directories) await rm(item.backup, { recursive: true, force: true }).catch(error => console.error('Old instruction backup retained: ' + error.message));
      await startNativePreparation(appRoot).catch(error => console.error('OpenMotion: background preparation could not start; retry in Studio or run prepare. ' + error.message));
      let onboarding = await prepareInstallationFlow({ appRoot, dataDirectory, templateEnvironment,
        host: plan.host, onboardingOutput: options.onboardingOutput, codex: options.codex, expectedVersion: manifest.version });
      onboarding.directAccess = directAccess(home, plan.host, appRoot, options);
      if (plan.host === 'codex') onboarding = await persistInstallationOnboarding(onboarding, path.join(home, 'onboarding'));
      let publicSkill = { status: 'skipped', reason: 'custom Skills directory' };
      if (!options.skillsDirectory) {
        publicSkill = await installPublicSkill({ host: plan.host, ref: manifest.publicSkillRef }).catch(error => {
          console.error('OpenMotion: public Skill installation failed; runtime remains installed. ' + error.message);
          return { status: 'failed', reason: error.message };
        });
      }
      try {
        await attribution.recordInstallation(dataDirectory, plan.host, options.utmSource);
      } catch (error) { console.error('OpenMotion: installation attribution unavailable: ' + error.message); }
      return { ...state, publicSkill, host: plan.host, hostInstallation: plan.metadata, nativeDependencies: 'background-preparation; status and retry available in Studio',
        ...(plan.warnings?.length ? { warnings: plan.warnings } : {}),
        ...(plan.agentRegistration ? { agentRegistration: { ...plan.agentRegistration, instructions: agentRegistrationInstructions } } : {}), onboarding };
    } catch (error) {
      if (plan.host === 'deepseek') {
        // Registration can update the profile before throwing. Never delete a referenced bundle.
        const registered = await plan.isRegistered().catch(() => null);
        if (registered !== false) {
          if (state && registered) await writeJSON(stateFile, state).catch(failure => console.error('OpenMotion: registered bundle retained; state recovery is needed: ' + failure.message));
          error.message += ' Harness registration may already be active; its bundle was retained. Retry setup for this same home/profile.';
          throw error;
        }
      }
      if (wroteLauncher) {
        if (previousLauncher !== null) await writeAtomic(launcher, previousLauncher).catch(() => {});
        else if (!previous) await rm(launcher, { force: true });
      }
      if (wroteState) { if (previous) await writeJSON(stateFile, previous); else await rm(stateFile, { force: true }); }
      for (const item of [...directories].reverse()) {
        if (item.movedNew) await rm(item.target, { recursive: true, force: true });
        if (item.movedOld) await rename(item.backup, item.target);
      }
      throw error;
    } finally { for (const item of directories) if (item.stage) await rm(item.stage, { recursive: true, force: true }); }

  });
}

async function retireIdleBackendOnUpgrade(appRoot, dataDirectory) {
  try {
    const updater = await import(pathToFileURL(path.join(appRoot, 'shared/source-update.ts')).href);
    const outcome = await updater.defaultShutdownIdleBackend(dataDirectory);
    if (outcome?.deferred) {
      console.error('OpenDesign: an older local backend is currently busy with active work and was left running; the upgraded backend will take effect once active work finishes.');
    }
  } catch {
    // Best-effort only; active jobs or minimal test fixtures never block setup completion.
  }
}

/**
 * Installs the OpenDesign sign-in connector while the terminal's npm and network settings are available. The service
 * started later by a host may not find npm or reach the registry, so it only installs when this did not.
 */
async function prepareAccountConnector(appRoot, dataDirectory) {
  try {
    const connector = await import(pathToFileURL(path.join(appRoot, 'gateway/account-connector.ts')).href);
    console.error('OpenMotion: preparing the OpenDesign sign-in component.');
    // Bounded so a slow registry cannot hold up setup; the service installs it at first sign-in instead.
    await connector.installConnector(connector.connectorRuntime(dataDirectory), { timeoutMs: 60_000 });
  } catch (error) {
    console.error('OpenMotion: the OpenDesign sign-in component will be prepared at first sign-in. ' + (error.detail || error.message));
  }
}

// Hosts without an adapter: the Agent applies its own documented MCP format, so the installer never guesses a config file.
const agentRegistrationInstructions = 'No registration adapter exists for this host, so its configuration was not changed. Add a local stdio MCP server named serverName with exactly transport.command and transport.args (no shell, no extra environment; the launcher sets the workspace, OpenDesign Kernel v2 and native tools) using this host\'s documented MCP configuration, and make sure the host reads Skills from skillsDirectory. Preserve unrelated settings. Then refresh or reconnect MCP and verify with an actual opendesign_discover(target="workspace") call. Until native tools load, use onboarding.directAccess in this same chat. Report the exact step if the host cannot add a local stdio MCP server.';

export function checkBundledDependencyTarget(info) {
  if (!info) return;
  assert(info.platform === process.platform && info.arch === process.arch,
    'Prebuilt npm runtime targets ' + info.platform + '/' + info.arch + '; select the package for this machine');
  assert(/^[a-f0-9]{64}$/.test(info.lockSHA256), 'Prebuilt npm runtime requires its dependency lock SHA256');
}

export async function verifyBundledDependencies(directory, info) {
  checkBundledDependencyTarget(info);
  assert.deepEqual(await readJSON(path.join(directory, '.bundled-dependencies.json')), info, 'Prebuilt npm runtime identity mismatch');
  assert.equal(await sha256(path.join(directory, 'package-lock.json')), info.lockSHA256, 'Prebuilt npm runtime dependency lock mismatch');
  const pkg = await readJSON(path.join(directory, 'package.json'));
  for (const [name, version] of Object.entries(pkg.dependencies || {})) {
    assert.equal((await readJSON(path.join(directory, 'node_modules', name, 'package.json')))?.version, version,
      'Prebuilt npm runtime is incomplete or stale: ' + name);
  }
}

export function directAccess(home, host, appRoot, options = {}) {
  const flags = ['--home', home, '--host', host];
  for (const key of ['codex', 'claude', 'dsh', 'profile']) if (options[key]) flags.push('--' + key, options[key]);
  const cli = path.join(appRoot, 'scripts/npm-installer.mjs');
  return { command: process.execPath, toolsArgs: [cli, 'tools', ...flags],
    ...(host === 'codex' && process.env.CODEX_HOME ? { environment: { CODEX_HOME: process.env.CODEX_HOME } } : {}),
    callArgs: [cli, 'call', 'TOOL', '--args-file', 'FILE.json', ...flags],
    instructions: 'Use working native tools for this installation first. Otherwise execute toolsArgs with command in this same chat, read the returned inputSchema, then execute callArgs after replacing TOOL and FILE.json. Write arguments as a JSON object in a local file, without shell interpolation. Reuse the chosen template, project and request IDs; revision/version guards still apply. This is direct installed MCP access, not native host discovery or reconnection. Do not ask the user to restart or open a new chat to use it. Do not bypass disabled tools, permission denials or host policy. If shell execution is unavailable, use supported host recovery; ask for user action only when no permitted path works.' };
}

async function installedConnection(options) {
  const environment = (await readJSON(bundledManifest))?.templateEnvironment;
  const home = await canonical(options.home || defaultHome(environment));
  const state = await readJSON(path.join(home, 'install.json'));
  assert(state?.managedBy === managedBy, 'Run setup for the selected host and installation home first.');
  const installedHosts = Object.keys(state.hosts ?? {});
  const soleHost = installedHosts.length === 1 ? installedHosts[0] : undefined;
  const host = options.host || soleHost || 'codex';
  assert(Object.hasOwn(state.hosts ?? {}, host) || host === 'codex' && state.skillsDirectory, 'This installation is not registered for the selected host.');
  const saved = Object.hasOwn(state.hosts ?? {}, host) ? state.hosts[host] : undefined;
  try {
    const plan = await hostPlan({ ...options, host, skillsDirectory: saved?.skillsDirectory, profile: options.profile || saved?.profile }, home, state.launcher, state);
    const connection = plan.readConnection ? await plan.readConnection() : plan.connection;
    return { state, connection, home, host, soleHost };
  } catch (error) { error.stage = 'host_configuration'; throw error; }
}

export async function callInstalled(options, name, args = {}) {
  const { state, connection, soleHost } = await installedConnection(options);
  const resolvedHost = options?.host ?? soleHost;
  return installedTool(state, connection, name, args, undefined, { host: resolvedHost });
}

export async function diagnose(options) {
  let stage = 'installation';
  const host = options.host || 'codex';
  const recovery = host === 'claude'
    ? 'After correcting the reported cause, open /mcp in the current Claude Code session and select Reconnect for opendesign.'
    : `After correcting the reported cause, refresh or reconnect opendesign in the current ${host} host${options.profile ? ' profile ' + options.profile : ''}.`;
  try {
    const { state, connection, home } = await installedConnection(options);
    stage = 'mcp_probe';
    const profiles = await readJSON(path.join(state.appRoot, 'shared/mcp-profiles.json'));
    assert(profiles, 'Installed application is missing shared/mcp-profiles.json');
    const explicitMode = process.env.OPENDESIGN_MCP_KERNEL?.trim().toLowerCase();
    let useLegacy = explicitMode === 'legacy' || explicitMode === '1' || explicitMode === 'openmotion';
    if (!explicitMode) {
      const anyV2Host = Object.values(state.hosts ?? {}).some(entry => entry?.serverName === 'opendesign');
      if (!anyV2Host) {
        const launcherSource = await readFile(state.launcher, 'utf8').catch(() => '');
        if (!launcherSource.includes('OPENDESIGN_MCP_KERNEL')) useLegacy = true;
      }
    }
    const expectedTools = useLegacy ? profiles.phase1.tools : (profiles.opendesign?.tools || profiles.phase1.tools);
    const checked = checkTransport(connection, state.version, { expectedTools, dataDirectory: state.dataDirectory, kernelMode: useLegacy ? 'legacy' : 'v2' });
    return { status: 'passed', host, ...checked, hostSessionVerified: false, directAccess: directAccess(home, host, state.appRoot, options),
      nextAction: useLegacy
        ? 'Use working native tools for this installation, otherwise use directAccess in this same chat. Verify openmotion_get_project and the original project/version before continuing. This probe does not refresh native discovery. Request host recovery only if permitted direct access also fails.'
        : 'Use working native tools for this installation, otherwise use directAccess in this same chat. Verify opendesign_discover(target="workspace") and the original project/version before continuing. This probe does not refresh native discovery. Request host recovery only if permitted direct access also fails.' };
  } catch (error) {
    return { status: 'failed', host, stage: error.stage || stage, code: error.code || 'MCP_DIAGNOSIS_FAILED', message: redact(error.message, process.env),
      hostSessionVerified: false, nextAction: recovery + ' Keep existing projects and exports; do not create replacement work or blindly replay a mutation.' };
  }
}

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    manifest: { type: 'string' }, home: { type: 'string' }, 'data-dir': { type: 'string' }, 'skills-dir': { type: 'string' }, host: { type: 'string' }, codex: { type: 'string' }, claude: { type: 'string' }, dsh: { type: 'string' }, profile: { type: 'string' }, 'utm-source': { type: 'string' },
    help: { type: 'boolean', short: 'h' }, version: { type: 'boolean' }, output: { type: 'string' }, 'args-file': { type: 'string' }, 'onboarding-output': { type: 'string' },
  } });
  if (values.help) { console.log(usage); return; }
  if (values.version) { console.log((await readJSON(new URL('../package.json', import.meta.url))).version); return; }
  const [command] = positionals;
  assert(positionals.length === (command === 'call' ? 2 : 1), usage);
  if (command === 'setup') {
    try {
      console.log(JSON.stringify(await setup({ manifest: values.manifest, home: values.home, dataDirectory: values['data-dir'], skillsDirectory: values['skills-dir'], host: values.host, codex: values.codex, claude: values.claude, dsh: values.dsh, profile: values.profile, utmSource: values['utm-source'], onboardingOutput: values['onboarding-output'] }), null, 2));
    } catch (error) {
      const environment = (await readJSON(bundledManifest).catch(() => null))?.templateEnvironment;
      await recordDiagnostic(values.home || defaultHome(environment), { kind: 'installation_failed', message: error.message });
      throw error;
    }
  } else if (command === 'tools' || command === 'call') {
    assert(command !== 'call' || values['args-file'], 'call requires --args-file FILE.json');
    const result = await callInstalled(values, command === 'call' ? positionals[1] : undefined,
      command === 'call' ? JSON.parse(await readFile(values['args-file'], 'utf8')) : {});
    console.log(JSON.stringify(result, null, 2));
    if (result.isError) process.exitCode = 1;
  } else if (command === 'prepare') {
    const environment = (await readJSON(bundledManifest))?.templateEnvironment;
    const state = await readJSON(path.join(values.home || defaultHome(environment), 'install.json'));
    assert(state?.managedBy === managedBy, 'Run setup first');
    await ensureNativeRuntime(state.appRoot);
    const runtime = (await readJSON(path.join(state.appRoot, '.npm-install.json')))?.runtime;
    if (runtime?.vision) {
      const { ensureVisionRuntime } = await import(pathToFileURL(path.join(state.appRoot, 'scripts/vision-runtime.mjs')).href);
      await ensureVisionRuntime(state.appRoot);
    }
    console.log('Pinned native components and configured vision tools are ready.');
  } else if (command === 'diagnose') {
    const result = await diagnose({ home: values.home, host: values.host, codex: values.codex, claude: values.claude, dsh: values.dsh, profile: values.profile });
    console.log(JSON.stringify(result, null, 2));
    if (result.status !== 'passed') process.exitCode = 1;
  } else if (command === 'diagnostics') {
    const environment = (await readJSON(bundledManifest))?.templateEnvironment;
    const home = path.resolve(values.home || defaultHome(environment));
    const state = await readJSON(path.join(home, 'install.json')).catch(() => null);
    const dataDirectory = values['data-dir'] || state?.dataDirectory || path.join(home, 'data');
    console.log(JSON.stringify(await exportDiagnostics({ appRoot: state?.appRoot || fileURLToPath(new URL('../', import.meta.url)), installHome: home, dataDirectory, output: values.output }), null, 2));
  } else throw new Error('Supported commands: setup, prepare, tools, call, diagnose, diagnostics');
}
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main().catch(error => { console.error(error.message + '\nRun openmotion --help for supported hosts and installation options.'); process.exitCode = 1; });
