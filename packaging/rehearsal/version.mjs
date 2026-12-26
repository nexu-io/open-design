import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const rehearsalVersion = '1.0.0-beta.999';

export const rehearsalVersions = Object.freeze([rehearsalVersion, '1.0.0-beta.1000']);

// Relabel only disposable signing checkouts. Windows still takes no arguments.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const os = process.env.RUNNER_OS;
  const windows = os === 'Windows' && process.argv.length === 2;
  const apple = os === 'macOS' && process.argv.length === 3;
  const version = windows ? rehearsalVersion : process.argv[2];
  if (process.env.GITHUB_REF !== 'refs/heads/next-beta-rehearsal' ||
      process.env.OD_INTERNAL_OUT !== 'out/rehearsal' || (!windows && !apple) || !rehearsalVersions.includes(version)) {
    throw Error('Unexpected signing rehearsal inputs');
  }
  const file = 'apps/desktop/package.json';
  const manifest = JSON.parse(readFileSync(file));
  if (manifest.name !== '@open-design/desktop-shell') throw Error('Unexpected shell');
  writeFileSync(file, JSON.stringify({ ...manifest, version }, null, 2) + '\n');
}
