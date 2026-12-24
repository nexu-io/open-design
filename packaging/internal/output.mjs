import { displayName } from '../../apps/desktop/src/next-identity.ts';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export function createRun(root) {
  mkdirSync(root, { recursive: true });
  return mkdtempSync(join(root, 'run-'));
}

export function archivePath(out) {
  const label = process.platform === 'darwin' ? 'unsigned-adhoc-only-测试版、未签名（仅临时签名）' : 'unsigned-测试版、未签名';
  return join(out, `${displayName}-${label}-${process.platform}-${process.arch}.zip`);
}

export const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex');

export function verifiedArchive(out, expected) {
  const files = readdirSync(out, { withFileTypes: true }).filter(file => /\.zip$/i.test(file.name));
  const archive = archivePath(out);
  if (files.length !== 1 || !files[0].isFile() || join(out, files[0].name) !== archive) {
    throw Error('Expected exactly one installer ZIP for this run');
  }
  if (digest(archive) !== expected) throw Error('Installer ZIP changed during verification');
  return archive;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(createRun('out/internal').replaceAll('\\', '/'));
}
