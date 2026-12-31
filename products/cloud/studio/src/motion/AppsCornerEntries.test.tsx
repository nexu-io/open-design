// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, type Locale } from '../i18n/I18n';
import type { CloudAccountSummary } from './cloudAccountTypes';
import { HelpMenu, StageTopRightBar } from './AppsCornerEntries';
import { useCommunityLink } from './CommunityLink';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const hostedAccount = {
  state: 'signed-in',
  appUserId: 'usr_test',
  activeWorkspace: { id: 'workspace', slug: 'test', name: 'Test', role: 'owner', externalWorkspaceId: 'ws_test' },
  balance: '100.00',
  consoleUrl: 'https://open-design.ai/cloud',
} as const;

let mockAccount: CloudAccountSummary | null = null;

vi.mock('./AccountSettings', () => ({
  useAccountSummary: () => ({ account: mockAccount, refresh: vi.fn() }),
}));

vi.mock('./campaignAttribution', async importOriginal => ({
  ...await importOriginal<typeof import('./campaignAttribution')>(),
  campaignPricingHref: () => 'https://open-design.ai/pricing/',
  newCampaignEntryId: () => 'test-entry-id',
  pricingLinkTargetProps: () => ({ target: '_blank', rel: 'noopener noreferrer' }),
  productCampaignSource: () => 'header_pricing',
  useBlackFridayActive: () => true,
}));

vi.mock('./entitlementAttribution', () => ({
  readActiveTemplateAttribution: () => ({}),
  templateTrackingIds: () => ({}),
  useCheckoutReturnRefresh: () => vi.fn(),
}));

vi.mock('./entitlementModalBus', () => ({
  useCloudWebMode: () => true,
}));

vi.mock('./yearEndTracking', () => ({
  reportYearEndView: vi.fn(),
  reportYearEndViewV2: vi.fn(),
  useYearEndExposure: () => (cb: () => void) => cb(),
  yearEndExposureKey: (_fields: unknown, id: string) => id,
  yearEndFields: () => ({}),
}));

vi.mock('./trackingV2', () => ({
  trackV2ElementClicked: vi.fn(),
  trackV2ElementViewed: vi.fn(),
  readActiveV2PageContext: () => null,
}));

vi.mock('./tracking', () => ({
  trackMotion: vi.fn(),
}));

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function renderTopRightBar(account: CloudAccountSummary | null, locale: Locale): HTMLElement {
  mockAccount = account;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root!.render(
      <I18nProvider initialLocale={locale}>
        <StageTopRightBar trackingPage="explore" />
      </I18nProvider>,
    );
  });
  return container.querySelector<HTMLElement>('[data-testid="stage-topbar-monetization"]')!;
}

it('moves floating Help without opening its menu and still accepts a click after a drag', async () => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const app = createRoot(host);
  try {
    await act(async () => app.render(<I18nProvider initialLocale="en"><HelpMenu /></I18nProvider>));
    const widget = host.querySelector<HTMLElement>('[data-testid="floating-help-widget"]')!;
    const button = widget.querySelector('button')!;
    button.setPointerCapture = vi.fn();
    const pointer = (type: string, x: number) => act(() => {
      button.dispatchEvent(new PointerEvent(type, {
        bubbles: true, cancelable: true, isPrimary: true, pointerId: 1, button: 0, clientX: x, clientY: 100,
      }));
    });
    const click = () => act(() => {
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
    });
    pointer('pointerdown', 100);
    pointer('pointermove', 102);
    expect(widget.style.right).toBe('');
    pointer('pointermove', 180);
    // A real drag releases the initial bottom-right anchor.
    expect(widget.style.right).toBe('auto');
    expect(widget.style.bottom).toBe('auto');
    pointer('lostpointercapture', 180);
    click();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    pointer('pointerdown', 180);
    pointer('lostpointercapture', 180);
    click();
    expect(button.getAttribute('aria-expanded')).toBe('true');
  } finally {
    act(() => app.unmount());
    host.remove();
  }
});

describe('StageTopRightBar single commercial entry', () => {
  afterEach(() => {
    if (root) {
      act(() => {
        root!.unmount();
      });
      root = null;
    }
    if (container) {
      container.remove();
      container = null;
    }
    mockAccount = null;
  });

  it('omits Pricing while the top bar has no account', () => {
    const bar = renderTopRightBar(null, 'en');
    expect(bar.querySelector('a[data-campaign]')).toBeNull();
  });

  it('keeps only the Enterprise Token link and a single Upgrade pill with localized 4 折 in zh-CN', () => {
    const bar = renderTopRightBar(
      { ...hostedAccount, plan: 'pro' },
      'zh-CN',
    );
    const apiLink = bar.querySelector('[data-testid="topbar-router-link"]');
    expect(apiLink?.textContent).toBe('企业Token');
    expect(apiLink?.getAttribute('aria-label')).toBe('企业Token');
    expect(apiLink?.querySelector('svg')).not.toBeNull();
    expect(bar.querySelector('[data-testid="topbar-yearend-gift"]')).toBeNull();
    expect(bar.querySelector('[data-testid="topbar-balance-upgrade"]')).toBeNull();
    const pricingLink = bar.querySelector<HTMLAnchorElement>('a[data-campaign="year-end"]');
    expect(pricingLink).not.toBeNull();
    expect(pricingLink!.textContent).toContain('升级');
    expect(pricingLink!.textContent).toContain('4 折');
    expect(pricingLink!.textContent).not.toContain('-60%');
  });

  it('shows Router, Upgrade and 60% off in English', () => {
    const bar = renderTopRightBar(
      { ...hostedAccount, plan: 'pro' },
      'en',
    );
    const routerLink = bar.querySelector('[data-testid="topbar-router-link"]');
    expect(routerLink?.textContent).toBe('Router');
    expect(routerLink?.getAttribute('aria-label')).toBe('Router');
    const pricingLink = bar.querySelector<HTMLAnchorElement>('a[data-campaign="year-end"]');
    expect(pricingLink).not.toBeNull();
    expect(pricingLink!.textContent).toContain('Upgrade');
    expect(pricingLink!.textContent).toContain('60% off');
    expect(pricingLink!.textContent).not.toContain('-60%');
  });

  it('falls back to plain Pricing without discount badge for Ultra accounts', () => {
    const bar = renderTopRightBar(
      { ...hostedAccount, plan: 'ultra' },
      'zh-CN',
    );
    const pricingLink = bar.querySelector<HTMLAnchorElement>('a[data-campaign="standard"]');
    expect(pricingLink).not.toBeNull();
    expect(pricingLink!.textContent).toBe('定价');
    expect(pricingLink!.textContent).not.toContain('4 折');
  });

  it('hides the header Upgrade/Pricing entry for team workspace non-owners (OPEND-9135)', () => {
    const bar = renderTopRightBar(
      {
        state: 'signed-in',
        appUserId: 'usr_team',
        plan: 'free',
        balance: '0.00',
        consoleUrl: 'https://open-design.ai/cloud',
        activeWorkspace: {
          id: 'ws-team-1',
          externalWorkspaceId: 'ws_team',
          slug: 'team-plus',
          name: 'Team plus',
          role: 'editor',
          workspaceType: 'team',
        },
      },
      'zh-CN',
    );
    expect(bar.querySelector('a[data-campaign]')).toBeNull();
    expect(bar.textContent).not.toContain('升级');
    expect(bar.textContent).not.toContain('4 折');
  });
});

describe('OPEND-8792: useCommunityLink uses OpenDesign branding instead of OpenMotion', () => {
  afterEach(() => {
    if (root) {
      act(() => {
        root!.unmount();
      });
      root = null;
    }
    if (container) {
      container.remove();
      container = null;
    }
  });

  function CommunityProbe() {
    const community = useCommunityLink();
    return <span data-testid="community-probe">{community.label}</span>;
  }

  function renderCommunityLabel(locale: Locale): string {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root!.render(
        <I18nProvider initialLocale={locale}>
          <CommunityProbe />
        </I18nProvider>,
      );
    });
    return container.querySelector('[data-testid="community-probe"]')?.textContent ?? '';
  }

  it('uses OpenDesign Feishu branding in zh-CN without legacy OpenMotion text', () => {
    const label = renderCommunityLabel('zh-CN');
    expect(label).toBe('加入 OpenDesign 飞书群');
    expect(label).not.toContain('OpenMotion');
  });

  it('uses OpenDesign Discord branding in English without legacy OpenMotion text', () => {
    const label = renderCommunityLabel('en');
    expect(label).toBe('Join OpenDesign on Discord');
    expect(label).not.toContain('OpenMotion');
  });
});
