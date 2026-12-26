import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { join, sep } from 'node:path';

export const isNative = bytes => /^(4d5a|7f454c46|feedfac[ef]|c[ef]faedfe|cafebab[ef]|b[ef]bafeca)/.test(bytes.subarray(0, 4).toString('hex'));

export function inventory(root, nativeOnly = false) {
  const records = {};
  for (const path of readdirSync(root, { recursive: true }).sort()) {
    const file = join(root, path);
    const stat = lstatSync(file);
    if (stat.isDirectory()) continue;
    const key = path.split(sep).join('/');
    if (stat.isSymbolicLink()) {
      if (!nativeOnly) records[key] = 'link:' + readlinkSync(file);
      continue;
    }
    if (!stat.isFile()) throw Error('Unexpected special file');
    const bytes = readFileSync(file);
    if (nativeOnly) {
      if (isNative(bytes)) records[key] = true;
    } else records[key] = createHash('sha256').update(bytes).digest('hex');
  }
  return records;
}
