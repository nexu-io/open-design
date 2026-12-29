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
