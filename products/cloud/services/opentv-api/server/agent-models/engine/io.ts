import { AsyncLocalStorage } from 'node:async_hooks';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { renameWithRetry } from '../../rename-with-retry.ts';
import { SwitchError } from '../error.ts';

export const stateDir = (home: string) => path.join(home, '.opentv', 'agent-models');
export const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

// Shared by transaction writes and MCP host setup in the same async task.
const currentLock = new AsyncLocalStorage<{ home: string; lost: boolean }>();
const aclFailures = new Set<string>();
export const permissionNotes = (home: string) => aclFailures.has(home)
  ? ['Windows could not restrict access to a private configuration file. Check its permissions.'] : [];

export function assertLocked() {
  if (currentLock.getStore()?.lost) throw new SwitchError('lock_lost');
}

export async function withConfigLock<T>(home: string, work: () => Promise<T>): Promise<T> {
  const dir = stateDir(home);
  await mkdir(dir, { mode: 0o700, recursive: true });
  const lock = { home, lost: false };
  const { default: lockfile } = await import('proper-lockfile');
  const release = await lockfile.lock(dir, {
    onCompromised: () => { lock.lost = true; },
    stale: 15_000,
    retries: { retries: 90, minTimeout: 100, maxTimeout: 250 },
  });
  let completed = false;
  try {
    const result = await currentLock.run(lock, work);
    completed = true;
    return result;
  } finally {
    try {
      if (!lock.lost) await release();
    } catch {
      lock.lost = true;
    }
    if (completed && lock.lost) throw new SwitchError('lock_lost');
  }
}

export async function readBytes(file: string): Promise<Buffer | null> {
  try {
    if (!(await lstat(file)).isFile()) {
      throw new SwitchError('unsupported', 'Symbolic links and non-regular configuration files are unsupported.');
    }
    return await readFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

export function decode(bytes: Buffer | null) {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes ?? undefined);
}

type Run = (command: string, args: string[], options: { windowsHide: boolean; timeout: number; env?: NodeJS.ProcessEnv }) =>
  Promise<{ stdout: string }>;

const runCommand = promisify(execFile);
const sids = new WeakMap<Run, Promise<string>>();

export async function restrictWindows(file: string, run: Run = runCommand, directory = false) {
  const system = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
  if (directory) {
    // icacls /inheritance:r keeps explicit grants from the previous profile.
    // Replace only the DACL of this managed directory in one operation. The
    // path is data, never PowerShell source. Children inherit the private ACL.
    const script = `
      $ErrorActionPreference = 'Stop'
      $sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
      $acl = [System.Security.AccessControl.DirectorySecurity]::new()
      $acl.SetSecurityDescriptorSddlForm('D:P(A;OICI;FA;;;' + $sid + ')', [System.Security.AccessControl.AccessControlSections]::Access)
      [System.IO.Directory]::SetAccessControl($env:OPENTV_PRIVATE_DIRECTORY, $acl)
    `;
    await run(path.win32.join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 15000, env: { ...process.env, OPENTV_PRIVATE_DIRECTORY: file } });
    return;
  }
  const options = { windowsHide: true, timeout: 5000 };
  let cached = sids.get(run);
  if (!cached) {
    cached = run(path.win32.join(system, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], options)
      .then(({ stdout }) => {
        const sid = stdout.match(/S-1-[\d-]+/)?.[0];
        if (!sid) throw new Error('Missing Windows SID');
        return sid;
      });
    sids.set(run, cached);
    cached.catch(() => sids.delete(run));
  }
  const sid = await cached;
  const icacls = path.win32.join(system, 'icacls.exe');
  // The new temporary file is still empty at this point.
  // Establish explicit owner access before removing inherited grants.
  await run(icacls, [file, '/grant:r', '*' + sid + ':F'], options);
  await run(icacls, [file, '/inheritance:r'], options);
}

const platformAcl = process.platform === 'win32' ? restrictWindows : undefined;

export async function atomicWrite(file: string, data: Buffer | string, beforeRename?: () => Promise<void>,
  isPrivate: boolean | 'required' = false, restrict = platformAcl, tempId: string = randomUUID()) {
  assertLocked();
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + '.tmp-' + tempId;
  const handle = await open(temp, 'wx', 0o600);
  try {
    try {
      if (isPrivate && restrict) {
        await restrict(temp).catch(error => {
          if (isPrivate === 'required') throw error;
          const lock = currentLock.getStore();
          if (lock) aclFailures.add(lock.home);
        });
      }
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await renameWithRetry(temp, file, { beforeRename, assertLocked });
  } finally {
    await rm(temp, { force: true }).catch(() => undefined);
  }
}
