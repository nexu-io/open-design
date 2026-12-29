// @vitest-environment happy-dom
import { expect, test, vi } from 'vitest';
import { accountGatewayRequest, reportAuthFailure, subscribeAccountChanged } from './account';
import { dispatchPrivateAccountChanged } from '../motion/swrCache';
import * as recovery from '../motion/authRecoveryStore';
import * as storage from '../utils/safeStorage';
import { gameFetch } from './api';
import { getGameRoot } from './chrome';
import { flushStorage, hydrateStorage, notifyStorage, readStorage, storageKeys, subscribeStorage, writeStorage } from './storage';

test('standalone storage preserves areas, synchronous updates and synthetic notifications', async () => {
  const key = 'game-test:preference';
  const listener = vi.fn();
  const off = subscribeStorage('local', listener);
  try {
    writeStorage('session', key, 'temporary');
    writeStorage('local', key, 'saved');
    await flushStorage();
    await hydrateStorage('local', [key]);
    expect(storage.safeLocalStorage()?.getItem(key)).toBe('saved');
    expect(readStorage('session', key)).toBe('temporary');
    expect(storageKeys('local', 'game-test:')).toEqual([key]);
    notifyStorage('session', key);
    expect(listener).not.toHaveBeenCalled();
    notifyStorage('local', key);
    expect(listener).toHaveBeenCalledOnce();
    off();
    notifyStorage('local', key);
    expect(listener).toHaveBeenCalledOnce();
  } finally {
    off();
    writeStorage('session', key, null);
    writeStorage('local', key, null);
  }
  expect(readStorage('local', key)).toBeNull();
});

test('standalone account changes and DOM queries use the original window', () => {
  expect(getGameRoot()).toBe(document);
  const listener = vi.fn();
  const off = subscribeAccountChanged(listener);
  dispatchPrivateAccountChanged(false);
  dispatchPrivateAccountChanged(true, true);
  off();
  dispatchPrivateAccountChanged(false);
  expect(listener).toHaveBeenCalledTimes(2);
});

test('standalone requests use the browser fetch implementation', async () => {
  const response = await gameFetch('data:text/plain,game');
  expect(await response.text()).toBe('game');
});

test('standalone account requests forward their arguments and dispatch classified failures only', async () => {
  const gatewayRequest = vi.fn().mockResolvedValue({ ok: true });
  vi.doMock('../motion/gatewayClient', () => ({ gatewayRequest }));
  const listener = vi.spyOn(recovery, 'notifyAuthRecovery').mockImplementation(() => {});
  try {
    expect(await accountGatewayRequest('/account', 'POST', { example: 1 })).toEqual({ ok: true });
    expect(gatewayRequest).toHaveBeenCalledWith('/account', 'POST', { example: 1 });
    expect(await reportAuthFailure({ status: 500 })).toBe(false);
    expect(await reportAuthFailure({ status: 503, code: 'AUTH_UNAVAILABLE' })).toBe(true);
    expect(listener).toHaveBeenCalledOnce();
    expect(listener.mock.calls[0][0].kind).toBe('auth_unavailable');
  } finally {
    listener.mockRestore();
    vi.doUnmock('../motion/gatewayClient');
  }
});

test('standalone subscriptions and notifications work without a window', () => {
  vi.stubGlobal('window', undefined);
  try {
    subscribeAccountChanged(vi.fn())();
    subscribeStorage('local', vi.fn())();
    notifyStorage('local', 'key');
  } finally {
    vi.unstubAllGlobals();
  }
});

test('denied storage suppresses area checks but preserves synthetic events and read errors', () => {
  const listener = vi.fn();
  const registered = vi.spyOn(window, 'addEventListener');
  const off = subscribeStorage('local', listener);
  const area = storage.safeLocalStorage();
  const denied = vi.spyOn(storage, 'safeLocalStorage').mockReturnValue(null);
  try {
    const receive = registered.mock.calls.find(([type]) => type === 'storage')?.[1];
    if (typeof receive !== 'function' || !area) throw new Error('No storage listener or area');
    receive.call(window, new StorageEvent('storage', { key: 'key', storageArea: area }));
    notifyStorage('local', 'key');
    expect(listener).not.toHaveBeenCalled();
    receive.call(window, new StorageEvent('storage', { key: 'key' }));
    expect(listener).toHaveBeenCalledOnce();
    expect(() => readStorage('local', 'key')).toThrow('Storage unavailable');
    expect(() => writeStorage('local', 'key', 'value')).toThrow('Storage unavailable');
  } finally {
    denied.mockRestore();
    registered.mockRestore();
    off();
  }
});
