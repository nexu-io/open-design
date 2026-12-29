import assert from 'node:assert/strict';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { Browser } from 'puppeteer-core';
import { rasterizeTrailerSvg } from '../game-projects.ts';

const svg = Buffer.from('<svg width="1280" height="720"></svg>');

for (const mode of ['success', 'launch failure', 'decode failure', 'legacy']) {
  test(`SVG cover cleans its browser files on ${mode}`, async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'cover-test-'));
    const base = mode === 'legacy' ? undefined : root;
    let profile = '';
    let closed = false;
    try {
      const render = rasterizeTrailerSvg(svg, 'landscape', undefined, base, async (_, options) => {
        profile = options.userDataDir;
        assert.equal(path.dirname(profile), base ?? os.tmpdir());
        assert.equal(options.tmpDir, base ? profile : undefined);
        await writeFile(path.join(profile, 'browser-temp'), 'data');
        if (mode === 'launch failure') throw new Error('launch failure');
        const page = {
          setJavaScriptEnabled() {}, setOfflineMode() {}, setRequestInterception() {}, on() {}, setContent() {},
          evaluate: () => mode !== 'decode failure', screenshot: () => Buffer.from('png'),
        };
        return {
          process: () => null, createBrowserContext: () => ({ newPage: () => page }),
          async close() { closed = true; },
        } as unknown as Browser;
      });
      if (mode === 'launch failure') await assert.rejects(render, /launch failure/);
      else if (mode === 'decode failure') await assert.rejects(render, /Invalid trailer SVG/);
      else assert.equal((await render).toString(), 'png');
      assert.equal(closed, mode !== 'launch failure');
      await assert.rejects(access(profile), { code: 'ENOENT' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}
