import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { RiExternalLinkLine, RiFlashlightLine } from 'open-design-ui/icons';
import { useI18n } from '../i18n/I18n';
import * as tracking from './pageTracking';
import { clearActiveTemplateAttribution, setPendingAttribution, type EntryAttribution } from './entitlementAttribution';
import { saveUpgradeIntent } from './upgradeIntent';
import { trackV2ElementClicked, trackV2ElementViewedWithEntryId } from './trackingV2';
import { normalizeHookId } from '../../../tracking/v2/contract.ts';
import type { V2Area } from '../../../tracking/v2/enums.ts';
import type { CloudAccountSummary } from './cloudAccountTypes';
import { resolveWorkspaceBillingNotice } from './monetization/monetizationGateBus';
import { teamNonOwnerGateNoticeCopy } from './monetization/monetizationGateCopy';

type McpAccountLanding = {
  hookId: 'mcp_balance_low' | 'mcp_plan_upgrade';
  entryId: string;
  placementId?: string;
};

const MCP_LANDING_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MCP_LANDING_PLACEMENT_RE = /^[A-Za-z0-9_-]{1,128}$/;

function parseMcpAccountLanding(search: string, fallbackEntryId?: string): McpAccountLanding | null {
  try {
    const params = new URLSearchParams(search);
    const rawHook = params.get('hook_id')?.trim();
    if (rawHook !== 'mcp_balance_low' && rawHook !== 'mcp_plan_upgrade') return null;
    const rawEntryId = params.get('od_entry_id')?.trim() ?? params.get('entry_id')?.trim();
    const strippedEntryId = rawEntryId?.replace(/^[a-z]+-(?=[0-9a-f]{8}-)/i, '');
    const entryId =
      strippedEntryId && MCP_LANDING_UUID_RE.test(strippedEntryId)
        ? strippedEntryId
        : (fallbackEntryId ?? tracking.newTrackingId());
    const rawPlacement = params.get('od_placement_id')?.trim();
    const placementId = rawPlacement && MCP_LANDING_PLACEMENT_RE.test(rawPlacement) ? rawPlacement : undefined;
    return {
      hookId: rawHook,
      entryId,
      ...(placementId ? { placementId } : {}),
    };
  } catch {
    // fail-open: ignore malformed query string on /account landing
    return null;
  }
}

export function McpAccountRecoveryBanner({
  account,
  signedIn,
  busy,
  subscription,
  fallbackLink,
  onOpenBilling,
  onStartSignIn,
}: {
  account?: CloudAccountSummary | null;
  signedIn: boolean;
  busy: boolean;
  subscription: boolean;
  fallbackLink: ReactNode;
  onOpenBilling: (attribution: EntryAttribution, billing: 'plan' | 'recharge') => void;
  onStartSignIn: (attribution: EntryAttribution, options: { v2Area: V2Area }) => void;
}) {
  const { t } = useI18n();
  const entryIdRef = useRef<string | undefined>(undefined);
  const viewedEntryIdRef = useRef<string | undefined>(undefined);
  const locationSearch = typeof window !== 'undefined' ? window.location.search : '';
  const landing = useMemo(() => {
    entryIdRef.current ??= tracking.newTrackingId();
    return parseMcpAccountLanding(locationSearch, entryIdRef.current);
  }, [locationSearch]);

  const billingNotice = resolveWorkspaceBillingNotice(account);
  const isTeamNonOwner = signedIn && billingNotice.isTeamNonOwner;

  useEffect(() => {
    if (!landing) return;
    // Clear any stale template/game/hub session context so MCP recovery URLs never mix unrelated template IDs.
    clearActiveTemplateAttribution();
    const context = {
      studioId: 'mcp',
      modality: 'all' as const,
      ...(landing.placementId ? { placementId: landing.placementId } : {}),
    };
    setPendingAttribution('sign_in', landing.hookId, landing.entryId, context);
    setPendingAttribution('subscription', landing.hookId, landing.entryId, context);
    if (viewedEntryIdRef.current === landing.entryId) return;
    viewedEntryIdRef.current = landing.entryId;
    const v2HookId = normalizeHookId(landing.hookId) ?? 'insufficient_balance_gate';
    trackV2ElementViewedWithEntryId(
      {
        page: 'account',
        area: 'entitlement_gate',
        element: 'banner',
        hook_id: v2HookId,
        entry_id: landing.entryId,
      },
      { studio: 'none', viewKey: `mcp_recovery:${landing.entryId}` },
    );
    tracking.reportEntitlementGateView('settings', landing.hookId, {
      studio_id: 'mcp',
      entry_id: landing.entryId,
    });
  }, [landing]);

  if (!landing) return null;

  const attribution: EntryAttribution = {
    hookId: landing.hookId,
    entryId: landing.entryId,
    studioId: 'mcp',
    modality: 'all',
    ...(landing.placementId ? { placementId: landing.placementId } : {}),
  };

  const handleCta = () => {
    const v2HookId = normalizeHookId(landing.hookId) ?? 'insufficient_balance_gate';
    const isRecharge = landing.hookId === 'mcp_balance_low';
    const billing: 'plan' | 'recharge' = isRecharge ? 'recharge' : 'plan';
    if (signedIn) {
      trackV2ElementClicked(
        {
          page: 'account',
          area: 'entitlement_gate',
          element: isRecharge ? 'recharge' : 'upgrade',
          option_value: landing.hookId,
          ...(isRecharge ? {} : { nav_target: 'pricing' as const }),
          hook_id: v2HookId,
          entry_id: landing.entryId,
        },
        { studio: 'none' },
      );
      tracking.reportEntitlementGateClick('settings', 'open_pricing', landing.hookId, {
        studio_id: 'mcp',
        entry_id: landing.entryId,
      });
      onOpenBilling(attribution, billing);
      return;
    }
    trackV2ElementClicked(
      {
        page: 'account',
        area: 'entitlement_gate',
        element: 'sign_in',
        option_value: landing.hookId,
        hook_id: v2HookId,
        entry_id: landing.entryId,
      },
      { studio: 'none' },
    );
    tracking.reportEntitlementGateClick('settings', 'start_sign_in', landing.hookId, {
      studio_id: 'mcp',
      entry_id: landing.entryId,
    });
    saveUpgradeIntent({ ...attribution, billing }, 'upgrade_sign_in_retry');
    onStartSignIn(attribution, { v2Area: 'entitlement_gate' });
  };

  return (
    <section
      className="rounded-(--od-radius-lg) bg-(--od-inset) border border-(--od-border) flex flex-wrap items-center justify-between gap-3"
      style={{ padding: 'var(--od-space-16)' }}
      role="status"
      data-testid="mcp-upgrade-handoff-banner"
      data-mcp-hook={landing.hookId}
      data-placement-id={landing.placementId}
    >
      <div className="om-account-models-copy flex-1 min-w-55">
        <h2 className="text-(length:--od-text-heading) font-medium text-(--od-strong)">
          {landing.hookId === 'mcp_balance_low'
            ? t('Top up credits to continue MCP generation')
            : t('Upgrade to Plus or above for multimodal MCP')}
        </h2>
        <p className="text-(--od-muted)" data-quiet>
          {isTeamNonOwner
            ? teamNonOwnerGateNoticeCopy(billingNotice.workspaceName, false, t)
            : landing.hookId === 'mcp_balance_low'
              ? t('Your OpenDesign balance or plan quota ran out during an MCP media request. Top up or upgrade your plan, then retry in your Agent.')
              : t('Your current plan does not include this multimodal model. Upgrade to Plus or above, then retry in your Agent.')}
        </p>
      </div>
      {!isTeamNonOwner && (
        <div className="flex items-center gap-2 shrink-0">
          <Button
            variant="primary" type="button" data-primary
            data-testid="mcp-upgrade-handoff-cta"
            disabled={busy}
            icon={<RiFlashlightLine size={15} />}
            loading={!signedIn && busy}
            onClick={handleCta}
          >
            {signedIn
              ? (landing.hookId === 'mcp_balance_low' ? t('Top up or upgrade') : t('Upgrade plan'))
              : (landing.hookId === 'mcp_balance_low' ? t('Sign in to top up or upgrade') : t('Sign in to upgrade'))}
            <RiExternalLinkLine size={15} />
          </Button>
          {!subscription && fallbackLink}
        </div>
      )}
    </section>
  );
}
