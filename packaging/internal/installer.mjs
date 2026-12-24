import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { displayName, internalName, appId, packageName } from '../../apps/desktop/src/next-identity.ts';

// Bake constants into the scripts. Never take a destination from the payload.
export function installer(file) {
  const source = readFileSync(join(import.meta.dirname, file), 'utf8');
  if (file === 'Install.cmd') {
    const launcher = source.replace(/\r?\n/g, '\r\n');
    if (!/^(?:[ -~]+\r\n)+$/.test(launcher)) throw Error('Install.cmd requires printable ASCII and CRLF');
    return launcher;
  }
  return source
    .replaceAll('@DISPLAY@', displayName).replaceAll('@INTERNAL@', internalName)
    .replaceAll('@APP_ID@', appId).replaceAll('@PACKAGE@', packageName);
}
