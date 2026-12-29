// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AMR_SESSION_SYNC_URL, startAmrSessionSync } from './amrSessionSync';

const syncFrames = () => [...document.querySelectorAll('iframe')].filter(frame => frame.getAttribute('src') === AMR_SESSION_SYNC_URL);

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

it('adds one hidden, non-focusable sync iframe and removes it after it loads', () => {
  startAmrSessionSync();
  startAmrSessionSync();
  const frames = syncFrames();
  expect(frames).toHaveLength(1);
  const [frame] = frames;
  expect(frame.hidden).toBe(true);
  expect(frame.tabIndex).toBe(-1);
  expect(frame.getAttribute('aria-hidden')).toBe('true');
  expect(frame.referrerPolicy).toBe('no-referrer');
  frame.dispatchEvent(new Event('load'));
  expect(syncFrames()).toHaveLength(0);
  // The guard resets so a later sign-in can sync again.
  startAmrSessionSync();
  expect(syncFrames()).toHaveLength(1);
});

it('removes the iframe after the timeout when no load event arrives', () => {
  startAmrSessionSync(document, 5_000);
  expect(syncFrames()).toHaveLength(1);
  vi.advanceTimersByTime(4_999);
  expect(syncFrames()).toHaveLength(1);
  vi.advanceTimersByTime(1);
  expect(syncFrames()).toHaveLength(0);
});

it('ignores DOM failures silently', () => {
  const failing = { body: { appendChild: () => { throw new Error('blocked'); } }, createElement: document.createElement.bind(document) } as unknown as Document;
  expect(() => startAmrSessionSync(failing)).not.toThrow();
  startAmrSessionSync();
  expect(syncFrames()).toHaveLength(1);
});
