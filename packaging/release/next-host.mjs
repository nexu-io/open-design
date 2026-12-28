// Trusted entry point from the reviewed operations ref. Never import code from
// the deployment payload, proof artifacts, candidate commit or plan directory.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { canonicalizeJson, signPolicyEnvelope, verifySignedEnvelope } from '../../packages/desktop-core/dist/index.js';
import { signUpdateFeedV2, verifyUpdateFeedV2 } from '../../packages/desktop-adapters/dist/index.js';
import { source } from '../../apps/desktop/dist/update-source.js';
import { api, candidate, downloadProof, payload } from './next-candidate.mjs';
import { check, digest, r2Store, roots } from './next-store.mjs';
import { withWriter } from './next-writers.mjs';
import { sync } from './next-sync.mjs';

// Pin both environment bindings without putting physical names in public plans.
// Only the selected transport receives the actual bucket and credentials.
const pins = {
  test: '7ffece2e4a441607fbbc1e14a0aeb85a9bf0f8858cc31480a661c1f1f014cedb',
  beta: 'a8261a3f8e6fc6f9cbbf70b57cb4f39c67e981175222ee5bfe3a5301f519ccde',
};
function descriptor(channel) {
  return { channel, prefix: 'next/', publicRoot: roots[channel], bucket: pins[channel].slice(0, 63) };
}
export const test = descriptor('test'), beta = descriptor('beta');
const hash = object => digest(canonicalizeJson(object));
const context = (request, feed) => ({ purpose: 'next-sync-approval-v1', request: hash(request), feed: hash(feed) });

export function approve(preview, expected, key, publicKeyPem = source.publicKeyPem) {
  const { request, feed } = preview;
  check(hash(preview) === expected && feed.channel === request.channel &&
    !(feed.channel === 'beta' && (feed.darwin.minVersion || feed.win32.minVersion)), 'Unapproved preview');
  const bytes = signUpdateFeedV2(feed, key);
  verifyUpdateFeedV2(bytes, publicKeyPem, request.channel, Date.now(), null);
  return { ...request, signed: JSON.parse(bytes),
    approval: signPolicyEnvelope(context(request, feed), key, 'primary', 'generic') };
}

export function receipt(request, signed, approval, publicKeyPem) {
  return (feed, grant) => {
    check(grant.sha256 === request.sha256 && grant.approval === hash(approval) &&
      approval.keyId === 'primary' && verifySignedEnvelope(approval, publicKeyPem, 'generic') &&
      hash(approval.payload) === hash(context(request, feed)), 'Unapproved operation');
    const bytes = Buffer.from(canonicalizeJson(signed));
    const verified = verifyUpdateFeedV2(bytes, publicKeyPem, request.channel, Date.now(), null);
    check(hash(verified.feed) === hash(feed), 'Signed feed changed');
    return bytes;
  };
}

export function matchesRoot(channel, value) {
  const root = roots[channel];
  if (!root) return false;
  const { origin } = new URL(root);
  return [root, origin, origin + '/'].includes(value);
}

function transport(channel) {
  const bucket = process.env.R2_BUCKET;
  const endpoint = process.env.R2_ENDPOINT;
  const env = { PATH: process.env.PATH, AWS_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
    AWS_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY, AWS_REQUEST_CHECKSUM_CALCULATION: 'when_required' };
  check(digest(bucket) === pins[channel] && matchesRoot(channel, process.env.PUBLIC_ROOT) &&
    env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY, 'Incorrect environment binding');
  return r2Store({ ...descriptor(channel), bucket, endpoint, env });
}

export function connect(channel) {
  const input = payload();
  const { signed, approval, ...request } = input;
  const branch = channel === 'test' ? 'next-beta-rehearsal' : 'next-beta-publish';
  check(process.env.GITHUB_REF === 'refs/heads/' + branch && input.channel === channel &&
    process.env.GITHUB_RUN_ATTEMPT === '1' && process.env.RUNNER_ENVIRONMENT === 'github-hosted',
  'Wrong operations ref');
  let evidence;
  return {
    ...descriptor(channel), publicKeyPem: source.publicKeyPem, store: transport(channel),
    sign: receipt(request, signed, approval, source.publicKeyPem),
    floorEnabled: channel === 'test' && input.action === 'floor',
    githubLatest() {
      const latest = api('releases/latest');
      check(Number.isSafeInteger(latest.id) && latest.tag_name && !latest.draft && !latest.prerelease, 'Unknown Latest');
      return hash([latest.id, latest.tag_name]);
    },
    candidate(tag, run) {
      check(tag === input.args.tag && run === Number(input.args['candidate-run']), 'Candidate changed');
      if (!evidence) {
        const directory = mkdtempSync(join(tmpdir(), 'next-evidence-'));
        downloadProof(input.bundle ?? Number(process.env.GITHUB_RUN_ID), directory, process.env.GITHUB_SHA, branch);
        evidence = candidate(input, directory).finally(() => rmSync(directory, { recursive: true, force: true }));
      }
      return evidence;
    },
  };
}

const fields = {
  plan: ['tag', 'candidate-run', 'baseline', 'mac', 'windows'],
  promote: ['sequence', 'tag', 'mac', 'windows'],
  pause: ['sequence', 'os', 'bad-version'],
  renew: ['sequence', 'hours'],
  floor: ['sequence', 'min-version'],
  rollback: ['sequence', 'from-version', 'rollback-to'],
  verify: ['sequence'],
};

// Reconstruct the approved plan against fresh origin metadata. Paths, code,
// transport settings and the verification key are never operator inputs.
export async function operate(input, connection, run, sha) {
  const { signed, approval, ...request } = input;
  const { channel, action, args } = request;
  const command = action === 'apply' ? 'plan' : action;
  const writing = !!signed;
  check(Object.hasOwn(fields, command) && ['beta', 'test'].includes(channel) && connection.channel === channel &&
    (!writing || (action !== 'plan' && action !== 'verify' && request.sha === sha && request.at)) &&
    (action !== 'apply' || writing), 'Invalid operation');
  const allowed = ['channel', 'action', 'args'];
  if (command === 'plan') allowed.push('commit', 'sums', 'bundle', 'interruptAfterJournal');
  if (command === 'renew') allowed.push('clearFloor');
  if (!['verify', 'pause'].includes(command)) allowed.push('recover');
  if (writing) allowed.push('sha', 'sha256', 'at');
  check(Object.keys(request).every(k => allowed.includes(k)) &&
    ['recover', 'clearFloor', 'interruptAfterJournal'].every(k => !(k in request) || request[k] === true) &&
    (!request.interruptAfterJournal || channel === 'test'), 'Invalid request fields');
  const argv = [command, '--channel', channel];
  check(Object.keys(args).length === fields[command].length, 'Invalid arguments');
  for (const name of fields[command]) {
    const value = args[name];
    check(typeof value === 'string' && /^[a-z0-9][a-z0-9.-]{0,79}$/.test(value), 'Invalid option');
    argv.push('--' + name, value);
  }
  if (request.recover) argv.push('--recover');
  if (request.clearFloor) argv.push('--clear-floor');
  const store = connection.store;
  // A signed test-only drill loses the first journal acknowledgement. The
  // ordinary resume path sees that journal and skips its creation on retry.
  const selected = request.interruptAfterJournal ? {
    ...store,
    put(path, ...rest) {
      store.put(path, ...rest);
      if (path === 'next/rollout.json') throw Error('Rehearsal interrupted after journal PUT');
    },
  } : store;
  const host = { test, beta, connect: () => ({
    ...connection, store: selected, sign: receipt(request, signed, approval, connection.publicKeyPem),
  }) };
  const execute = options => sync(options, host);
  if (command === 'verify') {
    await execute([...argv, '--dry-run']);
    return execute(argv);
  }
  const at = writing ? request.at : Date.now();
  check(Number.isSafeInteger(at), 'Invalid timestamp');
  argv.push('--at', String(at));
  const dry = await execute([...argv, '--dry-run']);
  const feed = dry.feed ?? dry.plan.feed;
  if (command === 'pause') check(feed.sequence === Number(args.sequence) + 1, 'Stale sequence');
  if (!writing) {
    const next = { ...request, sha, at, sha256: dry.sha256 };
    if (command === 'plan') Object.assign(next, { action: 'apply', bundle: request.bundle ?? run });
    return { request: next, feed, evidence: dry.plan.evidence ?? null };
  }
  check(dry.sha256 === request.sha256, 'Preview changed');
  const grant = ['--sha256', request.sha256, '--approval', hash(approval)];
  receipt(request, signed, approval, connection.publicKeyPem)(feed, { sha256: request.sha256, approval: hash(approval) });
  const completed = id => {
    const prior = api('actions/runs/' + id);
    return prior.id === id && prior.path === '.github/workflows/next-updates.yml' && prior.status === 'completed';
  };
  return withWriter(store, run, command === 'pause', completed, async () => {
    if (command !== 'plan') return execute([...argv, ...grant]);
    const temp = mkdtempSync(join(tmpdir(), 'next-apply-'));
    try {
      const out = join(temp, 'plan');
      await execute([...argv, '--out', out]);
      const apply = ['apply', '--plan', out, ...grant];
      await execute([...apply, '--dry-run']);
      return await execute(apply);
    } finally { rmSync(temp, { recursive: true, force: true }); }
  });
}

if (import.meta.main) {
  try {
    if (process.argv[2] === 'approve') {
      check(!process.env.GITHUB_ACTIONS && !process.stdin.isTTY, 'Offline signing only');
      const preview = JSON.parse(readFileSync(process.argv[3]));
      const key = readFileSync(0);
      try { writeFileSync(process.argv[5], JSON.stringify(approve(preview, process.argv[4], key.toString())),
        { flag: 'wx', mode: 0o600 }); }
      finally { key.fill(0); }
    } else {
      const input = payload();
      const result = await operate(input, connect(input.channel), Number(process.env.GITHUB_RUN_ID), process.env.GITHUB_SHA);
      if (result.request) {
        writeFileSync('preview.json', canonicalizeJson(result), { flag: 'wx' });
        console.log('Review preview.json SHA-256', hash(result), 'plan SHA-256', result.request.sha256);
      } else console.log(JSON.stringify(result));
    }
  } catch (error) {
    console.error(error.message === 'Rehearsal interrupted after journal PUT' ? 'Rehearsal interrupted after journal PUT' :
      'Operation expired, stale or unconfirmed. Freeze promotions. Verify public readback and sequence, then preview again and obtain fresh approval.');
    process.exitCode = 1;
  }
}
