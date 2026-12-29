import { isNative } from './inventory.mjs';
import { checkText } from './contents.mjs';
import { scan, teamScan } from './public-scan.mjs';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The downloaded runtime is allowlisted by its archive digest. Everything
// added to it (including installer scripts) must be free of native binaries.
export function checkAddition(path, teamFile) {
  const stat = lstatSync(path);
  if (stat.isDirectory()) {
    for (const name of readdirSync(path)) checkAddition(join(path, name), teamFile);
    return;
  }
  if (!stat.isFile()) throw Error('Unexpected link or special file: ' + path);
  if (/\.map$|stability-probe/i.test(path.split(/[\\/]/).at(-1))) throw Error('Private diagnostics in package');
  const bytes = readFileSync(path);
  const text = bytes.toString();
  if ((/"sources"\s*:/.test(text) && /"mappings"\s*:/.test(text)) ||
      /sourceMappingURL\s*=\s*data:|process\s*\.\s*crash\s*\(|forcefullyCrashRenderer|stability-probe/i.test(text)) {
    throw Error('Private diagnostics in package');
  }
  if (isNative(bytes)) throw Error('Unexpected native binary: ' + path);
  checkText(bytes, path === teamFile ? teamScan(bytes) : scan);
}
