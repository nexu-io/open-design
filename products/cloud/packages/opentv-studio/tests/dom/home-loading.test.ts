import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { LazyBoundary } from '../../web/src/components/common/RouteBoundary';

it('keeps a wrapping embedded subnav above the placeholder until the home route resolves', async () => {
  const container = document.createElement('div');
  container.id = 'root';
  container.innerHTML = '<main class="otv-home-main"><nav class="otv-studio-subnav"></nav><section></section></main>';
  const boot = document.createElement('div');
  boot.className = 'otv-home-boot';
  document.body.append(container, boot);
  document.documentElement.dataset.studioHome = 'guest';
  const nav = container.querySelector('nav')!;
  const root = createRoot(container.querySelector('section')!);
  const disconnect = vi.fn();
  let resize: () => void;
  let bottom = 64;
  vi.spyOn(nav, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 700, bottom));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class {
    constructor(private update: () => void) {}
    observe(element: Element) { if (element === nav) resize = this.update; }
    disconnect = disconnect;
  });
  const loading = Promise.withResolvers<void>();
  let ready = false;
  function Home() {
    if (!ready) throw loading.promise;
    return 'ready';
  }
  try {
    await act(async () => root.render(createElement(LazyBoundary, {
      variant: 'content', resetKey: '/', children: createElement(Home),
    })));
    expect(boot.style.top).toBe('64px');
    bottom = 104;
    resize!();
    expect(boot.style.top).toBe('104px');
    await act(async () => { ready = true; loading.resolve(); });
    expect(container.textContent).toBe('ready');
    expect(boot.style.top).toBe('');
    expect(disconnect).toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    delete document.documentElement.dataset.studioHome;
    container.remove();
    boot.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
