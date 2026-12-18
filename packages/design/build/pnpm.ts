import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const root = resolve(import.meta.dirname, '../../..');
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

export function checkSource(previous?: string) {
  // GITHUB_SHA belongs to the platform when this is a nested checkout.
  const source = git('rev-parse', 'HEAD');
  const { SOURCE, GITHUB_ACTIONS, CI } = process.env;
  if (((GITHUB_ACTIONS === 'true' || CI === 'true' || SOURCE !== undefined) && SOURCE !== source)
    || (previous !== undefined && previous !== source)
    || git('status', '--porcelain', '--untracked-files=normal')
    // Vite copies the entire public tree. Deliberately omit --exclude-standard
    // so ignored files in reused checkouts cannot enter a reviewed build.
    || git('ls-files', '--others', '-z', '--', 'apps/web/public')) {
    throw Error('Build the exact clean Design checkout');
  }
  return source;
}

// Platform runners provide Node and npm. Use the same pnpm pin even when
// Corepack is absent and never invoke a globally selected workspace version.
export function pnpm(...args: string[]) {
  const { packageManager } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
  if (typeof packageManager !== 'string' || !/^pnpm@\d+\.\d+\.\d+$/.test(packageManager)) {
    throw Error('Expected an exact pnpm version');
  }
  const env = { ...process.env };
  // On the platform's Node 26, let jsdom own both Storage globals just as
  // it does under the repository's Node 24. Keep the actual build unchanged.
  if (args.includes('test') && Number(process.versions.node.split('.')[0]) >= 25) {
    env.NODE_OPTIONS = [env.NODE_OPTIONS, '--no-experimental-webstorage'].filter(Boolean).join(' ');
  }
  execFileSync('npm', ['exec', '--yes', '--ignore-scripts', '--package', packageManager, '--', 'pnpm', ...args], {
    cwd: root, stdio: 'inherit', env,
  });
}
