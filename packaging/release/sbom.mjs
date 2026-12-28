import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { checkStructure } from './cyclonedx.mjs';
import { inventory } from '../internal/inventory.mjs';

const manifest = dir => JSON.parse(readFileSync(join(dir, 'package.json')));
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const hash = content => [{ alg: 'SHA-256', content }];

// stage.mjs produces a flat production tree. Only consume the lock's package
// records, never snapshots or importers. Fail closed on changed lock syntax.
function lockRecords(text) {
  const records = new Map();
  for (const section of text.split(/^packages:\s*$/m).slice(1)) {
    const packages = section.split(/^snapshots:/m)[0];
    for (const [, id, integrity] of packages.matchAll(/^  '?([^'\s]+@[^'\s]+)'?:\n    resolution: \{integrity: sha512-([\w+/=]+)\}$/gm)) {
      const bytes = Buffer.from(integrity, 'base64');
      assert.equal(bytes.length, 64, 'Invalid lock integrity');
      records.set(id, bytes.toString('hex'));
    }
  }
  assert(records.size, 'Missing lock records');
  return records;
}

function library(pkg, lock, scope) {
  const { name, version, license } = pkg;
  assert(/^(?:@[\w.-]+\/)?[\w.-]+$/.test(name) && /^[\d][\w.+-]*$/.test(version), 'Invalid component');
  const id = name + '@' + version;
  const integrity = lock.get(id);
  assert(integrity || name.startsWith('@open-design/'), 'Unpinned component ' + id);
  if (license) assert(typeof license === 'string' && /^[\w .()+-]+$/.test(license), 'Invalid license');
  return { type: 'library', 'bom-ref': id, name, version, scope,
    purl: 'pkg:npm/' + id.replace(/^@/, '%40'),
    ...(license && { licenses: [{ license: { name: license } }] }),
    ...(integrity && { hashes: [{ alg: 'SHA-512', content: integrity }] }) };
}

export function sbom({ root, payload, app, target, version, installerHash }) {
  const shell = manifest(join(root, 'apps/desktop'));
  const staged = manifest(app);
  assert.equal(staged.version, version);
  assert.deepEqual(staged.dependencies, shell.dependencies);
  assert(/^[a-f0-9]{64}$/.test(installerHash), 'Invalid installer digest');
  const lock = lockRecords(readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8').replaceAll('\r', ''));
  const modules = join(app, 'node_modules');
  const installed = new Map();
  for (const entry of readdirSync(modules).sort()) {
    if (entry === 'contracts') continue;
    const names = entry.startsWith('@') ? readdirSync(join(modules, entry)).sort().map(n => entry + '/' + n) : [entry];
    for (const name of names) {
      const pkg = manifest(join(modules, name));
      assert.equal(pkg.name, name);
      if (name.startsWith('@open-design/'))
        assert.deepEqual(pkg, manifest(join(root, 'packages', name.split('/')[1])));
      installed.set(name, pkg);
    }
  }
  const components = [];
  const dependencies = [];
  const visited = new Set();
  function visit(pkg, ref) {
    const dependsOn = [];
    dependencies.push({ ref, dependsOn });
    const specs = { ...pkg.dependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies };
    for (const name of Object.keys(specs).sort()) {
      const dep = installed.get(name);
      if (!dep && (pkg.optionalDependencies?.[name] || pkg.peerDependenciesMeta?.[name]?.optional)) continue;
      assert(dep, 'Missing installed dependency ' + name);
      if (/^\d/.test(specs[name])) assert.equal(dep.version, specs[name]);
      const id = name + '@' + dep.version;
      dependsOn.push(id);
      if (visited.has(name)) continue;
      visited.add(name);
      const component = library(dep, lock, 'required');
      // Workspace packages have no registry archive. Hash the shipped tree,
      // including relative names and link targets in inventory order.
      if (!component.hashes) {
        const tree = inventory(join(modules, name));
        component.hashes = hash(createHash('sha256').update(JSON.stringify(tree)).digest('hex'));
      }
      components.push(component);
      visit(dep, id);
    }
    return dependsOn;
  }
  const direct = visit(staged, 'desktop');
  assert.equal(visited.size, installed.size, 'Unexpected installed dependency');
  const electron = manifest(join(root, 'apps/desktop/node_modules/electron'));
  assert.equal(electron.name, 'electron');
  assert.equal(electron.version, shell.devDependencies.electron);
  const runtime = library(electron, lock, 'required');
  components.push(runtime);
  direct.push(runtime['bom-ref']);
  const native = Object.keys(inventory(payload, true));
  assert(native.length, 'Missing native runtime');
  dependencies.push({ ref: runtime['bom-ref'], dependsOn: native.map(path => 'native/' + path) });
  for (const path of native) components.push({ type: 'file', name: path, 'bom-ref': 'native/' + path,
    hashes: hash(digest(join(payload, path))) });
  const shipped = new Set(components.map(c => c['bom-ref']));
  // Keep build-only and other-platform packages reachable through the
  // excluded lockfile without claiming they are direct runtime dependencies.
  const excluded = [];
  for (const id of [...lock.keys()].sort()) {
    if (shipped.has(id)) continue;
    excluded.push(id);
    const at = id.lastIndexOf('@');
    components.push(library({ name: id.slice(0, at), version: id.slice(at + 1) }, lock, 'excluded'));
  }
  if (excluded.length) {
    direct.push('lockfile');
    components.push({ type: 'file', name: 'pnpm-lock.yaml', 'bom-ref': 'lockfile', scope: 'excluded',
      hashes: hash(digest(join(root, 'pnpm-lock.yaml'))) });
    dependencies.push({ ref: 'lockfile', dependsOn: excluded });
  }
  // actions/attest identifies CycloneDX by serialNumber. Use a deterministic
  // UUIDv8 from the installer digest, with the RFC 9562 version and variant bits.
  const id = Buffer.from(installerHash.slice(0, 32), 'hex');
  id[6] = (id[6] & 0x0f) | 0x80;
  id[8] = (id[8] & 0x3f) | 0x80;
  const serialNumber = 'urn:uuid:' + id.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  return { bomFormat: 'CycloneDX', specVersion: '1.6', serialNumber, version: 1,
    metadata: { component: { type: 'application', 'bom-ref': 'desktop', name: 'OpenDesign', version,
      hashes: hash(installerHash), properties: [{ name: 'opendesign:target', value: target }] } },
    components, dependencies };
}

export function signedInventory(file, version, hash) {
  const payload = 'out/rehearsal/installer/payload';
  const app = join(payload, file.group === 'apple' ? 'OpenDesign.app/Contents/Resources/app' : 'resources/app');
  const bom = sbom({ root: '.', payload, app, target: file.target, version, installerHash: hash });
  checkStructure(bom);
  return gzipSync(JSON.stringify(bom)).toString('base64');
}
