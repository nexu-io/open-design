import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import type * as NodePty from 'node-pty';

const NODE_PTY_UNAVAILABLE_CODE = 'NODE_PTY_UNAVAILABLE';

/**
 * What an operator does about a missing/uncompiled node-pty addon. node-pty
 * publishes no Linux prebuild, so a source install has to compile it, and pnpm
 * only runs node-pty's build script when the root package.json lists it in
 * `pnpm.onlyBuiltDependencies`. node-pty is a dependency of the daemon package,
 * not of the workspace root, so the rebuild has to be recursive.
 */
export const NODE_PTY_REMEDY =
  'In a source checkout, make sure `node-pty` is listed in `pnpm.onlyBuiltDependencies` in the root '
  + 'package.json, then run `pnpm -r rebuild node-pty` (Linux needs a C/C++ toolchain); '
  + 'for the packaged app, reinstall it.';

export class NodePtyUnavailableError extends Error {
  readonly code = NODE_PTY_UNAVAILABLE_CODE;
  /**
   * First line of the loader failure, e.g. node-pty's
   * `Failed to load native module: pty.node, checked: …`. Node appends a
   * `Require stack` of absolute install paths on later lines; those stay in
   * `cause` and are not part of the user-facing reason.
   */
  readonly reason: string;

  constructor(cause: unknown) {
    const reason = (cause instanceof Error ? cause.message : String(cause)).split('\n', 1)[0]!.trim();
    super(`The native PTY helper (node-pty) could not be loaded: ${reason}`, { cause });
    this.name = 'NodePtyUnavailableError';
    this.reason = reason;
  }
}

export function isNodePtyUnavailableError(error: unknown): error is NodePtyUnavailableError {
  return error instanceof NodePtyUnavailableError
    || (
      error instanceof Error
      && 'code' in error
      && error.code === NODE_PTY_UNAVAILABLE_CODE
      && 'reason' in error
      && typeof error.reason === 'string'
    );
}

/**
 * Resolve node-pty's POSIX spawn-helper candidates without importing its
 * native addon. The lookup keeps Terminal users on the package-relative
 * runtime boundary used by the packaged app.
 */
export function spawnHelperCandidatePaths(): string[] {
  if (process.platform === 'win32') return [];
  let packageRoot: string;
  try {
    const require = createRequire(import.meta.url);
    packageRoot = path.dirname(path.dirname(require.resolve('node-pty')));
  } catch {
    return [];
  }
  return [
    path.join(packageRoot, 'build', 'Release', 'spawn-helper'),
    path.join(packageRoot, 'prebuilds', `${process.platform}-${process.arch}`, 'spawn-helper'),
  ];
}

/**
 * npm's published prebuild may unpack spawn-helper without execute bits.
 * Repair it before loading node-pty; failure remains best-effort because the
 * subsequent import/spawn provides the attributable capability error.
 */
export function ensureSpawnHelperExecutable(): void {
  for (const file of spawnHelperCandidatePaths()) {
    try {
      const metadata = fs.statSync(file);
      if (metadata.mode & 0o100) continue;
      fs.chmodSync(file, metadata.mode | 0o111);
    } catch {
      // Missing/read-only candidates are handled by the import or spawn call.
    }
  }
}

let loadedNodePty: typeof NodePty | null = null;

export async function loadNodePty(): Promise<typeof NodePty> {
  if (loadedNodePty != null) return loadedNodePty;
  ensureSpawnHelperExecutable();
  try {
    loadedNodePty = (await import('node-pty')) as typeof NodePty;
    return loadedNodePty;
  } catch (error) {
    throw new NodePtyUnavailableError(error);
  }
}
