import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describeHosted } from './inventory.ts';
import { pnpm, root } from './pnpm.ts';

const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const source = git('rev-parse', 'HEAD');
function checkSource() {
  // GITHUB_SHA belongs to the platform when this is a nested checkout.
  if ((process.env.SOURCE !== undefined && process.env.SOURCE !== source)
    || git('rev-parse', 'HEAD') !== source || git('status', '--porcelain', '--untracked-files=normal')) {
    throw Error('Build the exact clean Design checkout');
  }
}
checkSource();
if (process.env.OD_SHELL_API_PREFIX || process.env.OD_SHELL_ASSET_PREFIX) {
  throw Error('Hosted releases use the default mount-relative prefixes');
}
pnpm('--filter', '@open-design/web^...', '--workspace-concurrency=4', '--if-present', 'run', 'build');
pnpm('--filter', '@open-design/web', 'test', 'tests/shell/', 'tests/providers/design-cloud-client.test.ts',
  'tests/components/CloudEditor.integration.test.tsx', 'tests/components/cloud/CloudWorkspaceSwitcher.test.tsx');
pnpm('--filter', '@open-design/web', 'build:shell');
checkSource();

const build = join(root, '.tmp/od-platform-shell');
const output = join(root, 'packages/design/out/hosted');
const dist = join(output, 'dist');
const { revision } = JSON.parse(await readFile(join(build, 'frame-release.json'), 'utf8'));
if (typeof revision !== 'string' || !/^[0-9a-f]{64}$/.test(revision)) throw Error('Invalid frame revision');
await mkdir(output, { recursive: true });
await rm(join(output, 'inventory.json'), { force: true });
await rm(dist, { recursive: true, force: true });
await cp(join(build, 'product'), dist, { recursive: true });
await cp(join(build, 'frame-release.json'), join(dist, 'frame-release.json'));
// Keep the trusted frame separate from ordinary release assets. Never
// overwrite an existing digest. Re-read retained bytes before issuing inventory.
const retained = join(output, 'frames', revision);
if (!existsSync(retained)) {
  await cp(join(build, 'frames', revision), retained, { recursive: true, force: false, errorOnExist: true });
}
const inventory = await describeHosted(output, source);
await writeFile(join(output, 'inventory.json'), JSON.stringify(inventory, null, 2) + '\n', { flag: 'wx' });
console.log('Verified hosted Design', source, revision);
