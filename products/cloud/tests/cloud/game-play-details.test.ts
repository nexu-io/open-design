import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { GameCard } from '../../shared/game-contract.ts';
import { zip } from '../../scripts/zip.mjs';
import { prismCatalogUrl } from '../../shared/prism-publication.ts';
import { runtimeEnv } from '../../shared/runtime-env.ts';
import { mediaDigest } from '../../shared/repository-media.ts';
import { BuiltinTemplateGameSource, createGameTemplateRootResolver } from '../../src/services/game-play-service.ts';

const id = 'demo';
const publicationId = '00000000-0000-4000-8000-000000000001';
const manifest = JSON.stringify({
  id, title: 'Demo', status: 'published', genre: 'casual', controls: 'Tap', description: 'Play',
  remix: { params: [{ id: 'speed', min: 1, max: 5, default: 2, step: 1 }], skins: [] },
});

for (const disk of [true, false]) {
  test(disk ? 'Prism disk play details' : 'Local template play details', async t => {
    const root = await mkdtemp(path.join(tmpdir(), 'game-play-details-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const templates = path.join(root, 'templates');
    const origin = 'https://files.example.test';
    for (const [key, value] of [
      ['deploymentMode', 'cloud'], ['prismEnv', disk ? 'dev' : undefined],
      ['prismCacheDir', path.join(root, 'cache')], ['prismInternalOrigin', origin],
      ['prismTemplateDir', disk ? undefined : templates],
    ] as const) {
      const previous = runtimeEnv.raw(key) ?? (runtimeEnv.isSet(key) ? '' : undefined);
      runtimeEnv.set(key, value);
      t.after(() => runtimeEnv.set(key, previous));
    }
    if (disk) {
      const resourceId = 'b298833a-6acd-4353-8244-1b9353648f67';
      const channel = new URL('.', prismCatalogUrl('dev', resourceId));
      const identity = { resourceId, environment: 'dev', channel: 'default', publicationId };
      const bytes = zip([
        { name: 'game.json', data: Buffer.from(manifest) },
        { name: 'index.html', data: Buffer.from('<title>Demo</title>') },
      ]);
      const source = origin + '/files/' + mediaDigest(bytes);
      const mainUrl = new URL('versions/1.0.1/main.json', channel).href;
      const games = [{ id, name: 'Demo', controls: 'Tap', summary: 'Play', source }];
      t.mock.method(globalThis, 'fetch', async (url: string) => {
        if (url === new URL('manifest.json', channel).href) return Response.json({ ...identity, mainUrl });
        if (url === mainUrl) return Response.json({ ...identity, defaultLocale: 'en', content: { en: { pageId: 'templates.game', games } } });
        assert.equal(url, source);
        return new Response(new Uint8Array(bytes));
      });
    } else {
      await mkdir(path.join(templates, id), { recursive: true });
      await writeFile(path.join(templates, id, 'game.json'), manifest);
    }
    const guest = new BuiltinTemplateGameSource({ cacheDir: null, resolveTemplatesRoot: createGameTemplateRootResolver() });
    // Keep the workspace runtime outside the strict cloud TypeScript project.
    const workspaceModule = '../../' + 'game-projects.ts';
    const { GameProjects } = await import(workspaceModule) as {
      GameProjects: new (dir: string) => { get(id: string, pin?: string, details?: boolean): Promise<GameCard> };
    };
    const signedIn = new GameProjects(path.join(root, 'workspace'));
    for (const user of ['guest', 'signed in']) {
      const get = (pin?: string, details = false) => user === 'guest'
        ? guest.getCard(id, pin, undefined, details) : signedIn.get(id, pin, details);
      for (const pin of [undefined, publicationId]) {
        await t.test(user + (pin ? ' pinned' : ' active'), async () => {
          if (pin && !disk) {
            await assert.rejects(get(pin, true), error => (error as { status: number }).status === 404);
            return;
          }
          if (disk && !pin) {
            const summary = await get(pin);
            assert.equal(summary?.description, 'Play');
            assert.equal(summary?.remix, undefined);
            assert.equal(summary?.playDetails, undefined);
          }
          const detail = await get(pin, true);
          assert.equal(detail?.templatePublicationId, disk ? publicationId : undefined);
          assert.equal(detail?.remix?.params?.[0]?.id, 'speed');
          if (!pin) assert.equal(detail?.playDetails, true);
        });
      }
    }
  });
}
