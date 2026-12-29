import { useEffect, useState } from 'react';
import { Button } from 'open-design-ui/button';
import type { AccountSummary } from '../../../../shared/provider-directory';
import { toV2MonetizationStudio, type MonetizationStudioId } from '../../../../shared/monetization-studio';
import { Tooltip } from '../../components/ui/Tooltip';
import { useI18n } from '../../i18n/I18n';
import { mapCreativePageToV2Page } from '../../router/routeRegistry';
import { useV2RouteContext } from '../../router/V2RouteContext';
import { useCloudDisklessMode } from '../../utils/cloudRuntime';
import { useAccountSummary } from '../AccountSettings';
import type { CreativePage } from '../exploreTracking';
import {
  TEAM_INVITE_COOLDOWN_KEYS,
  dismissInvitePrompt,
  isInvitePromptDismissed,
  openTeamInvitePage,
  shouldShowSoloTeamInvitePrompt,
  subscribeInvitePromptDismissal,
  trackTeamInviteViewed,
} from '../teamInvite';
import { trackV2ElementClicked } from '../trackingV2';
import { RiCloseLine, RiUserAddLine } from 'open-design-ui/icons';
import './monetizationGate.css';

function accountInviteKey(account?: AccountSummary | null): string {
  if (!account || account.state !== 'signed-in') return 'anonymous';
  const appUserId = (account as AccountSummary & { appUserId?: string | null }).appUserId?.trim();
  const raw = appUserId || account.user?.email?.trim().toLowerCase() || account.user?.name?.trim().toLowerCase();
  return raw || 'signed-in';
}

/**
 * The legacy commercial post-export upgrade bar was retired in #1936 (D9).
 * Sibling collaboration invite prompts should never be suppressed by it.
 */
export function isFirstExportUpsellVisible(_account?: AccountSummary | null): boolean {
  return false;
}

/** No-op compatibility hook retained for tests after retiring the commercial upsell bar. */
export function resetFirstExportUpsellDismissal(): void {}

export interface FirstExportUpsellBarProps {
  studioId: MonetizationStudioId;
  pageName?: CreativePage;
  className?: string;
  /** Suppress the post-export solo team invite bar when a parent surface already renders one (e.g. RenderQueue). */
  suppressCollabInvite?: boolean;
}

/**
 * Post-export solo-workspace collaboration invite bar (#2001).
 * Legacy Free/Go commercial upgrade prompt was retired per #1936 while preserving team invites.
 */
export function FirstExportUpsellBar({
  studioId,
  pageName = 'creative_studio',
  className,
  suppressCollabInvite = false,
}: FirstExportUpsellBarProps) {
  const { t } = useI18n();
  const cloudMode = useCloudDisklessMode();
  const { account } = useAccountSummary({ eager: false });
  const accountKey = accountInviteKey(account);
  const [collabDismissed, setCollabDismissed] = useState(() =>
    isInvitePromptDismissed(TEAM_INVITE_COOLDOWN_KEYS.exportBanner),
  );
  const routeCtx = useV2RouteContext({ page: mapCreativePageToV2Page(pageName) });
  const v2Studio = toV2MonetizationStudio(studioId);

  useEffect(() => {
    const syncCollab = () => setCollabDismissed(isInvitePromptDismissed(TEAM_INVITE_COOLDOWN_KEYS.exportBanner));
    syncCollab();
    return subscribeInvitePromptDismissal(syncCollab);
  }, []);

  const showCollabInvite = Boolean(
    !suppressCollabInvite
      && cloudMode
      && !collabDismissed
      && shouldShowSoloTeamInvitePrompt(account),
  );

  useEffect(() => {
    if (!showCollabInvite || routeCtx.suppressed) return;
    trackTeamInviteViewed({
      page: routeCtx.page,
      ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
      area: 'export_complete',
      viewKey: `export_collab_invite:${studioId}:${accountKey}`,
      ctx: { studio: v2Studio },
    });
  }, [showCollabInvite, routeCtx.suppressed, routeCtx.page, routeCtx.scene, studioId, accountKey, v2Studio]);

  if (!showCollabInvite) return null;

  const inviteLabel = t('Invite teammates', undefined, 'publish popover');
  return (
    <div
      className={[
        'mt-2 flex items-center gap-2.5 rounded-lg border border-border bg-bg-2 px-2.5 py-2 text-step-11 text-text-2',
        className,
      ].filter(Boolean).join(' ')}
      role="region"
      aria-label={inviteLabel}
      data-testid="export-collab-invite-bar"
    >
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <RiUserAddLine size={14} className="shrink-0 text-text-3" />
        <span className="truncate">
          {t('Sharing with teammates? Invite them to collaborate')}
        </span>
      </span>
      <Tooltip label={inviteLabel} side="top">
        <Button
          size="xs"
          variant="plain"
          type="button"
          className="om-collab-invite-btn"
          data-testid="export-collab-invite-btn"
          aria-label={inviteLabel}
          onClick={() => {
            openTeamInvitePage(account, {
              page: routeCtx.page,
              ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
              area: 'export_complete',
              optionValue: 'invite_teammates_export',
              source: 'export_done',
              ctx: { studio: v2Studio },
            });
          }}
        >
          <RiUserAddLine size={13} />
          <span>{t('Invite')}</span>
        </Button>
      </Tooltip>
      <Button
        size="sm"
        variant="plain"
        type="button"
        className="ml-auto shrink-0"
        aria-label={t('Close')}
        onClick={() => {
          trackV2ElementClicked(
            {
              page: routeCtx.page,
              ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
              area: 'export_complete',
              element: 'dismiss',
              option_value: 'invite_teammates_export',
            },
            { studio: v2Studio },
          );
          dismissInvitePrompt(TEAM_INVITE_COOLDOWN_KEYS.exportBanner, 14);
        }}
      >
        <RiCloseLine size={14} />
      </Button>
    </div>
  );
}
