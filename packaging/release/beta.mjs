import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, createReadStream, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { signedInventory } from './sbom.mjs';
import { rehearsalVersions } from '../rehearsal/version.mjs';

const repo = 'repos/nexu-io/open-design/';
const branch = 'next-beta-publish';
const platforms = [
  { target: 'darwin-arm64', os: 'macos-15', slot: 'arm64', group: 'apple' },
  { target: 'darwin-x64', os: 'macos-15-intel', slot: 'intel', group: 'apple' },
  { target: 'win32-x64', os: 'windows-2025', slot: 'windows', group: 'windows' },
];

class Refusal extends Error {}
function check(ok, message) {
  if (!ok) throw new Refusal(message);
}
const validId = id => Number.isSafeInteger(id) && id > 0;
const sha256 = data => createHash('sha256').update(data).digest('hex');
const output = (name, value) => appendFileSync(process.env.GITHUB_OUTPUT, name + '=' + value + '\n');

// Historic releases have no contemporaneous proof. Keep their update paths intact.
export const requiresProof = version => !/^1\.0\.0-beta\.[1-4]$/.test(version);

export function plan(data) {
  check(data?.version && data.platforms?.length, 'Empty beta manifest. No draft or signing requested');
  const { version, platforms: selected } = data;
  check(Object.keys(data).length === 2 && typeof version === 'string' &&
    /^(?:0|[1-9][0-9]{0,5})(?:\.(?:0|[1-9][0-9]{0,5})){2}-beta\.(?:0|[1-9][0-9]{0,5})$/.test(version),
    'Expected only version X.Y.Z-beta.N and platforms');
  check(!rehearsalVersions.includes(version), 'Rehearsal builds are never public');
  check(Array.isArray(selected) && new Set(selected).size === selected.length &&
    selected.every(group => group === 'apple' || group === 'windows'), 'Invalid platform selection');
  const files = platforms.filter(p => selected.includes(p.group)).map(p => ({
    ...p, name: 'OpenDesign-' + version + '-' + p.target + (p.group === 'apple' ? '.dmg' : '.exe'),
  }));
  return { version, tag: 'desktop-next-v' + version, files };
}

// Never forward gh stderr, JSON error bodies or redirect URLs to the Actions log.
function gh(method, step, args, { input, download } = {}) {
  const delays = [1000, 2000];
  for (let attempt = 0; ; attempt++) {
    // Start each attempt with fresh stdout, including streamed binary downloads.
    const fd = download ? openSync(download, 'wx', 0o600) : undefined;
    let result;
    try {
      result = spawnSync('gh', ['api', '--method', method, ...args], {
        encoding: 'utf8', input, stdio: ['pipe', fd ?? 'pipe', 'pipe'],
      });
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
    if (result.status === 0) return result.stdout;
    const stderr = result.stderr ?? '';
    const status = stderr.match(/\(HTTP ([1-5]\d\d)\)\s*$/m)?.[1] ??
      stderr.match(/^gh: HTTP ([1-5]\d\d)$/m)?.[1];
    const transient = status ? status === '429' || status.startsWith('5') :
      /connection (?:reset|refused)|timed out|i\/o timeout|TLS handshake timeout|context deadline exceeded|no such host|network is unreachable|unexpected EOF|: EOF|error connecting to /i.test(stderr);
    if (method !== 'GET' || !transient || attempt >= delays.length)
      throw new Refusal(method + ' ' + step + ' failed' + (status ? ' (HTTP ' + status + ')' : ''));
    if (download) unlinkSync(download);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delays[attempt]);
  }
}

function api(step, path, method = 'GET', data) {
  const args = [repo + path];
  if (data) args.push('--input', '-', '-H', 'Content-Type: application/json');
  return JSON.parse(gh(method, step, args, { input: JSON.stringify(data) }));
}

function protection(name) {
  const path = 'environments/' + name;
  const info = api('environments', path);
  const policies = api('deployment-branch-policies', path + '/deployment-branch-policies');
  const rule = info.protection_rules?.find(r => r.type === 'required_reviewers');
  const policy = policies.branch_policies?.[0];
  check(info.can_admins_bypass === false && rule?.prevent_self_review === true && rule.reviewers?.length &&
    info.deployment_branch_policy?.custom_branch_policies === true &&
    info.deployment_branch_policy.protected_branches === false && policies.total_count === 1 &&
    policy?.type === 'branch' && policy.name === branch, 'Require independent review, no bypass and exclusive branch');
}

function noTag(tag) {
  const refs = api('matching-refs', 'git/matching-refs/tags/' + tag);
  check(Array.isArray(refs) && !refs.some(r => r.ref.toLowerCase() === 'refs/tags/' + tag), 'Tag already exists');
}

function verifyTag(tag) {
  const ref = api('tag ref', 'git/ref/tags/' + tag);
  check(ref.ref === 'refs/tags/' + tag, 'Unexpected release tag');
  let { object } = ref;
  if (object.type === 'tag' && /^[a-f0-9]{40}$/.test(object.sha)) object = api('annotated tag', 'git/tags/' + object.sha).object;
  check(object.type === 'commit' && object.sha === process.env.GITHUB_SHA, 'Release tag does not match reviewed commit');
}

// GITHUB_TOKEN cannot target workflow changes. The publisher creates the tag separately.
function releaseFields({ tag, version, notes }) {
  return { tag_name: tag, name: 'OpenDesign ' + version,
    body: notes + '\n\nOpenDesign desktop beta · ' + process.env.GITHUB_SHA + ' · run ' + process.env.GITHUB_RUN_ID,
    prerelease: true, make_latest: 'false' };
}

function validateRelease(data, release, id, draft = true) {
  const fields = releaseFields(data);
  check(validId(id) && release.id === id && release.draft === draft && release.prerelease === true &&
    release.tag_name === fields.tag_name &&
    release.name === fields.name && release.body === fields.body && release.author?.login === 'github-actions[bot]' &&
    Array.isArray(release.assets), 'Unexpected release identity, state or commit');
  return release;
}

function createDraft(data) {
  protection(branch + '-signing');
  protection(branch);
  noTag(data.tag);
  const tags = gh('GET', 'releases', ['--paginate', repo + 'releases?per_page=100', '--jq', '.[].tag_name']);
  check(!tags.toLowerCase().split(/\r?\n/).includes(data.tag), 'Release or draft already exists');
  const draft = api('releases', 'releases', 'POST', { ...releaseFields(data), draft: true });
  validateRelease(data, draft, draft.id);
  check(!draft.assets.length, 'Expected an empty draft');
  output('id', draft.id);
  const apple = data.files.filter(f => f.group === 'apple');
  output('apple', apple.length > 0);
  output('windows', data.files.some(f => f.group === 'windows'));
  output('matrix', JSON.stringify({ include: apple }));
}

async function digest(path) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
}

function verifyAsset(asset, expected) {
  check(asset?.state === 'uploaded' && validId(expected.id) && asset.id === expected.id &&
    asset.name === expected.name && asset.size === expected.size && validId(expected.size) &&
    typeof expected.hash === 'string' && /^[a-f0-9]{64}$/.test(expected.hash) &&
    asset.digest === 'sha256:' + expected.hash, 'Unexpected draft asset, size or digest');
}

async function upload(id, path, name) {
  const size = statSync(path).size;
  check(size > 0 && size < 2 ** 31, 'Invalid release asset size');
  const hash = await digest(path);
  const url = 'https://uploads.github.com/' + repo + 'releases/' + id + '/assets?name=' + name;
  const asset = JSON.parse(gh('POST', 'release assets', [url, '--input', path,
    '-H', 'Content-Type: application/octet-stream', '-H', 'Content-Length: ' + size]));
  const expected = { id: asset.id, name, size, hash };
  verifyAsset(asset, expected);
  return expected;
}

function checkAssets(draft, expected) {
  check(draft.assets.length === expected.length, 'Unexpected number of assets');
  for (const file of expected) {
    verifyAsset(draft.assets.find(a => a.name === file.name), file);
  }
}

async function verifyInventory(draft, expected, prefix = 'verified-') {
  checkAssets(draft, expected);
  for (const file of expected) {
    const path = join(process.env.RUNNER_TEMP, prefix + file.name);
    gh('GET', 'release assets', [repo + 'releases/assets/' + file.id, '-H', 'Accept: application/octet-stream'],
      { download: path });
    check(statSync(path).size === file.size && await digest(path) === file.hash, 'Downloaded asset mismatch');
  }
}

function reviewedText(path) {
  const result = spawnSync('git', ['show', process.env.GITHUB_SHA + ':' + path], { encoding: 'utf8' });
  check(result.status === 0, 'Cannot read reviewed ' + path);
  return result.stdout;
}

function reviewedIdentity(group, { appleTeamId, windowsPublisher }) {
  // Direct draft upload needs no CMS recipient. Use the same reviewed signer pins as the rehearsal.
  if (group === 'apple') {
    check(typeof appleTeamId === 'string' && /^[A-Z0-9]{10}$/.test(appleTeamId), 'Invalid Apple team');
    return ['team', appleTeamId];
  }
  check(typeof windowsPublisher === 'string' && windowsPublisher.trim() && windowsPublisher === windowsPublisher.trim() &&
    !/[\r\n*?]|^CN=/i.test(windowsPublisher), 'Invalid Windows publisher');
  return ['publisher', windowsPublisher];
}

async function main(command, target) {
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    process.env.GITHUB_EVENT_NAME === 'push' && process.env.GITHUB_REPOSITORY === 'nexu-io/open-design' &&
    process.env.GITHUB_REF === 'refs/heads/' + branch && process.env.GITHUB_RUN_ATTEMPT === '1' &&
    /^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA) && validId(Number(process.env.GITHUB_RUN_ID)) &&
    process.env.GH_TOKEN, 'Expected the first hosted push attempt in the release repository');
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH));
  check(event.deleted === false && event.ref === process.env.GITHUB_REF && event.after === process.env.GITHUB_SHA,
    'Expected a non-deletion push to the exact release branch');
  const data = plan(JSON.parse(reviewedText('packaging/release/beta.json')));
  check(requiresProof(data.version), 'Cannot issue proofs for historic betas');
  data.notes = reviewedText('packaging/release/NOTES.md').trimEnd();
  check(data.notes, 'Empty packaging/release/NOTES.md');
  const pins = JSON.parse(reviewedText('packaging/rehearsal/public.json'));
  for (const file of data.files) reviewedIdentity(file.group, pins);
  if (command === 'draft') return createDraft(data);
  const id = Number(process.env.DRAFT_ID);
  check(validId(id), 'Missing draft ID');
  const current = () => validateRelease(data, api('releases', 'releases/' + id), id);

  if (command === 'prepare' || command === 'upload') {
    const file = data.files.find(f => f.target === target);
    check(file, 'Platform outside reviewed plan');
    protection(branch + '-signing');
    const draft = current();
    check(!draft.assets.some(a => a.name === file.name), 'Refusing to replace an asset');
    if (command === 'prepare') {
      output(...reviewedIdentity(file.group, pins));
      const path = 'apps/desktop/package.json';
      const manifest = JSON.parse(readFileSync(path));
      writeFileSync(path, JSON.stringify({ ...manifest, version: data.version }, null, 2) + '\n');
      return;
    }
    const path = file.group === 'apple' ? 'out/rehearsal/OpenDesign.dmg' : 'out/rehearsal/installer/OpenDesign-Setup.exe';
    const asset = await upload(id, path, file.name);
    const record = JSON.stringify({ ...asset, inventory: signedInventory(file, data.version, asset.hash) });
    check(record.length < 32000, 'Inventory exceeds the Windows verification input limit');
    output(file.slot, record);
    return;
  }

  check(command === 'assemble' || command === 'publish', 'Unexpected release step');
  const signed = { arm64: process.env.SIGNED_ARM64, intel: process.env.SIGNED_INTEL, windows: process.env.SIGNED_WINDOWS };
  const expected = data.files.map(file => {
    check(signed[file.slot], 'Missing signing output for ' + file.target);
    const evidence = JSON.parse(signed[file.slot]);
    check(evidence?.name === file.name && evidence.inventory, 'Unexpected signing output for ' + file.target);
    return evidence;
  });
  const sums = expected.map(f => f.hash + '  ' + f.name + '\n').join('');
  if (command === 'assemble') {
    await verifyInventory(current(), expected);
    const path = join(process.env.RUNNER_TEMP, 'SHA256SUMS');
    writeFileSync(path, sums, { flag: 'wx' });
    const asset = await upload(id, path, 'SHA256SUMS');
    checkAssets(current(), [...expected, asset]);
    output('sums', asset.id);
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, 'Review draft ' + id + ' · ' + data.tag + ' · ' +
      process.env.GITHUB_SHA + '\n\n```\n' + sums + '```\n');
    return;
  }

  protection(branch);
  expected.push({ id: Number(process.env.SUMS_ID), name: 'SHA256SUMS', size: Buffer.byteLength(sums), hash: sha256(sums) });
  await verifyInventory(current(), expected);
  const latest = api('latest release', 'releases/latest').id;
  check(validId(latest), 'Missing Latest release ID');
  checkAssets(current(), expected);
  verifyTag(data.tag);
  const result = api('releases', 'releases/' + id, 'PATCH', { draft: false, prerelease: true, make_latest: 'false' });
  verifyTag(data.tag);
  check(api('latest release', 'releases/latest').id === latest, 'Latest release ID changed after publication');
  checkAssets(validateRelease(data, result, id, false), expected);
  await verifyInventory(validateRelease(data, api('releases', 'releases/' + id), id, false), expected, 'public-');
  console.log('Verified prerelease https://github.com/nexu-io/open-design/releases/tag/' + data.tag);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(...process.argv.slice(2)).catch(error => {
    console.error(error instanceof Refusal ? error.message : 'Beta operation failed. Check configuration and evidence.');
    process.exitCode = 1;
  });
}
