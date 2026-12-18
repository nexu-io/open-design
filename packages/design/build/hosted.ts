import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { retainFrame } from './retain-frame.ts';
import { describeHosted } from './inventory.ts';
import { checkSource, pnpm, root } from './pnpm.ts';

const source = checkSource();
if (process.env.OD_SHELL_API_PREFIX || process.env.OD_SHELL_ASSET_PREFIX) {
  throw Error('Hosted releases use the default mount-relative prefixes');
}
pnpm('--filter', '@open-design/web^...', '--workspace-concurrency=4', '--if-present', 'run', 'build');
pnpm('--filter', '@open-design/web', 'test', 'tests/shell/', 'tests/providers/design-cloud-client.test.ts',
  'tests/components/CloudEditor.integration.test.tsx', 'tests/components/cloud/CloudWorkspaceSwitcher.test.tsx',
  'tests/components/cloud/CloudWorkspace.test.tsx');
checkSource(source);
pnpm('--filter', '@open-design/web', 'build:shell');
checkSource(source);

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
await retainFrame(join(build, 'frames', revision), output, revision);
const inventory = await describeHosted(output, source);
await writeFile(join(output, 'inventory.json'), JSON.stringify(inventory, null, 2) + '\n', { flag: 'wx' });
console.log('Verified hosted Design', source, revision);
