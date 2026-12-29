import assert from 'node:assert/strict';
import test from 'node:test';
import { CatalogService } from '../../src/services/catalog-service.ts';
import type { Database } from '../../src/db/client.ts';
import type { StoragePort } from '../../src/contracts/storage.ts';

function createCountingDb(rows: Array<Record<string, unknown>>, delayMs = 0) {
  let selectCalls = 0;
  let lastProjectionKeys: string[] = [];
  const resolveRows = async () => {
    if (delayMs > 0) await new Promise(resolve => setTimeout(resolve, delayMs));
    return rows;
  };
  const db = {
    select(projection?: Record<string, unknown>) {
      selectCalls += 1;
      lastProjectionKeys = projection ? Object.keys(projection) : [];
      return {
        from(_table: unknown) {
          return {
            where(_condition: unknown) {
              return { orderBy: resolveRows };
            },
            orderBy: resolveRows,
          };
        },
      };
    },
  } as unknown as Database;
  return {
    db,
    getSelectCalls: () => selectCalls,
    getLastProjectionKeys: () => lastProjectionKeys,
  };
}

const noopStorage = {} as unknown as StoragePort;

test('CatalogService caches PG template index, projects summary columns only, coalesces concurrent reads, and supports invalidation', async () => {
  const sampleRows = [
    {
      id: 'arcade-demo',
      kind: 'prism',
      catalogVersion: 'v1',
      sortOrder: 1,
      featuredOrder: 1,
      hasHtmlProject: true,
      metadata: {
        name: 'Arcade Demo',
        summary: 'Fast cached template',
        tags: ['arcade'],
        published: true,
      },
    },
  ];
  const { db, getSelectCalls, getLastProjectionKeys } = createCountingDb(sampleRows, 25);
  const service = new CatalogService({ db, storage: noopStorage });

  // Concurrent cold requests coalesce into a single PostgreSQL query.
  const [first, second] = await Promise.all([
    service.listTemplates({}),
    service.listTemplates({}),
  ]);
  assert.equal(getSelectCalls(), 1);
  assert.equal(first.items.length, 1);
  assert.equal(first.items[0]?.id, 'arcade-demo');
  assert.equal(second.items.length, 1);
  assert.equal(getLastProjectionKeys().includes('instructionsMd'), false);
  assert.equal(getLastProjectionKeys().includes('motionMd'), false);

  // Subsequent reads within the 30s TTL reuse the in-memory PG row cache across arbitrary locales.
  const third = await service.listTemplates({});
  assert.equal(getSelectCalls(), 1);
  assert.equal(third.items.length, 1);

  for (let i = 0; i < 50; i += 1) {
    const localized = await service.listTemplates({ locale: `untrusted-locale-${i}` });
    assert.equal(localized.items.length, 1);
  }
  assert.equal(getSelectCalls(), 1);

  // Explicit invalidation forces a fresh PostgreSQL query.
  service.invalidateTemplateIndexCache();
  await service.listTemplates({});
  assert.equal(getSelectCalls(), 2);
});
