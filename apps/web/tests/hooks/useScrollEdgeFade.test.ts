// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { syncScrollEdgeFadeAttributes } from '../../src/hooks/useScrollEdgeFade';

function makeScrollElement(metrics: {
  scrollTop?: number;
  scrollHeight?: number;
  clientHeight?: number;
  scrollLeft?: number;
  scrollWidth?: number;
  clientWidth?: number;
}): HTMLElement {
  const el = document.createElement('div');
  Object.defineProperties(el, {
    scrollTop: { value: metrics.scrollTop ?? 0, configurable: true },
    scrollHeight: { value: metrics.scrollHeight ?? 100, configurable: true },
    clientHeight: { value: metrics.clientHeight ?? 100, configurable: true },
    scrollLeft: { value: metrics.scrollLeft ?? 0, configurable: true },
    scrollWidth: { value: metrics.scrollWidth ?? 100, configurable: true },
    clientWidth: { value: metrics.clientWidth ?? 100, configurable: true },
  });
  return el;
}

describe('syncScrollEdgeFadeAttributes', () => {
  it('sets neither fade attribute when content fits without overflow', () => {
    const el = makeScrollElement({ scrollTop: 0, scrollHeight: 200, clientHeight: 200 });
    syncScrollEdgeFadeAttributes(el, 'y');
    expect(el.dataset.fadeStart).toBeUndefined();
    expect(el.dataset.fadeEnd).toBeUndefined();
  });

  it('sets only fadeEnd at the top, both in the middle, and only fadeStart at the bottom (vertical)', () => {
    const atTop = makeScrollElement({ scrollTop: 0, scrollHeight: 400, clientHeight: 200 });
    syncScrollEdgeFadeAttributes(atTop, 'y');
    expect(atTop.dataset.fadeStart).toBeUndefined();
    expect(atTop.dataset.fadeEnd).toBe('true');

    const inMiddle = makeScrollElement({ scrollTop: 80, scrollHeight: 400, clientHeight: 200 });
    syncScrollEdgeFadeAttributes(inMiddle, 'y');
    expect(inMiddle.dataset.fadeStart).toBe('true');
    expect(inMiddle.dataset.fadeEnd).toBe('true');

    const atBottom = makeScrollElement({ scrollTop: 200, scrollHeight: 400, clientHeight: 200 });
    syncScrollEdgeFadeAttributes(atBottom, 'y');
    expect(atBottom.dataset.fadeStart).toBe('true');
    expect(atBottom.dataset.fadeEnd).toBeUndefined();
  });

  it('supports horizontal scrollports (axis = "x")', () => {
    const el = makeScrollElement({ scrollLeft: 40, scrollWidth: 600, clientWidth: 300 });
    syncScrollEdgeFadeAttributes(el, 'x');
    expect(el.dataset.fadeStart).toBe('true');
    expect(el.dataset.fadeEnd).toBe('true');

    const atRight = makeScrollElement({ scrollLeft: 300, scrollWidth: 600, clientWidth: 300 });
    syncScrollEdgeFadeAttributes(atRight, 'x');
    expect(atRight.dataset.fadeStart).toBe('true');
    expect(atRight.dataset.fadeEnd).toBeUndefined();
  });
});
