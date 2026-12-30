import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Modal } from 'open-design-ui/modal';
import { useState } from 'react';
import type { Model } from '../../../shared/gateway';
import { isWorkflowAppRunTerminal, type WorkflowAppRunRecord } from '../../../shared/workflow-apps';
import { useDramaQuoteContext } from './dramaQuoteContext';
import { legacyCastOrder } from './dramaRunQuotes';
import { useDramaQuotes, type DramaQuoteSpec } from './useDramaQuotes';
import { Tab, Tabs, TabsList } from '../components/ui/Tabs';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import {
  CAST_QUICK_CHIPS, clampPercent, dramaJobError, fmtUsd, getRunStatusLabel, getRunStepLabel, mediaStageLabel, statusTagClass,
} from './dramaAdHelpers';
import { TurnaroundImage, useImageReview } from './TurnaroundImage';

interface TurnaroundProps {
  readonly selectedRun: WorkflowAppRunRecord;
  readonly imageModel?: Model;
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
  readonly onRequestReroll: (target: string, specs: readonly (DramaQuoteSpec | undefined)[]) => void;
}

export function DramaTurnaroundTab({
  selectedRun, imageModel, videoModel, cast, summary, runError, viewingCastVersion,
  castAdjustNote, onOpenLightbox, onViewingCastVersionChange, onCastAdjustNoteChange, onConfirmRun, onRequestReroll,
}: TurnaroundProps) {
  const { t } = useI18n();
  const { turnaround } = selectedRun.state;
  const activeCastVersions = turnaround?.versions ?? [];
  const { blocked } = useImageReview();
  const historical = viewingCastVersion !== null && viewingCastVersion !== turnaround?.version;
  const sheet = historical ? activeCastVersions.find(v => v.version === viewingCastVersion) : turnaround;
  const turnaroundPct = clampPercent(turnaround?.progress);
  const hasRealTurnaroundPct = turnaroundPct !== null && turnaroundPct > 0;
  const { videoModels, scope } = useDramaQuoteContext();
  const { video, reroll, pending, unknown } = legacyCastOrder(selectedRun, imageModel, videoModels);
  const quotes = useDramaQuotes([...video, ...reroll]);
  const price = (usd?: number) => quotes.loading ? t('Estimating…')
    : usd === undefined ? t('Estimate unavailable') : t('Est. {usd}', { usd: fmtUsd(usd) });
  const videoUsd = quotes.total(video);
  const target = [
    t('Turnaround'), selectedRun.input.imageModel,
    unknown ? t('Automatic video generation') : pending && t('Continue with {model} ({count})', { model: videoModel, count: pending }),
  ].filter(Boolean).join(' · ');
  const [review, setReview] = useState<string>();
  const order = JSON.stringify([scope, selectedRun.runId, turnaround?.version, selectedRun.input.videoModel, video, summary]);
  const canApprove = selectedRun.status === 'awaiting_confirmation' && !historical && !blocked(selectedRun) && !quotes.loading;
  const confirm = () => {
    if (!canApprove || !quotes.current()) return false;
    setReview(undefined);
    onConfirmRun(selectedRun);
  };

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
            disabled={!canApprove}
            onClick={() => videoUsd === undefined ? setReview(order) : confirm()}
          >
            <span className="od-wa-render-label">
              <span>{t('Confirm & render')}</span>
              <span className="od-wa-mono">{[selectedRun.input.aspectRatio ?? '9:16', summary, price(videoUsd)].filter(Boolean).join(' · ')}</span>
            </span>
          </Button>
        )}
      </div>

      {review === order && canApprove && videoUsd === undefined && (
        <Modal open title={t('Confirm generation charges')}
          labels={{ close: t('Close'), cancel: t('Cancel'), confirm: t('Confirm and generate') }}
          onOpenChange={open => { if (!open) setReview(undefined); }} onConfirm={confirm}>
          <strong>{selectedRun.title}</strong>
          <div>{videoModel} · {summary} · {price(videoUsd)}</div>
          <div>{t('Actual charges may vary.')}</div>
        </Modal>
      )}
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
              {price(quotes.total(reroll))}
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
              onClick={() => onRequestReroll(target, reroll)}
            >
              {t('Reroll')}
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}
