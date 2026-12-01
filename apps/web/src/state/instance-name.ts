import { useEffect, useState } from 'react';
import type { AppVersionResponse } from '@open-design/contracts';

// Optional display name of a self-hosted installation (issue #9730).
//
// The daemon owns the value (`OD_INSTANCE_NAME`, normalized there) and serves
// it on `/api/version`. This module only reads it: there is no build-time or
// browser-side source, so one web bundle can sit behind several differently
// named daemons. `null` means "not configured" and every surface keeps the
// product name.

export const DEFAULT_INSTANCE_TITLE = 'OpenDesign';

/**
 * Pull the instance name out of a `/api/version` body.
 *
 * Tolerates an older daemon (no `instance` field) and anything malformed by
 * answering `null`. A blank string is treated as unset, so a misbehaving
 * daemon cannot blank out the tab title.
 */
export function instanceNameFromVersionResponse(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const instance = (body as Partial<AppVersionResponse>).instance;
  if (!instance || typeof instance !== 'object') return null;
  const name = (instance as { name?: unknown }).name;
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  return trimmed ? trimmed : null;
}

/** The browser tab title for a given instance name. */
export function instanceDocumentTitle(name: string | null | undefined): string {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  return trimmed || DEFAULT_INSTANCE_TITLE;
}

let cachedInstanceName: string | null | undefined;
let pendingInstanceName: Promise<string | null> | null = null;
const instanceNameListeners = new Set<(name: string | null) => void>();

// One shared request per page load. A failed request is not cached, so the
// next caller retries instead of pinning the default for the whole session.
// A successful answer is pushed to every mounted `useInstanceName` consumer,
// including the ones whose own earlier attempt failed: the tab title mounts
// first, and a later surface's retry must be able to fix it too.
export function loadInstanceName(): Promise<string | null> {
  if (cachedInstanceName !== undefined) return Promise.resolve(cachedInstanceName);
  if (!pendingInstanceName) {
    pendingInstanceName = (async () => {
      try {
        const res = await fetch('/api/version');
        if (!res.ok) return null;
        const name = instanceNameFromVersionResponse(await res.json());
        cachedInstanceName = name;
        for (const listener of instanceNameListeners) listener(name);
        return name;
      } catch {
        return null;
      } finally {
        pendingInstanceName = null;
      }
    })();
  }
  return pendingInstanceName;
}

/** Test-only: forget the cached answer. */
export function resetInstanceNameCache(): void {
  cachedInstanceName = undefined;
  pendingInstanceName = null;
  instanceNameListeners.clear();
}

/** The configured instance name, or `null` until known / when unset. */
export function useInstanceName(): string | null {
  const [name, setName] = useState<string | null>(cachedInstanceName ?? null);
  useEffect(() => {
    instanceNameListeners.add(setName);
    // A failed load resolves to null without caching; keep the current value
    // in that case and wait for a successful load to arrive via the listener.
    void loadInstanceName().then((next) => {
      if (instanceNameListeners.has(setName) && cachedInstanceName !== undefined) setName(next);
    });
    return () => {
      instanceNameListeners.delete(setName);
    };
  }, []);
  return name;
}
