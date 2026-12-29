import { Fragment, type RefObject } from 'react';
import { Button } from 'open-design-ui/button';
import { CHANNEL_PLATFORM_CATALOG, type ChannelPlatform } from '../../../../shared/channels';
import type {
  PersonalAgentActionButton,
  PersonalAgentMessage,
  PersonalAgentMessageReplyRef,
} from '../../../../shared/personal-agent';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { campaignRechargeUrl } from '../campaignAttribution';
import type { TurnBillingNotice } from './usePersonalAgentActions';
import { ChannelPlatformIcon } from '../ChannelPlatformIcon';
import { OdiMiniIcon, PersonalAgentAvatar, type AgentExpression } from '../PersonalAgentAvatar';
import { SettingsLoading } from '../settingsPrimitives';
import { PersonalAgentMessageBubble } from './PersonalAgentMessageBubble';
import { formatDividerTimestamp } from './drawerHelpers';
import {
  formatMessageFullTime,
  formatMessageHoverTime,
  navigateInternal,
  shouldShowTimestamp,
} from './personalAgentHelpers';

type PersonalAgentChatStreamProps = {
  streamRef: RefObject<HTMLDivElement | null>;
  loading: boolean;
  hasState: boolean;
  messages: PersonalAgentMessage[];
  billingNotice: TurnBillingNotice | null;
  pendingUserText: string | null;
  pendingReplyTo: PersonalAgentMessageReplyRef | null;
  pendingBaselineCount: number;
  hasMoreOlder: boolean;
  loadingOlder: boolean;
  olderRemainingCount: number;
  displayName: string;
  avatarExpression: AgentExpression;
  statusText: string;
  statusDot: string;
  highlightedMsgId: string | null;
  copiedMsgId: string | null;
  savedMsgId: string | null;
  activeWorkerChatId: string | null;
  busySessionId: string | null;
  sending: boolean;
  enabledChannelCount: number;
  uniqueActivePlatforms: ChannelPlatform[];
  onPickPlatform: (platform: ChannelPlatform) => void;
  onManageChannels: () => void;
  onLoadOlderMessages: () => void;
  onCopyMessage: (msg: PersonalAgentMessage) => void;
  onCopyCode: (code: string) => void;
  onToggleReaction: (msgId: string, emoji: string) => void;
  onReplyMessage: (msg: PersonalAgentMessage) => void;
  onJumpToMessage: (msgId: string) => void;
  onReuseMessage: (text: string) => void;
  onResendMessage: (text: string) => void;
  onSaveMessageToMemory: (msg: PersonalAgentMessage) => void;
  onActionButton: (btn: PersonalAgentActionButton) => void;
  onCopyLink: (url: string) => void;
};

export function PersonalAgentChatStream({
  streamRef,
  loading,
  hasState,
  messages,
  billingNotice,
  pendingUserText,
  pendingReplyTo,
  pendingBaselineCount,
  hasMoreOlder,
  loadingOlder,
  olderRemainingCount,
  displayName,
  avatarExpression,
  statusText,
  statusDot,
  highlightedMsgId,
  copiedMsgId,
  savedMsgId,
  activeWorkerChatId,
  busySessionId,
  sending,
  enabledChannelCount,
  uniqueActivePlatforms,
  onPickPlatform,
  onManageChannels,
  onLoadOlderMessages,
  onCopyMessage,
  onCopyCode,
  onToggleReaction,
  onReplyMessage,
  onJumpToMessage,
  onReuseMessage,
  onResendMessage,
  onSaveMessageToMemory,
  onActionButton,
  onCopyLink,
}: PersonalAgentChatStreamProps) {
  const { t, locale } = useI18n();

  const pendingAlreadyPersisted = Boolean(
    sending
      && pendingUserText
      && messages
        .slice(pendingBaselineCount)
        .some((m) => m.role === 'user' && m.text.trim() === pendingUserText.trim()),
  );

  const showTyping = sending && !!pendingUserText;
  const latestReply = showTyping || Boolean(billingNotice) ? -1 : messages.findLastIndex(message => message.role === 'assistant');
  const isEmpty = !(loading && !hasState) && messages.length === 0 && !pendingUserText && !billingNotice;
  const rechargeUrl = (entryId: string, persistAuthContext = false) =>
    campaignRechargeUrl('balance_gate', entryId, { studioId: 'odi', persistAuthContext });

  return (
    <div
      className="om-pa-stream-scroll"
      data-billing-notice={billingNotice?.kind}
      data-empty={isEmpty ? 'true' : undefined}
      ref={streamRef}
      role="log"
      aria-live="polite"
    >
      <div className="om-pa-column">
        {loading && !hasState ? (
          <SettingsLoading />
        ) : isEmpty ? (
          <div className="om-pa-empty">
            <div className="om-pa-empty-identity">
              <PersonalAgentAvatar
                greeting
                name={displayName}
                expression={avatarExpression}
              />
              <div className="om-pa-identity-info">
                <span className="om-pa-state-dot" data-state={statusDot} aria-hidden="true" />
                <span className="om-subtitle om-pa-identity-title-row">
                  <span>{displayName}</span>
                </span>
                <span className="om-eyebrow om-pa-identity-meta" role="status" aria-live="polite">
                  <span>{statusText}</span>
                </span>
              </div>
            </div>

            <div className="om-pa-empty-hero">
              <h2 className="om-title om-pa-empty-title">
                {t('Bring OpenDesign into your messaging apps — create with a message')}
              </h2>
              <p className="om-muted om-pa-empty-desc" data-quiet="">
                {t('Images, videos, short dramas, designs, and live deploys — just send a message.')}
              </p>
            </div>

            {enabledChannelCount === 0 ? (
              <section className="om-pa-im-card" aria-label={t('Connect a messaging app')}>
                <div className="om-pa-im-head">
                  <span className="om-subtitle om-pa-im-kicker">{t('Install {name} in your messaging app', { name: displayName })}</span>
                  <Button variant="plain" type="button" className="om-muted om-pa-im-all-btn" data-quiet="" onClick={onManageChannels}>
                    <span>{t('All channels')}</span>
                    <RemixIcon name="arrow-right-s-line" size={14} />
                  </Button>
                </div>
                <div className="om-pa-im-grid">
                  {CHANNEL_PLATFORM_CATALOG.map((spec) => (
                    <Button
                      key={spec.id}
                      variant="plain"
                      type="button"
                      className="om-pa-im-platform-btn"
                      onClick={() => onPickPlatform(spec.id)}
                    >
                      <span className="om-pa-im-platform-lead">
                        <ChannelPlatformIcon platform={spec.id} size={20} badge />
                        <span className="om-pa-im-platform-name">{t(spec.name)}</span>
                      </span>
                      <span className="om-pa-im-platform-cta" aria-hidden="true">
                        <RemixIcon name="arrow-right-s-line" size={16} />
                      </span>
                    </Button>
                  ))}
                </div>
                <p className="om-muted om-pa-im-foot">
                  {t('Works in DMs and group @mentions, synced with Web.')}
                </p>
              </section>
            ) : (
              <div className="om-pa-im-connected">
                <span className="om-pa-mini-icons">
                  {uniqueActivePlatforms.map((platform) => (
                    <ChannelPlatformIcon key={platform} platform={platform} size={16} />
                  ))}
                </span>
                <span className="om-muted om-pa-im-connected-text">
                  {t('{count} messaging app connected — chat from your app or right here.', { count: enabledChannelCount })}
                </span>
                <Button variant="plain" type="button" className="om-muted om-pa-im-all-btn" data-quiet="" onClick={onManageChannels}>
                  <span>{t('Manage')}</span>
                  <RemixIcon name="arrow-right-s-line" size={14} />
                </Button>
              </div>
            )}
          </div>
        ) : (
          <>
            {hasMoreOlder && (
              <div className="om-pa-load-older-wrap">
                <Button
                  variant="plain"
                  type="button"
                  className="om-pa-load-older-btn"
                  disabled={loadingOlder}
                  onClick={onLoadOlderMessages}
                >
                  <RemixIcon name="history-line" size={13} />
                  <span>
                    {loadingOlder
                      ? t('Loading earlier messages…')
                      : olderRemainingCount > 0
                        ? t('Load earlier messages ({count})', { count: olderRemainingCount })
                        : t('Load earlier messages')}
                  </span>
                </Button>
              </div>
            )}
            {messages.map((msg, idx) => {
              const prevMsg = messages[idx - 1];
              const nextMsg = messages[idx + 1];
              const showTime = shouldShowTimestamp(prevMsg, msg);
              const groupedPrev = Boolean(prevMsg && !showTime && prevMsg.role === msg.role);
              const groupedNext = Boolean(nextMsg && !shouldShowTimestamp(msg, nextMsg) && nextMsg.role === msg.role);
              return (
                <Fragment key={msg.id}>
                  {showTime && (
                    <div className="om-pa-time-divider">{formatDividerTimestamp(msg.createdAt, locale)}</div>
                  )}
                  <PersonalAgentMessageBubble
                    msg={msg}
                    assistantName={displayName}
                    showAvatar={idx === latestReply}
                    groupedPrev={groupedPrev}
                    groupedNext={groupedNext}
                    highlighted={highlightedMsgId === msg.id}
                    isCopied={copiedMsgId === msg.id}
                    isSaved={savedMsgId === msg.id}
                    activeWorkerChatId={activeWorkerChatId}
                    busySessionId={busySessionId}
                    sending={sending}
                    onCopy={onCopyMessage}
                    onCopyCode={onCopyCode}
                    onToggleReaction={onToggleReaction}
                    onReply={onReplyMessage}
                    onJumpToMessage={onJumpToMessage}
                    onReuse={onReuseMessage}
                    onResend={onResendMessage}
                    onSaveToMemory={onSaveMessageToMemory}
                    onActionButton={onActionButton}
                    onNavigateInternal={navigateInternal}
                    onCopyLink={onCopyLink}
                    formatHoverTime={(iso) => formatMessageHoverTime(iso, locale)}
                    formatFullTime={(iso) => formatMessageFullTime(iso, locale)}
                  />
                </Fragment>
              );
            })}
          </>
        )}
        {billingNotice && (
          <div className="om-pa-msg-row" data-role="assistant">
            <div className="om-pa-msg-stage" data-role="assistant">
              <span className="om-pa-msg-avatar-slot" aria-hidden="true">
                <OdiMiniIcon size={24} mood="waiting" />
              </span>
              <div className="om-pa-msg-bubble-wrap" data-role="assistant">
                <article className="om-pa-msg" data-role="assistant">
                  <div className="om-pa-link-row">
                    <span>
                      {billingNotice.kind === 'balance'
                        ? t('Not enough credits to send this message.')
                        : t('Daily limit reached. Try again tomorrow.')}
                      {billingNotice.kind === 'balance' && billingNotice.hasDraft && (
                        <> {t('Your draft is still here. Top up and send it again.')}</>
                      )}
                    </span>
                    {billingNotice.kind === 'balance' && (
                      <a
                        className="om-pa-link-chip"
                        data-tone="primary"
                        href={rechargeUrl(billingNotice.entryId)}
                        onClick={(event) => { event.currentTarget.href = rechargeUrl(billingNotice.entryId, true); }}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {t('Top up credits')}
                        <RemixIcon name="external-link-line" size={12} />
                      </a>
                    )}
                  </div>
                </article>
              </div>
            </div>
          </div>
        )}
        {showTyping && (
          <>
            {!pendingAlreadyPersisted && (
              <div className="om-pa-msg-row om-pa-msg-pending" data-role="user">
                <div className="om-pa-msg-stage" data-role="user">
                  <div className="om-pa-msg-bubble-wrap" data-role="user">
                    <article className="om-pa-msg" data-role="user" data-pending="true">
                      {pendingReplyTo && (
                        <div className="om-pa-msg-quote om-pa-msg-quote-static">
                          <span className="om-pa-msg-quote-bar" aria-hidden="true" />
                          <span className="om-pa-msg-quote-copy">
                            <span className="om-pa-msg-quote-sender">
                              {pendingReplyTo.role === 'user' ? t('You') : displayName}
                            </span>
                            <span className="om-pa-msg-quote-text">{pendingReplyTo.preview}</span>
                          </span>
                        </div>
                      )}
                      <p className="om-pa-msg-text">{pendingUserText}</p>
                    </article>
                  </div>
                </div>
                <div className="om-pa-msg-meta-bar om-pa-msg-meta-visible" data-role="user">
                  <span className="om-pa-msg-time">{t('Sending…')}</span>
                </div>
              </div>
            )}
            <div className="om-pa-msg-row om-pa-typing-row" data-role="assistant">
              <div className="om-pa-msg-stage" data-role="assistant">
                <span className="om-pa-msg-avatar-slot om-pa-typing-avatar" aria-hidden="true">
                  <OdiMiniIcon size={24} mood="working" />
                </span>
                <div className="om-pa-msg-bubble-wrap" data-role="assistant">
                  <article
                    className="om-pa-msg om-pa-msg-thinking"
                    data-role="assistant"
                    role="status"
                    aria-live="polite"
                  >
                    <span className="om-pa-thinking-dots" aria-hidden="true">
                      <span />
                      <span />
                      <span />
                    </span>
                    <span className="om-pa-thinking-label">
                      {t('{name} is replying…', { name: displayName })}
                    </span>
                  </article>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
