// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { loadCloudMotionTemplatesForMention } from './composerCatalog';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('rejects malformed motion template pages in loadCloudMotionTemplatesForMention', async () => {
  const card = { id: 'x', title: 'Example', tags: [] };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [{ id: 'bad', title: {}, tags: [] }] })));
  await expect(loadCloudMotionTemplatesForMention('en', 'bad')).resolves.toEqual([]);
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ items: [card], warning: {} })));
  await expect(loadCloudMotionTemplatesForMention('en', 'ok')).resolves.toEqual([]);
});
