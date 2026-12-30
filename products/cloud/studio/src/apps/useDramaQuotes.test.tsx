// @vitest-environment happy-dom
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OPENTV_API_PREFIX } from '../../../packages/opentv-contracts';
import { DramaQuoteContext } from './dramaQuoteContext';
import { useDramaQuotes, type DramaQuoteSpec } from './useDramaQuotes';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const video: DramaQuoteSpec = {
  model: 'live-choice', nodeType: 'video', durationSec: 8, aspectRatio: '16:9', inputImages: 2,
  resolution: '1080p', generateAudio: true,
};
const image: DramaQuoteSpec = { model: 'other', nodeType: 'image', inputImages: 0 };
const paid = { costUsd: 0.1257, credits: 1257, batchCount: 1, waived: false, exact: false };
const workspace = { scope: 'owner', workspaceId: 'workspace', videoModels: [], imageModels: [] };
const fetchQuote = vi.fn<typeof fetch>();
const payload = (index = 0) => JSON.parse(String(fetchQuote.mock.calls[index]?.[1]?.body)).items;
const respond = (...rows: object[]) => Response.json({
  estimates: rows.map((row, index) => ({ id: String(index), ...paid, ...row })),
});
const advance = (ms = 300) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

type Specs = Parameters<typeof useDramaQuotes>[0];
let root: Root;
let container: HTMLDivElement;
let prices: ReturnType<typeof useDramaQuotes>;

function Reader({ specs }: { specs: Specs }) {
  const value = useDramaQuotes(specs);
  useEffect(() => { prices = value; }, [value]);
  return null;
}
const show = (specs: Specs, changes: { workspaceId?: string; scope?: string } = {}) =>
  act(async () => root.render(
    <DramaQuoteContext.Provider value={{ ...workspace, ...changes }}>
      <Reader specs={specs} />
    </DramaQuoteContext.Provider>,
  ));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchQuote.mockReset());
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('debounces changes, sends only pricing fields and matches reordered item IDs while preserving multiplicity', async () => {
  const input = { ...video, prompt: 'private', script: 'private', reference: 'private' };
  await show([image]);
  await advance(200);
  await show([input, undefined, image, video]);
  await advance(150);
  expect(fetchQuote).not.toHaveBeenCalled();
  expect(prices.loading).toBe(true);
  expect(prices.current()).toBe(false);
  fetchQuote.mockImplementation(async () => {
    const estimates = payload().map((item: DramaQuoteSpec & { id: string }) =>
      item.nodeType === 'video' ? { ...paid, id: item.id }
        : { ...paid, id: item.id, costUsd: 0, credits: 0, waived: true, exact: true });
    return Response.json({ estimates: estimates.reverse() });
  });
  await advance();
  expect(fetchQuote).toHaveBeenCalledWith(OPENTV_API_PREFIX + '/models/estimate-batch', expect.objectContaining({
    method: 'POST', credentials: 'same-origin', redirect: 'error',
    headers: { 'Content-Type': 'application/json', 'x-od-workspace-id': 'workspace' },
  }));
  expect(payload()).toHaveLength(2);
  expect(payload()).toContainEqual({ ...video, id: expect.any(String), batchCount: 1 });
  expect(prices.price(image)).toBe(0);
  expect(prices.price(video)).toBe(0.1257);
  expect(prices.total([image, video, video])).toBe(0.2514);
  expect(prices.total([undefined, video])).toBeUndefined();
  expect(prices.total([])).toBe(0);
  expect(prices.current()).toBe(true);
  const reversed = Object.fromEntries(Object.entries(video).reverse()) as DramaQuoteSpec;
  await show([image, reversed]);
  await advance();
  expect(fetchQuote).toHaveBeenCalledOnce();
  expect(prices.price(reversed)).toBe(0.1257);
});

it('cancels stale replies and clears prior quotes immediately on member, workspace or model changes', async () => {
  const deferred = Promise.withResolvers<Response>();
  fetchQuote.mockReturnValueOnce(deferred.promise).mockImplementation(async () => respond({}));
  await show([video]);
  await advance();
  await show([video], { scope: 'other' });
  expect(fetchQuote.mock.calls[0][1]?.signal?.aborted).toBe(true);
  await advance();
  await act(async () => deferred.resolve(respond({ costUsd: 99, credits: 990000 })));
  expect(prices.price(video)).toBe(0.1257);
  await show([video], { scope: 'other', workspaceId: 'new' });
  expect(prices.price(video)).toBeUndefined();
  await advance();
  expect(prices.price(video)).toBe(0.1257);
  await show([{ ...video, durationSec: 5 }], { scope: 'other', workspaceId: 'new' });
  expect(prices.price(video)).toBeUndefined();
  await show([video], { workspaceId: undefined });
  expect(prices.current()).toBe(true);
  expect(prices.price(video)).toBeUndefined();
  await show([undefined]);
  await advance();
  expect(fetchQuote).toHaveBeenCalledTimes(3);
});

it('discards individual errors, duplicate IDs, malformed costs, stale prices and unconfirmed waivers', async () => {
  const errors = [
    { error: 'estimate_unavailable' }, { credits: -1 }, { costUsd: -1 }, { batchCount: 2 },
    { costUsd: null }, { exact: null }, { expiresAt: 'invalid' }, { expiresAt: '2000-01-01T00:00:00Z' },
    { waived: true }, { costUsd: 0, credits: 0, waived: true }, { costUsd: 0, credits: 0, exact: true },
    { costUsd: 0, credits: 5, waived: true, exact: true }, { id: '12' }, { id: '12' }, { range: true },
    { costUsd: 0.1256 }, { credits: 1258, exact: true },
  ];
  const specs = errors.map((_, i) => ({ ...video, model: String(i).padStart(2, '0') }));
  fetchQuote.mockResolvedValueOnce(respond(...errors, {}));
  await show([...specs, image]);
  await advance();
  for (const spec of specs) expect(prices.price(spec)).toBeUndefined();
  expect(prices.price(image)).toBe(0.1257);
  expect(prices.total([...specs, image])).toBeUndefined();
});

it('respects the 100 item limit and keeps successful chunks on partial failure', async () => {
  const specs = Array.from({ length: 101 }, (_, i) => ({ ...video, model: String(i).padStart(3, '0') }));
  fetchQuote.mockResolvedValueOnce(new Response('', { status: 503 })).mockResolvedValueOnce(respond({ id: '100' }));
  await show(specs);
  await advance();
  expect(payload()).toHaveLength(100);
  expect(payload(1)).toHaveLength(1);
  expect(prices.price(specs[100])).toBe(0.1257);
  expect(prices.total(specs)).toBeUndefined();
});

it('invalidates expiring quotes before confirmation and refreshes only with a visible consumer', async () => {
  fetchQuote.mockResolvedValueOnce(respond({ expiresAt: new Date(Date.now() + 22_000).toISOString() }))
    .mockResolvedValueOnce(respond({ costUsd: 0.2, credits: 2000 }));
  await show([video]);
  await advance();
  const previous = prices;
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  await advance(23_000);
  expect(previous.current()).toBe(false);
  expect(prices.loading).toBe(true);
  expect(prices.price(video)).toBeUndefined();
  await advance(60_000);
  expect(fetchQuote).toHaveBeenCalledOnce();
  hidden.mockReturnValue(false);
  await act(async () => { container.dispatchEvent(new Event('visibilitychange', { bubbles: true })); });
  expect(prices.loading).toBe(false);
  expect(prices.price(video)).toBe(0.2);
});

it('refreshes quotes with no declared expiration and never reuses them during a failed refresh', async () => {
  fetchQuote.mockResolvedValueOnce(respond({})).mockRejectedValueOnce(new Error('offline'));
  await show([video]);
  await advance();
  expect(prices.price(video)).toBe(0.1257);
  await advance(60_000);
  expect(prices.loading).toBe(true);
  expect(prices.price(video)).toBeUndefined();
  await advance();
  expect(fetchQuote).toHaveBeenCalledTimes(2);
  expect(prices.loading).toBe(false);
  expect(prices.price(video)).toBeUndefined();
});

it.each(['offline', 'empty', 'unquoted'])('recovers from %s without hammering the estimator on rerender', async kind => {
  if (kind === 'offline') fetchQuote.mockRejectedValueOnce(new Error('offline'));
  else fetchQuote.mockResolvedValueOnce(kind === 'empty' ? respond() : respond({ error: 'unavailable' }));
  fetchQuote.mockResolvedValueOnce(respond({}));
  await show([video]);
  await advance();
  expect(prices.loading).toBe(false);
  expect(prices.total([video])).toBeUndefined();
  await show([{ ...video }]);
  await advance(29_999);
  expect(fetchQuote).toHaveBeenCalledOnce();
  await advance(1);
  expect(prices.loading).toBe(true);
  expect(prices.current()).toBe(false);
  await advance();
  expect(fetchQuote).toHaveBeenCalledTimes(2);
  expect(prices.price(video)).toBe(0.1257);
});

it('times out an unresponsive endpoint and pauses retries until visible', async () => {
  fetchQuote.mockReturnValue(new Promise(() => {}));
  await show([video]);
  await advance();
  await advance(12_000);
  expect(fetchQuote.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(prices.loading).toBe(false);
  expect(prices.price(video)).toBeUndefined();
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  await advance(180_000);
  expect(fetchQuote).toHaveBeenCalledOnce();
  hidden.mockReturnValue(false);
  fetchQuote.mockResolvedValueOnce(respond({}));
  await act(async () => { container.dispatchEvent(new Event('visibilitychange', { bubbles: true })); });
  expect(fetchQuote).toHaveBeenCalledTimes(2);
  expect(prices.price(video)).toBe(0.1257);
});
