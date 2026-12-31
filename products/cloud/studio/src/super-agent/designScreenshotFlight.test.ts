// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { playDesignScreenshotFlight, queueDesignScreenshotFlight } from './designScreenshotFlight';

const shot = {
  projectId: 'demo', filePath: 'index.html', title: 'Preview', revision: '1',
  viewport: { width: 640, height: 480 }, origin: { x: 460, y: 80, width: 480, height: 360 },
  dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
};
const flight = () => document.querySelector<HTMLElement>('.om-sa-screenshot-flight');

function setup(reduced = false) {
  const chip = document.body.appendChild(document.createElement('span'));
  const thumb = chip.appendChild(document.createElement('img'));
  thumb.className = 'om-sa-attachment-thumb';
  thumb.getBoundingClientRect = () => new DOMRect(20, 150, 18, 18);
  const cancel = vi.fn();
  chip.animate = vi.fn(() => ({ cancel }) as unknown as Animation);
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: reduced } as MediaQueryList);
  let next: FrameRequestCallback;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => { next = callback; return 1; });
  const item: SuperAgentResourceAttachment = { id: 'shot', kind: 'browser-annotation', title: shot.title };
  queueDesignScreenshotFlight(item, shot);
  return { item, chip, thumb, cancel, step: (time: number) => next(time) };
}

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it('flies the captured pixels once, only to the matching new attachment, and follows tray reflow', () => {
  const { item, chip, thumb, step } = setup();
  playDesignScreenshotFlight({ ...item }, chip);
  expect(flight()).toBeNull();
  playDesignScreenshotFlight(item, chip);
  playDesignScreenshotFlight(item, chip);
  expect(chip.animate).toHaveBeenCalledTimes(1);
  expect(flight()?.style.left).toBe('460px');
  expect(flight()?.style.width).toBe('480px');
  expect(flight()?.querySelector('img')?.src).toBe(shot.dataUrl);
  const now = performance.now();
  step(now + 270);
  const beforeWrap = flight()?.style.transform;
  thumb.getBoundingClientRect = () => new DOMRect(40, 120, 18, 18);
  step(now + 270);
  expect(flight()?.style.transform).not.toEqual(beforeWrap);
  step(now + 600);
  expect(flight()).toBeNull();
  expect(item).not.toHaveProperty('origin');
});

it('leaves the attachment visible with reduced motion', () => {
  const { item, chip } = setup(true);
  playDesignScreenshotFlight(item, chip);
  expect(flight()).toBeNull();
  expect(chip.animate).not.toHaveBeenCalled();
});

it('cleans up the floating copy if the chip disappears during flight', () => {
  const { item, chip, cancel, step } = setup();
  playDesignScreenshotFlight(item, chip);
  chip.remove();
  step(performance.now() + 50);
  expect(flight()).toBeNull();
  expect(cancel).toHaveBeenCalledOnce();
});
