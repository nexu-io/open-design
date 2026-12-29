import type { WebPublishStats } from '../../../shared/web-publish';
import { useI18n } from '../i18n/I18n';
import { normalizeWebPublishStats } from './webPublishStats';
import './webPublishPopover.css';
import { RiBarChartBoxLine, RiErrorWarningLine, RiSparklingLine } from 'open-design-ui/icons';

export function formatPlayDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  if (safe < 60) return `${safe}s`;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins < 60) return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
}

export function WebPublishStatsStrip({
  stats: rawStats,
  isLive = false,
  compact = false,
}: {
  stats?: WebPublishStats | null;
  isLive?: boolean;
  compact?: boolean;
}) {
  const { t, locale } = useI18n();
  // Cached records from older builds can miss counters; never format them unchecked.
  const stats = normalizeWebPublishStats(rawStats);

  if (!stats || stats.plays === 0) {
    if (!isLive) return null;
    return (
      <div
        className={
          compact
            ? 'om-web-publish-stats om-web-publish-stats--compact om-web-publish-stats--hook'
            : 'om-web-publish-stats om-web-publish-stats--hook'
        }
        data-testid="web-publish-stats-empty"
      >
        <RiSparklingLine size={13} className="om-web-publish-stats-hook-icon" />
        <span className="om-web-publish-stats-summary">
          {t('Share your link to invite players — live plays and session time will show up here.')}
        </span>
      </div>
    );
  }

  const players = stats.uniquePlayers.toLocaleString(locale);
  const plays = stats.plays.toLocaleString(locale);
  const avgDuration = stats.avgDurationSec !== null ? formatPlayDuration(stats.avgDurationSec) : null;
  const mobilePct = stats.mobileRatio !== null && stats.plays > 0 ? Math.round(stats.mobileRatio * 100) : null;
  const titleParts = [
    t('Last 7 days: {players} players · {plays} plays', {
      players: stats.last7dUniquePlayers.toLocaleString(locale),
      plays: stats.last7dPlays.toLocaleString(locale),
    }),
    ...(mobilePct !== null ? [t('Mobile {percent}%', { percent: mobilePct })] : []),
  ];

  return (
    <div
      className={compact ? 'om-web-publish-stats om-web-publish-stats--compact' : 'om-web-publish-stats'}
      data-testid="web-publish-stats"
      title={titleParts.join(' · ')}
    >
      <RiBarChartBoxLine size={13} className="om-web-publish-stats-icon" />
      <span className="om-web-publish-stats-summary">
        {t('{players} players · {plays} plays', { players, plays })}
        {avgDuration ? ` · ${t('avg {duration}', { duration: avgDuration })}` : ''}
      </span>
      {stats.errorCount > 0 && (
        <span className="om-web-publish-stats-errors" data-testid="web-publish-stats-errors">
          <RiErrorWarningLine size={12} />
          <span>{t('{count} errors', { count: stats.errorCount.toLocaleString(locale) })}</span>
        </span>
      )}
    </div>
  );
}
