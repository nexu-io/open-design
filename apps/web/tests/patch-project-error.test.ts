import { afterEach, describe, expect, it, vi } from 'vitest';

import { patchProject, patchProjectDetailed } from '../src/state/projects';

/**
 * OPD-linked-dir: `patchProject` used to collapse every non-2xx response into
 * `null`, so the composer could only show "the folder may no longer exist" no
 * matter what the daemon said. `patchProjectDetailed` keeps `{ code, message }`
 * so the caller can surface the real reason (e.g. a daemon-owned metadata
 * guard) instead of blaming the folder.
 */

const FAILURE_BODY = { error: { code: 'BAD_REQUEST', message: 'strategyBinding is daemon-owned' } };

const PATCH = { metadata: { kind: 'prototype' as const, linkedDirs: ['C:\\tmp\\linked'] } };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('patchProject error surfacing', () => {
  it('keeps the daemon error code and message for the caller', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(FAILURE_BODY), { status: 400 })));

    await expect(patchProjectDetailed('p1', PATCH))
      .resolves.toEqual({ error: { code: 'BAD_REQUEST', message: 'strategyBinding is daemon-owned' } });
  });

  it('still returns null from the compatibility wrapper', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(FAILURE_BODY), { status: 400 })));

    await expect(patchProject('p1', PATCH)).resolves.toBeNull();
  });

  it('falls back to the HTTP status when the daemon body is not JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>gateway</html>', { status: 502 })));

    await expect(patchProjectDetailed('p1', PATCH))
      .resolves.toEqual({ error: { code: 'HTTP_502', message: 'HTTP 502' } });
  });

  it('reports a transport failure as NETWORK_ERROR', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));

    await expect(patchProjectDetailed('p1', PATCH))
      .resolves.toEqual({ error: { code: 'NETWORK_ERROR', message: 'fetch failed' } });
  });

  it('returns the project on success', async () => {
    const project = { id: 'p1', name: 'P1', metadata: { linkedDirs: ['C:\\tmp\\linked'] } };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ project }), { status: 200 })));

    await expect(patchProjectDetailed('p1', PATCH)).resolves.toEqual({ project });
  });
});
