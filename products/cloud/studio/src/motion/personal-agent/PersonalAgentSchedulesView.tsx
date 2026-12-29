import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import {
  RECOMMENDED_SCHEDULE_PRESETS,
  type PersonalAgentScheduleCadence,
  type PersonalAgentScheduleCreateInput,
  type PersonalAgentScheduleKind,
  type PersonalAgentSchedulePatchInput,
  type PersonalAgentScheduledTask,
} from '../../../../shared/personal-agent';
import { Select } from '../../components/ui/Select';
import { Tooltip } from '../../components/ui/Tooltip';
import { useI18n } from '../../i18n/I18n';
import { RemixIcon } from '../../icons/RemixIcons';
import { localizeScheduleTask } from './personalAgentHelpers';

type ScheduleFilterTab = 'suggested' | 'active' | 'paused' | 'completed';

export type PersonalAgentSchedulesViewProps = {
  schedules: PersonalAgentScheduledTask[];
  guestEmpty?: React.ReactNode;
  composerOpen?: boolean;
  onToggleComposer?: (open: boolean) => void;
  onCreate: (input: PersonalAgentScheduleCreateInput) => Promise<boolean | void>;
  onUpdate: (id: string, patch: PersonalAgentSchedulePatchInput) => Promise<void>;
  onRunNow: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onOpenChat?: (chatId: string) => void;
};

function cadenceLabel(cadence: PersonalAgentScheduleCadence): string {
  if (cadence === 'once') return 'One-time';
  if (cadence === 'hourly') return 'Hourly';
  if (cadence === 'weekly') return 'Weekly';
  return 'Daily';
}

function formatShortTime(iso: string | null | undefined, locale?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function PersonalAgentSchedulesView({
  schedules,
  guestEmpty,
  composerOpen: controlledComposerOpen,
  onToggleComposer,
  onCreate,
  onUpdate,
  onRunNow,
  onDelete,
  onOpenChat,
}: PersonalAgentSchedulesViewProps) {
  const { t, locale } = useI18n();
  const [internalCreateOpen, setInternalCreateOpen] = useState(false);
  const createOpen = controlledComposerOpen ?? internalCreateOpen;
  const setCreateOpen = (next: boolean) => {
    setInternalCreateOpen(next);
    onToggleComposer?.(next);
  };

  const activeCount = useMemo(() => schedules.filter((s) => s.status === 'active').length, [schedules]);
  const pausedCount = useMemo(() => schedules.filter((s) => s.status === 'paused').length, [schedules]);
  const completedCount = useMemo(() => schedules.filter((s) => s.status === 'completed').length, [schedules]);

  const [filterTab, setFilterTab] = useState<ScheduleFilterTab>(
    activeCount > 0 ? 'active' : 'suggested',
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [cadence, setCadence] = useState<PersonalAgentScheduleCadence>('daily');
  const [kind, setKind] = useState<PersonalAgentScheduleKind>('briefing');
  const [submitting, setSubmitting] = useState(false);
  const filtersRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const filters = filtersRef.current;
    if (!filters || filters.scrollWidth <= filters.clientWidth) return;
    const selected = filters.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!selected) return;
    const bounds = filters.getBoundingClientRect();
    const tab = selected.getBoundingClientRect();
    if (tab.left < bounds.left) filters.scrollLeft += tab.left - bounds.left;
    else if (tab.right > bounds.right) filters.scrollLeft += tab.right - bounds.right;
  }, [filterTab, activeCount, pausedCount, completedCount]);

  const addedPresetIds = useMemo(
    () => new Set(schedules.map((s) => s.presetId).filter((x): x is string => Boolean(x))),
    [schedules],
  );

  const visibleSchedules = useMemo(
    () => schedules.filter((s) => s.status === filterTab),
    [schedules, filterTab],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = title.trim();
    const cleanPrompt = prompt.trim() || cleanTitle;
    if (!cleanTitle || submitting) return;
    setSubmitting(true);
    try {
      const saved = await onCreate({
        title: cleanTitle,
        description: kind === 'creative_task' ? t('Run Agent task') : t('Workspace briefing'),
        prompt: cleanPrompt,
        cadence,
        kind,
      });
      if (saved === false) return;
      setTitle('');
      setPrompt('');
      setCreateOpen(false);
      setFilterTab('active');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddPreset = async (presetId: string) => {
    setBusyId(presetId);
    try {
      if (await onCreate({ presetId }) === false) return;
      setFilterTab('active');
    } finally {
      setBusyId(null);
    }
  };

  const runAction = async (id: string, fn: () => Promise<void>) => {
    setBusyId(id);
    try {
      await fn();
    } finally {
      setBusyId(null);
    }
  };

  const cloudNotice = (
    <div className="om-pa-cloud-notice" role="status">
      <RemixIcon name="time-line" size={15} />
      <span>
        {t('Scheduled automation is read-only in cloud Phase 1. Automated background runs roll out in Phase 2.')}
      </span>
    </div>
  );

  if (guestEmpty) {
    return (
      <div className="om-pa-view-scroll">
        <div className="om-pa-view-column">
          {cloudNotice}
          {guestEmpty}
        </div>
      </div>
    );
  }

  return (
    <div className="om-pa-view-scroll">
      <div className="om-pa-view-column">
        {cloudNotice}

        <div className="om-pa-view-head">
          <div ref={filtersRef} className="om-pa-filter-pills" role="tablist" aria-label={t('Follow up')}>
            {([
              { id: 'suggested', label: t('Suggested'), count: RECOMMENDED_SCHEDULE_PRESETS.length },
              { id: 'active', label: t('In progress'), count: activeCount },
              { id: 'paused', label: t('Paused'), count: pausedCount },
              { id: 'completed', label: t('Past runs'), count: completedCount },
            ] as const).map((tab) => (
              <Button
                key={tab.id}
                variant="plain"
                type="button"
                role="tab"
                aria-selected={filterTab === tab.id}
                className="om-pa-filter-pill"
                data-active={filterTab === tab.id ? 'true' : undefined}
                onClick={() => setFilterTab(tab.id)}
              >
                <span>{tab.label}</span>
                {tab.count > 0 && <span className="om-pa-filter-count">{tab.count}</span>}
              </Button>
            ))}
          </div>
          <Tooltip label={t('New follow-up')} description={t('Create a recurring check-in, digest, or creative task')} side="bottom">
            <Button
              variant="plain"
              type="button"
              className="om-pa-banner-cta"
              aria-expanded={createOpen}
              onClick={() => setCreateOpen(!createOpen)}
            >
              <RemixIcon name={createOpen ? 'close-line' : 'add-line'} size={14} />
              <span>{t('New follow-up')}</span>
            </Button>
          </Tooltip>
        </div>

        {createOpen && (
          <form className="om-pa-sched-sheet" onSubmit={(e) => void handleSubmit(e)}>
            <div className="om-pa-sched-sheet-head">
              <span className="om-subtitle om-pa-sched-sheet-title">{t('Create a scheduled task')}</span>
              <IconButton
                icon={<RemixIcon name="close-line" size={14} />}
                aria-label={t('Close')}
                onClick={() => setCreateOpen(false)}
              />
            </div>
            <input
              type="text"
              className="om-pa-field-input"
              value={title}
              placeholder={t('Follow-up title')}
              aria-label={t('Follow-up title')}
              onChange={(e) => setTitle(e.target.value)}
            />
            <textarea
              className="om-pa-sched-textarea"
              rows={2}
              value={prompt}
              placeholder={t('Task instructions')}
              aria-label={t('Task instructions')}
              onChange={(e) => setPrompt(e.target.value)}
            />
            <div className="om-pa-sched-controls">
              <Select
                label={t('Schedule cadence')}
                value={cadence}
                onCommit={(val) => setCadence(val as PersonalAgentScheduleCadence)}
                options={[
                  { value: 'daily', label: t('Daily') },
                  { value: 'weekly', label: t('Weekly') },
                  { value: 'hourly', label: t('Hourly') },
                  { value: 'once', label: t('One-time') },
                ]}
              />
              <Select
                label={t('Run mode')}
                value={kind}
                onCommit={(val) => setKind(val as PersonalAgentScheduleKind)}
                options={[
                  { value: 'briefing', label: t('Workspace briefing') },
                  { value: 'creative_task', label: t('Run Agent task') },
                ]}
              />
              <Button
                variant="plain"
                type="submit"
                className="om-pa-save-btn"
                disabled={submitting || !title.trim()}
              >
                {t('Create follow-up')}
              </Button>
            </div>
          </form>
        )}

        {filterTab === 'suggested' ? (
          <div className="om-pa-sched-list">
            {RECOMMENDED_SCHEDULE_PRESETS.map((preset) => {
              const added = addedPresetIds.has(preset.id);
              const busy = busyId === preset.id;
              return (
                <div key={preset.id} className="om-pa-sched-card">
                  <span className="om-pa-sched-icon">
                    <RemixIcon name={preset.icon} size={17} />
                  </span>
                  <div className="om-pa-sched-copy">
                    <div className="om-pa-sched-title-row">
                      <span className="om-pa-sched-title">{t(preset.title)}</span>
                      <span className="om-pa-sched-cadence">{t(cadenceLabel(preset.cadence))}</span>
                    </div>
                    <p className="om-pa-sched-desc">{t(preset.description)}</p>
                    <span className="om-pa-sched-meta">{t(preset.scheduleLabel)}</span>
                  </div>
                  <Tooltip label={added ? t('Already following') : t('Add to follow-ups')} description={added ? undefined : t('Add this routine to your active follow-ups')} side="top">
                    <Button
                      variant="plain"
                      type="button"
                      className="om-pa-action-btn"
                      data-tone={added ? undefined : 'primary'}
                      disabled={added || busy}
                      onClick={() => void handleAddPreset(preset.id)}
                    >
                      <RemixIcon name={added ? 'check-line' : 'add-line'} size={13} />
                      <span>{added ? t('Already following') : t('Add to follow-ups')}</span>
                    </Button>
                  </Tooltip>
                </div>
              );
            })}
          </div>
        ) : visibleSchedules.length === 0 ? (
          <div className="om-pa-view-empty">
            <p>{t('No follow-ups here yet')}</p>
            <Button variant="plain" type="button" className="om-pa-action-btn" onClick={() => setFilterTab('suggested')}>
              {t('Suggested')}
            </Button>
          </div>
        ) : (
          <div className="om-pa-sched-list">
            {visibleSchedules.map((item) => {
              const busy = busyId === item.id;
              const localized = localizeScheduleTask(item, t);
              return (
                <div key={item.id} className="om-pa-sched-card" data-status={item.status}>
                  <span className="om-pa-sched-icon">
                    <RemixIcon name={item.kind === 'creative_task' ? 'sparkling-line' : 'time-line'} size={17} />
                  </span>
                  <div className="om-pa-sched-copy">
                    <div className="om-pa-sched-title-row">
                      <span className="om-pa-sched-title">{localized.title}</span>
                      <span className="om-pa-sched-cadence">{t(cadenceLabel(item.cadence))}</span>
                    </div>
                    <p className="om-pa-sched-desc">{item.lastResultSummary || localized.description || item.prompt}</p>
                    <div className="om-pa-sched-meta">
                      <span>{localized.scheduleLabel}</span>
                      {item.nextRunAt && item.status === 'active' && (
                        <span>· {t('Next run')}: {formatShortTime(item.nextRunAt, locale)}</span>
                      )}
                      {item.lastRunAt && (
                        <span>· {t('Last run')}: {formatShortTime(item.lastRunAt, locale)}</span>
                      )}
                    </div>
                    <div className="om-pa-sched-actions">
                      <Tooltip label={t('Run now')} description={t('Execute this routine right away')} side="top">
                        <Button
                          variant="plain"
                          type="button"
                          className="om-pa-action-btn"
                          data-tone="primary"
                          disabled={busy}
                          onClick={() => void runAction(item.id, () => onRunNow(item.id))}
                        >
                          <RemixIcon name="play-fill" size={11} />
                          <span>{t('Run now')}</span>
                        </Button>
                      </Tooltip>
                      {item.status !== 'completed' && (
                        <Tooltip
                          label={item.status === 'active' ? t('Pause follow-up') : t('Resume follow-up')}
                          description={item.status === 'active' ? t('Stop this routine from running automatically') : t('Resume automatic scheduled runs')}
                          side="top"
                        >
                          <Button
                            variant="plain"
                            type="button"
                            className="om-pa-action-btn"
                            disabled={busy}
                            onClick={() =>
                              void runAction(item.id, () =>
                                onUpdate(item.id, { status: item.status === 'active' ? 'paused' : 'active' }),
                              )
                            }
                          >
                            <RemixIcon name={item.status === 'active' ? 'pause-fill' : 'play-fill'} size={11} />
                            <span>{item.status === 'active' ? t('Pause follow-up') : t('Resume follow-up')}</span>
                          </Button>
                        </Tooltip>
                      )}
                      {item.lastWorkerChatId && onOpenChat && (
                        <Tooltip label={t('Open full task view')} description={t('Jump to the dedicated Work Agent workspace for this task')} side="top">
                          <Button
                            variant="plain"
                            type="button"
                            className="om-pa-action-btn"
                            onClick={() => onOpenChat(item.lastWorkerChatId!)}
                          >
                            <RemixIcon name="arrow-right-up-line" size={12} />
                            <span>{t('Open')}</span>
                          </Button>
                        </Tooltip>
                      )}
                      <Tooltip label={t('Delete')} description={t('Delete this scheduled routine')} side="top">
                        <IconButton
                          icon={<RemixIcon name="delete-bin-line" size={13} />}
                          aria-label={t('Delete')}
                          disabled={busy}
                          onClick={() => void runAction(item.id, () => onDelete(item.id))}
                        />
                      </Tooltip>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
