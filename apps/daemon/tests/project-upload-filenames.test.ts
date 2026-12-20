import type http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { startServer } from '../src/server.js';

const directoryOrder = vi.hoisted(() => ({
  together: false,
  reversed: false,
  calls: 0,
  secondReady: Promise.resolve(),
  releaseFirst: () => {},
}));

vi.mock('../src/projects.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/projects.js')>();
  return {
    ...actual,
    ensureProjectSubdir: async (...args: Parameters<typeof actual.ensureProjectSubdir>) => {
      const order = directoryOrder.reversed ? ++directoryOrder.calls : 0;
      const result = await actual.ensureProjectSubdir(...args);
      // Real filesystem preparation stays intact. Only resolve the second
      // multipart file's destination first, without sleeping or changing names.
      if (directoryOrder.together) {
        if (++directoryOrder.calls === 2) directoryOrder.releaseFirst();
        await directoryOrder.secondReady;
      }
      if (order === 1) await directoryOrder.secondReady;
      if (order === 2) directoryOrder.releaseFirst();
      return result;
    },
  };
});

describe('project upload filenames', () => {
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

  async function createProject(): Promise<string> {
    const id = `upload-names-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const response = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, name: id }),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { project: { id: string } };
    return body.project.id;
  }

  async function upload(projectId: string, files: Array<{ name: string; body: string }>, dir = '') {
    const form = new FormData();
    if (dir) form.append('dir', dir);
    for (const file of files) {
      form.append('files', new Blob([file.body], { type: 'text/plain' }), file.name);
    }
    const response = await fetch(`${baseUrl}/api/projects/${projectId}/upload`, {
      method: 'POST',
      body: form,
    });
    expect(response.status).toBe(200);
    return (await response.json()) as {
      files: Array<{ name: string; path: string; originalName: string }>;
    };
  }

  async function uploadOne(projectId: string, source: { name: string; body: string }, dir = '') {
    const { files } = await upload(projectId, [source], dir);
    expect(files).toHaveLength(1);
    return files[0]!;
  }

  async function readBytes(projectId: string, path: string) {
    const response = await fetch(`${baseUrl}/api/projects/${projectId}/raw/${path}`);
    expect(response.status).toBe(200);
    return Buffer.from(await response.arrayBuffer());
  }

  it('preserves both contents when separate requests choose the same sanitized name', async () => {
    const projectId = await createProject();
    const sources = [
      { name: 'page 1.txt', body: 'A'.repeat(1024) },
      { name: 'page-1.txt', body: 'B'.repeat(1024) },
    ];
    // Resume both destination callbacks in the same turn, before either
    // ordinary write stream can asynchronously create its file.
    directoryOrder.calls = 0;
    directoryOrder.together = true;
    directoryOrder.secondReady = new Promise<void>((resolve) => { directoryOrder.releaseFirst = resolve; });
    try {
      const files = await Promise.all(sources.map((source) => uploadOne(projectId, source)));
      expect(files.map((file) => file.originalName)).toEqual(sources.map((source) => source.name));
      expect(files.map((file) => file.path).sort()).toEqual(['page-1-1.txt', 'page-1.txt']);
      for (const file of files) {
        const source = sources.find((item) => item.name === file.originalName)!;
        expect(await readBytes(projectId, file.path)).toEqual(Buffer.from(source.body));
      }
    } finally {
      directoryOrder.releaseFirst();
      directoryOrder.together = false;
    }
  });

  it('scopes Unicode collisions to the destination directory', async () => {
    const projectId = await createProject();
    const name = '文 档.txt';
    await upload(projectId, [{ name, body: 'original' }], 'one');
    const [one, two] = await Promise.all([
      uploadOne(projectId, { name, body: 'one' }, 'one'),
      uploadOne(projectId, { name, body: 'two' }, 'two'),
    ]);
    expect(one).toMatchObject({ originalName: name, path: 'one/文-档-1.txt' });
    expect(two).toMatchObject({ originalName: name, path: 'two/文-档.txt' });
    expect(await readBytes(projectId, 'one/文-档.txt')).toEqual(Buffer.from('original'));
    expect(await readBytes(projectId, one.path)).toEqual(Buffer.from('one'));
    expect(await readBytes(projectId, two.path)).toEqual(Buffer.from('two'));
  });

  it('removes only the failed batch files and makes their names available for retry', async () => {
    const projectId = await createProject();
    const name = 'keep.txt';
    await upload(projectId, [{ name, body: 'original' }]);
    const form = new FormData();
    form.append('files', new Blob(['discard']), name);
    form.append('unexpected', new Blob(['reject']), name);
    const response = await fetch(`${baseUrl}/api/projects/${projectId}/upload`, { method: 'POST', body: form });
    expect(response.status).toBe(400);
    const retry = await uploadOne(projectId, { name, body: 'retry' });
    expect(retry.path).toBe('keep-1.txt');
    expect(await readBytes(projectId, name)).toEqual(Buffer.from('original'));
    expect(await readBytes(projectId, retry.path)).toEqual(Buffer.from('retry'));
  });

  it('cleans up earlier writes when a truncated part also fails directory validation', async () => {
    const projectId = await createProject();
    // The last part has both a stream error and a storage error. Multer
    // must wait for the first write before finishing batch cleanup.
    const body = [
      '--batch', 'Content-Disposition: form-data; name="files"; filename="first.txt"', '', 'first',
      '--batch', 'Content-Disposition: form-data; name="dir"', '', '..',
      '--batch', 'Content-Disposition: form-data; name="files"; filename="partial.txt"', '', 'cut',
    ].join('\r\n');
    const response = await fetch(`${baseUrl}/api/projects/${projectId}/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'multipart/form-data; boundary=batch' },
      body,
    });
    expect(response.status).toBe(500);
    const retry = await uploadOne(projectId, { name: 'first.txt', body: 'retry' });
    expect(retry.path).toBe('first.txt');
    expect(await readBytes(projectId, retry.path)).toEqual(Buffer.from('retry'));
  });

  it.each(['normal', 'reversed'] as const)('preserves source filenames and contents with %s directory completion', async (order) => {
    const projectId = await createProject();
    directoryOrder.calls = 0;
    directoryOrder.reversed = order === 'reversed';
    directoryOrder.secondReady = new Promise<void>((resolve) => { directoryOrder.releaseFirst = resolve; });

    try {
      const first = await upload(projectId, [
        { name: 'deck.html', body: 'first' },
        { name: 'deck.html', body: 'second' },
      ]);
      if (order === 'reversed') expect(directoryOrder.calls).toBe(2);
      directoryOrder.reversed = false;
      const stored = {
        names: first.files.map((file) => file.name),
        deck: await fetch(`${baseUrl}/api/projects/${projectId}/raw/deck.html`).then((res) => res.text()),
        suffixedDeck: await fetch(`${baseUrl}/api/projects/${projectId}/raw/deck-1.html`).then((res) => res.text()),
      };
      expect(stored, JSON.stringify(stored)).toEqual({ names: ['deck.html', 'deck-1.html'], deck: 'first', suffixedDeck: 'second' });
      expect(first.files.map((file) => file.originalName)).toEqual(['deck.html', 'deck.html']);

      const second = await upload(projectId, [
        { name: 'deck.html', body: 'third' },
      ]);
      expect(second.files.map((file) => file.name)).toEqual(['deck-2.html']);

      await expect(fetch(`${baseUrl}/api/projects/${projectId}/raw/deck.html`).then((res) => res.text()))
        .resolves.toBe('first');
      await expect(fetch(`${baseUrl}/api/projects/${projectId}/raw/deck-1.html`).then((res) => res.text()))
        .resolves.toBe('second');
      await expect(fetch(`${baseUrl}/api/projects/${projectId}/raw/deck-2.html`).then((res) => res.text()))
        .resolves.toBe('third');
    } finally {
      directoryOrder.releaseFirst();
      directoryOrder.reversed = false;
    }
  });
});
