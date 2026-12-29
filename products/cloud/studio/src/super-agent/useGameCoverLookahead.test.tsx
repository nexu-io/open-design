// @vitest-environment happy-dom
import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useGameCoverLookahead } from './useGameCoverLookahead';

function Gallery({ covers }: { covers: string[] }) {
  const section = useRef<HTMLElement>(null);
  const register = useGameCoverLookahead(section, true);
  return <section ref={section}>
    {covers.map(src => <img key={src} src={src} ref={register} alt="" loading="lazy" />)}
  </section>;
}

it('observes pending covers across appends, pane resizes and filter replacements', async () => {
  const observers: CoverObserver[] = [];
  class CoverObserver {
    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
    constructor(readonly notify: IntersectionObserverCallback, readonly options: IntersectionObserverInit) {
      observers.push(this);
    }
    intersect(target: Element, isIntersecting = true) {
      this.notify([{ target, isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
  }
  let reportResize!: () => void;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('IntersectionObserver', CoverObserver);
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { reportResize = callback; }
    observe = vi.fn();
    disconnect = vi.fn();
  });
  const host = document.createElement('div');
  host.className = 'om-sa-messages';
  let height = 600;
  Object.defineProperty(host, 'clientHeight', { get: () => height });
  const root = createRoot(host);
  const render = (covers: string[]) => act(async () => root.render(<Gallery covers={covers} />));
  try {
    await render(['one', 'two']);
    const [near, far] = host.querySelectorAll('img');
    const [initial] = observers;
    expect(initial.options).toEqual({ root: host, rootMargin: '0px 0px' });
    initial.intersect(near);
    initial.intersect(far, false);
    expect(near.loading).toBe('eager');
    expect(initial.unobserve).toHaveBeenCalledWith(near);
    expect(far.getAttribute('loading')).toBe('lazy');

    await render(['one', 'two', 'three']);
    const appended = host.querySelectorAll('img')[2];
    expect(host.querySelector('img')).toBe(near);
    expect(observers).toHaveLength(1);
    expect(initial.observe.mock.calls).toEqual([[near], [far], [appended]]);

    host.dispatchEvent(new Event('wheel'));
    const lookahead = observers[1];
    expect(lookahead.options).toEqual({ root: host, rootMargin: '600px 0px' });
    expect(lookahead.observe.mock.calls).toEqual([[far], [appended]]);
    height = 400;
    reportResize();
    const resized = observers[2];
    expect(initial.disconnect).toHaveBeenCalledOnce();
    expect(resized.options).toEqual({ root: host, rootMargin: '400px 0px' });
    expect(resized.observe.mock.calls).toEqual([[far], [appended]]);
    initial.intersect(far);
    expect(far.loading).not.toBe('eager');

    await render(['four']);
    expect(resized.unobserve).toHaveBeenCalledWith(far);
    resized.intersect(far);
    expect(far.loading).not.toBe('eager');
    const replacement = host.querySelector('img')!;
    expect(resized.observe).toHaveBeenCalledWith(replacement);
    resized.intersect(replacement);
    expect(replacement.loading).toBe('eager');
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
  expect(observers.at(-1)?.disconnect).toHaveBeenCalledOnce();
});
