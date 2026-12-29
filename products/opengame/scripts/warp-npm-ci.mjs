import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

const mountedSdkDir = process.env.WARP_NPM_BUILD_DIR;
const privateDir = mountedSdkDir ?? path.join(process.env.RUNNER_TEMP, 'opengame-ci-npm');
const lock = JSON.parse(await readFile('package-lock.json', 'utf8'));
const SDK_NAMES = ['pilot-sdk', 'shelf-sdk'];
for (const name of SDK_NAMES) {
  lock.packages[`node_modules/@powerformer-internal/${name}`].resolved =
    pathToFileURL(path.join(privateDir, `${name}.tgz`)).href;
}

// npm gives shrinkwrap precedence. Keep the tracked lockfile intact for source and diff checks.
await writeFile('npm-shrinkwrap.json', JSON.stringify(lock), { flag: 'wx', mode: 0o600 });
let mountedCache;
try {
  if (mountedSdkDir) mountedCache = await mkdtemp(path.join(tmpdir(), 'opengame-ci-npm-'));
  const cache = mountedCache ?? path.join(privateDir, 'cache');
  const npmBin = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(npmBin, ['ci', '--no-audit', '--no-fund', '--cache', cache, ...process.argv.slice(2)], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
  // The SDKs are optional dependencies, so npm skips a tarball it cannot read. CI and images need both.
  if (process.exitCode === 0) {
    const missing = SDK_NAMES.filter(name => {
      const installed = path.join('node_modules/@powerformer-internal', name, 'package.json');
      if (!existsSync(installed)) return true;
      return JSON.parse(readFileSync(installed, 'utf8')).version !== lock.packages[`node_modules/@powerformer-internal/${name}`].version;
    });
    if (missing.length) {
      console.error(`Internal SDK install incomplete: ${missing.map(name => `@powerformer-internal/${name}`).join(', ')} missing or at an unexpected version.`);
      process.exitCode = 1;
    }
  }
} finally {
  await rm('npm-shrinkwrap.json');
  const cleanupDir = mountedSdkDir ? mountedCache : privateDir;
  if (cleanupDir) await rm(cleanupDir, { recursive: true });
}
