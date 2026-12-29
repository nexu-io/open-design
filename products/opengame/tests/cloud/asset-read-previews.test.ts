import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { describe, it } from 'node:test';
import type { AssetVersion, LibraryAsset } from '../../shared/asset-library.ts';
import { assetReadToolResult } from '../../shared/asset-library.ts';
import { isCloudError } from '../../src/contracts/errors.ts';
import type { ExtractAssetReadJobResult } from '../../src/contracts/jobs.ts';
import { readAssetPreviews, type AssetReadPreviewDeps } from '../../src/services/asset-read-previews.ts';

const workspaceId = randomUUID();

function fixture(modality: LibraryAsset['modality'], duration = 4) {
  const version: AssetVersion = {
    id: randomUUID(), createdAt: 1, source: 'upload', filename: `old.${modality === 'audio' ? 'mp3' : 'mp4'}`,
    mimeType: modality === 'audio' ? 'audio/mpeg' : 'video/mp4', bytes: 2118, sha256: 'a'.repeat(64), duration, references: [],
  };
  const asset: LibraryAsset = {
    id: randomUUID(), name: 'clip', modality, createdAt: 1, updatedAt: 1, currentVersionId: randomUUID(), versions: [version],
  };
  return { asset, version };
}

function deps(result: () => Promise<ExtractAssetReadJobResult>, objects: Record<string, string> = {}) {
  const enqueued: Array<{ name: string; payload: Record<string, unknown>; options?: Record<string, unknown> }> = [];
  const removed: string[] = [];
  const value: AssetReadPreviewDeps = {
    queues: {
      enqueueMediaIngest: (async (name: string, payload: Record<string, unknown>, options?: Record<string, unknown>) => {
        enqueued.push({ name, payload, options });
        return { id: options?.jobId };
      }) as never,
      waitForMediaIngestJob: (async () => result()) as never,
      removeFinishedMediaIngestJob: async (jobId: string) => { removed.push(jobId); },
    },
    storage: {
      getObjectBuffer: async (key: string) => {
        if (!(key in objects)) throw new Error(`NoSuchKey ${key}`);
        return Buffer.from(objects[key]);
      },
    },
  };
  return { value, enqueued, removed };
}

async function rejectsWith(promise: Promise<unknown>, code: string) {
  await assert.rejects(promise, error => isCloudError(error) && error.code === code);
}

describe('cloud asset read previews (OPEND-6565)', () => {
  it('returns the requested frames of an old video version as images, not the whole file', async () => {
    const { asset, version } = fixture('video');
    const { value, enqueued } = deps(async () => ({ previews: [0, 0.6, 1.6, 3.2].map(timestamp => ({
      key: `k-${timestamp}`, mimeType: 'image/png', bytes: 5, width: 64, height: 36, timestamp,
    })) }), { 'k-0': 'f0', 'k-0.6': 'f06', 'k-1.6': 'f16', 'k-3.2': 'f32' });

    const read = await readAssetPreviews(value, workspaceId, asset, version, { timestamps: [0, 0.6, 1.6, 3.2] });

    assert.equal(enqueued.length, 1);
    assert.equal(enqueued[0].name, 'extract_asset_read');
    assert.deepEqual(
      { ...enqueued[0].payload, jobId: undefined },
      { jobId: undefined, workspaceId, assetId: asset.id, versionId: version.id, timestamps: [0, 0.6, 1.6, 3.2] },
    );
    assert.equal(enqueued[0].options?.attempts, 1);
    assert.equal(read.previews.length, 4);
    assert.ok(read.previews.every(preview => !('key' in preview)));
    const media = read.content.filter(item => item.type === 'image');
    assert.deepEqual(media.map(item => Buffer.from((item as { data: string }).data, 'base64').toString()), ['f0', 'f06', 'f16', 'f32']);
    const tool = assetReadToolResult(read);
    assert.equal(tool.content.filter(item => item.type === 'image').length, 4);
    assert.ok(!JSON.stringify(tool.structuredContent).includes(Buffer.from('f06').toString('base64')));
  });

  it('returns a bounded mono audio clip starting at the requested second', async () => {
    const { asset, version } = fixture('audio', 30);
    const { value, enqueued } = deps(async () => ({ previews: [{ key: 'clip', mimeType: 'audio/wav', bytes: 4, start: 1, duration: 15 }] }), { clip: 'wav!' });

    const read = await readAssetPreviews(value, workspaceId, asset, version, { start: 1, duration: 15 });

    assert.equal(enqueued[0].payload.start, 1);
    assert.equal(enqueued[0].payload.duration, 15);
    assert.deepEqual(read.content.map(item => item.type), ['text', 'audio']);
    assert.equal(Buffer.from((read.content[1] as { data: string }).data, 'base64').toString(), 'wav!');
  });

  it('accepts the same arguments as the local read, sampling more than four timestamps', async () => {
    const { asset, version } = fixture('video', 10);
    const { value, enqueued } = deps(async () => ({ previews: [] }));
    const read = await readAssetPreviews(value, workspaceId, asset, version, { timestamps: [0, 1, 2, 3, 4, 5, 6] });
    assert.deepEqual(enqueued[0].payload.timestamps, [0, 2, 4, 6]);
    assert.match(read.warnings?.[0] ?? '', /Sampled 4 of 7/);
  });

  it('rejects arguments the local read rejects before queueing any work', async () => {
    const video = fixture('video', 4), audio = fixture('audio', 4);
    const { value, enqueued } = deps(async () => ({ previews: [] }));
    await rejectsWith(readAssetPreviews(value, workspaceId, audio.asset, audio.version, { timestamps: [1] }), 'INVALID_ARGUMENT');
    await rejectsWith(readAssetPreviews(value, workspaceId, video.asset, video.version, { timestamps: [4] }), 'INVALID_ARGUMENT');
    await rejectsWith(readAssetPreviews(value, workspaceId, video.asset, video.version, { timestamps: [] }), 'INVALID_ARGUMENT');
    await rejectsWith(readAssetPreviews(value, workspaceId, video.asset, video.version, { start: 1 }), 'INVALID_ARGUMENT');
    await rejectsWith(readAssetPreviews(value, workspaceId, audio.asset, audio.version, { start: 4 }), 'INVALID_ARGUMENT');
    await rejectsWith(readAssetPreviews(value, workspaceId, audio.asset, audio.version, { duration: 16 }), 'INVALID_ARGUMENT');
    assert.equal(enqueued.length, 0);
  });

  it('gives a repeated read the same job so it can pick up a slow decode instead of starting over', async () => {
    const { asset, version } = fixture('video', 10);
    const slow = deps(() => new Promise(() => {}));
    await rejectsWith(readAssetPreviews({ ...slow.value, waitMs: 10 }, workspaceId, asset, version, { timestamps: [1] }), 'SERVICE_UNAVAILABLE');
    await rejectsWith(readAssetPreviews({ ...slow.value, waitMs: 10 }, workspaceId, asset, version, { timestamps: [1] }), 'SERVICE_UNAVAILABLE');
    await rejectsWith(readAssetPreviews({ ...slow.value, waitMs: 10 }, workspaceId, asset, version, { timestamps: [2] }), 'SERVICE_UNAVAILABLE');
    const [first, again, other] = slow.enqueued.map(entry => entry.options?.jobId);
    assert.ok(typeof first === 'string' && first.startsWith(`read__${workspaceId}__${version.id}__`));
    assert.equal(again, first);
    assert.notEqual(other, first);
  });

  it('decodes once more when a reused result no longer has its stored previews', async () => {
    const { asset, version } = fixture('image');
    let calls = 0;
    const objects: Record<string, string> = {};
    const { value, enqueued, removed } = deps(async () => {
      calls += 1;
      if (calls === 2) objects.fresh = 'png';
      return { previews: [{ key: calls === 1 ? 'deleted' : 'fresh', mimeType: 'image/png', bytes: 3, width: 1, height: 1 }] };
    }, objects);
    const read = await readAssetPreviews(value, workspaceId, asset, version, {});
    assert.equal(enqueued.length, 2);
    assert.deepEqual(removed, [enqueued[0].options?.jobId]);
    assert.equal(Buffer.from((read.content[1] as { data: string }).data, 'base64').toString(), 'png');
  });

  it('tells a bad request or a deleted version apart from a temporary worker failure', async () => {
    const { asset, version } = fixture('video');
    const fail = (reason: string) => deps(async () => { throw new Error(reason); }).value;
    await rejectsWith(readAssetPreviews(fail('INVALID_ARGUMENT: Asset preview could not be decoded'), workspaceId, asset, version, {}), 'INVALID_ARGUMENT');
    await rejectsWith(readAssetPreviews(fail('ASSET_VERSION_UNAVAILABLE: Asset version not found'), workspaceId, asset, version, {}), 'ASSET_VERSION_UNAVAILABLE');
    await rejectsWith(readAssetPreviews(fail('STORAGE_ERROR: Pinned asset blob digest mismatch'), workspaceId, asset, version, {}), 'SERVICE_UNAVAILABLE');
    await rejectsWith(readAssetPreviews(fail('Connection is closed.'), workspaceId, asset, version, {}), 'SERVICE_UNAVAILABLE');
  });
});
