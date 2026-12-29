import type { McpSession } from './session.ts';
import { API_ENV, desktopEnvironment } from '../../../../packages/opentv-shared/api-environment.ts';
import lockfile from 'proper-lockfile';
import { resolveRuntimeStatePath } from './runtime-path.ts';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { prepareConfigDirectory, writePrivateConfig } from '../providers/private-config.ts';

export { DEFAULT_OPENTV_PORT } from '../../../../packages/opentv-shared/ports.ts';

export function desktopProfileId(configPath: string) {
  const inputs = [API_ENV, path.resolve(configPath), desktopEnvironment?.candidate?.velaHome ?? null];
  return createHash('sha256').update(JSON.stringify(inputs)).digest('hex');
}

export interface OpenTvRuntimeState {
  instance?: string;
  apiToken?: string;
  mcpToken?: string;
  mcpProfile?: McpSession['profile'];
  desktop?: { profile: string; instance: string };
  pid: number;
  port: number;
  host: string;
  origin: string;
  mcpUrl: string;
  projectsDir: string;
  version: string;
  startedAt: string;
  managedBy: 'server' | 'desktop-sidecar';
  desktopAppPath?: string;
}

export { resolveOpenTvHome, resolveRuntimeStatePath } from './runtime-path.ts';

export async function readRuntimeState(
  runtimePath = resolveRuntimeStatePath(),
): Promise<OpenTvRuntimeState | null> {
  if (!existsSync(runtimePath)) return null;
  try {
    const raw = await readFile(runtimePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<OpenTvRuntimeState>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      typeof parsed.port !== 'number' ||
      typeof parsed.origin !== 'string' ||
      typeof parsed.mcpUrl !== 'string'
    ) {
      return null;
    }
    return parsed as OpenTvRuntimeState;
  } catch {
    return null;
  }
}

// Serialize check + replace and check + unlink across the CLI and desktop.
// A lock lives only for the filesystem operation, never for the process lifetime.
async function withRuntimeLock<T>(file: string, work: () => Promise<T>) {
  const release = await lockfile.lock(file, {
    realpath: false, retries: { retries: 8, minTimeout: 20, maxTimeout: 200 },
  });
  try {
    return await work();
  } finally {
    await release();
  }
}

function isLive(pid: number) {
  if (!Number.isSafeInteger(pid) || pid <= 0 || pid > 0x7fffffff) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

export async function writeRuntimeState(
  state: OpenTvRuntimeState,
  runtimePath = resolveRuntimeStatePath(),
): Promise<void> {
  await prepareConfigDirectory(runtimePath);
  await withRuntimeLock(runtimePath, async () => {
    const current = await readRuntimeState(runtimePath);
    if (current && current.pid !== state.pid && isLive(current.pid)) return;
    await writePrivateConfig(runtimePath, JSON.stringify(state, null, 2) + '\n', false);
  });
}

export async function clearRuntimeStateIfOwned(
  pid = process.pid,
  runtimePath = resolveRuntimeStatePath(),
): Promise<boolean> {
  if (!existsSync(runtimePath)) return false;
  return withRuntimeLock(runtimePath, async () => {
    const current = await readRuntimeState(runtimePath);
    if (!current || current.pid !== pid) return false;
    await rm(runtimePath, { force: true });
    return true;
  });
}
