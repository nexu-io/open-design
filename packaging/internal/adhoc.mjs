import { execFileSync } from 'node:child_process';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Sign inside out. The default signer is ad hoc and never looks up an identity.
export function signBundle(bundle, signFile = sign) {
  const entries = readdirSync(bundle, { withFileTypes: true });
  // Signing the framework executable signs its bundle too. Finish Helpers
  // and Libraries before touching the executable, regardless of readdir order.
  for (const entry of entries) {
    if (entry.isDirectory()) signBundle(join(bundle, entry.name), signFile);
  }
  for (const entry of entries) {
    const path = join(bundle, entry.name);
    if (!entry.isFile() || entry.name === 'Electron Framework') continue;
    if ((statSync(path).mode & 0o111) || /\.(dylib|so|node)$/.test(entry.name)) {
      // Include extensionless framework helpers such as app_shim_loader.
      const type = execFileSync('/usr/bin/file', ['-b', path], { encoding: 'utf8' });
      if (type.startsWith('Mach-O')) signFile(path);
    }
  }
  if (/\.(app|framework|xpc|appex)$/.test(bundle)) signFile(bundle);
}

function sign(path) {
  execFileSync('/usr/bin/codesign', ['--force', '--timestamp=none', '-s', '-', path], { stdio: 'inherit' });
}
