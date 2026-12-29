import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { serveStaticAsset } from '../../src/entrypoints/api.ts';

async function withRuntimeRoot(withBuild: boolean, run: (root: string) => Promise<void>) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'editor-assets-static-'));
  try {
    if (withBuild) {
      await mkdir(path.join(root, 'studio/build/editor-assets'), { recursive: true });
      await writeFile(path.join(root, 'studio/build/index.html'), '<!doctype html>');
      await writeFile(path.join(root, 'studio/build/editor-assets/main-AbCdEf12.js'), 'export {};');
    }
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test('existing hashed Studio assets are served as immutable 200 responses', async () => {
  await withRuntimeRoot(true, async (root) => {
    const response = await serveStaticAsset('/editor-assets/main-AbCdEf12.js', root);
    assert.ok(response);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(await response.text(), 'export {};');
  });
});

test('assets missing from a deployed Studio build return an uncached 404, not a 5xx', async () => {
  await withRuntimeRoot(true, async (root) => {
    // Stale chunk hash from a previous release, a crawler guess, and an extension
    // the static table does not serve all describe client errors.
    for (const pathname of [
      '/editor-assets/main-Jo4LVZbu.js',
      '/editor-assets/Next.js',
      '/editor-assets/hero-screw-puzzle-C6Kt3R8Q.mp4',
      '/editor-assets/unknown.bin',
      '/guide-assets/viewer.js',
    ]) {
      const response = await serveStaticAsset(pathname, root);
      assert.ok(response, pathname);
      assert.equal(response.status, 404, pathname);
      assert.equal(response.headers.get('cache-control'), 'no-store', pathname);
    }

    const head = await serveStaticAsset('/editor-assets/main-Jo4LVZbu.js', root, true);
    assert.ok(head);
    assert.equal(head.status, 404);
    assert.equal(head.body, null);
  });
});

test('a runtime without a Studio build still reports 503 for editor assets', async () => {
  await withRuntimeRoot(false, async (root) => {
    const response = await serveStaticAsset('/editor-assets/main-AbCdEf12.js', root);
    assert.ok(response);
    assert.equal(response.status, 503);
    assert.match(await response.text(), /npm run build:studio/);
  });
});
