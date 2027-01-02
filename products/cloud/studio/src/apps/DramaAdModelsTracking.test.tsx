// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Model } from '../../../shared/gateway';
import { I18nProvider } from '../i18n/I18n';
import * as accountOffer from '../motion/accountOffer';
import * as entitlementModalBus from '../motion/entitlementModalBus';
import * as monetizationGateBus from '../motion/monetization/monetizationGateBus';
import * as pageTracking from '../motion/pageTracking';
import * as trackingV2 from '../motion/trackingV2';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { useDramaAdModels } from './useDramaAdModels';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../motion/AccountSettings', () => ({
  useAccountSummary: vi.fn(),
}));
vi.mock('../motion/useModelDirectory', () => ({
  useModelDirectory: vi.fn(() => ({ data: { providers: [] }, loading: false, checking: false })),
}));
vi.mock('../motion/upgradeRouting', () => ({
  openPlansDialogWith: vi.fn(() => Promise.resolve()),
}));
vi.mock('./useVerifiedDramaCatalog', () => ({
  useVerifiedDramaCatalog: vi.fn(() => ({ imageModels: [], videoModels: [] })),
}));

import { useAccountSummary } from '../motion/AccountSettings';
import { openPlansDialogWith } from '../motion/upgradeRouting';

const LOCKED_PRO_MODEL: Model = {
  id: 'opendesign:sora-2-pro',
  provider: 'opendesign',
  modality: 'video',
  modelId: 'sora-2-pro',
  label: 'Sora 2 Pro',
  source: 'opendesign',
  available: false,
} as unknown as Model;

describe('useDramaAdModels TV checkout attribution', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    monetizationGateBus.closeMonetizationGate();
    setCachedCloudDisklessMode(true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    monetizationGateBus.closeMonetizationGate();
    setCachedCloudDisklessMode(false);
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it('preserves tv studio attribution across team gate, V2 upgrade click, pricing dialog, and external checkout pending state', async () => {
    const v2ClickSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked').mockReturnValue('queued');
    const gateClickSpy = vi.spyOn(pageTracking, 'reportEntitlementGateClick').mockImplementation(() => {});
    const pendingSpy = vi.spyOn(entitlementModalBus, 'markExternalCheckoutPending').mockImplementation(() => {});
    const subUrlSpy = vi.spyOn(accountOffer, 'buildCloudSubscriptionUrl').mockReturnValue('https://example.test/pricing');
    const openPlanSpy = vi.spyOn(monetizationGateBus, 'openPlanGate');

    let triggerGate: ((model: Model, modality: 'image' | 'video') => void) | null = null;
    function Harness() {
      const state = useDramaAdModels({
        activeApp: { slug: 'drama-ad', config: {} } as never,
        bootstrapPresets: [],
        drafts: [],
        activeDraft: undefined,
        runs: [],
        authRequired: false,
      });
      triggerGate = state.openLockedModelGate;
      return null;
    }

    // 1. Team non-owner path opens team plan gate with studioId: 'tv'
    vi.mocked(useAccountSummary).mockReturnValue({
      account: {
        state: 'signed-in',
        activeWorkspace: { workspaceType: 'team', effectiveWriteAccess: 'read_only', role: 'member' },
      },
    } as never);
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <Harness />
        </I18nProvider>,
      );
    });
    await act(async () => {
      triggerGate!(LOCKED_PRO_MODEL, 'video');
    });
    expect(openPlanSpy).toHaveBeenCalledWith(expect.objectContaining({ studioId: 'tv', modality: 'video' }));

    // 2. Owner/personal path keeps tv through V2 click, legacy click, checkout pending, pricing URL, and plans dialog
    vi.mocked(useAccountSummary).mockReturnValue({
      account: { state: 'signed-in', plan: 'free' },
    } as never);
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <Harness />
        </I18nProvider>,
      );
    });
    await act(async () => {
      triggerGate!(LOCKED_PRO_MODEL, 'video');
    });
    expect(v2ClickSpy).toHaveBeenCalledWith(
      expect.objectContaining({ area: 'entitlement_gate', element: 'upgrade', hook_id: 'model_switcher_gate' }),
      { studio: 'tv' },
    );
    expect(gateClickSpy).toHaveBeenCalledWith(
      'creative_studio',
      'open_pricing',
      'model_picker_upgrade',
      expect.objectContaining({ studio_id: 'tv', modality: 'video' }),
    );
    expect(pendingSpy).toHaveBeenCalledWith(
      'model_picker_upgrade',
      expect.any(String),
      { studioId: 'tv', modality: 'video' },
    );
    expect(subUrlSpy).toHaveBeenCalledWith(
      expect.objectContaining({ studioId: 'tv', modality: 'video' }),
      expect.anything(),
      expect.anything(),
    );
    expect(openPlansDialogWith).toHaveBeenCalledWith(expect.objectContaining({ studioId: 'tv', modality: 'video' }));
  });
});
