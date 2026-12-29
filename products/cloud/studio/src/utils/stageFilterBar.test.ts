// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { stageFilterBar } from './stageFilterBar';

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
  const cleanup = stageFilterBar(bar);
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
    expect(bar.hasAttribute('data-stage-pinned')).toBe(true);
  } finally {
    cleanup?.();
    vi.unstubAllGlobals();
  }
});
