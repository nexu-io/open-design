import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { sbom } from './sbom.mjs';
import { verifyBinding } from './proof.mjs';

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
  const file = { target: 'win32-x64' };
  verifyBinding(bom, file, shell.version, '1'.repeat(64));
  assert.throws(() => verifyBinding(bom, file, shell.version, '2'.repeat(64)));
  assert.throws(() => verifyBinding(bom, { target: 'darwin-arm64' }, shell.version, '1'.repeat(64)));
  assert.deepEqual(make(), bom);
  assert(!JSON.stringify(bom).includes(root));
  assert.equal(bom.components.find(c => c.name === 'zod').hashes[0].content.length, 128);
  assert(bom.components.some(c => c.scope === 'excluded' && c.name === 'typescript'));
  assert.deepEqual(bom.dependencies[0].dependsOn, ['zod@4.6.7', 'electron@46.0.0-beta.7']);
  assert(bom.components.some(c => c.type === 'file' && c.hashes[0].content.length === 64));
  put(join(app, 'node_modules/extra'), { name: 'extra', version: '1' });
  assert.throws(make, /Unexpected installed/);
  rmSync(zod, { recursive: true });
  assert.throws(make, /Missing installed/);
});
