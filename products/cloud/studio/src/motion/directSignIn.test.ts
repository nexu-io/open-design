// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { startAccountLogin } from './accountLogin';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { startDirectAccountSignIn } from './directSignIn';
import { gatewayRequest } from './gatewayClient';
import { notifyProvidersChanged } from './useProviderDirectory';

vi.mock('./accountLogin', () => ({ startAccountLogin: vi.fn(async () => undefined) }));
vi.mock('./gatewayClient', () => ({ gatewayRequest: vi.fn() }));
vi.mock('./reporting', () => ({ newTrackingId: () => 'sign-in-entry' }));
vi.mock('./useProviderDirectory', () => ({ notifyProvidersChanged: vi.fn() }));

afterEach(() => {
  setCachedCloudDisklessMode(null);
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

it('starts sign-in by POST and opens the authorization URL without falling back', async () => {
  const fallback = vi.fn();
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  vi.mocked(gatewayRequest).mockResolvedValueOnce({
    state: 'authorizing', browserOpened: false, authorizationUrl: ' https://example.com/authorize ',
  });

  await startDirectAccountSignIn('header_signin', fallback);

  expect(gatewayRequest).toHaveBeenCalledExactlyOnceWith('settings/account/login', 'POST', {
    hookId: 'header_signin', entryId: 'sign-in-entry',
  });
  expect(notifyProvidersChanged).toHaveBeenCalledOnce();
  expect(open).toHaveBeenCalledExactlyOnceWith('https://example.com/authorize', '_blank', 'noopener,noreferrer');
  expect(fallback).not.toHaveBeenCalled();
});

it('leaves an already opened sign-in or a signed-in account alone', async () => {
  const fallback = vi.fn();
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  vi.mocked(gatewayRequest)
    .mockResolvedValueOnce({ state: 'authorizing', browserOpened: true, authorizationUrl: 'https://example.com/authorize' })
    .mockResolvedValueOnce({ state: 'signed-in' });

  await startDirectAccountSignIn('header_signin', fallback);
  await startDirectAccountSignIn('header_signin', fallback);

  expect(open).not.toHaveBeenCalled();
  expect(fallback).not.toHaveBeenCalled();
});

it('falls back for a rejected request or a failed sign-in response', async () => {
  const fallback = vi.fn();
  vi.mocked(gatewayRequest)
    .mockRejectedValueOnce(new Error('Connection closed'))
    .mockResolvedValueOnce({ state: 'unavailable', errorCode: 'connector_unavailable' });

  await startDirectAccountSignIn('header_signin', fallback);
  expect(fallback).toHaveBeenCalledOnce();
  await startDirectAccountSignIn('header_signin', fallback);
  expect(fallback).toHaveBeenCalledTimes(2);
});

it('delegates directly to startAccountLogin in hosted cloud diskless mode', async () => {
  setCachedCloudDisklessMode(true);
  const fallback = vi.fn();

  await startDirectAccountSignIn('community_signin', fallback);

  expect(startAccountLogin).toHaveBeenCalledExactlyOnceWith({
    hookId: 'community_signin',
    entryId: 'sign-in-entry',
  });
  expect(gatewayRequest).not.toHaveBeenCalled();
  expect(fallback).not.toHaveBeenCalled();
});
