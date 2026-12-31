import fs from 'node:fs';
import type http from 'node:http';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startServer } from '../src/server.js';
import { getProject, openDatabase, updateProject } from '../src/db.js';

/**
 * Linked-folder patch: the Web reads a project and echoes its whole `metadata` back
 * when it patches one field (e.g. `linkedDirs`). Every daemon-owned key in that
 * echo used to be a hard 400, so "Link code folder" failed on projects that had
 * a `strategyBinding` or `_commentFiles` — and the UI showed the generic
 * "the folder may no longer exist". These tests pin the corrected contract:
 * daemon-owned values are never writable through PATCH — an echoed or even a
 * mutated value is a no-op, because the stored value always wins.
 */

const STRATEGY_BINDING = {
  schemaVersion: 1,
  provenance: 'automatic_default',
  taskProfile: 'prototype',
  boundAt: 1_700_000_000_000,
};

// `validateLinkedDirs` stores realpath() output, so compare against it too.
const LINKED_DIR = fs.realpathSync.native(process.cwd());

const COMMENT_FILES = {
  schemaVersion: 1,
  revision: 3,
  files: [],
};

describe('PATCH /api/projects/:id daemon-owned metadata', () => {
  let server: http.Server;
  let baseUrl: string;
  let db: ReturnType<typeof openDatabase>;
  const projectsToClean: string[] = [];

  beforeAll(async () => {
    const started = (await startServer({ port: 0, returnServer: true })) as {
      url: string;
      server: http.Server;
    };
    baseUrl = started.url;
    server = started.server;
    db = openDatabase(process.env.OD_DATA_DIR!, { dataDir: process.env.OD_DATA_DIR! });
  });

  afterAll(async () => {
    for (const id of projectsToClean.splice(0)) {
      await fetch(`${baseUrl}/api/projects/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }).catch(() => {});
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  /**
   * POST /api/projects does not persist caller-supplied `strategyBinding`, so
   * seed the record the way the daemon itself does: create the project, then
   * write the daemon-owned metadata straight to the row.
   */
  async function createProject(metadata: Record<string, unknown>): Promise<string> {
    const id = `metadata-patch-${randomUUID()}`;
    projectsToClean.push(id);
    const resp = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, name: 'metadata patch' }),
    });
    expect(resp.status).toBe(200);
    updateProject(db, id, { metadata });
    return id;
  }

  async function patchMetadata(
    id: string,
    metadata: Record<string, unknown>,
  ): Promise<Response> {
    return fetch(`${baseUrl}/api/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ metadata }),
    });
  }

  it('accepts an echoed strategyBinding whose keys were re-serialized in another order', async () => {
    const id = await createProject({ kind: 'prototype', strategyBinding: STRATEGY_BINDING });
    const reordered = {
      taskProfile: 'prototype',
      boundAt: STRATEGY_BINDING.boundAt,
      provenance: 'automatic_default',
      schemaVersion: 1,
    };

    const resp = await patchMetadata(id, {
      kind: 'prototype',
      strategyBinding: reordered,
      linkedDirs: [LINKED_DIR],
    });

    expect(resp.status).toBe(200);
    expect(getProject(db, id)?.metadata?.strategyBinding).toEqual(STRATEGY_BINDING);
    expect(getProject(db, id)?.metadata?.linkedDirs).toEqual([LINKED_DIR]);
  });

  it('accepts an echoed strategyBinding that carries an extra key', async () => {
    const id = await createProject({ kind: 'prototype', strategyBinding: STRATEGY_BINDING });

    const resp = await patchMetadata(id, {
      kind: 'prototype',
      strategyBinding: { ...STRATEGY_BINDING, snapshotId: null },
    });

    expect(resp.status).toBe(200);
    expect(getProject(db, id)?.metadata?.strategyBinding).toEqual(STRATEGY_BINDING);
  });

  it('ignores an attempted strategyBinding change instead of failing the patch', async () => {
    const id = await createProject({ kind: 'prototype', strategyBinding: STRATEGY_BINDING });

    const resp = await patchMetadata(id, {
      kind: 'prototype',
      strategyBinding: { ...STRATEGY_BINDING, boundAt: STRATEGY_BINDING.boundAt + 1 },
    });

    expect(resp.status).toBe(200);
    expect(getProject(db, id)?.metadata?.strategyBinding).toEqual(STRATEGY_BINDING);
  });

  it('drops a binding supplied for a project that has none', async () => {
    const id = await createProject({ kind: 'prototype' });

    const resp = await patchMetadata(id, {
      kind: 'prototype',
      strategyBinding: STRATEGY_BINDING,
    });

    expect(resp.status).toBe(200);
    expect(getProject(db, id)?.metadata?.strategyBinding).toBeUndefined();
  });

  it('ignores an echoed _commentFiles instead of rejecting the whole patch', async () => {
    const id = await createProject({ kind: 'prototype' });
    updateProject(db, id, { metadata: { kind: 'prototype', _commentFiles: COMMENT_FILES } });

    const resp = await patchMetadata(id, {
      kind: 'prototype',
      _commentFiles: { schemaVersion: 1, revision: 99, files: [{ entryPath: 'index.html' }] },
      linkedDirs: [LINKED_DIR],
    });

    expect(resp.status).toBe(200);
    expect(getProject(db, id)?.metadata?._commentFiles).toEqual(COMMENT_FILES);
    expect(getProject(db, id)?.metadata?.linkedDirs).toEqual([LINKED_DIR]);
  });

  it('drops a client-supplied _commentFiles when the project has none', async () => {
    const id = await createProject({ kind: 'prototype' });

    const resp = await patchMetadata(id, {
      kind: 'prototype',
      _commentFiles: COMMENT_FILES,
    });

    expect(resp.status).toBe(200);
    expect(getProject(db, id)?.metadata?._commentFiles).toBeUndefined();
  });

  it('accepts the full metadata echo the Web sends when linking a folder', async () => {
    const id = await createProject({ kind: 'prototype', strategyBinding: STRATEGY_BINDING });
    updateProject(db, id, {
      metadata: {
        ...getProject(db, id)!.metadata,
        _commentFiles: COMMENT_FILES,
      },
    });

    const echoed = {
      ...getProject(db, id)!.metadata,
      linkedDirs: [LINKED_DIR],
    };
    const resp = await patchMetadata(id, echoed);

    expect(resp.status).toBe(200);
    const stored = getProject(db, id)!.metadata;
    expect(stored.linkedDirs).toEqual([LINKED_DIR]);
    expect(stored._commentFiles).toEqual(COMMENT_FILES);
    expect(stored.strategyBinding).toEqual(STRATEGY_BINDING);
  });
});
