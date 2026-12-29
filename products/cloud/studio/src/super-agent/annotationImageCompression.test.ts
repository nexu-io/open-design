// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ANNOTATION_PNG_MAX_BYTES,
  ANNOTATION_PNG_MAX_EDGE,
  ANNOTATION_PNG_STEP_DOWN_EDGES,
  ANNOTATION_PNG_TARGET_BYTES,
  buildStepDownEdges,
  compressAnnotationPngDataUrl,
  computeBoundedCanvasSize,
  estimateDataUrlDecodedBytes,
  readPngDataUrlDimensions,
  renderBoundedAnnotationPng,
} from './annotationImageCompression';
import { compositeAnnotationScreenshot } from './BrowserAnnotationOverlay';
import { tryUploadSuperAgentAnnotationScreenshot } from './superAgentClient';

it('falls back at the screenshot deadline and never uploads a late capture', async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  try {
    const capture = Promise.withResolvers<string>();
    const captureScreenshot = vi.fn((_signal: AbortSignal) => capture.promise);
    const result = tryUploadSuperAgentAnnotationScreenshot('chat-1', captureScreenshot);
    const signal = captureScreenshot.mock.calls[0]![0];

    await vi.advanceTimersByTimeAsync(9_000);
    expect(await result).toBeNull();
    expect(signal.aborted).toBe(true);

    capture.resolve(makeFakePngDataUrl(100, 100, 1024));
    await Promise.resolve();
    expect(fetcher).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

function makeFakePngDataUrl(width: number, height: number, totalBytes: number): string {
  const buf = Buffer.alloc(Math.max(24, totalBytes), 0x41);
  // PNG signature + IHDR chunk header + width/height (big-endian uint32).
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]).copy(buf, 0);
  buf.write('IHDR', 12, 'ascii');
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return `data:image/png;base64,${buf.toString('base64')}`;
}

function createMockCanvasFactory(bytesForSize: (w: number, h: number) => number) {
  const attempts: Array<{ width: number; height: number }> = [];
  const scales: Array<[number, number]> = [];
  const createCanvas = () => {
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        clearRect: vi.fn(),
        drawImage: vi.fn(),
        save: vi.fn(),
        restore: vi.fn(),
        scale: (sx: number, sy: number) => scales.push([sx, sy]),
        fillRect: vi.fn(),
        strokeRect: vi.fn(),
        beginPath: vi.fn(),
        roundRect: vi.fn(),
        fill: vi.fn(),
        moveTo: vi.fn(),
        lineTo: vi.fn(),
        stroke: vi.fn(),
        measureText: () => ({ width: 48 }),
        fillText: vi.fn(),
        imageSmoothingEnabled: true,
        imageSmoothingQuality: 'high',
        strokeStyle: '',
        fillStyle: '',
        lineWidth: 1,
        lineCap: 'round',
        lineJoin: 'round',
        globalAlpha: 1,
        font: '',
        textBaseline: 'alphabetic',
      }),
      toDataURL: (mime?: string) => {
        expect(mime).toBe('image/png');
        attempts.push({ width: canvas.width, height: canvas.height });
        return makeFakePngDataUrl(canvas.width, canvas.height, bytesForSize(canvas.width, canvas.height));
      },
    } as unknown as HTMLCanvasElement;
    return canvas;
  };
  return { createCanvas, attempts, scales };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('annotationImageCompression', () => {
  it('computes aspect-preserving bounded sizes without upscaling', () => {
    expect(ANNOTATION_PNG_MAX_EDGE).toBe(1600);
    expect(ANNOTATION_PNG_TARGET_BYTES).toBe(Math.floor(3.5 * 1024 * 1024));
    expect(ANNOTATION_PNG_MAX_BYTES).toBe(Math.floor(4.5 * 1024 * 1024));
    expect(ANNOTATION_PNG_STEP_DOWN_EDGES).toEqual([1600, 1280, 960, 720, 512]);

    expect(computeBoundedCanvasSize(3840, 2160)).toEqual({ width: 1600, height: 900 });
    expect(computeBoundedCanvasSize(2160, 3840)).toEqual({ width: 900, height: 1600 });
    expect(computeBoundedCanvasSize(1280, 800)).toEqual({ width: 1280, height: 800 });
    expect(computeBoundedCanvasSize(640, 480)).toEqual({ width: 640, height: 480 });
    expect(computeBoundedCanvasSize(4000, 1)).toEqual({ width: 1600, height: 1 });
    expect(buildStepDownEdges(3840, 2160)).toEqual([1600, 1280, 960, 720, 512]);
    expect(buildStepDownEdges(1400, 900)).toEqual([1400, 1280, 960, 720, 512]);
  });

  it('estimates base64 decoded byte lengths accurately and parses PNG IHDR dimensions', () => {
    for (const size of [0, 1, 2, 3, 4, 24, 1025, 4096]) {
      const buf = Buffer.alloc(size, 0x7a);
      const dataUrl = `data:image/png;base64,${buf.toString('base64')}`;
      expect(estimateDataUrlDecodedBytes(dataUrl)).toBe(size);
    }
    expect(estimateDataUrlDecodedBytes('')).toBe(0);
    expect(estimateDataUrlDecodedBytes('https://example.com/a.png')).toBe(0);

    const png4k = makeFakePngDataUrl(3840, 2160, 100);
    expect(readPngDataUrlDimensions(png4k)).toEqual({ width: 3840, height: 2160 });
    expect(readPngDataUrlDimensions('data:image/jpeg;base64,/9j/4AAQ')).toBeNull();
  });

  it('steps down along 1600 -> 1280 -> 960 -> 720 -> 512 until strictly below 4.5 MiB', () => {
    // 4 bytes/pixel mock exceeds 4.5 MiB at 1600x900 (5.76 MB), fits at 1280x720 (3.69 MB < 4.5 MiB).
    const { createCanvas, attempts } = createMockCanvasFactory((w, h) => w * h * 4);
    const result = renderBoundedAnnotationPng(
      3840,
      2160,
      (ctx, w, h) => {
        ctx.fillRect(0, 0, w, h);
      },
      { createCanvas },
    );

    expect(result).toBeTruthy();
    expect(result!.startsWith('data:image/png;base64,')).toBe(true);
    expect(attempts).toEqual([
      { width: 1600, height: 900 },
      { width: 1280, height: 720 },
    ]);
    expect(estimateDataUrlDecodedBytes(result!)).toBeLessThan(ANNOTATION_PNG_MAX_BYTES);
    expect(readPngDataUrlDimensions(result!)).toEqual({ width: 1280, height: 720 });
  });

  it('compresses oversized raw PNG data URLs and skips already-bounded PNGs', async () => {
    const smallPng = makeFakePngDataUrl(1280, 720, 4096);
    const loadImageSpy = vi.fn();
    expect(await compressAnnotationPngDataUrl(smallPng, { loadImage: loadImageSpy })).toBe(smallPng);
    expect(loadImageSpy).not.toHaveBeenCalled();

    const raw4k = makeFakePngDataUrl(3840, 2160, 64 * 1024);
    const { createCanvas, attempts } = createMockCanvasFactory((w, h) => Math.round(w * h * 1.5));
    const compressed = await compressAnnotationPngDataUrl(raw4k, {
      createCanvas,
      loadImage: async () => ({ naturalWidth: 3840, naturalHeight: 2160 } as HTMLImageElement),
    });

    expect(attempts).toEqual([{ width: 1600, height: 900 }]);
    expect(compressed.startsWith('data:image/png;base64,')).toBe(true);
    expect(readPngDataUrlDimensions(compressed)).toEqual({ width: 1600, height: 900 });
    expect(estimateDataUrlDecodedBytes(compressed)).toBeLessThan(ANNOTATION_PNG_MAX_BYTES);
  });

  it('falls back gracefully when image loading or 2D canvas context is unavailable', async () => {
    const raw4k = makeFakePngDataUrl(3840, 2160, 2048);
    expect(await compressAnnotationPngDataUrl(raw4k, { loadImage: async () => null })).toBe(raw4k);
    expect(
      await compressAnnotationPngDataUrl(raw4k, {
        loadImage: async () => ({ naturalWidth: 3840, naturalHeight: 2160 } as HTMLImageElement),
        createCanvas: () => ({ width: 0, height: 0, getContext: () => null } as unknown as HTMLCanvasElement),
      }),
    ).toBe(raw4k);
  });

  it('scales base screenshot to <= 1600px before compositing annotations in BrowserAnnotationOverlay', async () => {
    const raw4k = makeFakePngDataUrl(3840, 2160, 4096);
    const { createCanvas, attempts, scales } = createMockCanvasFactory((w, h) => w * h * 4);
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string) => {
      if (tagName.toLowerCase() === 'canvas') return createCanvas();
      return origCreateElement(tagName);
    }) as typeof document.createElement);
    vi.stubGlobal('Image', class MockImage {
      naturalWidth = 3840;
      naturalHeight = 2160;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    });

    const out = await compositeAnnotationScreenshot(
      raw4k,
      1280,
      720,
      null,
      { x: 40, y: 40, width: 200, height: 120 },
      [{ id: 's1', points: [{ x: 10, y: 10 }, { x: 80, y: 80 }] }],
      '#3b82f6',
      '#ffffff',
    );

    vi.unstubAllGlobals();
    expect(out).toBeTruthy();
    expect(attempts).toEqual([
      { width: 1600, height: 900 },
      { width: 1280, height: 720 },
    ]);
    expect(scales).toEqual([
      [1600 / 1280, 900 / 720],
      [1280 / 1280, 720 / 720],
    ]);
    expect(estimateDataUrlDecodedBytes(out!)).toBeLessThan(ANNOTATION_PNG_MAX_BYTES);
  });
});
