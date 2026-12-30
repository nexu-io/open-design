// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountOpenDesignLoading } from './openDesignLoading';

function stubWebGLCanvas(canvas: HTMLCanvasElement) {
  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    BLEND: 0x0be2,
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    COLOR_BUFFER_BIT: 0x4000,
    TRIANGLES: 0x0004,
    createProgram: () => ({}),
    createBuffer: () => ({}),
    createTexture: () => ({}),
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: vi.fn(),
    getShaderParameter: () => true,
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    useProgram: () => {},
    bindBuffer: () => {},
    bufferData: () => {},
    getAttribLocation: () => 0,
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    enable: () => {},
    blendFunc: () => {},
    getUniformLocation: () => ({}),
    activeTexture: () => {},
    bindTexture: () => {},
    uniform1i: () => {},
    uniform1f: () => {},
    uniform2f: () => {},
    uniform3f: () => {},
    uniform2fv: () => {},
    uniform1fv: () => {},
    viewport: () => {},
    pixelStorei: () => {},
    texImage2D: () => {},
    texParameteri: () => {},
    clearColor: () => {},
    clear: () => {},
    drawArrays: () => {},
    isContextLost: () => false,
    deleteShader: () => {},
    deleteProgram: () => {},
    deleteBuffer: () => {},
    deleteTexture: () => {},
  };
  const ctx2d = { clearRect: () => {}, drawImage: () => {} };
  vi.spyOn(canvas, 'getContext').mockImplementation((type: string) => (type === 'webgl' ? (gl as unknown as WebGLRenderingContext) : (ctx2d as unknown as CanvasRenderingContext2D)) as never);
  return gl;
}

describe('mountPixelScanMark idle rAF guard', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  });

  it('compiles each shader once when an already complete wordmark fires load after mount', () => {
    vi.stubGlobal('navigator', { platform: 'MacIntel' });
    const gl = stubWebGLCanvas(HTMLCanvasElement.prototype);
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    vi.spyOn(window, 'matchMedia').mockReturnValue(motion);
    const host = document.createElement('div');
    const image = document.createElement('img');
    Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: 1705 } });
    host.append(image);

    const cleanup = mountOpenDesignLoading(host);
    try {
      const canvas = host.querySelector('canvas')!;
      const webglCalls = () => vi.mocked(canvas.getContext).mock.calls.filter(([type]) => type === 'webgl');
      expect(webglCalls()).toHaveLength(1);
      image.dispatchEvent(new Event('load'));
      expect(webglCalls()).toHaveLength(1);
      expect(gl.compileShader).toHaveBeenCalledTimes(2);

      canvas.dispatchEvent(new Event('webglcontextlost'));
      canvas.dispatchEvent(new Event('webglcontextrestored'));
      expect(webglCalls()).toHaveLength(2);
      const matches = vi.spyOn(motion, 'matches', 'get').mockReturnValue(true);
      motion.dispatchEvent(new Event('change'));
      expect(webglCalls()).toHaveLength(2);
      matches.mockReturnValue(false);
      motion.dispatchEvent(new Event('change'));
      expect(webglCalls()).toHaveLength(3);
    } finally {
      cleanup();
    }
  });

  it('does not schedule idle requestAnimationFrame loops while host is hidden (0x0) and pauses when document becomes hidden', () => {
    vi.stubGlobal('navigator', { platform: 'Linux x86_64' });
    const origCreateElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string, options?: ElementCreationOptions) => {
      const el = origCreateElement(tag, options);
      if (tag === 'canvas') stubWebGLCanvas(el as HTMLCanvasElement);
      if (tag === 'img') {
        Object.defineProperty(el, 'complete', { configurable: true, value: true });
        Object.defineProperty(el, 'naturalWidth', { configurable: true, value: 120 });
        Object.defineProperty(el, 'naturalHeight', { configurable: true, value: 32 });
      }
      return el;
    }) as typeof document.createElement);

    const resizeCallbacks: Array<() => void> = [];
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) { resizeCallbacks.push(cb); }
      observe() {}
      disconnect() {}
    });

    const frames: FrameRequestCallback[] = [];
    let nextId = 1;
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(cb => {
      frames.push(cb);
      return nextId++;
    });
    const cancelSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});

    const host = document.createElement('div');
    document.body.append(host);
    let box = { width: 0, height: 0 };
    vi.spyOn(host, 'getBoundingClientRect').mockImplementation(() => ({
      width: box.width,
      height: box.height,
      top: 0,
      left: 0,
      right: box.width,
      bottom: box.height,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }));

    const cleanup = mountOpenDesignLoading(host);
    // Hidden / 0x0 host must not schedule any rAF loop.
    expect(rafSpy).not.toHaveBeenCalled();

    // Becoming visible schedules rAF without re-reading layout on every frame.
    box = { width: 120, height: 32 };
    resizeCallbacks.forEach(cb => cb());
    expect(rafSpy).toHaveBeenCalledTimes(1);

    const rectCallsBeforeFrame = (host.getBoundingClientRect as ReturnType<typeof vi.fn>).mock.calls.length;
    frames.shift()?.(16);
    expect((host.getBoundingClientRect as ReturnType<typeof vi.fn>).mock.calls.length).toBe(rectCallsBeforeFrame);
    expect(rafSpy).toHaveBeenCalledTimes(2);

    // Tab hidden pauses the loop cleanly.
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(cancelSpy).toHaveBeenCalled();

    cleanup();
    host.remove();
  });
});
