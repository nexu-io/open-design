import assert from 'node:assert/strict';
import test from 'node:test';
import { amr, detectMediaMimeType } from './amr.ts';

test('OPEND-8414: detectMediaMimeType sniffs JPEG/PNG/WebP/GIF/MP4/WebM/audio magic bytes over mislabeled fallback', () => {
  const jpegBytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const pngBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
  const webpBytes = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
  const mp4Bytes = Uint8Array.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  const movBytes = Uint8Array.from([0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20]);
  const webmBytes = Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42]);
  const wavBytes = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45]);
  const mp3Bytes = Uint8Array.from([0x49, 0x44, 0x33, 0x03, 0x00]);
  const unknownBytes = Uint8Array.from([0x01, 0x02, 0x03, 0x04]);

  assert.equal(detectMediaMimeType(jpegBytes, 'image/png'), 'image/jpeg');
  assert.equal(detectMediaMimeType(pngBytes, 'application/octet-stream'), 'image/png');
  assert.equal(detectMediaMimeType(webpBytes, 'image/png'), 'image/webp');
  assert.equal(detectMediaMimeType(mp4Bytes, 'application/octet-stream'), 'video/mp4');
  assert.equal(detectMediaMimeType(movBytes, 'video/mp4'), 'video/quicktime');
  assert.equal(detectMediaMimeType(webmBytes, 'video/mp4'), 'video/webm');
  assert.equal(detectMediaMimeType(wavBytes, 'audio/mpeg'), 'audio/wav');
  assert.equal(detectMediaMimeType(mp3Bytes, 'application/octet-stream'), 'audio/mpeg');
  assert.equal(detectMediaMimeType(unknownBytes, 'image/png; charset=binary'), 'image/png');
  assert.equal(detectMediaMimeType(unknownBytes), 'application/octet-stream');
});

test('OPEND-8414: amr.uploadMedia declares and PUTs sniffed image/jpeg even when caller passes image/png', async () => {
  const seen: Array<{ url: string; method?: string; headers?: Record<string, string>; body?: unknown }> = [];
  const client = amr(
    {
      AMR_API_INTERNAL_URL: 'http://amr.internal',
      AMR_INTERNAL_TOKEN: 'secret-token',
    },
    (async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      seen.push({
        url,
        method: init?.method,
        headers: (init?.headers as Record<string, string> | undefined) ?? {},
        body: init?.body,
      });
      if (url.endsWith('/v1/media/uploads')) {
        return new Response(JSON.stringify({ asset_id: 'amr_asset_123', upload_url: 'https://upload.example/put' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === 'https://upload.example/put') {
        return new Response(null, { status: 200 });
      }
      if (url.endsWith('/v1/media/uploads/amr_asset_123/commit')) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response('unexpected', { status: 500 });
    }) as typeof fetch,
  );

  const jpegBytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const assetId = await client.uploadMedia(
    { workspaceId: 'ws-1', memberId: 'mem-1', role: 'owner' },
    jpegBytes,
    'image/png',
    'seed-1',
  );

  assert.equal(assetId, 'amr_asset_123');
  assert.equal(seen.length, 3);
  const initPayload = JSON.parse(String(seen[0].body)) as { mime_type: string; size_bytes: number };
  assert.equal(initPayload.mime_type, 'image/jpeg');
  assert.equal(initPayload.size_bytes, jpegBytes.byteLength);
  assert.equal(seen[1].method, 'PUT');
  assert.equal(seen[1].headers?.['Content-Type'], 'image/jpeg');
  assert.equal(seen[2].url.endsWith('/commit'), true);
});
