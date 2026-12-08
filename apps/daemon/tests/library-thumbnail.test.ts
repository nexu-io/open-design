import type http from 'node:http';
import { mkdtemp, rm, stat, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { performance } from 'node:perf_hooks';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startServer } from '../src/server.js';
import { createLibraryThumbnail } from '../src/library-thumbnail.js';

describe('library image preview transfer', () => {
  let server: http.Server;
  let baseUrl: string;
  let original: Buffer;
  let rawUrl: string;

  beforeAll(async () => {
    const started = await startServer({ port: 0, returnServer: true }) as { url: string; server: http.Server };
    server = started.server;
    baseUrl = started.url;
    // Deterministic 1024x1024 PNG with about 2.26 MB of incompressible
    // pixels and a solid lower section, matching the QA report's dimensions.
    const pixels = Buffer.alloc(1024 * 1024 * 3, 180);
    let seed = 0x12345678;
    for (let i = 0; i < 735 * 1024 * 3; i++) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      pixels[i] = seed & 0xff;
    }
    original = await sharp(pixels, { raw: { width: 1024, height: 1024, channels: 3 } }).png().toBuffer();
    const response = await fetch(`${baseUrl}/api/library/ingest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dataUrl: `data:image/png;base64,${original.toString('base64')}`, kind: 'image' }),
    });
    expect(response.ok).toBe(true);
    const { asset } = await response.json() as { asset: { id: string } };
    rawUrl = `${baseUrl}/api/library/assets/${asset.id}/raw`;
  });
  afterAll(async () => {
    if (server) {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      server.closeAllConnections();
      await closed;
    }
  });

  it('streams a bounded thumbnail and preserves exact full-resolution download bytes', async () => {
    expect(original.length).toBeGreaterThan(2_000_000);
    const start = performance.now();
    const previewResponse = await fetch(`${rawUrl}?thumbnail=1`);
    const preview = Buffer.from(await previewResponse.arrayBuffer());
    const previewMs = performance.now() - start;
    expect(previewResponse.headers.get('content-type')).toContain('image/webp');
    expect(preview.length).toBeLessThan(original.length / 4);
    const meta = await sharp(preview).metadata();
    expect([meta.width, meta.height]).toEqual([512, 512]);

    const fullStart = performance.now();
    const fullResponse = await fetch(rawUrl);
    const full = Buffer.from(await fullResponse.arrayBuffer());
    const fullMs = performance.now() - fullStart;
    expect(fullResponse.headers.get('content-type')).toContain('image/png');
    expect(full.equals(original)).toBe(true);
    // Diagnostic evidence, not a fragile CI latency threshold.
    console.info(`library preview fixture: raw ${original.length} bytes / ${fullMs.toFixed(1)}ms, thumbnail ${preview.length} bytes / ${previewMs.toFixed(1)}ms`);
  });

  it('avoids upscaling a small PNG', async () => {
    const small = await sharp({ create: { width: 64, height: 64, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 0.5 } } }).png().toBuffer();
    const response = await fetch(`${baseUrl}/api/library/ingest`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dataUrl: `data:image/png;base64,${small.toString('base64')}`, kind: 'image' }),
    });
    expect(response.ok).toBe(true);
    const { asset } = await response.json() as { asset: { id: string } };
    const raw = await fetch(`${baseUrl}/api/library/assets/${asset.id}/raw?thumbnail=1`);
    expect(raw.headers.get('content-type')).toContain('image/png');
    expect(Buffer.from(await raw.arrayBuffer()).equals(small)).toBe(true);
  });

  it('preserves alpha in resized PNGs and supports JPEGs', async () => {
    const alphaPng = await sharp(original).ensureAlpha(0.5).png().toBuffer();
    const jpeg = await sharp(original).jpeg({ quality: 90 }).toBuffer();
    for (const [bytes, mime] of [[alphaPng, 'image/png'], [jpeg, 'image/jpeg']] as const) {
      const response = await fetch(`${baseUrl}/api/library/ingest`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dataUrl: `data:${mime};base64,${bytes.toString('base64')}`, kind: 'image' }),
      });
      expect(response.ok).toBe(true);
      const { asset } = await response.json() as { asset: { id: string } };
      const raw = await fetch(`${baseUrl}/api/library/assets/${asset.id}/raw?thumbnail=1`);
      expect(raw.headers.get('content-type')).toContain('image/webp');
      const result = Buffer.from(await raw.arrayBuffer());
      const meta = await sharp(result).metadata();
      expect([meta.width, meta.height]).toEqual([512, 512]);
      expect(Boolean(meta.hasAlpha)).toBe(mime === 'image/png');
      if (mime === 'image/png') {
        const pixels = await sharp(result).raw().toBuffer();
        expect(pixels[3]).toBeGreaterThan(0);
        expect(pixels[3]).toBeLessThan(255);
      }
    }
  });

  it('deduplicates in-flight conversions, releases the input file, and falls back on corrupt files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'library-thumb-test-'));
    const input = join(dir, 'preview.png');
    try {
      await writeFile(input, original);
      const info = await stat(input);
      const first = createLibraryThumbnail(input, 'image/png', info.size, info.mtimeMs);
      expect(createLibraryThumbnail(input, 'image/png', info.size, info.mtimeMs)).toBe(first);
      expect(await first).toBeInstanceOf(Buffer);
      // Windows regression: no libvips file handle is retained after rendering.
      await unlink(input);
      await writeFile(input, 'not a PNG');
      const corrupt = await stat(input);
      expect(await createLibraryThumbnail(input, 'image/png', corrupt.size, corrupt.mtimeMs)).toBeNull();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('preserves original response for unsupported media', async () => {
    const response = await fetch(`${baseUrl}/api/library/ingest`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'A plain text asset', kind: 'text' }),
    });
    expect(response.ok).toBe(true);
    const { asset } = await response.json() as { asset: { id: string } };
    const raw = await fetch(`${baseUrl}/api/library/assets/${asset.id}/raw?thumbnail=1`);
    expect(await raw.text()).toBe('A plain text asset');
  });
});
