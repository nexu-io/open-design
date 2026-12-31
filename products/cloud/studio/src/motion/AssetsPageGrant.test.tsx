// @vitest-environment happy-dom
import { createRoot, type Root } from 'react-dom/client';
import { assetRequest } from './assetClient';
import { act, type ReactNode } from 'react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { AssetsPage, preloadAssetsPageSubsurfaces } from './AssetsPage';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';

vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ t: (text: string, values?: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key) => String(values?.[key] ?? match)), formatDate: () => 'Nov 15' }) }));
vi.mock('./ResizablePane', () => ({ ResizablePane: ({ className, children }: { className?: string; children: ReactNode }) => <div className={className}>{children}</div> }));
vi.mock('./AssetComposer', () => ({ AssetComposer: () => null }));
vi.mock('./AssetTaskHistory', () => ({ AssetTaskMenu: () => null }));
vi.mock('./assetClient', () => ({ assetRequest: vi.fn(), uploadLibraryAsset: vi.fn() }));
const accountState = 'signed-in';
let guestSignupOffer: unknown;
vi.mock('./videoLastFrame', () => ({ captureVideoLastFrame: vi.fn(async () => new File(['jpg'], 'clip-last-frame.jpg', { type: 'image/jpeg' })) }));
vi.mock('./gatewayClient', () => ({ gatewayRequest: async (path: string) => path === 'settings/account' ? { state: accountState }
  : path === 'account/signup-grant-usage' ? guestSignupOffer : { conversations: [] } }));

let root: Root, container: HTMLDivElement;
beforeAll(() => preloadAssetsPageSubsurfaces());
beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(assetRequest).mockImplementation(async args => {
    if (args.action === 'jobs') return { jobs: [] };
    if (args.action === 'list') return { assets: [], total: 0, nextOffset: null };
    throw new Error(`Unexpected action ${args.action}`);
  });
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });
async function flush() { await act(async () => { await vi.advanceTimersByTimeAsync(0); }); }

it('names the configured guest image model in the guide even when it is a preview', async () => {
  const { mediaEditorDestination } = await import('./creativeStudios');
  const { guestMediaCatalog } = await import('./guestMediaCatalog');
  guestSignupOffer = {
    enabled: true, defaultImageModelId: 'signup-default',
    models: [{ publicModelId: 'signup-default', modelId: 'gpt-image-2.6-sunburst', requestKind: 'image_generations' }],
  };
  setCachedCloudDisklessMode(true);
  try {
    const studio = { destination: mediaEditorDestination('text-to-image'), guestPreview: true,
      catalog: { catalog: guestMediaCatalog, failed: false, retry: vi.fn() }, remember: vi.fn(), chooseModel: vi.fn() };
    await act(async () => root.render(<AssetsPage active studio={studio} />));
    await flush();
    expect(container.querySelector('.om-canvas-ideas strong')?.textContent).toMatch(/sunburst/i);
  } finally {
    guestSignupOffer = undefined;
    setCachedCloudDisklessMode(null);
  }
});

it('keeps models outside the hosted live catalogue visible as previews without making them runnable', async () => {
  const { sceneDestination, studioScenes } = await import('./creativeStudios');
  const { creationModels } = await import('./creationModels');
  const { buildOpenDesignPreviewModels } = await import('../../../shared/opendesign-preview-catalog');
  const previews = buildOpenDesignPreviewModels();
  const locked = previews.find(model => model.modelId === 'seedream-5.5')!;
  const live = { ...previews.find(model => model.modelId === 'gpt-image-2.6-flare')!, source: 'live' as const };
  const result = creationModels({
    mode: 'opendesign', models: [live, locked],
    status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }], capabilities: [], agents: [] },
  }, 'image', locked.id, sceneDestination(studioScenes.find(scene => scene.id === 'text-to-image')!));
  expect(result.compatible.map(model => model.id)).toContain(locked.id);
  expect(result.available.map(model => model.id)).toEqual([live.id]);
  expect(result.selected).toBeUndefined();
});
