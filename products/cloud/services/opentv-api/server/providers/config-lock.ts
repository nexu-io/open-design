import { prepareConfigDirectory } from './private-config.ts';
import lockfile from 'proper-lockfile';

// The provider file can be shared by the desktop sidecar, stdio MCP and the
// source-tree registrar. The agent-models lock covers a different directory.
export async function withProviderConfigLock<T>(
  file: string, work: (assertLocked: () => void) => Promise<T>,
): Promise<T> {
  await prepareConfigDirectory(file);
  let lost = false;
  const release = await lockfile.lock(file, {
    realpath: false, stale: 15_000,
    retries: { retries: 90, minTimeout: 50, maxTimeout: 200 },
    onCompromised: () => { lost = true; },
  });
  try {
    return await work(() => {
      if (lost) throw new Error('Provider configuration lock lost');
    });
  } finally {
    if (!lost) await release();
  }
}
