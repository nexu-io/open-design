import { Suspense, useEffect, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import type { ChannelPlatform } from '../../../../shared/channels';
import type {
  ManagedSessionSummary,
  PersonalAgentMessageReplyRef,
} from '../../../../shared/personal-agent';
import { Tooltip } from '../../components/ui/Tooltip';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { loadStudioLauncherModelPicker } from '../../router/pageImports';
import type { LauncherAgentSelection } from '../../super-agent/StudioLauncherModelPicker';
import { lazyWithChunkReload } from '../../utils/chunkReload';
import { ChannelPlatformIcon, ChannelsHubIcon } from '../ChannelPlatformIcon';
import { resolveActiveStudioContext } from '../useEffectiveStudioContext';
import { PersonalAgentCommandPalette } from './PersonalAgentCommandPalette';
import type { PaletteGroup, PaletteItem, PaletteTrigger } from './commandPalette';
import { navigateInternal, type AttachedTarget } from './personalAgentHelpers';

const LazyStudioLauncherModelPicker = lazyWithChunkReload(loadStudioLauncherModelPicker, { viteOnly: true });

const ROTATING_PROMPT_PLACEHOLDERS = [
  'Generate a set of cyberpunk product launch posters',
  'Storyboard and create a 15-second product promo video',
  'Write a 30-second suspense short drama script with storyboard frames',
  'Design a minimal tech landing page and publish a shareable link',
] as const;

type PersonalAgentDockProps = {
  composerRef: RefObject<HTMLTextAreaElement | null>;
  authRequired?: boolean;
  authPending?: boolean;
  isEmpty?: boolean;
  composerFocused?: boolean;
  showChannelBanner: boolean;
  onDismissBanner: () => void;
  activeWorkerChatId: string | null;
  activeSession: ManagedSessionSummary | null;
  onClearFocus: () => void;
  activeTrigger: PaletteTrigger | null;
  paletteResult: { groups: PaletteGroup[]; flat: PaletteItem[] } | null;
  paletteIndex: number;
  setPaletteIndex: Dispatch<SetStateAction<number>>;
  setPaletteDismissed: (dismissed: boolean) => void;
  replyTarget: PersonalAgentMessageReplyRef | null;
  onClearReply: () => void;
  displayName: string;
  attachedTarget: AttachedTarget | null;
  onClearAttached: () => void;
  composerText: string;
  onComposerChange: (nextText: string, cursor: number) => void;
  onComposerCursor: (cursor: number) => void;
  onComposerFocus: () => void;
  onComposerBlur: () => void;
  onOpenTriggerButton: (symbol: '/' | '@') => void;
  onPickPlatform: (platform: ChannelPlatform) => void;
  onManageChannels: () => void;
  sending: boolean;
  onSelectionChange: (selection: LauncherAgentSelection | null) => void;
  onGuestModelPick: () => void;
  onSend: () => void;
};

export function PersonalAgentDock({
  composerRef,
  authRequired = false,
  authPending = false,
  isEmpty = false,
  composerFocused = false,
  showChannelBanner,
  onDismissBanner,
  activeWorkerChatId,
  activeSession,
  onClearFocus,
  activeTrigger,
  paletteResult,
  paletteIndex,
  setPaletteIndex,
  setPaletteDismissed,
  replyTarget,
  onClearReply,
  displayName,
  attachedTarget,
  onClearAttached,
  composerText,
  onComposerChange,
  onComposerCursor,
  onComposerFocus,
  onComposerBlur,
  onOpenTriggerButton,
  onPickPlatform,
  onManageChannels,
  sending,
  onSelectionChange,
  onGuestModelPick,
  onSend,
}: PersonalAgentDockProps) {
  const { t } = useI18n();
  const [promptIndex, setPromptIndex] = useState(0);
  const composerLocked = authPending;
  const taskStudio = resolveActiveStudioContext({ activeChatIntent: activeSession?.intent })
    ?? activeSession?.projectKind
    ?? activeSession?.latestProjectKind;
  const openTaskLabel = taskStudio === 'design' ? t('Open task in Design')
    : taskStudio === 'game' ? t('Open task in Games')
    : taskStudio === 'motion' ? t('Open task in Motion')
    : t('Open task chat');

  useEffect(() => {
    if (composerLocked || !isEmpty || composerFocused || composerText.length > 0) return;
    const prefersReduced = typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;
    const timer = window.setInterval(() => {
      setPromptIndex((prev) => (prev + 1) % ROTATING_PROMPT_PLACEHOLDERS.length);
    }, 3600);
    return () => window.clearInterval(timer);
  }, [composerLocked, isEmpty, composerFocused, composerText]);

  const activeExamplePrompt = t(ROTATING_PROMPT_PLACEHOLDERS[promptIndex] ?? ROTATING_PROMPT_PLACEHOLDERS[0]);
  const composerPlaceholder = isEmpty
    ? t('Try: {prompt} (Tab to fill)', { prompt: activeExamplePrompt })
    : t('Tell me what to create in plain language, or type / for commands…');

  return (
    <div className="om-pa-dock">
      {showChannelBanner && (
        <div className="om-pa-channel-banner">
          <div className="om-pa-channel-banner-lead">
            <ChannelsHubIcon size={24} />
            <div className="om-pa-channel-banner-copy">
              <span className="om-pa-channel-banner-title">{t('Chat from your favorite messaging apps')}</span>
              <span className="om-pa-channel-banner-sub">{t('Connect Feishu, Discord, or Slack')}</span>
            </div>
          </div>
          <div className="om-pa-channel-banner-actions">
            <Tooltip
              label={t('Set up channels')}
              description={t('Connect Feishu, Discord, or Slack bots')}
              side="top"
            >
              <Button variant="plain" type="button" className="om-pa-banner-cta" onClick={onManageChannels}>
                {t('Set up channels')}
              </Button>
            </Tooltip>
            <Tooltip label={t('Dismiss card')} side="top">
              <IconButton
                icon={<RemixIcon name="close-line" size={14} />}
                aria-label={t('Dismiss card')}
                onClick={onDismissBanner}
              />
            </Tooltip>
          </div>
        </div>
      )}

      {activeWorkerChatId && (
        <div className="om-pa-status-pill">
          <Tooltip
            label={t('Current active task')}
            description={t('Your next messages here will continue this task. Click × above the input box to clear.')}
            side="top"
          >
            <span className="om-pa-status-pill-lead">
              <span className="om-pa-state-dot" data-state={activeSession?.state ?? 'connected'} aria-hidden="true" />
              <span className="om-pa-status-pill-prefix">{t('Continuing')}:</span>
              <span className="om-pa-status-pill-title">
                {activeSession?.title ?? activeWorkerChatId.slice(0, 12)}
              </span>
            </span>
          </Tooltip>
          <Tooltip
            label={openTaskLabel}
            description={t('Leave Odi and view the full task in its workspace.')}
            side="top"
          >
            <Button
              variant="plain"
              type="button"
              className="om-pa-status-pill-open"
              onClick={() => navigateInternal(`/agent/${encodeURIComponent(activeWorkerChatId)}`)}
            >
              <RemixIcon name="arrow-right-up-line" size={11} />
              {openTaskLabel}
            </Button>
          </Tooltip>
          <Tooltip
            label={t('Clear active task')}
            description={t('Stop targeting this task so new messages start fresh')}
            side="top"
          >
            <IconButton
              className="om-pa-status-pill-close"
              icon={<RemixIcon name="close-line" size={12} />}
              aria-label={t('Clear focus')}
              onClick={onClearFocus}
            />
          </Tooltip>
        </div>
      )}

      <div className="om-pa-composer-anchor" data-empty={isEmpty ? 'true' : undefined}>
        {!composerLocked && activeTrigger && paletteResult && (
          <PersonalAgentCommandPalette
            trigger={activeTrigger.trigger}
            groups={paletteResult.groups}
            flat={paletteResult.flat}
            activeIndex={paletteIndex}
            onHoverIndex={setPaletteIndex}
            onSelect={(item) => item.onSelect()}
          />
        )}

        <div className="om-pa-composer">
          {replyTarget && (
            <div className="om-pa-reply-bar">
              <span className="om-pa-reply-bar-accent" aria-hidden="true" />
              <div className="om-pa-reply-bar-copy">
                <span className="om-pa-reply-bar-label">
                  {replyTarget.role === 'user'
                    ? t('Replying to yourself')
                    : t('Replying to {name}', { name: displayName })}
                </span>
                <span className="om-pa-reply-bar-preview">{replyTarget.preview}</span>
              </div>
              <Tooltip label={t('Cancel reply')} side="top">
                <IconButton
                  className="om-pa-reply-bar-close"
                  icon={<RemixIcon name="close-line" size={13} />}
                  aria-label={t('Cancel reply')}
                  onClick={onClearReply}
                />
              </Tooltip>
            </div>
          )}

          {attachedTarget && (
            <div className="om-pa-attached-bar">
              <span className="om-pa-attached-chip">
                {attachedTarget.platform ? (
                  <ChannelPlatformIcon platform={attachedTarget.platform} size={13} />
                ) : (
                  <RemixIcon
                    name={
                      attachedTarget.kind === 'schedule'
                        ? 'time-line'
                        : attachedTarget.kind === 'memory'
                          ? 'brain-line'
                          : attachedTarget.kind === 'studio'
                            ? 'sparkling-line'
                            : 'chat-1-line'
                    }
                    size={12}
                  />
                )}
                <span className="om-pa-attached-label">@{attachedTarget.label}</span>
                {attachedTarget.kind === 'channel' && attachedTarget.platform && (
                  <Button
                    variant="plain"
                    type="button"
                    className="om-pa-attached-action"
                    onClick={() => onPickPlatform(attachedTarget.platform!)}
                  >
                    {t('Open')}
                  </Button>
                )}
                {attachedTarget.kind === 'session' && attachedTarget.chatId && (
                  <Button
                    variant="plain"
                    type="button"
                    className="om-pa-attached-action"
                    onClick={() => navigateInternal(`/agent/${encodeURIComponent(attachedTarget.chatId!)}`)}
                  >
                    {t('Open')}
                  </Button>
                )}
                <IconButton
                  className="om-pa-attached-close"
                  icon={<RemixIcon name="close-line" size={11} />}
                  aria-label={t('Close')}
                  onClick={onClearAttached}
                />
              </span>
            </div>
          )}

          <textarea
            ref={composerRef}
            rows={1}
            value={composerText}
            disabled={composerLocked}
            placeholder={authPending ? t('Loading…') : composerPlaceholder}
            onFocus={onComposerFocus}
            onBlur={onComposerBlur}
            onClick={(e) => onComposerCursor(e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
            onKeyUp={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === 'Escape') return;
              onComposerCursor(e.currentTarget.selectionStart ?? e.currentTarget.value.length);
            }}
            onChange={(e) => {
              onComposerChange(e.target.value, e.currentTarget.selectionStart ?? e.target.value.length);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              const isPaletteOpen = Boolean(!composerLocked && activeTrigger && paletteResult);
              if (isPaletteOpen && paletteResult && paletteResult.flat.length > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setPaletteIndex((prev) => (prev + 1) % paletteResult.flat.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setPaletteIndex((prev) => (prev - 1 + paletteResult.flat.length) % paletteResult.flat.length);
                  return;
                }
                if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                  e.preventDefault();
                  const safeIdx = Math.max(0, Math.min(paletteIndex, paletteResult.flat.length - 1));
                  paletteResult.flat[safeIdx]?.onSelect();
                  return;
                }
              }
              if (e.key === 'Escape' && isPaletteOpen) {
                e.preventDefault();
                setPaletteDismissed(true);
                return;
              }
              if (e.key === 'Escape' && replyTarget) {
                e.preventDefault();
                onClearReply();
                return;
              }
              if (
                e.key === 'Tab' && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey
                && isEmpty && !composerLocked && composerText.length === 0
              ) {
                e.preventDefault();
                onComposerChange(activeExamplePrompt, activeExamplePrompt.length);
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                if (composerText.trim()) onSend();
              }
            }}
          />
          <div className="om-pa-composer-bar">
            <div className="om-pa-composer-left">
              <Tooltip label={t('Commands & views')} side="top">
                <Button
                  variant="plain"
                  type="button"
                  className="om-pa-trigger-key"
                  aria-label={t('Insert / command')}
                  disabled={composerLocked || authRequired}
                  onClick={() => onOpenTriggerButton('/')}
                >
                  /
                </Button>
              </Tooltip>
              <Tooltip label={t('Mention context')} side="top">
                <Button
                  variant="plain"
                  type="button"
                  className="om-pa-trigger-key"
                  aria-label={t('Mention @ target')}
                  disabled={composerLocked || authRequired}
                  onClick={() => onOpenTriggerButton('@')}
                >
                  @
                </Button>
              </Tooltip>
            </div>

            <Suspense fallback={null}>
              <LazyStudioLauncherModelPicker
                active={!authPending}
                disabled={composerLocked || sending}
                studioId="odi"
                onSelectionChange={onSelectionChange}
                onGuestPick={onGuestModelPick}
              />
            </Suspense>
            <Tooltip label={t('Send')} side="top">
              <Button
                variant="plain"
                type="button"
                className="om-pa-send-circle"
                aria-label={t('Send')}
                disabled={authPending || sending || !composerText.trim()}
                onClick={onSend}
              >
                <RemixIcon name="arrow-up-line" size={16} />
              </Button>
            </Tooltip>
          </div>
        </div>
      </div>
    </div>
  );
}
