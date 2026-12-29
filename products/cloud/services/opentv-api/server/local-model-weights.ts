import { lstat, mkdir, rm } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import lockfile from 'proper-lockfile';
import path from 'node:path';
import os from 'node:os';
import { reserveH3 } from './storage-maintenance.ts';
import { resolveOpenSkydiveHome } from './openskydive-home.ts';
import localPins from '../../../packages/opentv-shared/local-models.json' with { type: 'json' };
import { downloadH3Artifact, matchesArtifact, regularFile } from './providers/h3-download.ts';

import amphion from './amphion-live-files.json' with { type: 'json' };

export const AMPHION_LIVE_MODEL_ID = 'amphionlive-9b';

// AmphionLive owns a separate cache outside the desktop OpenSkydive cleanup root.
const pins = { ...localPins, [AMPHION_LIVE_MODEL_ID]: amphion };

export interface ModelLocation {
  id: keyof typeof pins;
  localPath: string;
}

export function expectedBytes(model: ModelLocation) {
  return pins[model.id].files.reduce((total, file) => total + file.size, 0);
}

// All relative names come from the shipped manifest. Reject redirected
// directories too, including junctions left by older manual installs.
async function targetPath(model: ModelLocation, relative: string, create: boolean) {
  const home = resolveOpenSkydiveHome();
  const standard = model.localPath === path.join(home, pins[model.id].folder);
  // Check both managed path components. Explicit custom roots can live on linked volumes.
  const root = home === resolveOpenSkydiveHome({}) ? os.homedir() : home;
  const anchor = standard ? root : path.dirname(model.localPath);
  const target = path.join(model.localPath, relative);
  if (create) await mkdir(anchor, { recursive: true });
  let dir = anchor;
  for (const part of path.relative(anchor, path.dirname(target)).split(path.sep)) {
    dir = path.join(dir, part);
    if (create) await mkdir(dir, { recursive: true });
    if (!(await lstat(dir)).isDirectory()) throw new Error('Unsafe model directory');
  }
  return target;
}

export async function modelProgress(model: ModelLocation) {
  let bytes = 0;
  let diskBytes = 0;
  let storageIncomplete = false;
  const unreadable = (name: string) => {
    if (!storageIncomplete) console.warn('Cannot read local model progress', model.id, name);
    storageIncomplete = true;
    return undefined;
  };
  for (const item of pins[model.id].files) {
    try {
      const target = await targetPath(model, item.path, false);
      const final = await regularFile(target).catch(() => unreadable(item.path));
      const partial = await regularFile(target + '.part').catch(() => unreadable(item.path + '.part'));
      diskBytes += (final?.size ?? 0) + (partial?.size ?? 0);
      // A repair preserves the previous file until the replacement verifies.
      bytes += partial?.size ?? final?.size ?? 0;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') unreadable(item.path);
    }
  }
  return { bytes, diskBytes, storageIncomplete };
}

function clearChecks(model: ModelLocation) {
  for (const item of pins[model.id].files) checks.delete(path.join(model.localPath, item.path));
}

export async function removeModelFiles(model: ModelLocation) {
  try {
    await targetPath(model, '.opendive-manifest.json', false);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return clearChecks(model);
    throw error;
  }
  const lost = new AbortController();
  const release = await lockfile.lock(model.localPath, { onCompromised: error => lost.abort(error) });
  try {
    await removeLocked(model, lost.signal);
    clearChecks(model);
  } finally {
    await release();
  }
}

async function removeLocked(model: ModelLocation, signal: AbortSignal) {
  for (const name of [...pins[model.id].files.map(item => item.path), '.opendive-manifest.json']) {
    try {
      const target = await targetPath(model, name, false);
      for (const file of [target, target + '.part']) {
        if (await regularFile(file)) {
          signal.throwIfAborted();
          await rm(file, { force: true });
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}

// Only the locked downloader or pre-inference verification reads weights.
// Status requests never start a digest or await an in-flight read.
interface Check { fingerprint: string; result: Promise<boolean>; valid?: boolean }
const checks = new Map<string, Check>();
const fingerprintOf = (sha256: string, stat: Stats) =>
  [sha256, stat.dev, stat.ino, stat.ctimeMs, stat.mtimeMs].join(':');
let verification = new AbortController();

export function stopModelVerification() {
  verification.abort();
  verification = new AbortController();
  checks.clear();
}

type ModelState = 'missing' | 'downloaded' | 'verifying' | 'verified' | 'repair';

export async function modelState(model: ModelLocation): Promise<ModelState> {
  let state: ModelState = 'verified';
  try {
    for (const item of pins[model.id].files) {
      const target = await targetPath(model, item.path, false);
      const stat = await regularFile(target);
      if (stat?.size !== item.size) return 'missing';
      const check = checks.get(target);
      if (!check) {
        if (state === 'verified') state = 'downloaded';
      } else if (check.fingerprint !== fingerprintOf(item.sha256, stat) || check.valid === false) {
        return 'repair';
      } else if (check.valid === undefined) state = 'verifying';
    }
    return state;
  } catch {
    // fail-open: an inaccessible or redirected path is never reported as installed.
    return 'missing';
  }
}

export function modelInstalled(state: ModelState) {
  return state !== 'missing' && state !== 'repair';
}

export async function modelAvailable(model: ModelLocation) {
  return modelInstalled(await modelState(model));
}

export async function verifiedModel(model: ModelLocation, owner?: AbortSignal) {
  const signal = owner ? AbortSignal.any([owner, verification.signal]) : verification.signal;
  try {
    for (const item of pins[model.id].files) {
      const target = await targetPath(model, item.path, false);
      const stat = await regularFile(target);
      if (signal.aborted || stat?.size !== item.size) return false;
      const fingerprint = fingerprintOf(item.sha256, stat);
      let check = checks.get(target);
      if (check?.fingerprint !== fingerprint) {
        check = { fingerprint, result: matchesArtifact(target, item, signal) };
        checks.set(target, check);
      }
      try {
        check.valid = await check.result;
        if (!check.valid) return false;
      } catch (error) {
        if (checks.get(target) === check) checks.delete(target);
        throw error;
      }
    }
    return true;
  } catch (error) {
    if (!signal.aborted && (error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('Cannot verify local model', model.id, error);
    return false;
  }
}

// Desktop cleanup takes an exclusive lease for the shared models group.
export async function reserveModelUse() {
  if (resolveOpenSkydiveHome() === resolveOpenSkydiveHome({})) return reserveH3('openskydive');
}

// The desktop sidecar already configures Node's proxy handling. Scope the
// standalone fallback to model requests so MCP and loopback traffic stay unchanged.
export async function modelTransport(env: NodeJS.ProcessEnv): Promise<{ fetch: typeof fetch; close?: () => Promise<void> }> {
  if (env.NODE_USE_ENV_PROXY === '1' || !(env.https_proxy || env.HTTPS_PROXY || env.http_proxy || env.HTTP_PROXY)) {
    return { fetch };
  }
  const { EnvHttpProxyAgent, fetch: proxyRequest } = await import('undici');
  const dispatcher = new EnvHttpProxyAgent({
    httpsProxy: env.https_proxy || env.HTTPS_PROXY,
    httpProxy: env.http_proxy || env.HTTP_PROXY,
    noProxy: env.no_proxy ?? env.NO_PROXY,
  });
  return {
    // Node's bundled fetch may use an older dispatcher API. Use the matching
    // implementation for these URL-only requests with plain headers.
    fetch: ((input: string | URL, init: import('undici').RequestInit) =>
      proxyRequest(input, { ...init, dispatcher })) as typeof fetch,
    close: () => dispatcher.destroy(),
  };
}

export async function downloadModel(model: ModelLocation, endpoint: string, signal: AbortSignal, request = fetch) {
  signal.throwIfAborted();
  await targetPath(model, '.opendive-manifest.json', true);
  const lost = new AbortController();
  const release = await lockfile.lock(model.localPath, { onCompromised: error => lost.abort(error) });
  let releaseUse;
  try {
    releaseUse = await reserveModelUse();
    const transfer = AbortSignal.any([signal, lost.signal]);
    const { repo, revision, files } = pins[model.id];
    for (const item of files) {
      transfer.throwIfAborted();
      const target = await targetPath(model, item.path, true);
      const url = `${endpoint}/${repo}/resolve/${revision}/${item.path}`;
      await downloadH3Artifact(target, { ...item, url }, transfer, () => {}, undefined, { origin: new URL(endpoint).origin, fetch: request });
      // downloadH3Artifact hashes both reused files and promoted replacements.
      // Record the final identity while still holding the model lock and storage lease.
      transfer.throwIfAborted();
      const stat = await regularFile(target);
      if (stat?.size !== item.size) throw new Error('Model changed during download');
      checks.set(target, { fingerprint: fingerprintOf(item.sha256, stat), result: Promise.resolve(true), valid: true });
      // A valid final file can coexist with an obsolete interrupted retry.
      if (await regularFile(target + '.part')) await rm(target + '.part');
    }
    transfer.throwIfAborted();
    const legacy = await targetPath(model, '.opendive-manifest.json', false);
    if (await regularFile(legacy)) await rm(legacy);
  } finally {
    await releaseUse?.();
    await release();
  }
}
