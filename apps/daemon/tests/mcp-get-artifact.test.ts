import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import express from 'express';
import type { Express } from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getArtifact, fetchProjectFile, handleMcpToolCall } from '../src/mcp.js';

// A minimal mock of the daemon's project file endpoints. Tests control
// the file list and per-file response via the opts object.
interface DaemonAppOpts {
  files?: Array<{ name: string }>;
  fileContent?: string;
  contentType?: string;
  contentLength?: number | null;
  failFile?: string;
  chunked?: boolean;
  gzip?: boolean;
}

interface Harness {
  server: http.Server;
  baseUrl: string;
}

interface TextContent {
  type: string;
  text: string;
}

interface ArtifactBody {
  truncated: boolean;
  skippedFileCount?: number;
  files: unknown[];
}

function firstText(content: TextContent[]): string {
  const item = content[0];
  if (item == null) throw new Error('expected MCP text content');
  return item.text;
}

function parseArtifactBody(text: string): ArtifactBody {
  return JSON.parse(text) as ArtifactBody;
}

function makeDaemonApp(opts: DaemonAppOpts = {}): Express {
  const {
    files = [],
    fileContent = 'body {}',
    contentType = 'text/css',
    contentLength = null,
    failFile,
    chunked = false,
    gzip = false,
  } = opts;
  const app = express();

  app.get('/api/projects/:id', (_req, res) =>
    res.json({
      project: { id: _req.params.id, name: 'Test', metadata: { entryFile: 'index.html' } },
    }),
  );

  app.get('/api/projects/:id/files', (_req, res) => res.json({ files }));

  app.get('/api/projects/:id/raw/*splat', (_req, res) => {
    if (_req.params.splat?.join('/') === failFile) {
      res.status(500).json({ error: 'fixture read failure' });
      return;
    }
    const headers: Record<string, string> = { 'content-type': contentType };
    if (contentLength != null) headers['content-length'] = String(contentLength);
    if (gzip) {
      res.set(headers).set('content-encoding', 'gzip').send(gzipSync(fileContent));
      return;
    }
    if (chunked) {
      res.set(headers).write(fileContent);
      res.end();
      return;
    }
    res.set(headers).send(fileContent);
  });

  return app;
}

function startServer(app: Express): Promise<Harness> {
  return new Promise((resolve) => {
    const tmp = http.createServer();
    tmp.listen(0, '127.0.0.1', () => {
      const { port } = tmp.address() as AddressInfo;
      tmp.close(() => {
        const server = app.listen(port, '127.0.0.1', () =>
          resolve({ server, baseUrl: `http://127.0.0.1:${port}` }),
        );
      });
    });
  });
}

const PROJECT_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

describe('getArtifact file-count cap (MAX_FILES = 200)', () => {
  let server: http.Server;
  let baseUrl: string;

  const fileList = Array.from({ length: 250 }, (_, i) => ({ name: `file${i}.css` }));

  beforeAll(async () => {
    const r = await startServer(makeDaemonApp({ files: fileList, fileContent: 'a {}', contentType: 'text/css' }));
    server = r.server;
    baseUrl = r.baseUrl;
  });

  afterAll(() => new Promise((resolve) => server.close(resolve)));

  it('caps at 200 files and sets truncated: true when the project has 250 files', async () => {
    const result = await getArtifact(baseUrl, PROJECT_ID, 'index.html', 'all', 10_000_000);
    const body = parseArtifactBody(firstText(result.content));
    expect(body.truncated).toBe(true);
    expect(body.files.length).toBe(200);
  });
});

describe('getArtifact maxBytes cap', () => {
  let server: http.Server;
  let baseUrl: string;

  // 10 files, each 200 bytes. With maxBytes=400 the third loop iteration
  // finds totalTextBytes >= maxBytes and sets truncated: true.
  const fileList = Array.from({ length: 10 }, (_, i) => ({ name: `file${i}.css` }));
  const fileContent = 'a'.repeat(200);

  beforeAll(async () => {
    const r = await startServer(makeDaemonApp({ files: fileList, fileContent, contentType: 'text/css' }));
    server = r.server;
    baseUrl = r.baseUrl;
  });

  afterAll(() => new Promise((resolve) => server.close(resolve)));

  it('stops fetching and sets truncated: true when byte cap is reached', async () => {
    const result = await getArtifact(baseUrl, PROJECT_ID, 'index.html', 'all', 400);
    const body = parseArtifactBody(firstText(result.content));
    expect(body.truncated).toBe(true);
    expect(body.files.length).toBeLessThan(10);
  });
});

describe('public MCP get_artifact hard text budget', () => {
  const text = '你好🙂';
  const size = Buffer.byteLength(text, 'utf8');

  it.each(['auto', 'shallow'])('rejects an oversized default entry in %s mode', async (include) => {
    const { server, baseUrl } = await startServer(makeDaemonApp({
      fileContent: text,
      contentType: 'text/html',
    }));
    try {
      const args = { project: PROJECT_ID, include, maxBytes: size - 1 };
      const result = await handleMcpToolCall(baseUrl, 'get_artifact', { ...args, strictMaxBytes: true });
      expect(result.isError).toBe(true);
      expect(firstText(result.content)).toMatch(/BUDGET_EXCEEDED.*index\.html.*10 bytes.*get_file/);
      expect(firstText(result.content)).not.toContain(text);
      for (const softArgs of [args, { ...args, strictMaxBytes: false }]) {
        const soft = await handleMcpToolCall(baseUrl, 'get_artifact', softArgs);
        expect(parseArtifactBody(firstText(soft.content))).toMatchObject({
          entryFile: 'index.html', truncated: false, files: [{ content: text }],
        });
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('counts chunked UTF-8 text and preserves metadata at an exact fit', async () => {
    const { server, baseUrl } = await startServer(makeDaemonApp({
      fileContent: text,
      contentType: 'text/html',
      chunked: true,
    }));
    try {
      const args = { project: PROJECT_ID, include: 'auto', strictMaxBytes: true };
      const rejected = await handleMcpToolCall(baseUrl, 'get_artifact', { ...args, maxBytes: size - 1 });
      expect(rejected.isError).toBe(true);
      expect(firstText(rejected.content)).toMatch(/BUDGET_EXCEEDED.*index\.html.*10 bytes/);
      const exact = await handleMcpToolCall(baseUrl, 'get_artifact', { ...args, maxBytes: size });
      expect(exact.isError).toBeUndefined();
      expect(parseArtifactBody(firstText(exact.content))).toMatchObject({
        entryFile: 'index.html',
        projectId: PROJECT_ID,
        manifest: { entryFile: 'index.html' },
        truncated: false,
        files: [{ name: 'index.html', mime: 'text/html', binary: false, content: text }],
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it.each(['auto', 'shallow'])('measures a UTF-8 entry with a BOM after decoding in %s mode', async (include) => {
    const { server, baseUrl } = await startServer(makeDaemonApp({
      fileContent: '\uFEFF' + text,
      contentType: 'text/html',
    }));
    try {
      const args = { project: PROJECT_ID, include, strictMaxBytes: true };
      const exact = await handleMcpToolCall(baseUrl, 'get_artifact', { ...args, maxBytes: size });
      expect(exact.isError).toBeUndefined();
      expect(parseArtifactBody(firstText(exact.content))).toMatchObject({
        entryFile: 'index.html',
        files: [{ name: 'index.html', content: text, size: size + 3 }],
      });
      const rejected = await handleMcpToolCall(baseUrl, 'get_artifact', { ...args, maxBytes: size - 1 });
      expect(rejected.isError).toBe(true);
      expect(firstText(rejected.content)).toContain('BUDGET_EXCEEDED');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('uses decoded text bytes for a compressed response', async () => {
    const { server, baseUrl } = await startServer(makeDaemonApp({ fileContent: text, gzip: true }));
    try {
      const args = { project: PROJECT_ID, include: 'shallow', strictMaxBytes: true };
      const exact = await handleMcpToolCall(baseUrl, 'get_artifact', { ...args, maxBytes: size });
      expect(exact.isError).toBeUndefined();
      expect(parseArtifactBody(firstText(exact.content))).toMatchObject({ files: [{ content: text }] });
      const rejected = await handleMcpToolCall(baseUrl, 'get_artifact', { ...args, maxBytes: size - 1 });
      expect(rejected.isError).toBe(true);
      expect(firstText(rejected.content)).toMatch(/BUDGET_EXCEEDED.*index\.html.*10 bytes/);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it.each(['auto', 'all'])('applies the decoded budget to the remaining files in %s mode', async (include) => {
    const entry = '<link href="theme.css">';
    const css = '/*你好🙂*/';
    const maxBytes = Buffer.byteLength(entry + css, 'utf8');
    const app = express();
    app.get('/api/projects/:id/raw/theme.css', (_req, res) =>
      res.type('text/css').send('\uFEFF' + css),
    );
    app.use(makeDaemonApp({
      files: [{ name: 'index.html' }, { name: 'theme.css' }],
      fileContent: entry,
      contentType: 'text/html',
    }));
    const { server, baseUrl } = await startServer(app);
    try {
      const args = { project: PROJECT_ID, include, strictMaxBytes: true };
      const exact = await handleMcpToolCall(baseUrl, 'get_artifact', { ...args, maxBytes });
      expect(parseArtifactBody(firstText(exact.content))).toMatchObject({
        truncated: false,
        files: [{ name: 'index.html', content: entry }, { name: 'theme.css', content: css }],
      });
      const under = await handleMcpToolCall(baseUrl, 'get_artifact', { ...args, maxBytes: maxBytes - 1 });
      expect(parseArtifactBody(firstText(under.content))).toMatchObject({
        truncated: true,
        files: [{ name: 'index.html', content: entry }],
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('rejects invalid hard-budget options instead of silently returning text', async () => {
    const { server, baseUrl } = await startServer(makeDaemonApp({ fileContent: text }));
    try {
      const args = { project: PROJECT_ID, include: 'shallow' };
      const wrongFlag = await handleMcpToolCall(baseUrl, 'get_artifact', { ...args, strictMaxBytes: 'true' });
      expect(wrongFlag.isError).toBe(true);
      expect(firstText(wrongFlag.content)).toContain('strictMaxBytes must be a boolean');
      const wrongLimit = await handleMcpToolCall(baseUrl, 'get_artifact', {
        ...args, strictMaxBytes: true, maxBytes: 0,
      });
      expect(wrongLimit.isError).toBe(true);
      expect(firstText(wrongLimit.content)).toContain('maxBytes must be a positive finite number');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('getArtifact UTF-8 byte accounting and partial reads', () => {
  it('counts UTF-8 bytes rather than JavaScript string length', async () => {
    const r = await startServer(makeDaemonApp({
      files: [{ name: 'first.css' }, { name: 'second.css' }],
      fileContent: '你好',
      contentType: 'text/css',
    }));
    try {
      const result = await getArtifact(
        r.baseUrl,
        PROJECT_ID,
        'index.html',
        'all',
        6,
      );
      const body = parseArtifactBody(firstText(result.content));
      expect(body.files).toHaveLength(1);
      expect(body.truncated).toBe(true);
    } finally {
      await new Promise<void>((resolve) => r.server.close(() => resolve()));
    }
  });

  it('reports skipped dependency reads as a partial bundle fact', async () => {
    const r = await startServer(makeDaemonApp({
      files: [{ name: 'ok.css' }, { name: 'broken.css' }],
      fileContent: 'ok',
      contentType: 'text/css',
      failFile: 'broken.css',
    }));
    try {
      const result = await getArtifact(
        r.baseUrl,
        PROJECT_ID,
        'index.html',
        'all',
        1_000,
      );
      const body = parseArtifactBody(firstText(result.content));
      expect(body.skippedFileCount).toBe(1);
      expect(body.truncated).toBe(false);
    } finally {
      await new Promise<void>((resolve) => r.server.close(() => resolve()));
    }
  });
});

describe('fetchProjectFile per-file size pre-check', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    const r = await startServer(
      makeDaemonApp({ fileContent: 'x'.repeat(10_000), contentType: 'text/css', contentLength: 10_000 }),
    );
    server = r.server;
    baseUrl = r.baseUrl;
  });

  afterAll(() => new Promise((resolve) => server.close(resolve)));

  it('throws when content-length exceeds remainingBytes without reading the body', async () => {
    await expect(fetchProjectFile(baseUrl, PROJECT_ID, 'styles.css', 5_000)).rejects.toThrow(
      /exceeds remaining budget/,
    );
  });

  it('succeeds and returns content when remainingBytes is sufficient', async () => {
    const file = await fetchProjectFile(baseUrl, PROJECT_ID, 'styles.css', 20_000);
    expect(file.binary).toBe(false);
    expect(file.content?.length).toBe(10_000);
  });
});

describe('getArtifact truncated: true when per-file content-length pre-check fires (include=all)', () => {
  let server: http.Server;
  let baseUrl: string;

  // 5 files, each 250 bytes with explicit content-length.
  // maxBytes=400: file0 (remaining=400, size=250) fetches fine.
  // file1+ (remaining=150, size=250 > 150) hit the BudgetExceededError path.
  // totalTextBytes never reaches maxBytes, so only the pre-check path sets truncated.
  const fileList = Array.from({ length: 5 }, (_, i) => ({ name: `file${i}.css` }));
  const fileContent = 'a'.repeat(250);

  beforeAll(async () => {
    const r = await startServer(
      makeDaemonApp({ files: fileList, fileContent, contentType: 'text/css', contentLength: 250 }),
    );
    server = r.server;
    baseUrl = r.baseUrl;
  });

  afterAll(() => new Promise((resolve) => server.close(resolve)));

  it('sets truncated: true even when totalTextBytes never reaches maxBytes', async () => {
    const result = await getArtifact(baseUrl, PROJECT_ID, 'index.html', 'all', 400);
    const body = parseArtifactBody(firstText(result.content));
    expect(body.truncated).toBe(true);
    expect(body.files.length).toBe(1);
  });
});

describe('public MCP get_artifact active context defaults', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.get('/api/active', (_req, res) =>
      res.json({
        active: true,
        projectId: 'active-project',
        projectName: 'Active Project',
        fileName: 'landing.html',
        ageMs: 50,
      }),
    );
    app.get('/api/projects/:id', (_req, res) =>
      res.json({
        project: {
          id: 'active-project',
          name: 'Active Project',
          metadata: { entryFile: 'index.html' },
        },
      }),
    );
    app.get('/api/projects/:id/raw/*splat', (req, res) => {
      expect(req.params.id).toBe('active-project');
      expect(req.params.splat).toEqual(['landing.html']);
      res.set({ 'content-type': 'text/html' }).send('<!doctype html><h1>Active artifact</h1>');
    });
    const r = await startServer(app);
    server = r.server;
    baseUrl = r.baseUrl;
  });

  afterAll(() => new Promise((resolve) => server.close(resolve)));

  it('uses the active file ahead of metadata.entryFile when project and entry are omitted', async () => {
    const result = await handleMcpToolCall(baseUrl, 'get_artifact', { include: 'shallow' });
    const body = parseArtifactBody(firstText(result.content)) as ArtifactBody & {
      entryFile?: string;
      usedActiveContext?: { projectId?: string; fileName?: string };
    };
    expect(body.entryFile).toBe('landing.html');
    expect(body.files).toHaveLength(1);
    expect(body.usedActiveContext).toMatchObject({
      projectId: 'active-project',
      fileName: 'landing.html',
    });
  });
});

describe('public MCP get_artifact active context fallbacks', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.get('/api/active', (_req, res) =>
      res.json({
        active: true,
        projectId: 'active-project',
        projectName: 'Active Project',
        ageMs: 50,
      }),
    );
    app.get('/api/projects/:id', (req, res) =>
      res.json({
        project: {
          id: req.params.id,
          name: req.params.id === 'active-project' ? 'Active Project' : 'Explicit Project',
          metadata: { entryFile: 'index.html' },
        },
      }),
    );
    app.get('/api/projects/:id/raw/*splat', (req, res) => {
      res.set({ 'content-type': 'text/html' }).send(`<!doctype html><h1>${req.params.splat.join('/')}</h1>`);
    });
    const r = await startServer(app);
    server = r.server;
    baseUrl = r.baseUrl;
  });

  afterAll(() => new Promise((resolve) => server.close(resolve)));

  it('falls back to metadata.entryFile when the active project has no active file', async () => {
    const result = await handleMcpToolCall(baseUrl, 'get_artifact', { include: 'shallow' });
    const body = parseArtifactBody(firstText(result.content)) as ArtifactBody & {
      entryFile?: string;
      usedActiveContext?: { projectId?: string; fileName?: string | null };
      files?: Array<{ content?: string | null }>;
    };
    expect(body.entryFile).toBe('index.html');
    expect(body.usedActiveContext).toMatchObject({
      projectId: 'active-project',
      fileName: null,
    });
    expect(body.files?.[0]?.content).toContain('<h1>index.html</h1>');
  });

  it('does not stamp active context when project and entry are explicit', async () => {
    const result = await handleMcpToolCall(baseUrl, 'get_artifact', {
      project: PROJECT_ID,
      entry: 'explicit.html',
      include: 'shallow',
    });
    const body = parseArtifactBody(firstText(result.content)) as ArtifactBody & {
      entryFile?: string;
      usedActiveContext?: unknown;
      files?: Array<{ content?: string | null }>;
    };
    expect(body.entryFile).toBe('explicit.html');
    expect(body.usedActiveContext).toBeUndefined();
    expect(body.files?.[0]?.content).toContain('<h1>explicit.html</h1>');
  });
});
