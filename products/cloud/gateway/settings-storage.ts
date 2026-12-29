import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  WIN_BUSY_FS_CODES,
  renameWithWinRetry,
  retryBusyFs,
  type RetryBusyFsOptions,
} from '../shared/fs-retry.ts';
import {
  DEFAULT_SUPER_AGENT_PREFERENCES,
  isPaidGenerationPolicy,
  resolvePaidGenerationPolicy,
  type PaidGenerationPolicy,
  type SuperAgentPreferences,
} from '../shared/super-agent.ts';
import { boundConversationStores } from './conversation-store-bindings.ts';

export { WIN_BUSY_FS_CODES, renameWithWinRetry, retryBusyFs, type RetryBusyFsOptions };

type StorageFsOps = {
  readFile?: typeof readFile;
  writeFile?: typeof writeFile;
  rename?: typeof rename;
  mkdir?: typeof mkdir;
  rm?: typeof rm;
};

export type SettingsStorageOptions = RetryBusyFsOptions & {
  fsOps?: StorageFsOps;
};

export async function readSettings<T>(
  file: string,
  fallback: T,
  options: SettingsStorageOptions = {},
): Promise<T> {
  const readFileFn = options.fsOps?.readFile ?? readFile;
  try {
    return await retryBusyFs(
      async () => JSON.parse(await readFileFn(file, 'utf8')) as T,
      { ...options, retrySyntaxError: options.retrySyntaxError ?? true },
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return fallback;
    throw Object.assign(new Error('Settings could not be read', { cause: error }), {
      code: 'LOCAL_SETTINGS_UNREADABLE',
      errorSource: 'local' as const,
    });
  }
}

export async function writeSettings(
  file: string,
  value: unknown,
  options: SettingsStorageOptions = {},
): Promise<void> {
  const mkdirFn = options.fsOps?.mkdir ?? mkdir;
  const writeFileFn = options.fsOps?.writeFile ?? writeFile;
  const rmFn = options.fsOps?.rm ?? rm;
  await mkdirFn(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    await writeFileFn(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
    await renameWithWinRetry(temp, file, { ...options, renameFn: options.fsOps?.rename });
  } finally {
    await rmFn(temp, { force: true }).catch(() => {});
  }
}

export const PAID_GENERATION_FORBIDDEN_MESSAGE =
  'PAID_GENERATION_FORBIDDEN: Paid media generation is disabled by workspace policy (paidGenerationPolicy="forbid"). Do not retry paid generation; use procedural, local, or free catalog assets instead.';

export function paidGenerationForbiddenError(detail?: string): Error & {
  code: 'PAID_GENERATION_FORBIDDEN';
  retryable: false;
  applied: false;
} {
  return Object.assign(
    new Error(detail ? `PAID_GENERATION_FORBIDDEN: ${detail}` : PAID_GENERATION_FORBIDDEN_MESSAGE),
    { code: 'PAID_GENERATION_FORBIDDEN' as const, retryable: false as const, applied: false as const },
  );
}

/**
 * Reads the effective workspace paid generation policy ('auto' | 'ask' | 'forbid') from the saved Agent
 * preferences (`<workspaceDir>/super-agent/preferences.json`, or the store bound to the workspace in the cloud)
 * and `OPENMOTION_PAID_GENERATION_POLICY`.
 * Explicit saved `paidGenerationPolicy` takes precedence over env, which takes precedence
 * over legacy `autoMultimodalGeneration` boolean. Preferences that cannot be read (corrupt, or the bound store
 * failing) fail closed: a saved 'forbid' may be among them, so env can only make it stricter ('forbid'), never 'auto'.
 */
export async function readWorkspacePaidGenerationPolicy(
  workspaceDir: string,
  env: Record<string, string | undefined> = process.env,
): Promise<PaidGenerationPolicy> {
  const bound = boundConversationStores(workspaceDir)?.preferences;
  try {
    const stored: Partial<SuperAgentPreferences> = bound
      ? (await bound.read()) ?? DEFAULT_SUPER_AGENT_PREFERENCES
      : await readSettings(path.join(workspaceDir, 'super-agent', 'preferences.json'), DEFAULT_SUPER_AGENT_PREFERENCES);
    if (isPaidGenerationPolicy(stored?.paidGenerationPolicy)) return stored.paidGenerationPolicy;
    return resolvePaidGenerationPolicy(stored, env);
  } catch {
    return env.OPENMOTION_PAID_GENERATION_POLICY?.trim().toLowerCase() === 'forbid' ? 'forbid' : 'ask';
  }
}
