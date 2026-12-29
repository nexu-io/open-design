import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { it } from 'node:test';
import type { GetObjectCommand } from '@aws-sdk/client-s3';
import type { Pool } from 'pg';
import type { Storage } from '../../storage/index.ts';
import { stores } from '../assets/media.ts';
import { reviewProductionFilm } from './production-review.ts';

const bytes = Buffer.from('000000146674797069736f6d0000020069736f6d', 'hex');
const sha = createHash('sha256').update(bytes).digest('hex');
const unavailable = { status: 'unavailable', issues: [] };

function fixture(options: { size?: number; length?: number; blob?: string; body?: Buffer } = {}) {
  const { size = bytes.length, length = size, blob = sha, body = bytes } = options;
  const read: GetObjectCommand['input'][] = [];
  const calls: { system: string; prompt: string; video: string }[] = [];
  const queries: string[] = [];
  const db = { query: async (sql: string, ids: string[]) => {
    queries.push(sql);
    const match = ids.join('/') === 'workspace/project/film';
    return { rows: match ? [{ blob_sha256: blob, size_bytes: String(size) }] : [] };
  } } as unknown as Pool;
  stores.set(db, {
    signGet: async () => 'https://storage.invalid/films/bucket-probe',
    client: { send: async (command: GetObjectCommand) => {
      read.push(command.input);
      return {
        ContentLength: length,
        Body: { transformToWebStream: () => new ReadableStream({
          start(controller) {
            controller.enqueue(body.subarray(0, 5));
            controller.enqueue(body.subarray(5));
            controller.close();
          },
        }) },
      };
    } },
  } as unknown as Storage);
  const request = {
    db, workspaceId: 'workspace', projectId: 'project', assetId: 'film',
    shots: [{ index: 1, durationSec: 5, dialogue: '请等一下。' }],
    generate: async (messages: (typeof calls)[number]) => {
      calls.push(messages);
      return JSON.stringify({ status: 'passed', issues: [] });
    },
  };
  return { request, read, calls, queries };
}

it('reads the bound completed stitch, verifies its bytes and sends the film once', async () => {
  const { request, read, calls, queries } = fixture();
  assert.deepEqual(await reviewProductionFilm(request), { status: 'passed', issues: [] });
  assert.equal(queries.length, 1);
  assert.match(queries[0], /j.status='succeeded' AND j.node_id LIKE 'adapt-film\/%'/);
  assert.match(queries[0], /r.project_id=a.project_id/);
  assert.deepEqual(read, [{ Bucket: 'films', Key: 'ws/workspace/blobs/' + sha, Range: 'bytes=0-' + bytes.length }]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].video, 'data:video/mp4;base64,' + bytes.toString('base64'));
  assert.match(calls[0].prompt, /请等一下/);
  assert.doesNotMatch(calls[0].prompt, /storage\.invalid|base64/);
});

it('cannot select foreign assets, oversize blobs, URLs or invalid timelines', async () => {
  const f = fixture();
  for (const patch of [{ workspaceId: 'other' }, { projectId: 'other' }, { assetId: 'https://example.org' }, { shots: [] }]) {
    assert.deepEqual(await reviewProductionFilm({ ...f.request, ...patch }), unavailable);
  }
  assert.equal(f.queries.length, 3);
  assert.equal(f.read.length + f.calls.length, 0);
  for (const item of [fixture({ blob: '../foo' }), fixture({ blob: '' }), fixture({ size: 10 * 1024 ** 2 + 1 })]) {
    assert.deepEqual(await reviewProductionFilm(item.request), unavailable);
    assert.equal(item.read.length + item.calls.length, 0);
  }
});

it('rejects bad metadata, truncated or oversized streams, altered bytes and non-MP4 blobs', async () => {
  const wrongType = Buffer.alloc(bytes.length);
  const changed = Buffer.from(bytes);
  changed[12] = 1;
  for (const opts of [
    { length: bytes.length + 1 }, { body: bytes.subarray(1) }, { body: Buffer.concat([bytes, bytes]) },
    { body: changed }, { body: wrongType, blob: createHash('sha256').update(wrongType).digest('hex') },
  ]) {
    const { request, read, calls } = fixture(opts);
    assert.deepEqual(await reviewProductionFilm(request), unavailable);
    assert.equal(read.length, 1);
    assert.equal(calls.length, 0);
  }
});

it('propagates cancellation and does not retry a failed provider or mark it passed', async () => {
  const { request, read } = fixture();
  await assert.rejects(reviewProductionFilm({ ...request, signal: AbortSignal.abort() }), { name: 'AbortError' });
  assert.equal(read.length, 0);
  let attempts = 0;
  assert.deepEqual(await reviewProductionFilm({ ...request, generate: async () => {
    attempts++;
    throw new Error('upstream');
  } }), unavailable);
  assert.equal(attempts, 1);
});
