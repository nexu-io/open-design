import { useEffect } from 'react';
import { Button } from 'open-design-ui/button';
import { Tooltip } from './ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import type { CloudAccountSummary } from '../motion/cloudAccountTypes';
import {
  openTeamInvitePage,
  shouldShowSoloTeamInvitePrompt,
  trackTeamInviteViewed,
} from '../motion/teamInvite';
import type { V2ClientEventContext } from '../motion/trackingV2';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import './webPublishCollabRow.css';
import { RiUserAddLine } from 'open-design-ui/icons';

export function WebPublishCollabRow({
  account,
  workId,
  studio,
  workType,
  copied = false,
  suppressed = false,
}: {
  account: CloudAccountSummary | null | undefined;
  workId: string | undefined;
  studio: V2ClientEventContext['studio'];
  workType: V2ClientEventContext['workType'];
  /** Highlights the collab prompt right after the creator copies the share link. */
  copied?: boolean;
  /** Suppresses collab prompt when a higher-priority monetization upsell occupies the popover. */
  suppressed?: boolean;
}) {
  const { t } = useI18n();
  const cloudMode = useCloudDisklessMode();
  const visible = !suppressed && cloudMode && shouldShowSoloTeamInvitePrompt(account);

  useEffect(() => {
    if (!visible) return;
    trackTeamInviteViewed({
      page: 'studio',
      area: 'publish_popover',
      workId,
      viewKey: `publish_popover_invite:${workId ?? 'none'}`,
      ctx: { studio, workType },
    });
  }, [visible, workId, studio, workType]);

  if (!visible) return null;
  const inviteLabel = t('Invite teammates', undefined, 'publish popover');
  return (
    <div
      className="om-web-publish-collab-row"
      data-testid="web-publish-invite-row"
      data-highlighted={copied ? 'true' : undefined}
    >
      <span className="om-web-publish-collab-copy">
        {t('Need to edit together?')}
      </span>
      <Tooltip label={inviteLabel} side="top">
        <Button
          variant="plain"
          type="button"
          className="om-web-publish-collab-btn"
          aria-label={inviteLabel}
          onClick={() => {
            openTeamInvitePage(account, {
              page: 'studio',
              area: 'publish_popover',
              optionValue: copied ? 'invite_teammates_publish_copied' : 'invite_teammates_publish',
              source: copied ? 'publish_copied' : 'publish_popover',
              workId,
              ctx: { studio, workType },
            });
          }}
        >
          <RiUserAddLine size={13} />
          <span>{t('Invite')}</span>
        </Button>
      </Tooltip>
    </div>
  );
}
