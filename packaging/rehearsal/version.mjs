import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const rehearsalVersion = '1.0.0-beta.999';

// Only the disposable checkout of the protected Windows rehearsal job is relabelled.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.GITHUB_REF !== 'refs/heads/next-beta-rehearsal' ||
      process.env.RUNNER_OS !== 'Windows' || process.env.OD_INTERNAL_OUT !== 'out/rehearsal') {
    throw Error('Expected the Windows rehearsal checkout');
  }
  const file = 'apps/desktop/package.json';
  const manifest = JSON.parse(readFileSync(file));
  if (manifest.name !== '@open-design/desktop-shell') throw Error('Unexpected shell');
  writeFileSync(file, JSON.stringify({ ...manifest, version: rehearsalVersion }, null, 2) + '\n');
}
