import { useEffect, useId, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { RiArrowDownSLine, RiLoader4Line, RiSparklingLine } from 'open-design-ui/icons';
import type { SuperAgentMessage } from '../../../shared/super-agent';
import { useI18n } from '../i18n/I18n';
import { usePilotFollow } from './PilotProgress';
import { SimpleMarkdown } from './SimpleMarkdown';
import { formatElapsedDuration, useLiveElapsedMs } from './timelineDuration';

export function ReasoningStepRow({
  message,
  isStreaming: isStreamingProp,
  isPilot,
  onCopyText,
  onOpenWebUrl,
  onOpenFilePath,
}: {
  message: SuperAgentMessage;
  isStreaming?: boolean;
  isPilot: boolean;
  onCopyText?: (text: string) => void;
  onOpenWebUrl?: (url: string) => void;
  onOpenFilePath?: (filePath: string, label?: string) => void;
}) {
  const { t } = useI18n();
  const isStreaming = isStreamingProp ?? message.status === 'streaming';
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const showStepTimer = isStreaming && !isPilot;
  const liveElapsedMs = useLiveElapsedMs(message.createdAt, showStepTimer);
  const hasBody = Boolean(message.text?.trim());
  const live = isPilot && isStreaming;
  const bodyId = useId();
  const expanded = hasBody && (userExpanded ?? isStreaming);
  const bodyScroll = usePilotFollow(live && expanded, message.text);
  useEffect(() => {
    if (isPilot && !isStreaming) setUserExpanded(null);
  }, [isPilot, isStreaming]);
  const durationLabel = !isStreaming && message.durationMs !== undefined && (!isPilot || message.durationMs > 0)
    ? t('Thought for {duration}', { duration: formatElapsedDuration(message.durationMs) })
    : isStreaming
      ? (liveElapsedMs >= 1000
          ? `${t('Thinking…')} · ${formatElapsedDuration(liveElapsedMs)}`
          : t('Thinking…'))
      : isPilot ? t('Finished thinking') : t('Reasoning');

  const headerContent = (
    <>
      <span className="om-sa-reasoning-icon" data-streaming={showStepTimer || undefined} aria-hidden="true">
        {showStepTimer ? <RiLoader4Line size={14} /> : <RiSparklingLine size={14} />}
      </span>
      <span className={showStepTimer ? 'om-sa-reasoning-label om-sa-shimmer-text' : 'om-sa-reasoning-label'}>
        {live ? t('Thinking') : durationLabel}
      </span>
      {!isPilot && !isStreaming && message.text && (
        <span className="om-sa-tool-summary">{message.text.slice(0, 120)}</span>
      )}
      {hasBody && (
        <span className="om-sa-step-trail">
          <span className="om-sa-step-chevron" aria-hidden="true">
            <RiArrowDownSLine size={14} />
          </span>
        </span>
      )}
    </>
  );

  return (
    <div className="om-sa-reasoning-row" data-live={live || undefined} data-open={expanded || undefined}>
      {hasBody ? (
        <Button
          variant="plain"
          type="button"
          className="om-sa-reasoning-trigger"
          aria-expanded={expanded}
          aria-controls={expanded ? bodyId : undefined}
          onClick={() => setUserExpanded(prev => !(prev ?? isStreaming))}
        >
          {headerContent}
        </Button>
      ) : (
        <div className="om-sa-reasoning-trigger" data-static="true">
          {headerContent}
        </div>
      )}
      {expanded && message.text && (
        <div
          id={bodyId}
          {...bodyScroll}
          className="om-sa-reasoning-body"
          tabIndex={live ? 0 : undefined}
          aria-label={live ? t('Reasoning') : undefined}
          role={live ? 'region' : undefined}
          data-live={live || undefined}
        >
          {isPilot ? (
            <div className="om-sa-reasoning-para">{message.text.trim()}</div>
          ) : (
            <SimpleMarkdown
              content={message.text.trim()}
              compact
              onCopyCode={onCopyText}
              onOpenWebUrl={onOpenWebUrl}
              onOpenFilePath={onOpenFilePath}
            />
          )}
        </div>
      )}
    </div>
  );
}
