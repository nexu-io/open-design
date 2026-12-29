// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { hostedPopupClient, ProviderNetworkError } from './hostedPopup';

vi.mock('../utils/hostedPopup', () => ({ hostedPopupApi: 'https://id.example.test' }));

afterEach(() => vi.useRealTimers());

it.each(['providers', 'account', 'authorization', 'ready'] as const)(
  'cancels a stalled popup %s request at its deadline',
  async step => {
    vi.useFakeTimers();
    const fetcher = vi.fn<typeof fetch>(() => new Promise<Response>(() => {}));
    const client = hostedPopupClient(new AbortController().signal, fetcher);
    const outcome = {
      providers: () => client.providers(),
      account: () => client.account(),
      authorization: () => client.authorization('github', new URL('https://site.example.test/login'), 'attempt'),
      ready: () => client.ready('attempt'),
    }[step]().catch(error => error);
    await vi.advanceTimersByTimeAsync(step === 'ready' ? 8000 : 12_000);
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
    if (step === 'providers') expect(await outcome).toBeInstanceOf(ProviderNetworkError);
    else expect(await outcome).toMatchObject({ name: 'TimeoutError' });
    expect(vi.getTimerCount()).toBe(0);
  },
);

it('propagates cancellation and drops the parent listener after settlement', async () => {
  vi.useFakeTimers();
  const parent = new AbortController();
  const remove = vi.spyOn(parent.signal, 'removeEventListener');
  const fetcher = vi.fn<typeof fetch>((_, init) => new Promise<Response>((_, reject) => {
    init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true });
  }));
  const pending = hostedPopupClient(parent.signal, fetcher).account();
  parent.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
  expect(vi.getTimerCount()).toBe(0);
});
