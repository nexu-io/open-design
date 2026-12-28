import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { canonicalizeJson, compareBetaVersions, parseUpdateFeedV2 } from '../../packages/desktop-core/dist/index.js';
import { verifyUpdateFeedV2 } from '../../packages/desktop-adapters/dist/index.js';
import { plan as betaPlan, requiresProof } from './beta.mjs';
import { check, digest, r2Store, retryPublic, scope } from './next-store.mjs';

const systems = ['darwin', 'win32'];
const targets = feed => systems.flatMap(os => feed[os].targets);
const full = feed => systems.every(os => !feed[os].targets.length || feed[os].percentage === 100);
const versionOf = feed => {
  const versions = new Set(targets(feed).map(t => t.version));
  check(versions.size === 1, 'Expected a single release');
  return targets(feed)[0].version;
};
const json = value => Buffer.from(canonicalizeJson(value));
const hash = value => digest(json(value));
const liveName = 'feed-v2.json', latestName = 'latest.json', journalName = 'rollout.json';
const artifactPath = t => t.version + '/' + t.filename;
const hour = 3600000;

function integer(value, max = Number.MAX_SAFE_INTEGER) {
  check(/^(0|[1-9]\d*)$/.test(value) && Number(value) <= max, 'Invalid integer');
  return Number(value);
}

const options = {
  plan: ['channel', 'tag', 'candidate-run', 'baseline', 'mac', 'windows', 'out'],
  apply: ['plan'],
  promote: ['channel', 'sequence', 'tag', 'mac', 'windows'],
  floor: ['channel', 'sequence', 'min-version'],
  renew: ['channel', 'sequence', 'hours'],
  pause: ['channel', 'sequence', 'os', 'bad-version'],
  rollback: ['channel', 'sequence', 'from-version', 'rollback-to'],
  verify: ['channel', 'sequence'],
};

function argumentsFor([command, ...args]) {
  check(Object.hasOwn(options, command), 'Unknown sync command');
  const names = [...options[command], 'config'];
  if (!['plan', 'verify'].includes(command)) names.push('sha256', 'approval');
  if (!['apply', 'verify'].includes(command)) names.push('at');
  const { values, tokens } = parseArgs({ args, tokens: true, options: {
    ...Object.fromEntries(names.map(name => [name, { type: 'string' }])),
    'dry-run': { type: 'boolean' },
    ...(!['verify', 'pause'].includes(command) ? { recover: { type: 'boolean' } } : {}),
    ...(command === 'renew' ? { 'clear-floor': { type: 'boolean' } } : {}),
  } });
  check(new Set(tokens.map(t => t.name)).size === tokens.length, 'Duplicate option');
  const dry = !!values['dry-run'];
  for (const name of options[command]) {
    if (name === 'out' && dry) continue;
    check(values[name]?.trim(), 'Missing --' + name);
  }
  let saved;
  if (command === 'apply') {
    saved = JSON.parse(readFileSync(join(values.plan, 'plan.json'), 'utf8'));
    check(saved.action === 'apply' && hash(saved) === values.sha256, 'Plan digest mismatch');
  }
  const request = saved?.request ?? Object.fromEntries(options[command].filter(k => k !== 'out').map(k => [k, values[k]]));
  if (values['clear-floor']) request.clearFloor = true;
  check(['test', 'beta'].includes(request.channel), 'Invalid channel');
  return { command, request, saved, values, dry };
}

// The release host supplies an approved candidate and signing service. The plan
// contains only public evidence and digests, never file bodies or transport state.
async function candidateFor(request, ctx) {
  const run = integer(request['candidate-run']);
  check(run > 0, 'Invalid candidate run');
  const c = await ctx.candidate(request.tag, run);
  const { version, tag, files } = betaPlan({ version: c.version, platforms: c.platforms });
  check(tag === request.tag && c.run === run && /^[a-f0-9]{40}$/.test(c.commit) &&
    c.verified === true && c.baseline === request.baseline, 'Candidate evidence mismatch');
  // OpenTV scripts/release/evidence.ts (Apache-2.0) motivated these checks.
  // Use this repository's completed jobs and steps, including both Mac matrix legs.
  const requireStep = (name, step, target) => {
    const matches = c.jobs.filter(job => job.conclusion === 'success' &&
      (target ? job.name.startsWith(name + ' (') && job.name.includes(target) : job.name === name) &&
      job.steps.some(s => s.name === step && s.conclusion === 'success'));
    check(matches.length === 1, 'Missing or ambiguous release evidence');
  };
  requireStep('assemble', 'Verify the entire signed matrix and attach SHA256SUMS');
  requireStep('publish', 'Recheck reviewed draft bytes and publish only as a prerelease');
  if (requiresProof(version)) requireStep('public-check', 'Require proofs and all public installer checks');
  for (const { group, target } of files) {
    if (group === 'apple') requireStep('sign-apple', 'Developer ID, notarization and Gatekeeper', target);
    else requireStep('sign-windows', 'Verify actual installation and uninstall');
  }
  const packages = new Map();
  const artifacts = [];
  function add(filename, bytes) {
    check(Buffer.isBuffer(bytes) && bytes.length && bytes.length <= 2 ** 30, 'Missing or oversized artifact');
    const item = { filename, version, size: bytes.length, sha256: digest(bytes) };
    packages.set(artifactPath(item), bytes);
    artifacts.push(item);
    return item;
  }
  const matrix = { darwin: [], win32: [] };
  // The public release checksum list contains installers only. The host
  // supplies mac-update.mjs evidence for the separate updater-page ZIP.
  const installers = files.map(file => add(file.name, c.files[file.name]));
  for (const [index, file] of files.entries()) {
    const [os, arch] = file.target.split('-');
    let item = installers[index];
    if (os === 'darwin') {
      const name = file.name.replace(/\.dmg$/, '.zip');
      const zip = add(name, c.files[name]);
      const proof = c.updates?.[name];
      check(proof?.dmg === item.sha256 && proof?.zip === zip.sha256, 'Unverified DMG to ZIP mapping');
      item = zip;
    }
    matrix[os].push({ arch, ...item });
  }
  const sums = Buffer.from(installers.map(t => t.sha256 + '  ' + t.filename + '\n').join(''));
  check(sums.equals(c.files.SHA256SUMS), 'Unverified release checksums');
  add('SHA256SUMS', sums);
  return { matrix, packages, evidence: { run, commit: c.commit, artifacts } };
}

function percentages(feed, request, promote) {
  let increased = false;
  for (const [os, field] of [['darwin', 'mac'], ['win32', 'windows']]) {
    const p = integer(request[field], 100);
    const rollout = feed[os];
    check(rollout.targets.length || p === 0, 'Missing platform');
    check(!promote || ((!rollout.paused || p === 0) && p >= rollout.percentage), 'Cannot resume or shrink via promote');
    if (promote && p > rollout.percentage) {
      check(rollout.targets.every(t => request.tag === 'desktop-next-v' + t.version), 'Wrong promotion tag');
      increased = true;
    }
    rollout.percentage = p;
  }
  check(!promote || increased, 'Promotion must increase a percentage');
  check(full(feed) || systems.every(os => !feed[os].minVersion), 'Clear floor before staging');
}

function transition(action, request, current, baseline, candidate, history, at) {
  const feed = current ? structuredClone(current) : {
    schema: 2, product: 'opendesign-next-test', channel: request.channel, sequence: 0,
  };
  feed.sequence++;
  feed.notBeforeMs = at;
  const hours = action === 'renew' ? integer(request.hours, 336) : 336;
  feed.notAfterMs = at + hours * hour;
  if (action === 'apply') {
    check((baseline?.version ?? 'none') === request.baseline, 'Wrong baseline');
    for (const os of systems) {
      const old = current?.[os];
      const next = candidate.matrix[os];
      check(!old || old.targets.every(t => next.some(n => n.arch === t.arch)), 'Cannot drop enabled targets');
      feed[os] = { paused: false, minVersion: old?.minVersion ?? null, revoked: old?.revoked ?? [], targets: next };
    }
    const version = versionOf(feed);
    if (current) {
      check(targets(current).every(t => compareBetaVersions(version, t.version) > 0) &&
        systems.every(os => feed[os].revoked.every(v => compareBetaVersions(version, v) > 0)),
      'Publish a higher repair');
    }
    percentages(feed, request, false);
    check(full(feed) || baseline, 'Missing full baseline');
  } else if (action === 'promote') {
    percentages(feed, request, true);
  } else if (action === 'floor') {
    check(full(feed) && baseline?.version === versionOf(feed), 'Floor requires full release');
    for (const os of systems) {
      if (feed[os].targets.length) feed[os].minVersion = request['min-version'] === 'clear' ? null : request['min-version'];
    }
  } else if (action === 'pause') {
    const bad = request['bad-version'];
    const selected = systems.filter(os => request.os === 'all' || request.os === (os === 'darwin' ? 'mac' : 'windows'));
    check(selected.some(os => feed[os].targets.some(t => t.version === bad)), 'Wrong pause target');
    for (const os of selected) {
      Object.assign(feed[os], { paused: true, percentage: 0, minVersion: null,
        revoked: [...new Set([...feed[os].revoked, bad])] });
    }
  } else if (action === 'rollback') {
    check(baseline?.version === request['from-version'] && history && full(history) &&
      versionOf(history) === request['rollback-to'] && history.sequence <= current.sequence &&
      systems.some(os => current[os].paused), 'Pause and verify rollback history first');
    for (const os of systems) {
      const old = feed[os];
      if (!old.paused) continue;
      check(old.targets.every(t => history[os].targets.some(n => n.arch === t.arch)), 'Missing rollback platform');
      feed[os] = { ...history[os], minVersion: old.minVersion,
        revoked: [...new Set([...old.revoked, ...history[os].revoked])] };
    }
  }
  return parseUpdateFeedV2(feed);
}

class LiveReadbackError extends Error {
  constructor() {
    super('Origin updated, but the new feed is not yet live for users. Verify public feed-v2.json before proceeding.');
  }
}

async function confirmLive(confirm, bytes) {
  try { await confirm(liveName, bytes); }
  catch { throw new LiveReadbackError(); }
}

function access(ctx) {
  const key = scope(ctx);
  const store = ctx.store ?? r2Store(ctx);
  function read(name, limit = 16384) {
    const found = store.get(key(name), limit);
    if (found === null) return null;
    check(found.etag && found.bytes.length <= limit, 'Invalid origin response');
    return found;
  }
  async function confirm(name, bytes) {
    const expected = digest(bytes);
    const cache = name.endsWith('.json') ? 'no-cache' : 'public, max-age=31536000, immutable';
    await retryPublic(async () => {
      const actual = await store.publicDigest(key(name), bytes.length, cache);
      check(actual === expected, 'Public digest mismatch: ' + name);
    }, ctx.backoff);
  }
  async function put(name, bytes, etag = null, publicCheck = true) {
    const cache = name.endsWith('.json') ? 'no-cache' : 'public, max-age=31536000, immutable';
    store.put(key(name), bytes, etag, cache);
    const found = read(name, bytes.length);
    check(found?.bytes.equals(bytes), 'Origin readback mismatch: ' + name);
    if (publicCheck) await confirm(name, bytes);
    return found;
  }
  async function immutable(name, bytes) {
    const found = read(name, bytes.length);
    if (!found) return put(name, bytes);
    check(found.bytes.equals(bytes), 'Immutable object differs: ' + name);
    await confirm(name, bytes);
  }
  async function verifyPackages(feed) {
    for (const os of systems) {
      if (feed[os].paused) continue;
      for (const t of feed[os].targets) {
        const path = artifactPath(t);
        const found = read(path, t.size);
        check(found?.bytes.length === t.size && digest(found.bytes) === t.sha256, 'Origin package mismatch');
        await confirm(path, found.bytes);
      }
    }
  }
  return { read, confirm, put, immutable, verifyPackages };
}

// Historical bytes establish provenance only. Never return these to an installer.
function authenticated(bytes, ctx, time) {
  const at = time ?? JSON.parse(bytes).payload.notBeforeMs;
  return verifyUpdateFeedV2(bytes, ctx.publicKeyPem, ctx.channel, at, null).feed;
}

// The live pointer is the only installation authority. Never wait for an
// unrelated pointer, public cache or journal before revoking a release.
async function pauseRelease({ request, values, dry }, ctx) {
  const { read, put, confirm } = access(ctx);
  const clock = ctx.now ?? Date.now;
  const at = values.at ? integer(values.at) : clock();
  const plan = {
    action: 'pause', channel: request.channel, os: request.os, badVersion: request['bad-version'],
    bucket: ctx.bucket, prefix: ctx.prefix, publicRoot: ctx.publicRoot, keyDigest: digest(ctx.publicKeyPem), at,
  };
  const sha256 = hash(plan);
  integer(request.sequence); // Operator observation only. Never authorize an arbitrary replacement payload.
  if (!dry) check(values.sha256 === sha256 && values.approval?.trim(), 'Approval and matching digest required');

  let stopped;
  for (let attempt = 0; attempt < 4; attempt++) {
    const live = read(liveName);
    check(live, 'Missing live feed');
    const current = authenticated(live.bytes, ctx);
    const expected = live.etag;
    const feed = transition('pause', request, current, null, null, null, at);
    if (ctx.floorEnabled !== true) for (const os of systems) feed[os].minVersion = null;
    check(at <= clock() && clock() < at + hour, 'Expired approval window');
    if (dry) return { plan, sha256, feed };
    const signed = await ctx.sign(structuredClone(feed), { sha256, approval: values.approval });
    check(Buffer.isBuffer(signed) && hash(authenticated(signed, ctx, clock())) === hash(feed), 'Signer mismatch');
    check(clock() < at + hour, 'Expired before pause');
    try {
      stopped = await put(liveName, signed, expected, false);
    } catch (error) {
      // A lost response can mean the write won. Only retry when origin
      // changed, and rebuild from its newly authenticated payload.
      const observed = read(liveName);
      if (!observed || observed.etag === expected) throw error;
      if (!observed.bytes.equals(signed)) continue;
      stopped = observed;
    }
    break;
  }
  check(stopped, 'Pause contention exceeded retry limit');
  const { sequence } = authenticated(stopped.bytes, ctx, clock());
  const feedDigest = digest(stopped.bytes);
  const warnings = [];
  // Revoke stale metadata ETags after the live CAS. A late metadata PUT
  // can win its own race but can no longer switch the signed live feed.
  async function repair(name, build) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const prior = read(name);
      const bytes = build(prior);
      check(read(liveName)?.etag === stopped.etag, 'Superseded pause');
      try { return await put(name, bytes, prior?.etag, false); }
      catch (error) {
        const found = read(name);
        if (!found || found.etag === prior?.etag) throw error;
        if (found.bytes.equals(bytes)) return found;
      }
    }
    throw Error('Metadata contention');
  }
  const published = [];
  let failed = latestName;
  try {
    const latest = await repair(latestName, prior => {
      check(prior && full(authenticated(prior.bytes, ctx)), 'Invalid full baseline');
      // Change the object ETag without altering any signed field. Encode
      // the sequence in JSON whitespace to avoid alternating two old ETags.
      const suffix = sequence.toString(2).replaceAll('0', ' ').replaceAll('1', '\t');
      const bytes = Buffer.from(JSON.stringify(JSON.parse(prior.bytes)) + '\n' + suffix);
      authenticated(bytes, ctx);
      return bytes;
    });
    published.push([latestName, latest.bytes]);
    failed = journalName;
    const journal = await repair(journalName, () => json({
      sequence, sha256, feedDigest, latestDigest: digest(latest.bytes), base: { sequence: sequence - 1 },
    }));
    published.push([journalName, journal.bytes]);
  } catch { warnings.push(failed); }
  await confirmLive(confirm, stopped.bytes);
  for (const [name, bytes] of published) {
    try { await confirm(name, bytes); } catch { warnings.push(name); }
  }
  return { sequence, sha256, warnings, v1: 'unchanged; check separately' };
}

async function run(parsed, ctx) {
  const { command, request, values, saved, dry } = parsed;
  const action = command === 'plan' ? 'apply' : command;
  check(ctx.channel === request.channel, 'Wrong release identity');
  if (action === 'floor') check(ctx.floorEnabled === true, 'Floor disabled');
  const { read, confirm, put, immutable, verifyPackages } = access(ctx);
  const clock = ctx.now ?? Date.now;
  const now = clock();
  if (action === 'pause') return pauseRelease(parsed, ctx);
  const recover = !!(values.recover || saved?.recover);
  const currentObject = read(liveName);
  const current = currentObject && authenticated(currentObject.bytes, ctx,
    recover || ['renew', 'rollback'].includes(action) ? undefined : now);
  const sequence = current?.sequence ?? 0;
  if (action !== 'apply') check(current && sequence === integer(request.sequence), 'Stale sequence');
  const progress = read(journalName);
  const record = progress && JSON.parse(progress.bytes);
  const pending = record?.sequence > sequence && record.base.sequence === sequence;
  const takeover = pending && recover && record.sha256 !== values.sha256;
  const resuming = pending && !takeover;
  check(!recover || pending, 'No interrupted operation');
  if (currentObject) {
    await confirm(liveName, currentObject.bytes);
    check(pending || (record?.sequence === sequence && record.feedDigest === digest(currentObject.bytes)),
      'Feed and rollout disagree');
  } else check(!record || pending, 'Missing live feed');
  const latest = read(latestName);
  let baseline = null;
  if (latest) {
    const pin = authenticated(latest.bytes, ctx);
    check(full(pin), 'Invalid full baseline');
    baseline = { version: versionOf(pin), etag: latest.etag, digest: digest(latest.bytes) };
    await confirm(latestName, latest.bytes);
  }
  if (pending) {
    check(record.base.feedEtag === (currentObject?.etag ?? null) &&
      (hash(baseline) === hash(record.base.baseline) || baseline?.digest === record.latestDigest),
    'Changed pointers during recovery');
  } else {
    check(!current ? !baseline : baseline?.digest === record.latestDigest, 'Unexpected baseline');
    if (progress) await confirm(journalName, progress.bytes);
  }
  if (command === 'verify') {
    check(!resuming, 'Incomplete sync');
    await verifyPackages(current);
    return { sequence, verified: true };
  }
  const at = saved?.at ?? (values.at ? integer(values.at) : now);
  check(Number.isSafeInteger(at) && at <= now && now < at + hour, 'Expired approval window');
  const base = resuming ? record.base : {
    feedEtag: currentObject?.etag ?? null, journalEtag: progress?.etag ?? null,
    sequence, baseline,
  };
  const candidate = action === 'apply' ? await candidateFor(request, ctx) : null;
  let history;
  if (action === 'rollback') {
    const version = request['rollback-to'];
    compareBetaVersions(version, version);
    const path = version + '/full.json';
    const snapshot = read(path);
    check(snapshot, 'Missing history');
    history = authenticated(snapshot.bytes, ctx);
    await confirm(path, snapshot.bytes);
  }
  const evidence = candidate?.evidence ?? null;
  const operation = hash({ action, request, evidence, key: digest(ctx.publicKeyPem), bucket: ctx.bucket });
  check(!recover || operation === record.operation, 'Reapprove only the original operation');
  const original = recover ? record.original : base.baseline;
  const feed = transition(action, request, current, original, candidate, history, at);
  if (pending) feed.sequence = record.sequence + Number(takeover);
  if (request.clearFloor) {
    for (const os of systems) feed[os].minVersion = null;
  }
  check(ctx.floorEnabled === true || systems.every(os => !feed[os].minVersion),
    'Floor disabled: use renew --clear-floor before signing');
  const uniform = new Set(targets(feed).map(t => t.version)).size === 1;
  const advance = ['apply', 'promote', 'rollback'].includes(action) && full(feed) && uniform;
  const githubLatest = await ctx.githubLatest();
  check(typeof githubLatest === 'string' && githubLatest, 'Unknown GitHub Latest');
  const plan = {
    action, request, base, at, feed, githubLatest, evidence, ...(recover ? { recover: true } : {}),
    bucket: ctx.bucket, prefix: ctx.prefix, publicRoot: ctx.publicRoot,
    keyDigest: digest(ctx.publicKeyPem), rollbackTo: base.baseline?.version ?? null,
  };
  const sha256 = hash(plan);
  check(!saved || sha256 === values.sha256, 'Plan changed');
  check(!resuming || record.sha256 === sha256, 'Resume the original plan');
  if (command === 'plan' && !dry) {
    mkdirSync(values.out, { mode: 0o700 });
    writeFileSync(join(values.out, 'plan.json'), json(plan), { flag: 'wx', mode: 0o600 });
  }
  if (!candidate) await verifyPackages(feed);
  if (dry || command === 'plan') return { sha256, plan };
  check(values.sha256 === sha256 && values.approval?.trim(), 'Approval and matching digest required');
  const signed = await ctx.sign(structuredClone(feed), { sha256, approval: values.approval });
  check(Buffer.isBuffer(signed) && hash(authenticated(signed, ctx, clock())) === hash(feed), 'Signer mismatch');
  const feedDigest = digest(signed);
  if (candidate) {
    for (const [name, bytes] of candidate.packages) await immutable(name, bytes);
    await verifyPackages(feed);
  }
  // A previous approval may have written only one of the two snapshots.
  // Keep each exact digest across subsequent reapprovals and lost replies.
  const snapshots = [];
  if (candidate) snapshots.push('feed-v2.json');
  if (advance && action !== 'rollback') snapshots.push('full.json');
  const snapshotDigests = {};
  const missing = [];
  const pinned = {};
  for (const name of snapshots) {
    const path = versionOf(feed) + '/' + name;
    const prior = read(path);
    // A timed-out create may still win after the next approval claims the
    // journal. Carry forward only digests from this same operation and path.
    const expected = recover ? record.snapshotDigests?.[name] ?? record.feedDigest : feedDigest;
    const approved = Array.isArray(expected) ? expected : [expected];
    if (!prior) {
      missing.push(path);
      const candidates = [...new Set([...approved, feedDigest])];
      snapshotDigests[name] = candidates.length === 1 ? feedDigest : candidates;
      pinned[name] = feedDigest;
      continue;
    }
    const previous = authenticated(prior.bytes, ctx);
    const { sequence, notBeforeMs, notAfterMs } = previous;
    const actual = digest(prior.bytes);
    check(approved.includes(actual) &&
      hash(previous) === hash({ ...feed, sequence, notBeforeMs, notAfterMs }), 'Different immutable snapshot');
    await confirm(path, prior.bytes);
    pinned[name] = actual;
    snapshotDigests[name] = resuming ? expected : actual;
  }
  const intent = { sequence: feed.sequence, sha256, base, feedDigest, operation, original,
    latestDigest: advance ? feedDigest : baseline.digest,
    ...(snapshots.length && (!resuming || record.snapshotDigests) ? { snapshotDigests } : {}) };
  check(await ctx.githubLatest() === githubLatest, 'GitHub Latest changed');
  check(clock() < at + hour && (read(liveName)?.etag ?? null) === base.feedEtag, 'Expired or stale operation');
  // Claim the sequence before publishing any timestamped, immutable snapshot.
  // Lost PUT responses are recovered by replaying the exact approved operation.
  let journal = progress;
  if (resuming) {
    check(json(intent).equals(progress.bytes), 'Recovery mismatch');
    await confirm(journalName, progress.bytes);
  } else {
    check(json(intent).length <= 16384, 'Recovery journal exceeds read limit');
    journal = await put(journalName, json(intent), base.journalEtag);
  }
  function ownsJournal() {
    check(read(journalName)?.bytes.equals(json(intent)) && (read(liveName)?.etag ?? null) === base.feedEtag,
      'Concurrent writer');
  }
  for (const path of missing) {
    ownsJournal();
    await immutable(path, signed);
  }
  // Only narrow the journal after each winning object has passed origin
  // and public verification. A lost CAS reply is safe to resume either way.
  if (Object.values(snapshotDigests).some(Array.isArray)) {
    ownsJournal();
    intent.snapshotDigests = pinned;
    await put(journalName, json(intent), journal.etag);
  }
  if (missing.length) {
    check(await ctx.githubLatest() === githubLatest, 'GitHub Latest changed');
    check(clock() < at + hour, 'Expired before switch');
  }
  ownsJournal();
  check((read(latestName)?.etag ?? null) === (baseline?.etag ?? null), 'Concurrent baseline change');
  let expectedLatest = latest;
  if (advance && baseline?.digest !== feedDigest) expectedLatest = await put(latestName, signed, base.baseline?.etag);
  ownsJournal();
  check(read(latestName)?.etag === expectedLatest?.etag, 'Concurrent baseline change');
  check(clock() < at + hour && clock() < feed.notAfterMs, 'Expired before switch');
  const live = await put(liveName, signed, base.feedEtag, false);
  await confirmLive(confirm, live.bytes);
  authenticated(live.bytes, ctx, clock());
  check(await ctx.githubLatest() === githubLatest, 'GitHub Latest changed');
  return { sequence: feed.sequence, sha256, warnings: [] };
}

export async function sync(argv, host) {
  const parsed = argumentsFor(argv);
  const channel = parsed.request.channel;
  check(host.test?.bucket && host.beta?.bucket && host.test.bucket !== host.beta.bucket, 'Separate buckets required');
  const config = host[channel];
  check(config.channel === channel, 'Wrong channel binding');
  scope(config);
  const connection = await host.connect(channel);
  check(connection.channel === channel && connection.bucket === config.bucket, 'Wrong credential binding');
  return run(parsed, { ...connection, ...config });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = process.argv.slice(2);
    const { values } = argumentsFor(args);
    check(values.config, 'Supply an approved release host module with --config');
    const host = await import(pathToFileURL(resolve(values.config)).href);
    console.log(JSON.stringify(await sync(args, host), null, 2));
  } catch (error) {
    // External services can include private data in errors.
    console.error(error instanceof LiveReadbackError ? error.message :
      'Sync failed. Check approval, signed state and readback. Verify before retrying the same plan.');
    process.exitCode = 1;
  }
}
