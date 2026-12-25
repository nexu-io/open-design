// @ts-nocheck
// HTTP-layer test for `POST /api/projects/:id/figma/import` — spins up the
// real daemon via `startServer({ port: 0 })`, uploads a synthetic `.fig`
// through the multipart boundary (multer → importFigmaFromBytes), and asserts
// the canonical `figma/` snapshot lands in the project cwd. Mirrors the
// pattern in `handoff-route.test.ts`.

import fs from 'node:fs';
import * as http from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildSampleFig } from './helpers/fig-fixture.js';

const PROJECT_ID = 'figma-import-route-fixture';

describe('POST /api/projects/:id/figma/import — HTTP layer', () => {
  let server: http.Server;
  let baseUrl: string;
  let dataDir: string;

  beforeAll(async () => {
    const { startServer } = await import('../src/server.js');
    const started = (await startServer({ port: 0, returnServer: true })) as unknown as {
      url: string;
      server: http.Server;
    };
    baseUrl = started.url;
    server = started.server;
    dataDir = process.env.OD_DATA_DIR;
    if (!dataDir) throw new Error('OD_DATA_DIR is required for daemon route tests');

    await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: PROJECT_ID, name: 'Figma import fixture' }),
    });
  }, 30_000);

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('decodes an uploaded .fig and stages the figma/ snapshot in the project', async () => {
    const figBytes = await buildSampleFig();
    const form = new FormData();
    form.append('file', new Blob([figBytes]), 'Button kit.fig');
    form.append('notes', 'warm landing page');

    const resp = await fetch(`${baseUrl}/api/projects/${PROJECT_ID}/figma/import`, {
      method: 'POST',
      body: form,
    });
    expect(resp.status).toBe(200);
    const body = await resp.json();

    expect(body.inventory.decoded).toBe(true);
    expect(body.inventory.nodeCount).toBe(4);
    expect(body.inventory.colors).toContain('#3366ff');
    expect(body.snapshotDir).toBe('figma');
    expect(body.files).toContain('figma/tree.json');
    expect(body.suggestedPrompt).toMatch(/Button kit\.fig/);
    expect(body.suggestedPrompt).toMatch(/warm landing page/);

    // The snapshot really landed on disk under the project cwd.
    const treePath = path.join(dataDir, 'projects', PROJECT_ID, 'figma', 'tree.json');
    expect(fs.existsSync(treePath)).toBe(true);
    const tree = JSON.parse(fs.readFileSync(treePath, 'utf8'));
    expect(Array.isArray(tree)).toBe(true);
    expect(tree).toHaveLength(4);
    expect(fs.existsSync(path.join(dataDir, 'projects', PROJECT_ID, 'figma', 'thumbnail.png'))).toBe(true);
  });

  it('imports an uploaded Pencil .pen document into the same figma/ snapshot', async () => {
    const pen = {
      version: '2.28',
      variables: { 'color.brand': { type: 'color', value: '#FF5500' } },
      children: [{
        type: 'page',
        id: 'p1',
        name: 'Home',
        children: [{
          type: 'frame', id: 'hero', name: 'Hero', x: 0, y: 0, width: 390, height: 844, layout: 'none',
          fill: '$color.brand',
          children: [{ type: 'text', id: 'headline', name: 'Headline', x: 24, y: 80, content: 'Hello' }],
        }],
      }],
    };
    const form = new FormData();
    form.append('file', new Blob([JSON.stringify(pen)]), 'Agent canvas.pen');

    const resp = await fetch(`${baseUrl}/api/projects/${PROJECT_ID}/figma/import`, {
      method: 'POST',
      body: form,
    });
    expect(resp.status).toBe(200);
    const body = await resp.json();

    expect(body.inventory).toMatchObject({ decoded: true, source: 'pen-file', pageCount: 1, frameCount: 1 });
    expect(body.inventory.colors).toContain('#ff5500');
    expect(body.label).toBe('Agent canvas.pen');
    expect(body.files).toContain('figma/source.pen');
    expect(body.suggestedPrompt).toMatch(/Pencil file "Agent canvas\.pen"/);

    const tree = JSON.parse(fs.readFileSync(path.join(dataDir, 'projects', PROJECT_ID, 'figma', 'tree.json'), 'utf8'));
    expect(tree.map((node) => node.id)).toEqual(['0:0', 'p1', 'hero', 'headline']);
  });

  it('answers a malformed .pen upload with FIGMA_IMPORT_FAILED', async () => {
    const form = new FormData();
    form.append('file', new Blob(['{"version": "2.28"']), 'broken.pen');
    const resp = await fetch(`${baseUrl}/api/projects/${PROJECT_ID}/figma/import`, {
      method: 'POST',
      body: form,
    });
    expect(resp.status).toBe(400);
    const body = await resp.json();
    expect(body.error?.code ?? body.error).toMatch(/FIGMA_IMPORT_FAILED/);
  });

  it('rejects a request with neither a file nor a Figma URL', async () => {
    const form = new FormData();
    const resp = await fetch(`${baseUrl}/api/projects/${PROJECT_ID}/figma/import`, {
      method: 'POST',
      body: form,
    });
    expect(resp.status).toBe(400);
  });

  it('routes a Figma URL to the migration flow (409)', async () => {
    const form = new FormData();
    form.append('figmaUrl', 'https://figma.com/design/abc123/Test');
    const resp = await fetch(`${baseUrl}/api/projects/${PROJECT_ID}/figma/import`, {
      method: 'POST',
      body: form,
    });
    expect(resp.status).toBe(409);
    const body = await resp.json();
    expect(body.error?.code ?? body.error).toMatch(/FIGMA_URL_NEEDS_MIGRATION/);
  });
});
