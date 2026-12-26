// Build only the existing NSIS unsigned fixture, with the complete internal Electron payload.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { inventory } from '../../../../../../packaging/internal/inventory.mjs';
import { prepare, build } from '../../../../../../packaging/rehearsal/windows.mjs';

export function unsigned(stage, version) {
  const payload = join(stage, 'payload');
  const file = join(payload, 'resources/app/package.json');
  const pkg = JSON.parse(readFileSync(file));
  writeFileSync(file, JSON.stringify({ ...pkg, version }));
  writeFileSync(join(stage, 'files.json'), JSON.stringify(inventory(payload)));
  prepare(stage, process.env.COMPILER, undefined, { fixture: true });
  build(stage, { SIGNTOOL: 'where.exe' }, () => {});
}

if (import.meta.main) unsigned(resolve('out/rehearsal/installer'), '1.0.0-beta.4');
