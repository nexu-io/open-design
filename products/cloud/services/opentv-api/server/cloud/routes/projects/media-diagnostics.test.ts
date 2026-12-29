import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import type { Pool } from 'pg';
import type { CloudEnv } from '../../auth/session.ts';
import { probeMediaBuffer } from '../../media/header-probe.ts';
import type { Storage } from '../../storage/index.ts';
import { handleCloudRouteError } from '../error-handler.ts';
import { mediaDiagnostics } from './media-diagnostics.ts';

function isoBox(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + body.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length, false);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(body, 8);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.length;
  }
  return out;
}

function makeSyntheticMp4(opts: {
  durationSec: number;
  width: number;
  height: number;
  fps?: number;
  includeAudio?: boolean;
  tailMoov?: boolean;
}): Uint8Array {
  const timescale = 1000;
  const duration = Math.round(opts.durationSec * timescale);
  const ftyp = isoBox('ftyp', new TextEncoder().encode('isom\0\0\x02\0isomiso2'));

  // mvhd v0 (100 bytes body)
  const mvhdBody = new Uint8Array(100);
  const mvhdView = new DataView(mvhdBody.buffer);
  mvhdView.setUint32(12, timescale, false);
  mvhdView.setUint32(16, duration, false);
  const mvhd = isoBox('mvhd', mvhdBody);

  // Video track: tkhd v0 (84 bytes) + mdia(mdhd + hdlr('vide') + minf/stbl/stts)
  const tkhdBody = new Uint8Array(84);
  const tkhdView = new DataView(tkhdBody.buffer);
  tkhdView.setUint32(76, opts.width * 65536, false);
  tkhdView.setUint32(80, opts.height * 65536, false);

  const mdhdBody = new Uint8Array(24);
  const mdhdView = new DataView(mdhdBody.buffer);
  mdhdView.setUint32(12, 24000, false);
  mdhdView.setUint32(16, Math.round(opts.durationSec * 24000), false);

  const hdlrVideBody = new Uint8Array(24);
  hdlrVideBody.set(new TextEncoder().encode('vide'), 8);

  const fps = opts.fps ?? 24;
  const sampleDelta = Math.round(24000 / fps);
  const sampleCount = Math.max(1, Math.round(opts.durationSec * fps));
  const sttsBody = new Uint8Array(16);
  const sttsView = new DataView(sttsBody.buffer);
  sttsView.setUint32(4, 1, false);
  sttsView.setUint32(8, sampleCount, false);
  sttsView.setUint32(12, sampleDelta, false);

  const videoTrak = isoBox(
    'trak',
    concat(
      isoBox('tkhd', tkhdBody),
      isoBox(
        'mdia',
        concat(
          isoBox('mdhd', mdhdBody),
          isoBox('hdlr', hdlrVideBody),
          isoBox('minf', isoBox('stbl', isoBox('stts', sttsBody))),
        ),
      ),
    ),
  );

  const tracks = [videoTrak];
  if (opts.includeAudio) {
    const hdlrSounBody = new Uint8Array(24);
    hdlrSounBody.set(new TextEncoder().encode('soun'), 8);
    tracks.push(isoBox('trak', isoBox('mdia', isoBox('hdlr', hdlrSounBody))));
  }

  const moov = isoBox('moov', concat(mvhd, ...tracks));
  const mdat = isoBox('mdat', new Uint8Array(opts.tailMoov ? 200_000 : 32));
  return opts.tailMoov ? concat(ftyp, mdat, moov) : concat(ftyp, moov, mdat);
}

function makeSyntheticWav(durationSec: number, sampleRate = 48000, channels = 2): Uint8Array {
  const byteRate = sampleRate * channels * 2;
  const dataSize = Math.round(durationSec * byteRate);
  const header = new Uint8Array(44);
  const view = new DataView(header.buffer);
  header.set(new TextEncoder().encode('RIFF'), 0);
  view.setUint32(4, 36 + dataSize, true);
  header.set(new TextEncoder().encode('WAVEfmt '), 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  header.set(new TextEncoder().encode('data'), 36);
  view.setUint32(40, dataSize, true);
  return header;
}

function makeSyntheticPng(width: number, height: number): Uint8Array {
  const png = new Uint8Array(32);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(png.buffer);
  view.setUint32(8, 13, false);
  png.set(new TextEncoder().encode('IHDR'), 12);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return png;
}

test('OPEND-8402: binary header probe parses faststart MP4, tail-moov MP4 via Range read, WAV, and PNG', async () => {
  const fastMp4 = makeSyntheticMp4({ durationSec: 8.5, width: 1280, height: 720, fps: 24, includeAudio: true });
  const fastRes = await probeMediaBuffer(fastMp4, { totalSize: fastMp4.length });
  assert.deepEqual(fastRes, {
    durationSec: 8.5,
    width: 1280,
    height: 720,
    hasAudio: true,
    hasVideo: true,
    fps: 24,
  });

  // Tail-moov MP4 where initial 128KB head only contains ftyp + partial mdat
  const tailMp4 = makeSyntheticMp4({ durationSec: 12.25, width: 720, height: 1280, fps: 30, includeAudio: false, tailMoov: true });
  let rangeCalls = 0;
  const tailRes = await probeMediaBuffer(tailMp4.subarray(0, 64 * 1024), {
    totalSize: tailMp4.length,
    readRange: async (start, end) => {
      rangeCalls += 1;
      return tailMp4.subarray(start, Math.min(tailMp4.length, end + 1));
    },
  });
  assert.ok(rangeCalls >= 1, 'should issue Range read to reach tail moov box');
  assert.deepEqual(tailRes, {
    durationSec: 12.25,
    width: 720,
    height: 1280,
    hasAudio: false,
    hasVideo: true,
    fps: 30,
  });

  const wavRes = await probeMediaBuffer(makeSyntheticWav(4.75));
  assert.deepEqual(wavRes, {
    durationSec: 4.75,
    width: 0,
    height: 0,
    hasAudio: true,
    hasVideo: false,
  });

  const pngRes = await probeMediaBuffer(makeSyntheticPng(1920, 1080));
  assert.deepEqual(pngRes, {
    durationSec: 0,
    width: 1920,
    height: 1080,
    hasAudio: false,
    hasVideo: true,
  });
});

test('OPEND-8402: GET /:project/media/probe and GET|POST /:project/canvases/:canvas/media-health', async () => {
  const mp4Bytes = makeSyntheticMp4({ durationSec: 6.4, width: 1080, height: 1920, fps: 25, includeAudio: true });
  const mp4Sha = 'a'.repeat(64);
  const emptySha = 'b'.repeat(64);
  const assetUuid = '11111111-2222-4333-8444-555555555555';
  const emptyUuid = '66666666-7777-4888-8999-000000000000';
  const cdnAssetId = 'cdn-clip-1.mp4';

  const db = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes('SELECT p.owner_member_id, p.visibility FROM tv_projects')) {
        if (params[1] === 'private-other' && params[2] === 'team' && params[3] !== 'owner-1') {
          return { rows: [] };
        }
        return { rows: [{ owner_member_id: 'owner-1', visibility: 'team' }] };
      }
      if (sql.includes('FROM tv_project_assets') && sql.includes('LIMIT 1')) {
        const candidates = params[2] as string[];
        if (candidates.includes(assetUuid)) {
          return {
            rows: [{ asset_id: assetUuid, blob_sha256: mp4Sha, remote_cdn_url: null, size_bytes: String(mp4Bytes.length) }],
          };
        }
        if (candidates.includes(cdnAssetId)) {
          return {
            rows: [{ asset_id: cdnAssetId, blob_sha256: null, remote_cdn_url: 'https://cdn.example.com/clip.mp4', size_bytes: null }],
          };
        }
        return { rows: [] };
      }
      if (sql.includes('FROM tv_project_assets') && sql.includes('a.project_id = ANY')) {
        const ids = params[2] as string[];
        const rows = [];
        if (ids.includes(assetUuid)) {
          rows.push({ project_id: 'proj-1', asset_id: assetUuid, blob_sha256: mp4Sha, remote_cdn_url: null, size_bytes: String(mp4Bytes.length) });
        }
        if (ids.includes(emptyUuid)) {
          rows.push({ project_id: 'proj-1', asset_id: emptyUuid, blob_sha256: emptySha, remote_cdn_url: null, size_bytes: '0' });
        }
        return { rows };
      }
      if (sql.includes('FROM tv_canvases') && sql.includes('canvas_id = $3')) {
        if (params[2] !== 'canvas-1') return { rows: [] };
        return {
          rows: [
            {
              graph: {
                nodes: [
                  {
                    id: 'n1',
                    type: 'video',
                    data: {
                      outputAssets: [
                        { id: assetUuid, kind: 'video', relativePath: `assets/${assetUuid}.mp4`, name: 'shot1.mp4' },
                        { id: 'remote-tpl', kind: 'image', relativePath: 'remote/tpl.webp', url: 'https://libtv-res.liblib.art/tpl.webp' },
                      ],
                      inputAssets: [
                        { id: emptyUuid, kind: 'image', relativePath: `assets/${emptyUuid}.png`, name: 'empty.png' },
                        { id: 'missing-id', kind: 'audio', relativePath: 'assets/missing-voice.mp3', name: 'missing-voice.mp3' },
                      ],
                    },
                  },
                ],
                edges: [],
              },
            },
          ],
        };
      }
      if (sql.includes('SELECT graph FROM tv_canvases')) {
        return {
          rows: [
            {
              graph: {
                nodes: [
                  {
                    id: 'n-cdn',
                    type: 'video',
                    data: {
                      outputAssets: [
                        { id: cdnAssetId, kind: 'video', relativePath: cdnAssetId, durationSec: 5.5, width: 1920, height: 1080 },
                      ],
                    },
                  },
                ],
              },
            },
          ],
        };
      }
      return { rows: [] };
    },
  } as unknown as Pool;

  let fetchCalls = 0;
  const fakeStorage = {
    async signGet(key: string) {
      return `https://s3.internal.test/${key}`;
    },
  } as unknown as Storage;

  const fakeFetch: typeof fetch = async (_url, init) => {
    fetchCalls += 1;
    const range = new Headers(init?.headers).get('range') ?? '';
    const match = /^bytes=(\d+)-(\d+)$/.exec(range);
    const start = match ? Number(match[1]) : 0;
    const end = match ? Math.min(mp4Bytes.length - 1, Number(match[2])) : mp4Bytes.length - 1;
    const slice = mp4Bytes.subarray(start, end + 1);
    return new Response(Buffer.from(slice), {
      status: 206,
      headers: { 'content-range': `bytes ${start}-${end}/${mp4Bytes.length}` },
    });
  };

  const app = new Hono<CloudEnv>();
  app.onError((err, c) => handleCloudRouteError(err, c));
  app.use('*', async (c, next) => {
    c.set('actor', {
      workspaceId: 'ws_media_test',
      memberId: 'mem_1',
      role: 'editor',
      appUserId: 'usr_1',
      writable: true,
    });
    await next();
  });
  app.route('/projects', mediaDiagnostics(db, { storage: fakeStorage, fetchImpl: fakeFetch }));

  // 1. Valid MP4 probe resolves duration, dimensions, audio/video flags, and caches by SHA-256
  const p1 = await app.request(`/projects/proj-1/media/probe?path=assets/${assetUuid}.mp4`);
  assert.equal(p1.status, 200);
  assert.deepEqual(await p1.json(), {
    durationSec: 6.4,
    width: 1080,
    height: 1920,
    hasAudio: true,
    hasVideo: true,
    fps: 25,
  });
  assert.equal(fetchCalls, 1);

  const p1Cached = await app.request(`/projects/proj-1/media/probe?path=${assetUuid}`);
  assert.equal(p1Cached.status, 200);
  assert.equal(fetchCalls, 1, 'second probe of identical SHA-256 blob must hit in-memory cache');

  // 2. CDN-only asset falls back cleanly to canvas node metadata without fetching external URLs
  const pCdn = await app.request(`/projects/proj-1/media/probe?path=${cdnAssetId}`);
  assert.equal(pCdn.status, 200);
  assert.deepEqual(await pCdn.json(), {
    durationSec: 5.5,
    width: 1920,
    height: 1080,
    hasAudio: true,
    hasVideo: true,
  });
  assert.equal(fetchCalls, 1, 'must never fetch arbitrary external CDN URLs from API pod');

  // 3. Traversal / missing path guards
  assert.equal((await app.request('/projects/proj-1/media/probe')).status, 400);
  assert.equal((await app.request('/projects/proj-1/media/probe?path=../../etc/passwd')).status, 403);
  assert.equal((await app.request('/projects/proj-1/media/probe?path=assets/nonexistent.mp4')).status, 404);

  // 4. Canvas media-health reports healthy/template assets cleanly and flags missing & empty assets
  const hGet = await app.request('/projects/proj-1/canvases/canvas-1/media-health');
  assert.equal(hGet.status, 200);
  assert.equal(hGet.headers.get('cache-control'), 'no-store');
  const hGetBody = (await hGet.json()) as { mediaHealth: Record<string, { reason: string }> };
  assert.equal(hGetBody.mediaHealth[`video:assets/${assetUuid}.mp4`], undefined, 'healthy blob omitted');
  assert.equal(hGetBody.mediaHealth['image:remote/tpl.webp'], undefined, 'valid template CDN asset omitted');
  assert.equal(hGetBody.mediaHealth[`image:assets/${emptyUuid}.png`]?.reason, 'empty');
  assert.equal(hGetBody.mediaHealth['audio:assets/missing-voice.mp3']?.reason, 'missing');

  // 5. POST media-health with explicit assets payload and 404 on unknown canvas
  const hPost = await app.request('/projects/proj-1/canvases/canvas-1/media-health', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      assets: [{ kind: 'video', relativePath: `assets/${assetUuid}.mp4`, label: 'shot1.mp4' }],
    }),
  });
  assert.equal(hPost.status, 200);
  assert.deepEqual(await hPost.json(), { mediaHealth: {} });

  assert.equal((await app.request('/projects/proj-1/canvases/missing-canvas/media-health')).status, 404);
});
