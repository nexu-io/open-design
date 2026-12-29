import assert from 'node:assert/strict';
import { it } from 'node:test';

type VideoFixtureFn = (
  t: import('node:test').TestContext,
  modelId?: string,
) => Promise<{
  call: (references: unknown[], overrides?: Record<string, unknown>) => Response | Promise<Response>;
  start: { ref: { assetId: string; versionId: string } };
  enqueued: { queue: string }[];
}>;

export function registerSeedance26VideoCases(videoFixture: VideoFixtureFn) {
  it('allows a fixed Seedance 2.6 ratio for pinned references and rejects it for frames before enqueue', async t => {
    const { call, start, enqueued } = await videoFixture(t, 'doubao-seedance-2-6-261215');
    const parameters = { ratio: '9:16' };
    const frame = await call([{ ...start.ref, role: 'first_frame' }], { parameters });
    assert.equal(frame.status, 400);
    assert.match(await frame.text(), /adaptive/);
    const reference = await call([{ ...start.ref, role: 'reference' }], { parameters });
    assert.equal(reference.status, 200, await reference.text());
    assert.equal(enqueued.filter(entry => entry.queue === 'media-generate').length, 1);
  });
}
