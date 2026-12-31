import { Button } from 'open-design-ui/button';
import type { ChannelPairingRecord, ChannelSummary } from '../../../../shared/channels';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { ChannelPlatformIcon } from '../ChannelPlatformIcon';
import { Toggle } from '../settingsPrimitives';
import { ChannelErrorAlert } from './ChannelErrorAlert';
import { FeishuStartGuide } from './FeishuStartGuide';
import { FeishuVisibilityPopover } from './FeishuVisibilityPopover';
import {
  buildDiscordBotInviteUrl,
  CLOUD_PLATFORM_BY_ID,
  statusLabel,
  statusTone,
} from './channelSettingsConfig';

export type ChannelSavedCardProps = {
  channel: ChannelSummary;
  onDismissGuide?: () => void;
  workspaceName?: string | null;
  busy: boolean;
  savedTestError?: { message: string; code?: string; httpStatus?: number; workspaceName?: string; sameWorkspace?: boolean } | null;
  pairingsOpen: boolean;
  highlightedPairingCode?: string | null;
  confirmingDelete: boolean;
  pairings: ChannelPairingRecord[];
  pairingsLoading: boolean;
  pairingsError: string | null;
  decidingPairingId: string | null;
  creatingInvite: boolean;
  lastInviteCode: string | null;
  onOwnerClaim?: (channel: ChannelSummary, recovery?: ChannelPairingRecord) => Promise<void>;
  onToggleEnabled: (channel: ChannelSummary, enabled: boolean) => Promise<void>;
  onTestSaved: (channel: ChannelSummary) => Promise<void>;
  onTogglePairings: (channelId: string) => Promise<void>;
  onOpenEdit: (channel: ChannelSummary) => void;
  onRequestDelete: (channelId: string) => void;
  onCancelDelete: () => void;
  onConfirmDelete: (channel: ChannelSummary) => Promise<void>;
  onCreateInvite: (channelId: string) => Promise<void>;
  onDecidePairing: (channelId: string, pairingId: string, approved: boolean) => Promise<void>;
  onCopyText: (text: string, feedback: string) => Promise<void>;
};

const PAIRING_ROLE_LABELS: Record<string, string> = {
  owner: 'Owner',
  collaborator: 'Collaborator',
  member: 'Member',
};

export function ChannelSavedCard({
  channel,
  onDismissGuide,
  workspaceName,
  busy,
  savedTestError,
  pairingsOpen,
  highlightedPairingCode,
  confirmingDelete,
  pairings,
  pairingsLoading,
  pairingsError,
  decidingPairingId,
  creatingInvite,
  lastInviteCode,
  onOwnerClaim,
  onToggleEnabled,
  onTestSaved,
  onTogglePairings,
  onOpenEdit,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
  onCreateInvite,
  onDecidePairing,
  onCopyText,
}: ChannelSavedCardProps) {
  const { t } = useI18n();
  const spec = CLOUD_PLATFORM_BY_ID[channel.platform];
  const tone = statusTone(channel);
  const displayChannelName = channel.name === spec.name ? t(spec.name) : channel.name;
  const fieldLabelByKey = new Map<string, string>(spec.fields.map((field) => [field.key, field.label]));
  const botMeta = channel.botIdentity?.botName || channel.botIdentity?.botUsername
    ? `${channel.botIdentity.botName || channel.botIdentity.botUsername}${channel.botIdentity.teamName ? ` · ${channel.botIdentity.teamName}` : ''}`
    : (displayChannelName !== t(spec.name) ? t(spec.name) : null);
  const discordInviteUrl = channel.platform === 'discord'
    ? buildDiscordBotInviteUrl(channel.botIdentity?.botId)
    : null;
  const ownerClaimCode = channel.ownerClaimCode?.code ?? null;
  const resolvedWorkspaceName = channel.workspaceName?.trim() || workspaceName?.trim() || null;

  return (
    <article className="om-channel-saved-card" data-platform={channel.platform}>
      <div className="om-channel-saved-head">
        <div className="om-channel-saved-identity">
          <ChannelPlatformIcon platform={channel.platform} size={20} badge badgeSize={36} />
          <div className="om-channel-saved-copy">
            <div className="om-channel-saved-title-row">
              <h3>{displayChannelName}</h3>
              <span className="om-channel-status-pill" data-tone={tone}>
                <span className="om-channel-status-dot" aria-hidden="true" />
                <span>{t(statusLabel(tone))}</span>
              </span>
            </div>
            {botMeta && <p className="om-channel-saved-meta">{botMeta}</p>}
          </div>
        </div>

        <div className="om-channel-saved-controls">
          <Toggle
            label={channel.enabled ? t('Disable channel') : t('Enable channel')}
            checked={channel.enabled}
            disabled={busy}
            onChange={(checked) => void onToggleEnabled(channel, checked)}
          />
        </div>
      </div>

      {onDismissGuide && channel.platform === 'feishu' && channel.enabled && tone !== 'error' && !ownerClaimCode && (
        <FeishuStartGuide channel={channel} onCopyText={onCopyText} onDismiss={onDismissGuide} />
      )}

      {onOwnerClaim && channel.platform === 'feishu' && (
        <Button type="button" variant="plain" disabled={busy} onClick={() => void onOwnerClaim(channel)}>
          {ownerClaimCode ? t('Revoke and reissue code') : t('Link or replace owner')}
        </Button>
      )}
      {ownerClaimCode && (
        <div className="om-channel-owner-claim" role="status">
          <div className="om-channel-owner-claim-copy">
            <RemixIcon name="shield-check-line" size={15} className="om-channel-owner-claim-icon" />
            <div>
              <strong>{t(channel.platform === 'feishu' ? 'Link your Feishu account as owner' : 'Link your account')}</strong>
              {channel.platform === 'feishu' && <p>{channel.config.ownerRecoverySenderId
                ? t('Send the new code to Odi privately from the confirmed account.')
                : t('Approval only allows collaboration. Already approved? Select “This is my Feishu account” under Pairings & invites.')}</p>}
              <p>{t(channel.platform === 'feishu'
                ? 'Send this code privately to Odi from your Feishu account within 24 hours. Do not share it.'
                : 'Send this code to this bot in DM (valid 24h)')}</p>
            </div>
          </div>
          <div className="om-channel-owner-claim-actions">
            <code className="om-channel-owner-claim-code">{ownerClaimCode}</code>
            <Button
              variant="plain"
              type="button"
              className="om-channels-tonal-btn"
              onClick={() => void onCopyText(ownerClaimCode, t('Pairing code copied'))}
            >
              <RemixIcon name="file-copy-line" size={13} />
              <span>{t('Copy')}</span>
            </Button>
          </div>
        </div>
      )}

      <div className="om-channel-credentials-summary">
        <div className="om-channel-credential-chips">
          {channel.credentials.configuredFields.length > 0 ? (
            channel.credentials.configuredFields.map((fieldKey) => {
              const labelKey = fieldLabelByKey.get(fieldKey);
              return (
                <span key={fieldKey} className="om-channel-configured-pill">
                  <span>{labelKey ? t(labelKey) : fieldKey}</span>
                  {channel.credentials.hints?.[fieldKey] && (
                    <code>{channel.credentials.hints[fieldKey]}</code>
                  )}
                </span>
              );
            })
          ) : (
            <span className="om-muted">{t('No credentials saved')}</span>
          )}
        </div>
      </div>

      <div className="om-channel-binding-summary">
        {resolvedWorkspaceName && (
          <span className="om-channel-workspace-chip" data-workspace-label="true">
            <RemixIcon name="stack-line" size={13} />
            {t('Workspace: {name}', { name: resolvedWorkspaceName })}
          </span>
        )}
        <span>
          <RemixIcon name="user-3-line" size={13} />
          {channel.platform === 'feishu'
            ? [t('Who can use Odi'), t(channel.config.accessPolicy === 'open' ? 'Anyone'
              : channel.config.accessPolicy === 'pairing' ? 'Approval required' : 'Selected members only')].join(' · ')
            : channel.config.accessPolicy === 'pairing'
            ? (channel.config.allowedSenders.length > 0
                ? t('DM: {count} linked', { count: channel.config.allowedSenders.length })
                : t('DM: pairing required'))
            : channel.config.accessPolicy === 'allowlist'
              ? t('DM: allowlist only')
              : t('DM: open to anyone')}
        </span>
        <span>
          <RemixIcon name="group-line" size={13} />
          {channel.config.groupRequireMention
            ? t('Group: @Bot to reply')
            : t('Group: replies to all messages')}
        </span>
      </div>

      {!savedTestError && tone === 'connecting' && channel.lastError ? (
        <p className="om-channel-saved-meta" role="status" data-status-detail="connecting">
          {channel.lastError}
        </p>
      ) : (savedTestError || channel.lastError) && (
        <ChannelErrorAlert
          platform={channel.platform}
          rawMessage={savedTestError?.message ?? channel.lastError}
          code={savedTestError?.code}
          httpStatus={savedTestError?.httpStatus}
          compact
          onOpenGuide={() => onOpenEdit(channel)}
        />
      )}

      <div className="om-channel-saved-actions">
        {discordInviteUrl && (
          <a
            href={discordInviteUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="om-channels-tonal-btn om-channel-link-btn"
          >
            <RemixIcon name="external-link-line" size={13} />
            <span>{t('Invite to server')}</span>
          </a>
        )}
        <Button
          variant="plain"
          type="button"
          className="om-channels-tonal-btn"
          disabled={busy}
          onClick={() => void onTestSaved(channel)}
        >
          <RemixIcon name="plug-line" size={13} />
          <span>{t('Test connection')}</span>
        </Button>
        <Button
          variant="plain"
          type="button"
          className="om-channels-tonal-btn"
          disabled={busy}
          onClick={() => void onTogglePairings(channel.id)}
        >
          <RemixIcon name="user-add-line" size={13} />
          <span>{t('Pairings & invites')}</span>
        </Button>
        <Button
          variant="plain"
          type="button"
          className="om-channels-tonal-btn"
          disabled={busy}
          onClick={() => onOpenEdit(channel)}
        >
          <RemixIcon name="edit-line" size={13} />
          <span>{t('Edit')}</span>
        </Button>

        {confirmingDelete ? (
          <div className="om-channel-revoke-confirm" role="group" aria-label={t('Confirm remove')}>
            <span className="om-channel-revoke-label">{t('Disconnect and remove this bot?')}</span>
            <Button
              variant="plain"
              type="button"
              className="om-channels-danger-btn"
              disabled={busy}
              onClick={() => void onConfirmDelete(channel)}
            >
              {t('Confirm remove')}
            </Button>
            <Button
              variant="plain"
              type="button"
              className="om-channels-tonal-btn"
              disabled={busy}
              onClick={onCancelDelete}
            >
              {t('Cancel')}
            </Button>
          </div>
        ) : (
          <Button
            variant="plain"
            type="button"
            className="om-channels-tonal-btn"
            data-tone="danger"
            disabled={busy}
            onClick={() => onRequestDelete(channel.id)}
          >
            <RemixIcon name="delete-bin-line" size={13} />
            <span>{t('Remove')}</span>
          </Button>
        )}
      </div>

      {pairingsOpen && (
        <div className="om-channel-pairings-drawer" aria-label={t('Pairings & invites')}>
          <div className="om-channel-pairings-head">
            <div>
              <strong>{t('Pairings & invites')}</strong>
              <div className="om-channel-pairings-subtitle-row">
                <p>
                  {t('Share an invite code — teammates send it to this bot in DM or @mention it in a group.')}
                </p>
                {channel.platform === 'feishu' && (
                  <FeishuVisibilityPopover
                    domain={channel.config.domain === 'lark' ? 'lark' : 'feishu'}
                    triggerLabel={t("Teammates can't find it?")}
                  />
                )}
              </div>
            </div>
            <Button
              variant="plain"
              type="button"
              className="om-channels-tonal-btn"
              disabled={creatingInvite}
              onClick={() => void onCreateInvite(channel.id)}
            >
              <RemixIcon name="link" size={13} />
              <span>{t('New invite code')}</span>
            </Button>
          </div>

          {pairingsLoading ? (
            <p className="om-muted">{t('Loading pairing requests…')}</p>
          ) : pairingsError ? (
            <div className="om-channel-feedback" role="alert" data-tone="error">
              <p>{pairingsError}</p>
            </div>
          ) : pairings.length === 0 ? (
            <p className="om-muted">{t('No pairing requests or invite codes yet.')}</p>
          ) : (
            <div className="om-channel-pairings-list">
              {pairings.map((pairing) => {
                const deciding = decidingPairingId === pairing.id;
                const canDecide = pairing.status === 'pending' && Boolean(pairing.externalSenderId);
                const canCopyCode = pairing.status === 'pending' && !pairing.externalSenderId;
                const isFresh = Boolean(lastInviteCode && pairing.code === lastInviteCode);
                const isHighlighted = Boolean(
                  highlightedPairingCode
                  && pairing.code.toUpperCase() === highlightedPairingCode.toUpperCase(),
                );
                const badgeStatus = canCopyCode ? 'unused' : pairing.status;
                const badgeLabel = canCopyCode
                  ? t('Unused', undefined, 'channel pairing')
                  : pairing.status === 'pending'
                    ? t('Needs approval')
                    : pairing.status === 'approved'
                      ? t('Approved')
                      : pairing.status === 'rejected'
                        ? t('Rejected')
                        : pairing.status === 'used'
                          ? t('Used')
                          : pairing.status === 'expired'
                            ? t('Expired')
                            : t(pairing.status);
                return (
                  <div
                    key={pairing.id}
                    className="om-channel-pairing-row"
                    data-status={badgeStatus}
                    data-fresh={isFresh ? 'true' : undefined}
                    data-highlighted={isHighlighted ? 'true' : undefined}
                  >
                    <div className="om-channel-pairing-copy">
                      <div className="om-channel-pairing-head">
                        <code>{pairing.code}</code>
                        {isHighlighted && (
                          <span className="om-channel-pairing-match-pill">
                            {t('Matched code')}
                          </span>
                        )}
                        <span>
                          {pairing.externalSenderName
                            || pairing.externalSenderId
                            || (PAIRING_ROLE_LABELS[pairing.role] ? t(PAIRING_ROLE_LABELS[pairing.role]!) : pairing.role)}
                        </span>
                        <span className="om-channel-pairing-status" data-status={badgeStatus}>
                          {badgeLabel}
                        </span>
                      </div>
                    </div>
                    {onOwnerClaim && channel.platform === 'feishu' && !channel.config.ownerSenderId
                      && pairing.kind === 'pairing_request' && pairing.status === 'approved' && pairing.externalSenderId
                      && channel.config.collaboratorSenders?.includes(pairing.externalSenderId)
                      && channel.config.allowedSenders.includes(pairing.externalSenderId) && (
                      <Button variant="plain" type="button" disabled={busy}
                        onClick={() => void onOwnerClaim(channel, pairing)}>
                        {t('This is my Feishu account')}
                      </Button>
                    )}
                    {canDecide && (
                      <div className="om-channel-pairing-actions">
                        <Button
                          variant="plain"
                          type="button"
                          className="om-channels-primary-btn"
                          disabled={deciding}
                          onClick={() => void onDecidePairing(channel.id, pairing.id, true)}
                        >
                          {t('Approve', undefined, 'channel pairing')}
                        </Button>
                        <Button
                          variant="plain"
                          type="button"
                          className="om-channels-tonal-btn"
                          data-tone="danger"
                          disabled={deciding}
                          onClick={() => void onDecidePairing(channel.id, pairing.id, false)}
                        >
                          {t('Reject')}
                        </Button>
                      </div>
                    )}
                    {canCopyCode && (
                      <div className="om-channel-pairing-actions">
                        <Button
                          variant="plain"
                          type="button"
                          className="om-channels-tonal-btn"
                          onClick={() => void onCopyText(pairing.code, t('Pairing code copied'))}
                        >
                          <RemixIcon name="file-copy-line" size={13} />
                          <span>{t('Copy')}</span>
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </article>
  );
}
