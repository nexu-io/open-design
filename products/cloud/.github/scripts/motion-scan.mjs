import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile, chmod } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { download, runFile, sha256, writeJSON } from '../../scripts/runtime-assets.mjs';
import { checkReleaseVersion, releaseTemplateEnvironment } from '../../scripts/release-version.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
export const scannerVersion = '8.30.1';
const scannerHashes = {
  'linux_x64': '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb',
  'darwin_arm64': 'b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5',
};

export async function installScanner(directory) {
  const target = `${process.platform}_${process.arch}`;
  assert(scannerHashes[target], 'Use the supported Linux x64 or Mac arm64 scanner runner');
  await mkdir(directory, { recursive: true });
  const archive = path.join(directory, 'gitleaks.tar.gz');
  await download({ url: `https://github.com/gitleaks/gitleaks/releases/download/v${scannerVersion}/gitleaks_${scannerVersion}_${target}.tar.gz`, sha256: scannerHashes[target] }, archive);
  await runFile('tar', ['-xzf', archive, '-C', directory, 'gitleaks']);
  const binary = path.join(directory, 'gitleaks'); await chmod(binary, 0o755);
  return binary;
}

// tar terminates its listings with LF on Linux and CRLF on Windows, so every line is normalised
// before the safety rules run; a stray \r must not read as a forbidden control character.
// tar terminates its listing with CRLF on Windows, so a trailing CR is removed per line before the
// safety rules run. Only the terminator is stripped: a CR inside an entry name is still a control
// character, and the assertions below have to reject it.
const listingLines = listing => listing.trim().split('\n').map(line => line.endsWith('\r') ? line.slice(0, -1) : line);

export function archivePaths(listing) {
  const names = listingLines(listing);
  assert(names.length && names.length < 20_000, 'Archive has too many entries');
  for (const name of names) {
    assert(name && !/[\\\x00-\x1f]/.test(name) && !path.posix.isAbsolute(name) && !/^[a-z]:/i.test(name)
      && !name.split('/').includes('..'), 'Unsafe archive entry');
  }
  return names;
}

export async function unpackChecked(archive, directory, run = runFile) {
  assert((await lstat(archive)).size < 150 * 1024 * 1024, 'Archive exceeds release size limit');
  let expanded = 0;
  for await (const chunk of createReadStream(archive).pipe(createGunzip())) {
    expanded += chunk.length; assert(expanded < 350 * 1024 * 1024, 'Expanded archive exceeds release size limit');
  }
  archivePaths(await run('tar', ['-tzf', archive]));
  const details = listingLines(await run('tar', ['-tvzf', archive]));
  assert(details.every(line => /^[-d]/.test(line)), 'Archive links and special files are forbidden');
  await mkdir(directory, { recursive: true });
  await run('tar', ['-xzf', archive, '-C', directory]);
}

export function privacyFindings(name, text, kind = 'source') {
  const findings = [], add = rule => findings.push({ path: name, rule });
  // Public DEV routing and synthetic redaction fixtures are intentional, not credentials or employee paths.
  if (name === 'shared/prism-publication.ts' || name === './shared/prism-publication.ts') text = text.replace(/https:\/\/r\.powerformer\.net/g, 'https://dev.example.invalid');
  if (kind === 'source') {
    const testPartitionUrls = {
      'services/opendesign-api/src/runtime.ts': /https:\/\/open-design-cloud\.powerformer\.net/g,
      'services/opendesign-api/tests/runtime.test.ts': /https:\/\/open-design-cloud\.powerformer\.net/g,
      'services/opendesign-api/tests/mcp-handlers.test.ts': /https:\/\/open-design-cloud\.powerformer\.net/g,
      'services/opendesign-api/tests/external-mcp.test.ts': /https:\/\/open-design-cloud\.powerformer\.net/g,
      'services/opendesign-api/src/auth/platform-assertion.ts': /https:\/\/apps(?:-test|\.open-design)\.powerformer\.net/g,
      'services/opendesign-api/tests/platform.test.ts': /https:\/\/apps(?:-test|\.open-design)\.powerformer\.net/g,
    };
    if (testPartitionUrls[name]) text = text.replace(testPartitionUrls[name], 'https://test-partition.example.invalid');
    const fixtures = {
      'studio/src/components/feedback/projectProvenance.test.ts': /\/Users\/me\/x/g,
      'studio/src/player/store/previewQualitySlice.test.ts': /\/Users\/a\/film\.mp3/g,
      'studio/src/telemetry/breadcrumbs.test.ts': /\/Users\/someone\/(?:private\/path\.html|project\.ts)/g,
      'services/opendesign-api/tests/observability-m2.test.ts': /\/Users\/someone\/project/g,
    };
    if (fixtures[name]) text = text.replace(fixtures[name], '/synthetic/redaction-fixture');
  }
  // Only the credential-free root .npmrc scoped to @powerformer-internal is exempt in source checkouts
  // (never in release packages, nested directories, or with auth tokens/extra lines).
  const approvedRootNpmrcContentDigest = '6bce533aec81d7403764783468116b1bcbd2c944b86d8d09206ce166955792bb';
  const approvedInternalRegistryUrlDigest = 'dc557a7b886920253ee316c524febc4c40178bb9715f01da61ec457465598dae';
  const isApprovedRootNpmrc = kind === 'source'
    && name === '.npmrc'
    && createHash('sha256').update(text.trim()).digest('hex') === approvedRootNpmrcContentDigest;
  if (/(?:^|\/)(?:outputs|research|node_modules|\.artifacts|\.motion-data(?:-dev)?)(?:\/|$)/.test(name)
    || (/(?:^|\/)(?:\.npmrc|\.DS_Store|id_rsa|id_ed25519)$/.test(name) && !isApprovedRootNpmrc)
    || /\.(?:log|pem|key|p12|pfx)$/.test(name)) add('private-file');
  if (/(?:^|\/)\.env(?:\.|$)/.test(name) && !(kind === 'source' && /(?:^|\/)\.env\.(?:example|development)$/.test(name))) add('environment-file');
  // Only the owner-approved public Feishu invitation in the product READMEs, the shared community link and its
  // bundled Studio asset is exempt. Pin the complete URL by digest so adjacent private URLs and changed invitations fail.
  const publicCommunityFiles = [
    'README.md',
    'README.zh-CN.md',
    'README.ja.md',
    'docs/README.zh-CN.md',
    'docs/README.ja.md',
    'studio/src/motion/CommunityLink.tsx',
    'packages/opentv-studio/web/src/components/common/CommunityChat.tsx',
  ];
  const approvedCommunityDigests = new Set([
    'cdaa2df32c0d9bf45afbca7946308385962fef9b104b6962196172e797fd9bc7',
    'f04f6e59a4f4f65f45387998a146092e5046654c5224d519105ae61f5dc8ca3c',
  ]);
  // The npm installer archive keeps the same files under its single `package/` root.
  const publicCommunityFile = kind === 'package' ? name.replace(/^package\//, '') : name;
  const isBundledStudioAsset = /^studio\/build\/editor-assets\/[^/]+\.js$/.test(publicCommunityFile);
  const publicCommunity = publicCommunityFiles.includes(publicCommunityFile) || isBundledStudioAsset;
  const urls = text.match(/https?:\/\/[^\s"'<>)]*/gi) || [];
  const approvedBundledCollectorDigests = new Set([
    // Owner-approved public Tracert browser collector endpoint embedded inside @powerformer/tracert.
    '01324266d31db8b1c48c229933538e72f57a7025dd585776f57973b6ff35ac9e',
  ]);
  if (urls.some(url => {
    if (!/(?:powerformer\.(?:net|com)|feishu\.(?:cn|com)|larksuite\.com)/i.test(url)) return false;
    const digest = createHash('sha256').update(url).digest('hex');
    if (isApprovedRootNpmrc && digest === approvedInternalRegistryUrlDigest) return false;
    if (publicCommunity && approvedCommunityDigests.has(digest)) return false;
    if (isBundledStudioAsset && approvedBundledCollectorDigests.has(digest)) return false;
    return true;
  })) add('internal-link');
  if (/\/(?:Users|home)\/[a-zA-Z0-9_.-]+\/|[a-z]:\\Users\\[^\\\s]+\\|\/var\/folders\//i.test(text)) add('personal-path');
  return findings;
}

async function policySHA256() {
  return createHash('sha256')
    .update(await readFile(path.join(root, '.github/gitleaks.toml')))
    .update(await readFile(fileURLToPath(import.meta.url)))
    .digest('hex');
}

async function runGitleaks(directory, binary, findings) {
  const work = await mkdtemp(path.join(os.tmpdir(), 'motion-secrets-'));
  try {
    const report = path.join(work, 'secrets.json'), ignore = path.join(work, 'empty.ignore'); await writeFile(ignore, '');
    const env = { ...process.env }; delete env.GITLEAKS_CONFIG; delete env.GITLEAKS_CONFIG_TOML;
    let failure;
    try { await runFile(binary, ['dir', directory, '--no-banner', '--redact', '--ignore-gitleaks-allow', '--gitleaks-ignore-path', ignore,
      '--config', path.join(root, '.github/gitleaks.toml'), '--report-format', 'json', '--report-path', report], { cwd: work, env }); }
    catch (error) { failure = error; }
    let secrets;
    try { secrets = JSON.parse(await readFile(report, 'utf8')); }
    catch { throw new Error('Credential scanner did not produce a valid report'); }
    for (const hit of secrets) findings.push({ path: path.relative(directory, hit.File), rule: hit.RuleID, line: hit.StartLine });
    assert(!failure || secrets.length, 'Credential scanner failed before completing');
    // Never expose matched values or the scanner's raw stdout/report.
    if (findings.length) throw new Error('Release content rejected: ' + JSON.stringify(findings));
  } finally { await rm(work, { recursive: true, force: true }); }
}

function stageTrackedFile(sourceFile, destination) {
  try { linkSync(sourceFile, destination); }
  catch (error) {
    if (error && ['EXDEV', 'EPERM', 'EACCES', 'ENOTSUP', 'EOPNOTSUPP', 'EMLINK'].includes(error.code)) {
      copyFileSync(sourceFile, destination);
    } else {
      throw error;
    }
  }
}

async function scanTree(directory, kind, binary) {
  const findings = []; let files = 0, bytes = 0;
  const visit = (dir, prefix = '') => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const name = prefix + entry.name, filename = path.join(dir, entry.name);
      assert(!entry.isSymbolicLink(), 'Release scan does not follow links');
      if (entry.isDirectory()) visit(filename, name + '/');
      else {
        assert(entry.isFile(), 'Special file in release');
        const data = readFileSync(filename); files++; bytes += data.length;
        assert(bytes < 350 * 1024 * 1024 && files < 20_000, 'Expanded release exceeds scan limit');
        findings.push(...privacyFindings(name, data.includes(0) ? '' : data.toString('utf8'), kind));
      }
    }
  };
  visit(directory);
  await runGitleaks(directory, binary, findings);
  return { status: 'passed', kind, files, bytes, scanner: `gitleaks-${scannerVersion}`, policySHA256: await policySHA256() };
}

export async function scanSource(source, binary) {
  const names = (await runFile('git', ['ls-files', '-z'], { cwd: source, maxStdout: 64 * 1024 * 1024 })).split('\0').filter(Boolean);
  const work = await mkdtemp(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'motion-source-scan-'));
  try {
    // Preserve per-unit size/file limits and privacy checks for every game and
    // release unit while invoking gitleaks once over all staged tracked files
    // instead of spawning hundreds of sequential scanner processes.
    const unitStats = new Map();
    const directories = new Set();
    const findings = [];
    let totalFiles = 0, totalBytes = 0;
    for (const name of names) {
      assert(!name.split('/').includes('..') && !path.isAbsolute(name), 'Unsafe tracked path');
      const file = path.join(source, name); assert(lstatSync(file).isFile(), 'Tracked links are forbidden');
      let unit = 'source';
      if (name.startsWith('docs/readme/')) unit = 'gallery';
      if (name.startsWith('library/skills/')) unit = 'skills';
      if (name.startsWith('library/templates/catalog/')) unit = 'catalog';
      if (name.startsWith('examples/')) unit = 'examples';
      if (name.startsWith('templates/games/')) unit = 'games-' + name.split('/')[2];
      const data = readFileSync(file);
      totalFiles++; totalBytes += data.length;
      const stats = unitStats.get(unit) ?? { files: 0, bytes: 0 };
      stats.files++; stats.bytes += data.length;
      unitStats.set(unit, stats);
      assert(stats.bytes < 350 * 1024 * 1024 && stats.files < 20_000, 'Expanded release exceeds scan limit');
      findings.push(...privacyFindings(name, data.includes(0) ? '' : data.toString('utf8'), 'source'));
      const destination = path.join(work, name);
      const directory = path.dirname(destination);
      if (!directories.has(directory)) {
        mkdirSync(directory, { recursive: true });
        directories.add(directory);
      }
      stageTrackedFile(file, destination);
    }
    await runGitleaks(work, binary, findings);
    return { status: 'passed', kind: 'source', files: totalFiles, bytes: totalBytes,
      scanner: `gitleaks-${scannerVersion}`, policySHA256: await policySHA256() };
  } finally { await rm(work, { recursive: true, force: true }); }
}

export async function scanPackage(tgz, binary) {
  const work = await mkdtemp(path.join(os.tmpdir(), 'motion-package-scan-'));
  try {
    await unpackChecked(tgz, path.join(work, 'outer'));
    const outer = path.join(work, 'outer/package');
    const pkg = JSON.parse(await readFile(path.join(outer, 'package.json')));
    assert.equal(pkg.name, '@openmotion/app'); assert.equal(pkg.private, false);
    const manifest = JSON.parse(await readFile(path.join(outer, 'payload/release-npm.json')));
    assert.equal(manifest.format, 'npm'); assert.equal(manifest.templateEnvironment, releaseTemplateEnvironment(pkg.version)); assert.equal(manifest.version, pkg.version);
    const appName = manifest.application.url.replace(/^\.\//, ''); assert.equal(path.basename(appName), appName);
    const appArchive = path.join(outer, 'payload', appName); assert.equal(await sha256(appArchive), manifest.application.sha256);
    await unpackChecked(appArchive, path.join(work, 'application'));
    assert.equal(await sha256(path.join(work, 'application/package-lock.json')), manifest.locks.npm);
    assert.equal(await sha256(path.join(work, 'application/scripts/runtime-lock.json')), manifest.locks.native);
    const applicationPkg = JSON.parse(await readFile(path.join(work, 'application/package.json'))); assert.equal(applicationPkg.version, pkg.version);
    const templates = JSON.parse(await readFile(path.join(work, 'application/shared/template-config.json')));
    assert.equal(templates.environment, manifest.templateEnvironment, 'Application template defaults differ from the manifest');
    const reports = await Promise.all([scanTree(path.join(work, 'outer'), 'package', binary), scanTree(path.join(work, 'application'), 'package', binary)]);
    return { status: 'passed', version: pkg.version, tgzSHA256: await sha256(tgz), applicationSHA256: manifest.application.sha256, reports };
  } finally { await rm(work, { recursive: true, force: true }); }
}

export async function scanPluginPackage(tgz, binary) {
  const work = await mkdtemp(path.join(os.tmpdir(), 'motion-dsh-scan-'));
  try {
    await unpackChecked(tgz, work);
    const pkg = JSON.parse(await readFile(path.join(work, 'package/package.json')));
    assert.equal(pkg.name, 'openmotion-dsh');
    checkReleaseVersion(pkg.version);
    return { ...await scanTree(work, 'package', binary), version: pkg.version, tgzSHA256: await sha256(tgz) };
  } finally { await rm(work, { recursive: true, force: true }); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, input, output, binary] = process.argv.slice(2);
  if (command === 'install') console.log(await installScanner(path.resolve(input)));
  else {
    assert(['source', 'package', 'plugin'].includes(command) && input && output && binary, 'Usage: motion-scan.mjs source|package|plugin <input> <report> <gitleaks>');
    const scan = { source: scanSource, package: scanPackage, plugin: scanPluginPackage }[command];
    await writeJSON(output, await scan(path.resolve(input), binary));
    console.log('Release content scan passed');
  }
}
