import { isNative } from './inventory.mjs';
import { checkText } from './contents.mjs';
import { scan } from './public-scan.mjs';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// The downloaded runtime is allowlisted by its archive digest. Everything
// added to it (including installer scripts) must be free of native binaries.
export function checkAddition(path) {
  const stat = lstatSync(path);
  if (stat.isDirectory()) {
    for (const name of readdirSync(path)) checkAddition(join(path, name));
    return;
  }
  if (!stat.isFile()) throw Error('Unexpected link or special file: ' + path);
  const bytes = readFileSync(path);
  if (isNative(bytes)) throw Error('Unexpected native binary: ' + path);
  checkText(bytes, scan);
}
