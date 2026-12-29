import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// Only temporary migration subsets need their own checksum.
export function hashMigrations(dir: string) {
  execFileSync(process.env.ATLAS_BINARY ?? 'atlas', ['migrate', 'hash', '--dir', pathToFileURL(dir).href],
    { env: { ...process.env, ATLAS_NO_UPDATE_NOTIFIER: 'true' } });
}
