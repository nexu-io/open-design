import { lazy, Suspense, useMemo, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import {
  PERSONAL_AGENT_MORE_REACTIONS,
  PERSONAL_AGENT_QUICK_REACTIONS,
  type PersonalAgentActionButton,
  type PersonalAgentMessage,
  type PersonalAgentMessageReaction,
} from '../../../../shared/personal-agent';
import { RESERVED_BACKEND_PREFIXES } from '../../../../shared/spa-routes';
import { Menu, MenuItem } from '../../components/ui/Menu';
import { Popover } from '../../components/ui/Popover';
import { Tooltip } from '../../components/ui/Tooltip';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { ChannelPlatformIcon } from '../ChannelPlatformIcon';
import { OdiMiniIcon } from '../PersonalAgentAvatar';
import { PersonalAgentArtifacts } from './PersonalAgentArtifacts';

const LazySimpleMarkdown = lazy(() =>
  import('../../super-agent/SimpleMarkdown').then((mod) => ({ default: mod.SimpleMarkdown })),
);

function isInternalNavigationPath(url: string): boolean {
  if (!url.startsWith('/') || url.startsWith('//')) return false;
  return !RESERVED_BACKEND_PREFIXES.some(
    (prefix) => url === prefix || url.startsWith(`${prefix}/`),
  );
}

function ReactionFaceIcon({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 14.5a4 4 0 0 0 7 0" />
      <circle cx="9" cy="10" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="15" cy="10" r="0.9" fill="currentColor" stroke="none" />
      <path d="M18.5 2.5v4" />
      <path d="M16.5 4.5h4" />
    </svg>
  );
}

type ReactionGroup = {
  emoji: string;
  count: number;
  selectedByUser: boolean;
};

function groupReactions(reactions: readonly PersonalAgentMessageReaction[] | undefined): ReactionGroup[] {
  if (!reactions || reactions.length === 0) return [];
  const map = new Map<string, ReactionGroup>();
  for (const item of reactions) {
    const prev = map.get(item.emoji);
    if (prev) {
      prev.count += 1;
      if (item.by === 'user') prev.selectedByUser = true;
    } else {
      map.set(item.emoji, {
        emoji: item.emoji,
        count: 1,
        selectedByUser: item.by === 'user',
      });
    }
  }
  return [...map.values()];
}

export type PersonalAgentMessageBubbleProps = {
  msg: PersonalAgentMessage;
  assistantName: string;
  showAvatar: boolean;
  groupedPrev: boolean;
  groupedNext: boolean;
  highlighted: boolean;
  isCopied: boolean;
  isSaved: boolean;
  activeWorkerChatId: string | null;
  busySessionId: string | null;
  sending: boolean;
  onCopy: (msg: PersonalAgentMessage) => void;
  onCopyCode: (code: string) => void;
  onToggleReaction: (msgId: string, emoji: string) => void;
  onReply: (msg: PersonalAgentMessage) => void;
  onJumpToMessage: (messageId: string) => void;
  onReuse: (text: string) => void;
  onResend: (text: string) => void;
  onSaveToMemory: (msg: PersonalAgentMessage) => void;
  onActionButton: (btn: PersonalAgentActionButton) => void;
  onNavigateInternal: (path: string) => void;
  onCopyLink?: (url: string) => void;
  formatHoverTime: (iso: string) => string;
  formatFullTime: (iso: string) => string;
};

export function PersonalAgentMessageBubble({
  msg,
  assistantName,
  showAvatar,
  groupedPrev,
  groupedNext,
  highlighted,
  isCopied,
  isSaved,
  activeWorkerChatId,
  busySessionId,
  sending,
  onCopy,
  onCopyCode,
  onToggleReaction,
  onReply,
  onJumpToMessage,
  onReuse,
  onResend,
  onSaveToMemory,
  onActionButton,
  onNavigateInternal,
  onCopyLink,
  formatHoverTime,
  formatFullTime,
}: PersonalAgentMessageBubbleProps) {
  const { t } = useI18n();
  const [reactionOpen, setReactionOpen] = useState(false);
  const [showMoreReactions, setShowMoreReactions] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const isUser = msg.role === 'user';
  const isChannelSource = msg.source.kind === 'channel' && Boolean(msg.source.platform);
  const isWorkerSource = msg.source.kind === 'worker';
  const isProactive = Boolean(msg.proactive || msg.source.kind === 'schedule');
  const visibleActions = msg.actions?.filter(
    (action) => action.kind !== 'focus' || action.chatId !== activeWorkerChatId,
  );
  const reactionGroups = useMemo(() => groupReactions(msg.reactions), [msg.reactions]);
  const userSelectedEmojis = useMemo(
    () => new Set(reactionGroups.filter((g) => g.selectedByUser).map((g) => g.emoji)),
    [reactionGroups],
  );
  const railOpen = reactionOpen || menuOpen || isCopied || isSaved;

  const handleSelectEmoji = (emoji: string) => {
    onToggleReaction(msg.id, emoji);
    setReactionOpen(false);
    setShowMoreReactions(false);
  };

  const normalizeLinkLabel = (rawLabel: string) => {
    const trimmed = rawLabel.trim();
    if (trimmed === 'Open session' || trimmed === 'View task') return t('View task');
    return trimmed;
  };

  const replySenderLabel = msg.replyTo
    ? (msg.replyTo.role === 'user' ? t('You') : assistantName)
    : '';

  return (
    <div
      className="om-pa-msg-row"
      data-role={msg.role}
      data-message-id={msg.id}
      data-grouped-prev={groupedPrev ? 'true' : undefined}
      data-grouped-next={groupedNext ? 'true' : undefined}
      data-highlighted={highlighted ? 'true' : undefined}
      data-rail-open={railOpen ? 'true' : undefined}
    >
      <div className="om-pa-msg-stage" data-role={msg.role}>
        {!isUser && (
          <span className="om-pa-msg-avatar-slot" aria-hidden="true">
            {showAvatar && <OdiMiniIcon size={24} />}
          </span>
        )}
        <div className="om-pa-msg-bubble-wrap" data-role={msg.role}>
          <article
            className="om-pa-msg"
            data-role={msg.role}
            data-grouped-prev={groupedPrev ? 'true' : undefined}
            data-grouped-next={groupedNext ? 'true' : undefined}
            data-proactive={isProactive ? 'true' : undefined}
          >
            {msg.replyTo && (
              <Tooltip label={t('Jump to original message')} side="top">
                <Button
                  variant="plain"
                  type="button"
                  className="om-pa-msg-quote"
                  onClick={() => onJumpToMessage(msg.replyTo!.messageId)}
                >
                  <span className="om-pa-msg-quote-bar" aria-hidden="true" />
                  <span className="om-pa-msg-quote-copy">
                    <span className="om-pa-msg-quote-sender">{replySenderLabel}</span>
                    <span className="om-pa-msg-quote-text">{msg.replyTo.preview}</span>
                  </span>
                </Button>
              </Tooltip>
            )}

            {(isProactive || isChannelSource || isWorkerSource) && (
              <div className="om-pa-msg-source">
                {isProactive ? (
                  <span className="om-pa-proactive-badge">
                    <RemixIcon name="sparkling-line" size={12} />
                    <span>{t('Proactive update')}</span>
                  </span>
                ) : isChannelSource && msg.source.platform ? (
                  <>
                    <ChannelPlatformIcon platform={msg.source.platform} size={13} />
                    <span>{msg.source.channelName || msg.source.platform}</span>
                  </>
                ) : (
                  <>
                    <RemixIcon name="sparkling-line" size={12} />
                    <span>{t('Worker event')}</span>
                  </>
                )}
              </div>
            )}

            {msg.title && <div className="om-pa-msg-title">{msg.title}</div>}

            {isUser ? (
              <p className="om-pa-msg-text">{msg.text}</p>
            ) : (
              <div className="om-pa-msg-body">
                <Suspense fallback={<p className="om-pa-msg-text">{msg.text}</p>}>
                  <LazySimpleMarkdown
                    content={msg.text}
                    compact
                    onCopyCode={onCopyCode}
                    onOpenWebUrl={(url) => {
                      if (isInternalNavigationPath(url)) {
                        onNavigateInternal(url);
                        return;
                      }
                      window.open(url, '_blank', 'noopener,noreferrer');
                    }}
                  />
                </Suspense>
              </div>
            )}

            {!isUser && (
              <PersonalAgentArtifacts
                artifacts={msg.artifacts}
                fallbackText={msg.text}
                onOpenInternal={onNavigateInternal}
                onCopyLink={onCopyLink}
              />
            )}

            {msg.links && msg.links.length > 0 && (
              <div className="om-pa-link-row">
                {msg.links.map((link, lIdx) => (
                  <Tooltip
                    key={`${link.url}-${lIdx}`}
                    label={link.internalPath ? t('Open full task view') : link.label}
                    description={
                      link.internalPath
                        ? t('Jump to the dedicated Work Agent workspace for this task')
                        : t('Open or download this deliverable in a new tab')
                    }
                    side="top"
                  >
                    {link.internalPath ? (
                      <a
                        href={link.internalPath}
                        className="om-pa-link-chip"
                        onClick={(e) => {
                          e.preventDefault();
                          onNavigateInternal(link.internalPath!);
                        }}
                      >
                        <RemixIcon name="arrow-right-up-line" size={12} />
                        {normalizeLinkLabel(link.label)}
                      </a>
                    ) : (
                      <a
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="om-pa-link-chip"
                      >
                        <RemixIcon name="external-link-line" size={12} />
                        {normalizeLinkLabel(link.label)}
                      </a>
                    )}
                  </Tooltip>
                ))}
              </div>
            )}

            {visibleActions && visibleActions.length > 0 && (
              <div className="om-pa-action-row">
                {visibleActions.map((btn) => {
                  const label = btn.kind === 'focus' ? t('Continue here') : t(btn.label);
                  const tooltipTitle = btn.kind === 'focus'
                    ? t('Set as current task')
                    : btn.kind === 'approve'
                      ? t('Approve step')
                      : btn.kind === 'reject'
                        ? t('Reject step')
                        : btn.kind === 'stop'
                          ? t('Stop task')
                          : btn.kind === 'deploy'
                            ? t('Publish live')
                            : t('Open full task view');
                  const tooltipDesc = btn.kind === 'focus'
                    ? t('Pin this task above the input box so your next messages automatically continue it')
                    : btn.kind === 'approve'
                      ? t('Allow this background task to proceed with the requested action')
                      : btn.kind === 'reject'
                        ? t('Decline this requested action and keep the task paused')
                        : btn.kind === 'stop'
                          ? t('Cancel this running background task immediately')
                          : btn.kind === 'deploy'
                            ? t('Publish this project as a shareable live link')
                            : t('Jump to the dedicated Work Agent workspace for this task');
                  return (
                    <Tooltip key={btn.id} label={tooltipTitle} description={tooltipDesc} side="top">
                      <Button
                        variant="plain"
                        type="button"
                        className="om-pa-action-btn"
                        data-tone={btn.kind === 'approve' ? 'primary' : btn.kind === 'reject' || btn.kind === 'stop' ? 'danger' : undefined}
                        disabled={busySessionId === btn.chatId}
                        onClick={() => onActionButton(btn)}
                      >
                        {label}
                      </Button>
                    </Tooltip>
                  );
                })}
              </div>
            )}
          </article>

          {reactionGroups.length > 0 && (
            <div className="om-pa-msg-reactions" data-role={msg.role}>
              {reactionGroups.map((group) => (
                <Button
                  key={group.emoji}
                  variant="plain"
                  type="button"
                  className="om-pa-reaction-pill"
                  data-selected={group.selectedByUser ? 'true' : undefined}
                  aria-pressed={group.selectedByUser}
                  aria-label={`${group.emoji}${group.count > 1 ? ` ${group.count}` : ''}`}
                  onClick={() => onToggleReaction(msg.id, group.emoji)}
                >
                  <span className="om-pa-reaction-emoji" aria-hidden="true">{group.emoji}</span>
                  {group.count > 1 && <span className="om-pa-reaction-count">{group.count}</span>}
                </Button>
              ))}
            </div>
          )}
        </div>

        <div className="om-pa-msg-rail" data-role={msg.role}>
          <Popover
            open={reactionOpen}
            onOpenChange={(nextOpen) => {
              setReactionOpen(nextOpen);
              if (!nextOpen) setShowMoreReactions(false);
            }}
            side="top"
            align={isUser ? 'end' : 'start'}
            initialFocus={false}
            className="om-pa-tapback-popover"
            aria-label={t('Add reaction')}
            tooltip={t('Add reaction')}
            data-tooltip-side="top"
            trigger={
              <IconButton
                className="om-pa-msg-rail-btn"
                data-active={reactionOpen ? 'true' : undefined}
                aria-label={t('Add reaction')}
                icon={<ReactionFaceIcon />}
              />
            }
          >
            <div className="om-pa-tapback-row">
              {PERSONAL_AGENT_QUICK_REACTIONS.map((emoji) => {
                const selected = userSelectedEmojis.has(emoji);
                return (
                  <Button
                    key={emoji}
                    variant="plain"
                    type="button"
                    className="om-pa-tapback-btn"
                    data-selected={selected ? 'true' : undefined}
                    aria-pressed={selected}
                    aria-label={emoji}
                    onClick={() => handleSelectEmoji(emoji)}
                  >
                    {emoji}
                  </Button>
                );
              })}
              <IconButton
                className="om-pa-tapback-more-btn"
                data-active={showMoreReactions ? 'true' : undefined}
                aria-label={t('More reactions')}
                aria-expanded={showMoreReactions}
                icon={<RemixIcon name={showMoreReactions ? 'subtract-line' : 'add-line'} size={14} />}
                onClick={() => setShowMoreReactions((prev) => !prev)}
              />
            </div>
            {showMoreReactions && (
              <div className="om-pa-tapback-row om-pa-tapback-row-extra">
                {PERSONAL_AGENT_MORE_REACTIONS.map((emoji) => {
                  const selected = userSelectedEmojis.has(emoji);
                  return (
                    <Button
                      key={emoji}
                      variant="plain"
                      type="button"
                      className="om-pa-tapback-btn"
                      data-selected={selected ? 'true' : undefined}
                      aria-pressed={selected}
                      aria-label={emoji}
                      onClick={() => handleSelectEmoji(emoji)}
                    >
                      {emoji}
                    </Button>
                  );
                })}
              </div>
            )}
          </Popover>

          <Tooltip
            label={t('Reply to this message')}
            description={t('Quote this message in your follow-up so {name} responds to it directly', { name: assistantName })}
            side="top"
          >
            <IconButton
              className="om-pa-msg-rail-btn"
              aria-label={t('Reply to this message')}
              icon={<RemixIcon name="arrow-go-back-line" size={14} />}
              onClick={() => onReply(msg)}
            />
          </Tooltip>

          <Tooltip label={isCopied ? t('Copied') : t('Copy')} side="top">
            <IconButton
              className="om-pa-msg-rail-btn"
              data-active={isCopied ? 'true' : undefined}
              aria-label={isCopied ? t('Copied') : t('Copy')}
              icon={<RemixIcon name={isCopied ? 'check-line' : 'file-copy-line'} size={14} />}
              onClick={() => onCopy(msg)}
            />
          </Tooltip>

          <Menu
            open={menuOpen}
            onOpenChange={setMenuOpen}
            side="top"
            align={isUser ? 'start' : 'end'}
            aria-label={t('More actions')}
            trigger={
              <IconButton
                className="om-pa-msg-rail-btn"
                data-active={menuOpen ? 'true' : undefined}
                aria-label={t('More actions')}
                icon={<RemixIcon name="more-line" size={14} />}
              />
            }
          >
            {isUser ? (
              <>
                <MenuItem
                  icon={<RemixIcon name="edit-line" size={14} />}
                  onClick={() => onReuse(msg.text)}
                >
                  {t('Reuse in composer')}
                </MenuItem>
                <MenuItem
                  icon={<RemixIcon name="refresh-line" size={14} />}
                  disabled={sending}
                  onClick={() => onResend(msg.text)}
                >
                  {t('Send again')}
                </MenuItem>
              </>
            ) : (
              <MenuItem
                icon={<RemixIcon name={isSaved ? 'check-line' : 'brain-line'} size={14} />}
                onClick={() => onSaveToMemory(msg)}
              >
                {isSaved ? t('Saved to memory') : t('Save to memory')}
              </MenuItem>
            )}
          </Menu>
        </div>
      </div>

      {!groupedNext && msg.createdAt && (
        <div className="om-pa-msg-meta-bar" data-role={msg.role}>
          <Tooltip label={formatFullTime(msg.createdAt)} side="bottom">
            <time className="om-pa-msg-time" dateTime={msg.createdAt}>
              {formatHoverTime(msg.createdAt)}
              {isChannelSource && msg.source.platform ? ` · ${msg.source.channelName || msg.source.platform}` : ''}
            </time>
          </Tooltip>
        </div>
      )}
    </div>
  );
}
