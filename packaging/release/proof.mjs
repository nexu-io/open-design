import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { rehearsalVersions } from '../rehearsal/version.mjs';
import { plan } from './beta.mjs';
import { publicAssets } from './public-assets.mjs';
import { checkStructure } from './cyclonedx.mjs';
import { sbom } from './sbom.mjs';

export function signedInventory(file, version, hash) {
  const payload = 'out/rehearsal/installer/payload';
  const app = join(payload, file.group === 'apple' ? 'OpenDesign.app/Contents/Resources/app' : 'resources/app');
  return sbom({ root: '.', payload, app, target: file.target, version, installerHash: hash });
}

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

export function reviewedRun() {
  const { SIGNED_ARM64, SIGNED_INTEL, SIGNED_WINDOWS, DRAFT_ID, SUMS_ID, GITHUB_SHA } = process.env;
  const env = { SIGNED_ARM64, SIGNED_INTEL, SIGNED_WINDOWS };
  const data = plan(JSON.parse(readFileSync('packaging/release/beta.json')));
  const signed = Object.fromEntries(data.files.map(({ slot }) =>
    [slot, JSON.parse(env['SIGNED_' + slot.toUpperCase()])]));
  return { plan: data, signed, id: Number(DRAFT_ID), sumsId: Number(SUMS_ID), sha: GITHUB_SHA };
}

export async function prepareProofs(run, prepare = stageSubjects) {
  assert.equal(run.plan.files.length, 3, 'Proof requires the full release matrix');
  assert(!['1.0.0-beta.1', '1.0.0-beta.2', ...rehearsalVersions].includes(run.plan.version));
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

if (import.meta.main) await prepareProofs(reviewedRun());
