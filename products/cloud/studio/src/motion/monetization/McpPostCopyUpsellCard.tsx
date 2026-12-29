import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Button } from 'open-design-ui/button';
import type { AccountSummary } from '../../../../shared/provider-directory';
import { useI18n } from '../../i18n/I18n';
import { RiCloseLine } from 'open-design-ui/icons';
import { isDesktopApp, openBillingAndRefreshOnFocus } from '../../utils/platformHost';
import { safeLocalStorage } from '../../utils/safeStorage';
import {
  campaignPricingUrl,
  newCampaignEntryId,
  pricingLinkTargetProps,
  productCampaignSource,
} from '../campaignAttribution';
import type { CloudAccountSummary } from '../cloudAccountTypes';
import { useCheckoutReturnRefresh } from '../entitlementAttribution';
import { markExternalCheckoutPending, useCloudWebMode } from '../entitlementModalBus';
import { trackMotion } from '../tracking';
import { trackV2ElementClicked, trackV2ElementViewed } from '../trackingV2';
import { routeUpgradeClick, type UpgradeDestination } from '../upgradeRouting';
import { normalizePlanTier } from '../yearEndFlagships';
import { resolveWorkspaceBillingNotice } from './monetizationGateBus';
import styles from './McpPostCopyUpsellCard.module.css';

export const E34_MCP_POST_COPY_PLACEMENT_ID = 'cloud_web__mcp_setup__none__all__e34_post_copy';

const DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
const DISMISS_STORAGE_PREFIX = 'od:e34-mcp-post-copy:dismissed-until:';

const KNOWN_MCP_CLIENTS = new Set(['mcp', 'deepseek', 'claude', 'codex', 'desktop', 'cursor', 'chatgpt'] as const);
type TrackedMcpClient = 'mcp' | 'deepseek' | 'claude' | 'codex' | 'desktop' | 'cursor' | 'chatgpt';

function toTrackedMcpClient(raw: string): TrackedMcpClient {
  return (KNOWN_MCP_CLIENTS as Set<string>).has(raw) ? (raw as TrackedMcpClient) : 'mcp';
}

function isFreeOrGoPlanSubscriber(account: AccountSummary | null | undefined): boolean {
  if (!account || account.state !== 'signed-in' || account.billingUnavailable) return false;
  const tier = normalizePlanTier(account.plan);
  return tier === 'free' || tier === 'go';
}

function cooldownKey(account: AccountSummary | null | undefined): string {
  const cloudAccount = account as (AccountSummary & { appUserId?: string }) | null | undefined;
  const id = cloudAccount?.appUserId?.trim() || account?.user?.email?.trim().toLowerCase() || 'anon';
  return `${DISMISS_STORAGE_PREFIX}${id}`;
}

export function isMcpPostCopyUpsellInCooldown(
  account: AccountSummary | null | undefined,
  nowMs = Date.now(),
): boolean {
  try {
    const raw = safeLocalStorage()?.getItem(cooldownKey(account));
    if (!raw) return false;
    const until = Number(raw);
    return Number.isFinite(until) && until > nowMs;
  } catch {
    // fail-open: storage may be disabled in sandboxed or private browsing contexts.
    return false;
  }
}

function markMcpPostCopyUpsellCooldown(
  account: AccountSummary | null | undefined,
  nowMs = Date.now(),
): void {
  try {
    safeLocalStorage()?.setItem(cooldownKey(account), String(nowMs + DISMISS_COOLDOWN_MS));
  } catch {
    // fail-open: in-component dismissed state still hides the card for the active session.
  }
}

export interface McpPostCopyUpsellCardProps {
  /** Increments each time a copy action succeeds; card stays hidden while 0. */
  triggerCount: number;
  account: AccountSummary | null | undefined;
  clientKey?: string;
  compact?: boolean;
}

/**
 * E34: Post-copy lightweight upsell card shown inside MCP setup & PAT token settings.
 * Stays invisible until the user actually copies MCP config/token, shows only to Cloud Web
 * Free/Go workspace owners (hidden for Team non-Owner members), and enforces a 7-day
 * per-account cooldown on dismiss or CTA click.
 */
export function McpPostCopyUpsellCard({
  triggerCount,
  account,
  clientKey = 'mcp',
  compact = false,
}: McpPostCopyUpsellCardProps) {
  const { locale, t } = useI18n();
  const cloudWeb = useCloudWebMode();
  const [dismissedForKey, setDismissedForKey] = useState<string | null>(null);
  const [entryId] = useState(newCampaignEntryId);
  const viewedKeyRef = useRef<string | null>(null);
  const markCheckoutReturn = useCheckoutReturnRefresh(
    'mcp',
    'studio_free_gate',
    { studioId: 'mcp_setup' },
    { enabled: !cloudWeb },
  );

  const isTeamNonOwner = resolveWorkspaceBillingNotice(account as CloudAccountSummary | null | undefined).isTeamNonOwner;
  const activeCooldownKey = cooldownKey(account);
  const dismissed = dismissedForKey === activeCooldownKey;
  const eligible = cloudWeb && triggerCount > 0 && !isTeamNonOwner && isFreeOrGoPlanSubscriber(account);
  const inCooldown = eligible ? isMcpPostCopyUpsellInCooldown(account) : true;
  const visible = eligible && !dismissed && !inCooldown;

  useEffect(() => {
    if (!visible || viewedKeyRef.current === activeCooldownKey) return;
    viewedKeyRef.current = activeCooldownKey;
    trackV2ElementViewed(
      {
        page: 'settings',
        scene: 'mcp',
        area: 'entitlement_gate',
        element: 'upgrade',
        hook_id: 'free_limit_gate',
        entry_id: entryId,
      },
      { studio: 'none', workType: 'none' },
    );
    void trackMotion('surface_view', {
      page_name: 'mcp',
      area: 'entitlement_gate',
      element: 'upgrade',
      hook_id: 'studio_free_gate',
      entry_id: entryId,
    });
  }, [visible, entryId, activeCooldownKey]);

  if (!visible) return null;

  const source = productCampaignSource('header_pricing');
  const buildHref = (persistAuthContext = false) =>
    campaignPricingUrl(locale, source, entryId, {
      hookId: 'studio_free_gate',
      studioId: 'mcp_setup',
      modality: 'all',
      placementId: E34_MCP_POST_COPY_PLACEMENT_ID,
      recommendedPlan: 'plus',
      billingCycle: 'yearly',
      account,
      ...(persistAuthContext ? { persistAuthContext: true } : {}),
    });

  const href = buildHref(false);
  const copy = t('Config copied. Upgrade to Plus to unlock cloud image, video, and audio for your external Agent.');
  const ctaLabel = t('Upgrade to Plus');

  const handleCtaClick = (event: MouseEvent<HTMLAnchorElement>) => {
    markMcpPostCopyUpsellCooldown(account);
    setDismissedForKey(activeCooldownKey);
    event.currentTarget.href = buildHref(true);
    trackV2ElementClicked(
      {
        page: 'settings',
        scene: 'mcp',
        area: 'entitlement_gate',
        element: 'upgrade',
        option_value: 'e34_post_copy',
        hook_id: 'free_limit_gate',
        entry_id: entryId,
      },
      { studio: 'none', workType: 'none' },
    );
    const report = (destination: UpgradeDestination) =>
      void trackMotion('ui_click', {
        page_name: 'mcp',
        area: 'entitlement_gate',
        element: 'open_pricing',
        hook_id: 'studio_free_gate',
        entry_id: entryId,
        destination,
        mcp_client: toTrackedMcpClient(clientKey),
      });
    if (cloudWeb) {
      markExternalCheckoutPending('studio_free_gate', entryId, {
        studioId: 'mcp_setup',
        userPlan: normalizePlanTier(account?.plan),
      });
      report('landing_pricing');
    } else {
      markCheckoutReturn(entryId);
      routeUpgradeClick(event, source, entryId, {
        context: {
          hookId: 'studio_free_gate',
          studioId: 'mcp_setup',
          modality: 'all',
        },
        report,
      });
    }
    if (!event.defaultPrevented && isDesktopApp() && (event.button === 0 || event.button === 1)) {
      event.preventDefault();
      void openBillingAndRefreshOnFocus(event.currentTarget.href);
    }
  };

  const handleDismiss = () => {
    markMcpPostCopyUpsellCooldown(account);
    setDismissedForKey(activeCooldownKey);
    trackV2ElementClicked(
      {
        page: 'settings',
        scene: 'mcp',
        area: 'entitlement_gate',
        element: 'dismiss',
        option_value: 'e34_post_copy_dismiss',
        hook_id: 'free_limit_gate',
        entry_id: entryId,
      },
      { studio: 'none', workType: 'none' },
    );
  };

  return (
    <div
      className={compact ? `${styles.card} ${styles.compact}` : styles.card}
      role="status"
      data-testid="mcp-post-copy-upsell"
      data-placement-id={E34_MCP_POST_COPY_PLACEMENT_ID}
    >
      <div className={styles.lead}>
        <span className={styles.copy}>{copy}</span>
      </div>
      <div className={styles.actions}>
        <a
          className={styles.ctaLink}
          href={href}
          {...(cloudWeb ? { target: '_blank', rel: 'noopener noreferrer' } : pricingLinkTargetProps())}
          data-testid="mcp-post-copy-upsell-cta"
          onClick={handleCtaClick}
          onAuxClick={event => {
            if (event.button === 1) handleCtaClick(event);
          }}
        >
          {ctaLabel}
        </a>
        <Button
          variant="ghost" size="xxs" icon={<RiCloseLine size={14} />}
          type="button"
          aria-label={t('Dismiss')}
          data-testid="mcp-post-copy-upsell-dismiss"
          onClick={handleDismiss}
        />
      </div>
    </div>
  );
}
