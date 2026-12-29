import { randomUUID } from 'node:crypto';
import { link, mkdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

type Owner = { pid: number; token: string };
const busyCodes = new Set(['EPERM', 'EACCES', 'EBUSY']);
const pause = (ms = 25) => new Promise(resolve => setTimeout(resolve, ms));
function alive(pid: number) {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; }
}
async function retryBusy<T>(work: () => Promise<T>, maxDeadline?: number): Promise<T> {
  const defaultDeadline = Date.now() + 2000;
  const deadline = maxDeadline !== undefined ? Math.min(defaultDeadline, maxDeadline) : defaultDeadline;
  for (;;) {
    try { return await work(); }
    catch (error) {
      const remaining = deadline - Date.now();
      if (process.platform !== 'win32' || !busyCodes.has((error as NodeJS.ErrnoException).code!) || remaining <= 0) throw error;
      await pause(Math.min(25, remaining));
    }
  }
}
async function ownerOf(filename: string, maxDeadline?: number): Promise<Owner | null | undefined> {
  try {
    const owner = JSON.parse(await retryBusy(() => readFile(filename, 'utf8'), maxDeadline));
    return Number.isSafeInteger(owner?.pid) && owner.pid > 0 && typeof owner.token === 'string' && /^[0-9a-f-]{36}$/.test(owner.token) ? owner : null;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}
export async function isProcessLockHeld(
  filename: string,
  options: { isPidAlive?: (pid: number) => boolean } = {},
): Promise<boolean> {
  const checkAlive = options.isPidAlive ?? alive;
  try {
    const owner = await ownerOf(filename);
    return Boolean(owner && checkAlive(owner.pid));
  } catch {
    return false;
  }
}

export async function waitForProcessLockRelease(
  filename: string,
  options: {
    maxWaitMs?: number;
    pollIntervalMs?: number;
    isPidAlive?: (pid: number) => boolean;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
  } = {},
): Promise<boolean> {
  const maxWaitMs = options.maxWaitMs ?? 45_000;
  const pollIntervalMs = options.pollIntervalMs ?? 250;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const deadline = now() + maxWaitMs;
  for (;;) {
    const held = await isProcessLockHeld(filename, { isPidAlive: options.isPidAlive });
    if (!held) return true;
    const remaining = deadline - now();
    if (remaining <= 0) return false;
    await sleep(Math.min(pollIntervalMs, remaining));
  }
}

export async function withProcessLock<T>(filename: string, work: () => Promise<T>, timeoutMs = 30_000): Promise<T> {
  await mkdir(path.dirname(filename), { recursive: true });
  const token = randomUUID(), candidate = filename + '.' + token;
  await writeFile(candidate, JSON.stringify({ pid: process.pid, token }), { mode: 0o600, flag: 'wx' });
  const deadline = Date.now() + timeoutMs;
  const lockBaseName = path.basename(filename);
  const timeoutCode = lockBaseName === 'workspace.lock' || lockBaseName === 'workspace.lock.reclaim'
    ? ('WORKSPACE_LOCK_TIMEOUT' as const)
    : ('PROCESS_LOCK_TIMEOUT' as const);
  const throwLockTimeout = (holder?: Owner): never => {
    const liveHolder = holder && alive(holder.pid) ? holder : undefined;
    const holderNote = liveHolder ? ` (held by PID ${liveHolder.pid})` : '';
    const guidance = liveHolder
      ? 'Close or restart the process holding the lock and retry.'
      : 'Close or restart any running OpenMotion/OpenGame process holding the lock and retry.';
    throw Object.assign(
      new Error(`Timed out waiting for OpenMotion lock: ${filename}${holderNote}. ${guidance}`),
      { code: timeoutCode },
    );
  };
  try {
    for (;;) {
      // A hard link publishes a complete owner record atomically and never replaces a legacy/live lock.
      try { await link(candidate, filename); break; }
      catch (error) {
        const code = (error as NodeJS.ErrnoException).code!;
        if (code !== 'EEXIST' && !(process.platform === 'win32' && busyCodes.has(code))) throw error;
        let owner: Owner | null | undefined;
        try {
          owner = await ownerOf(filename, deadline);
        } catch (ownerError) {
          const ownerCode = (ownerError as NodeJS.ErrnoException).code!;
          if (process.platform === 'win32' && busyCodes.has(ownerCode)) {
            if (Date.now() >= deadline) throwLockTimeout(undefined);
            await pause(Math.min(25, Math.max(0, deadline - Date.now())));
            continue;
          }
          throw ownerError;
        }
        if (owner === null) throw new Error(`Lock has no verifiable owner: ${filename}. Close all OpenMotion processes before removing this legacy lock. For an empty workspace.lock, run scripts/recover-workspace-lock.ts --data-dir with this workspace directory to inspect offline recovery.`);
        let reclaimedDeadOwner = false;
        if (owner && !alive(owner.pid)) {
          reclaimedDeadOwner = true;
          try {
            await withProcessLock(filename + '.reclaim', async () => {
              if ((await ownerOf(filename, deadline))?.token === owner.token) await retryBusy(() => unlink(filename), deadline);
            }, Math.max(1, deadline - Date.now()));
          } catch (reclaimError) {
            const reclaimCode = (reclaimError as NodeJS.ErrnoException).code!;
            if (process.platform === 'win32' && busyCodes.has(reclaimCode)) {
              if (Date.now() >= deadline) throwLockTimeout(undefined);
              await pause(Math.min(25, Math.max(0, deadline - Date.now())));
              continue;
            }
            throw reclaimError;
          }
        }
        if (Date.now() >= deadline) {
          const confirmedOwner = reclaimedDeadOwner
            ? await ownerOf(filename, Date.now() + 25).catch(() => undefined)
            : owner ?? await ownerOf(filename, Date.now() + 25).catch(() => undefined);
          throwLockTimeout(confirmedOwner ?? undefined);
        }
        await pause(Math.min(25, Math.max(0, deadline - Date.now())));
      }
    }
    try { return await work(); }
    finally { if ((await ownerOf(filename))?.token === token) await retryBusy(() => unlink(filename)); }
  } finally { await rm(candidate, { force: true }).catch(() => {}); }
}
