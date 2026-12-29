import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../web/src/api/client';
import { setCloudGuest, switchWorkspace } from '../../web/src/api/cloud';
import { initializeStore, useAppStore } from '../../web/src/store/useAppStore';

afterEach(() => {
  vi.restoreAllMocks();
  setCloudGuest(false);
  switchWorkspace();
});

it('shares the pending guest catalog across entry and layout bootstrap, scoped to locale and workspace', async () => {
  switchWorkspace('');
  setCloudGuest(true);
  const app = initializeStore({ get: () => null, set() {} });
  const catalog = Promise.withResolvers<Awaited<ReturnType<typeof api.listTemplates>>>();
  const load = vi.spyOn(api, 'listTemplates').mockReturnValue(catalog.promise);
  try {
    await useAppStore.getState().bootstrap();
    expect(useAppStore.getState().bootstrapped).toBe(true);
    await useAppStore.getState().bootstrap();
    expect(load).toHaveBeenCalledTimes(1);
    useAppStore.getState().setLocale(useAppStore.getState().locale === 'zh-CN' ? 'en-US' : 'zh-CN');
    expect(load).toHaveBeenCalledTimes(2);
    switchWorkspace('');
    await useAppStore.getState().bootstrap();
    expect(load).toHaveBeenCalledTimes(3);
  } finally {
    catalog.resolve([]);
    await app.dispose();
  }
});

it('allows a new bootstrap to retry a failed guest catalog request', async () => {
  switchWorkspace('');
  setCloudGuest(true);
  const app = initializeStore({ get: () => null, set() {} });
  const load = vi.spyOn(api, 'listTemplates').mockRejectedValueOnce(new Error('offline')).mockResolvedValue([]);
  try {
    await useAppStore.getState().bootstrap();
    await useAppStore.getState().bootstrap();
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    await app.dispose();
  }
});
