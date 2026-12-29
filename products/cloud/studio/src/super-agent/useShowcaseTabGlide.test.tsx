// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useShowcaseTabGlide, type ShowcaseTabGlideState } from '../components/useShowcaseTabGlide';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('useShowcaseTabGlide', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it('positions .om-sa-showcase-tabs unconditionally in CSS before data-glide-ready is set', () => {
    const css = readFileSync(path.resolve(__dirname, './gameComposer.css'), 'utf8');
    expect(css).toMatch(/\.om-sa-showcase-tabs\s*\{[^}]*position:\s*relative;/);
    expect(css).not.toMatch(/\.om-sa-showcase-tabs\[data-glide-ready='true'\]\s*\{[^}]*position:\s*relative;/);
  });

  it('computes track-relative coordinates even when target.offsetParent is not the track', () => {
    let latestPill: ShowcaseTabGlideState | null = null;

    function Harness({ activeKey }: { activeKey: string }) {
      const { trackRef, pill } = useShowcaseTabGlide(activeKey, 'game:all', 'en:all,ad');
      latestPill = pill;
      return (
        <div
          ref={el => {
            trackRef.current = el;
            if (!el) return;
            vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(120, 400, 400, 32));
            Object.defineProperty(el, 'clientLeft', { value: 0, configurable: true });
            Object.defineProperty(el, 'clientTop', { value: 0, configurable: true });
            Object.defineProperty(el, 'scrollLeft', { value: 10, configurable: true });
            Object.defineProperty(el, 'scrollTop', { value: 0, configurable: true });
          }}
          className="om-sa-showcase-tabs"
          data-glide-ready={pill ? 'true' : undefined}
        >
          <button
            type="button"
            className="om-sa-showcase-tab"
            aria-selected={activeKey === 'all'}
            ref={el => {
              if (!el) return;
              // Simulate a stale/non-track offsetParent (e.g. ancestor container) with wrong offsetLeft/offsetTop.
              Object.defineProperty(el, 'offsetParent', { value: document.body, configurable: true });
              Object.defineProperty(el, 'offsetLeft', { value: 196, configurable: true });
              Object.defineProperty(el, 'offsetTop', { value: 404, configurable: true });
              Object.defineProperty(el, 'offsetWidth', { value: 84, configurable: true });
              Object.defineProperty(el, 'offsetHeight', { value: 28, configurable: true });
              vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(new DOMRect(186, 402, 84, 28));
            }}
          >
            All
          </button>
        </div>
      );
    }

    act(() => {
      root.render(<Harness activeKey="all" />);
    });

    // Relative to track: left (186 - 120 + scrollLeft 10) = 76, top (402 - 400) = 2.
    expect(latestPill).toEqual({
      x: 76,
      y: 2,
      width: 84,
      height: 28,
      featured: false,
      instant: true,
    });
  });

  it('uses offsetLeft and offsetTop directly when track is the offsetParent', () => {
    let latestPill: ShowcaseTabGlideState | null = null;

    function Harness({ activeKey }: { activeKey: string }) {
      const { trackRef, pill } = useShowcaseTabGlide(activeKey, 'design:image', 'en:all,poster');
      latestPill = pill;
      return (
        <div
          ref={el => {
            trackRef.current = el;
            const btn = el?.querySelector<HTMLButtonElement>('.om-sa-showcase-tab');
            if (!el || !btn) return;
            Object.defineProperty(btn, 'offsetParent', { value: el, configurable: true });
            Object.defineProperty(btn, 'offsetLeft', { value: 92, configurable: true });
            Object.defineProperty(btn, 'offsetTop', { value: 0, configurable: true });
            Object.defineProperty(btn, 'offsetWidth', { value: 72, configurable: true });
            Object.defineProperty(btn, 'offsetHeight', { value: 30, configurable: true });
          }}
          className="om-sa-showcase-tabs"
          data-glide-ready={pill ? 'true' : undefined}
        >
          <button
            type="button"
            className="om-sa-showcase-tab"
            data-active={activeKey === 'poster' || undefined}
            data-featured="true"
          >
            Poster
          </button>
        </div>
      );
    }

    act(() => {
      root.render(<Harness activeKey="poster" />);
    });

    expect(latestPill).toEqual({
      x: 92,
      y: 0,
      width: 72,
      height: 30,
      featured: true,
      instant: true,
    });
  });
});
