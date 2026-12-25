import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { plan } from './beta.mjs';
import { publicAssets } from './public-assets.mjs';
import { sbom } from './sbom.mjs';

export function signedInventory(file, version, hash) {
  const payload = 'out/rehearsal/installer/payload';
  const app = join(payload, file.group === 'apple' ? 'OpenDesign.app/Contents/Resources/app' : 'resources/app');
  return sbom({ root: '.', payload, app, target: file.target, version, installerHash: hash });
}

export function verifyBinding(bom, file, version, hash) {
  assert.equal(bom.bomFormat, 'CycloneDX');
  assert.equal(bom.specVersion, '1.6');
  assert.equal(bom.version, 1);
  const root = bom.metadata.component;
  assert.equal(root.name, 'OpenDesign');
  assert.equal(root.version, version);
  assert.deepEqual(root.properties, [{ name: 'opendesign:target', value: file.target }]);
  assert.deepEqual(root.hashes, [{ alg: 'SHA-256', content: hash }]);
  const refs = new Set([root['bom-ref']]);
  for (const c of bom.components) {
    assert(c['bom-ref'] && !refs.has(c['bom-ref']));
    refs.add(c['bom-ref']);
  }
  assert(bom.components.some(c => c.name === 'electron' && c.scope === 'required'));
  assert(bom.components.some(c => c.type === 'file'));
  assert(bom.dependencies.some(d => d.ref === root['bom-ref'] && d.dependsOn.length));
  for (const { ref, dependsOn } of bom.dependencies) assert(refs.has(ref) && dependsOn.every(id => refs.has(id)));
}

export function reviewedRun() {
  const { SIGNED_ARM64, SIGNED_INTEL, SIGNED_WINDOWS, DRAFT_ID, SUMS_ID, GITHUB_SHA } = process.env;
  const env = { SIGNED_ARM64, SIGNED_INTEL, SIGNED_WINDOWS };
  const data = plan(JSON.parse(readFileSync('packaging/release/beta.json')));
  const signed = Object.fromEntries(data.files.map(({ slot }) =>
    [slot, JSON.parse(env['SIGNED_' + slot.toUpperCase()])]));
  return { plan: data, signed, id: Number(DRAFT_ID), sumsId: Number(SUMS_ID), sha: GITHUB_SHA };
}

if (import.meta.main) {
  const run = reviewedRun();
  assert.equal(run.plan.files.length, 3, 'Proof requires the full release matrix');
  assert(!['1.0.0-beta.1', '1.0.0-beta.2', '1.0.0-beta.999'].includes(run.plan.version));
  const download = await publicAssets(run);
  mkdirSync('subjects');
  writeFileSync('subjects/SHA256SUMS', await download('SHA256SUMS'), { flag: 'wx' });
  for (const file of run.plan.files) {
    const { bom, hash } = run.signed[file.slot];
    verifyBinding(bom, file, run.plan.version, hash);
    writeFileSync(join('subjects', file.name), await download(file.name), { flag: 'wx' });
    writeFileSync(file.slot + '.cdx.json', JSON.stringify(bom), { flag: 'wx' });
  }
}
