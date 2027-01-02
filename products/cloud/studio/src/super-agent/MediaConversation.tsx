import { Dialog } from '@base-ui/react/dialog';
import { IconButton } from 'open-design-ui/icon-button';
import { useStudioPortalContainer } from '../components/ui/PortalContainer';
import { Button } from 'open-design-ui/button';
import { Slider } from 'open-design-ui/slider';
import { Activity, useLayoutEffect, useRef, useState, type ReactEventHandler, type ReactNode } from 'react';
import { assetMediaUrl } from '../../../shared/asset-library';
import { resumableJob, type GenerationJob } from '../../../shared/gateway';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import type { AssetDraft } from '../motion/AssetComposer';
import { assetPromptForReuse, extractPresetOptionsFromPrompt } from '../motion/assetPromptForReuse';
import { assetRequest } from '../motion/assetClient';
import { captureChatSubmission, generationSubmission } from '../motion/chatOwner';
import { requestStudioGeneration } from '../motion/studioAssetGeneration';
import { clearPersistedStudioDraft, readPersistedStudioDrafts } from '../motion/authRecoveryStore';
import { isFeatureScene, mediaEditorDestination } from '../motion/creativeStudios';
import { loadGateway } from '../motion/gatewayClient';
import { getPrivateCacheEpoch } from '../motion/swrCache';
import { useGenerationSubmit } from '../motion/useStudioDraftBoundary';
import { assertRetryEpoch, buildRetryAssetRequest } from '../motion/videoSubmissionDefaults';
import HomeMediaComposer from './HomeMediaComposer';
import { MediaResultCaption, type OutputMetadata } from './MediaResultCaption';
import { ConversationTitle } from '../composer/ConversationTitle';
import type { CreationType } from './CreationTypeMenu';
import { cancelling, mediaThreadSummary, pending, type MediaThread, type MediaTool, type MediaTurn, type useMediaThreads } from '../composer/mediaThreads';
import { MediaTurnSkeleton } from './MediaThreadSkeleton';

function Spinner() {
  return <span className="om-sa-chat-status" data-state="running"><RemixIcon name="loader-4-line" size={14} /></span>;
}

function clock(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

function ImageResult({ src, alt, downloadLabel, onLoad }: {
  src: string; alt: string; downloadLabel: string; onLoad?: ReactEventHandler<HTMLImageElement>;
}) {
  const { t } = useI18n();
  const container = useStudioPortalContainer();
  return <Dialog.Root>
    <Dialog.Trigger render={<Button type="button" variant="plain" className="mc-preview-trigger" aria-label={t('Preview image')} />}>
      <img src={src} alt={alt} onLoad={onLoad} />
    </Dialog.Trigger>
    <Dialog.Portal container={container}>
      <Dialog.Backdrop forceRender className="om-sa-lightbox-backdrop hf-overlay-backdrop mc-preview-backdrop" />
      <Dialog.Popup className="mc-preview-popup" aria-label={t('Preview image')} data-feedback-modal>
        <img src={src} alt={alt} onLoad={({ currentTarget: image }) => {
          if (image.naturalHeight) image.style.setProperty('--mc-image-ratio', String(image.naturalWidth / image.naturalHeight));
        }} />
        <div className="mc-preview-actions">
          <a href={src} download aria-label={downloadLabel} title={downloadLabel}>
            <RemixIcon name="download-2-line" size={18} />
          </a>
          <Dialog.Close render={<IconButton variant="ghost" size="lg" aria-label={t('Close preview')} title={t('Close preview')}
            icon={<RemixIcon name="close-line" size={20} />} />} />
        </div>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}

function SoundResult({ src, title, onDuration }: { src: string; title: string; onDuration?: (duration: number) => void }) {
  const { t } = useI18n();
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [position, setPosition] = useState(0);
  const [failed, setFailed] = useState(false);
  const seek = (value: number) => { if (audio.current) audio.current.currentTime = value; };
  return <div className="mc-sound">
    <audio ref={audio} src={src} preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
      onLoadedMetadata={e => {
        const seconds = Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0;
        setDuration(seconds);
        onDuration?.(seconds);
      }}
      onTimeUpdate={e => setPosition(e.currentTarget.currentTime)} onError={() => setFailed(true)} />
    <Button type="button" variant="plain" aria-label={playing ? t('Pause') : t('Play')}
      onClick={() => playing ? audio.current?.pause() : void audio.current?.play().catch(() => setFailed(true))}>
      <RemixIcon name={playing ? 'pause-fill' : 'play-fill'} size={22} />
    </Button>
    <div><strong>{title}</strong>
      {failed ? <span role="alert">{t('Playback unavailable')}</span> :
        <Slider className="mc-seek" min={0} max={duration || 1} disabled={!duration} step={0.1}
          value={Math.min(position, duration)} label={t('Seek preview')} onPreview={seek} onCommit={seek} />}
    </div>
    <small>{clock(position)} / {clock(duration)}</small>
  </div>;
}

function stringCapabilityOptions(raw?: Record<string, unknown>): Record<string, string> | undefined {
  if (!raw) return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string') out[key] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

function draftFor(job: GenerationJob, edit: boolean, tool?: MediaTool): AssetDraft {
  const feature = Boolean(tool && isFeatureScene(mediaEditorDestination(tool.scene).scene));
  const capabilityOptions = edit
    ? stringCapabilityOptions(job.capabilityOptions) ?? (feature ? extractPresetOptionsFromPrompt(job.prompt, job.modality) : undefined)
    : undefined;
  return {
    modality: job.modality,
    model: job.model.id,
    parameters: job.parameters,
    ...(capabilityOptions ? {
      capabilityOptions,
      ...(job.modality === 'image' ? { relight: capabilityOptions } : {}),
      ...(job.modality === 'video' ? { videoChoices: capabilityOptions } : {}),
    } : {}),
    prompt: edit ? (feature ? assetPromptForReuse(job.prompt, job.modality) : job.prompt) : '',
    references: edit ? (job.imageReferences ?? job.library?.references ?? []).map(ref => ({
      reference: { assetId: ref.assetId, versionId: ref.versionId, role: ref.role }, name: ref.assetId,
      ...('isVideo' in ref && ref.isVideo ? { isVideo: true } : {}),
    })) : [],
  };
}

export function mediaColumns(ratio: number, count: number) {
  if (count <= 1) return 1;
  if (ratio > 1) return 2;
  return Math.min(count, 4);
}

type ModeEditor = { kind: MediaTool['kind']; tool?: MediaTool; seed?: AssetDraft; revision?: string | number };

export default function MediaConversation({ thread, media, active, headerNavigation, renderAgent }: {
  thread: MediaThread; media: ReturnType<typeof useMediaThreads>; active: boolean; headerNavigation?: ReactNode;
  renderAgent: (switchMode: (kind: CreationType) => void, agentActive: boolean) => ReactNode;
}) {
  const { t } = useI18n();
  const [renaming, setRenaming] = useState(false);
  const feed = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLDivElement>(null);
  const [agentVisited, setAgentVisited] = useState(false);
  const { busy, beginGeneration } = useGenerationSubmit(true);
  const [error, setError] = useState('');
  const last = thread.turns[thread.turns.length - 1];
  const latest = media.jobs.get(last.ids[0]);
  // Keep the active dock composer mounted with a stable revision so delayed history loads
  // and "Generate again" on earlier turns never clear an unsent follow-up prompt.
  const [editor, setEditor] = useState<{ kind: CreationType; modes: ModeEditor[] }>(() => ({
    kind: last.kind,
    modes: [{ kind: last.kind, tool: last, seed: latest && draftFor(latest, false, last), revision: 0 }],
  }));
  const currentKind = editor.kind;
  const modes = editor.modes;
  const summary = mediaThreadSummary(thread, media.jobs, t('Generations'));
  useLayoutEffect(() => {
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight;
  }, [thread.turns.length, latest?.id]);
  const switchMode = (kind: CreationType) => {
    if (kind === 'agent') setAgentVisited(true);
    setEditor(prev => ({
      kind,
      modes: kind === 'agent' || prev.modes.some(mode => mode.kind === kind) ? prev.modes : [...prev.modes, { kind, revision: 0 }],
    }));
  };
  // Re-edit explicitly loads the selected turn's prompt and references into that mode's composer.
  const reset = (tool: MediaTool, seed?: AssetDraft) => {
    const modePrefix = `media-${thread.id}/${tool.kind}/`;
    for (const key of Object.keys(readPersistedStudioDrafts())) {
      if (key.startsWith(modePrefix)) clearPersistedStudioDraft(key);
    }
    setEditor(prev => {
      const existing = prev.modes;
      const revision = existing.find(mode => mode.kind === tool.kind)?.revision;
      return {
        kind: tool.kind,
        modes: [...existing.filter(mode => mode.kind !== tool.kind),
          { kind: tool.kind, tool, seed, revision: typeof revision === 'number' ? revision + 1 : 1 }],
      };
    });
  };
  // A verified refresh can replace the store while a job action is pending.
  const mediaRef = useRef(media);
  mediaRef.current = media;
  const action = async (job: GenerationJob, source: MediaTool, command: 'cancel' | 'resume' | 'retry' | 'retry_save') => {
    const submission = command === 'cancel' ? undefined : captureChatSubmission();
    const generation = beginGeneration(submission);
    if (!generation) return;
    const { isCurrent, draftEpoch, finish } = generation;
    setError('');
    try {
      if (command === 'cancel') {
        const { job: current } = await assetRequest<{ job: GenerationJob }>({ action: 'cancel', jobId: job.id });
        if (isCurrent()) mediaRef.current.merge([current]);
      } else if (command === 'resume') {
        const { job: current } = await assetRequest<{ job: GenerationJob }>({
          action: 'resume',
          ...(submission ? { [generationSubmission]: submission } : {}),
          jobId: job.id,
          requestId: 'resume-' + job.id,
        });
        await generation.waitForOwner();
        if (isCurrent()) mediaRef.current.merge([current]);
      } else {
        const epoch = getPrivateCacheEpoch();
        const request = command === 'retry_save' ? { action: command, jobId: job.id, requestId: 'save-' + job.id }
          : await buildRetryAssetRequest(job, [], getPrivateCacheEpoch, async () => (await loadGateway()).models);
        if (!generation.canStart()) return;
        assertRetryEpoch(epoch, getPrivateCacheEpoch);
        const ownedRequest = { ...request, draftEpoch, ...(submission ? { [generationSubmission]: submission } : {}) };
        const { job: next } = command === 'retry_save'
          ? await assetRequest<{ job: GenerationJob }>(ownedRequest)
          : await requestStudioGeneration({ destination: mediaEditorDestination(source.scene) }, ownedRequest);
        await generation.waitForOwner();
        if (!isCurrent()) return;
        if (command === 'retry_save') mediaRef.current.merge([next]);
        else mediaRef.current.append(thread.id, [next], source);
      }
    } catch (reason) {
      if (isCurrent()) setError((reason as Error).message);
    } finally { finish(); }
  };
  return <section className="om-sa-stream mc-thread">
    <header className="om-sa-stream-head">
      <div className="om-sa-stream-head-left">
        {headerNavigation}
        <ConversationTitle presentation={summary} title={summary.title} editing={renaming}
          onEditingChange={setRenaming} onRename={title => media.rename(thread.id, title)} />
      </div>
    </header>
    <div ref={feed} className="mc-feed">
      {thread.turns.map(turn => (
        <MediaTurnCard key={turn.ids[0]} turn={turn} media={media} busy={busy} action={action} reset={reset} />
      ))}
    </div>
    {(error || media.error) && <div role="alert">{error || t('Could not load tasks. Retrying…')}</div>}
    <footer>
      {agentVisited && <Activity mode={currentKind === 'agent' ? 'visible' : 'hidden'}>
        {renderAgent(switchMode, active && currentKind === 'agent')}
      </Activity>}
      {modes.map(({ kind, tool, seed, revision }) => (
        <Activity key={kind} mode={currentKind === kind ? 'visible' : 'hidden'}>
          <HomeMediaComposer key={revision} threadId={thread.id} threadJobs={media.jobs} kind={kind} tool={tool} seed={seed}
            active={active && currentKind === kind} guest={false} scrollRef={dock}
            mergeThreadJobs={jobs => mediaRef.current.merge(jobs)}
            onJobs={(batch, source) => { media.append(thread.id, batch, source); }}
            onChange={switchMode} />
        </Activity>
      ))}
    </footer>
  </section>;
}

function MediaTurnCard({ turn, media, busy, action, reset }: {
  turn: MediaTurn;
  media: ReturnType<typeof useMediaThreads>;
  busy: boolean;
  action: (job: GenerationJob, source: MediaTool, command: 'cancel' | 'resume' | 'retry' | 'retry_save') => Promise<void>;
  reset: (tool: MediaTool, seed?: AssetDraft) => void;
}) {
  const { t } = useI18n();
  const [metadata, setMetadata] = useState<OutputMetadata>({});
  const jobs = turn.ids.map(id => media.jobs.get(id));
  const first = jobs.find(job => !!job);
  if (!first && turn.ids.every(id => media.unavailable.has(id))) {
    return <article>{t('Task unavailable')}</article>;
  }
  if (!first) return <MediaTurnSkeleton />;
  const sound = first.modality === 'audio';
  const params = first.parameters ?? {};
  const aspect = sound ? '' : String(params.aspect_ratio ?? params.aspectRatio ?? params.ratio ?? '');
  const [w,h] = aspect.split(':').map(Number);
  const ratio = w > 0 && h > 0 ? w/h : first.modality === 'video' ? 16/9 : 1;
  const count = jobs.reduce((n, job) => n + (job?.libraryAssets?.length || 1), 0);
  const columns = sound ? 1 : mediaColumns(ratio, count);
  const label = turn.sound === 'speech' ? t('Speech') : turn.sound === 'sfx' ? t('Sound effect') : t('Music');
  const sample = jobs.find(job => job?.libraryAssets?.length)?.libraryAssets?.[0];
  return <article>
    <MediaResultCaption job={first} aspect={aspect} audioLabel={sound ? label : undefined} metadata={metadata} />
    <div className="mc-grid" data-cols={columns} data-wide={ratio > 1} data-sound={sound}
      style={{ maxWidth: sound ? 570 : count === 1 ? ratio > 1 ? 540 : 350 : undefined }}>
      {jobs.map((job, index) => {
        if (job?.libraryAssets?.length) return job.libraryAssets.map(asset => {
          const src = assetMediaUrl(asset.assetId, asset.versionId);
          const downloadLabel = sound ? t('Download audio') : job.modality === 'video' ? t('Download video') : t('Download image');
          return <div key={src} className="mc-result">
            {sound ? <SoundResult src={src} title={job.library?.title || job.prompt || label}
              onDuration={count === 1 ? duration => setMetadata({ duration }) : undefined} />
              : job.modality === 'video' ? <video src={src} controls playsInline preload="metadata"
                onLoadedMetadata={asset === sample ? ({ currentTarget: video }) => setMetadata({
                  width: video.videoWidth, height: video.videoHeight, duration: video.duration,
                }) : undefined} />
              : <ImageResult src={src} alt={job.prompt} downloadLabel={downloadLabel}
                onLoad={asset === sample ? ({ currentTarget: image }) => setMetadata({
                  width: image.naturalWidth, height: image.naturalHeight,
                }) : undefined} />}
            <a className="mc-download" href={src} download aria-label={downloadLabel} title={downloadLabel}>
              <RemixIcon name="download-2-line" size={18} />
            </a>
          </div>;
        });
        if (!job && media.unavailable.has(turn.ids[index])) return <div key={turn.ids[index]}>{t('Task unavailable')}</div>;
        if (!job) return <div key={turn.ids[index]} className="mc-placeholder" style={{ aspectRatio: sound ? undefined : ratio }} aria-busy="true" />;
        const running = pending(job);
        const queued = job?.state === 'queued' && !job.remoteId && job.phase !== 'resuming' && job.phase !== 'saving';
        const resumable = resumableJob(job);
        const accountImage = job.model.provider === 'account' && job.modality === 'image';
        return <div className="mc-wait" key={turn.ids[index]} style={{ aspectRatio: sound ? undefined : ratio }}>
          {sound && running && <div className="mc-skeleton" aria-hidden><RemixIcon name="voiceprint-line" size={26} /><i /></div>}
          <span role="status">{running ? <><Spinner />{cancelling(job) ? t('Cancelling') : queued ? t('Queued') : t('Generating')}</>
            : job.state === 'cancelled' ? t('Cancelled')
              : resumable || job.savePending ? t('Generation needs attention')
                : job.state === 'failed' ? t('Generation failed') : t('Result unavailable')}</span>
          {job && running && !cancelling(job) && <Button type="button" variant="plain" disabled={busy} onClick={() => action(job, turn, 'cancel')}>{t('Cancel')}</Button>}
          {resumable && <Button type="button" variant="plain" disabled={busy} onClick={() => action(job, turn, 'resume')}>{t(accountImage ? 'Continue download' : 'Check original task')}</Button>}
          {job?.savePending && <Button type="button" variant="plain" disabled={busy} onClick={() => action(job, turn, 'retry_save')}>{t('Retry save')}</Button>}
        </div>;
      })}
    </div>
    <div className="mc-tools">
      <Button type="button" variant="plain" onClick={() => reset(turn, draftFor(first, true, turn))}><RemixIcon name="edit-line" size={15} />{t('Edit again')}</Button>
      {!jobs.some(job => Boolean(job && (pending(job) || resumableJob(job) || job.savePending))) && <Button type="button" variant="plain" disabled={busy} onClick={() => action(first, turn, 'retry')}><RemixIcon name="refresh-line" size={15} />{t('Generate again')}</Button>}
    </div>
  </article>;
}
