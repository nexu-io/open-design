// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => ({
  useRealMediabunny: false,
  interceptCanvasSink: false,
  urlSourceCalls: [] as Array<{ url: string; options: Record<string, unknown> }>,
  disposeCalls: 0,
  getPrimaryVideoTrack: vi.fn(),
  getCanvas: vi.fn(),
  canvasSinkCalls: [] as Array<{ track: unknown; timestamp: number }>,
}));

vi.mock('mediabunny', async (importOriginal) => {
  const actual = await importOriginal<typeof import('mediabunny')>();
  class MockUrlSource {
    url: string;
    options: Record<string, unknown>;
    constructor(url: string, options: Record<string, unknown> = {}) {
      this.url = url;
      this.options = options;
      mockState.urlSourceCalls.push({ url, options });
      if (mockState.useRealMediabunny) {
        return new actual.UrlSource(url, options) as unknown as MockUrlSource;
      }
    }
  }
  class MockInput {
    constructor(public config: unknown) {
      if (mockState.useRealMediabunny) {
        return new actual.Input(config as ConstructorParameters<typeof actual.Input>[0]) as unknown as MockInput;
      }
    }
    getPrimaryVideoTrack = mockState.getPrimaryVideoTrack;
    dispose() {
      mockState.disposeCalls += 1;
    }
  }
  class MockCanvasSink {
    constructor(public track: unknown) {
      if (mockState.useRealMediabunny && !mockState.interceptCanvasSink) {
        return new actual.CanvasSink(track as ConstructorParameters<typeof actual.CanvasSink>[0]) as unknown as MockCanvasSink;
      }
    }
    getCanvas = (timestamp: number) => {
      mockState.canvasSinkCalls.push({ track: this.track, timestamp });
      return mockState.getCanvas(timestamp, this.track);
    };
  }
  return {
    ...actual,
    ALL_FORMATS: actual.ALL_FORMATS,
    UrlSource: MockUrlSource,
    Input: MockInput,
    CanvasSink: MockCanvasSink,
  };
});

import { captureVideoLastFrame } from './videoLastFrame';

type FakeVideo = {
  muted: boolean;
  defaultMuted: boolean;
  playsInline: boolean;
  preload: string;
  crossOrigin: string | null;
  src: string;
  currentTime: number;
  duration: number;
  ended: boolean;
  seeking: boolean;
  readyState: number;
  videoWidth: number;
  videoHeight: number;
  seekable: { length: number; start: (index: number) => number; end: (index: number) => number };
  onloadedmetadata: (() => void) | null;
  onloadeddata: (() => void) | null;
  onprogress: (() => void) | null;
  ondurationchange: (() => void) | null;
  oncanplaythrough: (() => void) | null;
  onseeked: (() => void) | null;
  onended: (() => void) | null;
  onerror: (() => void) | null;
  load: ReturnType<typeof vi.fn>;
  play: ReturnType<typeof vi.fn>;
  pause: ReturnType<typeof vi.fn>;
  removeAttribute: ReturnType<typeof vi.fn>;
};

function makeFakeCanvas(blob: Blob | null = new Blob(['jpeg-bytes'], { type: 'image/jpeg' })) {
  const drawImage = vi.fn();
  const canvas = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => ({ drawImage })),
    toBlob: vi.fn((cb: (value: Blob | null) => void) => cb(blob)),
  };
  return { canvas, drawImage };
}

function makeFakeVideo(overrides: Partial<FakeVideo> = {}): FakeVideo {
  const video: FakeVideo = {
    muted: false,
    defaultMuted: false,
    playsInline: false,
    preload: '',
    crossOrigin: null,
    src: '',
    currentTime: 0,
    duration: 2,
    ended: false,
    seeking: false,
    readyState: 0,
    videoWidth: 640,
    videoHeight: 360,
    seekable: { length: 1, start: () => 0, end: () => 2 },
    onloadedmetadata: null,
    onloadeddata: null,
    onprogress: null,
    ondurationchange: null,
    oncanplaythrough: null,
    onseeked: null,
    onended: null,
    onerror: null,
    load: vi.fn(),
    play: vi.fn(() => Promise.resolve()),
    pause: vi.fn(),
    removeAttribute: vi.fn((attr: string) => {
      if (attr === 'src') video.src = '';
    }),
    ...overrides,
  };
  return video;
}

describe('captureVideoLastFrame', () => {
  const originalVideoDecoder = globalThis.VideoDecoder;
  const originalCreateElement = document.createElement.bind(document);
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
    mockState.useRealMediabunny = false;
    mockState.interceptCanvasSink = false;
    mockState.urlSourceCalls = [];
    mockState.canvasSinkCalls = [];
    mockState.disposeCalls = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    mockState.useRealMediabunny = false;
    mockState.interceptCanvasSink = false;
    if (originalVideoDecoder === undefined) {
      delete (globalThis as { VideoDecoder?: unknown }).VideoDecoder;
    } else {
      globalThis.VideoDecoder = originalVideoDecoder;
    }
    globalThis.fetch = originalFetch;
  });

  it('extracts the last frame via mediabunny CanvasSink(Infinity) with resolved URL and aborts fetch on finish', async () => {
    (globalThis as { VideoDecoder?: unknown }).VideoDecoder = function VideoDecoder() {};
    const { canvas } = makeFakeCanvas(new Blob(['mb-jpg'], { type: 'image/jpeg' }));
    canvas.width = 320;
    canvas.height = 180;
    let passedSignal: AbortSignal | undefined;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      passedSignal = init?.signal ?? undefined;
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const track = { canDecode: vi.fn(async () => true) };
    mockState.getPrimaryVideoTrack.mockImplementationOnce(async () => {
      const { url, options } = mockState.urlSourceCalls[0]!;
      const innerController = new AbortController();
      await (options.fetchFn as typeof fetch)(url, { signal: innerController.signal });
      expect(passedSignal?.aborted).toBe(false);
      return track;
    });
    mockState.getCanvas.mockResolvedValueOnce({ canvas, timestamp: 0.96, duration: 0.04 });

    const createElementSpy = vi.spyOn(document, 'createElement');
    const file = await captureVideoLastFrame('/motion-api/assets/a1/versions/v1/media', 'Hero Clip (final)!.mp4');

    expect(file.name).toBe('Hero-Clip-final-last-frame.jpg');
    expect(file.type).toBe('image/jpeg');
    expect(await file.text()).toBe('mb-jpg');
    expect(mockState.getCanvas).toHaveBeenCalledWith(Infinity, track);
    expect(mockState.disposeCalls).toBe(1);
    expect(createElementSpy).not.toHaveBeenCalledWith('video');
    expect(mockState.urlSourceCalls).toHaveLength(1);
    const { url, options } = mockState.urlSourceCalls[0]!;
    expect(url).toBe(new URL('/motion-api/assets/a1/versions/v1/media', window.location.href).href);
    expect((options.getRetryDelay as () => null)()).toBeNull();
    // Per-decode controller aborts lingering fetch signals as soon as decodeLastCanvas exits.
    expect(passedSignal?.aborted).toBe(true);
  });

  it('supports OffscreenCanvas-like convertToBlob outputs from mediabunny', async () => {
    (globalThis as { VideoDecoder?: unknown }).VideoDecoder = function VideoDecoder() {};
    const convertToBlob = vi.fn(async () => new Blob(['offscreen-jpg'], { type: 'image/jpeg' }));
    const track = { canDecode: vi.fn(async () => true) };
    mockState.getPrimaryVideoTrack.mockResolvedValueOnce(track);
    mockState.getCanvas.mockResolvedValueOnce({
      canvas: { width: 128, height: 128, convertToBlob },
      timestamp: 0.96,
      duration: 0.04,
    });

    const file = await captureVideoLastFrame('https://example.test/clip.mp4', '中文视频.mp4');

    expect(convertToBlob).toHaveBeenCalledWith({ type: 'image/jpeg', quality: 0.92 });
    expect(file.name).toBe('video-last-frame.jpg');
    expect(await file.text()).toBe('offscreen-jpg');
    expect(mockState.disposeCalls).toBe(1);
  });

  it('falls back to native video EOF seek with defaultMuted when WebCodecs is unavailable', async () => {
    delete (globalThis as { VideoDecoder?: unknown }).VideoDecoder;
    const video = makeFakeVideo({
      duration: 3,
      seekable: { length: 1, start: () => 0, end: () => 3 },
    });
    const { canvas, drawImage } = makeFakeCanvas(new Blob(['native-jpg'], { type: 'image/jpeg' }));
    let currentTimeValue = 0;
    Object.defineProperty(video, 'currentTime', {
      get: () => currentTimeValue,
      set: (value: number) => {
        currentTimeValue = value;
        queueMicrotask(() => {
          video.readyState = 4;
          video.onseeked?.();
        });
      },
    });
    video.load.mockImplementation(() => {
      if (!video.src) return;
      queueMicrotask(() => {
        video.readyState = 1;
        video.onloadedmetadata?.();
      });
    });

    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') return video as unknown as HTMLElement;
      if (tag === 'canvas') return canvas as unknown as HTMLElement;
      return originalCreateElement(tag);
    }) as typeof document.createElement);

    const file = await captureVideoLastFrame('/motion-api/assets/v1/media', '---shot_02---.webm');

    expect(mockState.urlSourceCalls).toHaveLength(0);
    expect(video.muted).toBe(true);
    expect(video.defaultMuted).toBe(true);
    expect(video.playsInline).toBe(true);
    expect(video.preload).toBe('auto');
    expect(video.crossOrigin).toBe('anonymous');
    expect(currentTimeValue).toBeCloseTo(3, 5);
    expect(video.play).not.toHaveBeenCalled();
    expect(drawImage).toHaveBeenCalledWith(video, 0, 0);
    expect(canvas.width).toBe(640);
    expect(canvas.height).toBe(360);
    expect(file.name).toBe('shot_02-last-frame.jpg');
    expect(await file.text()).toBe('native-jpg');
    expect(video.pause).toHaveBeenCalledTimes(1);
    expect(video.removeAttribute).toHaveBeenCalledWith('src');
    expect(video.onloadedmetadata).toBeNull();
    expect(video.onprogress).toBeNull();
    expect(video.ondurationchange).toBeNull();
    expect(video.oncanplaythrough).toBeNull();
    expect(video.onseeked).toBeNull();
    expect(video.onended).toBeNull();
    expect(video.onerror).toBeNull();
  });

  it('waits for seekable range to reach duration instead of capturing an early progressive buffer frame', async () => {
    delete (globalThis as { VideoDecoder?: unknown }).VideoDecoder;
    let seekableEnd = 2;
    const video = makeFakeVideo({
      duration: 10,
      seekable: { length: 1, start: () => 0, end: () => seekableEnd },
    });
    const { canvas } = makeFakeCanvas(new Blob(['full-end-jpg'], { type: 'image/jpeg' }));
    const seekTargets: number[] = [];
    let currentTimeValue = 0;
    Object.defineProperty(video, 'currentTime', {
      get: () => currentTimeValue,
      set: (value: number) => {
        currentTimeValue = value;
        seekTargets.push(value);
        queueMicrotask(() => {
          video.readyState = 4;
          video.onseeked?.();
        });
      },
    });
    video.load.mockImplementation(() => {
      if (!video.src) return;
      queueMicrotask(() => {
        video.readyState = 1;
        video.onloadedmetadata?.();
        // Still only buffered to 2s: must NOT seek to 1.999s!
        expect(seekTargets).toEqual([]);
        seekableEnd = 5;
        video.onprogress?.();
        expect(seekTargets).toEqual([]);
        seekableEnd = 10;
        video.onprogress?.();
      });
    });

    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') return video as unknown as HTMLElement;
      if (tag === 'canvas') return canvas as unknown as HTMLElement;
      return originalCreateElement(tag);
    }) as typeof document.createElement);

    const file = await captureVideoLastFrame('/motion-api/assets/prog/media', 'progressive.mp4');

    expect(seekTargets).toEqual([10]);
    expect(await file.text()).toBe('full-end-jpg');
  });

  it('waits for seekable range to populate when seekable is initially empty, and still seeks on progress after canplaythrough', async () => {
    delete (globalThis as { VideoDecoder?: unknown }).VideoDecoder;
    let seekableRanges: Array<[number, number]> = [];
    const video = makeFakeVideo({
      duration: 30,
      seekable: {
        get length() { return seekableRanges.length; },
        start: (i: number) => seekableRanges[i]![0],
        end: (i: number) => seekableRanges[i]![1],
      },
    });
    const { canvas } = makeFakeCanvas(new Blob(['late-seek-jpg'], { type: 'image/jpeg' }));
    const seekTargets: number[] = [];
    let currentTimeValue = 0;
    Object.defineProperty(video, 'currentTime', {
      get: () => currentTimeValue,
      set: (value: number) => {
        currentTimeValue = value;
        seekTargets.push(value);
        queueMicrotask(() => {
          video.readyState = 4;
          video.onseeked?.();
        });
      },
    });
    video.load.mockImplementation(() => {
      if (!video.src) return;
      queueMicrotask(() => {
        video.readyState = 1;
        video.onloadedmetadata?.();
        // seekable is empty -> must not seek prematurely
        expect(seekTargets).toEqual([]);
        // Partial buffer + early canplaythrough starts playback but MUST keep onprogress active
        seekableRanges = [[0, 2]];
        video.oncanplaythrough?.();
        expect(video.play).toHaveBeenCalledTimes(1);
        expect(seekTargets).toEqual([]);
        // Once full range becomes seekable, progress seeks directly to the end frame
        seekableRanges = [[0, 30]];
        video.onprogress?.();
      });
    });

    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') return video as unknown as HTMLElement;
      if (tag === 'canvas') return canvas as unknown as HTMLElement;
      return originalCreateElement(tag);
    }) as typeof document.createElement);

    const file = await captureVideoLastFrame('/motion-api/assets/long/media', 'long.mp4');

    expect(seekTargets).toEqual([30]);
    expect(await file.text()).toBe('late-seek-jpg');
  });

  it('bounds mediabunny queries to the MP4 edit-list presentation end on losslessly trimmed videos', async () => {
    mockState.useRealMediabunny = true;
    mockState.interceptCanvasSink = true;
    const { readFileSync } = await import('node:fs');
    const path = await import('node:path');
    const { EncodedPacketSink } = await import('mediabunny');
    const mp4Bytes = Buffer.from(
      readFileSync(path.resolve(__dirname, '../../../mcp-ui/template-recommendations/assets/product-promo.mp4')),
    );

    // Losslessly trim the 20s clip to 1.0s via mvhd/tkhd/elst without stripping mdat samples.
    const boxes: Array<{ type: string; offset: number }> = [];
    const scan = (start: number, end: number) => {
      for (let i = start; i + 8 <= end;) {
        const len = mp4Bytes.readUInt32BE(i);
        const type = mp4Bytes.toString('ascii', i + 4, i + 8);
        if (len < 8 || len > end - i) break;
        boxes.push({ type, offset: i });
        if (type === 'moov' || type === 'trak' || type === 'edts' || type === 'mdia') {
          scan(i + 8, i + len);
        }
        i += len;
      }
    };
    scan(0, mp4Bytes.length);
    const mvhdOffset = boxes.find(b => b.type === 'mvhd')!.offset;
    const movieScale = mp4Bytes.readUInt32BE(mvhdOffset + 20);
    for (const box of boxes) {
      if (box.type === 'mvhd') mp4Bytes.writeUInt32BE(movieScale, box.offset + 24);
      if (box.type === 'tkhd') mp4Bytes.writeUInt32BE(movieScale, box.offset + 28);
      if (box.type === 'elst') mp4Bytes.writeUInt32BE(movieScale, box.offset + 16);
    }

    (globalThis as { VideoDecoder?: unknown }).VideoDecoder = class {
      static isConfigSupported = async () => ({ supported: true });
    };
    globalThis.fetch = vi.fn(async (_input, init) => {
      const range = new Headers(init?.headers).get('range');
      if (range) {
        const match = /bytes=(\d+)-(\d*)/.exec(range);
        const start = Number(match?.[1] ?? 0);
        const end = match?.[2] ? Math.min(Number(match[2]), mp4Bytes.length - 1) : mp4Bytes.length - 1;
        return new Response(new Uint8Array(mp4Bytes.subarray(start, end + 1)), {
          status: 206,
          headers: {
            'Content-Range': `bytes ${start}-${end}/${mp4Bytes.length}`,
            'Content-Length': String(end - start + 1),
          },
        });
      }
      return new Response(new Uint8Array(mp4Bytes), {
        status: 200,
        headers: { 'Content-Length': String(mp4Bytes.length) },
      });
    }) as typeof fetch;

    const { canvas } = makeFakeCanvas(new Blob(['trimmed-visible-jpg'], { type: 'image/jpeg' }));
    canvas.width = 320;
    canvas.height = 180;
    let selectedPacketTs = -1;
    mockState.getCanvas.mockImplementationOnce(async (timestamp: number, track: unknown) => {
      const packet = await new EncodedPacketSink(track as never).getPacket(timestamp);
      selectedPacketTs = packet?.timestamp ?? -1;
      return { canvas, timestamp: selectedPacketTs, duration: packet?.duration ?? 0.083 };
    });

    const file = await captureVideoLastFrame('/motion-api/assets/trimmed/media', 'trimmed.mp4');

    expect(await file.text()).toBe('trimmed-visible-jpg');
    expect(mockState.canvasSinkCalls).toHaveLength(1);
    // Exact last tick strictly before 1.0s on 12288 timescale is 12287/12288.
    expect(mockState.canvasSinkCalls[0]!.timestamp).toBeCloseTo(12287 / 12288, 9);
    // Visible last frame is at ~0.917s, NOT the trimmed-off 19.917s sample.
    expect(selectedPacketTs).toBeGreaterThan(0.8);
    expect(selectedPacketTs).toBeLessThan(1.0);
  });

  it('uses exact track-timescale tick math so a sub-microsecond trim margin still selects the last visible frame', async () => {
    mockState.useRealMediabunny = true;
    mockState.interceptCanvasSink = true;
    const { readFileSync } = await import('node:fs');
    const path = await import('node:path');
    const { EncodedPacketSink } = await import('mediabunny');
    const mp4Bytes = Buffer.from(
      readFileSync(path.resolve(__dirname, '../../../mcp-ui/template-recommendations/assets/product-promo.mp4')),
    );

    // Trim to 83.334ms (83334 / 1_000_000): frame 1 starts at 1/12s = 83.333333...ms,
    // only 0.67us before the trim boundary (a fixed 1us subtraction would drop back to 0s).
    const update = (start: number, end: number) => {
      for (let i = start; i + 8 <= end;) {
        const len = mp4Bytes.readUInt32BE(i);
        const type = mp4Bytes.toString('ascii', i + 4, i + 8);
        if (len < 8 || len > end - i) break;
        if (type === 'mvhd') {
          mp4Bytes.writeUInt32BE(1_000_000, i + 20);
          mp4Bytes.writeUInt32BE(83_334, i + 24);
        }
        if (type === 'tkhd') mp4Bytes.writeUInt32BE(83_334, i + 28);
        if (type === 'elst') mp4Bytes.writeUInt32BE(83_334, i + 16);
        if (type === 'moov' || type === 'trak' || type === 'edts') update(i + 8, i + len);
        i += len;
      }
    };
    update(0, mp4Bytes.length);

    (globalThis as { VideoDecoder?: unknown }).VideoDecoder = class {
      static isConfigSupported = async () => ({ supported: true });
    };
    globalThis.fetch = vi.fn(async (_input, init) => {
      const range = new Headers(init?.headers).get('range');
      const match = range ? /bytes=(\d+)-(\d*)/.exec(range) : null;
      const start = Number(match?.[1] ?? 0);
      const end = match?.[2] ? Math.min(Number(match[2]), mp4Bytes.length - 1) : mp4Bytes.length - 1;
      return new Response(new Uint8Array(mp4Bytes.subarray(start, end + 1)), {
        status: range ? 206 : 200,
        headers: range
          ? { 'Content-Range': `bytes ${start}-${end}/${mp4Bytes.length}`, 'Content-Length': String(end - start + 1) }
          : { 'Content-Length': String(mp4Bytes.length) },
      });
    }) as typeof fetch;

    const { canvas } = makeFakeCanvas(new Blob(['tight-trim-jpg'], { type: 'image/jpeg' }));
    canvas.width = 320;
    canvas.height = 180;
    let selectedPacketTs = -1;
    mockState.getCanvas.mockImplementationOnce(async (timestamp: number, track: unknown) => {
      const packet = await new EncodedPacketSink(track as never).getPacket(timestamp);
      selectedPacketTs = packet?.timestamp ?? -1;
      return { canvas, timestamp: selectedPacketTs, duration: packet?.duration ?? 1 / 12 };
    });

    const file = await captureVideoLastFrame('/motion-api/assets/tight-trim/media', 'tight.mp4');

    expect(await file.text()).toBe('tight-trim-jpg');
    expect(selectedPacketTs).toBeCloseTo(1 / 12, 9);
  });

  it('falls back to native video when an MP4 edit list has an unsupported non-1x media rate', async () => {
    mockState.useRealMediabunny = true;
    mockState.interceptCanvasSink = true;
    const { readFileSync } = await import('node:fs');
    const path = await import('node:path');
    const mp4Bytes = Buffer.from(
      readFileSync(path.resolve(__dirname, '../../../mcp-ui/template-recommendations/assets/product-promo.mp4')),
    );

    const findElst = (start: number, end: number): number | null => {
      for (let i = start; i + 8 <= end;) {
        const len = mp4Bytes.readUInt32BE(i);
        const type = mp4Bytes.toString('ascii', i + 4, i + 8);
        if (len < 8 || len > end - i) break;
        if (type === 'elst') return i;
        if (type === 'moov' || type === 'trak' || type === 'edts') {
          const found = findElst(i + 8, i + len);
          if (found !== null) return found;
        }
        i += len;
      }
      return null;
    };
    const elstOffset = findElst(0, mp4Bytes.length)!;
    // Set mediaRate from 1.0 (0x00010000) to 2.0 (0x00020000).
    mp4Bytes.writeUInt32BE(0x00020000, elstOffset + 24);

    (globalThis as { VideoDecoder?: unknown }).VideoDecoder = class {
      static isConfigSupported = async () => ({ supported: true });
    };
    globalThis.fetch = vi.fn(async (_input, init) => {
      const range = new Headers(init?.headers).get('range');
      const match = range ? /bytes=(\d+)-(\d*)/.exec(range) : null;
      const start = Number(match?.[1] ?? 0);
      const end = match?.[2] ? Math.min(Number(match[2]), mp4Bytes.length - 1) : mp4Bytes.length - 1;
      return new Response(new Uint8Array(mp4Bytes.subarray(start, end + 1)), {
        status: range ? 206 : 200,
        headers: range
          ? { 'Content-Range': `bytes ${start}-${end}/${mp4Bytes.length}`, 'Content-Length': String(end - start + 1) }
          : { 'Content-Length': String(mp4Bytes.length) },
      });
    }) as typeof fetch;

    const video = makeFakeVideo({ duration: 10, seekable: { length: 1, start: () => 0, end: () => 10 } });
    const { canvas } = makeFakeCanvas(new Blob(['elst-native-fallback-jpg'], { type: 'image/jpeg' }));
    let currentTimeValue = 0;
    Object.defineProperty(video, 'currentTime', {
      get: () => currentTimeValue,
      set: (value: number) => {
        currentTimeValue = value;
        queueMicrotask(() => {
          video.readyState = 4;
          video.onseeked?.();
        });
      },
    });
    video.load.mockImplementation(() => {
      if (!video.src) return;
      queueMicrotask(() => {
        video.readyState = 1;
        video.onloadedmetadata?.();
      });
    });
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') return video as unknown as HTMLElement;
      if (tag === 'canvas') return canvas as unknown as HTMLElement;
      return originalCreateElement(tag);
    }) as typeof document.createElement);

    const file = await captureVideoLastFrame('/motion-api/assets/rate-elst/media', 'rate-elst.mp4');

    expect(mockState.canvasSinkCalls).toHaveLength(0);
    expect(currentTimeValue).toBeCloseTo(10, 5);
    expect(await file.text()).toBe('elst-native-fallback-jpg');
  });

  it('keeps progress listener active and still seeks to EOF when autoplay is denied on finite-duration video', async () => {
    delete (globalThis as { VideoDecoder?: unknown }).VideoDecoder;
    let seekableRanges: Array<[number, number]> = [[0, 2]];
    const video = makeFakeVideo({
      duration: 30,
      seekable: {
        get length() { return seekableRanges.length; },
        start: (i: number) => seekableRanges[i]![0],
        end: (i: number) => seekableRanges[i]![1],
      },
      play: vi.fn(() => Promise.reject(new DOMException('autoplay denied', 'NotAllowedError'))),
    });
    const { canvas } = makeFakeCanvas(new Blob(['autoplay-denied-seek-jpg'], { type: 'image/jpeg' }));
    const seekTargets: number[] = [];
    let currentTimeValue = 0;
    Object.defineProperty(video, 'currentTime', {
      get: () => currentTimeValue,
      set: (value: number) => {
        currentTimeValue = value;
        seekTargets.push(value);
        queueMicrotask(() => {
          video.readyState = 4;
          video.onseeked?.();
        });
      },
    });
    video.load.mockImplementation(() => {
      if (!video.src) return;
      queueMicrotask(() => {
        video.readyState = 2;
        video.onloadedmetadata?.();
        video.oncanplaythrough?.();
        // After play() rejects with NotAllowedError, progress must STILL be active.
        setTimeout(() => {
          seekableRanges = [[0, 30]];
          video.onprogress?.();
        }, 5);
      });
    });
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') return video as unknown as HTMLElement;
      if (tag === 'canvas') return canvas as unknown as HTMLElement;
      return originalCreateElement(tag);
    }) as typeof document.createElement);

    const file = await captureVideoLastFrame('/motion-api/assets/autoplay/media', 'autoplay.mp4');

    expect(video.play).toHaveBeenCalledTimes(1);
    expect(seekTargets).toEqual([30]);
    expect(await file.text()).toBe('autoplay-denied-seek-jpg');
  });

  it('probes EOF instead of playing from 0 for seekable videos with Infinity duration metadata', async () => {
    delete (globalThis as { VideoDecoder?: unknown }).VideoDecoder;
    let seekableEnd = 0;
    const video = makeFakeVideo({
      duration: Number.POSITIVE_INFINITY,
      seekable: { length: 1, start: () => 0, end: () => seekableEnd },
    });
    const { canvas } = makeFakeCanvas(new Blob(['probed-webm-jpg'], { type: 'image/jpeg' }));
    const seekTargets: number[] = [];
    let currentTimeValue = 0;
    Object.defineProperty(video, 'currentTime', {
      get: () => currentTimeValue,
      set: (value: number) => {
        seekTargets.push(value);
        if (value >= 1e6) {
          // Simulate browser resolving real 30s duration on EOF probe seek.
          video.duration = 30;
          seekableEnd = 30;
          currentTimeValue = 30;
          queueMicrotask(() => {
            video.readyState = 4;
            video.ondurationchange?.();
            video.onseeked?.();
          });
          return;
        }
        currentTimeValue = value;
        queueMicrotask(() => {
          video.readyState = 4;
          video.onseeked?.();
        });
      },
    });
    video.load.mockImplementation(() => {
      if (!video.src) return;
      queueMicrotask(() => {
        video.readyState = 1;
        video.onloadedmetadata?.();
      });
    });
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') return video as unknown as HTMLElement;
      if (tag === 'canvas') return canvas as unknown as HTMLElement;
      return originalCreateElement(tag);
    }) as typeof document.createElement);

    const file = await captureVideoLastFrame('/motion-api/assets/webm-inf/media', 'recording.webm');

    expect(video.play).not.toHaveBeenCalled();
    expect(seekTargets).toEqual([1e7]);
    expect(await file.text()).toBe('probed-webm-jpg');
  });

  it('seeks directly to exact duration and waits when seekable ends slightly short of duration', async () => {
    delete (globalThis as { VideoDecoder?: unknown }).VideoDecoder;
    let seekableEnd = 0.9994;
    const video = makeFakeVideo({
      duration: 1.0005,
      seekable: { length: 1, start: () => 0, end: () => seekableEnd },
    });
    const { canvas } = makeFakeCanvas(new Blob(['vfr-end-jpg'], { type: 'image/jpeg' }));
    const seekTargets: number[] = [];
    let currentTimeValue = 1.0002;
    Object.defineProperty(video, 'currentTime', {
      get: () => currentTimeValue,
      set: (value: number) => {
        currentTimeValue = value;
        seekTargets.push(value);
        queueMicrotask(() => {
          video.readyState = 4;
          video.onseeked?.();
        });
      },
    });
    video.load.mockImplementation(() => {
      if (!video.src) return;
      queueMicrotask(() => {
        video.readyState = 1;
        video.onloadedmetadata?.();
        // 0.9994 is short of 1.0005 -> must NOT seek prematurely!
        expect(seekTargets).toEqual([]);
        seekableEnd = 1.0005;
        video.onprogress?.();
      });
    });
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') return video as unknown as HTMLElement;
      if (tag === 'canvas') return canvas as unknown as HTMLElement;
      return originalCreateElement(tag);
    }) as typeof document.createElement);

    const file = await captureVideoLastFrame('/motion-api/assets/vfr/media', 'vfr.mp4');

    // Must still seek from 1.0002 -> 1.0005 (not skip on a 0.5ms epsilon).
    expect(seekTargets).toEqual([1.0005]);
    expect(await file.text()).toBe('vfr-end-jpg');
  });

  it('keeps progress listener active for Infinity-duration videos when autoplay is denied before seekable populates', async () => {
    delete (globalThis as { VideoDecoder?: unknown }).VideoDecoder;
    let seekableLength = 0;
    let seekableEnd = 30;
    const video = makeFakeVideo({
      duration: Number.POSITIVE_INFINITY,
      seekable: {
        get length() { return seekableLength; },
        start: () => 0,
        end: () => seekableEnd,
      },
      play: vi.fn(() => Promise.reject(new DOMException('autoplay denied', 'NotAllowedError'))),
    });
    const { canvas } = makeFakeCanvas(new Blob(['inf-autoplay-denied-jpg'], { type: 'image/jpeg' }));
    const seekTargets: number[] = [];
    let currentTimeValue = 0;
    Object.defineProperty(video, 'currentTime', {
      get: () => currentTimeValue,
      set: (value: number) => {
        seekTargets.push(value);
        if (value >= 1e6) {
          video.duration = 30;
          seekableEnd = 30;
          currentTimeValue = 30;
          queueMicrotask(() => {
            video.readyState = 4;
            video.ondurationchange?.();
            video.onseeked?.();
          });
          return;
        }
        currentTimeValue = value;
        queueMicrotask(() => {
          video.readyState = 4;
          video.onseeked?.();
        });
      },
    });
    video.load.mockImplementation(() => {
      if (!video.src) return;
      queueMicrotask(() => {
        video.readyState = 1;
        video.onloadedmetadata?.();
        setTimeout(() => {
          seekableLength = 1;
          video.onprogress?.();
        }, 5);
      });
    });
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') return video as unknown as HTMLElement;
      if (tag === 'canvas') return canvas as unknown as HTMLElement;
      return originalCreateElement(tag);
    }) as typeof document.createElement);

    const file = await captureVideoLastFrame('/motion-api/assets/inf-autoplay/media', 'inf.webm');

    expect(video.play).toHaveBeenCalledTimes(1);
    expect(seekTargets).toEqual([1e7]);
    expect(await file.text()).toBe('inf-autoplay-denied-jpg');
  });

  it('falls back to native video when an MP4 edit list includes a leading empty edit (dwell)', async () => {
    mockState.useRealMediabunny = true;
    mockState.interceptCanvasSink = true;
    const { readFileSync } = await import('node:fs');
    const path = await import('node:path');
    const orig = Buffer.from(
      readFileSync(path.resolve(__dirname, '../../../mcp-ui/template-recommendations/assets/product-promo.mp4')),
    );

    // Prepend a 1ms empty edit (mediaTime = -1) before the 1s active segment in elst.
    const boxes: Array<{ type: string; offset: number }> = [];
    const scan = (start: number, end: number) => {
      for (let i = start; i + 8 <= end;) {
        const len = orig.readUInt32BE(i);
        const type = orig.toString('ascii', i + 4, i + 8);
        if (len < 8 || len > end - i) break;
        boxes.push({ type, offset: i });
        if (type === 'moov' || type === 'trak' || type === 'edts' || type === 'mdia' || type === 'minf' || type === 'stbl') {
          scan(i + 8, i + len);
        }
        i += len;
      }
    };
    scan(0, orig.length);
    for (const type of ['moov', 'trak', 'edts', 'elst']) {
      const box = boxes.find(b => b.type === type)!;
      orig.writeUInt32BE(orig.readUInt32BE(box.offset) + 12, box.offset);
    }
    const elst = boxes.find(b => b.type === 'elst')!;
    const stco = boxes.find(b => b.type === 'stco')!;
    const stcoCount = orig.readUInt32BE(stco.offset + 12);
    for (let i = 0; i < stcoCount; i += 1) {
      const pos = stco.offset + 16 + i * 4;
      orig.writeUInt32BE(orig.readUInt32BE(pos) + 12, pos);
    }
    orig.writeUInt32BE(2, elst.offset + 12);
    orig.writeUInt32BE(1000, elst.offset + 16);
    const dwellEntry = Buffer.alloc(12);
    dwellEntry.writeUInt32BE(1, 0);
    dwellEntry.writeInt32BE(-1, 4);
    dwellEntry.writeUInt32BE(0x00010000, 8);
    const mp4Bytes = Buffer.concat([orig.subarray(0, elst.offset + 16), dwellEntry, orig.subarray(elst.offset + 16)]);

    (globalThis as { VideoDecoder?: unknown }).VideoDecoder = class {
      static isConfigSupported = async () => ({ supported: true });
    };
    globalThis.fetch = vi.fn(async (_input, init) => {
      const range = new Headers(init?.headers).get('range');
      const match = range ? /bytes=(\d+)-(\d*)/.exec(range) : null;
      const start = Number(match?.[1] ?? 0);
      const end = match?.[2] ? Math.min(Number(match[2]), mp4Bytes.length - 1) : mp4Bytes.length - 1;
      return new Response(new Uint8Array(mp4Bytes.subarray(start, end + 1)), {
        status: range ? 206 : 200,
        headers: range
          ? { 'Content-Range': `bytes ${start}-${end}/${mp4Bytes.length}`, 'Content-Length': String(end - start + 1) }
          : { 'Content-Length': String(mp4Bytes.length) },
      });
    }) as typeof fetch;

    const video = makeFakeVideo({ duration: 1.001, seekable: { length: 1, start: () => 0, end: () => 1.001 } });
    const { canvas } = makeFakeCanvas(new Blob(['dwell-native-jpg'], { type: 'image/jpeg' }));
    let currentTimeValue = 0;
    Object.defineProperty(video, 'currentTime', {
      get: () => currentTimeValue,
      set: (value: number) => {
        currentTimeValue = value;
        queueMicrotask(() => {
          video.readyState = 4;
          video.onseeked?.();
        });
      },
    });
    video.load.mockImplementation(() => {
      if (!video.src) return;
      queueMicrotask(() => {
        video.readyState = 1;
        video.onloadedmetadata?.();
      });
    });
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') return video as unknown as HTMLElement;
      if (tag === 'canvas') return canvas as unknown as HTMLElement;
      return originalCreateElement(tag);
    }) as typeof document.createElement);

    const file = await captureVideoLastFrame('/motion-api/assets/dwell/media', 'dwell.mp4');

    expect(mockState.canvasSinkCalls).toHaveLength(0);
    expect(currentTimeValue).toBeCloseTo(1.001, 5);
    expect(await file.text()).toBe('dwell-native-jpg');
  });

  it('falls back to native video for MP4 tracks with a horizontally mirrored tkhd display matrix', async () => {
    mockState.useRealMediabunny = true;
    mockState.interceptCanvasSink = true;
    const { readFileSync } = await import('node:fs');
    const path = await import('node:path');
    const mp4Bytes = Buffer.from(
      readFileSync(path.resolve(__dirname, '../../../mcp-ui/template-recommendations/assets/product-promo.mp4')),
    );

    const findTkhd = (start: number, end: number): number | null => {
      for (let i = start; i + 8 <= end;) {
        const len = mp4Bytes.readUInt32BE(i);
        const type = mp4Bytes.toString('ascii', i + 4, i + 8);
        if (len < 8 || len > end - i) break;
        if (type === 'tkhd') return i;
        if (type === 'moov' || type === 'trak') {
          const found = findTkhd(i + 8, i + len);
          if (found !== null) return found;
        }
        i += len;
      }
      return null;
    };
    const tkhdOffset = findTkhd(0, mp4Bytes.length)!;
    const tkhdVersion = mp4Bytes.readUInt8(tkhdOffset + 8);
    const matrixOffset = tkhdOffset + 8 + (tkhdVersion === 1 ? 52 : 40);
    // Horizontal flip matrix: a = -1.0 (-0x10000), d = +1.0 (0x10000) -> det = -1 < 0.
    mp4Bytes.writeInt32BE(-0x00010000, matrixOffset);

    (globalThis as { VideoDecoder?: unknown }).VideoDecoder = class {
      static isConfigSupported = async () => ({ supported: true });
    };
    globalThis.fetch = vi.fn(async (_input, init) => {
      const range = new Headers(init?.headers).get('range');
      const match = range ? /bytes=(\d+)-(\d*)/.exec(range) : null;
      const start = Number(match?.[1] ?? 0);
      const end = match?.[2] ? Math.min(Number(match[2]), mp4Bytes.length - 1) : mp4Bytes.length - 1;
      return new Response(new Uint8Array(mp4Bytes.subarray(start, end + 1)), {
        status: range ? 206 : 200,
        headers: range
          ? { 'Content-Range': `bytes ${start}-${end}/${mp4Bytes.length}`, 'Content-Length': String(end - start + 1) }
          : { 'Content-Length': String(mp4Bytes.length) },
      });
    }) as typeof fetch;

    const video = makeFakeVideo({ duration: 20, seekable: { length: 1, start: () => 0, end: () => 20 } });
    const { canvas } = makeFakeCanvas(new Blob(['mirrored-native-jpg'], { type: 'image/jpeg' }));
    let currentTimeValue = 0;
    Object.defineProperty(video, 'currentTime', {
      get: () => currentTimeValue,
      set: (value: number) => {
        currentTimeValue = value;
        queueMicrotask(() => {
          video.readyState = 4;
          video.onseeked?.();
        });
      },
    });
    video.load.mockImplementation(() => {
      if (!video.src) return;
      queueMicrotask(() => {
        video.readyState = 1;
        video.onloadedmetadata?.();
      });
    });
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') return video as unknown as HTMLElement;
      if (tag === 'canvas') return canvas as unknown as HTMLElement;
      return originalCreateElement(tag);
    }) as typeof document.createElement);

    const file = await captureVideoLastFrame('/motion-api/assets/mirrored/media', 'mirrored.mp4');

    expect(mockState.canvasSinkCalls).toHaveLength(0);
    expect(currentTimeValue).toBeCloseTo(20, 5);
    expect(await file.text()).toBe('mirrored-native-jpg');
  });

  it('waits for probe seeked instead of stalling when durationchange arrives before seeked with readyState=1', async () => {
    delete (globalThis as { VideoDecoder?: unknown }).VideoDecoder;
    let seekableEnd = 0;
    const video = makeFakeVideo({
      duration: Number.POSITIVE_INFINITY,
      seekable: { length: 1, start: () => 0, end: () => seekableEnd },
    });
    const { canvas } = makeFakeCanvas(new Blob(['probe-order-jpg'], { type: 'image/jpeg' }));
    let currentTimeValue = 0;
    Object.defineProperty(video, 'currentTime', {
      get: () => currentTimeValue,
      set: (value: number) => {
        if (value >= 1e6) {
          video.seeking = true;
          video.duration = 30;
          seekableEnd = 30;
          currentTimeValue = 30;
          video.readyState = 1;
          queueMicrotask(() => {
            // durationchange arrives while readyState is still 1 (before seeked).
            video.ondurationchange?.();
            setTimeout(() => {
              video.seeking = false;
              video.readyState = 4;
              video.onseeked?.();
            }, 5);
          });
          return;
        }
        currentTimeValue = value;
        queueMicrotask(() => {
          video.seeking = false;
          video.readyState = 4;
          video.onseeked?.();
        });
      },
    });
    video.load.mockImplementation(() => {
      if (!video.src) return;
      queueMicrotask(() => {
        video.readyState = 2;
        video.onloadedmetadata?.();
      });
    });
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') return video as unknown as HTMLElement;
      if (tag === 'canvas') return canvas as unknown as HTMLElement;
      return originalCreateElement(tag);
    }) as typeof document.createElement);

    const file = await captureVideoLastFrame('/motion-api/assets/probe-order/media', 'probe-order.webm', 500);

    expect(await file.text()).toBe('probe-order-jpg');
  });

  it('fails fast into native fallback on mid-prefetch stream errors and HTTP 503 without unhandled rejections', async () => {
    mockState.useRealMediabunny = true;
    const { readFileSync } = await import('node:fs');
    const path = await import('node:path');
    const mp4Bytes = readFileSync(path.resolve(__dirname, '../../../mcp-ui/template-recommendations/assets/product-promo.mp4'));
    // Keep codec probing unresolved so fallback can ONLY happen via immediate fetch-error teardown.
    (globalThis as { VideoDecoder?: unknown }).VideoDecoder = class {
      static isConfigSupported() {
        return new Promise(() => {});
      }
    };

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    const makeFallbackMocks = (label: string) => {
      const video = makeFakeVideo({ duration: 1, seekable: { length: 1, start: () => 0, end: () => 1 } });
      const { canvas } = makeFakeCanvas(new Blob([label], { type: 'image/jpeg' }));
      let currentTimeValue = 0;
      Object.defineProperty(video, 'currentTime', {
        get: () => currentTimeValue,
        set: (value: number) => {
          currentTimeValue = value;
          queueMicrotask(() => {
            video.readyState = 4;
            video.onseeked?.();
          });
        },
      });
      video.load.mockImplementation(() => {
        if (!video.src) return;
        queueMicrotask(() => {
          video.readyState = 1;
          video.onloadedmetadata?.();
        });
      });
      return vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
        if (tag === 'video') return video as unknown as HTMLElement;
        if (tag === 'canvas') return canvas as unknown as HTMLElement;
        return originalCreateElement(tag);
      }) as typeof document.createElement);
    };

    try {
      // Case 1: response body errors mid-prefetch while isConfigSupported is still pending.
      globalThis.fetch = vi.fn(async (_input, init) => {
        const range = new Headers(init?.headers).get('range') ?? 'bytes=0-';
        const pos = Number(range.match(/\d+/)?.[0] ?? 0);
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(mp4Bytes.subarray(pos, Math.min(mp4Bytes.length, pos + 8192))));
            setTimeout(() => {
              try { controller.error(new Error('network interrupted')); } catch { /* already closed */ }
            }, 10);
          },
        });
        return new Response(stream, {
          status: 206,
          headers: { 'Content-Range': `bytes ${pos}-${mp4Bytes.length - 1}/${mp4Bytes.length}` },
        });
      }) as typeof fetch;

      let spy = makeFallbackMocks('stream-err-fallback-jpg');
      const file1 = await captureVideoLastFrame('https://example.test/clip.mp4', 'promo.mp4', 1000);
      expect(await file1.text()).toBe('stream-err-fallback-jpg');
      spy.mockRestore();

      // Case 2: follow-up prefetch range request returns HTTP 503 while isConfigSupported is still pending.
      globalThis.fetch = vi.fn(async (_input, init) => {
        const range = new Headers(init?.headers).get('range') ?? 'bytes=0-';
        const pos = Number(range.match(/\d+/)?.[0] ?? 0);
        if (pos > 0) return new Response('Unavailable', { status: 503 });
        return new Response(new Uint8Array(mp4Bytes.subarray(0, 8192)), {
          status: 206,
          headers: { 'Content-Range': `bytes 0-8191/${mp4Bytes.length}`, 'Content-Length': '8192' },
        });
      }) as typeof fetch;

      spy = makeFallbackMocks('http-503-fallback-jpg');
      const file2 = await captureVideoLastFrame('https://example.test/clip.mp4', 'promo.mp4', 1000);
      expect(await file2.text()).toBe('http-503-fallback-jpg');
      spy.mockRestore();

      await new Promise(resolve => setTimeout(resolve, 60));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('falls back to muted EOF playback for unbounded duration streams when mediabunny cannot decode', async () => {
    (globalThis as { VideoDecoder?: unknown }).VideoDecoder = function VideoDecoder() {};
    mockState.getPrimaryVideoTrack.mockResolvedValueOnce({ canDecode: vi.fn(async () => false) });

    const video = makeFakeVideo({
      duration: Number.POSITIVE_INFINITY,
      seekable: { length: 0, start: () => 0, end: () => 0 },
    });
    const { canvas } = makeFakeCanvas(new Blob(['stream-jpg'], { type: 'image/jpeg' }));
    video.load.mockImplementation(() => {
      if (!video.src) return;
      queueMicrotask(() => {
        video.readyState = 2;
        video.onloadedmetadata?.();
      });
    });
    video.play.mockImplementation(() => {
      queueMicrotask(() => {
        video.ended = true;
        video.onended?.();
      });
      return Promise.resolve();
    });

    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') return video as unknown as HTMLElement;
      if (tag === 'canvas') return canvas as unknown as HTMLElement;
      return originalCreateElement(tag);
    }) as typeof document.createElement);

    const file = await captureVideoLastFrame('/motion-api/assets/stream/media', 'stream.webm');

    expect(mockState.disposeCalls).toBe(1);
    expect(video.defaultMuted).toBe(true);
    expect(video.play).toHaveBeenCalledTimes(1);
    expect(file.name).toBe('stream-last-frame.jpg');
    expect(await file.text()).toBe('stream-jpg');
  });

  it('handles already-ended short clips without waiting for seeked or play()', async () => {
    delete (globalThis as { VideoDecoder?: unknown }).VideoDecoder;
    const video = makeFakeVideo({
      duration: 0.04,
      seekable: { length: 1, start: () => 0, end: () => 0.04 },
    });
    const { canvas } = makeFakeCanvas(new Blob(['short-jpg'], { type: 'image/jpeg' }));
    video.load.mockImplementation(() => {
      if (!video.src) return;
      video.readyState = 4;
      video.ended = true;
    });

    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') return video as unknown as HTMLElement;
      if (tag === 'canvas') return canvas as unknown as HTMLElement;
      return originalCreateElement(tag);
    }) as typeof document.createElement);

    const file = await captureVideoLastFrame('/motion-api/assets/short/media', 'short.mp4');

    expect(video.currentTime).toBe(0);
    expect(video.play).not.toHaveBeenCalled();
    expect(file.name).toBe('short-last-frame.jpg');
    expect(await file.text()).toBe('short-jpg');
  });

  it('aborts stalled real mediabunny reads on unrecognized bytes without leaking unhandled rejections', async () => {
    mockState.useRealMediabunny = true;
    (globalThis as { VideoDecoder?: unknown }).VideoDecoder = function VideoDecoder() {};

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);

    const fetchSignals: AbortSignal[] = [];
    globalThis.fetch = vi.fn(async (_input, init) => {
      if (init?.signal) fetchSignals.push(init.signal);
      // Corrupt/unrecognized bytes -> real mediabunny Input rejects _demuxerPromise with UnsupportedInputFormatError.
      return new Response(new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x00, 0x01, 0x02, 0x03]), {
        status: 200,
        headers: { 'Content-Length': '8' },
      });
    }) as typeof fetch;

    const video = makeFakeVideo({ duration: 1, seekable: { length: 1, start: () => 0, end: () => 1 } });
    const { canvas } = makeFakeCanvas(new Blob(['fallback-jpg'], { type: 'image/jpeg' }));
    let currentTimeValue = 0;
    Object.defineProperty(video, 'currentTime', {
      get: () => currentTimeValue,
      set: (value: number) => {
        currentTimeValue = value;
        queueMicrotask(() => {
          video.readyState = 4;
          video.onseeked?.();
        });
      },
    });
    video.load.mockImplementation(() => {
      if (!video.src) return;
      queueMicrotask(() => {
        video.readyState = 1;
        video.onloadedmetadata?.();
      });
    });

    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') return video as unknown as HTMLElement;
      if (tag === 'canvas') return canvas as unknown as HTMLElement;
      return originalCreateElement(tag);
    }) as typeof document.createElement);

    try {
      const file = await captureVideoLastFrame('/motion-api/assets/corrupt/media', 'corrupt.mp4');
      expect(await file.text()).toBe('fallback-jpg');
      expect(fetchSignals.length).toBeGreaterThan(0);
      expect(fetchSignals.every(s => s.aborted)).toBe(true);
      await new Promise(resolve => setTimeout(resolve, 20));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('aborts and disposes mediabunny on timeout without falling back to native video', async () => {
    vi.useFakeTimers();
    (globalThis as { VideoDecoder?: unknown }).VideoDecoder = function VideoDecoder() {};
    let capturedFetchSignal: AbortSignal | undefined;
    globalThis.fetch = vi.fn((_input, init) => {
      capturedFetchSignal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    }) as typeof fetch;

    mockState.getPrimaryVideoTrack.mockImplementationOnce(() => {
      const { url, options } = mockState.urlSourceCalls[0]!;
      void (options.fetchFn as typeof fetch)(url, { signal: new AbortController().signal });
      return new Promise(() => {});
    });

    const createElementSpy = vi.spyOn(document, 'createElement');
    const pending = captureVideoLastFrame('/motion-api/assets/slow/media', 'slow.mp4', 500);
    const assertion = expect(pending).rejects.toThrow('Timed out while reading the video last frame.');
    await vi.advanceTimersByTimeAsync(500);
    await assertion;

    expect(mockState.disposeCalls).toBe(1);
    expect(capturedFetchSignal?.aborted).toBe(true);
    expect(createElementSpy).not.toHaveBeenCalledWith('video');
  });

  it('enforces timeoutMs even when canvas.toBlob stalls', async () => {
    vi.useFakeTimers();
    (globalThis as { VideoDecoder?: unknown }).VideoDecoder = function VideoDecoder() {};
    const stalledCanvas = {
      width: 128,
      height: 128,
      toBlob: vi.fn(() => {
        // Never invokes callback
      }),
    };
    mockState.getPrimaryVideoTrack.mockResolvedValueOnce({ canDecode: vi.fn(async () => true) });
    mockState.getCanvas.mockResolvedValueOnce({ canvas: stalledCanvas, timestamp: 0.96, duration: 0.04 });

    const pending = captureVideoLastFrame('/motion-api/assets/encode-stall/media', 'stall.mp4', 50);
    const assertion = expect(pending).rejects.toThrow('Timed out while reading the video last frame.');
    await vi.advanceTimersByTimeAsync(50);
    await assertion;
  });

  it('works on browsers without AbortSignal.prototype.throwIfAborted (e.g. Safari 15.3)', async () => {
    delete (globalThis as { VideoDecoder?: unknown }).VideoDecoder;
    const originalThrowIfAborted = AbortSignal.prototype.throwIfAborted;
    Object.defineProperty(AbortSignal.prototype, 'throwIfAborted', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    const video = makeFakeVideo({ duration: 1, seekable: { length: 1, start: () => 0, end: () => 1 } });
    const { canvas } = makeFakeCanvas(new Blob(['safari15-jpg'], { type: 'image/jpeg' }));
    let currentTimeValue = 0;
    Object.defineProperty(video, 'currentTime', {
      get: () => currentTimeValue,
      set: (value: number) => {
        currentTimeValue = value;
        queueMicrotask(() => {
          video.readyState = 4;
          video.onseeked?.();
        });
      },
    });
    video.load.mockImplementation(() => {
      if (!video.src) return;
      queueMicrotask(() => {
        video.readyState = 1;
        video.onloadedmetadata?.();
      });
    });

    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') return video as unknown as HTMLElement;
      if (tag === 'canvas') return canvas as unknown as HTMLElement;
      return originalCreateElement(tag);
    }) as typeof document.createElement);

    try {
      const file = await captureVideoLastFrame('/motion-api/assets/s15/media', 'clip.mp4');
      expect(await file.text()).toBe('safari15-jpg');
    } finally {
      Object.defineProperty(AbortSignal.prototype, 'throwIfAborted', {
        value: originalThrowIfAborted,
        configurable: true,
        writable: true,
      });
    }
  });

  it('aborts and cleans up native video element on timeout', async () => {
    vi.useFakeTimers();
    delete (globalThis as { VideoDecoder?: unknown }).VideoDecoder;
    const video = makeFakeVideo();
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') return video as unknown as HTMLElement;
      return originalCreateElement(tag);
    }) as typeof document.createElement);

    const pending = captureVideoLastFrame('/motion-api/assets/hang/media', 'hang.mp4', 400);
    const assertion = expect(pending).rejects.toThrow('Timed out while reading the video last frame.');
    await vi.advanceTimersByTimeAsync(400);
    await assertion;

    expect(video.pause).toHaveBeenCalledTimes(1);
    expect(video.removeAttribute).toHaveBeenCalledWith('src');
    expect(video.onloadedmetadata).toBeNull();
    expect(video.onprogress).toBeNull();
    expect(video.ondurationchange).toBeNull();
    expect(video.oncanplaythrough).toBeNull();
    expect(video.onseeked).toBeNull();
    expect(video.onended).toBeNull();
    expect(video.onerror).toBeNull();
  });

  it('cleans up video element and surfaces decode error when native playback errors', async () => {
    delete (globalThis as { VideoDecoder?: unknown }).VideoDecoder;
    const video = makeFakeVideo();
    video.load.mockImplementation(() => {
      if (!video.src) return;
      queueMicrotask(() => video.onerror?.());
    });
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') return video as unknown as HTMLElement;
      return originalCreateElement(tag);
    }) as typeof document.createElement);

    await expect(captureVideoLastFrame('/motion-api/assets/bad/media', 'bad.mp4'))
      .rejects.toThrow('Could not decode video for frame extraction.');

    expect(video.pause).toHaveBeenCalledTimes(1);
    expect(video.removeAttribute).toHaveBeenCalledWith('src');
    expect(video.onerror).toBeNull();
  });

  it('rejects when video dimensions are unavailable or JPEG encoding returns null', async () => {
    delete (globalThis as { VideoDecoder?: unknown }).VideoDecoder;
    const zeroDimVideo = makeFakeVideo({ videoWidth: 0, videoHeight: 0 });
    zeroDimVideo.load.mockImplementation(() => {
      if (!zeroDimVideo.src) return;
      zeroDimVideo.readyState = 4;
      zeroDimVideo.ended = true;
    });
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      if (tag === 'video') return zeroDimVideo as unknown as HTMLElement;
      return originalCreateElement(tag);
    }) as typeof document.createElement);

    await expect(captureVideoLastFrame('/motion-api/assets/zero/media', 'zero.mp4'))
      .rejects.toThrow('Video dimensions are unavailable for last-frame capture.');

    vi.restoreAllMocks();
    (globalThis as { VideoDecoder?: unknown }).VideoDecoder = function VideoDecoder() {};
    const { canvas } = makeFakeCanvas(null);
    canvas.width = 64;
    canvas.height = 64;
    mockState.getPrimaryVideoTrack.mockResolvedValueOnce({ canDecode: vi.fn(async () => true) });
    mockState.getCanvas.mockResolvedValueOnce({ canvas, timestamp: 0.96, duration: 0.04 });

    await expect(captureVideoLastFrame('/motion-api/assets/enc/media', 'enc.mp4'))
      .rejects.toThrow('Could not encode the extracted video frame.');
  });
});
