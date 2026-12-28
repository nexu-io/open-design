import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sbom } from './sbom.mjs';
import { plan } from './beta.mjs';
import { checkStructure } from './cyclonedx.mjs';
import { prepareProofs, verifyBinding } from './proof.mjs';

test('inventory follows installed packages, checks lock pins and keeps native hashes deterministic', t => {
  const root = mkdtempSync(join(tmpdir(), 'sbom-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function put(dir, pkg) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify(pkg));
  }
  const app = join(root, 'payload/app');
  const payload = join(root, 'payload');
  const shell = { version: '1.0.0-beta.3', dependencies: { zod: '4.6.7' }, devDependencies: { electron: '46.0.0-beta.7' } };
  put(join(root, 'apps/desktop'), shell);
  put(join(root, 'apps/desktop/node_modules/electron'), { name: 'electron', version: shell.devDependencies.electron });
  put(app, shell);
  writeFileSync(join(root, 'pnpm-lock.yaml'), readFileSync(resolve('pnpm-lock.yaml')));
  const make = () => sbom({ root, payload, app, target: 'win32-x64', version: shell.version, installerHash: '1'.repeat(64) });
  const zod = join(app, 'node_modules/zod');
  put(zod, { name: 'zod', version: '0.0.1' });
  assert.throws(make, /0.0.1/);
  put(zod, { name: 'zod', version: shell.dependencies.zod, license: 'MIT' });
  assert.throws(make, /native runtime/);
  writeFileSync(join(payload, 'app.exe'), 'MZ');
  const bom = make();
  checkStructure(bom);
  const file = { target: 'win32-x64' };
  verifyBinding(bom, file, shell.version, '1'.repeat(64));
  assert.throws(() => verifyBinding(bom, file, shell.version, '2'.repeat(64)));
  assert.throws(() => verifyBinding(bom, { target: 'darwin-arm64' }, shell.version, '1'.repeat(64)));
  assert.deepEqual(make(), bom);
  assert(!JSON.stringify(bom).includes(root));
  assert.equal(bom.components.find(c => c.name === 'zod').hashes[0].content.length, 128);
  assert(bom.components.some(c => c.scope === 'excluded' && c.name === 'typescript'));
  assert.deepEqual(bom.dependencies[0].dependsOn, ['zod@4.6.7', 'electron@46.0.0-beta.7', 'lockfile']);
  assert(bom.components.some(c => c.type === 'file' && c.hashes[0].content.length === 64));
  const workspace = { name: '@open-design/sample', version: '1.0.0' };
  shell.dependencies[workspace.name] = 'workspace:*';
  put(join(root, 'apps/desktop'), shell);
  put(app, shell);
  put(join(root, 'packages/sample'), workspace);
  const staged = join(app, 'node_modules', workspace.name);
  put(staged, workspace);
  const workspaceHash = () => make().components.find(c => c.name === workspace.name).hashes[0].content;
  const before = workspaceHash();
  assert.match(before, /^[a-f0-9]{64}$/);
  writeFileSync(join(staged, 'main.js'), 'export {}');
  assert.notEqual(workspaceHash(), before);
  put(join(app, 'node_modules/extra'), { name: 'extra', version: '1' });
  assert.throws(make, /Unexpected installed/);
  rmSync(zod, { recursive: true });
  assert.throws(make, /Missing installed/);
});

function batch() {
  const version = '1.0.0-beta.5';
  const data = plan({ version, platforms: ['apple', 'windows'] });
  const signed = {};
  for (const [index, { slot, target }] of data.files.entries()) {
    const hash = String(index + 1).repeat(64);
    const hashes = [{ alg: 'SHA-256', content: hash }];
    signed[slot] = { hash, bom: {
      serialNumber: 'urn:uuid:00000000-0000-8000-8000-000000000001',
      bomFormat: 'CycloneDX', specVersion: '1.6', version: 1,
      metadata: { component: { type: 'application', name: 'OpenDesign', 'bom-ref': 'desktop', version,
        properties: [{ name: 'opendesign:target', value: target }], hashes } },
      components: [
        { type: 'library', name: 'electron', scope: 'required', 'bom-ref': 'runtime', hashes },
        { type: 'file', name: 'app', 'bom-ref': 'native/app', hashes },
      ],
      dependencies: [{ ref: 'desktop', dependsOn: ['runtime'] }, { ref: 'runtime', dependsOn: ['native/app'] }],
    } };
  }
  return { plan: data, signed };
}

test('no proof preparation or issuance if any inventory fails either validation pass', async () => {
  let writes = 0;
  // This is the production boundary before the first subject is staged.
  const publish = run => prepareProofs(run, () => { writes++; });
  for (const slot of Object.keys(batch().signed)) {
    for (const corrupt of [
      b => delete b.serialNumber, b => b.serialNumber = 'invalid',
      b => b.specVersion = '1.5', b => b.unexpected = true, b => b.metadata.component.type = 'library',
      b => b.components[0].type = 'executable', b => delete b.components[1].type,
      b => delete b.components[0].name, b => b.components[1].name = ' ', b => b.components[0].scope = 'unknown',
      b => b.components[1].hashes = [], b => delete b.components[0].hashes,
      b => b.components[0].hashes = [{ alg: 'SHA-512', content: '0'.repeat(64) }],
      b => b.components[0].licenses = [{ license: { name: 42 } }],
      b => b.metadata.component.properties[0].value = 'wrong',
      b => b.dependencies[1].dependsOn = [], b => b.dependencies[1].dependsOn.push('runtime'),
      b => b.dependencies.push({ ref: 'desktop', dependsOn: [] }),
      b => b.dependencies[0].dependsOn.push('missing'), b => b.dependencies[0].dependsOn.push('runtime'),
      b => b.components.push({ ...b.components[1] }),
      b => { b.dependencies[0].dependsOn = []; b.dependencies.push({ ref: 'native/app', dependsOn: ['runtime'] }); },
    ]) {
      const input = batch();
      corrupt(input.signed[slot].bom);
      await assert.rejects(publish(input));
      assert.equal(writes, 0);
    }
  }
  const mixed = batch();
  mixed.signed.arm64.bom.dependencies[0].dependsOn = ['desktop'];
  delete mixed.signed.windows.bom.components[0].name;
  await assert.rejects(publish(mixed), /Missing CycloneDX name/);
  assert.equal(writes, 0);
  await publish(batch());
  assert.equal(writes, 1);
});
