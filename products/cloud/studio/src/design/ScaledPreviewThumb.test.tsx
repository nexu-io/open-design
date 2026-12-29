// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { SCROLL_SETTLE_MS } from '../utils/scrollActivity';
import { ScaledPreviewThumb } from './ScaledPreviewThumb';

it('rechecks queued cards at scroll settle without replacing visible ready iframes', async () => {
  // Hold all intersection reports at "in view" to simulate delayed exit notifications.
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  vi.useFakeTimers();
  const scroller = document.createElement('div');
  scroller.style.overflowY = 'auto';
  document.body.append(scroller);
  const root = createRoot(scroller);
  try {
    await act(async () => {
      root.render(Array.from({ length: 17 }, (_, index) =>
        <ScaledPreviewThumb key={index} src="about:blank" title={String(index)} brandedFallback />,
      ));
    });
    const cards = Array.from(scroller.querySelectorAll<HTMLElement>('.om-design-card-thumb'));
    const frames = () => scroller.querySelectorAll('iframe');
    const first = cards[0].querySelector('iframe')!;
    scroller.getBoundingClientRect = () => new DOMRect(0, 100, 600, 500);
    for (const card of cards) card.getBoundingClientRect = () => new DOMRect(10, 200, 100, 100);
    expect(frames()).toHaveLength(16);
    expect(cards[16].querySelector('.om-cover-placeholder')).toBeTruthy();
    await act(async () => {
      first.dispatchEvent(new Event('load'));
      cards[16].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    expect(cards[0].dataset.loaded).toBe('true');
    expect(cards[0].querySelector('iframe')).toBe(first);

    await act(async () => {
      scroller.dispatchEvent(new Event('scroll'));
      // The first card still has one visible pixel. The second is below the scroller.
      cards[0].getBoundingClientRect = () => new DOMRect(10, 1, 100, 100);
      cards[1].getBoundingClientRect = () => new DOMRect(10, 650, 100, 100);
      vi.advanceTimersByTime(SCROLL_SETTLE_MS - 1);
    });
    expect(cards[1].querySelector('iframe')).toBeTruthy();
    expect(cards[16].querySelector('iframe')).toBeNull();
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(frames()).toHaveLength(16);
    expect(cards[1].querySelector('iframe')).toBeNull();
    expect(cards[16].querySelector('iframe')).toBeTruthy();
    expect(cards[0].querySelector('iframe')).toBe(first);
    expect(cards[0].dataset.loaded).toBe('true');
  } finally {
    act(() => root.unmount());
    scroller.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('reuses slots on hover and settled scroll without IntersectionObserver', async () => {
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.useFakeTimers();
  const scroller = document.createElement('div');
  scroller.style.overflowY = 'auto';
  document.body.append(scroller);
  const root = createRoot(scroller);
  try {
    await act(async () => {
      root.render(Array.from({ length: 18 }, (_, index) =>
        <ScaledPreviewThumb key={index} src="about:blank" title={String(index)} brandedFallback />,
      ));
    });
    const cards = Array.from(scroller.querySelectorAll<HTMLElement>('.om-design-card-thumb'));
    const frame = (index: number) => cards[index].querySelector('iframe');
    // All cards remain inside the window. Only the nested scroller clips them.
    scroller.getBoundingClientRect = () => new DOMRect(0, 100, 600, 300);
    for (const card of cards) card.getBoundingClientRect = () => new DOMRect(10, 200, 100, 100);
    const first = frame(0);
    expect(scroller.querySelectorAll('iframe')).toHaveLength(16);
    expect(frame(16)).toBeNull();
    expect(frame(17)).toBeNull();

    cards[1].getBoundingClientRect = () => new DOMRect(10, 450, 100, 100);
    await act(async () => {
      cards[17].dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    expect(frame(17)).toBeTruthy();
    expect(frame(1)).toBeNull();
    expect(frame(0)).toBe(first);
    expect(scroller.querySelectorAll('iframe')).toHaveLength(16);

    await act(async () => {
      scroller.dispatchEvent(new Event('scroll'));
      cards[2].getBoundingClientRect = () => new DOMRect(10, 0, 100, 70);
      vi.advanceTimersByTime(SCROLL_SETTLE_MS - 1);
    });
    expect(frame(16)).toBeNull();
    await act(async () => { vi.advanceTimersByTime(500); });
    expect(frame(16)).toBeTruthy();
    expect(frame(2)).toBeNull();
    expect(frame(0)).toBe(first);
    expect(scroller.querySelectorAll('iframe')).toHaveLength(16);
  } finally {
    act(() => root.unmount());
    scroller.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
