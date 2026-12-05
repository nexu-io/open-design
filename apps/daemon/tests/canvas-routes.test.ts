import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type {
  CanvasMutationResponse,
  CreateCanvasArtboardResponse,
  ProjectCanvasResponse,
} from '@open-design/contracts';
import { registerCanvasRoutes } from '../src/routes/canvas.js';

describe('daemon canvas routes', () => {
  let tmpDir: string;
  let server: ReturnType<express.Express['listen']>;
  let baseUrl: string;
  let files: Array<{ name: string; path: string; kind: string; type: string }>;

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'od-canvas-route-test-'));
    files = [
      { name: 'index.html', path: 'index.html', kind: 'html', type: 'file' },
      { name: 'wechat-cover.html', path: 'wechat-cover.html', kind: 'html', type: 'file' },
    ];
    await writeFile(path.join(tmpDir, 'index.html'), '<h1>Hero</h1>', 'utf8');
    await writeFile(path.join(tmpDir, 'wechat-cover.html'), '<h1>WeChat</h1>', 'utf8');

    const app = express();
    app.use(express.json());
    registerCanvasRoutes(app, {
      db: {},
      http: {
        createSseResponse: () => {},
        isLocalSameOrigin: () => true,
        requireLocalDaemonRequest: () => true,
        resolvedPortRef: { current: 0 },
        sendApiError: (res: any, status: number, code: string, message: string) =>
          res.status(status).json({ error: { code, message } }),
        sendLiveArtifactRouteError: () => {},
        sendMulterError: () => {},
      },
      paths: {
        PROJECTS_DIR: tmpDir,
      } as any,
      projectStore: {
        getProject: (_db: unknown, id: string) =>
          id === 'proj-1' ? { id: 'proj-1', name: 'Demo Canvas', metadata: {} } : null,
        touchProject: () => {},
      },
      projectFiles: {
        listFiles: async () => files,
        resolveProjectDir: () => tmpDir,
      },
      authorizeProjectRequest: async () => true,
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(tmpDir, { recursive: true, force: true });
  });

  it('auto-derives canvas layout, creates artboard, patches coordinates, and merges stale saves safely', async () => {
    // 1. GET auto-derived canvas
    const get1 = await fetch(`${baseUrl}/api/projects/proj-1/canvas`);
    expect(get1.status).toBe(200);
    const data1 = (await get1.json()) as ProjectCanvasResponse;
    expect(data1.source).toBe('auto');
    expect(data1.persisted).toBe(false);
    expect(data1.manifest.pages[0]!.artboards).toHaveLength(2);
    const heroId = data1.manifest.pages[0]!.artboards[0]!.id;

    // 2. PATCH hero position (user drags artboard)
    const patchRes = await fetch(`${baseUrl}/api/projects/proj-1/canvas/artboards/${heroId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ x: 240, y: 120 }),
    });
    expect(patchRes.status).toBe(200);
    const patchData = (await patchRes.json()) as CanvasMutationResponse;
    expect(patchData.manifest.revision).toBe(1);
    expect(patchData.manifest.pages[0]!.artboards[0]).toMatchObject({ x: 240, y: 120 });

    // 3. Stale PUT from an agent (baseRevision: 0) trying to add a new artboard
    const staleManifest = {
      ...data1.manifest,
      pages: [
        {
          ...data1.manifest.pages[0]!,
          artboards: [
            ...data1.manifest.pages[0]!.artboards,
            { id: 'x-card', title: 'X Card', file: 'x-card.html', width: 1600, height: 900, x: 2500, y: 0 },
          ],
        },
      ],
    };
    const putRes = await fetch(`${baseUrl}/api/projects/proj-1/canvas`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ manifest: staleManifest, baseRevision: 0, mergeStrategy: 'merge-layout' }),
    });
    expect(putRes.status).toBe(200);
    const putData = (await putRes.json()) as CanvasMutationResponse;
    expect(putData.mergedFromConflict).toBe(true);
    // User's dragged coordinates (240, 120) survive the agent's stale write!
    expect(putData.manifest.pages[0]!.artboards[0]).toMatchObject({ id: heroId, x: 240, y: 120 });
    expect(putData.manifest.pages[0]!.artboards).toHaveLength(3);

    // 4. POST new artboard creates starter HTML file on disk + registers artboard
    const postRes = await fetch(`${baseUrl}/api/projects/proj-1/canvas/artboards`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Square Post', width: 1080, height: 1080, preset: 'square-1080' }),
    });
    expect(postRes.status).toBe(201);
    const postData = (await postRes.json()) as CreateCanvasArtboardResponse;
    expect(postData.createdFile).toBe('square-post.html');
    const createdHtml = await readFile(path.join(tmpDir, 'square-post.html'), 'utf8');
    expect(createdHtml).toContain('Square Post');
    expect(createdHtml).toContain('1080 × 1080');

    // 5. DELETE artboard removes it from canvas.json
    const delRes = await fetch(
      `${baseUrl}/api/projects/proj-1/canvas/artboards/${postData.artboard.id}`,
      { method: 'DELETE' },
    );
    expect(delRes.status).toBe(200);
    const delData = (await delRes.json()) as CanvasMutationResponse;
    expect(delData.manifest.pages[0]!.artboards.some((a) => a.id === postData.artboard.id)).toBe(false);
  });
});
