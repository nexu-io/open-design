import { chmod, lstat, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { atomicWrite, readBytes, restrictWindows } from '../agent-models/engine/io.ts';

// Reuse a directory ACL only for the same filesystem object in this process.
// Every newly created file still gets its own protected ACL before writing.
const prepared = new Map<string, { identity: string; ready: Promise<void> }>();
const windows = process.platform === 'win32';
let nativeDirectoryAcl: ((directory: string) => boolean) | undefined;

export function installWindowsDirectoryAcl(restrict: (directory: string) => boolean) {
  nativeDirectoryAcl = restrict;
}

async function protectDirectory(dir: string) {
  if (!nativeDirectoryAcl) return restrictWindows(dir, undefined, true);
  if (nativeDirectoryAcl(path.toNamespacedPath(dir)) !== true) {
    throw new Error('Cannot restrict access to the private directory.');
  }
}

// Check every managed component before recursive mkdir can follow a link.
async function checkParents(dir: string) {
  const parent = path.dirname(dir);
  if (parent !== dir && parent.split(path.sep).includes('.opentv')) await checkParents(parent);
  return checkDirectory(dir);
}

async function checkDirectory(dir: string) {
  const entry = await lstat(dir).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (entry && !entry.isDirectory()) throw new Error('Expected a private directory, not a symbolic link.');
  return entry;
}

export async function preparePrivateDirectory(dir: string) {
  await checkParents(dir);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const entry = await checkDirectory(dir);
  if (!entry) throw new Error('Private directory unavailable.');
  if (!windows) return chmod(dir, 0o700);
  const identity = [entry.dev, entry.ino, entry.birthtimeMs].join('/');
  const previous = prepared.get(dir);
  if (previous?.identity === identity) return previous.ready;
  const ready = protectDirectory(dir);
  prepared.set(dir, { identity, ready });
  try {
    await ready;
  } catch (error) {
    if (prepared.get(dir)?.ready === ready) prepared.delete(dir);
    throw error;
  } finally {
    if (prepared.get(dir)?.ready === ready && !managedConfigPath(dir)) prepared.delete(dir);
  }
}

export async function readConfigBytes(file: string) {
  await checkParents(path.dirname(file));
  return readBytes(file);
}

export async function prepareConfigDirectory(file: string, managed = managedConfigPath(file)) {
  const dir = path.dirname(file);
  // OPENTV_CONFIG_PATH can point into an existing project or even the user's home.
  // Never change permissions on those caller-owned directories.
  if (managed || !(await checkParents(dir))) await preparePrivateDirectory(dir);
}

export async function writePrivateConfig(file: string, data: string, managed = true, assertLocked?: () => void) {
  await prepareConfigDirectory(file, managed);
  await readConfigBytes(file);
  await atomicWrite(file, data, assertLocked && (async () => assertLocked()), 'required');
}

export function managedConfigPath(file: string) {
  const relative = path.relative(path.join(os.homedir(), '.opentv'), file);
  return !path.isAbsolute(relative) && !relative.startsWith('..' + path.sep) && relative !== '..';
}
