import { spawn } from 'node:child_process';

// The services build context excludes the desktop child-process registry.
// Match its POSIX group ownership, bounded pipes and close-before-cleanup semantics.
export async function runCommand(file: string, args: string[], cwd: string, env: NodeJS.ProcessEnv, signal: AbortSignal) {
  signal.throwIfAborted();
  const child = spawn(file, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  const kill = () => {
    if (!child.pid || child.pid <= 1) return;
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') child.kill('SIGKILL');
    }
  };
  const chunks: Buffer[] = [];
  let size = 0;
  child.stdout.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size > 1024 ** 2) kill();
    else chunks.push(chunk);
  });
  child.once('exit', kill);
  signal.addEventListener('abort', kill, { once: true });
  try {
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });
    signal.throwIfAborted();
    if (code !== 0 || size > 1024 ** 2) throw new Error('Media command failed');
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    signal.removeEventListener('abort', kill);
  }
}
