import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

// Sign inside out. No identity lookup, provisioning, timestamps or notarization.
export function signBundle(bundle) {
  for (const entry of readdirSync(bundle, { withFileTypes: true })) {
    const path = join(bundle, entry.name);
    if (entry.isDirectory()) signBundle(path);
    if (entry.isFile() && /\.(dylib|so|node)$|^chrome_crashpad_handler$/.test(entry.name)) {
      sign(path);
    }
  }
  if (/\.(app|framework|xpc|appex)$/.test(bundle)) sign(bundle);
}

function sign(path) {
  execFileSync('/usr/bin/codesign', ['--force', '--timestamp=none', '-s', '-', path], { stdio: 'inherit' });
}
