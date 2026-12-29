import { Button } from 'open-design-ui/button';
import { ApproveQueueTasks, RenameQueueTask, type QueueActionsProps } from './DramaQueueActions';
import type { WorkflowAppQueueScope, WorkflowAppRunRecord } from '../../../shared/workflow-apps';
import { TurnaroundImage, useImageReview } from './TurnaroundImage';
import { FilterChip } from '../components/ui/FilterChip';
import { Menu, MenuRadioGroup, MenuRadioItem } from '../components/ui/Menu';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import {
  clipSummary,
  dramaJobError,
  dramaRunLabel,
  getRunStepLabel,
  runProgressPercent,
  shotsAggregatePercent,
  statusTagClass,
  type DramaAdQueueFilter,
} from './dramaAdHelpers';

interface DramaAdQueuePanelProps extends QueueActionsProps {
  readonly queueScope: WorkflowAppQueueScope;
  readonly queueFilter: DramaAdQueueFilter;
  readonly queueCounts: {
    readonly all: number;
    readonly review: number;
    readonly running: number;
    readonly done: number;
    readonly error: number;
  };
  readonly filteredRuns: readonly WorkflowAppRunRecord[];
  readonly selectedRun: WorkflowAppRunRecord | null;
  readonly todayCompleted: number;
  readonly runVideoModelLabel: (run: WorkflowAppRunRecord) => string;
  readonly onScopeChange: (scope: WorkflowAppQueueScope) => void;
  readonly onFilterChange: (filter: DramaAdQueueFilter) => void;
  readonly onManualRefresh: () => void;
  readonly onSelectRun: (run: WorkflowAppRunRecord) => void;
  readonly onOpenExport: () => void;
}

export function DramaAdQueuePanel({
  queueScope,
  queueFilter,
  queueCounts,
  filteredRuns,
  production,
  runs,
  ownerId,
  onRename,
  presets,
  selectedRun,
  todayCompleted,
  runVideoModelLabel,
  onScopeChange,
  onFilterChange,
  onManualRefresh,
  onBatchApprove,
  onSelectRun,
  onOpenExport,
}: DramaAdQueuePanelProps) {
  const { t } = useI18n();
  const { batchBlocked } = useImageReview();

  return (
    <section id="od-wa-queue" className="od-wa-pane od-wa-pane-queue" aria-label={t('Production Queue')}>
      <div className="od-wa-pane-head">
        <span className="od-wa-pane-title">
          <span className="od-wa-step-num od-wa-mono">2</span>
          <span className="od-wa-pane-title-text">{t('Production Queue')}</span>
        </span>
        <div className="od-wa-head-actions">
          <Menu
            modal={false}
            side="bottom"
            align="end"
            aria-label={t('Queue scope')}
            trigger={
              <Button variant="ghost" size="sm" type="button">
                <span>{queueScope === 'team' ? t('Team') : t('Mine')}</span>
                <RemixIcon name="arrow-down-s-line" size={13} />
              </Button>
            }
          >
            <MenuRadioGroup
              value={queueScope}
              onValueChange={(next) => {
                if (next === 'team' || next === 'mine') onScopeChange(next);
              }}
            >
              <MenuRadioItem value="team">{t('Team')}</MenuRadioItem>
              <MenuRadioItem value="mine">{t('Mine')}</MenuRadioItem>
            </MenuRadioGroup>
          </Menu>
          <Tooltip label={t('Refresh')} side="bottom">
            <Button
              variant="ghost"
              size="sm"
              type="button"
              aria-label={t('Refresh')}
              icon={<RemixIcon name="refresh-line" size={14} />}
              onClick={onManualRefresh}
            />
          </Tooltip>
        </div>
      </div>

      <div className="od-wa-q-filters">
        {[
          { key: 'all' as const, label: t('All'), count: queueCounts.all },
          { key: 'review' as const, label: t('Pending'), count: queueCounts.review },
          { key: 'running' as const, label: t('Active'), count: queueCounts.running },
          { key: 'done' as const, label: t('Ready'), count: queueCounts.done },
          { key: 'error' as const, label: t('Issues'), count: queueCounts.error },
        ].map((tab) => (
          <FilterChip
            key={tab.key}
            active={queueFilter === tab.key}
            className="od-wa-filter-chip"
            onClick={() => onFilterChange(tab.key)}
          >
            <span>{tab.label}</span>
            <span className="od-wa-mono">{tab.count}</span>
          </FilterChip>
        ))}
      </div>

      {production ? (
        <ApproveQueueTasks
          runs={runs} ownerId={ownerId} presets={presets} batchBlocked={batchBlocked} onBatchApprove={onBatchApprove}
        />
      ) : queueCounts.review > 0 && (
        <div className="od-wa-review-banner">
          <span>{t('{count} turnaround(s) awaiting approval', { count: queueCounts.review })}</span>
          <Button variant="primary" size="sm" type="button" disabled={batchBlocked} onClick={onBatchApprove}>
            {t('Approve all')}
          </Button>
        </div>
      )}

      <div className="od-wa-pane-scroll">
        <div className="od-wa-q-list">
          {filteredRuns.length === 0 ? (
            <div className="od-wa-empty-queue">
              <div className="od-wa-empty-icon" aria-hidden="true">
                <RemixIcon name="film-line" size={18} />
              </div>
              <div className="od-wa-empty-title">{t('No runs in this filter yet')}</div>
              <div className="od-wa-empty-desc">
                {t('Add or import scripts in Script Intake, then send them to the production queue.')}
              </div>
            </div>
          ) : (
            filteredRuns.map((run) => {
              const runError = dramaJobError(run.errorMessage, t);
              const pct = runProgressPercent(run);
              const isRunActive = run.status === 'running' || run.status === 'queued';
              const runShots = run.state.shots ?? [];
              const doneShots = runShots.filter((s) => s.status === 'succeeded').length;
              const stepText = getRunStepLabel(run, t);
              const stepProgressText = run.status === 'awaiting_confirmation' && run.state.scene
                ? '' : run.currentStep === 'shots' && runShots.length > 0
                  ? isRunActive
                    ? `${stepText} (${doneShots}/${runShots.length}) · ${shotsAggregatePercent(runShots)}%`
                    : `${stepText} (${doneShots}/${runShots.length})`
                  : isRunActive
                    ? `${stepText} · ${pct}%`
                    : stepText;
              const barClass =
                run.status === 'succeeded'
                  ? 'od-wa-q-bar-fill od-wa-q-bar-done'
                  : run.status === 'awaiting_confirmation'
                    ? 'od-wa-q-bar-fill od-wa-q-bar-review'
                    : run.status === 'failed' || run.status === 'cancelled'
                      ? 'od-wa-q-bar-fill od-wa-q-bar-err'
                      : 'od-wa-q-bar-fill od-wa-q-bar-run';
              const card = (
                <Button
                  key={run.runId}
                  variant="plain"
                  type="button"
                  className={
                    run.runId === selectedRun?.runId
                      ? 'od-wa-q-card od-wa-q-card-active'
                      : 'od-wa-q-card'
                  }
                  onClick={() => onSelectRun(run)}
                >
                  <div className="od-wa-q-thumb">
                    <TurnaroundImage run={run} sheet={run.state.turnaround} />
                  </div>
                  <div className="od-wa-q-main">
                    <div className="od-wa-q-top">
                      <span className="od-wa-q-title">{run.title}</span>
                      <span className={statusTagClass(run.status)}>{dramaRunLabel(run, t)}</span>
                    </div>
                    <div className="od-wa-q-meta">
                      {[stepProgressText, run.input.aspectRatio, clipSummary(runShots, t), runVideoModelLabel(run)].filter(Boolean).join(' · ')}
                    </div>
                    <div className="od-wa-q-bar">
                      <div className={barClass} style={{ width: `${pct}%` }} />
                    </div>
                    {run.status === 'failed' && runError && (
                      <div className="od-wa-q-err" title={runError}>
                        {runError}
                      </div>
                    )}
                  </div>
                </Button>
              );
              if (!production || !ownerId || run.userId !== ownerId || !onRename) return card;
              return (
                <div key={run.runId} className="od-wa-queue-entry">
                  {card}
                  <RenameQueueTask key={run.title} run={run} onRename={onRename} />
                </div>
              );
            })
          )}
        </div>
      </div>

      <div className="od-wa-pane-foot od-wa-foot-row">
        <span className="od-wa-field-dim">
          {t('Today completed:')} <strong className="od-wa-mono">{todayCompleted}</strong>
        </span>
        <Button
          variant="secondary"
          size="sm"
          type="button"
          icon={<RemixIcon name="download-2-line" size={13} />}
          disabled={!selectedRun || selectedRun.status !== 'succeeded'}
          onClick={onOpenExport}
        >
          {t('Choose files for ZIP')}
        </Button>
      </div>
    </section>
  );
}
