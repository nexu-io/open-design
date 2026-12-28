// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { gatewayRequest } from './gatewayClient';
import { useSignupGrantOffer } from './useSignupGrantOffer';

vi.mock('./gatewayClient', () => ({ gatewayRequest: vi.fn() }));

function Consumer() {
  const offer = useSignupGrantOffer(true);
  return <span>{offer?.defaultImageModelId}</span>;
}

it('shares a visible poll, pauses while hidden, and hands off when the first subscriber leaves', async () => {
  vi.useFakeTimers();
  const subscriptions = vi.spyOn(document, 'addEventListener');
  function notifyVisibilityChange() {
    const listener = subscriptions.mock.calls.find(([name]) => name === 'visibilitychange')?.[1];
    if (typeof listener !== 'function') throw new Error('Missing visibility subscription');
    listener.call(document, new Event('visibilitychange'));
  }
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const host = document.createElement('div');
  const root = createRoot(host);
  const read = vi.mocked(gatewayRequest).mockResolvedValue({ enabled: true, models: [], defaultImageModelId: 'image' });
  try {
    await act(async () => root.render(<Consumer key="nav" />));
    await act(async () => root.render([<Consumer key="nav" />, <Consumer key="card" />]));
    expect(host.textContent).toBe('imageimage');
    expect(read).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(read).toHaveBeenCalledTimes(2);
    hidden.mockReturnValue(true);
    notifyVisibilityChange();
    await act(async () => vi.advanceTimersByTimeAsync(180_000));
    expect(read).toHaveBeenCalledTimes(2);
    hidden.mockReturnValue(false);
    await act(async () => { notifyVisibilityChange(); });
    expect(read).toHaveBeenCalledTimes(3);
    await act(async () => root.render(<Consumer key="card" />));
    expect(read).toHaveBeenCalledTimes(4);
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(read).toHaveBeenCalledTimes(5);
  } finally {
    subscriptions.mockRestore();
    await act(async () => root.unmount());
    hidden.mockRestore();
    vi.useRealTimers();
  }
});
