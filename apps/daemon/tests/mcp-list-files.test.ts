import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleMcpToolCall, shapeListFilesPage } from '../src/mcp.js';

const PROJECT_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

interface FileEntry {
  name: string;
  path: string;
  mime: string;
  kind: string;
  size: number;
  mtime: number;
}

interface ListFilesPage {
  files?: FileEntry[];
  paths?: string[];
  total?: number;
  hasMore?: boolean;
  nextCursor?: string;
}

function makeFile(name: string): FileEntry {
  return { name, path: name, mime: 'text/html', kind: 'html', size: 15, mtime: 1_700_000_000_000 };
}

function startServer(app: Express): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function parsePage(result: { content: Array<{ text: string }>; isError?: boolean }): ListFilesPage {
  expect(result.isError).not.toBe(true);
  const text = result.content[0]?.text;
  if (text == null) throw new Error('expected MCP text content');
  return JSON.parse(text) as ListFilesPage;
}

describe('MCP list_files pagination', () => {
  let server: http.Server;
  let baseUrl: string;
  let files: FileEntry[];

  beforeAll(async () => {
    // Daemon order is intentionally not path order.
    files = Array.from({ length: 250 }, (_, i) => makeFile(`page-${String(249 - i).padStart(3, '0')}.html`));
    const app = express();
    app.get('/api/projects/:id/files', (_req, res) => res.json({ files }));
    const r = await startServer(app);
    server = r.server;
    baseUrl = r.baseUrl;
  });

  afterAll(() => new Promise((resolve) => server.close(resolve)));

  it('returns the full inventory unchanged when limit and cursor are omitted', async () => {
    const page = parsePage(await handleMcpToolCall(baseUrl, 'list_files', { project: PROJECT_ID }));
    expect(page.files).toHaveLength(250);
    expect(page.hasMore).toBeUndefined();
    expect(page.nextCursor).toBeUndefined();
  });

  it('enumerates every path exactly once across bounded pages', async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = parsePage(
        await handleMcpToolCall(baseUrl, 'list_files', {
          project: PROJECT_ID,
          limit: 100,
          pathsOnly: true,
          ...(cursor ? { cursor } : {}),
        }),
      );
      expect(page.files).toBeUndefined();
      expect(page.paths!.length).toBeLessThanOrEqual(100);
      expect(page.total).toBe(250);
      seen.push(...page.paths!);
      cursor = page.hasMore ? page.nextCursor : undefined;
      if (page.hasMore) expect(page.nextCursor).toBeTruthy();
      else expect(page.nextCursor).toBeUndefined();
      pages += 1;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(seen).toHaveLength(250);
    expect(new Set(seen).size).toBe(250);
    expect(seen).toEqual([...seen].sort());
    expect(seen[0]).toBe('page-000.html');
  });

  it('keeps full metadata in paginated mode unless pathsOnly is set', async () => {
    const page = parsePage(await handleMcpToolCall(baseUrl, 'list_files', { project: PROJECT_ID, limit: 2 }));
    expect(page.files).toEqual([makeFile('page-000.html'), makeFile('page-001.html')]);
    expect(page.hasMore).toBe(true);
  });

  it('reports an error for an invalid cursor or limit', async () => {
    const badCursor = await handleMcpToolCall(baseUrl, 'list_files', { project: PROJECT_ID, cursor: 'not-a-cursor' });
    expect(badCursor.isError).toBe(true);
    expect(badCursor.content.map((c) => c.text).join('\n')).toMatch(/cursor is invalid/);
    const badLimit = await handleMcpToolCall(baseUrl, 'list_files', { project: PROJECT_ID, limit: 0 });
    expect(badLimit.isError).toBe(true);
    expect(badLimit.content.map((c) => c.text).join('\n')).toMatch(/limit must be/);
  });
});

describe('shapeListFilesPage', () => {
  it('neither skips nor repeats remaining paths when files change between pages', () => {
    const first = shapeListFilesPage(
      { files: ['a.html', 'b.html', 'c.html', 'd.html'].map(makeFile) },
      { limit: 2, pathsOnly: true },
    );
    expect(first.paths).toEqual(['a.html', 'b.html']);
    // b.html deleted and aa.html (sorting before the cursor) added between calls.
    const second = shapeListFilesPage(
      { files: ['a.html', 'aa.html', 'c.html', 'd.html', 'e.html'].map(makeFile) },
      { limit: 2, pathsOnly: true, cursor: first.nextCursor },
    );
    expect(second.paths).toEqual(['c.html', 'd.html']);
    expect(second.hasMore).toBe(true);
  });

  it('returns paths for the whole inventory when only pathsOnly is set', () => {
    const shaped = shapeListFilesPage({ files: ['b.html', 'a.html'].map(makeFile) }, { pathsOnly: true });
    expect(shaped).toEqual({ paths: ['b.html', 'a.html'] });
  });

  it('accepts the hard maximum and rejects a limit above it', () => {
    const payload = { files: Array.from({ length: 1500 }, (_, i) => makeFile(`f-${String(i).padStart(4, '0')}`)) };
    const shaped = shapeListFilesPage(payload, { limit: 1000, pathsOnly: true });
    expect((shaped.paths as string[]).length).toBe(1000);
    expect(shaped.hasMore).toBe(true);
    expect(() => shapeListFilesPage(payload, { limit: 5000, pathsOnly: true })).toThrow(
      /limit must be a number between 1 and 1000/,
    );
  });

  it('uses a default page of 50 when only cursor is passed', () => {
    const payload = { files: Array.from({ length: 120 }, (_, i) => makeFile(`f-${String(i).padStart(3, '0')}`)) };
    const first = shapeListFilesPage(payload, { limit: 1 });
    const second = shapeListFilesPage(payload, { cursor: first.nextCursor });
    expect((second.files as FileEntry[]).length).toBe(50);
    expect((second.files as FileEntry[])[0]?.path).toBe('f-001');
    expect(second.hasMore).toBe(true);
  });
});
