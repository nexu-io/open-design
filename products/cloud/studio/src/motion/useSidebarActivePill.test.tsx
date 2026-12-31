// @vitest-environment jsdom
import { act, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetSidebarActivePillSnapshot, useSidebarActivePill } from './useSidebarActivePill';

function mockRect(el: Element, rect: { top: number; left: number; width: number; height: number }) {
  Object.defineProperty(el, 'getBoundingClientRect', {
    configurable: true,
    value: () => ({
      top: rect.top,
      left: rect.left,
      width: rect.width,
      height: rect.height,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
      x: rect.left,
      y: rect.top,
      toJSON: () => ({}),
    }),
  });
}

function Harness({ initialActive = 'ads' }: { initialActive?: string | null }) {
  const sidebarRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [active, setActive] = useState<string | null>(initialActive);
  const { pillRef, syncOnScroll } = useSidebarActivePill({ sidebarRef, scrollRef, visible: true });

  return (
    <aside ref={sidebarRef} className="om-app-sidebar">
      <div ref={pillRef} className="om-app-sidebar-active-pill" />
      <div className="om-app-sidebar-primary">
        <button
          type="button"
          className="om-app-sidebar-item om-app-sidebar-new-task"
          data-id="create"
          data-active={active === 'create' || undefined}
          onClick={() => setActive('create')}
        >
          Create
        </button>
      </div>
      <div ref={scrollRef} className="om-app-sidebar-scroll" onScroll={syncOnScroll}>
        <button
          type="button"
          className="om-app-sidebar-item"
          data-id="ads"
          data-active={active === 'ads' || undefined}
          onClick={() => setActive('ads')}
        >
          Marketing
        </button>
        <button
          type="button"
          className="om-app-sidebar-item"
          data-id="design"
          data-active={active === 'design' || undefined}
          onClick={() => setActive('design')}
        >
          Design
        </button>
        <button type="button" data-id="clear" onClick={() => setActive(null)}>
          Clear
        </button>
      </div>
    </aside>
  );
}

describe('useSidebarActivePill', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    resetSidebarActivePillSnapshot();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    vi.useRealTimers();
    act(() => root.unmount());
    host.remove();
    resetSidebarActivePillSnapshot();
  });

  it('uses native row background at rest, glides smoothly on click switches, and settles back to native background', async () => {
    vi.useFakeTimers();

    act(() => {
      root.render(<Harness initialActive="ads" />);
    });

    const sidebar = host.querySelector<HTMLElement>('.om-app-sidebar')!;
    const scroll = host.querySelector<HTMLDivElement>('.om-app-sidebar-scroll')!;
    const createBtn = host.querySelector<HTMLButtonElement>('[data-id="create"]')!;
    const adsBtn = host.querySelector<HTMLButtonElement>('[data-id="ads"]')!;
    const designBtn = host.querySelector<HTMLButtonElement>('[data-id="design"]')!;
    const pill = host.querySelector<HTMLDivElement>('.om-app-sidebar-active-pill')!;

    mockRect(sidebar, { top: 0, left: 0, width: 232, height: 800 });
    mockRect(scroll, { top: 96, left: 0, width: 232, height: 600 });
    mockRect(createBtn, { top: 52, left: 8, width: 216, height: 34 });
    mockRect(adsBtn, { top: 180, left: 8, width: 216, height: 34 });
    mockRect(designBtn, { top: 296, left: 8, width: 216, height: 34 });

    // At rest (and during scroll), the floating pill stays hidden so the row renders its native CSS background.
    expect(sidebar.dataset.activePill).toBeUndefined();
    expect(pill.dataset.visible).toBe('false');

    // Pointer interaction captures the live layout rect even when initial jsdom mount had zero rects.
    await act(async () => {
      designBtn.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      designBtn.click();
      await Promise.resolve();
    });

    expect(sidebar.dataset.activePill).toBe('gliding');
    expect(pill.dataset.instant).toBeUndefined();
    expect(pill.dataset.visible).toBe('true');
    expect(pill.style.transform).toBe('translate3d(8.0px, 296.0px, 0)');

    // Once the transform transition finishes, hand off seamlessly back to the row's native CSS background.
    act(() => {
      const ev = new Event('transitionend', { bubbles: true }) as TransitionEvent;
      Object.defineProperty(ev, 'propertyName', { value: 'transform' });
      pill.dispatchEvent(ev);
    });
    expect(sidebar.dataset.activePill).toBeUndefined();
    expect(pill.dataset.visible).toBe('false');
    expect(pill.dataset.instant).toBe('true');

    // Click Create above scroll container: glides smoothly up to primary slot and settles via fallback timer.
    await act(async () => {
      createBtn.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      createBtn.click();
      await Promise.resolve();
    });

    expect(sidebar.dataset.activePill).toBe('gliding');
    expect(pill.dataset.visible).toBe('true');
    expect(pill.style.transform).toBe('translate3d(8.0px, 52.0px, 0)');
    expect(pill.style.clipPath).toBe('');

    act(() => {
      vi.advanceTimersByTime(450);
    });
    expect(sidebar.dataset.activePill).toBeUndefined();
    expect(pill.dataset.visible).toBe('false');

    // Clearing active item keeps pill hidden and removes activePill marker.
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-id="clear"]')!.click();
      await Promise.resolve();
    });

    expect(pill.dataset.visible).toBe('false');
    expect(sidebar.dataset.activePill).toBeUndefined();
  });

  it('keeps scrolling compositor-locked with zero floating pill drift and settles immediately if scrolled mid-glide', async () => {
    act(() => {
      root.render(<Harness initialActive="ads" />);
    });

    const sidebar = host.querySelector<HTMLElement>('.om-app-sidebar')!;
    const scroll = host.querySelector<HTMLDivElement>('.om-app-sidebar-scroll')!;
    const adsBtn = host.querySelector<HTMLButtonElement>('[data-id="ads"]')!;
    const designBtn = host.querySelector<HTMLButtonElement>('[data-id="design"]')!;
    const pill = host.querySelector<HTMLDivElement>('.om-app-sidebar-active-pill')!;

    mockRect(sidebar, { top: 0, left: 0, width: 232, height: 800 });
    mockRect(scroll, { top: 96, left: 0, width: 232, height: 400 });
    mockRect(adsBtn, { top: 180, left: 8, width: 216, height: 34 });
    mockRect(designBtn, { top: 296, left: 8, width: 216, height: 34 });

    // Scrolling at rest never reveals the floating overlay pill.
    act(() => {
      scroll.dispatchEvent(new Event('scroll'));
    });
    expect(pill.dataset.visible).toBe('false');
    expect(sidebar.dataset.activePill).toBeUndefined();

    // Start a glide, then scroll immediately mid-glide -> hands off to native background immediately.
    await act(async () => {
      designBtn.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      designBtn.click();
      await Promise.resolve();
    });
    expect(sidebar.dataset.activePill).toBe('gliding');
    expect(pill.dataset.visible).toBe('true');

    act(() => {
      scroll.scrollTop = 48;
      scroll.dispatchEvent(new Event('scroll'));
    });
    expect(sidebar.dataset.activePill).toBeUndefined();
    expect(pill.dataset.visible).toBe('false');
  });

  it('skips offscreen glide when switching from an active item scrolled outside the scroll viewport', async () => {
    act(() => {
      root.render(<Harness initialActive="ads" />);
    });

    const sidebar = host.querySelector<HTMLElement>('.om-app-sidebar')!;
    const scroll = host.querySelector<HTMLDivElement>('.om-app-sidebar-scroll')!;
    const adsBtn = host.querySelector<HTMLButtonElement>('[data-id="ads"]')!;
    const createBtn = host.querySelector<HTMLButtonElement>('[data-id="create"]')!;
    const pill = host.querySelector<HTMLDivElement>('.om-app-sidebar-active-pill')!;

    mockRect(sidebar, { top: 0, left: 0, width: 232, height: 800 });
    mockRect(scroll, { top: 96, left: 0, width: 232, height: 400 });
    // Previous active item is scrolled completely above the scroll viewport.
    mockRect(adsBtn, { top: 20, left: 8, width: 216, height: 34 });
    mockRect(createBtn, { top: 52, left: 8, width: 216, height: 34 });

    await act(async () => {
      createBtn.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      createBtn.click();
      await Promise.resolve();
    });

    expect(pill.dataset.visible).toBe('false');
    expect(sidebar.dataset.activePill).toBeUndefined();
  });
});
