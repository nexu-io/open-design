import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { displayName, internalName, appId, packageName } from '../../apps/desktop/src/next-identity.ts';

// Bake constants into the scripts. Never take a destination from the payload.
export function installer(file) {
  return readFileSync(join(import.meta.dirname, file), 'utf8')
    .replaceAll('@DISPLAY@', displayName).replaceAll('@INTERNAL@', internalName)
    .replaceAll('@APP_ID@', appId).replaceAll('@PACKAGE@', packageName);
}
