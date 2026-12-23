import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  closeDatabase,
  ensureWorkspaceProject,
  insertProject,
  openDatabase,
} from '../../src/db.js';
import { projectPoweredPreviewHostname } from '../../src/http/powered-preview-origin.js';
import { startServer } from '../../src/server.js';

function rawHttpRequest(
  url: string,
  options: { method?: string; headers?: http.OutgoingHttpHeaders } = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(new URL(url), options, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        body += chunk;
      });
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body,
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

describe('OPEND-8508 powered preview and preview-url workspace authorization', () => {
  let daemon: {
    url: string;
    server: http.Server;
    shutdown?: () => Promise<void> | void;
  } | null = null;
  let authorityServer: http.Server | null = null;

  afterEach(async () => {
    if (daemon) {
      const current = daemon;
      daemon = null;
      await Promise.resolve(current.shutdown?.());
      current.server.closeAllConnections?.();
      if (current.server.listening) {
        await new Promise<void>((resolve) => current.server.close(() => resolve()));
      }
    }
    if (authorityServer) {
      const current = authorityServer;
      authorityServer = null;
      current.closeAllConnections?.();
      if (current.listening) {
        await new Promise<void>((resolve) => current.close(() => resolve()));
      }
    }
    vi.unstubAllEnvs();
    closeDatabase();
  });

  async function startFixture(directoryItems: () => Array<Record<string, unknown>>) {
    authorityServer = http.createServer((req, res) => {
      if (req.url?.startsWith('/api/v1/workspaces')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ items: directoryItems() }));
        return;
      }
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'not found' }));
    });
    await new Promise<void>((resolve) => authorityServer!.listen(0, '127.0.0.1', resolve));
    const address = authorityServer.address();
    if (!address || typeof address === 'string') throw new Error('authority server did not bind');

    vi.stubEnv('OD_WORKSPACE_CONTEXT_SOURCE', 'vela');
    vi.stubEnv('VELA_API_URL', `http://127.0.0.1:${address.port}`);
    vi.stubEnv('VELA_CONTROL_KEY', 'powered-preview-test-key');
    vi.stubEnv('OD_COLLAB_TRANSPORT', 'off');
    vi.stubEnv('OD_RESOURCE_TRANSPORT', 'off');
    vi.stubEnv('OD_TEAM_PROJECTS_TRANSPORT', 'off');

    daemon = (await startServer({ port: 0, returnServer: true })) as typeof daemon;
    if (!daemon) throw new Error('daemon failed to start');
    const dataDir = process.env.OD_DATA_DIR;
    if (!dataDir) throw new Error('OD_DATA_DIR is required by the test harness');
    const db = openDatabase(process.cwd(), { dataDir });
    return { url: daemon.url, port: new URL(daemon.url).port, db, dataDir };
  }

  it('authorizes scoped /powered/ HTML + assets and /preview-url while failing closed without valid membership', async () => {
    const workspaceId = `ws-${randomUUID()}`;
    const workspaceMemberId = `member-${randomUUID()}`;
    let memberActive = true;
    const fixture = await startFixture(() => (
      memberActive
        ? [{
            workspaceId,
            workspaceName: 'Team Workspace',
            workspaceType: 'team',
            workspaceMemberId,
            role: 'owner',
            memberStatus: 'active',
            lifecycleState: 'active',
          }]
        : []
    ));

    const projectId = `caustic-pool-${randomUUID()}`;
    const now = Date.now();
    insertProject(fixture.db, { id: projectId, name: 'Caustic Pool', createdAt: now, updatedAt: now });
    ensureWorkspaceProject(fixture.db, {
      projectId,
      workspaceId,
      visibility: 'personal',
      resourceState: 'active',
      createdByWorkspaceMemberId: workspaceMemberId,
      updatedByWorkspaceMemberId: workspaceMemberId,
      resourceHubResourceId: null,
      cloudTombstonedAt: null,
      syncState: 'local_only',
    });

    const projectDir = path.join(fixture.dataDir, 'projects', projectId);
    await mkdir(projectDir, { recursive: true });
    await writeFile(
      path.join(projectDir, 'caustic-pool.html'),
      '<!doctype html><html><head><link rel="stylesheet" href="pool.css"></head><body><canvas id="gl"></canvas><script src="shader.js"></script><script>gl.getContext("webgl2")</script></body></html>',
      'utf8',
    );
    await writeFile(path.join(projectDir, 'pool.css'), 'body { margin: 0; }', 'utf8');
    await writeFile(path.join(projectDir, 'shader.js'), 'console.log("ok");', 'utf8');
    await writeFile(path.join(projectDir, 'worker.js'), 'self.postMessage("ready");', 'utf8');

    const host = `${projectPoweredPreviewHostname(projectId)}:${fixture.port}`;

    // 1. Headerless / unscoped powered preview fails closed with 400 WORKSPACE_CONTEXT_REQUIRED.
    const unscopedPowered = await rawHttpRequest(
      `${fixture.url}/api/projects/${projectId}/powered/caustic-pool.html`,
      { headers: { Host: host, 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Dest': 'iframe' } },
    );
    expect(unscopedPowered.status).toBe(400);
    expect(JSON.parse(unscopedPowered.body)).toMatchObject({
      error: { code: 'WORKSPACE_CONTEXT_REQUIRED' },
    });

    // 2. Scoped powered preview succeeds and rewrites relative HTML assets onto /powered/ with scope.
    const scopeQuery = `workspaceId=${encodeURIComponent(workspaceId)}&workspaceMemberId=${encodeURIComponent(workspaceMemberId)}`;
    const scopedPowered = await rawHttpRequest(
      `${fixture.url}/api/projects/${projectId}/powered/caustic-pool.html?${scopeQuery}`,
      { headers: { Host: host, 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Dest': 'iframe' } },
    );
    expect(scopedPowered.status).toBe(200);
    expect(scopedPowered.headers['document-isolation-policy']).toBe('isolate-and-credentialless');
    expect(scopedPowered.body).toContain(
      `/api/projects/${projectId}/powered/pool.css?${scopeQuery}`,
    );
    expect(scopedPowered.body).toContain(
      `/api/projects/${projectId}/powered/shader.js?${scopeQuery}`,
    );

    // 3. Same-origin JS subresources (e.g. new Worker('./worker.js')) inherit scope from the same-project Referer.
    const workerViaReferer = await rawHttpRequest(
      `${fixture.url}/api/projects/${projectId}/powered/worker.js`,
      {
        headers: {
          Host: host,
          Referer: `http://${host}/api/projects/${projectId}/powered/caustic-pool.html?${scopeQuery}`,
          'Sec-Fetch-Site': 'same-origin',
        },
      },
    );
    expect(workerViaReferer.status).toBe(200);
    expect(workerViaReferer.body).toContain('ready');

    // 4. Unscoped worker without Referer still fails closed.
    const unscopedWorker = await rawHttpRequest(
      `${fixture.url}/api/projects/${projectId}/powered/worker.js`,
      { headers: { Host: host, 'Sec-Fetch-Site': 'same-origin' } },
    );
    expect(unscopedWorker.status).toBe(400);

    // 5. Cross-workspace /preview-url fails closed without headers and succeeds with headers.
    const unscopedPreviewUrl = await fetch(
      `${fixture.url}/api/projects/${projectId}/preview-url?file=caustic-pool.html`,
    );
    expect(unscopedPreviewUrl.status).toBe(400);
    await expect(unscopedPreviewUrl.json()).resolves.toMatchObject({
      error: { code: 'WORKSPACE_CONTEXT_REQUIRED' },
    });

    const scopedPreviewUrl = await fetch(
      `${fixture.url}/api/projects/${projectId}/preview-url?file=caustic-pool.html`,
      {
        headers: {
          'x-od-workspace-id': workspaceId,
          'x-od-workspace-member-id': workspaceMemberId,
        },
      },
    );
    expect(scopedPreviewUrl.status).toBe(200);
    const previewBody = (await scopedPreviewUrl.json()) as { url: string; expiresAt: number };
    expect(previewBody.url).not.toContain(workspaceId);
    expect(previewBody.url).not.toContain(workspaceMemberId);

    // Minted opaque scope serves preview HTML and renews cleanly.
    const servedPreview = await fetch(`${fixture.url}${previewBody.url}`);
    expect(servedPreview.status).toBe(200);
    const scope = /\/preview\/([^/]+)\//u.exec(previewBody.url)?.[1];
    expect(scope).toBeTruthy();
    const renewed = await fetch(
      `${fixture.url}/api/projects/${projectId}/preview/${scope}/renew`,
      {
        method: 'POST',
        headers: { 'x-od-preview-scope-renewal': '1' },
      },
    );
    expect(renewed.status).toBe(200);

    // 6. Once membership is revoked, powered preview, Referer subresources, and preview scope all fail closed.
    memberActive = false;
    const revokedPowered = await rawHttpRequest(
      `${fixture.url}/api/projects/${projectId}/powered/caustic-pool.html?${scopeQuery}`,
      { headers: { Host: host, 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Dest': 'iframe' } },
    );
    expect(revokedPowered.status).toBe(403);
    const revokedWorker = await rawHttpRequest(
      `${fixture.url}/api/projects/${projectId}/powered/worker.js`,
      {
        headers: {
          Host: host,
          Referer: `http://${host}/api/projects/${projectId}/powered/caustic-pool.html?${scopeQuery}`,
          'Sec-Fetch-Site': 'same-origin',
        },
      },
    );
    expect(revokedWorker.status).toBe(403);
    const revokedPreview = await fetch(`${fixture.url}${previewBody.url}`);
    expect(revokedPreview.status).toBe(403);
  });
});
