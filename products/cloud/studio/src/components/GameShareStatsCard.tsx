import { Button } from 'open-design-ui/button';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { WebPublishStatusResponse } from '../../../shared/web-publish';
import { sanitizeV2EntityId } from '../../../tracking/v2/contract.ts';
import { useI18n } from '../i18n/I18n';
import { publishAccountAttribution } from '../motion/pageTracking';
import { newTrackingId, send } from '../motion/reporting';
import { trackV2ElementClicked } from '../motion/trackingV2';
import { buildShareOnXUrl } from './WebPublishPopover';
import { formatPlayDuration } from './WebPublishStatsStrip';
import { webPublishClient } from './webPublishClient';
import { normalizeWebPublishStats } from './webPublishStats';
import './webPublishPopover.css';
import { RiBarChartBoxLine, RiCheckLine, RiErrorWarningLine, RiExternalLinkLine, RiFileCopyLine, RiGroupLine, RiPlayCircleLine, RiRefreshLine, RiShareForwardLine, RiSmartphoneLine, RiTimeLine } from 'open-design-ui/icons';

export interface GameShareStatsCardProps {
  gameId: string;
  gameTitle: string;
  status: WebPublishStatusResponse | null;
  onStatusChange: (next: WebPublishStatusResponse | null) => void;
  onOpenShare: () => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
}

/**
 * Always-visible creator telemetry card in Game Studio's left detail rail.
 * Keeps live play counts and zero-player share hooks immediately visible without
 * requiring the creator to open the Share popover first.
 */
export function GameShareStatsCard({
  gameId,
  gameTitle,
  status,
  onStatusChange,
  onOpenShare,
  onNotify,
}: GameShareStatsCardProps) {
  const { t, locale } = useI18n();
  const [refreshing, setRefreshing] = useState(false);
  const [copied, setCopied] = useState(false);
  const autoRefreshedRef = useRef<string | null>(null);
  const requestSeqRef = useRef(0);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  useEffect(() => () => {
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
  }, []);

  const loadStatus = useCallback(async (refreshRemote: boolean, silent = false) => {
    const seq = ++requestSeqRef.current;
    if (!silent) {
      setRefreshing(true);
    }
    try {
      const next = await webPublishClient.getStatus('game', gameId, {
        title: gameTitle,
        refresh: refreshRemote,
      });
      if (seq !== requestSeqRef.current) return;
      onStatusChangeRef.current(next);
      if (next.refreshFailed && !silent) {
        onNotifyRef.current?.(t('Could not refresh play stats. Showing last known data.'), 'error');
      }
    } catch {
      if (seq !== requestSeqRef.current) return;
      // Preserve existing snapshot; surface explicit floating toast on user-triggered manual refresh.
      if (!silent) {
        onNotifyRef.current?.(t('Could not refresh play stats. Showing last known data.'), 'error');
      }
    } finally {
      if (!silent && seq === requestSeqRef.current) setRefreshing(false);
    }
  }, [gameId, gameTitle, t]);

  // Read cached status on mount or game switch so the card hydrates immediately.
  useEffect(() => {
    autoRefreshedRef.current = null;
    void loadStatus(false, true);
  }, [gameId, loadStatus]);

  const pub = status?.active ?? null;
  const isPublished = pub?.status === 'published' && Boolean(pub.url);
  const signedIn = status?.accountSignedIn ?? false;

  // Stale-while-revalidate remote stats once per game view when published and older than 60s.
  useEffect(() => {
    if (!signedIn || !isPublished || !pub) return;
    const key = `${gameId}:${pub.slug}`;
    if (autoRefreshedRef.current === key) return;
    const stale = !pub.statsFetchedAt || Date.now() - pub.statsFetchedAt > 60_000;
    if (!stale) return;
    autoRefreshedRef.current = key;
    void loadStatus(true, true);
  }, [gameId, isPublished, loadStatus, pub, signedIn]);

  const resolvedAccountState = status?.accountState ?? (status ? (status.accountSignedIn ? 'signed-in' : 'signed-out') : undefined);
  const workId = sanitizeV2EntityId(gameId);
  const trackStatsClick = (element: 'copy_link' | 'share' | 'share_social' | 'open_external_preview' | 'refresh_status', optionValue?: string) => {
    trackV2ElementClicked(
      {
        page: 'studio',
        area: 'game_share_stats',
        element,
        ...(workId ? { work_id: workId } : {}),
        ...(optionValue ? { option_value: optionValue } : {}),
      },
      { studio: 'game', workType: 'game' },
    );
  };

  const handleCopy = async () => {
    if (!pub?.url) return;
    trackStatsClick('copy_link');
    try {
      await navigator.clipboard.writeText(pub.url);
      setCopied(true);
      onNotify?.(t('Share link copied'), 'info');
      send('web_publish_result', {
        publish_target: 'game',
        action: 'copy_link',
        outcome: 'success',
        copied: true,
        publish_attempt_id: newTrackingId(),
        ...publishAccountAttribution(resolvedAccountState),
      });
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify?.(t('Could not copy share link'), 'error');
      send('web_publish_result', {
        publish_target: 'game',
        action: 'copy_link',
        outcome: 'failure',
        copied: false,
        publish_attempt_id: newTrackingId(),
        ...publishAccountAttribution(resolvedAccountState),
      });
    }
  };

  const isStopped = pub?.status === 'stopped';

  // State 1: Not yet published or stopped — invite creator to publish or resume tracking.
  if (!isPublished || !pub?.url) {
    return (
      <section
        className="om-game-share-card"
        data-testid="game-share-stats-card"
        data-state={isStopped ? 'stopped' : 'unpublished'}
        aria-label={t('Live play data')}
      >
        <div className="om-game-share-card-head">
          <span className="om-game-share-card-title">
            <RiBarChartBoxLine size={14} />
            <strong>{t('Live play data')}</strong>
          </span>
          {isStopped && (
            <span className="om-game-share-card-pill">{t('Live page stopped')}</span>
          )}
        </div>
        <p className="om-game-share-card-copy">
          {t(isStopped
            ? 'An earlier share link for this file was stopped.'
            : 'Publish a play link to track live players, plays, and average session time here.')}
        </p>
        <div className="om-game-share-card-actions">
          <Button variant="plain" type="button" className="om-game-share-card-cta" data-primary="true" onClick={() => {
            trackStatsClick('share', isStopped ? 'resume' : 'publish');
            onOpenShare();
          }}>
            {isStopped ? <RiPlayCircleLine size={14} /> : <RiShareForwardLine size={14} />}
            <span>{t(isStopped ? 'Resume existing link' : 'Publish & track')}</span>
          </Button>
        </div>
      </section>
    );
  }

  // Cached records from older builds can miss counters; never format them unchecked.
  const stats = normalizeWebPublishStats(pub.stats);

  // State 2: Published without recorded plays yet (zero or pending cloud stats) —
  // invite the creator to share their game while showing em-dash placeholders instead of 0.
  if (!stats || stats.plays === 0) {
    return (
      <section className="om-game-share-card" data-testid="game-share-stats-card" data-state="waiting" aria-label={t('Live play data')}>
        <div className="om-game-share-card-head">
          <span className="om-game-share-card-title">
            <span className="om-web-publish-dot" aria-hidden="true" />
            <strong>{t('Live play data')}</strong>
          </span>
          <span className="om-game-share-card-head-tools">
            <span className="om-game-share-card-pill">{t('Live · Ready to share')}</span>
            <Button
              variant="plain"
              className="om-game-share-card-icon-btn"
              aria-label={t('Refresh status')}
              title={t('Refresh status')}
              disabled={refreshing}
              onClick={() => {
                trackStatsClick('refresh_status');
                void loadStatus(true, false);
              }}
            >
              <RiRefreshLine size={14} className={refreshing ? 'om-web-publish-spin' : undefined} />
            </Button>
          </span>
        </div>
        <p className="om-game-share-card-copy">
          {t('Your game is live — share it and invite people to play! Players and play time will appear here live.')}
        </p>
        <div className="om-game-share-card-preview-slots" aria-hidden="true">
          <div className="om-game-share-card-slot">
            <span className="om-game-share-card-slot-val">—</span>
            <span className="om-game-share-card-slot-lbl">{t('Players')}</span>
          </div>
          <div className="om-game-share-card-slot">
            <span className="om-game-share-card-slot-val">—</span>
            <span className="om-game-share-card-slot-lbl">{t('Plays')}</span>
          </div>
          <div className="om-game-share-card-slot">
            <span className="om-game-share-card-slot-val">—</span>
            <span className="om-game-share-card-slot-lbl">{t('Avg time')}</span>
          </div>
        </div>
        <div className="om-game-share-card-actions">
          <Button variant="plain" type="button" className="om-game-share-card-cta" data-primary="true" onClick={() => void handleCopy()}>
            {copied ? <RiCheckLine size={14} /> : <RiFileCopyLine size={14} />}
            <span>{t(copied ? 'Share link copied' : 'Copy share link')}</span>
          </Button>
          <a
            className="om-game-share-card-link-btn"
            href={buildShareOnXUrl(pub.url, { title: gameTitle, targetKind: 'game' })}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackStatsClick('share_social', 'x')}
          >
            <RiShareForwardLine size={14} />
            <span>{t('Share on X')}</span>
          </a>
        </div>
      </section>
    );
  }

  // State 3: Published with active player stats — 2x2 borderless tonal creator dashboard.
  const avgDuration = stats.avgDurationSec !== null ? formatPlayDuration(stats.avgDurationSec) : '—';
  const mobilePct = stats.mobileRatio !== null ? Math.round(stats.mobileRatio * 100) : null;

  return (
    <section className="om-game-share-card" data-testid="game-share-stats-card" data-state="active" aria-label={t('Live play data')}>
      <div className="om-game-share-card-head">
        <span className="om-game-share-card-title">
          <span className="om-web-publish-dot" aria-hidden="true" />
          <strong>{t('Live play data')}</strong>
        </span>
        <span className="om-game-share-card-head-tools">
          <Button
            variant="plain"
            className="om-game-share-card-icon-btn"
            aria-label={t(copied ? 'Share link copied' : 'Copy share link')}
            title={t(copied ? 'Share link copied' : 'Copy share link')}
            onClick={() => void handleCopy()}
          >
            {copied ? <RiCheckLine size={14} /> : <RiFileCopyLine size={14} />}
          </Button>
          <a
            className="om-game-share-card-icon-btn"
            href={pub.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={t('Open in new window')}
            title={t('Open in new window')}
            onClick={() => trackStatsClick('open_external_preview')}
          >
            <RiExternalLinkLine size={14} />
          </a>
          <Button
            variant="plain"
            className="om-game-share-card-icon-btn"
            aria-label={t('Refresh status')}
            title={t('Refresh status')}
            disabled={refreshing}
            onClick={() => {
              trackStatsClick('refresh_status');
              void loadStatus(true, false);
            }}
          >
            <RiRefreshLine size={14} className={refreshing ? 'om-web-publish-spin' : undefined} />
          </Button>
        </span>
      </div>

      <div className="om-game-share-card-grid">
        <div className="om-game-share-card-kpi" data-testid="game-share-kpi-players">
          <span className="om-game-share-card-kpi-label">
            <RiGroupLine size={12} />
            <span>{t('Players')}</span>
          </span>
          <strong className="om-game-share-card-kpi-value">{stats.uniquePlayers.toLocaleString(locale)}</strong>
          <span className="om-game-share-card-kpi-sub">
            {t('7d · {count}', { count: stats.last7dUniquePlayers.toLocaleString(locale) })}
          </span>
        </div>

        <div className="om-game-share-card-kpi" data-testid="game-share-kpi-plays">
          <span className="om-game-share-card-kpi-label">
            <RiPlayCircleLine size={12} />
            <span>{t('Plays')}</span>
          </span>
          <strong className="om-game-share-card-kpi-value">{stats.plays.toLocaleString(locale)}</strong>
          <span className="om-game-share-card-kpi-sub">
            {t('7d · {count}', { count: stats.last7dPlays.toLocaleString(locale) })}
          </span>
        </div>

        <div className="om-game-share-card-kpi" data-testid="game-share-kpi-duration">
          <span className="om-game-share-card-kpi-label">
            <RiTimeLine size={12} />
            <span>{t('Avg time')}</span>
          </span>
          <strong className="om-game-share-card-kpi-value">{avgDuration}</strong>
          <span className="om-game-share-card-kpi-sub">{t('Per session')}</span>
        </div>

        <div className="om-game-share-card-kpi" data-testid="game-share-kpi-mobile">
          <span className="om-game-share-card-kpi-label">
            <RiSmartphoneLine size={12} />
            <span>{t('Mobile')}</span>
          </span>
          <strong className="om-game-share-card-kpi-value">
            {mobilePct !== null ? `${mobilePct}%` : '—'}
          </strong>
          {mobilePct !== null ? (
            <span className="om-game-share-card-bar" aria-hidden="true">
              <span className="om-game-share-card-bar-fill" style={{ width: `${mobilePct}%` }} />
            </span>
          ) : (
            <span className="om-game-share-card-kpi-sub">{t('Device split')}</span>
          )}
        </div>
      </div>

      {stats.errorCount > 0 && (
        <div className="om-game-share-card-alert" data-testid="game-share-card-errors" role="status">
          <RiErrorWarningLine size={13} />
          <span>{t('{count} load errors detected', { count: stats.errorCount.toLocaleString(locale) })}</span>
        </div>
      )}
    </section>
  );
}
