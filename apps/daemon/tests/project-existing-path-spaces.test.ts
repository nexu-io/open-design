// Issue #9772: writes used to pass every path through sanitizePath, which turns
// whitespace into '-'. A project file that already had a space in its name
// (imported or uploaded, e.g. `Home Page.html`) could be read but never written
// in place: each write created a hyphenated copy and left the original stale.
// Folder delete/create and rename had the same mismatch. Existing path segments
// must now be used as given; only segments being created are sanitized.
import type http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  createProjectFolder,
  deleteProjectFolder,
  ensureProjectSubdir,
  renameProjectFile,
  resolveProjectDir,
  resolveExistingAwarePath,
  writeProjectFile,
} from '../src/projects.js';
import { startServer } from '../src/server.js';

describe('existing project paths containing spaces (#9772)', () => {
  let root: string;
  let projectId: string;
  let dir: string;

  beforeEach(async () => {
    root = mkdtempSync(path.join(tmpdir(), 'od-spaces-'));
    projectId = `spaces-${Math.random().toString(36).slice(2)}`;
    dir = resolveProjectDir(root, projectId);
    await mkdir(path.join(dir, 'My Folder'), { recursive: true });
    await writeFile(path.join(dir, 'Home Page.html'), 'original');
    await writeFile(path.join(dir, 'My Folder', 'About Us.html'), 'original');
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('keeps existing segments verbatim and sanitizes only new ones', async () => {
    expect(await resolveExistingAwarePath(dir, 'Home Page.html')).toBe('Home Page.html');
    expect(await resolveExistingAwarePath(dir, 'My Folder/About Us.html')).toBe('My Folder/About Us.html');
    expect(await resolveExistingAwarePath(dir, 'My Folder/new page.html')).toBe('My Folder/new-page.html');
    expect(await resolveExistingAwarePath(dir, 'Other Folder/x y.html')).toBe('Other-Folder/x-y.html');
    expect(await resolveExistingAwarePath(dir, 'Home Page.html/child')).toBe('Home Page.html/child');
  });

  it('still rejects traversal and absolute paths', async () => {
    await expect(resolveExistingAwarePath(dir, '../escape.html')).rejects.toThrow();
    await expect(resolveExistingAwarePath(dir, 'My Folder/../../escape.html')).rejects.toThrow();
    await expect(resolveExistingAwarePath(dir, '/etc/passwd')).rejects.toThrow();
  });

  it('never keeps an existing hidden segment verbatim', async () => {
    await mkdir(path.join(dir, '.git', 'hooks'), { recursive: true });
    expect(await resolveExistingAwarePath(dir, '.git/hooks/pre-commit')).toBe('_git/hooks/pre-commit');
    const { relDir } = await ensureProjectSubdir(root, projectId, '.git/hooks');
    expect(relDir).toBe('_git/hooks');
    expect(await readdir(path.join(dir, '.git', 'hooks'))).toEqual([]);
  });

  it('sanitizes a raw segment too long for the filesystem instead of failing', async () => {
    const longName = `a${' '.repeat(300)}b.html`;
    expect(await resolveExistingAwarePath(dir, longName)).toBe('a-b.html');
    const meta = await writeProjectFile(root, projectId, `My Folder/${longName}`, 'x');
    expect(meta.name).toBe('My Folder/a-b.html');
  });

  it('writeProjectFile updates an existing spaced file in place', async () => {
    const meta = await writeProjectFile(root, projectId, 'Home Page.html', 'updated');
    expect(meta.name).toBe('Home Page.html');
    expect(await readFile(path.join(dir, 'Home Page.html'), 'utf8')).toBe('updated');
    expect(await readdir(dir)).not.toContain('Home-Page.html');

    await writeProjectFile(root, projectId, 'My Folder/About Us.html', 'nested');
    expect(await readFile(path.join(dir, 'My Folder', 'About Us.html'), 'utf8')).toBe('nested');
    expect(await readdir(dir)).not.toContain('My-Folder');
  });

  it('writeProjectFile still sanitizes names that do not exist yet', async () => {
    const meta = await writeProjectFile(root, projectId, 'Fresh Page.html', 'new');
    expect(meta.name).toBe('Fresh-Page.html');
    const nested = await writeProjectFile(root, projectId, 'My Folder/Fresh Page.html', 'new');
    expect(nested.name).toBe('My Folder/Fresh-Page.html');
  });

  it('writeProjectFile without overwrite reports the existing spaced file', async () => {
    await expect(
      writeProjectFile(root, projectId, 'Home Page.html', 'x', { overwrite: false }),
    ).rejects.toMatchObject({ code: 'EEXIST' });
  });

  it('deleteProjectFolder removes the named folder, not a sanitized lookalike', async () => {
    await deleteProjectFolder(root, projectId, 'My Folder');
    await expect(stat(path.join(dir, 'My Folder'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('createProjectFolder and ensureProjectSubdir reuse an existing spaced folder', async () => {
    const created = await createProjectFolder(root, projectId, 'My Folder/Sub Dir');
    expect(created.path).toBe('My Folder/Sub-Dir');
    const { relDir } = await ensureProjectSubdir(root, projectId, 'My Folder');
    expect(relDir).toBe('My Folder');
    expect(await readdir(dir)).not.toContain('My-Folder');
  });

  it('renameProjectFile moves into an existing spaced folder', async () => {
    const result = await renameProjectFile(root, projectId, 'Home Page.html', 'My Folder/Home Page.html');
    expect(result.newName).toBe('My Folder/Home-Page.html');
    expect(await readFile(path.join(dir, 'My Folder', 'Home-Page.html'), 'utf8')).toBe('original');
    expect(await readdir(dir)).not.toContain('My-Folder');
  });
});

// The MCP write_file tool and the web editor both write through this route.
describe('POST /api/projects/:id/files with an existing spaced path (#9772)', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    const started = (await startServer({ port: 0, returnServer: true })) as {
      url: string;
      server: http.Server;
    };
    baseUrl = started.url;
    server = started.server;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('overwrites the existing file instead of creating a hyphenated copy', async () => {
    const id = `spaces-route-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const created = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, name: id }),
    });
    expect(created.status).toBe(200);
    const detail = (await (await fetch(`${baseUrl}/api/projects/${id}`)).json()) as { resolvedDir: string };
    const projectDir = detail.resolvedDir;
    await mkdir(projectDir, { recursive: true });
    await writeFile(path.join(projectDir, 'Home Page.html'), 'original');

    const resp = await fetch(`${baseUrl}/api/projects/${id}/files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Home Page.html', content: 'updated' }),
    });
    expect(resp.status).toBe(200);
    const body = (await resp.json()) as { file: { name: string } };
    expect(body.file.name).toBe('Home Page.html');
    expect(await readFile(path.join(projectDir, 'Home Page.html'), 'utf8')).toBe('updated');
    expect(await readdir(projectDir)).not.toContain('Home-Page.html');
  });
});
