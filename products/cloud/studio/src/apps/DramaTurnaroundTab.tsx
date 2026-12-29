import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import {
  estimateDramaVideoUsd,
  isWorkflowAppRunTerminal,
  type DramaAdModelPreset,
  type WorkflowAppRunRecord,
} from '../../../shared/workflow-apps';
import { Tab, Tabs, TabsList } from '../components/ui/Tabs';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import {
  CAST_QUICK_CHIPS, clampPercent, dramaJobError, fmtUsd, getRunStatusLabel, getRunStepLabel, mediaStageLabel, statusTagClass,
} from './dramaAdHelpers';
import { TurnaroundImage, useImageReview } from './TurnaroundImage';

interface TurnaroundProps {
  readonly selectedRun: WorkflowAppRunRecord;
  readonly selectedRunPreset?: DramaAdModelPreset;
  readonly selectedRunCastUsd?: number;
  readonly videoModel: string;
  readonly cast?: string;
  readonly summary: string;
  readonly runError?: string | null;
  readonly viewingCastVersion: number | null;
  readonly castAdjustNote: string;
  readonly onOpenLightbox: (url: string | null) => void;
  readonly onViewingCastVersionChange: (version: number | null) => void;
  readonly onCastAdjustNoteChange: (value: string) => void;
  readonly onConfirmRun: (run: WorkflowAppRunRecord) => void;
  readonly onRequestReroll: (target: string, estimate?: number) => void;
}

export function DramaTurnaroundTab({
  selectedRun, selectedRunPreset, selectedRunCastUsd, videoModel, cast, summary, runError, viewingCastVersion,
  castAdjustNote, onOpenLightbox, onViewingCastVersionChange, onCastAdjustNoteChange, onConfirmRun, onRequestReroll,
}: TurnaroundProps) {
  const { t } = useI18n();
  const { turnaround, shots = [], plan } = selectedRun.state;
  const activeCastVersions = turnaround?.versions ?? [];
  const { blocked } = useImageReview();
  const historical = viewingCastVersion !== null && viewingCastVersion !== turnaround?.version;
  const sheet = historical ? activeCastVersions.find(v => v.version === viewingCastVersion) : turnaround;
  const turnaroundPct = clampPercent(turnaround?.progress);
  const hasRealTurnaroundPct = turnaroundPct !== null && turnaroundPct > 0;
  const videoEstimate = selectedRunPreset
    ? t('Est. {usd}', { usd: fmtUsd(estimateDramaVideoUsd(selectedRunPreset, shots.length)) })
    : t('Estimate unavailable');

  // A successful turnaround in auto mode also releases the unsubmitted video jobs.
  const automatic = selectedRun.mode === 'auto';
  const pending = automatic ? shots.filter(s => s.status === 'pending' && !s.mediaJobId && s.stage !== 'recovery_only').length : 0;
  const unknownBatch = automatic && (!plan || !shots.length);
  const target = [
    t('Turnaround'), selectedRun.input.imageModel,
    unknownBatch ? t('Automatic video generation') : pending && t('Continue with {model} ({count})', { model: videoModel, count: pending }),
  ].filter(Boolean).join(' · ');
  const estimate = unknownBatch || selectedRunCastUsd === undefined ? undefined
    : !pending ? selectedRunCastUsd
    : selectedRunPreset && selectedRunCastUsd + estimateDramaVideoUsd(selectedRunPreset, pending);

  return (
    <>
      <div className="od-wa-cinema-card">
        <div className="od-wa-cinema-top">
          <span className="od-wa-stage-meta">
            {t('3:2 character turnaround (click to zoom)')}
          </span>
          {activeCastVersions.length > 1 ? (
            <Tabs
              value={String(viewingCastVersion ?? selectedRun.state.turnaround?.version ?? 1)}
              onValueChange={(next) => {
                const parsed = Number(next);
                if (Number.isFinite(parsed)) onViewingCastVersionChange(parsed);
              }}
            >
              <TabsList aria-label={t('Turnaround')} className="od-wa-tabs-list">
                {activeCastVersions.map((ver) => (
                  <Tab key={ver.version} value={String(ver.version)} className="od-wa-tab">
                    {`V${ver.version}`}
                  </Tab>
                ))}
              </TabsList>
            </Tabs>
          ) : (
            <span className="od-wa-stage-meta od-wa-mono">
              {`V${selectedRun.state.turnaround?.version ?? 1}`}
            </span>
          )}
        </div>

        <div className="od-wa-cinema-viewport">
          {historical || selectedRun.status === 'awaiting_confirmation' || turnaround?.status === 'succeeded' || turnaround?.url ? (
            <TurnaroundImage run={selectedRun} sheet={sheet} version={sheet?.version} onZoom={onOpenLightbox} />
          ) : selectedRun.status === 'failed' || selectedRun.status === 'cancelled' ? (
            <div className="od-wa-stage-empty">
              <span className={statusTagClass(selectedRun.status)}>
                {getRunStatusLabel(selectedRun.status, t)}
              </span>
              <div className="od-wa-stage-empty-desc">
                {runError ||
                  dramaJobError(turnaround?.error, t) ||
                  t('Current step: {step}. Persisted on server; closing this page will not interrupt the run.', {
                    step: getRunStepLabel(selectedRun, t),
                  })}
              </div>
            </div>
          ) : (
            <div className="od-wa-stage-empty">
              <RemixIcon name="loader-4-line" size={22} className="od-wa-spin" />
              <div className="od-wa-stage-empty-desc">
                {t('Generating 3:2 character turnaround...')}
              </div>
              <div className="od-wa-stage-progress">
                <div className="od-wa-shot-progress-row">
                  <span className="od-wa-shot-progress-label">
                    <span>{mediaStageLabel(selectedRun.state.turnaround?.stage, 'image', t)}</span>
                  </span>
                  {hasRealTurnaroundPct && (
                    <span className="od-wa-shot-progress-pct od-wa-mono">{`${turnaroundPct}%`}</span>
                  )}
                </div>
                <div className="od-wa-q-bar">
                  {hasRealTurnaroundPct ? (
                    <div
                      className="od-wa-q-bar-fill od-wa-q-bar-run"
                      style={{ width: `${Math.max(8, Math.min(99, turnaroundPct))}%` }}
                    />
                  ) : (
                    <div className="od-wa-q-bar-fill od-wa-q-bar-run od-wa-bar-indeterminate" />
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
        {selectedRun.status === 'awaiting_confirmation' && (
          <Button
            variant="primary"
            size="lg"
            type="button"
            className="od-wa-cta-full od-wa-render-button"
            icon={<RemixIcon name="check-line" size={15} />}
            disabled={historical || blocked(selectedRun)}
            onClick={() => onConfirmRun(selectedRun)}
          >
            <span className="od-wa-render-label">
              <span>{t('Confirm & render')}</span>
              <span className="od-wa-mono">{[selectedRun.input.aspectRatio ?? '9:16', summary, videoEstimate].filter(Boolean).join(' · ')}</span>
            </span>
          </Button>
        )}
      </div>

      <div className="od-wa-tray-grid">
        <div className="od-wa-tray-card">
          <div className="od-wa-tray-hd">
            <span>{t('Continuity & Locked Script Terms')}</span>
          </div>
          {cast && <div className="od-wa-shot-line">{t('Cast: {roles}', { roles: cast })}</div>}
          {selectedRun.state.plan?.productProp && (
            <div className="od-wa-shot-line">{selectedRun.state.plan.productProp}</div>
          )}
          {selectedRun.state.plan?.continuityNote && (
            <div className="od-wa-shot-line">{selectedRun.state.plan.continuityNote}</div>
          )}
          {!selectedRun.state.plan && !isWorkflowAppRunTerminal(selectedRun.status) && (
            <div className="od-wa-shot-line">{t('Extracting character continuity sheet...')}</div>
          )}
          {summary && <span className="od-wa-mono od-wa-field-dim">{summary}</span>}
          {(selectedRun.state.plan?.lockedKeywords?.length ?? 0) > 0 && (
            <div className="od-wa-chip-wrap">
              {selectedRun.state.plan!.lockedKeywords!.map((kw) => (
                <span key={kw} className="od-wa-tag od-wa-tag-queue">
                  {`${t('Locked')}: ${kw}`}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="od-wa-tray-card">
          <div className="od-wa-tray-hd">
            <span>{t('Refine & Reroll Turnaround')}</span>
            <span className="od-wa-mono od-wa-field-dim">
              {estimate !== undefined
                ? t('Est. {usd}', { usd: fmtUsd(estimate) })
                : t('Estimate unavailable')}
            </span>
          </div>
          <div className="od-wa-chip-wrap">
            {CAST_QUICK_CHIPS.map((chip) => (
              <Button
                key={chip}
                variant="plain"
                type="button"
                className="od-wa-chip-opt"
                onClick={() =>
                  onCastAdjustNoteChange(
                    castAdjustNote.trim() ? `${castAdjustNote.trim()}, ${t(chip)}` : t(chip),
                  )
                }
              >
                <RemixIcon name="add-line" size={12} />
                <span>{t(chip)}</span>
              </Button>
            ))}
          </div>
          <div className="od-wa-inline-row">
            <Input
              type="text"
              size="default"
              className="od-wa-input-text min-w-0 flex-1"
              inputClassName="px-0"
              aria-label={t('Optional refinement note for turnaround...')}
              value={castAdjustNote}
              onChange={(e) => onCastAdjustNoteChange(e.target.value)}
              placeholder={t('Optional refinement note for turnaround...')}
            />
            <Button
              variant="secondary"
              size="md"
              type="button"
              icon={<RemixIcon name="refresh-line" size={13} />}
              disabled={selectedRun.status === 'queued' || selectedRun.status === 'running'}
              onClick={() => onRequestReroll(target, estimate)}
            >
              {t('Reroll')}
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}
