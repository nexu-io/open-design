import { mkdtempSync, rmSync } from 'node:fs';
import type http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { handleMcpToolCall, TOOL_DEFS } from '../src/mcp.js';
import { _resetMcpWorkspaceContextCacheForTests } from '../src/mcp-workspace-context.js';
import { startServer } from '../src/server.js';

const originalFetch = globalThis.fetch;

// Non-vela directory: the bridge falls back to headerless behavior, which is
// what the rest of the MCP suites exercise.
function withDirectory(
  fn: (url: string, init?: RequestInit) => Promise<Response>,
): (url: string, init?: RequestInit) => Promise<Response> {
  return async (url: string, init?: RequestInit) => {
    if (String(url).endsWith('/api/workspace/directory')) {
      return new Response(JSON.stringify({ items: [], activeWorkspaceId: null }), { status: 200 });
    }
    return fn(url, init);
  };
}

function firstText(result: { content: Array<{ text: string }> }): string {
  const item = result.content[0];
  if (!item) throw new Error('expected MCP text content');
  return item.text;
}

// mcp.ts caches the project list per baseUrl for 5 s, so give each case its own
// baseUrl to keep fixtures from leaking between tests.
let portCounter = 19000;
function nextBaseUrl(): string {
  portCounter += 1;
  return `http://127.0.0.1:${portCounter}`;
}

function toolDefinition(name: string) {
  const definition = TOOL_DEFS.find((tool) => tool.name === name);
  if (!definition) throw new Error(`expected ${name} in the MCP tool catalog`);
  return definition;
}

// #9779: an agent holding a Claude Design export could create a project and
// write its files one by one, but could not reach the archive importer that
// picks the entry file and keeps nested assets. These cases pin the MCP
// surface that forwards a project-resident archive to the existing
// `POST /api/import/claude-design` route, and pin the two ways it must refuse:
// an argument the schema does not declare (#9775's failure mode), and any
// host-shaped path.
describe('public MCP import_project_archive', () => {
  afterEach(() => {
    _resetMcpWorkspaceContextCacheForTests();
    vi.unstubAllGlobals();
    globalThis.fetch = originalFetch;
  });

  it('advertises a closed schema with no host-path or upload-path argument', () => {
    const definition = toolDefinition('import_project_archive');
    expect(definition.inputSchema).toMatchObject({
      type: 'object',
      additionalProperties: false,
      required: ['path'],
    });
    // The only arguments are the project selector and a project-relative path.
    // Nothing that could name a file on the user's machine.
    expect(Object.keys(definition.inputSchema.properties).sort()).toEqual([
      'path',
      'project',
    ]);
    expect(definition.annotations).toMatchObject({
      readOnlyHint: false,
      idempotentHint: false,
      destructiveHint: false,
    });
  });

  it('forwards a project-resident archive to the existing claude-design importer', async () => {
    const base = nextBaseUrl();
    const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xde, 0xad, 0xbe, 0xef]);
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/projects')) {
        return new Response(
          JSON.stringify({ projects: [{ id: 'source-1', name: 'Staging' }] }),
          { status: 200 },
        );
      }
      if (url.includes('/raw/')) {
        return new Response(zipBytes, {
          status: 200,
          headers: { 'content-type': 'application/zip' },
        });
      }
      expect(url).toBe(`${base}/api/import/claude-design`);
      expect(init?.method).toBe('POST');
      return new Response(
        JSON.stringify({
          project: { id: 'imported-1', name: 'demo' },
          conversationId: 'conv-1',
          entryFile: 'index.html',
          files: ['index.html', 'detail.html', 'assets/style.css'],
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', withDirectory(fetchMock));

    const result = await handleMcpToolCall(base, 'import_project_archive', {
      project: 'Staging',
      path: 'exports/demo.zip',
    });

    expect(result).not.toMatchObject({ isError: true });
    // The archive is read through the daemon's own containment-checked project
    // file route, never from a host path.
    const rawCall = fetchMock.mock.calls.find((call) => String(call[0]).includes('/raw/'));
    expect(rawCall?.[0]).toBe(`${base}/api/projects/source-1/raw/exports/demo.zip`);
    // The importer is reached as multipart, exactly like the web upload.
    const importCall = fetchMock.mock.calls.find((call) =>
      String(call[0]).endsWith('/api/import/claude-design'),
    );
    const forwardedBody = importCall?.[1]?.body;
    expect(forwardedBody).toBeInstanceOf(FormData);
    if (!(forwardedBody instanceof FormData)) throw new Error('expected multipart body');
    const forwarded = forwardedBody.get('file');
    expect(forwarded).toBeInstanceOf(Blob);
    if (!(forwarded instanceof Blob)) throw new Error('expected a file part');
    expect(await forwarded.arrayBuffer()).toEqual(zipBytes.buffer);
    if (!(forwarded instanceof File)) throw new Error('expected a named file part');
    expect(forwarded.name).toBe('demo.zip');

    // The caller gets back the created project id and the selected entry.
    expect(JSON.parse(firstText(result))).toMatchObject({
      projectId: 'imported-1',
      conversationId: 'conv-1',
      entryFile: 'index.html',
      files: ['index.html', 'detail.html', 'assets/style.css'],
      sourceProjectId: 'source-1',
      sourceArchivePath: 'exports/demo.zip',
    });
  });

  it('rejects an argument the schema does not declare instead of importing anyway', async () => {
    const base = nextBaseUrl();
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith('/api/projects')
        ? new Response(JSON.stringify({ projects: [{ id: 'source-1', name: 'Staging' }] }), { status: 200 })
        : new Response('{}', { status: 200 }),
    );
    vi.stubGlobal('fetch', withDirectory(fetchMock));

    // `archivePath` is not declared; `path` is. Silently importing (or
    // silently doing nothing) would hand back a result for a request the
    // caller never made — the #9775 failure mode.
    const result = await handleMcpToolCall(base, 'import_project_archive', {
      project: 'Staging',
      archivePath: 'exports/demo.zip',
    });

    expect(result).toMatchObject({ isError: true });
    expect(firstText(result)).toContain('archivePath');
    expect(firstText(result)).toContain('path');
    expect(
      fetchMock.mock.calls.some((call) => String(call[0]).includes('/api/import/')),
    ).toBe(false);
  });

  it('rejects an unknown argument even when every declared argument is valid', async () => {
    const base = nextBaseUrl();
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith('/api/projects')
        ? new Response(JSON.stringify({ projects: [{ id: 'source-1', name: 'Staging' }] }), { status: 200 })
        : new Response(new Uint8Array([1, 2, 3]), {
            status: 200,
            headers: { 'content-type': 'application/zip' },
          }),
    );
    vi.stubGlobal('fetch', withDirectory(fetchMock));

    // The #9775 shape exactly: a well-formed call plus one extra argument the
    // schema never declared. Importing here would create a project the caller
    // never asked for, so the request must be refused outright.
    const result = await handleMcpToolCall(base, 'import_project_archive', {
      project: 'Staging',
      path: 'exports/demo.zip',
      overwrite: true,
    });

    expect(result).toMatchObject({ isError: true });
    expect(firstText(result)).toContain('overwrite');
    expect(firstText(result)).toContain('unsupported argument');
    expect(
      fetchMock.mock.calls.some((call) => String(call[0]).includes('/api/import/')),
    ).toBe(false);
  });

  it('requires path before touching the daemon', async () => {
    const base = nextBaseUrl();
    const fetchMock = vi.fn(async (url: string) => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', withDirectory(fetchMock));

    const result = await handleMcpToolCall(base, 'import_project_archive', {
      project: 'Staging',
    });

    expect(result).toMatchObject({ isError: true });
    expect(firstText(result)).toContain('path is required');
    expect(
      fetchMock.mock.calls.some((call) => String(call[0]).includes('/api/import/')),
    ).toBe(false);
  });

  it.each([
    ['/Users/me/Downloads/demo.zip'],
    ['C:\\Users\\me\\demo.zip'],
    ['~/Downloads/demo.zip'],
    ['../../etc/demo.zip'],
    ['exports/../../../demo.zip'],
  ])('refuses the host-shaped path %s without reading it', async (hostPath) => {
    const base = nextBaseUrl();
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith('/api/projects')
        ? new Response(JSON.stringify({ projects: [{ id: 'source-1', name: 'Staging' }] }), { status: 200 })
        : new Response('{}', { status: 200 }),
    );
    vi.stubGlobal('fetch', withDirectory(fetchMock));

    const result = await handleMcpToolCall(base, 'import_project_archive', {
      project: 'Staging',
      path: hostPath,
    });

    expect(result).toMatchObject({ isError: true });
    expect(firstText(result)).toContain('Host filesystem paths are not accepted');
    // Neither the raw read nor the importer may be reached: an MCP client must
    // not be able to use this tool to read a file outside an OD project.
    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes('/raw/'))).toBe(false);
    expect(
      fetchMock.mock.calls.some((call) => String(call[0]).includes('/api/import/')),
    ).toBe(false);
  });

  it('refuses a non-zip path before reading anything', async () => {
    const base = nextBaseUrl();
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith('/api/projects')
        ? new Response(JSON.stringify({ projects: [{ id: 'source-1', name: 'Staging' }] }), { status: 200 })
        : new Response('{}', { status: 200 }),
    );
    vi.stubGlobal('fetch', withDirectory(fetchMock));

    const result = await handleMcpToolCall(base, 'import_project_archive', {
      project: 'Staging',
      path: 'exports/demo.tar.gz',
    });

    expect(result).toMatchObject({ isError: true });
    expect(firstText(result)).toContain('must end in .zip');
    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes('/raw/'))).toBe(false);
  });

  it('surfaces the daemon error when the archive is not in that project', async () => {
    const base = nextBaseUrl();
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/api/projects')) {
        return new Response(
          JSON.stringify({ projects: [{ id: 'source-1', name: 'Staging' }] }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ error: { code: 'FILE_NOT_FOUND', message: 'no such file' } }),
        { status: 404 },
      );
    });
    vi.stubGlobal('fetch', withDirectory(fetchMock));

    const result = await handleMcpToolCall(base, 'import_project_archive', {
      project: 'Staging',
      path: 'exports/missing.zip',
    });

    expect(result).toMatchObject({ isError: true });
    expect(firstText(result)).toContain('FILE_NOT_FOUND');
    expect(firstText(result)).toContain('404');
    expect(
      fetchMock.mock.calls.some((call) => String(call[0]).includes('/api/import/')),
    ).toBe(false);
  });

  it('surfaces the importer error when the archive is not a usable project export', async () => {
    const base = nextBaseUrl();
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/api/projects')) {
        return new Response(
          JSON.stringify({ projects: [{ id: 'source-1', name: 'Staging' }] }),
          { status: 200 },
        );
      }
      if (url.includes('/raw/')) {
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'content-type': 'application/zip' },
        });
      }
      return new Response(JSON.stringify({ error: 'zip does not contain an HTML file' }), {
        status: 400,
      });
    });
    vi.stubGlobal('fetch', withDirectory(fetchMock));

    const result = await handleMcpToolCall(base, 'import_project_archive', {
      project: 'Staging',
      path: 'exports/demo.zip',
    });

    expect(result).toMatchObject({ isError: true });
    expect(firstText(result)).toContain('zip does not contain an HTML file');
  });
});

// End-to-end through the public seams: a real daemon, a real ZIP, and the real
// importer. The mocked cases above pin the argument contract; only this one
// proves that an MCP client actually gets a usable project with the entry file
// the importer chose and the nested assets it kept.
describe('MCP import_project_archive against a real daemon', () => {
  let server: http.Server;
  let baseUrl: string;
  let shutdown: () => Promise<void> | void;
  let amrHome: string;
  const previousAmrHome = process.env.AMR_HOME;

  beforeAll(async () => {
    // The daemon reads the host's real ~/.amr profile for its workspace
    // directory. Point it at an empty home so this suite can never observe (or
    // depend on) the developer's own signed-in workspace: with no session the
    // directory is authoritatively empty and the bridge stays headerless, which
    // is the same shape the mocked cases above exercise.
    amrHome = mkdtempSync(path.join(tmpdir(), 'od-mcp-import-amr-'));
    process.env.AMR_HOME = amrHome;
    _resetMcpWorkspaceContextCacheForTests();
    const started = (await startServer({ port: 0, returnServer: true })) as {
      url: string;
      server: http.Server;
      shutdown: () => Promise<void> | void;
    };
    baseUrl = started.url;
    server = started.server;
    shutdown = started.shutdown;
  });

  afterEach(() => {
    _resetMcpWorkspaceContextCacheForTests();
  });

  afterAll(async () => {
    await shutdown();
    if (server.listening) {
      // Same shape the sibling server-backed suites use; this package's
      // tsconfig.tests lib predates Promise.withResolvers.
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (previousAmrHome === undefined) delete process.env.AMR_HOME;
    else process.env.AMR_HOME = previousAmrHome;
    rmSync(amrHome, { recursive: true, force: true });
  });

  it('imports a real archive into a new project with the selected entry and nested assets', async () => {
    // The archive from the issue: two root HTML files plus a nested asset.
    const zip = new JSZip();
    zip.file(
      'index.html',
      '<title>Index</title><link rel="stylesheet" href="assets/style.css">',
    );
    zip.file('detail.html', '<title>Detail</title>');
    zip.file('assets/style.css', 'body{color:teal}');
    const archive = await zip.generateAsync({ type: 'uint8array' });

    // Stage the archive in a project the way an agent would: an ordinary
    // project file write, not a host path.
    const staging = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'archive-staging', name: 'Archive staging', skipDiscoveryBrief: true }),
    });
    expect(staging.status).toBe(200);
    const upload = await fetch(`${baseUrl}/api/projects/archive-staging/files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'exports/demo.zip',
        content: Buffer.from(archive).toString('base64'),
        encoding: 'base64',
      }),
    });
    expect(upload.status).toBe(200);

    const result = await handleMcpToolCall(baseUrl, 'import_project_archive', {
      project: 'archive-staging',
      path: 'exports/demo.zip',
    });
    expect(result.isError, firstText(result)).not.toBe(true);
    const body = JSON.parse(firstText(result)) as {
      projectId: string;
      entryFile: string;
      files: string[];
    };

    // The importer picked index.html over detail.html.
    expect(body.entryFile).toBe('index.html');
    expect(body.projectId).toBeTruthy();
    expect(body.projectId).not.toBe('archive-staging');
    expect(body.files.sort()).toEqual(['assets/style.css', 'detail.html', 'index.html']);

    // The new project really exists on the daemon and is a managed import.
    const detail = await fetch(`${baseUrl}/api/projects/${body.projectId}`);
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as {
      project: { id: string; metadata?: { importedFrom?: string; entryFile?: string } };
    };
    expect(detailBody.project.metadata?.importedFrom).toBe('claude-design');
    expect(detailBody.project.metadata?.entryFile).toBe('index.html');

    // Nested assets survived with their original bytes.
    const css = await fetch(
      `${baseUrl}/api/projects/${body.projectId}/raw/assets/style.css`,
    );
    expect(css.status).toBe(200);
    await expect(css.text()).resolves.toBe('body{color:teal}');
    const nested = await fetch(
      `${baseUrl}/api/projects/${body.projectId}/raw/detail.html`,
    );
    await expect(nested.text()).resolves.toBe('<title>Detail</title>');
  });
});
