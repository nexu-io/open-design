import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it, vi } from 'vitest';

const sharp = vi.hoisted(() => vi.fn());
vi.mock('sharp', () => ({ default: sharp }));
import { createLibraryThumbnail } from '../src/library-thumbnail.js';

describe('Library thumbnail conversion queue', () => {
  it('limits concurrent decodes and passes only closed-file buffers to sharp', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'od-thumb-queue-'));
    const release: Array<() => void> = [];
    const results: Array<Promise<Buffer | null>> = [];
    let draining = false;
    sharp.mockImplementation(() => {
      const image = {
        metadata: async () => {
          if (!draining) await new Promise<void>((resolve) => release.push(resolve));
          return { format: 'png', width: 1024, height: 1024 };
        },
        autoOrient: () => image,
        resize: () => image,
        webp: () => image,
        toBuffer: async () => Buffer.alloc(4),
      };
      return image;
    });
    try {
      const sources = await Promise.all([0, 1, 2].map(async (i) => {
        const file = join(directory, `${i}.png`);
        await writeFile(file, Buffer.alloc(32, i));
        return { file, info: await stat(file) };
      }));
      for (const { file, info } of sources) {
        results.push(createLibraryThumbnail(file, 'image/png', info.size, info.mtimeMs));
      }
      await vi.waitFor(() => expect(release).toHaveLength(2));
      expect(sharp).toHaveBeenCalledTimes(2);
      expect(sharp.mock.calls.every(([input]) => Buffer.isBuffer(input))).toBe(true);
      release[0]!();
      await vi.waitFor(() => expect(release).toHaveLength(3));
      release[1]!();
      release[2]!();
      expect(await Promise.all(results)).toEqual([Buffer.alloc(4), Buffer.alloc(4), Buffer.alloc(4)]);
    } finally {
      // Avoid stranding a queued task if an earlier expectation fails.
      draining = true;
      for (const resolve of release) resolve();
      await Promise.allSettled(results);
      await rm(directory, { recursive: true, force: true });
    }
  });
});
