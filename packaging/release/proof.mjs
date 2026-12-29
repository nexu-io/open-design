import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { rehearsalVersions } from '../rehearsal/version.mjs';
import { plan, requiresProof } from './beta.mjs';
import { publicAssets } from './public-assets.mjs';
import { checkStructure } from './cyclonedx.mjs';

export function verifyBinding(bom, file, version, hash) {
  const root = bom.metadata.component;
  assert.equal(root.type, 'application');
  assert.equal(root['bom-ref'], 'desktop');
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(root.name, 'OpenDesign');
  assert.equal(root.version, version);
  assert.deepEqual(root.properties, [{ name: 'opendesign:target', value: file.target }]);
  assert.deepEqual(root.hashes, [{ alg: 'SHA-256', content: hash }]);
  const refs = new Set([root['bom-ref']]);
  for (const c of bom.components) {
    assert(!refs.has(c['bom-ref']), 'Duplicate component reference');
    assert(c.hashes?.length === 1, 'Missing or ambiguous component digest');
    assert(c.type === 'file' || c.type === 'library', 'Unexpected application component');
    refs.add(c['bom-ref']);
  }
  assert(bom.components.some(c => c.type === 'library' && c.name === 'electron' && c.scope === 'required'));
  assert(bom.components.some(c => c.type === 'file' && c.scope !== 'excluded' && c['bom-ref'].startsWith('native/')));
  const edges = new Map();
  for (const { ref, dependsOn } of bom.dependencies) {
    assert(refs.has(ref) && dependsOn.every(id => refs.has(id)), 'Unknown component reference');
    assert(!edges.has(ref), 'Duplicate dependency source');
    assert(!dependsOn.includes(ref), 'Self dependency');
    edges.set(ref, dependsOn);
  }
  const reachable = new Set([root['bom-ref']]);
  for (const ref of reachable) {
    for (const child of edges.get(ref) ?? []) reachable.add(child);
  }
  assert.equal(reachable.size, refs.size, 'Unreachable component');
}

// Only public evidence and hosted runner paths cross the release CLI boundary.
export function proofInputs() {
  const { SIGNED_ARM64, SIGNED_INTEL, SIGNED_WINDOWS, DRAFT_ID, SUMS_ID, GITHUB_SHA,
    RUNNER_TEMP, RUNNER_ENVIRONMENT, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
  return { records: { arm64: SIGNED_ARM64, intel: SIGNED_INTEL, windows: SIGNED_WINDOWS },
    id: Number(DRAFT_ID), sumsId: Number(SUMS_ID), sha: GITHUB_SHA,
    temp: RUNNER_TEMP, hosted: RUNNER_ENVIRONMENT === 'github-hosted', output: GITHUB_OUTPUT, summary: GITHUB_STEP_SUMMARY };
}

export function reviewedRun({ records, id, sumsId, sha }) {
  const data = plan(JSON.parse(readFileSync('packaging/release/beta.json')));
  const signed = {};
  for (const { slot, name } of data.files) {
    assert(records[slot], 'Missing signing record for ' + slot);
    const { inventory, ...asset } = JSON.parse(records[slot]);
    assert.equal(asset.name, name);
    signed[slot] = { ...asset, bom: JSON.parse(gunzipSync(Buffer.from(inventory, 'base64'), { maxOutputLength: 2 ** 20 })) };
  }
  assert(Object.keys(records).every(slot => !records[slot] || signed[slot]), 'Unexpected signing record');
  return { plan: data, signed, id, sumsId, sha };
}

export async function prepareProofs(run, prepare = stageSubjects) {
  assert(requiresProof(run.plan.version) && !rehearsalVersions.includes(run.plan.version));
  const slots = run.plan.files.map(f => f.slot);
  assert(['arm64,intel', 'windows', 'arm64,intel,windows'].includes(slots.join(',')), 'Incomplete release matrix');
  assert.deepEqual(Object.keys(run.signed).sort(), [...slots].sort());
  // Complete both passes over the whole batch before touching any subjects.
  for (const { slot } of run.plan.files) checkStructure(run.signed[slot].bom);
  for (const file of run.plan.files) {
    const { bom, hash } = run.signed[file.slot];
    verifyBinding(bom, file, run.plan.version, hash);
  }
  await prepare(run);
}

async function stageSubjects(run) {
  const download = await publicAssets(run);
  mkdirSync('subjects');
  writeFileSync('subjects/SHA256SUMS', await download('SHA256SUMS'), { flag: 'wx' });
  for (const file of run.plan.files) {
    const { bom } = run.signed[file.slot];
    writeFileSync(join('subjects', file.name), await download(file.name), { flag: 'wx' });
    writeFileSync(file.slot + '.cdx.json', JSON.stringify(bom), { flag: 'wx' });
  }
}

if (import.meta.main) {
  const inputs = proofInputs();
  const run = reviewedRun(inputs);
  await prepareProofs(run);
  const include = run.plan.files.map(({ os, target, name, slot }) => ({ os, target, name, hash: run.signed[slot].hash }));
  appendFileSync(inputs.output, 'matrix=' + JSON.stringify({ include }) + '\n' +
    run.plan.files.map(f => f.slot + '=true\n').join(''));
}
