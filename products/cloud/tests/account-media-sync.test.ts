import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { fixture } from './fixtures.ts';
import { OpenDesignAccount } from '../gateway/account.ts';
import { OPEN_DESIGN_MEDIA_MODELS_PATH, productionApi } from '../gateway/opendesign.ts';
import { gatewayFor } from '../gateway/service.ts';

test('media-only refresh never cancels an in-flight full account models(true) sync', () =>
  fixture(async store => {
    const gateway = gatewayFor(store);
    gateway.options.detect = async () => [];

    let markFullSyncStarted!: () => void;
    const fullSyncStarted = new Promise<void>(resolve => { markFullSyncStarted = resolve; });
    let releaseFullSync!: () => void;
    const fullSyncGate = new Promise<void>(resolve => { releaseFullSync = resolve; });
    let mediaFetchCalls = 0;

    const account = gateway.account = new OpenDesignAccount(store.directory, {
      mediaCatalogTtlMs: 10,
      fetcher: (async (input: string | URL) => {
        const url = String(input);
        if (url.endsWith(OPEN_DESIGN_MEDIA_MODELS_PATH)) {
          mediaFetchCalls += 1;
          return Response.json({
            models: [
              {
                model: 'seedream-5.0-flash',
                kind: 'image',
                llm_description: 'Ultra-fast image model.',
                recommended_capabilities: ['text_to_image', 'fast'],
                capabilities: { edits: true, max_input_images: 10 },
              },
            ],
          });
        }
        return new Response(`unexpected ${url}`, { status: 404 });
      }) as typeof fetch,
      run: async () => {
        markFullSyncStarted();
        await fullSyncGate;
        return JSON.stringify({ source: 'remote', data: [{ id: 'fresh-llm-after-full-sync', label: 'Fresh LLM' }] });
      },
    });

    await mkdir(account.home, { recursive: true });
    await writeFile(path.join(account.root, 'session.json'), JSON.stringify({
      id: 'acct-concurrent-sync',
      catalogPlan: 'plus',
      confirmedPlan: 'plus',
      catalogRevision: 'rev-old',
    }));
    await writeFile(path.join(account.root, 'catalog-snapshot.json'), JSON.stringify({
      id: 'acct-concurrent-sync',
      catalogPlan: 'plus',
      catalogRevision: 'rev-old',
      models: [
        { id: 'account:stale-llm', provider: 'account', modelId: 'stale-llm', label: 'Stale LLM', kind: 'text', enabled: true, source: 'live' },
      ],
    }));
    await writeFile(path.join(account.home, 'config.json'), JSON.stringify({
      profiles: {
        prod: {
          apiUrl: productionApi,
          user: { id: 'acct-concurrent-user' },
          controlKey: 'acct-concurrent-control',
          controlKeyId: 'acct-concurrent-key-id',
          runtimeKey: 'acct-concurrent-runtime',
        },
      },
    }));

    try {
      // Start a slow full sync, then read mediaModels() while it is still unresolved.
      const fullSyncPromise = account.models(true);
      // models(true) reads the account asynchronously before registering the full sync.
      await Promise.race([fullSyncStarted, fullSyncPromise.then(() => assert.fail('full sync did not reach the catalog request'))]);
      try {
        await account.mediaModels();
        assert.equal(mediaFetchCalls, 0, 'no media-only fetch while the full sync is waiting');
      } finally {
        releaseFullSync();
      }
      await fullSyncPromise;

      const finalModels = await account.models();
      assert.ok(finalModels.some(m => m.id === 'account:fresh-llm-after-full-sync'), 'full sync text model must commit');
      const flash = finalModels.find(m => m.id === 'account:seedream-5.0-flash');
      assert.equal(flash?.description, 'Ultra-fast image model.');
      assert.equal(mediaFetchCalls, 1, 'mediaModels() should yield while full sync is already in flight');
    } finally {
      await gateway.close();
    }
  }));
