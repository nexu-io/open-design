import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Modal } from 'open-design-ui/modal';
import type { WorkflowAppRunRecord } from '@open-design/workflow-apps-contracts';
import type { createWorkflowAppsClient } from '../lib/api.ts';

type ApiClient = ReturnType<typeof createWorkflowAppsClient>;

interface DramaAdStageProps {
  readonly slug: string;
  readonly run: WorkflowAppRunRecord;
  readonly api: ApiClient;
  readonly t: (key: string, params?: Record<string, string | number>) => string;
  readonly onConfirm: (run: WorkflowAppRunRecord) => void;
  readonly onRerollCast: (run: WorkflowAppRunRecord, note: string) => void;
  readonly onRerollShot: (run: WorkflowAppRunRecord, shotIndex: number, retryAllFailed?: boolean) => void;
  readonly onRetryStitch: (run: WorkflowAppRunRecord) => void;
  readonly onCancel: (run: WorkflowAppRunRecord) => void;
  readonly onOpenClone: () => void;
  readonly onClose: () => void;
}

export function DramaAdStage({
  slug,
  run,
  api,
  t,
  onConfirm,
  onRerollCast,
  onRerollShot,
  onRetryStitch,
  onCancel,
  onOpenClone,
  onClose,
}: DramaAdStageProps) {
  const shots = run.state.shots ?? [];
  const [tab, setTab] = useState<'delivery' | 'turnaround' | 'shots'>(() => {
    if (run.state.outputs.final) return 'delivery';
    if (run.status === 'awaiting_confirmation' || shots.length === 0) return 'turnaround';
    return 'shots';
  });
  const [deliverMode, setDeliverMode] = useState<'final' | 'clean' | 'turnaround'>('final');
  const [castNote, setCastNote] = useState('');
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const prevStatusRef = useRef(run.status);
  const prevStepRef = useRef(run.currentStep);

  useEffect(() => {
    const prevStatus = prevStatusRef.current;
    const prevStep = prevStepRef.current;
    prevStatusRef.current = run.status;
    prevStepRef.current = run.currentStep;

    const wasActiveShots = prevStep === 'shots' && (prevStatus === 'running' || prevStatus === 'queued');
    const isActiveShots = run.currentStep === 'shots' && (run.status === 'running' || run.status === 'queued');

    if (prevStatus !== 'awaiting_confirmation' && run.status === 'awaiting_confirmation') {
      setTab('turnaround');
    } else if (prevStatus !== 'succeeded' && run.status === 'succeeded' && run.state.outputs.final) {
      setTab('delivery');
      setDeliverMode('final');
    } else if (!wasActiveShots && isActiveShots) {
      setTab('shots');
    }
  }, [run.status, run.currentStep, run.state.outputs.final]);

  const finalArt = run.state.outputs.final;
  const cleanArt = run.state.outputs.clean;
  const turnArt = run.state.outputs.turnaround;
  const subsArt = run.state.outputs.subtitles;
  const failedShots = shots.filter((s) => s.status === 'failed');

  const turnaroundVersion = run.state.turnaround?.version ?? 1;
  const deliveryVersion = run.updatedAtMs;
  const turnaroundSrc = api.artifactUrl(slug, run.runId, 'turnaround', false, turnaroundVersion);
  const finalSrc = api.artifactUrl(slug, run.runId, 'final', false, deliveryVersion);
  const cleanSrc = api.artifactUrl(slug, run.runId, 'clean', false, deliveryVersion);

  const statusLabel = (s: string) => {
    if (s === 'awaiting_confirmation') return t('Awaiting turnaround review');
    if (s === 'succeeded') return t('Completed');
    if (s === 'failed') return t('Failed');
    if (s === 'cancelled') return t('Cancelled');
    if (s === 'queued') return t('Queued');
    return t('Running');
  };

  return (
    <section className="wf-pane" aria-label={run.title}>
      <div className="wf-pane-head">
        <div className="wf-row">
          <strong>{run.title}</strong>
          <span className="wf-badge" data-status={run.status}>{statusLabel(run.status)}</span>
        </div>
        <div className="wf-row">
          <div className="wf-tabs">
            <Button variant="plain" type="button" className="wf-tab" data-active={tab === 'delivery'} onClick={() => setTab('delivery')}>
              {t('Final Film')}
            </Button>
            <Button variant="plain" type="button" className="wf-tab" data-active={tab === 'turnaround'} onClick={() => setTab('turnaround')}>
              {t('Turnaround')}
            </Button>
            <Button variant="plain" type="button" className="wf-tab" data-active={tab === 'shots'} onClick={() => setTab('shots')}>
              {t('Storyboard')}
            </Button>
          </div>
          <Button variant="plain" type="button" className="wf-btn" onClick={onOpenClone}>{t('Clone Variants')}</Button>
          <a className="wf-btn" href={api.exportZipUrl(slug, run.runId, ['final', 'clean', 'raw_clips', 'subs', 'cast'])} download>
            {t('Export ZIP')}
          </a>
          <Button variant="plain" type="button" className="wf-btn" aria-label={t('Close')} onClick={onClose}>×</Button>
        </div>
      </div>

      <div className="wf-pane-body">
        {run.errorMessage && (
          <div className="wf-card" style={{ borderColor: 'var(--wf-danger)', color: 'var(--wf-danger)' }}>
            {run.errorMessage}
          </div>
        )}

        {tab === 'delivery' && (
          <>
            <div className="wf-between">
              <div className="wf-tabs">
                <Button variant="plain" type="button" className="wf-tab" data-active={deliverMode === 'final'} onClick={() => setDeliverMode('final')}>
                  {t('Final Film')}
                </Button>
                <Button variant="plain" type="button" className="wf-tab" data-active={deliverMode === 'clean'} onClick={() => setDeliverMode('clean')}>
                  {t('Clean Cut')}
                </Button>
                <Button variant="plain" type="button" className="wf-tab" data-active={deliverMode === 'turnaround'} onClick={() => setDeliverMode('turnaround')}>
                  {t('Turnaround')}
                </Button>
              </div>
              <div className="wf-row">
                {shots.length > 0 && shots.every((s) => s.status === 'succeeded') && (
                  <Button variant="plain" type="button" className="wf-btn" onClick={() => onRetryStitch(run)}>
                    {t('Retry Stitch (Free)')}
                  </Button>
                )}
                {(run.status === 'queued' || run.status === 'running') && (
                  <Button variant="plain" type="button" className="wf-btn wf-btn-danger" onClick={() => onCancel(run)}>
                    {t('Cancel Run')}
                  </Button>
                )}
              </div>
            </div>

            {deliverMode === 'turnaround' ? (
              turnArt ? (
                <img
                  className="wf-img"
                  src={turnaroundSrc}
                  alt={turnArt.label}
                  onClick={() => setLightboxUrl(turnaroundSrc)}
                />
              ) : (
                <div className="wf-card wf-muted">{t('Running')}...</div>
              )
            ) : (deliverMode === 'final' ? finalArt : cleanArt) ? (
              <video
                key={`${run.runId}-${deliverMode}-${deliveryVersion}`}
                className="wf-video"
                controls
                playsInline
                preload="metadata"
                src={deliverMode === 'final' ? finalSrc : cleanSrc}
              />
            ) : (
              <div className="wf-card wf-muted">{statusLabel(run.status)}</div>
            )}

            <div className="wf-row" style={{ flexWrap: 'wrap' }}>
              {finalArt && (
                <a className="wf-btn" href={api.artifactUrl(slug, run.runId, 'final', true)} download>
                  {t('Download')} {t('Final Film')}
                </a>
              )}
              {cleanArt && (
                <a className="wf-btn" href={api.artifactUrl(slug, run.runId, 'clean', true)} download>
                  {t('Download')} {t('Clean Cut')}
                </a>
              )}
              {subsArt && (
                <a className="wf-btn" href={api.artifactUrl(slug, run.runId, 'subtitles', true)} download>
                  {t('Download')} SRT
                </a>
              )}
            </div>
          </>
        )}

        {tab === 'turnaround' && (
          <div className="wf-card">
            {turnArt ? (
              <img
                className="wf-img"
                src={turnaroundSrc}
                alt={turnArt.label}
                onClick={() => setLightboxUrl(turnaroundSrc)}
              />
            ) : (
              <div className="wf-muted">{t('Running')}...</div>
            )}
            {run.state.plan?.characters && run.state.plan.characters.length > 0 && (
              <div className="wf-muted">
                {run.state.plan.characters.map((c) => `${c.name}: ${c.appearance}`).join(' · ')}
              </div>
            )}
            <div className="wf-row">
              <Input
                className="wf-od-field"
                value={castNote}
                onChange={(e) => setCastNote(e.target.value)}
                placeholder={t('Adjustment note (e.g. outfit/lighting)...')}
              />
              <Button variant="plain" type="button" className="wf-btn" onClick={() => { onRerollCast(run, castNote); setCastNote(''); }}>
                {t('Reroll Turnaround')}
              </Button>
              {run.status === 'awaiting_confirmation' && (
                <Button variant="plain" type="button" className="wf-btn wf-btn-primary" onClick={() => onConfirm(run)}>
                  {t('Approve & Render Clips')}
                </Button>
              )}
            </div>
          </div>
        )}

        {tab === 'shots' && (
          <>
            {failedShots.length > 0 && (
              <div className="wf-between">
                <span className="wf-muted">{failedShots.length} failed</span>
                <Button variant="plain" type="button" className="wf-btn wf-btn-primary" onClick={() => onRerollShot(run, failedShots[0].index, true)}>
                  {t('Retry All Failed')}
                </Button>
              </div>
            )}
            {shots.length === 0 ? (
              <div className="wf-card wf-muted">{statusLabel(run.status)}...</div>
            ) : (
            <div className="wf-shots-grid">
              {shots.map((shot) => (
                <div key={shot.slot} className="wf-card">
                  <div className="wf-between">
                    <strong>{`${shot.label} · ${shot.durationSec}s`}</strong>
                    <span className="wf-badge" data-status={shot.status}>{statusLabel(shot.status)}</span>
                  </div>
                  {shot.camera && <div className="wf-muted">{shot.camera}</div>}
                  {shot.dialogue && <div style={{ fontSize: 12 }}>{shot.dialogue}</div>}
                  {shot.error && <div style={{ color: 'var(--wf-danger)', fontSize: 12 }}>{shot.error}</div>}
                  {shot.status === 'succeeded' && run.state.outputs[shot.slot] && (
                    <video
                      key={`${run.runId}-${shot.slot}-${shot.version}`}
                      className="wf-video"
                      style={{ maxHeight: 220 }}
                      controls
                      playsInline
                      preload="metadata"
                      src={api.artifactUrl(slug, run.runId, shot.slot, false, shot.version)}
                    />
                  )}
                  <div className="wf-between">
                    <span className="wf-muted wf-mono">{shot.slot}</span>
                    <Button variant="plain" type="button" className="wf-btn" onClick={() => onRerollShot(run, shot.index, false)}>
                      {t('Reroll Shot')}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
            )}
          </>
        )}
      </div>

      {lightboxUrl && (
        <Modal
          open
          size="lg"
          title={run.title}
          footer={null}
          labels={{ close: t('Close') }}
          onOpenChange={(next) => {
            if (!next) setLightboxUrl(null);
          }}
        >
          <img src={lightboxUrl} alt="Preview" style={{ maxWidth: '100%', maxHeight: '78vh', borderRadius: 'var(--od-radius-md)' }} />
        </Modal>
      )}
    </section>
  );
}
