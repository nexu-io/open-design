import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import type { ChannelPlatform, FeishuRegistrationDomain } from '../../../../shared/channels';
import type {
  ChannelSetupGuideResponse,
  PrismChannelGuideMode,
  PrismPlatformSetupGuide,
} from '../../../../shared/prism-channel-guides';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { gatewayRequest } from '../gatewayClient';
import { subscribePrivateAccountChanged } from '../swrCache';
import { resolveConsoleLink } from './channelSettingsConfig';

export type ChannelSetupGuideProps = {
  platform: ChannelPlatform;
  feishuDomain?: FeishuRegistrationDomain;
  defaultExpanded: boolean;
  expandSignal?: number;
  fallbackSteps: readonly string[];
  feishuPermissionsJson?: string;
  onCopyText: (text: string, feedback: string) => Promise<void>;
};

const CONSOLE_URL_TOKEN = '{{consoleUrl}}';

function escapeRegExpLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function adaptGuideCopyForDomain(
  text: string,
  platform: ChannelPlatform,
  feishuDomain?: FeishuRegistrationDomain,
): string {
  const consoleUrl = resolveConsoleLink(platform, feishuDomain).url;
  let adapted = text.split(CONSOLE_URL_TOKEN).join(consoleUrl);
  if (platform === 'feishu' && feishuDomain === 'lark') {
    const feishuConsoleUrl = resolveConsoleLink('feishu', 'feishu').url;
    adapted = adapted.split(feishuConsoleUrl).join(consoleUrl);
  }
  return adapted;
}

function buildConsoleUrlPattern(
  platform: ChannelPlatform,
  feishuDomain?: FeishuRegistrationDomain,
): RegExp {
  const urls = new Set<string>([resolveConsoleLink(platform, feishuDomain).url]);
  if (platform === 'feishu') {
    urls.add(resolveConsoleLink('feishu', 'feishu').url);
    urls.add(resolveConsoleLink('feishu', 'lark').url);
  }
  const alternation = Array.from(urls).map(escapeRegExpLiteral).join('|');
  return new RegExp(`(${alternation}(?![\\w]))`, 'g');
}

function renderGuideTextWithLinks(
  raw: string,
  platform: ChannelPlatform,
  feishuDomain?: FeishuRegistrationDomain,
): ReactNode {
  const adapted = adaptGuideCopyForDomain(raw, platform, feishuDomain);
  const parts = adapted.split(buildConsoleUrlPattern(platform, feishuDomain));
  if (parts.length === 1) return adapted;
  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      <a
        key={`${part}-${idx}`}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        className="om-channel-external-link"
      >
        {part}
      </a>
    ) : (
      <Fragment key={idx}>{part}</Fragment>
    ),
  );
}

function adaptCommandForDomain(
  command: string,
  platform: ChannelPlatform,
  feishuDomain?: FeishuRegistrationDomain,
): string {
  if (platform === 'feishu' && feishuDomain === 'lark') {
    return command.replace(/--brand\s+feishu\b/g, '--brand lark');
  }
  return command;
}

function adaptCommandLabelForDomain(
  label: string | undefined,
  platform: ChannelPlatform,
  feishuDomain?: FeishuRegistrationDomain,
  translate?: (key: string) => string,
): string | undefined {
  if (!label || platform !== 'feishu' || feishuDomain !== 'lark') return label;
  return label
    .replace(/初始化飞书应用/g, translate?.('Initialize Lark app') ?? 'Initialize Lark app')
    .replace(/Initialize Feishu app/g, 'Initialize Lark app');
}

const guideCache = new Map<string, ChannelSetupGuideResponse>();

function modeIconName(mode: PrismChannelGuideMode): string {
  return mode.id === 'cli' || mode.id === 'manifest' ? 'code-s-slash-line' : 'layout-2-line';
}

export function resetChannelSetupGuideCacheForTests(): void {
  guideCache.clear();
}

export function ChannelSetupGuide({
  platform,
  feishuDomain,
  defaultExpanded,
  expandSignal,
  fallbackSteps,
  feishuPermissionsJson,
  onCopyText,
}: ChannelSetupGuideProps) {
  const { t, locale } = useI18n();
  const cacheKey = `${platform}:${locale}`;

  const [expanded, setExpanded] = useState(defaultExpanded);
  const [guideState, setGuideState] = useState<{
    key: string;
    guide: PrismPlatformSetupGuide | null;
  } | null>(() => {
    const cached = guideCache.get(cacheKey);
    return cached ? { key: cacheKey, guide: cached.guide } : null;
  });
  const [activeModeId, setActiveModeId] = useState<string>('');
  const [lightbox, setLightbox] = useState<{ url: string; alt: string } | null>(null);
  const [failedImageUrls, setFailedImageUrls] = useState<ReadonlySet<string>>(() => new Set());
  const [reloadNonce, setReloadNonce] = useState(0);

  useEffect(() => {
    return subscribePrivateAccountChanged(() => {
      if (!guideCache.has(cacheKey)) {
        setReloadNonce((prev) => prev + 1);
      }
    });
  }, [cacheKey]);

  useEffect(() => {
    setExpanded(defaultExpanded);
    setActiveModeId('');
  }, [defaultExpanded, platform]);

  useEffect(() => {
    if (expandSignal && expandSignal > 0) {
      setExpanded(true);
    }
  }, [expandSignal]);

  useEffect(() => {
    const cached = guideCache.get(cacheKey);
    if (cached) {
      setGuideState({ key: cacheKey, guide: cached.guide });
      return;
    }

    const controller = new AbortController();
    let active = true;
    const path = `channels/setup-guide?platform=${encodeURIComponent(platform)}&locale=${encodeURIComponent(locale)}`;

    void gatewayRequest<ChannelSetupGuideResponse>(path, 'GET', undefined, { signal: controller.signal })
      .then((response) => {
        if (!active || controller.signal.aborted) return;
        const normalized: ChannelSetupGuideResponse = {
          ...response,
          guide: response?.guide ?? null,
        };
        guideCache.set(cacheKey, normalized);
        setGuideState({ key: cacheKey, guide: normalized.guide });
      })
      .catch(() => {
        // fail-open: fall back to static setupSteps when setup guide endpoint fails or is aborted
        if (!active || controller.signal.aborted) return;
        setGuideState({ key: cacheKey, guide: null });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [cacheKey, locale, platform, reloadNonce]);

  const guide = guideState?.key === cacheKey ? guideState.guide : null;
  const modes = guide?.modes ?? [];
  const activeMode = modes.find((item) => item.id === activeModeId) ?? modes[0] ?? null;

  useEffect(() => {
    if (!lightbox) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setLightbox(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [lightbox]);

  const permissionsBlock = feishuPermissionsJson ? (
    <div className="om-channel-guide-permissions">
      <div className="om-channel-guide-permissions-copy">
        <strong>{t('Bot permissions JSON')}</strong>
        <p>{t('Paste into Permissions → Batch import in Console to grant required bot scopes at once.')}</p>
      </div>
      <Button
        variant="ghost"
        type="button"
        className="om-button"
        onClick={() => void onCopyText(feishuPermissionsJson, t('Permissions JSON copied'))}
      >
        <RemixIcon name="file-copy-line" size={13} />
        <span>{t('Copy permissions JSON')}</span>
      </Button>
    </div>
  ) : null;

  if (!guide || !activeMode) {
    return (
      <div className="om-channel-guide" data-platform={platform}>
        <div className="om-channel-guide-header">
          <Button
            variant="plain"
            type="button"
            className="om-channel-guide-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
          >
            <RemixIcon name={expanded ? 'arrow-down-s-line' : 'arrow-right-s-line'} size={15} />
            <span className="om-channel-guide-title">{t('Setup guide')}</span>
          </Button>
        </div>
        {expanded && (
          <div className="om-channel-guide-body">
            <ol className="om-channel-steps">
              {fallbackSteps.map((step) => (
                <li key={step}>{t(step)}</li>
              ))}
            </ol>
            {permissionsBlock}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="om-channel-guide" data-platform={platform}>
      <div className="om-channel-guide-header">
        <Button
          variant="plain"
          type="button"
          className="om-channel-guide-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          <RemixIcon name={expanded ? 'arrow-down-s-line' : 'arrow-right-s-line'} size={15} />
          <span className="om-channel-guide-title">{guide.title}</span>
        </Button>
      </div>

      {expanded && (
        <div className="om-channel-guide-body">
          <p className="om-channel-guide-summary">
            {renderGuideTextWithLinks(guide.summary, platform, feishuDomain)}
          </p>

          {guide.pitfallCallout && (
            <div className="om-channel-guide-callout" role="note">
              <RemixIcon name="alert-line" size={15} className="om-channel-guide-callout-icon" />
              <p>{renderGuideTextWithLinks(guide.pitfallCallout, platform, feishuDomain)}</p>
            </div>
          )}

          {modes.length > 1 && (
            <div className="om-channel-guide-tabs" role="tablist" aria-label={t('Guide modes')}>
              {modes.map((mode) => {
                const selected = mode.id === activeMode.id;
                return (
                  <Button
                    key={mode.id}
                    variant="plain"
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    data-active={selected ? 'true' : 'false'}
                    className="om-channel-guide-tab"
                    onClick={() => setActiveModeId(mode.id)}
                  >
                    <RemixIcon name={modeIconName(mode)} size={14} />
                    <span>{mode.label}</span>
                    {mode.badge && <span className="om-channel-guide-tab-badge">{mode.badge}</span>}
                  </Button>
                );
              })}
            </div>
          )}

          <div className="om-channel-guide-panel" role="tabpanel">
            {activeMode.intro && (
              <p className="om-channel-guide-intro">
                {renderGuideTextWithLinks(activeMode.intro, platform, feishuDomain)}
              </p>
            )}

            <ol className="om-channel-guide-step-list">
              {activeMode.steps.map((step) => (
                <li key={`${activeMode.id}-${step.stepNumber}`} className="om-channel-guide-step">
                  <div className="om-channel-guide-step-head">
                    <span className="om-channel-guide-step-num" aria-hidden="true">
                      {step.stepNumber}
                    </span>
                    <div className="om-channel-guide-step-copy">
                      <strong>{step.title}</strong>
                      <p>{renderGuideTextWithLinks(step.description, platform, feishuDomain)}</p>
                    </div>
                  </div>

                  {step.note && (
                    <p className="om-channel-guide-step-note">
                      {renderGuideTextWithLinks(step.note, platform, feishuDomain)}
                    </p>
                  )}

                  {step.checklist && step.checklist.length > 0 && (
                    <ul className="om-channel-guide-checklist">
                      {step.checklist.map((item) => (
                        <li key={item}>
                          <RemixIcon name="check-line" size={13} className="om-channel-guide-check-icon" />
                          <span>{renderGuideTextWithLinks(item, platform, feishuDomain)}</span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {step.commands && step.commands.length > 0 && (
                    <div className="om-channel-guide-commands">
                      {step.commands.map((cmd) => {
                        const resolvedCommand = adaptCommandForDomain(cmd.command, platform, feishuDomain);
                        const resolvedLabel = adaptCommandLabelForDomain(cmd.label, platform, feishuDomain, t);
                        return (
                          <div key={`${cmd.label ?? 'cmd'}-${cmd.command}`} className="om-channel-guide-cmd">
                            {resolvedLabel && <span className="om-channel-guide-cmd-label">{resolvedLabel}</span>}
                            <div className="om-channel-guide-cmd-row" data-multiline={resolvedCommand.includes('\n') ? 'true' : 'false'}>
                              <code className="om-channel-guide-cmd-code" data-multiline={resolvedCommand.includes('\n') ? 'true' : 'false'}>
                                {resolvedCommand}
                              </code>
                              <Button
                                variant="plain"
                                type="button"
                                className="om-channels-tonal-btn om-channel-guide-copy-btn"
                                onClick={() => void onCopyText(resolvedCommand, t('Command copied'))}
                              >
                                <RemixIcon name="file-copy-line" size={13} />
                                <span>{t('Copy')}</span>
                              </Button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {step.imageUrl && !failedImageUrls.has(step.imageUrl) && (
                    <Button
                      variant="plain"
                      type="button"
                      className="om-channel-guide-thumb"
                      aria-label={step.imageAlt ? `${t('View full screenshot')}: ${step.imageAlt}` : t('View full screenshot')}
                      onClick={() => setLightbox({
                        url: step.imageUrl!,
                        alt: step.imageAlt || t('Step {number}', { number: step.stepNumber }),
                      })}
                    >
                      <img
                        src={step.imageUrl}
                        alt={step.imageAlt || t('Step {number}', { number: step.stepNumber })}
                        loading="lazy"
                        className="om-channel-guide-thumb-img"
                        onError={() => {
                          const brokenUrl = step.imageUrl!;
                          setFailedImageUrls((prev) => {
                            if (prev.has(brokenUrl)) return prev;
                            const next = new Set(prev);
                            next.add(brokenUrl);
                            return next;
                          });
                        }}
                      />
                      <span className="om-channel-guide-thumb-zoom" aria-hidden="true">
                        <RemixIcon name="zoom-in-line" size={14} />
                      </span>
                    </Button>
                  )}
                </li>
              ))}
            </ol>
            {permissionsBlock}
          </div>
        </div>
      )}

      {lightbox && (
        <div
          className="om-channel-lightbox"
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.alt}
          tabIndex={-1}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              setLightbox(null);
            }
          }}
          onClick={() => setLightbox(null)}
        >
          <div className="om-channel-lightbox-surface" onClick={(event) => event.stopPropagation()}>
            <div className="om-channel-lightbox-head">
              <span className="om-channel-lightbox-caption">{lightbox.alt}</span>
              <IconButton
                type="button"
                size="sm"
                aria-label={t('Close preview')}
                icon={<RemixIcon name="close-line" size={16} />}
                onClick={() => setLightbox(null)}
              />
            </div>
            <img src={lightbox.url} alt={lightbox.alt} className="om-channel-lightbox-img" />
          </div>
        </div>
      )}
    </div>
  );
}
