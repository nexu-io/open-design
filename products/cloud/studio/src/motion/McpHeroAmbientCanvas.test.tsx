// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildMatrixColors, McpHeroAmbientCanvas } from './McpHeroAmbientCanvas';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

describe('McpHeroAmbientCanvas gradient stop resolution', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    Object.defineProperty(host, 'clientWidth', { configurable: true, value: 640 });
    Object.defineProperty(host, 'clientHeight', { configurable: true, value: 360 });
    host.style.setProperty('--motion-mcp-matrix-glyph', '#ffffff');
    host.style.setProperty('--motion-mcp-matrix-pulse', '#007106');
    host.style.setProperty('--motion-mcp-matrix-glow', '#75ff77');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    host.remove();
    vi.restoreAllMocks();
  });

  it('resolves hex and rgb tokens into concrete rgba stops without color-mix expressions', () => {
    const dark = buildMatrixColors('#ffffff', '#007106', '#75ff77');
    expect(dark.pulseStop0).toBe('rgba(0, 113, 6, 0)');
    expect(dark.pulseStopH).toBe('rgba(0, 113, 6, 0.22)');
    expect(dark.pulseStopV).toBe('rgba(0, 113, 6, 0.2)');
    expect(dark.glowStop).toBe('rgba(117, 255, 119, 0.04)');

    const rgb = buildMatrixColors('rgb(18, 19, 22)', 'rgba(16, 185, 129, 0.5)', 'rgb(117, 255, 119)');
    expect(rgb.pulseStop0).toBe('rgba(16, 185, 129, 0)');
    expect(rgb.pulseStopH).toBe('rgba(16, 185, 129, 0.11)');
    expect(rgb.pulseStopV).toBe('rgba(16, 185, 129, 0.1)');
    expect(rgb.glowStop).toBe('rgba(117, 255, 119, 0.04)');

    for (const stop of [dark.pulseStop0, dark.pulseStopH, dark.pulseStopV, dark.glowStop, rgb.pulseStop0, rgb.pulseStopH, rgb.pulseStopV, rgb.glowStop]) {
      expect(stop).not.toContain('color-mix');
    }
  });

  it('never passes color-mix() to CanvasGradient.addColorStop during draws', async () => {
    const addedStops: string[] = [];
    const mockCtx = {
      fillStyle: '#000000',
      strokeStyle: '#000000',
      globalAlpha: 1,
      lineWidth: 1,
      clearRect: vi.fn(),
      setTransform: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      strokeRect: vi.fn(),
      fillRect: vi.fn(),
      createLinearGradient: vi.fn(() => ({
        addColorStop: (_offset: number, color: string) => {
          addedStops.push(color);
        },
      })),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      (() => mockCtx) as unknown as typeof HTMLCanvasElement.prototype.getContext,
    );
    vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1);
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    vi.spyOn(window, 'matchMedia').mockReturnValue({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    } as unknown as MediaQueryList);

    await act(async () => {
      root.render(<McpHeroAmbientCanvas clientId="codex" />);
    });

    expect(addedStops.length).toBeGreaterThan(0);
    for (const stop of addedStops) {
      expect(stop).not.toContain('color-mix');
      expect(stop).toMatch(/^rgba\(/);
    }
  });
});
