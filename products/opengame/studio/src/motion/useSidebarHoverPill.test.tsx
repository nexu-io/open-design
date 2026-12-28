// @vitest-environment jsdom
import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSidebarHoverPill } from './useSidebarHoverPill';

function mockRect(el: Element, rect: { left: number; top: number; width: number; height: number }) {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    x: rect.left,
    y: rect.top,
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    toJSON: () => ({}),
  });
}

function setMatchMedia({ reducedMotion = false, hoverNone = false } = {}) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn((query: string) => ({
      matches:
        (query.includes('prefers-reduced-motion') && reducedMotion)
        || (query.includes('hover: none') && hoverNone),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function dispatchPointer(el: Element, type: string, init: { clientX?: number; clientY?: number; pointerType?: string } = {}) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 40,
    clientY: init.clientY ?? 80,
  });
  Object.defineProperty(event, 'pointerType', { value: init.pointerType ?? 'mouse' });
  el.dispatchEvent(event);
}

function TestSidebar({ visible = true }: { visible?: boolean }) {
  const sidebarRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const hoverPill = useSidebarHoverPill({ sidebarRef, scrollRef, visible });

  return (
    <aside
      ref={sidebarRef}
      className="om-app-sidebar"
      onPointerMove={hoverPill.handlePointerMove}
      onPointerLeave={hoverPill.handlePointerLeave}
      onClick={hoverPill.handleClick}
    >
      <div ref={hoverPill.pillRef} className="om-app-sidebar-hover-pill" />
      <div className="om-app-sidebar-head">Header</div>
      <div className="om-app-sidebar-primary">
        <button type="button" className="om-app-sidebar-item om-app-sidebar-new-task">Create</button>
      </div>
      <div ref={scrollRef} className="om-app-sidebar-scroll" onScroll={hoverPill.syncOnScroll}>
        <nav className="om-app-sidebar-nav">
          <button type="button" className="om-app-sidebar-item" data-testid="row-explore">Explore</button>
          <h2 className="om-app-sidebar-section-title">Studios</h2>
          <button type="button" className="om-app-sidebar-item" data-testid="row-design" data-active="true">Design</button>
          <button type="button" className="om-app-sidebar-item" data-testid="row-motion">Motion</button>
          <a href="https://example.com" className="om-app-sidebar-item om-app-sidebar-external" data-testid="row-external">Nano</a>
        </nav>
      </div>
      <div className="om-app-sidebar-foot">Footer</div>
    </aside>
  );
}

describe('useSidebarHoverPill', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    setMatchMedia();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
  });

  function mount(visible = true) {
    act(() => root.render(<TestSidebar visible={visible} />));
    const sidebar = host.querySelector<HTMLElement>('.om-app-sidebar')!;
    const scroll = host.querySelector<HTMLDivElement>('.om-app-sidebar-scroll')!;
    const pill = host.querySelector<HTMLDivElement>('.om-app-sidebar-hover-pill')!;
    const createBtn = host.querySelector<HTMLElement>('.om-app-sidebar-new-task')!;
    const exploreBtn = host.querySelector<HTMLElement>('[data-testid="row-explore"]')!;
    const sectionTitle = host.querySelector<HTMLElement>('.om-app-sidebar-section-title')!;
    const designBtn = host.querySelector<HTMLElement>('[data-testid="row-design"]')!;
    const motionBtn = host.querySelector<HTMLElement>('[data-testid="row-motion"]')!;
    const externalLink = host.querySelector<HTMLElement>('[data-testid="row-external"]')!;
    const head = host.querySelector<HTMLElement>('.om-app-sidebar-head')!;

    mockRect(sidebar, { left: 0, top: 0, width: 232, height: 600 });
    mockRect(scroll, { left: 0, top: 90, width: 232, height: 450 });
    mockRect(createBtn, { left: 8, top: 50, width: 216, height: 36 });
    mockRect(exploreBtn, { left: 8, top: 96, width: 216, height: 36 });
    mockRect(sectionTitle, { left: 8, top: 138, width: 216, height: 24 });
    mockRect(designBtn, { left: 8, top: 168, width: 216, height: 36 });
    mockRect(motionBtn, { left: 8, top: 208, width: 216, height: 36 });
    mockRect(externalLink, { left: 8, top: 248, width: 216, height: 36 });
    mockRect(head, { left: 0, top: 0, width: 232, height: 44 });

    return { sidebar, scroll, pill, createBtn, exploreBtn, sectionTitle, designBtn, motionBtn, externalLink, head };
  }

  it('positions and glides the pill across primary and scroll rows, softening over the active row', () => {
    const { sidebar, pill, createBtn, exploreBtn, sectionTitle, designBtn, motionBtn } = mount();

    act(() => dispatchPointer(createBtn, 'pointermove', { clientX: 40, clientY: 68 }));
    expect(pill.dataset.visible).toBe('true');
    expect(pill.dataset.instant).toBeUndefined();
    expect(pill.dataset.onActive).toBe('false');
    expect(pill.style.transform).toBe('translate3d(8px, 50px, 0)');
    expect(pill.style.width).toBe('216px');
    expect(pill.style.height).toBe('36px');
    expect(sidebar.dataset.hoverPill).toBe('true');

    // Moving across the primary -> scroll boundary glides smoothly
    act(() => dispatchPointer(exploreBtn, 'pointermove', { clientX: 40, clientY: 112 }));
    expect(pill.style.transform).toBe('translate3d(8px, 96px, 0)');
    expect(pill.dataset.visible).toBe('true');

    // Crossing a section title keeps the pill calmly resting without flickering off
    act(() => dispatchPointer(sectionTitle, 'pointermove', { clientX: 40, clientY: 148 }));
    expect(pill.dataset.visible).toBe('true');
    expect(pill.style.transform).toBe('translate3d(8px, 96px, 0)');

    // Moving onto the active row tracks its coordinates while softening opacity to avoid double-stacking
    act(() => dispatchPointer(designBtn, 'pointermove', { clientX: 40, clientY: 184 }));
    expect(pill.style.transform).toBe('translate3d(8px, 168px, 0)');
    expect(pill.dataset.onActive).toBe('true');
    expect(pill.dataset.visible).toBe('true');

    // Leaving the active row glides directly from the active row to the next row
    act(() => dispatchPointer(motionBtn, 'pointermove', { clientX: 40, clientY: 224 }));
    expect(pill.style.transform).toBe('translate3d(8px, 208px, 0)');
    expect(pill.dataset.onActive).toBe('false');
    expect(pill.dataset.visible).toBe('true');
  });

  it('hides cleanly when entering excluded zones, external links, or leaving the sidebar', () => {
    const { sidebar, pill, exploreBtn, externalLink, head } = mount();

    act(() => dispatchPointer(exploreBtn, 'pointermove', { clientX: 40, clientY: 112 }));
    expect(pill.dataset.visible).toBe('true');

    act(() => dispatchPointer(externalLink, 'pointermove', { clientX: 40, clientY: 260 }));
    expect(pill.dataset.visible).toBe('false');
    expect(sidebar.dataset.hoverPill).toBeUndefined();

    act(() => dispatchPointer(exploreBtn, 'pointermove', { clientX: 40, clientY: 112 }));
    expect(pill.dataset.visible).toBe('true');

    act(() => dispatchPointer(head, 'pointermove', { clientX: 40, clientY: 20 }));
    expect(pill.dataset.visible).toBe('false');

    act(() => dispatchPointer(exploreBtn, 'pointermove', { clientX: 40, clientY: 112 }));
    act(() => dispatchPointer(sidebar, 'pointerout'));
    act(() => sidebar.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: null })));
    // Direct React onPointerLeave
    act(() => {
      const ev = new MouseEvent('pointerleave', { bubbles: false });
      sidebar.dispatchEvent(ev);
    });
  });

  it('ignores touch pointers and respects prefers-reduced-motion', () => {
    const { pill, exploreBtn } = mount();

    act(() => dispatchPointer(exploreBtn, 'pointermove', { pointerType: 'touch' }));
    expect(pill.dataset.visible).toBeUndefined();

    setMatchMedia({ reducedMotion: true });
    act(() => dispatchPointer(exploreBtn, 'pointermove', { pointerType: 'mouse' }));
    expect(pill.dataset.visible).toBeUndefined();
  });

  it('syncs pill position when scrolling the sidebar under a stationary pointer', () => {
    const { scroll, pill, exploreBtn, motionBtn } = mount();

    act(() => dispatchPointer(exploreBtn, 'pointermove', { clientX: 40, clientY: 112 }));
    expect(pill.style.transform).toBe('translate3d(8px, 96px, 0)');

    // Simulate scroll moving motionBtn under the stationary cursor
    document.elementFromPoint = vi.fn(() => motionBtn);
    mockRect(motionBtn, { left: 8, top: 100, width: 216, height: 36 });

    act(() => {
      scroll.dispatchEvent(new Event('scroll', { bubbles: false }));
    });
    expect(pill.style.transform).toBe('translate3d(8px, 100px, 0)');
    expect(pill.dataset.visible).toBe('true');
  });
});
