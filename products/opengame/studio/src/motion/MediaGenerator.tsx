import { Button } from 'open-design-ui/button';
import { InputNumber } from 'open-design-ui/input-number';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n/I18n';
import { usePlayerStore } from '../player/store/playerStore';
import { gatewayRequest, generateAsset, loadGateway, type GatewayStatus, type Model, type GenerationJob, type Modality } from './gatewayClient';
import { isModelRunnableOnProvider, requiresImageSignupGrant } from '../../../shared/gateway';
import { generationOptions, resolveGenerationParameters, usesInputImageRatio, validateGenerationOptions } from '../../../shared/generation-options';
import { applyVideoDisplayedDefaults, assertRetryEpoch, isAbortError, resolveMediaGeneratorVideoControls, resolveRetryVideoParameters, resolveVideoSubmissionParameters } from './videoSubmissionDefaults';
import { peekCachedGateway } from './gatewayCache';
import { getPrivateCacheEpoch } from './swrCache';
import type { MediaRequest } from './MediaGatewayContext';
import { useMediaPopoverPosition } from './useMediaPopoverPosition';
import { useArtifactViewActive } from './ArtifactViewState';
import { useToast } from '../hooks/useToast';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { isStudioSaveErrorAlreadyToasted } from '../utils/studioSaveDiagnostics';
import { TimelineMediaActionError, timelineMediaActionOutcome } from '../utils/timelineMediaActionError';
import { handleMonetizationGateError } from './monetization/monetizationGateBus';
import { MediaModelPopover } from './MediaModelPopover';
import { useMediaModelTierGate } from './ModelPickerMenu';
import { StudioFreeGateCard } from './monetization/StudioFreeGateCard';
import { send } from './reporting';
import { useIsKnownCloudGuest } from '../utils/cloudRuntime';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { openEntitlementModal } from './entitlementModalBus';
import { trackV2ElementClicked } from './trackingV2';
import { requestedProject } from './workspaceRouting';

export function generationParameters(
  model: Model,
  ratio: string,
  duration: number,
  extra: Record<string, unknown>,
) {
  const [w, h] = ratio.split(':').map(Number);
  if (model.provider === 'codex') return { aspect_ratio: ratio, ...extra };
  if (model.provider === 'atlascloud') {
    if (model.modality === 'image') return { size: `${Math.round(1024 * Math.min(1, w / h) / 16) * 16}*${Math.round(1024 * Math.min(1, h / w) / 16) * 16}`, ...extra };
    if (model.modality === 'video') {
      return resolveVideoSubmissionParameters(model, { ratio, duration, resolution: '720p', ...extra }, false);
    }
  }
  if (model.provider === 'fal' && model.modelId.startsWith('fal-ai/flux/')) return { image_size: { width: Math.round(1024 * Math.min(1, w / h) / 16) * 16, height: Math.round(1024 * Math.min(1, h / w) / 16) * 16 }, ...extra };
  if (model.provider === 'fal' && model.modelId === 'fal-ai/wan/v2.2-a14b/text-to-video') {
    if (!['16:9', '9:16', '1:1'].includes(ratio) || duration < 1 || duration > 10) throw new Error('Wan 2.2 supports 16:9, 9:16 or 1:1 and 1–10 seconds in this preset.');
    return resolveVideoSubmissionParameters(model, { aspect_ratio: ratio, num_frames: Math.round(duration * 16) + 1, frames_per_second: 16, ...extra }, false);
  }
  if (model.modality === 'video') {
    const parameters: Record<string, unknown> = { ...extra };
    const fields = (model.generationOptions ?? generationOptions(model, false))?.fields ?? [];
    const suppressRatio = usesInputImageRatio(model, false, parameters);
    if (!suppressRatio && parameters.ratio === undefined && fields.some(field => field.key === 'ratio')) {
      parameters.ratio = ratio;
    }
    if (parameters.aspect_ratio === undefined && fields.some(field => field.key === 'aspect_ratio')) {
      parameters.aspect_ratio = ratio;
    }
    if (parameters.duration === undefined && fields.some(field => field.key === 'duration')) {
      parameters.duration = duration;
    }
    const resolved = resolveGenerationParameters(model, parameters, false);
    applyVideoDisplayedDefaults(model, parameters, resolved, false);
    validateGenerationOptions(model, { ...resolved, ...parameters }, false);
    return parameters;
  }
  return extra;
}
function latestJob(current: GenerationJob | undefined, incoming: GenerationJob): GenerationJob {
  if (!current) return incoming;
  const terminal = (job: GenerationJob) => !['queued', 'running'].includes(job.state);
  if (current.updatedAt > incoming.updatedAt || terminal(current) && !terminal(incoming) && current.updatedAt >= incoming.updatedAt) return current;
  return incoming;
}

type Kind = 'image' | 'video' | 'music' | 'voice';
export function MediaGenerator({ request, onClose, onSettings }: { request: MediaRequest; onClose: () => void; onSettings: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const cloudGuest = useIsKnownCloudGuest();
  const modelProvidersEnabled = useCloudFeatureEnabled('modelProviders');
  const editing = request.intent === 'edit' && request.selection?.modality === 'image';
  const [data, setData] = useState<{ status: GatewayStatus; models: Model[] } | null>(null);
  const [projectId, setProjectId] = useState('');
  const [kind, setKind] = useState<Kind>(request.modality === 'audio' ? 'music' : request.modality ?? 'image');
  const [prompt, setPrompt] = useState(request.prompt ?? ''), [selected, setSelected] = useState(''), [modelMenuOpen, setModelMenuOpen] = useState(false);
  const tierGate = useMediaModelTierGate({
    providers: data?.status.providers ?? [],
    studioId: 'motion',
    modality: kind === 'music' || kind === 'voice' ? 'audio' : kind,
    open: modelMenuOpen,
  });
  const [ratio, setRatio] = useState('16:9'), [count, setCount] = useState(1);
  const [start, setStart] = useState(request.placement?.start ?? 0), [duration, setDuration] = useState(request.placement?.duration ?? (request.modality === 'video' ? 5 : 3));
  const [ratioTouched, setRatioTouched] = useState(false), [durationTouched, setDurationTouched] = useState(false);
  const [params, setParams] = useState('{}'), [jobs, setJobs] = useState<GenerationJob[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [placed, setPlaced] = useState<string[]>([]);
  const actionPending = useRef(false);
  const cancellingRef = useRef(new Set<string>());
  const [cancelling, setCancelling] = useState<string[]>([]);
  const [unconfirmed, setUnconfirmed] = useState<string[]>([]);
  const [replaced, setReplaced] = useState<string | null>(null);
  const active = useArtifactViewActive();
  const popover = useMediaPopoverPosition(request.anchor, 640, active);
  const delivered = useRef(new Set<string>());
  const submission = useRef<{ hash: string; id: string } | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const mediaKind: Modality = kind === 'music' || kind === 'voice' ? 'audio' : kind;
  const activeProjectId = usePlayerStore(s => s.timelineProjectId);
  const activeSession = usePlayerStore(s => s.timelineSessionEpoch);
  const openingSession = useRef({ projectId: activeProjectId, epoch: activeSession });
  const boundProjectId = useRef(request.target?.projectId ?? requestedProject(location.search, location.hash, location.pathname) ?? activeProjectId);
  const projectStatusPath = 'project/status' + (boundProjectId.current ? '?projectId=' + encodeURIComponent(boundProjectId.current) : '');
  useEffect(() => {
    let active = true;
    void Promise.all([loadGateway(), boundProjectId.current ? gatewayRequest<{ projectId: string }>(projectStatusPath) : Promise.resolve(null)]).then(([next, status]) => {
      if (status && status.projectId !== boundProjectId.current) throw new Error(t('Switch back to the original project to place this asset'));
      if (active) { setData(next); setProjectId(status?.projectId ?? ''); }
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    let active = true;
    const refresh = () => { void loadGateway().then(value => { if (active) setData(value); }).catch(e => { if (active) setError(e.message); }); };
    window.addEventListener('motion:gateway-changed', refresh);
    return () => { active = false; window.removeEventListener('motion:gateway-changed', refresh); };
  }, []);
  useEffect(() => {
    if (!projectId) return;
    let active = true, pending = false;
    const refresh = async () => {
      if (pending) return; pending = true;
      try {
        const value = await gatewayRequest<{ jobs: GenerationJob[] }>('generations?projectId=' + encodeURIComponent(projectId));
        if (active) {
          setJobs(previous => value.jobs.map(job => latestJob(previous.find(item => item.id === job.id), job)));
          for (const job of value.jobs) if (job.state === 'completed' && job.idempotencyKey?.startsWith(request.id) && !delivered.current.has(job.id)) { delivered.current.add(job.id); request.onComplete?.(job); }
        }
      } catch (e) { if (active) setError(e instanceof Error ? e.message : String(e)); }
      finally { pending = false; }
    };
    void refresh(); const timer = window.setInterval(() => void refresh(), 1500);
    return () => { active = false; clearInterval(timer); };
  }, [projectId, request]);
  const choices = data?.models.filter(m => m.modality === mediaKind && (!editing || m.supportsImageReference) && (kind !== 'voice' || m.mode === 'text-to-speech') && (kind !== 'music' || m.mode !== 'text-to-speech')) ?? [];
  const available = (model: Model) => {
    const provider = data?.status.providers.find(p => p.id === model.provider);
    // Timeline edits use project paths and cannot pin a workspace signup grant.
    return Boolean(provider && isModelRunnableOnProvider(model, [provider])
      && (model.modality !== 'image' || !requiresImageSignupGrant(model, provider)));
  };
  const configuredDefault = editing ? choices.find(m => m.id === data?.status.routes[mediaKind])?.id : data?.status.routes[mediaKind];
  const model = selected ? choices.find(m => m.id === selected) : configuredDefault ? choices.find(m => m.id === configuredDefault) : choices.find(available);
  let parsedExtra: Record<string, unknown> | undefined;
  if (kind === 'video') {
    try {
      const candidate = JSON.parse(params);
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsedExtra = candidate as Record<string, unknown>;
      }
    } catch {
      // fail-open: keep existing control display while Advanced JSON is edited; submit() reports syntax errors
    }
  }
  const controls = resolveMediaGeneratorVideoControls(model, ratio, duration, {
    ratioTouched,
    durationTouched,
    extra: kind === 'video' ? parsedExtra : undefined,
  });
  const placementDuration = kind === 'video' ? controls.duration : duration;
  useEffect(() => {
    if (activeProjectId !== openingSession.current.projectId || activeSession !== openingSession.current.epoch) return;
    const previous = usePlayerStore.getState().rangeSelection;
    const owned = { t0: start, t1: start + placementDuration };
    if (request.target?.projectId === activeProjectId) usePlayerStore.setState({ rangeSelection: owned });
    return () => { const now = usePlayerStore.getState(); if (now.timelineProjectId === openingSession.current.projectId && now.timelineSessionEpoch === openingSession.current.epoch && now.rangeSelection === owned) usePlayerStore.setState({ rangeSelection: previous }); };
  }, [request.target, start, placementDuration, activeProjectId, activeSession]);
  const accountProvider = data?.status.providers.find(p => p.id === 'account');
  const selectedProvider = model ? data?.status.providers.find(p => p.id === model.provider) : undefined;
  const accountNotIncluded = Boolean(
    selectedProvider
      ? selectedProvider.id === 'account' && selectedProvider.available && selectedProvider.mediaEntitlement === 'not-included' && model && !available(model)
      : !choices.some(available) && accountProvider?.available && accountProvider.mediaEntitlement === 'not-included',
  );
  const supportsShape = model && (model.provider !== 'fal' || model.modelId.startsWith('fal-ai/flux/') || model.modelId === 'fal-ai/wan/v2.2-a14b/text-to-video');
  const submitRef = useRef<(autoRetry?: boolean) => Promise<void>>(async () => {});
  async function submit(autoRetry = false) {
    if (cloudGuest) {
      openEntitlementModal({
        mode: 'guest', hookId: 'studio_generate', preferPopup: true,
        attribution: { studioId: 'motion', modality: mediaKind },
      });
      return;
    }
    if (!model || (model.modality === 'image' && !available(model))) return;
    setBusy(true); setError('');
    try {
      const submitEpoch = getPrivateCacheEpoch();
      const extra = JSON.parse(params);
      if (!extra || Array.isArray(extra) || typeof extra !== 'object') throw new Error(t('Advanced parameters must be a JSON object'));
      const submitControls = resolveMediaGeneratorVideoControls(model, ratio, duration, {
        ratioTouched,
        durationTouched,
        extra: kind === 'video' ? (extra as Record<string, unknown>) : undefined,
      });
      if (!Number.isFinite(start) || start < 0 || start > 36000 || !Number.isFinite(submitControls.duration) || submitControls.duration < 0.1 || submitControls.duration > 600) throw new Error(t('Choose a start from 0–36000 seconds and a duration from 0.1–600 seconds'));
      const input = { modality: mediaKind, model: model.id, prompt, projectId, ...(editing ? { referenceAsset: request.selection!.path } : {}), parameters: generationParameters(model, submitControls.ratio, submitControls.duration, extra as Record<string, unknown>), usage: { ...request.usage, ...(request.target ? { compositionId: request.target.compositionId } : {}), ...(editing ? { elementId: request.selection!.elementId, property: 'src' } : {}) } };
      const hash = JSON.stringify({ ...input, count });
      if (submission.current?.hash !== hash || autoRetry) submission.current = { hash, id: `${request.id}-${crypto.randomUUID()}` };
      for (let index = 0; index < count; index++) {
        if (getPrivateCacheEpoch() !== submitEpoch) {
          throw new DOMException('The active workspace changed.', 'AbortError');
        }
        const { job } = await generateAsset({ ...input, idempotencyKey: `${submission.current.id}-${index}` });
        if (getPrivateCacheEpoch() !== submitEpoch) {
          throw new DOMException('The active workspace changed.', 'AbortError');
        }
        if (mountedRef.current) setJobs(prev => [job, ...prev.filter(j => j.id !== job.id)]);
      }
      submission.current = null;
    } catch (e) {
      if (isAbortError(e)) return;
      const msg = e instanceof Error ? e.message : String(e);
      if (mountedRef.current) setError(msg);
      if (autoRetry) throw e;
      handleMonetizationGateError(
        e,
        {
          pageName: 'studio',
          studioId: 'motion',
          modality: mediaKind,
          provider: model.provider,
          onRecovered: () => {
            if (!mountedRef.current) return;
            return submitRef.current(true);
          },
        },
        { openModal: mountedRef.current },
      );
    }
    finally { if (mountedRef.current) setBusy(false); }
  }
  submitRef.current = submit;
  async function retryFailedJob(failedJob: GenerationJob) {
    const accountEpoch = getPrivateCacheEpoch();
    const hasRef = Boolean(failedJob.reference?.path);
    const retryParameters = await resolveRetryVideoParameters({
      model: failedJob.model,
      modality: failedJob.modality,
      parameters: failedJob.parameters,
      references: hasRef ? [{}] : [],
      hasFirstFrameInput: hasRef,
      cachedModels: [...(data?.models ?? []), ...(peekCachedGateway()?.models ?? [])],
      getEpoch: getPrivateCacheEpoch,
      loadCatalogModels: async () => (await loadGateway()).models,
    });
    assertRetryEpoch(accountEpoch, getPrivateCacheEpoch, !mountedRef.current);
    const { job } = await generateAsset({
      modality: failedJob.modality,
      model: failedJob.model.id,
      mode: failedJob.model.mode,
      prompt: failedJob.prompt,
      projectId: failedJob.projectId ?? (projectId || undefined),
      parameters: retryParameters,
      ...(failedJob.reference?.path ? { referenceAsset: failedJob.reference.path } : {}),
      ...(failedJob.usage ? { usage: failedJob.usage } : {}),
      idempotencyKey: `${request.id}-retry-${crypto.randomUUID()}`,
    });
    assertRetryEpoch(accountEpoch, getPrivateCacheEpoch, !mountedRef.current);
    if (mountedRef.current) {
      setJobs(prev => [job, ...prev.filter(j => j.id !== job.id)]);
    }
  }
  async function runTimelineAction(action: 'place' | 'replace', job: GenerationJob, asset: string) {
    const target = request.target;
    if (!target || actionPending.current || action === 'replace' && (!target.replace || !request.selection)) return;
    const key = `${action}:${asset}`;
    if (unconfirmed.includes(key)) return;
    actionPending.current = true;
    setBusy(true);
    let dispatched = false;
    try {
      const current = await gatewayRequest<{ projectId: string }>(projectStatusPath);
      if (!current || typeof current.projectId !== 'string') throw new TimelineMediaActionError('failed');
      const activeProject = usePlayerStore.getState().timelineProjectId;
      if (current.projectId !== job.projectId || target.projectId !== job.projectId || activeProject && activeProject !== target.projectId) throw new TimelineMediaActionError('project-changed');
      dispatched = true;
      if (action === 'place') {
        await target.place(asset, { start, duration: placementDuration, track: request.placement?.track ?? 0 });
        setPlaced(previous => [...previous, asset]);
      } else {
        await target.replace!(asset, request.selection!);
        setReplaced(asset);
      }
    } catch (error) {
      const outcome = error instanceof TimelineMediaActionError ? error.outcome : dispatched ? timelineMediaActionOutcome(error) : 'failed';
      if (outcome === 'unconfirmed') setUnconfirmed(previous => [...previous, key]);
      // Keep existing save-conflict/recovery notices, without adding a duplicate.
      if (!isStudioSaveErrorAlreadyToasted(error)) {
        const message = outcome === 'project-changed'
          ? action === 'place' ? 'Return to the original project before placing this asset on the timeline.' : 'Return to the original project before replacing this image.'
          : outcome === 'unconfirmed'
            ? action === 'place' ? 'Could not confirm placement. Check the timeline.' : 'Could not confirm image replacement. Check the timeline.'
            : action === 'place' ? 'Could not place the asset on the timeline.' : 'Could not replace the image.';
        toast.showToast(message, 'error');
      }
    } finally { actionPending.current = false; setBusy(false); }
  }
  async function cancel(job: GenerationJob) {
    if (cancellingRef.current.has(job.id)) return;
    cancellingRef.current.add(job.id);
    setCancelling([...cancellingRef.current]);
    try {
      const result = await gatewayRequest<{ job: GenerationJob }>(`generations/${job.id}/cancel`, 'POST', {});
      const next = result?.job;
      if (!next || next.id !== job.id || next.projectId !== job.projectId || !['queued', 'running', 'completed', 'failed', 'cancelled'].includes(next.state) || !Array.isArray(next.assets) || !Number.isFinite(next.updatedAt)) throw new Error('Unconfirmed cancellation response');
      setJobs(previous => previous.map(item => item.id === job.id ? latestJob(item, next) : item));
      if (next.state === 'completed') toast.showToast('Generation already completed.', 'info');
      if (next.state === 'queued' || next.state === 'running') toast.showToast('Could not confirm cancellation. Check the task status.', 'error');
    } catch {
      toast.showToast('Could not confirm cancellation. Check the task status.', 'error');
    } finally {
      cancellingRef.current.delete(job.id);
      setCancelling([...cancellingRef.current]);
    }
  }
  const nativeProjectId = request.target?.projectId;
  const visibleJobs = editing ? jobs.filter(job => job.reference?.path === request.selection?.path) : jobs;
  return <aside ref={popover.ref} className="motion-generator motion-media-surface" style={popover.style} role="dialog" aria-labelledby="media-generator-title" onKeyDown={event => { event.stopPropagation(); if (event.key === 'Escape') onClose(); }}>
    <header><strong id="media-generator-title">{t(editing ? 'Edit image' : 'Generate media')}</strong><div className="motion-media-row">{modelProvidersEnabled && <Button variant="plain" onClick={onSettings}>{t('Model settings')}</Button>}<Button variant="plain" className="motion-media-close" aria-label={t('Close media generator')} onClick={onClose}>×</Button></div></header>
    {editing ? <div className="motion-media-reference">{request.target && <img alt={t('Reference image')} src={`/api/projects/${encodeURIComponent(request.target.projectId)}/preview/${request.selection!.path}`} />}<span>{request.selection!.label}<small>{t('Uses the original image as a reference. Choose a result to replace it.')}</small></span></div> : <div className="motion-media-tabs">{(['image', 'video', 'music', 'voice'] as Kind[]).map(value => <Button variant="plain" key={value} aria-pressed={kind === value} onClick={() => { setKind(value); setSelected(''); setRatioTouched(false); setDurationTouched(false); if (value === 'video' && duration < 4) setDuration(5); }}>{t({ image: 'Image', video: 'Video', music: 'Music', voice: 'Voice' }[value])}</Button>)}</div>}
    <textarea autoFocus aria-label={t('Describe your media')} placeholder={t(editing ? 'Describe how to change this image…' : 'Describe what goes here…')} maxLength={20000} value={prompt} onChange={event => setPrompt(event.target.value)} rows={3} />
    <div className="motion-media-columns"><div className="om-step-param-field"><span className="om-step-field-label">{t('Model')}</span><MediaModelPopover
      open={modelMenuOpen}
      onOpenChange={setModelMenuOpen}
      title={t('Generation model')}
      modality={mediaKind}
      list={choices}
      providers={data?.status.providers ?? []}
      selectedModel={model}
      showAuto={false}
      fallbackLabel={t('Choose a model')}
      side="bottom"
      studioId="motion"
      dock={{
        label: item => item.label,
        total: choices.length,
        filtering: false,
        tier: item => tierGate.resolveTier(item),
      }}
      onSelect={(id, nextModel) => {
        tierGate.handleSelectModel(
          id,
          nextModel,
          choices,
          chosenId => { setSelected(chosenId); setRatioTouched(false); setDurationTouched(false); },
          () => setModelMenuOpen(false),
        );
      }}
      onOpenModelSettings={modelProvidersEnabled ? onSettings : undefined}
    /></div>{mediaKind !== 'audio' && <label>{t('Shape')}<select disabled={!supportsShape || Boolean(controls.ratioOverridden)} title={controls.ratioOverridden ? t('Overridden by advanced parameters (JSON)') : supportsShape ? undefined : t('Set model-specific options in advanced parameters')} value={controls.ratio} onChange={event => { setRatio(event.target.value); setRatioTouched(true); }}>{controls.ratioOptions.map(option => <option key={option} value={option}>{option}</option>)}</select></label>}
    <label>{t('How many')}<select value={count} onChange={event => setCount(Number(event.target.value))}>{[1, 2, 3, 4].map(n => <option key={n}>{n}</option>)}</select></label></div>
    <div className="motion-media-columns motion-media-placement"><label>{t('Start (seconds)')}<InputNumber size="small" controls={false} aria-label={t('Start (seconds)')} disabled={editing} min={0} max={36000} step={0.1} precision={1} value={Number.isFinite(start) ? start : null} onValueChange={next => setStart(Math.max(0, next ?? 0))} /></label><label>{t('Duration (seconds)')}{controls.durationChoices ? <select disabled={editing || Boolean(controls.durationOverridden)} title={controls.durationOverridden ? t('Overridden by advanced parameters (JSON)') : undefined} value={String(controls.duration)} onChange={event => { setDuration(Number(event.target.value)); setDurationTouched(true); }}>{controls.durationChoices.map(value => <option key={value} value={String(value)}>{value}s</option>)}</select> : <InputNumber size="small" controls={false} aria-label={t('Duration (seconds)')} disabled={editing || Boolean(controls.durationOverridden)} title={controls.durationOverridden ? t('Overridden by advanced parameters (JSON)') : undefined} min={controls.durationMin ?? 0.1} max={controls.durationMax ?? 600} step={controls.durationStep ?? 0.1} value={Number.isFinite(placementDuration) ? placementDuration : null} onValueChange={next => { setDuration(Math.max(0.1, next ?? 0.1)); setDurationTouched(true); }} />}</label></div>
    <details><summary>{t('Advanced parameters (JSON)')}</summary><textarea aria-label={t('Advanced parameters (JSON)')} value={params} rows={2} spellCheck={false} onChange={event => setParams(event.target.value)} /></details>
    {error && <p role="alert" className="motion-media-error">{t(error)}</p>}
    <footer><span className="motion-media-muted">{model?.provider === 'codex' ? t('Uses your local Codex account') : t('Uses your provider account')}{request.target && ` · ${start.toFixed(1)}–${(start + placementDuration).toFixed(1)}s`}</span><Button variant="plain" className="motion-media-primary" disabled={busy || !prompt.trim() || (!cloudGuest && (!projectId || !model || !available(model)))} onClick={() => void submit()}>{busy ? t('Working…') : t('Generate')}</Button></footer>
    {accountNotIncluded ? (
      <StudioFreeGateCard
        pageName="studio"
        studioId="motion"
        modality={mediaKind}
        testId="motion-studio-free-gate"
      />
    ) : modelProvidersEnabled && data && (!model || !available(model)) && (
      <Button variant="plain" className="motion-media-connect" onClick={() => {
        trackV2ElementClicked(
          { page: 'studio', scene: 'video', area: 'media_generator', element: 'connect_provider' },
          { studio: 'motion', workType: 'motion' },
        );
        send('ui_click', { page_name: 'studio', area: 'asset_create', element: 'connect_provider' });
        onSettings();
      }}>{t('Connect a provider to generate this media')}</Button>
    )}
    {visibleJobs.length > 0 && <div className="motion-generation-results" aria-live="polite">{visibleJobs.slice(0, 8).map(job => <article key={job.id}>
      <div className="motion-media-row"><span title={job.prompt}>{job.model.label} <small>{t(job.state === 'queued' && job.queueReason === 'concurrency_limit' ? 'Queued · waiting for slot…' : job.state === 'queued' && job.phase === 'queued_busy' ? 'Service busy · retrying automatically…' : job.state)}</small></span>{['queued', 'running'].includes(job.state) && <Button variant="plain" disabled={cancelling.includes(job.id)} aria-busy={cancelling.includes(job.id)} onClick={() => void cancel(job)}>{t('Cancel')}</Button>}</div>
      {job.error && (
        <>
          <p className="motion-media-error">{t(job.error)}</p>
        </>
      )}
      {job.assets.map(asset => <div className="motion-generated-asset" key={asset.path}>
        {asset.available !== false && nativeProjectId && asset.mimeType.startsWith('image/') && <img alt={job.prompt} src={`/api/projects/${encodeURIComponent(nativeProjectId)}/preview/${asset.path}`} />}
        <span><strong>{asset.path.split('/').pop()}</strong><small>{t(asset.available === false ? 'File moved or removed · check the media library' : 'Saved to project assets')}</small></span>
        <div className="motion-generated-actions">{editing && request.target?.replace && asset.mimeType.startsWith('image/') && <Button variant="plain" className="motion-media-primary" disabled={busy || asset.available === false || !!replaced || unconfirmed.includes(`replace:${asset.path}`)} onClick={() => void runTimelineAction('replace', job, asset.path)}>{t(unconfirmed.includes(`replace:${asset.path}`) ? 'Check the timeline' : replaced === asset.path ? 'Replaced · undo in timeline' : 'Replace selected image')}</Button>}
        {request.target && <Button variant="plain" disabled={busy || asset.available === false || placed.includes(asset.path) || unconfirmed.includes(`place:${asset.path}`)} onClick={() => void runTimelineAction('place', job, asset.path)}>{t(unconfirmed.includes(`place:${asset.path}`) ? 'Check the timeline' : placed.includes(asset.path) ? 'Placed' : 'Place on timeline')}</Button>}</div>
      </div>)}
    </article>)}</div>}
    <StudioToastViewport {...toast} />
  </aside>;
}
