import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDatabase, openDatabase } from '../src/db.js';
import { isLocalSameOrigin } from '../src/origin-validation.js';
import { registerProjectOrganizationRoutes } from '../src/routes/project-organization.js';

describe('project organization HTTP routes end-to-end persistence', () => {
  let tmpDir: string;
  let server: http.Server;
  let baseUrl: string;
  let port = 0;

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'od-org-routes-'));
    const db = openDatabase(tmpDir);
    const app = express();
    app.use(express.json());
    const resolvedPortRef = {
      get current() {
        return port;
      },
    };
    registerProjectOrganizationRoutes(app, {
      db,
      http: {
        createSseResponse: () => {},
        isLocalSameOrigin,
        requireLocalDaemonRequest: () => true,
        resolvedPortRef,
        sendApiError: (res: express.Response, status: number, code: string, message: string) =>
          res.status(status).json({ error: { code, message } }),
        sendLiveArtifactRouteError: () => {},
        sendMulterError: () => {},
      },
    });
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    port = typeof address === 'object' && address ? address.port : 0;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('persists created groups, pinned focus state, task status, reordering, and archive across GET reads', async () => {
    const scopeKey = 'ws-1:member-1';

    // 1. Create group
    const createResp = await fetch(`${baseUrl}/api/project-org/groups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scopeKey, name: '橱窗方案', color: 'blue' }),
    });
    expect(createResp.status).toBe(201);
    const created = (await createResp.json()) as { group: { id: string; name: string; color: string } };
    expect(created.group.name).toBe('橱窗方案');

    // 2. Pin to focus + set task state
    const pinResp = await fetch(`${baseUrl}/api/project-org/items/proj-a`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scopeKey, pinned: true, taskState: 'doing', groupId: created.group.id }),
    });
    expect(pinResp.status).toBe(200);
    const pinned = (await pinResp.json()) as { item: { pinned: boolean; taskState: string; groupId: string } };
    expect(pinned.item).toMatchObject({
      pinned: true,
      taskState: 'doing',
      groupId: created.group.id,
    });

    // 3. Reorder items in group
    const reorderResp = await fetch(`${baseUrl}/api/project-org/items/reorder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scopeKey, groupId: created.group.id, projectIds: ['proj-b', 'proj-a'] }),
    });
    expect(reorderResp.status).toBe(200);

    // 4. Read back from fresh GET /api/project-org -> confirms SQLite persistence
    const readResp = await fetch(`${baseUrl}/api/project-org?scopeKey=${encodeURIComponent(scopeKey)}`);
    expect(readResp.status).toBe(200);
    const snapshot = (await readResp.json()) as {
      scopeKey: string;
      groups: Array<{ id: string; name: string }>;
      items: Array<{ projectId: string; groupId: string | null; sortOrder: number | null; pinned: boolean; taskState: string }>;
    };
    expect(snapshot.groups.map((g) => g.name)).toEqual(['橱窗方案']);
    const map = new Map(snapshot.items.map((i) => [i.projectId, i]));
    expect(map.get('proj-b')).toMatchObject({ groupId: created.group.id, sortOrder: 0 });
    expect(map.get('proj-a')).toMatchObject({
      groupId: created.group.id,
      sortOrder: 1,
      pinned: true,
      taskState: 'doing',
    });

    // 5. Archive clears pin and persists
    const archiveResp = await fetch(`${baseUrl}/api/project-org/items/proj-a`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scopeKey, archived: true }),
    });
    expect(archiveResp.status).toBe(200);
    const archived = (await archiveResp.json()) as { item: { archivedAt: number | null; pinned: boolean } };
    expect(archived.item.archivedAt).not.toBeNull();
    expect(archived.item.pinned).toBe(false);
  });
});
