import { useMemo, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { CHANNEL_PLATFORM_CATALOG } from '../../../../shared/channels';
import {
  RECOMMENDED_SCHEDULE_PRESETS,
  type ManagedSessionSummary,
  type PersonalAgentActivityItem,
  type PersonalAgentSessionAction,
  type PersonalAgentStateSnapshot,
} from '../../../../shared/personal-agent';
import {
  MenuItem,
  MenuSeparator,
  SharedMenuRoot,
  SharedMenuTrigger,
  createMenuHandle,
} from '../../components/ui/Menu';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { ChannelPlatformIcon } from '../ChannelPlatformIcon';
import {
  activityStatusLabel,
  cleanActivitySummary,
  formatDayHeading,
  formatDividerTimestamp,
  type DrawerActivityMenuPayload,
  type DrawerFileItem,
  type DrawerTab,
} from './drawerHelpers';
import { localizeScheduleLabel } from './personalAgentHelpers';

const PRESET_BY_ID = new Map(RECOMMENDED_SCHEDULE_PRESETS.map((preset) => [preset.id, preset]));

export type PersonalAgentDrawerActivityTabProps = {
  state: PersonalAgentStateSnapshot | null;
  busySessionId: string | null;
  filesBySessionId: Map<string, DrawerFileItem[]>;
  sessionById: Map<string, ManagedSessionSummary>;
  onOpenChat: (chatId: string) => void;
  onSessionAction: (chatId: string, action: PersonalAgentSessionAction) => void;
  onOpenFile: (file: DrawerFileItem) => void;
  onChangeTab: (tab: DrawerTab) => void;
};

export function PersonalAgentDrawerActivityTab({
  state,
  busySessionId,
  filesBySessionId,
  sessionById,
  onOpenChat,
  onSessionAction,
  onOpenFile,
  onChangeTab,
}: PersonalAgentDrawerActivityTabProps) {
  const { t, locale } = useI18n();
  const [activitySearch, setActivitySearch] = useState('');
  const activityMenuHandle = useMemo(() => createMenuHandle<DrawerActivityMenuPayload>(), []);

  const channelNameByPlatform = useMemo(
    () => new Map(CHANNEL_PLATFORM_CATALOG.map((spec) => [spec.id, t(spec.name)])),
    [t],
  );

  const { unifiedActivities, liveIds } = useMemo(() => {
    const base = state?.activities ?? [];
    // Only the newest task row represents the live session. Preserve older
    // activity history and unrelated events that reference the same chat.
    const latest = new Map<string, PersonalAgentActivityItem>();
    for (const item of base) {
      if (!item.chatId || !['session', 'channel', 'task'].includes(item.kind)) continue;
      const prior = latest.get(item.chatId);
      if (!prior || Date.parse(item.updatedAt) > Date.parse(prior.updatedAt)) latest.set(item.chatId, item);
    }
    const liveIds = new Set(Array.from(latest.values(), item => item.id));
    const seenChatIds = new Set(base.map(item => item.chatId));
    const merged: PersonalAgentActivityItem[] = base.map(item => {
      if (!item.chatId || latest.get(item.chatId) !== item) return item;
      const session = sessionById.get(item.chatId);
      if (!session || Date.parse(session.updatedAt) <= Date.parse(item.updatedAt)) return item;
      return {
        ...item,
        updatedAt: session.updatedAt,
        title: session.title || item.title,
        summary: session.previewText || item.summary,
      };
    });
    for (const s of state?.sessions ?? []) {
      if (seenChatIds.has(s.chatId)) continue;
      liveIds.add(`session:${s.chatId}`);
      merged.push({
        id: `session:${s.chatId}`,
        kind: 'session',
        title: s.title,
        summary: s.previewText ?? '',
        status:
          s.state === 'running'
            ? 'in_progress'
            : s.state === 'waiting'
              ? 'waiting'
              : s.state === 'failed' || s.state === 'cancelled'
                ? 'failed'
                : 'completed',
        chatId: s.chatId,
        createdAt: s.updatedAt,
        updatedAt: s.updatedAt,
      });
    }
    merged.sort((a, b) => {
      const ta = Date.parse(a.updatedAt);
      const tb = Date.parse(b.updatedAt);
      return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
    });
    return { unifiedActivities: merged, liveIds };
  }, [state?.activities, state?.sessions, sessionById]);

  const presetSchedulesByTitle = useMemo(() => {
    const map = new Map<string, { presetId: string; cadence: 'once' | 'hourly' | 'daily' | 'weekly'; scheduleLabel: string }>();
    for (const sched of state?.schedules ?? []) {
      if (!sched.presetId) continue;
      const preset = PRESET_BY_ID.get(sched.presetId);
      if (preset && sched.title === preset.title) {
        map.set(sched.title, {
          presetId: sched.presetId,
          cadence: sched.cadence,
          scheduleLabel: sched.scheduleLabel,
        });
      }
    }
    return map;
  }, [state?.schedules]);

  const scheduleByTitle = useMemo(() => {
    const map = new Map<string, { presetId?: string; cadence: 'once' | 'hourly' | 'daily' | 'weekly' }>();
    for (const sched of state?.schedules ?? []) {
      if (!map.has(sched.title)) {
        map.set(sched.title, { presetId: sched.presetId, cadence: sched.cadence });
      }
    }
    return map;
  }, [state?.schedules]);

  const resolveActivityDisplay = useMemo(() => {
    return (item: PersonalAgentActivityItem) => {
      const session = item.chatId && (liveIds.has(item.id) || item.kind === 'schedule') ? sessionById.get(item.chatId) : undefined;
      const effectiveStatus: PersonalAgentActivityItem['status'] =
        (session?.pendingApprovalCount ?? 0) > 0
          ? 'waiting'
          : session?.state === 'waiting'
            ? 'waiting'
            : session?.state === 'failed' || session?.state === 'cancelled'
              ? 'failed'
              : session?.state === 'running'
                ? 'in_progress'
                : item.status;
      const originLabel = item.platform
        ? (channelNameByPlatform.get(item.platform) ?? item.platform)
        : undefined;
      const rawInnerTitle = item.kind === 'schedule' && item.title.startsWith('Scheduled: ')
        ? item.title.slice('Scheduled: '.length)
        : item.title;
      const matchedPresetSched = item.kind === 'schedule' ? presetSchedulesByTitle.get(rawInnerTitle) : undefined;
      const matchedSched = item.kind === 'schedule' ? scheduleByTitle.get(rawInnerTitle) : undefined;
      const localizedInnerTitle = matchedPresetSched ? t(rawInnerTitle) : rawInnerTitle;
      const displayTitle = item.kind === 'schedule' && item.title.startsWith('Scheduled: ')
        ? t('Scheduled: {title}', { title: localizedInnerTitle })
        : localizedInnerTitle;
      const rawSummary = item.summary || session?.previewText || '';
      const localizedSummary = item.kind === 'schedule'
        ? localizeScheduleLabel(rawSummary, t, matchedPresetSched ?? matchedSched)
        : rawSummary;
      const summaryText = localizedSummary === 'Running in background…' ? '' : cleanActivitySummary(localizedSummary);
      const statusText = t(session?.state === 'cancelled' ? 'Cancelled' : activityStatusLabel(effectiveStatus));
      return {
        session,
        effectiveStatus,
        originLabel,
        displayTitle,
        summaryText,
        statusText,
      };
    };
  }, [channelNameByPlatform, liveIds, presetSchedulesByTitle, scheduleByTitle, sessionById, t]);

  const filteredActivities = useMemo(() => {
    const q = activitySearch.trim().toLowerCase();
    if (!q) return unifiedActivities;
    return unifiedActivities.filter((item) => {
      const display = resolveActivityDisplay(item);
      return (
        item.title.toLowerCase().includes(q)
        || display.displayTitle.toLowerCase().includes(q)
        || (display.session?.title.toLowerCase().includes(q) ?? false)
        || (item.summary?.toLowerCase().includes(q) ?? false)
        || display.summaryText.toLowerCase().includes(q)
        || display.statusText.toLowerCase().includes(q)
        || (display.session?.previewText?.toLowerCase().includes(q) ?? false)
        || (item.chatId?.toLowerCase().includes(q) ?? false)
        || (display.originLabel?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [unifiedActivities, activitySearch, resolveActivityDisplay]);

  const groupedActivities = useMemo(() => {
    const groups: Array<{ label: string; items: PersonalAgentActivityItem[] }> = [];
    for (const item of filteredActivities) {
      const label = formatDayHeading(item.updatedAt, t, locale);
      const last = groups.at(-1);
      if (last && last.label === label) last.items.push(item);
      else groups.push({ label, items: [item] });
    }
    return groups;
  }, [filteredActivities, t, locale]);

  return (
    <div className="om-pa-drawer-body">
      <div className="om-pa-search-wrap">
        <RemixIcon name="search-line" size={13} />
        <input
          type="text"
          data-panel-search-input
          value={activitySearch}
          placeholder={t('Search activity…')}
          onChange={(e) => setActivitySearch(e.target.value)}
        />
      </div>
      {groupedActivities.length === 0 ? (
        <div className="om-pa-drawer-empty">
          <p className="om-pa-muted-empty">{t('No activity yet')}</p>
        </div>
      ) : (
        groupedActivities.map((group) => (
          <div key={group.label} className="om-pa-day-group">
            <div className="om-pa-day-heading">{group.label}</div>
            {group.items.map((item) => {
              const {
                session,
                effectiveStatus,
                originLabel,
                displayTitle,
                summaryText,
                statusText,
              } = resolveActivityDisplay(item);
              const isFocused = Boolean(item.chatId && state?.profile.activeWorkerChatId === item.chatId);
              const busy = Boolean(item.chatId && busySessionId === item.chatId);
              const sessionFiles = item.chatId ? (filesBySessionId.get(item.chatId) ?? []) : [];
              const hasUrgent = Boolean(
                item.chatId && ((session?.pendingApprovalCount ?? 0) > 0 || session?.state === 'running'),
              );
              const mainContent = (
                <>
                  <span className="om-pa-activity-icon" data-kind={item.kind}>
                    {item.platform ? (
                      <ChannelPlatformIcon platform={item.platform} size={18} />
                    ) : (
                      <RemixIcon
                        name={
                          item.kind === 'memory'
                            ? 'brain-line'
                            : item.kind === 'schedule'
                              ? 'time-line'
                              : item.kind === 'publish'
                                ? 'global-line'
                                : item.kind === 'session'
                                  ? 'chat-1-line'
                                  : 'sparkling-line'
                        }
                        size={16}
                      />
                    )}
                  </span>
                  <span className="om-pa-activity-copy">
                    <span className="om-pa-activity-head">
                      <span className="om-pa-activity-title">{displayTitle}</span>
                      {isFocused && (
                        <span className="om-badge" data-size="xs" data-tone="agent">{t('Current task')}</span>
                      )}
                      {item.kind === 'schedule' && (
                        <span className="om-pa-activity-kind-hint" aria-hidden="true">
                          <RemixIcon name="time-line" size={12} />
                        </span>
                      )}
                    </span>
                    <span className="om-pa-activity-meta">
                      <span className="om-pa-state-dot" data-state={effectiveStatus} aria-hidden="true" />
                      <span className="om-pa-activity-status-label" data-state={effectiveStatus}>
                        {statusText}
                      </span>
                      <span className="om-pa-activity-sep" aria-hidden="true">·</span>
                      <span className="om-pa-activity-time">{formatDividerTimestamp(item.updatedAt, locale)}</span>
                      {originLabel && (
                        <>
                          <span className="om-pa-activity-sep" aria-hidden="true">·</span>
                          <span className="om-pa-activity-origin">{originLabel}</span>
                        </>
                      )}
                      {session && session.pendingApprovalCount > 0 && (
                        <>
                          <span className="om-pa-activity-sep" aria-hidden="true">·</span>
                          <span className="om-pa-activity-approval-note">
                            {session.pendingApprovalCount} {t('approval')}
                          </span>
                        </>
                      )}
                    </span>
                    {summaryText && (
                      <span className="om-pa-activity-summary">{summaryText}</span>
                    )}
                  </span>
                </>
              );
              return (
                <div
                  key={item.id}
                  className="om-pa-activity-row"
                  data-clickable={item.chatId ? 'true' : undefined}
                  data-focused={isFocused ? 'true' : undefined}
                >
                  <div className="om-pa-activity-top">
                    {item.chatId ? (
                      <Button
                        variant="plain"
                        type="button"
                        className="om-pa-activity-main"
                        onClick={() => onOpenChat(item.chatId!)}
                      >
                        {mainContent}
                      </Button>
                    ) : (
                      <div className="om-pa-activity-main" data-static="true">
                        {mainContent}
                      </div>
                    )}
                    {item.chatId && (
                      <span className="om-pa-activity-more">
                        <SharedMenuTrigger
                          handle={activityMenuHandle}
                          payload={{
                            chatId: item.chatId,
                            title: item.title,
                            session,
                            isFocused,
                          }}
                          tooltip={t('More')}
                          trigger={
                            <IconButton
                              size="sm"
                              variant="ghost"
                              icon={<RemixIcon name="more-line" size={14} />}
                              aria-label={t('More')}
                            />
                          }
                        />
                      </span>
                    )}
                  </div>
                  {hasUrgent && item.chatId && (
                    <div className="om-pa-activity-urgent">
                      {(session?.pendingApprovalCount ?? 0) > 0 && (
                        <Button
                          variant="primary"
                          size="md"
                          type="button"
                          data-tone="primary"
                          disabled={busy}
                          onClick={() => onSessionAction(item.chatId!, 'approve')}
                        >
                          {t('Approve')}
                        </Button>
                      )}
                      {session?.state === 'running' && (
                        <Button
                          variant="danger"
                          size="md"
                          type="button"
                          data-tone="danger"
                          disabled={busy}
                          onClick={() => onSessionAction(item.chatId!, 'stop')}
                        >
                          {t('Stop')}
                        </Button>
                      )}
                    </div>
                  )}
                  {sessionFiles.length > 0 && (
                    <div className="om-pa-activity-files">
                      {sessionFiles.slice(0, 2).map((f) => (
                        <Button
                          key={f.key}
                          variant="plain"
                          type="button"
                          className="om-pa-activity-file-chip"
                          title={f.title}
                          onClick={() => onOpenFile(f)}
                        >
                          <span className="om-pa-activity-file-icon" data-tone={f.tone} aria-hidden="true">
                            <RemixIcon name={f.icon} size={12} />
                          </span>
                          <span className="om-pa-activity-file-label">{f.title}</span>
                        </Button>
                      ))}
                      {sessionFiles.length > 2 && (
                        <Button
                          variant="plain"
                          type="button"
                          className="om-pa-activity-file-chip"
                          title={t('View all files')}
                          onClick={() => onChangeTab('files')}
                        >
                          <span>+{sessionFiles.length - 2}</span>
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))
      )}
      <SharedMenuRoot handle={activityMenuHandle} side="bottom" align="end" aria-label={t('More')}>
        {(payload) => {
          if (!payload) return null;
          const busy = busySessionId === payload.chatId;
          return (
            <>
              <MenuItem
                icon={<RemixIcon name={payload.isFocused ? 'check-line' : 'chat-1-line'} size={14} />}
                disabled={busy || payload.isFocused}
                onClick={() => onSessionAction(payload.chatId, 'focus')}
              >
                {payload.isFocused ? t('Current task') : t('Continue here')}
              </MenuItem>
              <MenuItem
                icon={<RemixIcon name="eye-line" size={14} />}
                disabled={busy}
                onClick={() => onSessionAction(payload.chatId, 'inspect')}
              >
                {t('Inspect')}
              </MenuItem>
              {(payload.session?.pendingApprovalCount ?? 0) > 0 && (
                <MenuItem
                  icon={<RemixIcon name="check-line" size={14} />}
                  disabled={busy}
                  onClick={() => onSessionAction(payload.chatId, 'approve')}
                >
                  {t('Approve')}
                </MenuItem>
              )}
              {payload.session?.state === 'running' && (
                <MenuItem
                  icon={<RemixIcon name="stop-fill" size={14} />}
                  disabled={busy}
                  onClick={() => onSessionAction(payload.chatId, 'stop')}
                >
                  {t('Stop')}
                </MenuItem>
              )}
              <MenuSeparator />
              <MenuItem
                icon={<RemixIcon name="arrow-right-up-line" size={14} />}
                onClick={() => onOpenChat(payload.chatId)}
              >
                {t('View task')}
              </MenuItem>
            </>
          );
        }}
      </SharedMenuRoot>
    </div>
  );
}
