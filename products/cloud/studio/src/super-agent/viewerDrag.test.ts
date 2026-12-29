// @vitest-environment happy-dom
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { startViewerDrag } from './viewerDrag';

afterEach(() => vi.restoreAllMocks());

it.each(['pointercancel', 'lostpointercapture', 'blur', 'unmount'])('cleans up pending touch moves on %s', reason => {
  const request = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(123);
  const cancel = vi.spyOn(window, 'cancelAnimationFrame');
  const divider = document.createElement('div');
  document.body.append(divider);
  onTestFinished(() => divider.remove());
  const pane = document.createElement('div');
  const commit = vi.fn();
  const dispose = startViewerDrag(divider, pane, 1, true, y => 500 - y, commit);
  const move = () => divider.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, pointerType: 'touch', clientY: 200 }));
  move();
  divider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 2 }));
  expect(commit).not.toHaveBeenCalled();
  if (reason === 'unmount') dispose();
  else if (reason === 'blur') divider.dispatchEvent(new Event('blur', { bubbles: true }));
  else divider.dispatchEvent(new PointerEvent(reason, { bubbles: true, pointerId: 1 }));
  move();
  divider.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
  expect(request).toHaveBeenCalledOnce();
  expect(cancel).toHaveBeenCalledWith(123);
  if (reason === 'unmount') {
    expect(commit).not.toHaveBeenCalled();
    expect(pane.style.flexBasis).toBe('');
  } else {
    expect(commit).toHaveBeenCalledExactlyOnceWith(300);
    expect(pane.style.flexBasis).toBe('300px');
  }
});

it.each([false, true])('restores the pane and separator after an interrupted painted drag (horizontal=%s)', horizontal => {
  const request = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(123);
  const divider = document.body.appendChild(document.createElement('div'));
  onTestFinished(() => divider.remove());
  const pane = document.createElement('div');
  pane.style.width = horizontal ? '100%' : '600px';
  pane.style.flexBasis = '600px';
  if (!horizontal) divider.setAttribute('aria-valuenow', '600');
  const commit = vi.fn();
  const start = () => startViewerDrag(divider, pane, 1, horizontal, delta => 600 - delta, commit);
  const pointer = (type: string, delta: number) => divider.dispatchEvent(new PointerEvent(type, {
    bubbles: true, pointerId: 1, clientX: delta, clientY: delta,
  }));
  const dispose = start();
  pointer('pointermove', 80);
  request.mock.calls[0][0](0);
  expect(pane.style.flexBasis).toBe('520px');
  expect(divider.getAttribute('aria-valuenow')).toBe('520');
  pointer('pointermove', 90);
  dispose();
  expect(commit).not.toHaveBeenCalled();
  expect(pane.style.width).toBe(horizontal ? '100%' : '600px');
  expect(pane.style.flexBasis).toBe('600px');
  expect(divider.getAttribute('aria-valuenow')).toBe(horizontal ? null : '600');
  const cleanup = start();
  pointer('pointermove', 1);
  pointer('pointerup', 1);
  cleanup();
  expect(commit).toHaveBeenCalledExactlyOnceWith(599);
  expect(pane.style.flexBasis).toBe('599px');
  expect(divider.getAttribute('aria-valuenow')).toBe('599');
});
