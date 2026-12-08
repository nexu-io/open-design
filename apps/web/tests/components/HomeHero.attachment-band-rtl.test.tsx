// @vitest-environment jsdom
//
// The staged-attachment band measures which side has hidden chips. In RTL the
// scroller's scrollLeft runs 0 (right edge) down to -max (left edge), so the
// paging arrow and fade for the left side must show when chips are hidden on
// the left, and the arrow must scroll left.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { AttachmentBand } from '../../src/components/HomeHero';
import { I18nProvider } from '../../src/i18n';

const SCROLL_WIDTH = 1200;
const CLIENT_WIDTH = 400;
const MAX_SCROLL = SCROLL_WIDTH - CLIENT_WIDTH;

let scrollLeftValue = 0;
let directionValue: 'ltr' | 'rtl' = 'ltr';
const scrollByCalls: Array<{ left?: number }> = [];

function renderBand(direction: 'ltr' | 'rtl', scrollLeft: number) {
  directionValue = direction;
  scrollLeftValue = scrollLeft;
  return render(
    <I18nProvider initial={direction === 'rtl' ? 'ar' : 'en'}>
      <AttachmentBand ariaLabel="attachments">
        <span>chip</span>
      </AttachmentBand>
    </I18nProvider>,
  );
}

function pagingArrows() {
  return {
    left: screen.queryByTestId('home-hero-attachments-prev'),
    right: screen.queryByTestId('home-hero-attachments-next'),
  };
}

beforeEach(() => {
  // jsdom has no layout: fake the overflow metrics and a scrollLeft that
  // stores what the component writes.
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
    configurable: true,
    get: () => SCROLL_WIDTH,
  });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => CLIENT_WIDTH,
  });
  Object.defineProperty(HTMLElement.prototype, 'scrollLeft', {
    configurable: true,
    get: () => scrollLeftValue,
    set: (value: number) => {
      scrollLeftValue = value;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'scrollBy', {
    configurable: true,
    value(options: { left?: number }) {
      scrollByCalls.push(options);
    },
  });
  const originalGetComputedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element) => {
    const style = originalGetComputedStyle(el);
    if (!(el instanceof HTMLElement) || !el.classList.contains('home-hero__active')) return style;
    return new Proxy(style, {
      get: (target, prop) => (prop === 'direction' ? directionValue : Reflect.get(target, prop)),
    });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  scrollByCalls.length = 0;
  for (const prop of ['scrollWidth', 'clientWidth', 'scrollLeft', 'scrollBy']) {
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[prop];
  }
});

describe('AttachmentBand paging edges', () => {
  it('RTL at the right-hand start shows only the left arrow, because the hidden chips are on the left', () => {
    renderBand('rtl', 0);

    const arrows = pagingArrows();
    expect(arrows.left).not.toBeNull();
    expect(arrows.right).toBeNull();
  });

  it('RTL at the left-hand end shows only the right arrow', () => {
    renderBand('rtl', -MAX_SCROLL);

    const arrows = pagingArrows();
    expect(arrows.left).toBeNull();
    expect(arrows.right).not.toBeNull();
  });

  it('RTL in the middle shows both arrows', () => {
    renderBand('rtl', -200);

    expect(pagingArrows().left).not.toBeNull();
    expect(pagingArrows().right).not.toBeNull();
  });

  it('RTL left arrow scrolls the row physically left, revealing the hidden chips', () => {
    renderBand('rtl', 0);

    fireEvent.click(screen.getByTestId('home-hero-attachments-prev'));

    expect(scrollByCalls).toEqual([{ left: -320, behavior: 'smooth' }]);
  });

  it('LTR keeps the existing edges: right arrow at the start, left arrow at the end', () => {
    renderBand('ltr', 0);
    expect(pagingArrows().left).toBeNull();
    expect(pagingArrows().right).not.toBeNull();

    cleanup();
    renderBand('ltr', MAX_SCROLL);
    expect(pagingArrows().left).not.toBeNull();
    expect(pagingArrows().right).toBeNull();
  });
});
