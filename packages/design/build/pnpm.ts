import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const root = resolve(import.meta.dirname, '../../..');
const { packageManager } = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));

// Platform runners provide Node and npm. Use the same pnpm pin even when
// Corepack is absent and never invoke a globally selected workspace version.
export function pnpm(...args: string[]) {
  const env = { ...process.env };
  // On the platform's Node 26, let jsdom own both Storage globals just as
  // it does under the repository's Node 24. Keep the actual build unchanged.
  if (args.includes('test') && Number(process.versions.node.split('.')[0]) >= 25) {
    env.NODE_OPTIONS = [env.NODE_OPTIONS, '--no-experimental-webstorage'].filter(Boolean).join(' ');
  }
  execFileSync('npm', ['exec', '--yes', '--package', packageManager, '--', 'pnpm', ...args], {
    cwd: root, stdio: 'inherit', env,
  });
}
