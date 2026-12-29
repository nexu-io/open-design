// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Model, ProviderState } from '../../../shared/gateway';
import { mediaEditorDestination } from './creativeStudios';
import type { loadGateway } from './gatewayClient';
import { resolveUnavailableHubModel } from './hubModelFallback';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { useMediaCatalog } from './useMediaCatalog';

const { assetRequest, loadGatewayMock, peekCachedMediaGatewayMock } = vi.hoisted(() => ({
  assetRequest: vi.fn(),
  loadGatewayMock: vi.fn(),
  peekCachedMediaGatewayMock: vi.fn(),
}));

vi.mock('./assetClient', () => ({ assetRequest, uploadLibraryAsset: vi.fn() }));
vi.mock('./gatewayClient', () => ({
  gatewayRequest: vi.fn().mockResolvedValue({}),
  invalidateGatewayCache: vi.fn(),
  loadGateway: loadGatewayMock,
}));
vi.mock('./gatewayCache', () => ({
  getFreshCachedGateway: vi.fn(() => undefined),
  peekCachedMediaGateway: peekCachedMediaGatewayMock,
}));
vi.mock('../i18n/I18n', () => ({
  useI18n: () => ({
    locale: 'en',
    t: (text: string, vars?: Record<string, string | number>) =>
      vars ? text.replace(/\{(\w+)\}/g, (_, key) => String(vars[key] ?? '')) : text,
  }),
}));
vi.mock('../hooks/useToast', () => ({ useToast: () => ({ showToast: vi.fn(), dismissToast: vi.fn(), toasts: [] }) }));
vi.mock('../components/StudioToastViewport', () => ({ StudioToastViewport: () => null }));
vi.mock('./AccountSettings', () => ({
  useAccountSummary: () => ({ account: { state: 'signed-in', plan: 'plus' }, refresh: vi.fn() }),
}));
vi.mock('./AssetComposer', () => ({
  AssetComposer: ({ draft, studio }: { draft: { prompt: string; model?: string; preferredModel?: string }; studio?: { destination: { model?: string | null } } }) => (
    <div
      data-testid="mock-composer"
      data-prompt={draft.prompt}
      data-draft-model={draft.model ?? ''}
      data-preferred-model={draft.preferredModel ?? ''}
      data-route-model={studio?.destination.model ?? ''}
    />
  ),
}));
vi.mock('./AssetDetailWorkspace', () => ({ AssetDetailWorkspace: () => null }));
vi.mock('./AudioStudioLanding', () => ({ AudioStudioLanding: () => null }));
vi.mock('./SoundStudioWorkspace', () => ({ SoundStudioWorkspace: () => null }));

type LoadedGateway = Awaited<ReturnType<typeof loadGateway>>;

const seedance25: Model = {
  id: 'opendesign:doubao-seedance-2-5-260628',
  provider: 'opendesign',
  modelId: 'doubao-seedance-2-5-260628',
  label: 'Seedance 2.5',
  modality: 'video',
  mode: 'text-to-video',
  source: 'live',
};

const liveSeedance26: Model = {
  id: 'opendesign:doubao-seedance-2-6',
  provider: 'opendesign',
  modelId: 'doubao-seedance-2-6',
  label: 'Seedance 2.6',
  modality: 'video',
  mode: 'text-to-video',
  source: 'live',
};

const magi2: Model = {
  id: 'opendesign:magi-2',
  provider: 'opendesign',
  modelId: 'magi-2',
  label: 'Magi-2',
  modality: 'video',
  mode: 'text-to-video',
  source: 'live',
};

const flareImage: Model = {
  id: 'opendesign:gpt-image-2.6-flare',
  provider: 'opendesign',
  modelId: 'gpt-image-2.6-flare',
  label: 'GPT Image 2.6 Flare',
  modality: 'image',
  mode: 'text-to-image',
  source: 'live',
};

const plusCloudProvider: ProviderState = {
  id: 'opendesign',
  label: 'OpenDesign Cloud',
  available: true,
  credentialSource: 'environment',
  plan: 'plus',
  mediaEntitlement: 'included',
};

function makeCatalog(
  models: Model[],
  providers: ProviderState[] = [plusCloudProvider],
  extra: Partial<LoadedGateway> = {},
): LoadedGateway {
  return {
    models,
    mode: 'opendesign',
    status: { routes: {}, providers, agents: [], capabilities: [] },
    ...extra,
  };
}

let container: HTMLDivElement;
let root: Root;

const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  assetRequest.mockResolvedValue({ assets: [], jobs: [], conversations: [] });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  setCachedCloudDisklessMode(null);
  await act(async () => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

describe('resolveUnavailableHubModel', () => {
  it('waits until catalog is settled and not catalogRefreshing before rewriting any URL model', () => {
    const dest = mediaEditorDestination('text-to-video', 'opendesign:doubao-seedance-2-6-261215');
    expect(resolveUnavailableHubModel({
      routeModel: dest.model,
      draftModel: dest.model ?? undefined,
      draftTarget: undefined,
      destination: dest,
      catalog: makeCatalog([seedance25]),
      catalogSettled: false,
      referenceCount: 0,
    })).toBeNull();

    expect(resolveUnavailableHubModel({
      routeModel: dest.model,
      draftModel: dest.model ?? undefined,
      draftTarget: undefined,
      destination: dest,
      catalog: makeCatalog([seedance25], [plusCloudProvider], { catalogRefreshing: true }),
      catalogSettled: undefined,
      referenceCount: 0,
    })).toBeNull();

    expect(resolveUnavailableHubModel({
      routeModel: dest.model,
      draftModel: dest.model ?? undefined,
      draftTarget: undefined,
      destination: dest,
      catalog: makeCatalog([seedance25]),
      catalogSettled: true,
      referenceCount: 0,
    })).toMatchObject({
      kind: 'fallback-hub',
      requestedModel: 'opendesign:doubao-seedance-2-6-261215',
      hubPreferred: 'hub:seedance-2-6',
    });
  });

  it('prefers another runnable same-family live model when the exact date-suffixed ID differs', () => {
    const dest = mediaEditorDestination('text-to-video', 'opendesign:doubao-seedance-2-6-261215');
    expect(resolveUnavailableHubModel({
      routeModel: dest.model,
      draftModel: undefined,
      draftTarget: undefined,
      destination: dest,
      catalog: makeCatalog([seedance25, liveSeedance26]),
      catalogSettled: true,
      referenceCount: 0,
    })).toEqual({
      kind: 'same-family',
      requestedModel: 'opendesign:doubao-seedance-2-6-261215',
      resolvedModelId: liveSeedance26.id,
    });
  });

  it('preserves strict handling for non-hub unknown models, historical targets, and explicit hosted NB3 variants', () => {
    const unknownDest = mediaEditorDestination('text-to-video', 'opendesign:retired-custom-video');
    expect(resolveUnavailableHubModel({
      routeModel: unknownDest.model,
      draftModel: undefined,
      draftTarget: undefined,
      destination: unknownDest,
      catalog: makeCatalog([seedance25]),
      catalogSettled: true,
      referenceCount: 0,
    })).toBeNull();

    const sd26Dest = mediaEditorDestination('text-to-video', 'opendesign:doubao-seedance-2-6-261215');
    expect(resolveUnavailableHubModel({
      routeModel: sd26Dest.model,
      draftModel: sd26Dest.model ?? undefined,
      draftTarget: { asset: { id: 'a1' } as never, versionId: 'v1' },
      destination: sd26Dest,
      catalog: makeCatalog([seedance25]),
      catalogSettled: true,
      referenceCount: 0,
    })).toBeNull();

    const nb3Dest = mediaEditorDestination('text-to-image', 'opendesign:nano-banana-3');
    for (const provider of [plusCloudProvider, {
      ...plusCloudProvider, plan: 'free', mediaEntitlement: 'not-included' as const,
    }]) expect(resolveUnavailableHubModel({
      routeModel: nb3Dest.model,
      draftModel: undefined,
      draftTarget: undefined,
      destination: nb3Dest,
      catalog: makeCatalog([flareImage, {
        ...flareImage, id: 'opendesign:nano-banana-3-lite', modelId: 'nano-banana-3-lite',
      }], [provider]),
      catalogSettled: true,
      referenceCount: 0,
    })).toBeNull();
  });
});

describe('AssetsPage unavailable hub model fallback integration', () => {
  it('heals unavailable landing URL models in signed-in and guestPreview modes while keeping prompt and shotPreferences', async () => {
    const { AssetsPage } = await import('./AssetsPage');
    const chooseModel = vi.fn();
    const remember = vi.fn();
    await act(async () => root.render(
      <AssetsPage
        key={1}
        active
        studio={{
          draftKey: 'cinema/text-to-video',
          destination: mediaEditorDestination('text-to-video', 'opendesign:doubao-seedance-2-6-261215'),
          initialTab: 'community',
          communityHub: 'seedance-2-6',
          initialDraft: {
            modality: 'video',
            prompt: 'Neon mountain sunrise',
            model: 'opendesign:doubao-seedance-2-6-261215',
            shotPreferences: { aspect: '9:16', duration: 10 },
            references: [],
          },
          catalog: { catalog: makeCatalog([seedance25]), failed: false, settled: true, retry: vi.fn() },
          remember,
          chooseModel,
        }}
      />,
    ));
    await flush();
    expect(chooseModel).toHaveBeenCalledExactlyOnceWith(null, true);
    expect(remember.mock.lastCall?.[0]).toMatchObject({
      prompt: 'Neon mountain sunrise',
      model: undefined,
      preferredModel: 'hub:seedance-2-6',
      shotPreferences: { aspect: '9:16', duration: 10 },
    });

    const chooseGuest = vi.fn();
    const rememberGuest = vi.fn();
    await act(async () => root.render(
      <AssetsPage
        key={2}
        active
        studio={{
          draftKey: 'cinema/text-to-video-guest',
          guestPreview: true,
          destination: mediaEditorDestination('text-to-video', 'opendesign:doubao-seedance-2-6-261215'),
          initialTab: 'community',
          communityHub: 'seedance-2-6',
          initialDraft: {
            modality: 'video',
            prompt: 'Guest dragon shot',
            model: 'opendesign:doubao-seedance-2-6-261215',
            shotPreferences: { aspect: '9:16', duration: 10 },
            references: [],
          },
          catalog: { catalog: makeCatalog([seedance25], []), failed: false, settled: true, retry: vi.fn() },
          remember: rememberGuest,
          chooseModel: chooseGuest,
        }}
      />,
    ));
    await flush();
    expect(chooseGuest).toHaveBeenCalledExactlyOnceWith(null, true);
    expect(rememberGuest.mock.lastCall?.[0]).toMatchObject({
      prompt: 'Guest dragon shot',
      model: undefined,
      preferredModel: 'hub:seedance-2-6',
      shotPreferences: { aspect: '9:16', duration: 10 },
    });
  });

  it('clears stale non-catalog draft.model and parameters on URL fallback and on same-family replacement', async () => {
    const { AssetsPage } = await import('./AssetsPage');
    // Fallback clears another invalid draft.model so Composer does not stay stuck with selected = undefined.
    const chooseFallback = vi.fn();
    const rememberFallback = vi.fn();
    await act(async () => root.render(
      <AssetsPage
        key={3}
        active
        studio={{
          draftKey: 'cinema/text-to-video-stale-other',
          destination: mediaEditorDestination('text-to-video', 'opendesign:doubao-seedance-2-6-261215'),
          initialDraft: {
            modality: 'video',
            prompt: 'Keep prompt',
            model: 'opendesign:retired-other-model',
            parameters: { duration: 12, resolution: '1080p' },
            shotPreferences: { aspect: '9:16', duration: 10 },
            references: [],
          },
          catalog: { catalog: makeCatalog([seedance25]), failed: false, settled: true, retry: vi.fn() },
          remember: rememberFallback,
          chooseModel: chooseFallback,
        }}
      />,
    ));
    await flush();
    expect(chooseFallback).toHaveBeenCalledExactlyOnceWith(null, true);
    expect(rememberFallback.mock.lastCall?.[0]).toMatchObject({
      prompt: 'Keep prompt',
      model: undefined,
      preferredModel: 'hub:seedance-2-6',
      parameters: undefined,
      shotPreferences: { aspect: '9:16', duration: 10 },
    });

    // Same-family replacement clears model-specific parameters from a different prior draft model.
    const chooseFamily = vi.fn();
    const rememberFamily = vi.fn();
    await act(async () => root.render(
      <AssetsPage
        key={4}
        active
        studio={{
          draftKey: 'cinema/text-to-video-same-family',
          destination: mediaEditorDestination('text-to-video', 'opendesign:doubao-seedance-2-6-261215'),
          initialDraft: {
            modality: 'video',
            prompt: 'Cyberpunk rain chase',
            model: magi2.id,
            parameters: { duration: 8, resolution: '720p' },
            shotPreferences: { aspect: '16:9', duration: 5 },
            references: [],
          },
          catalog: { catalog: makeCatalog([seedance25, magi2, liveSeedance26]), failed: false, settled: true, retry: vi.fn() },
          remember: rememberFamily,
          chooseModel: chooseFamily,
        }}
      />,
    ));
    await flush();
    expect(chooseFamily).toHaveBeenCalledExactlyOnceWith(liveSeedance26.id, true);
    expect(rememberFamily.mock.lastCall?.[0]).toMatchObject({
      prompt: 'Cyberpunk rain chase',
      model: liveSeedance26.id,
      preferredModel: undefined,
      parameters: undefined,
      shotPreferences: { aspect: '16:9', duration: 5 },
    });
  });

  it('lets explicit Cloud Nano Banana 3 banner arrival win over a stale unavailable draft model', async () => {
    const { AssetsPage } = await import('./AssetsPage');
    setCachedCloudDisklessMode(true);
    const chooseModel = vi.fn();
    const remember = vi.fn();
    await act(async () => root.render(
      <AssetsPage
        key={5}
        active
        studio={{
          draftKey: 'design/text-to-image',
          destination: mediaEditorDestination('text-to-image'),
          initialTab: 'community',
          communityHub: 'nano-banana-3',
          initialDraft: {
            modality: 'image',
            prompt: 'Old draft',
            model: 'opendesign:gpt-image-2.6-retired',
            references: [],
          },
          catalog: { catalog: makeCatalog([flareImage]), failed: false, settled: true, retry: vi.fn() },
          remember,
          chooseModel,
        }}
      />,
    ));
    await flush();
    expect(remember.mock.lastCall?.[0]).toMatchObject({
      model: undefined,
      preferredModel: 'hub:nano-banana-3',
    });
    expect(chooseModel).not.toHaveBeenCalled();
  });

  it('does not rewrite an unavailable URL model while catalog is still unsettled or refreshing', async () => {
    const { AssetsPage } = await import('./AssetsPage');
    const chooseModel = vi.fn();
    const remember = vi.fn();
    await act(async () => root.render(
      <AssetsPage
        key={6}
        active
        studio={{
          draftKey: 'cinema/text-to-video-cache',
          destination: mediaEditorDestination('text-to-video', 'opendesign:doubao-seedance-2-6-261215'),
          initialDraft: {
            modality: 'video',
            prompt: 'Keep 2.6 until live refresh finishes',
            model: 'opendesign:doubao-seedance-2-6-261215',
            references: [],
          },
          catalog: { catalog: makeCatalog([seedance25]), failed: false, settled: false, retry: vi.fn() },
          remember,
          chooseModel,
        }}
      />,
    ));
    await flush();
    expect(chooseModel).not.toHaveBeenCalled();
    expect(remember.mock.lastCall?.[0]).toMatchObject({
      model: 'opendesign:doubao-seedance-2-6-261215',
    });
  });

  it('clears unavailable pinned hub URL model on Community remix when catalog is settled', async () => {
    const { AssetsPage } = await import('./AssetsPage');
    const chooseRemix = vi.fn();
    const rememberRemix = vi.fn();
    await act(async () => root.render(
      <AssetsPage
        key={7}
        active
        studio={{
          draftKey: 'cinema/text-to-video-remix',
          destination: mediaEditorDestination('text-to-video', 'opendesign:doubao-seedance-2-6-261215'),
          initialTab: 'community',
          communityHub: 'seedance-2-6',
          catalog: { catalog: makeCatalog([seedance25]), failed: false, settled: true, retry: vi.fn() },
          remember: rememberRemix,
          chooseModel: chooseRemix,
        }}
      />,
    ));
    await act(async () => { await vi.dynamicImportSettled(); });
    await flush();
    chooseRemix.mockClear();

    const remixBtn = container.querySelector<HTMLButtonElement>('.om-hub-showcase-cta')!;
    expect(remixBtn).not.toBeNull();
    await act(async () => remixBtn.click());
    await flush();
    expect(chooseRemix).toHaveBeenCalledWith(null, true);
    expect(rememberRemix.mock.lastCall?.[0]).toMatchObject({
      model: undefined,
      preferredModel: 'hub:seedance-2-6',
    });
  });

  it('tracks settled=false while useMediaCatalog serves a cached or refreshing snapshot, then settled=true after live load', async () => {
    const cached = makeCatalog([seedance25]);
    const refreshing = makeCatalog([seedance25], [plusCloudProvider], { catalogRefreshing: true });
    const fresh = makeCatalog([seedance25, liveSeedance26]);
    peekCachedMediaGatewayMock.mockReturnValue(cached);
    let resolveFirst!: (value: LoadedGateway) => void;
    loadGatewayMock.mockImplementationOnce(() => new Promise<LoadedGateway>(resolve => { resolveFirst = resolve; }));

    const observed: Array<{ settled: boolean; count: number }> = [];
    function Probe() {
      const state = useMediaCatalog(true);
      observed.push({ settled: state.settled, count: state.catalog?.models.length ?? 0 });
      return null;
    }

    const focusListeners: Array<() => void> = [];
    const originalAddEventListener = window.addEventListener.bind(window);
    const addListenerSpy = vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
      if (type === 'focus' && typeof listener === 'function') focusListeners.push(listener as () => void);
      return originalAddEventListener(type, listener, options);
    });

    try {
      await act(async () => root.render(<Probe />));
      expect(observed[observed.length - 1]).toEqual({ settled: false, count: 1 });

      // Resolving a catalogRefreshing snapshot keeps settled=false until follow-up finishes.
      vi.useFakeTimers();
      loadGatewayMock.mockResolvedValueOnce(fresh);
      await act(async () => { resolveFirst(refreshing); });
      expect(observed[observed.length - 1]).toEqual({ settled: false, count: 1 });

      await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
      expect(observed[observed.length - 1]).toEqual({ settled: true, count: 2 });

      // Window focus resume resets settled=false until the refreshed catalog resolves.
      expect(focusListeners.length).toBeGreaterThan(0);
      let resolveResume!: (value: LoadedGateway) => void;
      loadGatewayMock.mockImplementationOnce(() => new Promise<LoadedGateway>(resolve => { resolveResume = resolve; }));
      await act(async () => { focusListeners[focusListeners.length - 1]!(); });
      expect(observed[observed.length - 1]).toEqual({ settled: false, count: 2 });
      await act(async () => { resolveResume(fresh); });
      expect(observed[observed.length - 1]).toEqual({ settled: true, count: 2 });
    } finally {
      addListenerSpy.mockRestore();
      vi.useRealTimers();
      peekCachedMediaGatewayMock.mockReturnValue(undefined);
    }
  });

  it('clears a disabled-provider draft.model on URL fallback and keeps pending banner hub over stale same-family draft', async () => {
    const { AssetsPage } = await import('./AssetsPage');
    const disabledByokVideo: Model = {
      id: 'fal:old-video',
      provider: 'fal',
      modelId: 'old-video',
      label: 'Old Fal Video',
      modality: 'video',
      mode: 'text-to-video',
      source: 'live',
    };
    const chooseDisabled = vi.fn();
    const rememberDisabled = vi.fn();
    await act(async () => root.render(
      <AssetsPage
        key={8}
        active
        studio={{
          draftKey: 'cinema/text-to-video-disabled-provider',
          destination: mediaEditorDestination('text-to-video', 'opendesign:doubao-seedance-2-6-261215'),
          initialDraft: {
            modality: 'video',
            prompt: 'Fallback over disabled BYOK',
            model: disabledByokVideo.id,
            parameters: { duration: 6 },
            shotPreferences: { aspect: '9:16', duration: 10 },
            references: [],
          },
          catalog: {
            catalog: makeCatalog(
              [seedance25, disabledByokVideo],
              [plusCloudProvider, { id: 'fal', label: 'Fal', available: false }],
            ),
            failed: false,
            settled: true,
            retry: vi.fn(),
          },
          remember: rememberDisabled,
          chooseModel: chooseDisabled,
        }}
      />,
    ));
    await flush();
    expect(chooseDisabled).toHaveBeenCalledExactlyOnceWith(null, true);
    expect(rememberDisabled.mock.lastCall?.[0]).toMatchObject({
      prompt: 'Fallback over disabled BYOK',
      model: undefined,
      preferredModel: 'hub:seedance-2-6',
      parameters: undefined,
      shotPreferences: { aspect: '9:16', duration: 10 },
    });

    // Arriving from Seedance 2.6 banner while 2.6 is absent must not let stale Seedance 2.5 draft hijack preference.
    const chooseBanner = vi.fn();
    const rememberBanner = vi.fn();
    await act(async () => root.render(
      <AssetsPage
        key={9}
        active
        studio={{
          draftKey: 'cinema/text-to-video-banner-priority',
          destination: mediaEditorDestination('text-to-video'),
          initialTab: 'community',
          communityHub: 'seedance-2-6',
          initialDraft: {
            modality: 'video',
            prompt: 'Stale 2.5 draft',
            model: 'opendesign:doubao-seedance-2-5-retired',
            parameters: { duration: 4 },
            references: [],
          },
          catalog: { catalog: makeCatalog([seedance25]), failed: false, settled: true, retry: vi.fn() },
          remember: rememberBanner,
          chooseModel: chooseBanner,
        }}
      />,
    ));
    await flush();
    expect(chooseBanner).not.toHaveBeenCalled();
    expect(rememberBanner.mock.lastCall?.[0]).toMatchObject({
      model: undefined,
      preferredModel: 'hub:seedance-2-6',
      parameters: undefined,
    });
  });

  it('clears stale parameters when URL fallback runs with draft.model undefined even if preferredModel already matches', async () => {
    const { AssetsPage } = await import('./AssetsPage');
    const chooseModel = vi.fn();
    const remember = vi.fn();
    await act(async () => root.render(
      <AssetsPage
        key={10}
        active
        studio={{
          draftKey: 'cinema/text-to-video-unpinned-params',
          destination: mediaEditorDestination('text-to-video', 'opendesign:doubao-seedance-2-6-261215'),
          initialDraft: {
            modality: 'video',
            prompt: 'Unpinned draft with stale params',
            model: undefined,
            preferredModel: 'hub:seedance-2-6',
            parameters: { duration: 12, resolution: '4k' },
            shotPreferences: { aspect: '9:16', duration: 10 },
            references: [],
          },
          catalog: { catalog: makeCatalog([seedance25]), failed: false, settled: true, retry: vi.fn() },
          remember,
          chooseModel,
        }}
      />,
    ));
    await flush();
    expect(chooseModel).toHaveBeenCalledExactlyOnceWith(null, true);
    expect(remember.mock.lastCall?.[0]).toMatchObject({
      prompt: 'Unpinned draft with stale params',
      model: undefined,
      preferredModel: 'hub:seedance-2-6',
      parameters: undefined,
      shotPreferences: { aspect: '9:16', duration: 10 },
    });
  });

  it('retries and eventually settles useMediaCatalog when live refresh rejects while a cached snapshot exists', async () => {
    const cached = makeCatalog([seedance25]);
    peekCachedMediaGatewayMock.mockReturnValue(cached);
    loadGatewayMock.mockRejectedValue(new Error('Gateway offline'));

    const observed: Array<{ settled: boolean; failed: boolean }> = [];
    function Probe() {
      const state = useMediaCatalog(true);
      observed.push({ settled: state.settled, failed: state.failed });
      return null;
    }

    vi.useFakeTimers();
    try {
      await act(async () => root.render(<Probe />));
      await act(async () => { await Promise.resolve(); });
      expect(observed[observed.length - 1]).toEqual({ settled: false, failed: false });

      // Bounded follow-up delays: 1500ms + 3000ms + 5000ms, then settles on cached snapshot.
      await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
      expect(observed[observed.length - 1]).toEqual({ settled: false, failed: false });
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(observed[observed.length - 1]).toEqual({ settled: false, failed: false });
      await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
      expect(observed[observed.length - 1]).toEqual({ settled: true, failed: false });
    } finally {
      vi.useRealTimers();
      peekCachedMediaGatewayMock.mockReturnValue(undefined);
    }
  });
});
