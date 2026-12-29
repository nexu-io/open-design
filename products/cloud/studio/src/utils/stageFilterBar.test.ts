// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { stageFilterBar } from './stageFilterBar';

it('reserves space at the header edge even when the toolbar wraps before pinning', () => {
  const stage = document.createElement('div');
  stage.className = 'om-app-stage-body';
  stage.innerHTML = `
    <div class="om-stage-top-right-bar"><div></div></div>
    <div class="om-sa-messages"><div data-pin-on-overlap></div></div>`;
  const header = stage.querySelector<HTMLElement>('.om-stage-top-right-bar')!;
  const scroller = stage.querySelector<HTMLElement>('.om-sa-messages')!;
  const bar = stage.querySelector<HTMLElement>('[data-pin-on-overlap]')!;
  let top = 60;
  header.getBoundingClientRect = () => new DOMRect(0, 0, 640, 48);
  bar.getBoundingClientRect = () => new DOMRect(0, top, 640, bar.hasAttribute('data-stage-pinned') ? 48 : 92);
  scroller.scrollTop = 100;
  const onPinChange = vi.fn();
  const cleanup = stageFilterBar(bar, onPinChange);
  try {
    for (top of [60, 47, 40, 0, 47, 48, 60]) scroller.dispatchEvent(new Event('scroll'));
    expect(onPinChange.mock.calls).toEqual([[true], [false]]);
  } finally {
    cleanup?.();
  }
});

it('keeps split gallery filters out of the single-row stage header even while sticky', () => {
  const stage = document.createElement('div');
  stage.className = 'om-app-stage-body';
  stage.innerHTML = `
    <div class="om-stage-top-right-bar"><div></div></div>
    <div class="om-super-agent">
      <div class="om-sa-messages"><div class="om-sa-showcase-bar"></div></div>
    </div>`;
  const workspace = stage.querySelector('.om-super-agent')!;
  const scroller = stage.querySelector('.om-sa-messages')!;
  const bar = stage.querySelector<HTMLElement>('.om-sa-showcase-bar')!;
  let resize!: () => void;
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback; }
    observe() {}
    disconnect() {}
  });
  scroller.scrollTop = 100;
  const onPinChange = vi.fn();
  const cleanup = stageFilterBar(bar, onPinChange);
  try {
    expect(bar.hasAttribute('data-stage-pinned')).toBe(true);
    workspace.setAttribute('data-viewer-open', '');
    resize();
    expect(bar.hasAttribute('data-stage-filters')).toBe(false);
    expect(bar.hasAttribute('data-stage-pinned')).toBe(false);
    scroller.dispatchEvent(new Event('scroll'));
    expect(bar.hasAttribute('data-stage-pinned')).toBe(false);
    workspace.removeAttribute('data-viewer-open');
    resize();
    scroller.dispatchEvent(new Event('scroll'));
    expect(bar.hasAttribute('data-stage-pinned')).toBe(true);
    expect(onPinChange.mock.calls).toEqual([[true], [false], [true]]);
  } finally {
    cleanup?.();
    vi.unstubAllGlobals();
  }
  expect(onPinChange).toHaveBeenLastCalledWith(false);
});
