import { useMemo, useState } from 'react';
import { Button } from 'open-design-ui/button';
import type { ChannelPlatform } from '../../../../shared/channels';
import {
  getSeedChannelErrorCatalog,
  renderWebError,
  type WebErrorTone,
} from '../../../../shared/channel-error-catalog/index';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { RiArrowDownSLine, RiArrowRightSLine, RiBookOpenLine, RiExternalLinkLine } from 'open-design-ui/icons';
import { studioPathname } from '../../utils/publicBase';

export type ChannelErrorAlertProps = {
  platform?: ChannelPlatform;
  rawMessage?: string | null;
  code?: string | null;
  httpStatus?: number | null;
  workspaceName?: string | null;
  sameWorkspace?: boolean;
  compact?: boolean;
  onOpenGuide?: (guideStepHint?: string) => void;
};

function toneIconName(tone: WebErrorTone): string {
  if (tone === 'warning') return 'alert-line';
  if (tone === 'info') return 'information-line';
  return 'error-warning-line';
}

function isExternalUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

function isChannelsPagePathname(pathname: string): boolean {
  const normalized = studioPathname(pathname).replace(/\/+$/, '') || '/';
  return normalized === '/settings/channels' || normalized === '/channels';
}

function isSameOriginChannelsSettingsLink(url: string, currentOrigin: string): boolean {
  try {
    const baseOrigin = currentOrigin || 'http://workspace.local';
    const parsed = new URL(url, baseOrigin);
    if (parsed.origin !== baseOrigin) return false;
    return isChannelsPagePathname(parsed.pathname);
  } catch {
    // fail-open: malformed action URLs are treated as non-channels links.
    return false;
  }
}

export function ChannelErrorAlert({
  platform,
  rawMessage,
  code,
  httpStatus,
  workspaceName,
  sameWorkspace,
  compact = false,
  onOpenGuide,
}: ChannelErrorAlertProps) {
  const { t, locale } = useI18n();
  const [expanded, setExpanded] = useState(!compact);

  const alert = useMemo(() => {
    const publicOrigin = typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : '';
    return renderWebError({
      catalog: getSeedChannelErrorCatalog(),
      locale,
      platform,
      code,
      httpStatus,
      rawMessage,
      vars: {
        publicOrigin,
        channelsUrl: publicOrigin ? `${publicOrigin}/settings/channels` : '/settings/channels',
        odiUrl: publicOrigin ? `${publicOrigin}/studio` : '/studio',
        billingUrl: publicOrigin ? `${publicOrigin}/settings/subscription` : '/settings/subscription',
      },
    });
  }, [code, httpStatus, locale, platform, rawMessage]);

  const hasDetails = alert.bullets.length > 0 || Boolean(alert.hint);
  const trimmedWorkspaceName = workspaceName?.trim() || '';
  const summaryText = alert.code === 'CHANNEL_BOT_ALREADY_BOUND' && trimmedWorkspaceName
    ? (sameWorkspace
        ? t('This bot is already connected in workspace "{workspace}". Remove the existing channel before reconnecting.', { workspace: trimmedWorkspaceName })
        : t('This bot is already connected to workspace "{workspace}". Disconnect it there before connecting here.', { workspace: trimmedWorkspaceName }))
    : alert.summary;
  const showRaw = Boolean(alert.rawMessage && alert.rawMessage.trim() && alert.rawMessage !== summaryText && alert.rawMessage !== alert.summary);
  const hasGuideAction = alert.actions.some((action) => action.kind === 'guide');
  const currentOrigin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  const onChannelsPage = typeof window !== 'undefined'
    && isChannelsPagePathname(window.location?.pathname ?? '');
  const linkActions = alert.actions.filter((action) => {
    if (!action.url) return false;
    if (onChannelsPage && isSameOriginChannelsSettingsLink(action.url, currentOrigin)) return false;
    return true;
  });

  return (
    <div
      className="om-channel-error-alert"
      role="alert"
      data-tone={alert.tone}
      data-error-code={alert.code}
      data-compact={compact ? 'true' : 'false'}
    >
      <div className="om-channel-error-alert-head">
        <RemixIcon
          name={toneIconName(alert.tone)}
          size={15}
          className="om-channel-error-alert-icon"
        />
        <div className="om-channel-error-alert-body">
          <div className="om-channel-error-alert-title-row">
            <strong className="om-channel-error-alert-title">{alert.title}</strong>
            <code className="om-channel-error-alert-code">{alert.code}</code>
          </div>
          <p className="om-channel-error-alert-summary">{summaryText}</p>

          {expanded && alert.bullets.length > 0 && (
            <ul className="om-channel-error-alert-bullets">
              {alert.bullets.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}

          {expanded && alert.hint && (
            <p className="om-channel-error-alert-hint">{alert.hint}</p>
          )}

          {showRaw && (
            <p className="om-channel-error-alert-raw">
              {t('Raw error')}: {alert.rawMessage}
            </p>
          )}

          {(hasDetails && compact || onOpenGuide && (hasGuideAction || alert.guideStepHint) || linkActions.length > 0) && (
            <div className="om-channel-error-alert-actions">
              {onOpenGuide && (hasGuideAction || alert.guideStepHint) && (
                <Button
                  variant="ghost"
                  type="button"
                  className="om-button"
                  onClick={() => onOpenGuide(alert.guideStepHint)}
                >
                  <RiBookOpenLine size={13} />
                  <span>{t('Open setup guide')}</span>
                </Button>
              )}

              {linkActions.map((action) => (
                <a
                  key={action.id}
                  href={action.url}
                  className="om-channel-error-alert-link"
                  {...(isExternalUrl(action.url!) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                >
                  <RiExternalLinkLine size={13} />
                  <span>{action.label}</span>
                </a>
              ))}

              {compact && hasDetails && (
                <Button
                  variant="ghost"
                  type="button"
                  className="om-button"
                  aria-expanded={expanded}
                  onClick={() => setExpanded((prev) => !prev)}
                >
                  {expanded ? <RiArrowDownSLine size={13} /> : <RiArrowRightSLine size={13} />}
                  <span>{expanded ? t('Hide details') : t('Show details')}</span>
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
