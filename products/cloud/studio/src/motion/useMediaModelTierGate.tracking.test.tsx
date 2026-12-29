// @vitest-environment happy-dom
import { act } from 'react';
import type { Model, ProviderState } from '../../../shared/gateway';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { V2RouteContext } from '../router/V2RouteContext';
import { useMediaModelTierGate } from './ModelPickerMenu';

const {
  isTrackingV2Protocol,
  trackV2ElementClicked,
  trackV2ElementViewedWithEntryId,
  openResolutionGate,
  openEntitlementModal,
  useIsKnownCloudGuest,
} = vi.hoisted(() => ({
  isTrackingV2Protocol: vi.fn(() => true),
  trackV2ElementClicked: vi.fn(),
  trackV2ElementViewedWithEntryId: vi.fn(),
  openResolutionGate: vi.fn(),
  openEntitlementModal: vi.fn(),
  useIsKnownCloudGuest: vi.fn(() => false),
}));

vi.mock('./trackingV2', () => ({
  isTrackingV2Protocol,
  trackV2ElementClicked,
  trackV2ElementViewedWithEntryId,
}));

vi.mock('./monetization/monetizationGateBus', async importOriginal => {
  const orig = await importOriginal<typeof import('./monetization/monetizationGateBus')>();
  return { ...orig, openResolutionGate };
});

vi.mock('./entitlementModalBus', async importOriginal => {
  const orig = await importOriginal<typeof import('./entitlementModalBus')>();
  return { ...orig, openEntitlementModal };
});

vi.mock('../utils/cloudRuntime', async importOriginal => {
  const orig = await importOriginal<typeof import('../utils/cloudRuntime')>();
  return { ...orig, useIsKnownCloudGuest };
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('useMediaModelTierGate resolution tracking 2.0', () => {
  let container: HTMLDivElement;
  let root: Root;
  let latestGate: ReturnType<typeof useMediaModelTierGate> | null = null;

  function Harness({
    providers = [],
    studioId = 'ads',
    open = true,
  }: {
    providers?: ProviderState[];
    studioId?: string;
    open?: boolean;
  }) {
    const gate = useMediaModelTierGate({
      providers,
      studioId,
      modality: 'image',
      open,
    });
    latestGate = gate;
    return null;
  }

  beforeEach(() => {
    latestGate = null;
    isTrackingV2Protocol.mockReturnValue(true);
    useIsKnownCloudGuest.mockReturnValue(false);
    trackV2ElementClicked.mockReset();
    trackV2ElementViewedWithEntryId.mockReset();
    openResolutionGate.mockReset();
    openEntitlementModal.mockReset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('uses ordinary scoped image permissions for both badges and selection in Quick Media', () => {
    const paid: Model = {
      id: 'opendesign:seedream-5.5', modelId: 'seedream-5.5', provider: 'opendesign',
      label: 'Seedream 5.5', modality: 'image', mode: 'text-to-image', source: 'live', imageAccess: 'catalog',
    };
    const grant: Model = { ...paid, id: 'opendesign:grant', modelId: 'grant', label: 'Grant', imageAccess: 'grant' };
    const excluded: Model = { ...paid, id: 'opendesign:excluded', modelId: 'excluded', label: 'Excluded' };
    const providers: ProviderState[] = [{
      id: 'opendesign', label: 'OpenDesign', credentialSource: 'environment', available: true, configured: true,
      plan: 'plus', mediaEntitlement: 'included', entitledModelIds: [paid.id, grant.id],
      signupGrantOnlyModelIds: [grant.id], signupGrantState: 'active',
    }];
    act(() => root.render(<I18nProvider><Harness providers={providers} /></I18nProvider>));
    expect(latestGate!.resolveTier(paid)).toEqual({ locked: false, badge: null });
    expect(latestGate!.resolveTier(grant).locked).toBe(true);
    expect(latestGate!.resolveTier(excluded).locked).toBe(true);
    const choose = vi.fn();
    latestGate!.handleSelectModel(paid.id, paid, [paid, grant, excluded], choose);
    expect(choose).toHaveBeenCalledExactlyOnceWith(paid.id, paid);

    useIsKnownCloudGuest.mockReturnValue(true);
    act(() => root.render(<I18nProvider><Harness providers={providers} /></I18nProvider>));
    expect(latestGate!.resolveTier(paid).locked).toBe(true);
  });

  it('emits one paired element_viewed and element_clicked and propagates the exact entry_id to openResolutionGate', () => {
    let firstEntryId = '';
    trackV2ElementViewedWithEntryId.mockImplementation((props: { entry_id?: string }) => {
      if (!firstEntryId) {
        firstEntryId = props.entry_id ?? '';
        return { status: 'sent', entryId: firstEntryId };
      }
      return { status: 'duplicate', entryId: firstEntryId };
    });

    act(() => {
      root.render(
        <I18nProvider>
          <V2RouteContext.Provider value={{ arrival: { page: 'studio', scene: 'composer', studio: 'motion', workType: 'motion' }, suppressed: false }}>
            <Harness studioId="ads" open />
          </V2RouteContext.Provider>
        </I18nProvider>,
      );
    });

    act(() => {
      latestGate!.notifyLockedResolutionViewed();
    });

    expect(trackV2ElementViewedWithEntryId).toHaveBeenCalledTimes(1);
    expect(trackV2ElementViewedWithEntryId).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 'studio',
        scene: 'composer',
        area: 'composer',
        element: 'upgrade',
        hook_id: 'plan_tier_gate',
        entry_id: firstEntryId,
      }),
      { studio: 'motion', viewKey: 'media_res_gate:ads:image' },
    );

    // Click the upgrade bar with a composite label ("2K / 4K"): option_value falls back to primaryValue ("4k")
    act(() => {
      latestGate!.handleLockedResolutionClick('4K', '2K / 4K');
    });

    expect(trackV2ElementClicked).toHaveBeenCalledTimes(1);
    expect(trackV2ElementClicked).toHaveBeenCalledWith(
      {
        page: 'studio',
        scene: 'composer',
        area: 'composer',
        element: 'upgrade',
        option_value: '4k',
        hook_id: 'plan_tier_gate',
        entry_id: firstEntryId,
      },
      { studio: 'motion' },
    );

    expect(openResolutionGate).toHaveBeenCalledTimes(1);
    expect(openResolutionGate).toHaveBeenCalledWith(
      expect.objectContaining({
        resolutionLabel: '2K / 4K',
        studioId: 'ads',
        modality: 'image',
        entryId: firstEntryId,
      }),
    );

    // Subsequent click under v2 keeps the same deduped entry_id instead of rotating to an unviewed ID
    act(() => {
      latestGate!.handleLockedResolutionClick('2K', '2K');
    });
    expect(trackV2ElementClicked).toHaveBeenCalledTimes(2);
    expect(trackV2ElementClicked.mock.calls[1][0].entry_id).toBe(firstEntryId);
    expect(openResolutionGate.mock.calls[1][0].entryId).toBe(firstEntryId);
  });

  it('tracks guest locked resolution click as sign_in and sets signInClickTracked=true on openEntitlementModal', () => {
    useIsKnownCloudGuest.mockReturnValue(true);
    trackV2ElementViewedWithEntryId.mockImplementation((props: { entry_id?: string }) => ({
      status: 'sent',
      entryId: props.entry_id,
    }));

    act(() => {
      root.render(
        <I18nProvider>
          <V2RouteContext.Provider value={{ arrival: { page: 'studio', studio: 'motion', workType: 'motion' }, suppressed: false }}>
            <Harness studioId="ads" open />
          </V2RouteContext.Provider>
        </I18nProvider>,
      );
    });

    act(() => {
      latestGate!.notifyLockedResolutionViewed();
      latestGate!.handleLockedResolutionClick('2K', '2K');
    });

    const viewedEntryId = trackV2ElementViewedWithEntryId.mock.calls[0][0].entry_id;
    expect(trackV2ElementClicked).toHaveBeenCalledWith(
      {
        page: 'studio',
        area: 'composer',
        element: 'sign_in',
        option_value: '2k',
        hook_id: 'plan_tier_gate',
        entry_id: viewedEntryId,
      },
      { studio: 'motion' },
    );
    expect(openEntitlementModal).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'guest',
        hookId: 'studio_res_gate',
        entryId: viewedEntryId,
        signInClickTracked: true,
      }),
    );
  });

  it('suppresses resolution exposure when route context is suppressed', () => {
    act(() => {
      root.render(
        <I18nProvider>
          <V2RouteContext.Provider value={{ arrival: { page: 'studio', studio: 'motion', workType: 'motion' }, suppressed: true }}>
            <Harness studioId="ads" open />
          </V2RouteContext.Provider>
        </I18nProvider>,
      );
    });

    act(() => {
      latestGate!.notifyLockedResolutionViewed();
    });
    expect(trackV2ElementViewedWithEntryId).not.toHaveBeenCalled();
  });
});
