import { mapRunner, mapUploadEnv } from '../../scripts/ci-env.ts';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdtempDisposableSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { displayName } from '../../apps/desktop/src/next-identity.ts';
import { createMapDirectory, indexScripts, mapDirectory } from './symbols.mjs';

const root = resolve(import.meta.dirname, '../..');

export function exportMaps(app, temp) {
  const catalog = 'dist/telemetry/build-frames.js';
  if (readFileSync(join(app, 'node_modules/@open-design/desktop-adapters', catalog))
    .equals(readFileSync(join(root, 'packages/desktop-adapters', catalog)))) return false;
  const output = createMapDirectory(app, temp);
  try {
    indexScripts(root, app, output);
    return true;
  } catch (error) {
    rmSync(output, { recursive: true });
    throw error;
  }
}

// Pin the native npm archives directly. No package manager or install scripts
// run with upload credentials. The universal Darwin executable covers both Macs.
const integrity = {
  darwin: 'MArsb3zLhA2/cbd4rTm09SmTpnEuZCoZOpuZYkrpDw1qzBVJmRFA1W1hGAQ9puzBIk/ubY3EUhhzuU3zN2uD6w==',
  'win32-x64': '2NAFs9UxVbRztQbgJSP5i8TB9eJQ7xraciwj/93djrSMHSEbJ0vC47TME0iifgvhlHMs5vqETOKJtfbbpQAQFA==',
};

class UploadFailure extends Error {
  constructor(phase) {
    super('Private map upload failed during ' + phase + '.');
  }
}

// Only fixed phase names can reach warnings and summaries.
function step(phase, operation) {
  try { return operation(); }
  catch { throw new UploadFailure(phase); }
}

export function installCli(temp, platform, options, run = execFileSync) {
  const name = 'cli-' + platform;
  const archive = join(temp, 'sentry-cli.tgz');
  const binary = 'package/bin/sentry-cli' + (platform === 'darwin' ? '' : '.exe');
  step('CLI download', () => run('curl', ['-q', '-fsS', '--max-time', '45', '-o', archive,
    'https://registry.npmjs.org/@sentry/' + name + '/-/' + name + '-2.58.2.tgz'], options));
  step('CLI archive verification', () => {
    if (createHash('sha512').update(readFileSync(archive)).digest('base64') !== integrity[platform])
      throw Error('Unexpected CLI archive');
  });
  step('CLI extraction', () => run('tar', ['-xzf', archive, binary], options));
  return join(temp, binary);
}

export function upload(temp, { SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_PROJECT, PATH, SystemRoot },
  install = installCli, run = execFileSync) {
  const maps = join(temp, mapDirectory);
  try {
    if (!SENTRY_AUTH_TOKEN) return 'Private maps skipped because SENTRY_AUTH_TOKEN is unset.';
    if (!SENTRY_ORG || !SENTRY_PROJECT) throw new UploadFailure('destination validation');
    const env = { PATH, SystemRoot };
    using tools = mkdtempDisposableSync(join(temp, 'od-cli-'));
    const options = { cwd: tools.path, env, stdio: 'ignore', timeout: 90000 };
    const cli = install(tools.path, process.platform === 'darwin' ? 'darwin' : 'win32-x64', options);
    step('source map upload', () => run(cli, ['sourcemaps', 'upload', '--validate', maps], {
      ...options, env: { ...env, SENTRY_AUTH_TOKEN, SENTRY_ORG, SENTRY_PROJECT, SENTRY_DISABLE_UPDATE_CHECK: '1' },
    }));
    return 'Private maps uploaded.';
  } finally {
    rmSync(maps, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { RUNNER_TEMP, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = mapRunner();
  if (process.argv[2] === 'export') {
    const app = join('out/rehearsal/installer/payload', process.platform === 'darwin'
      ? displayName + '.app/Contents/Resources' : 'resources', 'app');
    if (exportMaps(app, RUNNER_TEMP)) appendFileSync(GITHUB_OUTPUT, 'ready=true\n');
    else console.log('Reporting disabled. Skipping private maps.');
  } else if (process.argv[2] === 'upload') {
    let status;
    try {
      status = upload(RUNNER_TEMP, mapUploadEnv());
    } catch (error) {
      const reason = error instanceof UploadFailure ? error.message : 'Private map upload failed during setup or cleanup.';
      status = reason + ' Do not rerun signing.';
      console.log('::warning::' + status);
      process.exitCode = 1;
    }
    appendFileSync(GITHUB_STEP_SUMMARY, status + '\n');
  } else throw Error('Unknown private map operation');
}
