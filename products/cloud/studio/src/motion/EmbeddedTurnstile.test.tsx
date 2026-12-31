// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let host: HTMLElement;
let root: Root;
const unavailable = vi.fn();
const onTokenChange = vi.fn();
const render = vi.fn((_node: HTMLElement, _options: { callback: (token: string) => void }) => 'widget');
const requested = () => [...document.head.querySelectorAll<HTMLScriptElement>('script[data-src*="turnstile"]')];
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const arrive = (script: HTMLScriptElement) => act(async () => {
  vi.stubGlobal('turnstile', { render, remove: vi.fn() });
  script.onload!(new Event('load'));
});

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.clearAllMocks();
  // Keep the DOM implementation from fetching the real script.
  const append = document.head.append.bind(document.head);
  vi.spyOn(document.head, 'append').mockImplementation(node => {
    const script = node as HTMLScriptElement;
    const src = script.src;
    script.removeAttribute('src');
    append(script);
    script.setAttribute('data-src', src);
  });
  const { EmbeddedTurnstile } = await import('./EmbeddedTurnstile');
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  await act(async () => root.render(<EmbeddedTurnstile siteKey="site" resetKey={0} appearance="always" theme="light"
    onTokenChange={onTokenChange} onUnavailable={unavailable} />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.head.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('requests a stalled script once more and uses the second response', async () => {
  expect(requested()).toHaveLength(1);
  await wait(15_000);
  expect(unavailable).not.toHaveBeenCalled();
  expect(requested()).toHaveLength(2);
  // A repeated URL would join the stalled request instead of starting another one.
  const [first, second] = requested().map(script => script.getAttribute('data-src'));
  expect(second).not.toBe(first);
  await arrive(requested()[1]);
  expect(render).toHaveBeenCalledOnce();
  await act(async () => render.mock.calls[0][1].callback('token'));
  expect(onTokenChange).toHaveBeenLastCalledWith('token');
  await wait(60_000);
  expect(unavailable).not.toHaveBeenCalled();
});

it('accepts the first script when it arrives after its deadline', async () => {
  await wait(20_000);
  await arrive(requested()[0]);
  expect(render).toHaveBeenCalledOnce();
  expect(unavailable).not.toHaveBeenCalled();
});

it('reports a check that stays unavailable after both requests', async () => {
  await wait(29_999);
  expect(unavailable).not.toHaveBeenCalled();
  await wait(1);
  expect(unavailable).toHaveBeenCalledOnce();
  expect(render).not.toHaveBeenCalled();
});

it('retries a dropped script at once and reports a second failure without waiting', async () => {
  await act(async () => { requested()[0].onerror!(new Event('error')); });
  expect(requested()).toHaveLength(1);
  expect(unavailable).not.toHaveBeenCalled();
  await act(async () => { requested()[0].onerror!(new Event('error')); });
  expect(unavailable).toHaveBeenCalledOnce();
  expect(requested()).toHaveLength(0);
});

it('keeps waiting for the second script when the late first one is empty', async () => {
  await wait(15_000);
  await act(async () => { requested()[0].onload!(new Event('load')); });
  expect(unavailable).not.toHaveBeenCalled();
  await arrive(requested()[1]);
  expect(render).toHaveBeenCalledOnce();
  expect(unavailable).not.toHaveBeenCalled();
});

it('leaves no listener behind after both requests fail', async () => {
  const ready = 'motion:turnstile-ready';
  const removed = vi.spyOn(window, 'removeEventListener');
  await wait(30_000);
  expect(unavailable).toHaveBeenCalledOnce();
  expect(removed.mock.calls.filter(([type]) => type === ready)).toHaveLength(2);
});
