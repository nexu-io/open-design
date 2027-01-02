import { Button, buttonClasses, buttonSizes } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import { useRef, useState, type ReactNode } from 'react';
import { assetMediaUrl } from '../../../shared/asset-library';
import type { WorkflowAppRunRecord as Run, WorkflowAppShotState as Shot } from '../../../shared/workflow-apps';
import { useI18n } from '../i18n/I18n';
import { trackV2ElementClicked } from '../motion/trackingV2';
import { RemixIcon } from '../icons/RemixIcons';
import { clipSummary, distinctRoughCut, dramaMediaLabel, type DramaAdDeliverMode } from './dramaAdHelpers';
import { DramaImageReview } from './DramaImageReview';
import { workflowArtifactDownloadUrl, workflowExportZipUrl } from './workflowAppsClient';
import './dramaDelivery.css';

interface DeliveryProps {
  run: Run;
  videoModel: string;
  mode: DramaAdDeliverMode;
  selectMode: (mode: DramaAdDeliverMode) => void;
  onCopy?: (run: Run) => void;
  onExport: () => void;
  onZoom: (url: string) => void;
  onStitch?: () => void;
  retryWarning?: string;
  canReroll: (shot: Shot) => boolean;
  onReroll: (shot: Shot) => void;
}

export function DramaSection({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="od-wa-delivery-section">
      <Button type="button" variant="plain" aria-expanded={open} className="od-wa-delivery-toggle"
        icon={<RemixIcon name={open ? 'arrow-down-s-line' : 'arrow-right-s-line'} size={16} />}
        onClick={() => setOpen(!open)}>{title}</Button>
      {open && <div className="od-wa-delivery-content">{children}</div>}
    </div>
  );
}

function Download({ run, slot, children }: { run: Run; slot: string; children: string }) {
  return (
    <a
      download
      href={workflowArtifactDownloadUrl(run.appSlug, run.runId, slot, true)}
      className={buttonClasses('secondary', buttonSizes.sm)}
      onClick={() => {
        trackV2ElementClicked(
          {
            page: 'studio',
            scene: 'workflows',
            area: 'studio_toolbar',
            element: 'download_export',
            work_id: run.runId,
          },
          { studio: run.appSlug === 'drama-ad' ? 'tv' : 'marketing', workType: 'motion' },
        );
      }}
    >
      <RemixIcon name="download-2-line" size={14} />{children}
    </a>
  );
}

function ClipList({ run, retryWarning, canReroll, onReroll, preview }: Pick<DeliveryProps,
  'run' | 'retryWarning' | 'canReroll' | 'onReroll'> & { preview: (src: string, label: string) => void }) {
  const { t } = useI18n();
  const { shots = [], outputs = {} } = run.state;
  const clips = shots.map((shot, index) => {
    const src = shot.url || outputs[shot.slot]?.url;
    const start = shots.slice(0, index).reduce((sum, clip) => sum + clip.durationSec, 0);
    const range = Number(start.toFixed(2)) + '–' + Number((start + shot.durationSec).toFixed(2));
    const label = t('Clip {index}', { index: String(shot.index).padStart(2, '0') });
    return (
      <div key={shot.slot} className="od-wa-delivery-clip" role="group" aria-label={label}>
        {src && <video src={src} muted playsInline preload="metadata" aria-hidden="true" />}
        <div className="od-wa-delivery-time">
          <strong>{label}{shot.version > 1 && ' · V' + shot.version}</strong>
          <span>{t('{duration}s', { duration: range })}</span>
        </div>
        {src && <Button type="button" variant="secondary" size="sm"
          onClick={() => preview(src, label)}>{t('Preview')}</Button>}
        {outputs[shot.slot] && <Download run={run} slot={shot.slot}>{t('Download')}</Download>}
        <Button type="button" size="sm" variant="secondary" disabled={!canReroll(shot)}
          onClick={() => onReroll(shot)}>{t('Redo clip')}</Button>
      </div>
    );
  });
  return <>
    {retryWarning && <div className="od-wa-shot-banner-err" role="alert">{retryWarning}</div>}
    {clips}
  </>;
}

export function DramaSettings({ run, videoModel, onZoom }: Pick<DeliveryProps, 'run' | 'videoModel' | 'onZoom'>) {
  const { t } = useI18n();
  const { input, state } = run;
  const cast = state.plan?.characters?.map(character => character.name).join(', ');
  const notes = [input.adaptationNote, input.visualRequirements].filter(Boolean).join('\n');
  const references = [...(input.visualReferences ?? []).map((ref, i) => ({ ref, label: t('Image {n}', { n: i + 1 }) })),
    ...(input.productReference ? [{ ref: input.productReference, label: t('Product photo') }] : [])];
  return (
    <div className="od-wa-delivery-info">
      {input.script && <p>{input.script}</p>}
      {cast && <p>{t('Cast: {roles}', { roles: cast })}</p>}
      {notes && <><strong>{t('Visual requirements')}</strong><p>{notes}</p></>}
      <div className="od-wa-ref-list">
        {references.map(({ ref, label }) => {
          const url = assetMediaUrl(ref.assetId, ref.versionId);
          return <Button key={label} type="button" variant="plain" size="sm" onClick={() => onZoom(url)}>
            <img src={url} alt="" />{label}
          </Button>;
        })}
      </div>
      <span>{[input.imageModel, videoModel, input.aspectRatio,
        input.targetDurationSec && t('Target duration') + ' · ' + t('{duration}s', { duration: input.targetDurationSec }),
      ].filter(Boolean).join(' / ')}</span>
    </div>
  );
}

export function DramaDelivery({ run, mode, selectMode, videoModel, onCopy, onExport,
  onZoom, onStitch, retryWarning, canReroll, onReroll }: DeliveryProps) {
  const { t } = useI18n();
  const player = useRef<HTMLVideoElement>(null);
  const [preview, setPreview] = useState<{ src: string; label: string }>();
  const { outputs = {}, shots = [], scene, turnaround } = run.state;
  const versions = (['final', 'clean'] as const).filter(slot => outputs[slot]?.url);
  const selected = versions.find(slot => slot === mode) ?? versions.at(0) ?? 'rough_cut';
  const current = outputs[selected];
  const labels = { final: t('Final · Subtitles and music'), clean: t('Clean · Dialogue only'), rough_cut: t('Rough Cut') };
  const sceneRef = run.input.sceneReference;
  const hasScene = Boolean(scene || sceneRef);
  const extra = Object.values(outputs).filter(item => item && !['final', 'clean', 'rough_cut', 'turnaround', 'scene',
    'subtitles', 'storyboard'].includes(item.slot) && !shots.some(shot => shot.slot === item.slot));
  const openPreview = (src: string, label: string) => {
    player.current?.pause();
    setPreview({ src, label });
  };
  const rough = distinctRoughCut(run);

  return <>
    <div className="od-wa-pane-head">
      <div className="od-wa-pane-title">
        <span className="od-wa-step-num od-wa-mono">3</span>
        <span className="od-wa-pane-title-text">{t('Final video and assets')}</span>
      </div>
      {run.input.script && onCopy && (
        <div className="od-wa-head-actions">
          <Button type="button" variant="ghost" size="sm" onClick={() => onCopy(run)}>{t('Copy task')}</Button>
        </div>
      )}
    </div>
    <div className="od-wa-stage-body od-wa-delivery">
      <h3>{run.title}</h3>
      <div className="od-wa-delivery-meta">
        {/* Historical spentUsd was calculated from preset list prices, not settled charges. */}
        {[run.input.aspectRatio ?? '9:16', clipSummary(shots, t), videoModel].filter(Boolean).join(' · ')}
      </div>
      {current?.url && <>
        <video key={current.url} ref={player} controls playsInline preload="metadata" src={current.url}
          aria-label={labels[selected]} className="od-wa-delivery-player" />
        <div className="od-wa-delivery-controls">
          {versions.map(slot => <Button key={slot} type="button" size="sm" aria-pressed={selected === slot}
            variant={selected === slot ? 'secondary' : 'ghost'} onClick={() => selectMode(slot)}>{labels[slot]}</Button>)}
          <Download run={run} slot={selected}>{t('Download this version')}</Download>
        </div>
      </>}
      {shots.length > 0 && <DramaSection title={t('Original clips ({count})', { count: shots.length })}>
        <ClipList run={run} retryWarning={retryWarning} canReroll={canReroll} onReroll={onReroll} preview={openPreview} />
        {onStitch && <Button type="button" variant="ghost" size="sm"
          icon={<RemixIcon name="refresh-line" size={14} />} onClick={onStitch}>{t('Re-stitch (free)')}</Button>}
      </DramaSection>}
      <DramaSection title={t('Other assets · Images, subtitles and script')}>
        <div className="od-wa-delivery-files">
          {outputs.turnaround && <Download run={run} slot="turnaround">{t('Character turnaround')}</Download>}
          {hasScene && <Download run={run} slot="scene">{t('Scene image')}</Download>}
          {run.state.plan?.srt && <Download run={run} slot="subtitles">{t('Subtitles')}</Download>}
          {run.input.script && <Download run={run} slot="script">{t('Original script')}</Download>}
          {run.state.plan && <Download run={run} slot="storyboard">{dramaMediaLabel('Storyboard', t)}</Download>}
          {extra.map(item => <Download key={item.slot} run={run} slot={item.slot}>{dramaMediaLabel(item.label, t)}</Download>)}
          {rough && selected !== 'rough_cut' && <>
            <Download run={run} slot="rough_cut">{labels.rough_cut}</Download>
            <Button type="button" variant="ghost" size="sm" onClick={() => openPreview(rough, labels.rough_cut)}>
              {t('Preview')} · {labels.rough_cut}
            </Button>
          </>}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            trackV2ElementClicked(
              {
                page: 'studio',
                scene: 'workflows',
                area: 'studio_toolbar',
                element: 'export_start',
                work_id: run.runId,
                option_value: 'zip',
              },
              { studio: run.appSlug === 'drama-ad' ? 'tv' : 'marketing', workType: 'motion' },
            );
            onExport();
          }}
        >
          {t('Choose files for ZIP')}
        </Button>
      </DramaSection>
      {(turnaround || hasScene) && <DramaSection title={hasScene ? t('Approved turnaround and scene') : t('Character turnaround')}>
        {turnaround && <DramaImageReview run={run} preview={onZoom} />}
        {!scene && sceneRef && <Button type="button" variant="secondary"
          onClick={() => onZoom(assetMediaUrl(sceneRef.assetId, sceneRef.versionId))}>
          {t('Preview scene image')}
        </Button>}
      </DramaSection>}
      <DramaSection title={t('Script and generation settings')}>
        <DramaSettings run={run} videoModel={videoModel} onZoom={onZoom} />
      </DramaSection>
    </div>
    <div className="od-wa-pane-foot">
      <a
        download
        href={workflowExportZipUrl(run.appSlug, run.runId, [])}
        className={buttonClasses('primary', buttonSizes.md) + ' od-wa-cta-full'}
        onClick={() => {
          trackV2ElementClicked(
            {
              page: 'studio',
              scene: 'workflows',
              area: 'studio_toolbar',
              element: 'download_export',
              work_id: run.runId,
              option_value: 'zip',
            },
            { studio: run.appSlug === 'drama-ad' ? 'tv' : 'marketing', workType: 'motion' },
          );
        }}
      >
        <RemixIcon name="download-2-line" size={16} />{t('Download all assets (ZIP)')}
      </a>
    </div>
    {preview && <Modal open title={run.title + ' · ' + preview.label} labels={{ close: t('Close') }}
      onOpenChange={open => { if (!open) setPreview(undefined); }} footer={null} size="lg">
      <video className="od-wa-delivery-preview" src={preview.src} aria-label={preview.label} controls playsInline preload="metadata" />
    </Modal>}
  </>;
}
