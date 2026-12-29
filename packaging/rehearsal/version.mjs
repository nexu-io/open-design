import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const rehearsalVersion = '1.0.0-beta.999';

export const rehearsalVersions = Object.freeze([rehearsalVersion, '1.0.0-beta.1000']);

// Relabel only disposable signing checkouts.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const os = process.env.RUNNER_OS;
  const version = process.argv[2];
  if (process.env.GITHUB_REF !== 'refs/heads/next-beta-rehearsal' ||
      process.env.OD_INTERNAL_OUT !== 'out/rehearsal' || !['Windows', 'macOS'].includes(os) ||
      process.argv.length !== 3 || !rehearsalVersions.includes(version)) {
    throw Error('Unexpected signing rehearsal inputs');
  }
  const file = 'apps/desktop/package.json';
  const manifest = JSON.parse(readFileSync(file));
  if (manifest.name !== '@open-design/desktop-shell') throw Error('Unexpected shell');
  writeFileSync(file, JSON.stringify({ ...manifest, version }, null, 2) + '\n');
}
