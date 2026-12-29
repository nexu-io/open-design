// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { getPrivateSwrIdentity, setPrivateSwrIdentity } from './swrCache';
import { trackNb3GiftJob, useNb3GiftJobRefresh } from './nb3GiftRefresh';

const mocks = vi.hoisted(() => ({ request: vi.fn(), changed: vi.fn() }));
vi.mock('./gatewayClient', () => ({ gatewayRequest: mocks.request }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: mocks.changed }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  setPrivateSwrIdentity(null);
  vi.clearAllMocks();
});

it.each(['completed', 'failed', 'cancelled'])('refreshes the scoped shared balance once when a tracked job becomes %s', async state => {
  setPrivateSwrIdentity({ userId: 'gift-user', workspaceId: state });
  const refresh = vi.fn(async () => {});
  mocks.request.mockResolvedValue({ job: { state } });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  function Probe() {
    useNb3GiftJobRefresh(true, refresh);
    return null;
  }
  try {
    await act(async () => root.render(<Probe />));
    await act(async () => trackNb3GiftJob('job-' + state, getPrivateSwrIdentity()));
    expect(mocks.request).toHaveBeenCalledExactlyOnceWith('models/jobs/job-' + state);
    expect(refresh).toHaveBeenCalledExactlyOnceWith(true);
    expect(mocks.changed).toHaveBeenCalledOnce();
    await act(async () => root.render(<Probe />));
    expect(refresh).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it('does not refresh or poll a job from a different workspace', async () => {
  setPrivateSwrIdentity({ userId: 'gift-user', workspaceId: 'old-workspace' });
  const oldScope = getPrivateSwrIdentity();
  setPrivateSwrIdentity({ userId: 'gift-user', workspaceId: 'new-workspace' });
  const refresh = vi.fn(async () => {});
  const root = createRoot(document.createElement('div'));
  function Probe() {
    useNb3GiftJobRefresh(true, refresh);
    return null;
  }
  trackNb3GiftJob('previous-job', oldScope);
  await act(async () => root.render(<Probe />));
  expect(mocks.request).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
  await act(async () => root.unmount());
});
