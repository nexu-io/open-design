// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../i18n/I18n';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { safeLocalStorage } from '../../utils/safeStorage';
import {
  FirstExportUpsellBar,
  isFirstExportUpsellVisible,
  resetFirstExportUpsellDismissal,
} from './FirstExportUpsellBar';

const mocks = vi.hoisted(() => ({
  account: { state: 'signed-in', plan: 'free', billingUnavailable: false } as Record<string, unknown>,
  trackV2ElementViewed: vi.fn(),
  trackV2ElementClicked: vi.fn(),
}));

vi.mock('../AccountSettings', () => ({
  useAccountSummary: () => ({ account: mocks.account, refresh: vi.fn() }),
}));

vi.mock('../trackingV2', () => ({
  getV2ActivePageContext: () => null,
  trackV2ElementViewed: mocks.trackV2ElementViewed,
  trackV2ElementClicked: mocks.trackV2ElementClicked,
}));

describe('FirstExportUpsellBar (team-invite-only after #1936 commercial retirement)', () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
    resetFirstExportUpsellDismissal();
    setCachedCloudDisklessMode(null);
    safeLocalStorage()?.clear();
    mocks.account = { state: 'signed-in', appUserId: 'user-a', plan: 'free', billingUnavailable: false };
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    host.remove();
  });

  it('never renders the retired commercial upsell bar and always reports commercial visibility false', async () => {
    expect(isFirstExportUpsellVisible(mocks.account as never)).toBe(false);
    await act(async () => {
      root.render(
        <I18nProvider>
          <FirstExportUpsellBar studioId="motion" pageName="studio" />
        </I18nProvider>,
      );
    });
    expect(host.querySelector('[data-testid="first-export-upsell-bar"]')).toBeNull();
    expect(host.querySelector('[data-testid="export-collab-invite-bar"]')).toBeNull();
  });

  it('shows the #2001 solo team invite bar for hosted solo workspace owners (Free or Plus) unless suppressed', async () => {
    setCachedCloudDisklessMode(true);
    mocks.account = {
      state: 'signed-in',
      appUserId: 'user-solo',
      plan: 'free',
      consoleUrl: 'https://apps.open-design.ai',
      activeWorkspace: {
        id: 'ws-1',
        externalWorkspaceId: 'ext-ws-1',
        role: 'owner',
        memberCount: 1,
      },
      billingUnavailable: false,
    };

    await act(async () => {
      root.render(
        <I18nProvider>
          <FirstExportUpsellBar studioId="game" pageName="creative_studio" />
        </I18nProvider>,
      );
    });
    expect(host.querySelector('[data-testid="first-export-upsell-bar"]')).toBeNull();
    expect(host.querySelector('[data-testid="export-collab-invite-bar"]')).not.toBeNull();

    await act(async () => {
      root.render(
        <I18nProvider>
          <FirstExportUpsellBar studioId="game" pageName="creative_studio" suppressCollabInvite />
        </I18nProvider>,
      );
    });
    expect(host.querySelector('[data-testid="export-collab-invite-bar"]')).toBeNull();
  });
});
