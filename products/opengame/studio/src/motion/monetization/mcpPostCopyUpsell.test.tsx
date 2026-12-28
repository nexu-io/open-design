// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountSummary } from '../../../../shared/provider-directory';
import { I18nProvider } from '../../i18n/I18n';
import { preloadAllLocales } from '../../i18n/messages';
import { setCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { safeLocalStorage, safeSessionStorage } from '../../utils/safeStorage';
import { consumeExternalCheckoutPending } from '../entitlementModalBus';
import {
  E34_MCP_POST_COPY_PLACEMENT_ID,
  McpPostCopyUpsellCard,
  isMcpPostCopyUpsellInCooldown,
} from './McpPostCopyUpsellCard';

const mockState = vi.hoisted(() => ({
  cloudWeb: true,
  checkoutHook: vi.fn(),
  markCheckoutReturn: vi.fn(),
}));

vi.mock('../entitlementModalBus', async importOriginal => {
  const actual = await importOriginal<typeof import('../entitlementModalBus')>();
  return { ...actual, useCloudWebMode: () => mockState.cloudWeb };
});

vi.mock('../entitlementAttribution', async importOriginal => {
  const actual = await importOriginal<typeof import('../entitlementAttribution')>();
  return {
    ...actual,
    useCheckoutReturnRefresh: (...args: Parameters<typeof actual.useCheckoutReturnRefresh>) => {
      mockState.checkoutHook(...args);
      return mockState.markCheckoutReturn;
    },
  };
});

vi.mock('../tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('../trackingV2', async importOriginal => {
  const actual = await importOriginal<typeof import('../trackingV2')>();
  return {
    ...actual,
    trackV2ElementViewed: vi.fn(),
    trackV2ElementClicked: vi.fn(),
  };
});

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const FREE_ACCOUNT: AccountSummary = {
  state: 'signed-in',
  plan: 'free',
  balance: '0.1',
  user: { name: 'Free User', email: 'free@example.com' },
};

const GO_ACCOUNT: AccountSummary = {
  state: 'signed-in',
  plan: 'go',
  billingInterval: 'month',
  balance: '0',
  user: { name: 'Go User', email: 'go@example.com' },
};

const PLUS_ACCOUNT: AccountSummary = {
  state: 'signed-in',
  plan: 'plus',
  billingInterval: 'month',
  balance: '10',
  user: { name: 'Plus User', email: 'plus@example.com' },
};

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  safeLocalStorage()?.clear();
  safeSessionStorage()?.clear();
  consumeExternalCheckoutPending();
  mockState.checkoutHook.mockClear();
  mockState.markCheckoutReturn.mockClear();
  await preloadAllLocales();
  mockState.cloudWeb = true;
  setCachedCloudDisklessMode(true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  setCachedCloudDisklessMode(false);
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

async function render(node: ReactNode, locale: 'zh-CN' | 'en' = 'zh-CN') {
  await act(async () => {
    root.render(<I18nProvider initialLocale={locale}>{node}</I18nProvider>);
  });
}

describe('E34 McpPostCopyUpsellCard', () => {
  it('stays hidden before copy, hides for Plus+, reveals for Free/Go with strict 2B URL, and enforces per-account 7-day cooldown', async () => {
    await render(<McpPostCopyUpsellCard triggerCount={0} account={FREE_ACCOUNT} clientKey="codex" />);
    expect(container.querySelector('[data-testid="mcp-post-copy-upsell"]')).toBeNull();

    await render(<McpPostCopyUpsellCard triggerCount={1} account={PLUS_ACCOUNT} clientKey="codex" />);
    expect(container.querySelector('[data-testid="mcp-post-copy-upsell"]')).toBeNull();

    await render(<McpPostCopyUpsellCard triggerCount={1} account={GO_ACCOUNT} clientKey="codex" />);
    const goCard = container.querySelector('[data-testid="mcp-post-copy-upsell"]');
    expect(goCard?.getAttribute('data-placement-id')).toBe(E34_MCP_POST_COPY_PLACEMENT_ID);
    expect(goCard?.textContent).toContain('配置已复制');
    const cta = container.querySelector('[data-testid="mcp-post-copy-upsell-cta"]') as HTMLAnchorElement;
    const url = new URL(cta.href, 'https://apps.open-design.ai');
    expect(url.searchParams.get('od_placement_id')).toBe(E34_MCP_POST_COPY_PLACEMENT_ID);
    expect(url.searchParams.get('plan')).toBe('plus');
    expect(url.searchParams.get('billing_cycle')).toBe('yearly');
    expect(mockState.checkoutHook).toHaveBeenLastCalledWith(
      'mcp',
      'studio_free_gate',
      { studioId: 'mcp_setup' },
      { enabled: false },
    );

    const dismissBtn = container.querySelector('[data-testid="mcp-post-copy-upsell-dismiss"]') as HTMLButtonElement;
    await act(async () => {
      dismissBtn.click();
    });
    expect(container.querySelector('[data-testid="mcp-post-copy-upsell"]')).toBeNull();
    expect(isMcpPostCopyUpsellInCooldown(GO_ACCOUNT)).toBe(true);
    expect(isMcpPostCopyUpsellInCooldown(FREE_ACCOUNT)).toBe(false);

    // Switching to another account is not blocked by previous account's dismiss state.
    await render(<McpPostCopyUpsellCard triggerCount={1} account={FREE_ACCOUNT} clientKey="claude" />);
    expect(container.querySelector('[data-testid="mcp-post-copy-upsell"]')).toBeTruthy();
  });

  it('arms the hosted checkout return and hides immediately after a Cloud Web CTA click', async () => {
    await render(<McpPostCopyUpsellCard triggerCount={1} account={FREE_ACCOUNT} clientKey="codex" />);
    const cta = container.querySelector('[data-testid="mcp-post-copy-upsell-cta"]') as HTMLAnchorElement;
    expect(cta.target).toBe('_blank');
    cta.addEventListener('click', event => event.preventDefault());
    await act(async () => {
      cta.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
    });

    expect(mockState.markCheckoutReturn).not.toHaveBeenCalled();
    expect(consumeExternalCheckoutPending()).toEqual({
      hookId: 'studio_free_gate',
      entryId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
      attribution: { studioId: 'mcp_setup', userPlan: 'free' },
    });
    expect(container.querySelector('[data-testid="mcp-post-copy-upsell"]')).toBeNull();
    expect(isMcpPostCopyUpsellInCooldown(FREE_ACCOUNT)).toBe(true);
  });

  it('stays hidden for Team non-Owner members even on Free/Go workspaces after copy', async () => {
    const teamMemberAccount = {
      ...FREE_ACCOUNT,
      activeWorkspace: {
        id: 'ws_team_1',
        name: 'Design Team',
        workspaceType: 'team' as const,
        role: 'member' as const,
      },
    };
    await render(<McpPostCopyUpsellCard triggerCount={1} account={teamMemberAccount} clientKey="codex" />);
    expect(container.querySelector('[data-testid="mcp-post-copy-upsell"]')).toBeNull();
  });
});
