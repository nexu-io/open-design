// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { workflowAppsApiPath } from '../../../shared/workflow-apps';
import { I18nProvider } from '../i18n/I18n';
import { gatewayRequest } from '../motion/gatewayClient';
import { AdsPhotoHandoff } from '../scenario/AdsPhotoHandoff';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { ProductPhotoButton } from './ProductPhotoButton';

vi.mock('../motion/gatewayClient', () => ({ gatewayRequest: vi.fn() }));

const tickets = '/motion-api/assets/uploads';
const backup = workflowAppsApiPath('/drama-ad/product-photo');
const picture = new File(['photo'], 'product.png', { type: 'image/png' });
const openAds = vi.fn();
const host = document.createElement('div');
const button = () => host.querySelector('button.showcase-upload') as HTMLButtonElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('XMLHttpRequest', undefined);
  document.body.append(host);
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('authenticated');
  root = createRoot(host);
  vi.mocked(gatewayRequest).mockResolvedValue({
    asset: { id: 'asset', modality: 'image', currentVersionId: 'v1', versions: [{ id: 'v1' }] },
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setCloudAuthHint(null);
  setCachedCloudDisklessMode(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

async function selectPhoto() {
  await act(async () => root.render(
    <I18nProvider initialLocale="en"><AdsPhotoHandoff.Provider value={openAds}>
      <ProductPhotoButton active />
    </AdsPhotoHandoff.Provider></I18nProvider>,
  ));
  const input = host.querySelector('input')!;
  Object.defineProperty(input, 'files', { value: [picture], configurable: true });
  await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
}

function transport(stall: 'ticket' | 'direct' | 'backup' | 'confirm' | 'none') {
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    if (url === tickets + '/tickets') {
      if (stall === 'ticket') return new Promise<Response>(() => {});
      return Response.json({ uploadId: 'direct', uploadUrl: 'https://storage.test/photo' });
    }
    if (url === 'https://storage.test/photo') {
      if (stall === 'direct') return new Promise<Response>((_, reject) => {
        init.signal!.addEventListener('abort', () => reject(new Error('connection stalled')));
      });
      if (stall === 'backup') throw new TypeError('network error');
      return new Response(null, { status: 200 });
    }
    if (url === tickets + '/direct' && init.method === 'DELETE') return Response.json({ aborted: true });
    if (url === backup) {
      if (stall === 'backup') return new Promise<Response>(() => {});
      return Response.json({ uploadId: 'backup', requestId: 'replacement' });
    }
    if (url.endsWith('/confirm')) {
      if (stall === 'confirm') return new Promise<Response>(() => {});
      return Response.json({ state: 'committed', result: { assetId: 'asset', versionId: 'v1' } });
    }
    throw new Error('Unexpected request');
  });
  vi.stubGlobal('fetch', fetcher);
  return (path: string) => fetcher.mock.calls.filter(([url]) => url === path).map(([, options]) => options);
}

it('hands a confirmed product photo to Ads without sending a second copy', async () => {
  const calls = transport('none');
  await selectPhoto();
  expect(openAds).toHaveBeenCalledWith({ name: picture.name, reference: { assetId: 'asset', versionId: 'v1' } });
  expect(calls(backup)).toHaveLength(0);
  expect(button().disabled).toBe(false);
});

it('falls back when storage stops responding and confirms only the replacement', async () => {
  // Native AbortSignal.timeout uses an internal clock outside Vitest's timers.
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return controller.signal;
  });
  const calls = transport('direct');
  await selectPhoto();
  expect(button().disabled).toBe(true);
  expect(button().textContent).toContain('Uploading…');
  await act(async () => { await vi.advanceTimersByTimeAsync(21_000); });
  expect(calls(backup)).toHaveLength(1);
  expect(calls(backup)[0].body).toBe(picture);
  expect(calls(tickets + '/direct/confirm')).toHaveLength(0);
  expect(calls(tickets + '/backup/confirm')).toHaveLength(1);
  expect(openAds).toHaveBeenCalledTimes(1);
});

it.each(['ticket', 'backup', 'confirm'] as const)('unlocks after a stalled %s even if abort is ignored', async stage => {
  const calls = transport(stage);
  await selectPhoto();
  expect(button().disabled).toBe(true);
  expect(button().textContent).toContain('Uploading…');
  const path = stage === 'ticket' ? tickets + '/tickets' : stage === 'backup' ? backup : tickets + '/direct/confirm';
  expect(calls(path)).toHaveLength(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(46_000); });
  expect(calls(path)[0].signal?.aborted).toBe(true);
  expect(button().disabled).toBe(false);
  expect(openAds).not.toHaveBeenCalled();
  expect(calls(backup)).toHaveLength(stage === 'backup' ? 1 : 0);
});

it('releases an unresolved sign-in without uploading a photo later', async () => {
  const hint = document.createElement('meta');
  hint.name = 'openmotion-auth';
  hint.content = 'unknown';
  document.head.append(hint);
  try {
    setCloudAuthHint('unknown');
    const calls = transport('none');
    await selectPhoto();
    expect(button().disabled).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
    expect(button().disabled).toBe(false);
    act(() => setCloudAuthHint('authenticated'));
    expect(calls(tickets + '/tickets')).toHaveLength(0);
    expect(openAds).not.toHaveBeenCalled();
  } finally {
    hint.remove();
  }
});
