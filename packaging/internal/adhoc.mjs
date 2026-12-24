import { execFileSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Sign inside out. No identity lookup, provisioning, timestamps or notarization.
export function signBundle(bundle) {
  for (const entry of readdirSync(bundle, { withFileTypes: true })) {
    const path = join(bundle, entry.name);
    if (entry.isDirectory()) signBundle(path);
    if (!entry.isFile()) continue;
    if ((statSync(path).mode & 0o111) || /\.(dylib|so|node)$/.test(entry.name)) {
      // Include extensionless framework helpers such as app_shim_loader.
      const type = execFileSync('/usr/bin/file', ['-b', path], { encoding: 'utf8' });
      if (type.startsWith('Mach-O')) sign(path);
    }
  }
  if (/\.(app|framework|xpc|appex)$/.test(bundle)) sign(bundle);
}

function sign(path) {
  execFileSync('/usr/bin/codesign', ['--force', '--timestamp=none', '-s', '-', path], { stdio: 'inherit' });
}
