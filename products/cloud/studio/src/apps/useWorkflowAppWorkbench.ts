import { useDramaDraftActions } from './useDramaDraftActions';
import { copyRunDraft, nextDraft, reviewVersions, shouldGenerateScene, visualWarning } from './dramaProduction';
import { useDramaScene } from './useDramaScene';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isModelRunnableOnProvider } from '../../../shared/gateway';
import {
  BUILTIN_WORKFLOW_APPS,
  isWorkflowAppRunTerminal,
  type DramaReviewImageEdit,
  type WorkflowAppBootstrapInfo,
  type WorkflowAppDefinition,
  type WorkflowAppQueueScope,
  type WorkflowAppRunMode,
  type WorkflowAppRunRecord,
} from '../../../shared/workflow-apps';
import { useToast } from '../hooks/useToast';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { useI18n } from '../i18n/I18n';
import { useAccountSummary } from '../motion/AccountSettings';
import { useOptionalWorkspaceChrome } from '../motion/WorkspaceFrame';
import { startAccountLogin } from '../motion/accountLogin';
import { useCloudWebMode } from '../motion/entitlementModalBus';
import { newTrackingId } from '../motion/reporting';
import { getPrivateAccountLeaveEpoch, isPrivateAccountSignOutDispatch, subscribePrivateAccountChanged, subscribePrivateStorageInvalidation } from '../motion/swrCache';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { isCloudSignOutDispatch } from '../utils/cloudRuntime';
import {
  analyzeDraft,
  analyzeDraftsForVideoModel,
  clipSummary,
  DEFAULT_SLUG,
  dramaVideoWarning,
  draftRunItem,
  estimateDraftBatch,
  INITIAL_WORKFLOW_RUNS_LIMIT,
  shouldReloadWorkbenchOnAuth,
  productPhotoWarning,
  targetDurationWarning,
  runPricingPreset,
  turnaroundUnitUsd,
  type DraftScriptItem,
  type PlannedDraft,
  type DramaAdDeliverMode,
  type DramaAdQueueFilter,
} from './dramaAdHelpers';
import { useDramaAdModels } from './useDramaAdModels';
import { useDramaClipRecovery } from './useDramaClipRecovery';
import { useWorkflowAppActionError, useWorkflowAppSessionOwners } from './useWorkflowAppSessionOwners';
import {
  approveWorkflowAppRunsBatch,
  cancelWorkflowAppRun,
  cloneWorkflowAppVariants,
  confirmWorkflowAppRun,
  getWorkflowAppBootstrap,
  changeDramaRun,
  isWorkflowAppAuthError,
  listWorkflowAppRuns,
  listWorkflowApps,
  rerollWorkflowAppCast,
  submitWorkflowAppBatch,
} from './workflowAppsClient';

export function useWorkflowAppWorkbench(slug?: string | null) {
  const { t } = useI18n();
  const activeSlug = slug?.trim() || DEFAULT_SLUG;
  const chrome = useOptionalWorkspaceChrome();
  const modelProvidersEnabled = useCloudFeatureEnabled('modelProviders');
  const cloudWeb = useCloudWebMode();
  const { account } = useAccountSummary({ eager: cloudWeb });

  const [apps, setApps] = useState<WorkflowAppDefinition[]>([...BUILTIN_WORKFLOW_APPS]);
  const [bootstrap, setBootstrap] = useState<WorkflowAppBootstrapInfo | null>(null);
  const [runs, setRuns] = useState<WorkflowAppRunRecord[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const toast = useToast();
  const { showToast } = toast;
  const reportActionError = useWorkflowAppActionError(showToast);
  const notify = useCallback((message: string) => showToast(message, 'info'), [showToast]);
  const [submitting, setSubmitting] = useState(false);

  const [draftInputs, setDrafts] = useState<DraftScriptItem[]>([
    { id: 'initial', title: '', script: '', selected: true },
  ]);
  const [activeDraftId, setActiveDraftId] = useState('initial');
  const [runMode, setRunMode] = useState<WorkflowAppRunMode>('confirm_turnaround');

  const [queueScope, setQueueScope] = useState<WorkflowAppQueueScope>('team');
  const [queueFilter, setQueueFilter] = useState<DramaAdQueueFilter>('all');
  const [queueOpen, setQueueOpen] = useState(false);
  const [stageOpen, setStageOpen] = useState(false);
  const queueButtonRef = useRef<HTMLButtonElement>(null);
  const pendingRunIds = useRef(new Set<string>());
  // Polling the queue must not invalidate an in-flight bootstrap or app list.
  const appsVersion = useRef(0);
  const bootstrapVersion = useRef(0);
  const refreshVersion = useRef(0);
  const reloadInFlightRef = useRef<Promise<void> | null>(null);

  const [deliverMode, setDeliverMode] = useState<DramaAdDeliverMode>('final');
  const [castAdjustNote, setCastAdjustNote] = useState('');
  const [viewingCastVersion, setViewingCastVersion] = useState<number | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const [cloneModalOpen, setCloneModalOpen] = useState(false);
  const [cloneCount, setCloneCount] = useState<number>(5);
  const [cloneScenes, setCloneScenes] = useState<string[]>([]);
  const [clonePersonas, setClonePersonas] = useState<string[]>([]);

  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportIncludes, setExportIncludes] = useState<string[]>(['clean', 'raw_clips', 'subs', 'film', 'cast']);
  const [pricingModalOpen, setPricingModalOpen] = useState(false);

  const [formTitle, setFormTitleState] = useState('');
  const [formValues, setFormValuesState] = useState<Record<string, string>>({});
  const schemaFormDirtyRef = useRef(false);
  const {
    dramaDraftSessionOwner,
    schemaFormSessionOwner,
    schemaFormOwnerRef,
    runActionSessionOwner,
    queueActionSessionOwner,
  } = useWorkflowAppSessionOwners({
    bootstrap, account, drafts: draftInputs, stageOpen, queueOpen, schemaFormDirty: schemaFormDirtyRef.current,
  });

  const setFormTitle: typeof setFormTitleState = useCallback((next) => {
    schemaFormDirtyRef.current = true;
    setFormTitleState(next);
  }, []);

  const setFormValues: typeof setFormValuesState = useCallback((next) => {
    schemaFormDirtyRef.current = true;
    setFormValuesState(next);
  }, []);

  const activeApp = useMemo(
    () => apps.find((item) => item.slug === activeSlug) ?? BUILTIN_WORKFLOW_APPS[0],
    [apps, activeSlug],
  );
  const maxShots = activeApp.config.dramaAd?.shotCount;
  const production = bootstrap?.dramaImageReview === true;
  useEffect(() => {
    if (!production) return;
    setQueueScope('mine');
    if (window.matchMedia?.('(min-width: 1280px)').matches) {
      setQueueOpen(true);
      setStageOpen(true);
    }
  }, [production]);
  const baseDrafts = useMemo(
    () => draftInputs.map((draft) => analyzeDraft(draft, maxShots)),
    [draftInputs, maxShots],
  );
  const selectedRun = useMemo(
    () => runs.find((r) => r.runId === selectedRunId) ?? runs[0] ?? null,
    [runs, selectedRunId],
  );

  const refreshApps = useCallback(async () => {
    const version = ++appsVersion.current;
    try {
      const list = await listWorkflowApps();
      if (version === appsVersion.current && list.length > 0) setApps(list);
    } catch (error) {
      if (version !== appsVersion.current) return;
      if (isWorkflowAppAuthError(error)) {
        setAuthRequired(true);
        return;
      }
      reportActionError(error);
    }
  }, [reportActionError]);

  const refreshBootstrap = useCallback(async () => {
    const version = ++bootstrapVersion.current;
    try {
      const info = await getWorkflowAppBootstrap(activeSlug);
      if (version === bootstrapVersion.current) setBootstrap(info);
    } catch (error) {
      if (version !== bootstrapVersion.current) return;
      if (isWorkflowAppAuthError(error)) setAuthRequired(true);
    }
  }, [activeSlug]);

  const pollRuns = useCallback(async () => {
    const version = ++refreshVersion.current;
    try {
      const list = await listWorkflowAppRuns(activeSlug, { limit: INITIAL_WORKFLOW_RUNS_LIMIT, scope: queueScope });
      if (version !== refreshVersion.current) return;
      setAuthRequired(false);
      setRuns(list);
      setSelectedRunId((prev) => (prev && list.some((item) => item.runId === prev) ? prev : list[0]?.runId ?? null));
    } catch (error) {
      if (version !== refreshVersion.current) return;
      if (isWorkflowAppAuthError(error)) {
        setAuthRequired(true);
        return;
      }
      reportActionError(error);
    }
  }, [activeSlug, queueScope, reportActionError]);

  const reloadWorkspace = useCallback(
    (force = false) => {
      if (!force && reloadInFlightRef.current) return reloadInFlightRef.current;
      const promise = Promise.all([refreshApps(), refreshBootstrap(), pollRuns()])
        .then(() => undefined)
        .finally(() => {
          if (reloadInFlightRef.current === promise) reloadInFlightRef.current = null;
        });
      reloadInFlightRef.current = promise;
      return promise;
    },
    [refreshApps, refreshBootstrap, pollRuns],
  );

  const refreshManual = useCallback(() => {
    void Promise.all([refreshBootstrap(), pollRuns()]);
  }, [refreshBootstrap, pollRuns]);

  const invalidateWorkspace = useCallback(() => {
    appsVersion.current += 1;
    bootstrapVersion.current += 1;
    refreshVersion.current += 1;
    reloadInFlightRef.current = null;
  }, []);

  useEffect(() => {
    void refreshApps();
    void refreshBootstrap();
    return invalidateWorkspace;
  }, [refreshApps, refreshBootstrap, invalidateWorkspace]);

  useEffect(() => {
    void pollRuns();
    return () => {
      refreshVersion.current += 1;
    };
  }, [pollRuns]);

  const signedInIdentity = account?.state === 'signed-in'
    ? `${account.userId ?? account.user?.email ?? 'signed-in'}:${account.activeWorkspace?.id ?? ''}` : null;
  const accountState = account?.state;
  const prevAuthRef = useRef<{ identity: string | null; state: typeof accountState }>({ identity: signedInIdentity, state: accountState });
  const lastAuthRecoveryIdentityRef = useRef<string | null>(null);
  const bootstrapIdentityRef = useRef<string | null>(null);
  bootstrapIdentityRef.current = bootstrap?.userId ? `${bootstrap.userId}:${bootstrap.workspaceId ?? ''}` : null;

  useEffect(() => {
    const prev = prevAuthRef.current;
    prevAuthRef.current = { identity: signedInIdentity, state: accountState };
    if (!signedInIdentity) { lastAuthRecoveryIdentityRef.current = null; return; }
    const decision = shouldReloadWorkbenchOnAuth({
      prevIdentity: prev.identity, nextIdentity: signedInIdentity, prevAccountState: prev.state,
      authRequired, lastRecoveryIdentity: lastAuthRecoveryIdentityRef.current, bootstrapIdentity: bootstrapIdentityRef.current,
    });
    if (!decision.reload) return;
    lastAuthRecoveryIdentityRef.current = signedInIdentity;
    setAuthRequired(false);
    void reloadWorkspace(decision.force);
  }, [signedInIdentity, accountState, authRequired, reloadWorkspace]);

  useEffect(() => subscribePrivateStorageInvalidation((leavingAccount) => {
    if (!leavingAccount) return;
    setLightboxUrl(null);
    setDrafts(prev => prev.map(d => ({
      ...d,
      visualPhotos: d.visualPhotos?.map(() => ({ status: 'failed' as const })),
      productPhoto: d.productPhoto && { status: 'failed' },
      scenePhoto: (d.scenePhoto || d.sceneJob) && { status: 'failed' },
      sceneJob: undefined,
    })));
  }), []);

  useEffect(() => subscribePrivateAccountChanged(() => {
    if (isCloudSignOutDispatch() || isPrivateAccountSignOutDispatch()) {
      invalidateWorkspace();
      lastAuthRecoveryIdentityRef.current = null;
      setApps([...BUILTIN_WORKFLOW_APPS]);
      setRuns([]);
      setBootstrap(null);
      setAuthRequired(true);
      return;
    }
    lastAuthRecoveryIdentityRef.current = null;
    setAuthRequired(false);
    void reloadWorkspace(true);
  }), [invalidateWorkspace, reloadWorkspace]);

  useEffect(() => {
    if (!authRequired) return;
    const retryOnReturn = () => {
      if (!document.hidden) void reloadWorkspace();
    };
    window.addEventListener('focus', retryOnReturn);
    document.addEventListener('visibilitychange', retryOnReturn);
    return () => {
      window.removeEventListener('focus', retryOnReturn);
      document.removeEventListener('visibilitychange', retryOnReturn);
    };
  }, [authRequired, reloadWorkspace]);

  useEffect(() => {
    if (activeApp.uiMode !== 'schema_form') return;
    const defaults: Record<string, string> = {};
    for (const field of activeApp.config.fields ?? []) {
      defaults[field.key] = activeApp.config.sampleInput?.values?.[field.key] ?? field.defaultValue ?? '';
    }
    schemaFormDirtyRef.current = false;
    schemaFormOwnerRef.current = null;
    setFormValuesState(defaults);
    setFormTitleState(activeApp.config.sampleInput?.title ?? activeApp.name);
  }, [activeApp, schemaFormOwnerRef]);

  const hasActiveRun = useMemo(
    () => runs.some((run) => run.status === 'queued' || run.status === 'running'),
    [runs],
  );

  useVisibilityPolling(pollRuns, {
    enabled: hasActiveRun && !authRequired,
    intervalMs: 2200,
    immediate: false,
    resetKey: pollRuns,
  });

  const showRun = useCallback((run: WorkflowAppRunRecord) => {
    setSelectedRunId(run.runId);
    setViewingCastVersion(null);
    setCastAdjustNote('');
    setDeliverMode('final');
    setStageOpen(true);
  }, []);

  useEffect(() => {
    pendingRunIds.current.clear();
    setQueueOpen(false);
    setStageOpen(false);
  }, [activeSlug]);

  useEffect(() => {
    if (activeApp.uiMode !== 'drama_ad_workbench') return;
    const pending = pendingRunIds.current;
    const ready = runs.filter((run) => {
      const final = run.state.outputs?.final;
      return pending.has(run.runId) && run.status === 'succeeded' && final?.kind === 'video' && final.url;
    });
    for (const run of runs) {
      if (isWorkflowAppRunTerminal(run.status)) pending.delete(run.runId);
      else if (run.userId === bootstrap?.userId) pending.add(run.runId);
    }
    const next = ready.find((run) => run.runId === selectedRunId) ?? ready[0];
    if (!next) return;
    if (exportModalOpen || cloneModalOpen || (stageOpen && selectedRunId !== next.runId) || (production && !stageOpen)) {
      showToast(`${next.title} · ${t('Completed')}`, 'info');
      return;
    }
    showRun(next);
  }, [
    activeApp.uiMode, bootstrap?.userId, runs, selectedRunId, stageOpen,
    showRun, showToast, t, exportModalOpen, cloneModalOpen, production,
  ]);

  const applyRunChanges = (changes: WorkflowAppRunRecord[], mode: 'insert' | 'update' = 'update') => {
    refreshVersion.current += 1;
    const byId = new Map(changes.map((run) => [run.runId, run]));
    if (mode === 'insert') {
      for (const run of changes) pendingRunIds.current.add(run.runId);
      setRuns((prev) => [...changes, ...prev.filter((run) => !byId.has(run.runId))]);
    } else {
      setRuns((prev) => prev.map((run) => byId.get(run.runId) ?? run));
    }
  };

  const baseSelectedDrafts = useMemo(() => baseDrafts.filter((d) => d.selected && d.script.trim()), [baseDrafts]);
  const baseSelectedClips = useMemo(() => baseSelectedDrafts.flatMap((draft) => draft.plan.shots), [baseSelectedDrafts]);
  // Reopening a run after refresh may leave the editor empty. Keep the
  // default retry model compatible with its saved timeline in that case.
  const modelClips = stageOpen && !baseSelectedDrafts.length && selectedRun?.state.plan?.sourceTimeline
    ? selectedRun.state.shots ?? baseSelectedClips : baseSelectedClips;
  const selectedRatios = useMemo(() => {
    if (!baseSelectedDrafts.length) {
      const active = draftInputs.find(item => item.id === activeDraftId);
      return [active?.aspectRatio ?? '9:16'] as const;
    }
    return [...new Set(baseSelectedDrafts.map(draft => draft.aspectRatio ?? '9:16'))];
  }, [baseSelectedDrafts, draftInputs, activeDraftId]);
  const runRatio = stageOpen && selectedRun ? selectedRun.input.aspectRatio ?? '9:16' : undefined;
  const modelRatios = useMemo(() => runRatio && !baseSelectedDrafts.length ? [runRatio] : selectedRatios,
    [runRatio, baseSelectedDrafts.length, selectedRatios]);
  const models = useDramaAdModels(account?.state === 'signed-in', bootstrap?.modelPresets, modelClips, modelRatios, runRatio);
  const selectedPreset = models.pricingRows.find((row) => row.isSelected)?.preset;
  const pricedModel = !models.modelCheckWarning ? models.selectedVideoModel : undefined;
  const drafts = useMemo<readonly PlannedDraft[]>(
    () => analyzeDraftsForVideoModel(draftInputs, baseDrafts, pricedModel, maxShots).map(draft => ({
      ...draft, generateScene: production && shouldGenerateScene(draft, models.selectedImageModel, pricedModel),
    })),
    [draftInputs, baseDrafts, pricedModel, maxShots, production, models.selectedImageModel],
  );
  const activeDraft = useMemo(() => drafts.find((item) => item.id === activeDraftId) ?? drafts[0] ?? null, [drafts, activeDraftId]);
  const selectedDrafts = useMemo(() => drafts.filter((d) => d.selected && d.script.trim()), [drafts]);
  const selectedClips = useMemo(() => selectedDrafts.flatMap((draft) => draft.plan.shots), [selectedDrafts]);
  const batchWarning = selectedDrafts.length ? models.modelCheckWarning
    ?? targetDurationWarning(selectedDrafts, t)
    ?? visualWarning(selectedDrafts, production, models.selectedImageModel, t)
    ?? productPhotoWarning(selectedDrafts, models.selectedImageModel, models.selectedVideoModel, t)
    ?? dramaVideoWarning(models.selectedVideoModel, selectedClips, t, models.alternativeVideoModels.filter(model =>
      !productPhotoWarning(selectedDrafts, models.selectedImageModel, model, t)), selectedRatios) : undefined;
  const selectedShotCounts = useMemo(() => selectedDrafts.map((d) => d.plan.shots.length), [selectedDrafts]);
  const castUnitUsd = turnaroundUnitUsd(selectedPreset, bootstrap?.modelPresets);
  const sceneCount = selectedDrafts.filter(draft => draft.generateScene).length;
  const castEstimateUsd = castUnitUsd === undefined ? undefined : (selectedDrafts.length + sceneCount) * castUnitUsd;
  const liveEstimate = selectedPreset ? estimateDraftBatch(selectedPreset, selectedShotCounts, runMode, sceneCount) : null;

  const queueCounts = useMemo(() => {
    const counts = { all: runs.length, review: 0, running: 0, done: 0, error: 0 };
    for (const run of runs) {
      if (run.status === 'awaiting_confirmation') counts.review += 1;
      else if (run.status === 'queued' || run.status === 'running') counts.running += 1;
      else if (run.status === 'succeeded') counts.done += 1;
      else counts.error += 1;
    }
    return counts;
  }, [runs]);

  const activeRunCount = useMemo(() => {
    const runningInList = runs.filter((run) => run.status === 'running').length;
    if (queueScope === 'team') return runningInList;
    return bootstrap ? Math.max(runningInList, bootstrap.activeRuns) : runningInList;
  }, [runs, queueScope, bootstrap]);

  const todayCompletedCount = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const localToday = runs.filter(
      (run) => run.status === 'succeeded' && run.updatedAtMs >= startOfToday.getTime(),
    ).length;
    return Math.max(localToday, bootstrap?.todayCompleted ?? 0);
  }, [runs, bootstrap]);

  const filteredRuns = useMemo(() => {
    if (queueFilter === 'all') return runs;
    if (queueFilter === 'review') return runs.filter((r) => r.status === 'awaiting_confirmation');
    if (queueFilter === 'running') return runs.filter((r) => r.status === 'queued' || r.status === 'running');
    if (queueFilter === 'done') return runs.filter((r) => r.status === 'succeeded');
    return runs.filter((r) => r.status === 'failed' || r.status === 'cancelled');
  }, [runs, queueFilter]);

  const [titleOffset, setTitleOffset] = useState(0);
  const draftTitle = (draft: PlannedDraft) =>
    draft.title.trim() || t('Script {num}', { num: titleOffset + drafts.indexOf(draft) + 1 });

  const triggerSignIn = useCallback((hookId: 'header_signin' | 'studio_generate' = 'header_signin') => {
    void startAccountLogin({ hookId, entryId: newTrackingId() }).catch(() => {
      showToast(t('Sign-in failed. Choose another sign-in method or try again.'), 'error', 'feedback');
    });
  }, [showToast, t]);

  const { handleFilesSelected, addBlankDraft, updateActiveDraft, removeActiveDraft, handleProductPhoto, updateVisualPhotos } =
    useDramaDraftActions({ draftInputs, setDrafts, activeDraft, setActiveDraftId, submitting, authRequired,
      triggerSignIn, notify, showToast });

  const scene = useDramaScene({
    activeDraft, setDrafts, authRequired, submitting, owner: dramaDraftSessionOwner, models,
    hasSceneJobs: draftInputs.some(d => d.sceneJob?.status === 'generating'),
    triggerSignIn, reportActionError, castUnitUsd,
  });

  const handleTaskChange = async (run: WorkflowAppRunRecord, change: DramaReviewImageEdit | { title: string }) => {
    const epoch = getPrivateAccountLeaveEpoch();
    try {
      const updated = await changeDramaRun(run.runId, change,
        'title' in change ? queueActionSessionOwner : runActionSessionOwner);
      if (epoch !== getPrivateAccountLeaveEpoch()) return false;
      applyRunChanges([updated]);
      return true;
    } catch (error) {
      reportActionError(error);
      return false;
    }
  };

  const copyRun = async (run: WorkflowAppRunRecord) => {
    if (submitting || !run.input.script) return;
    const epoch = getPrivateAccountLeaveEpoch();
    try {
      const next = await copyRunDraft(run, t);
      if (epoch !== getPrivateAccountLeaveEpoch()) return;
      setDrafts(prev => [...prev.map(d => ({ ...d, selected: false })), next]);
      setActiveDraftId(next.id);
      models.setSelectedImageModelId(models.pickerImageModels.find(m => m.modelId === run.input.imageModel)?.id ?? null);
      models.setSelectedVideoModelId(run.input.videoModel ?? null);
      setRunMode('confirm_turnaround');
      setStageOpen(false);
      setQueueOpen(false);
    } catch (error) { reportActionError(error); }
  };

  const handleSubmitDramaBatch = async () => {
    const epoch = getPrivateAccountLeaveEpoch();
    if (authRequired) {
      triggerSignIn('studio_generate');
      return;
    }
    if (selectedDrafts.length === 0) {
      showToast(t('Select at least one script with dialogue content.'));
      return;
    }
    if (batchWarning) {
      showToast(batchWarning);
      return;
    }
    if (models.selectedImageModel && models.catalogProviders.length > 0 && !models.liveImageModels.some(model => model.id === models.selectedImageModel?.id)) {
      models.openLockedModelGate(models.selectedImageModel, 'image');
      return;
    }
    if (models.selectedVideoModel && models.catalogProviders.length > 0 && !isModelRunnableOnProvider(models.selectedVideoModel, models.catalogProviders)) {
      models.openLockedModelGate(models.selectedVideoModel, 'video');
      return;
    }
    setSubmitting(true);
    try {
      const generation = {
        modelPresetId: selectedPreset?.id,
        imageModel: models.selectedImageModel?.modelId,
        videoModel: models.selectedVideoModel?.modelId,
      };
      const res = await submitWorkflowAppBatch(activeSlug, {
        ...generation,
        mode: runMode,
        items: selectedDrafts.map(d => ({ ...generation, ...draftRunItem(d, draftTitle(d), generation.videoModel) })),
      }, dramaDraftSessionOwner);
      if (epoch !== getPrivateAccountLeaveEpoch()) return;
      applyRunChanges(res.runs, 'insert');
      setQueueOpen(true);
      if (production && res.runs.length === selectedDrafts.length) {
        // Retire only the exact draft objects accepted by this request. Keep unsent edits.
        setTitleOffset(count => count + res.runs.length);
        const accepted = new Set(draftInputs.filter(d => d.selected && d.script.trim()));
        const next = nextDraft(selectedDrafts.find(d => d.id === activeDraft?.id) ?? selectedDrafts[0]);
        setDrafts(prev => [...prev.filter(d => !accepted.has(d) && (d.script.trim() || d.title || d.productPhoto ||
          d.scenePhoto || d.visualPhotos?.length || d.visualRequirements || d.sceneJob)), next]);
        setActiveDraftId(next.id);
        setQueueFilter('all');
        if (res.runs[0] && (!stageOpen || !selectedRunId)) showRun(res.runs[0]);
      } else if (!stageOpen) setSelectedRunId(res.runs[0]?.runId ?? null);
      notify(
        t('Added {count} script(s) to the production queue ({batchId}). Safe to close this page.', {
          count: res.runs.length,
          batchId: res.batchId,
        }),
      );
    } catch (error) {
      if (isWorkflowAppAuthError(error)) {
        setAuthRequired(true);
        triggerSignIn('studio_generate');
        return;
      }
      reportActionError(error);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitSchemaForm = async () => {
    setSubmitting(true);
    try {
      const res = await submitWorkflowAppBatch(
        activeSlug,
        {
          mode: 'auto',
          items: [{ title: formTitle.trim() || activeApp.name, values: formValues }],
        },
        schemaFormSessionOwner,
      );
      applyRunChanges(res.runs, 'insert');
      setSelectedRunId(res.runs[0]?.runId ?? null);
      notify(t('Queued cloud run {runId}. Safe to close this page.', { runId: res.runs[0]?.runId ?? '' }));
    } catch (error) {
      reportActionError(error);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmRun = async (run: WorkflowAppRunRecord) => {
    try {
      const updated = await confirmWorkflowAppRun(activeSlug, run.runId, production ? '' : castAdjustNote,
        runActionSessionOwner, reviewVersions(run, production));
      setCastAdjustNote('');
      applyRunChanges([updated]);
      const clips = clipSummary(updated.state.shots ?? run.state.shots ?? [], t);
      notify([t('Turnaround approved for "{title}". Video queued.', { title: updated.title }), clips].filter(Boolean).join(' · '));
    } catch (error) {
      reportActionError(error);
    }
  };

  const handleBatchApprove = async () => {
    try {
      const ids = runs.filter(r => r.status === 'awaiting_confirmation' &&
        (!production || r.userId === bootstrap?.userId)).map(r => r.runId);
      if (!ids.length) return;
      const versions = Object.fromEntries(runs.flatMap(run => {
        const pair = reviewVersions(run, production);
        return pair && ids.includes(run.runId) ? [[run.runId, pair]] : [];
      }));
      const res = await approveWorkflowAppRunsBatch(activeSlug, ids, queueActionSessionOwner,
        Object.keys(versions).length ? versions : undefined);
      if (res.approvedCount > 0) {
        applyRunChanges(res.runs);
        notify(t('Approved {count} turnaround(s) and queued video generation.', { count: res.approvedCount }));
      }
    } catch (error) {
      reportActionError(error);
    }
  };

  const handleRerollCast = async (run: WorkflowAppRunRecord) => {
    try {
      const updated = await rerollWorkflowAppCast(activeSlug, run.runId, castAdjustNote, runActionSessionOwner);
      setViewingCastVersion(null);
      applyRunChanges([updated]);
      notify(
        t('Regenerating 3:2 turnaround V{ver} for "{title}".', {
          ver: updated.state.turnaround?.version ?? 2,
          title: updated.title,
        }),
      );
    } catch (error) {
      reportActionError(error);
    }
  };

  const clipRecovery = useDramaClipRecovery({
    activeSlug, models, applyRunChanges, sessionOwner: runActionSessionOwner, reportActionError, notify,
  });

  const handleCloneVariants = async () => {
    if (!selectedRun) return;
    try {
      const res = await cloneWorkflowAppVariants(
        activeSlug,
        selectedRun.runId,
        { count: cloneCount, scenes: cloneScenes, personas: clonePersonas, mode: 'auto' },
        runActionSessionOwner,
      );
      applyRunChanges(res.runs, 'insert');
      setSelectedRunId(res.runs[0]?.runId ?? null);
      setStageOpen(false);
      setCloneModalOpen(false);
      notify(t('Added {count} cloned variant(s) with locked dialogue to the production queue.', { count: res.runs.length }));
    } catch (error) {
      reportActionError(error);
    }
  };

  const handleCancelRun = async (run: WorkflowAppRunRecord) => {
    try {
      const updated = await cancelWorkflowAppRun(activeSlug, run.runId, runActionSessionOwner);
      applyRunChanges([updated]);
    } catch (error) {
      reportActionError(error);
    }
  };

  const handleCopyShareLink = async () => {
    const url = `${window.location.origin}/apps/${encodeURIComponent(activeApp.slug)}`;
    try {
      await navigator.clipboard.writeText(url);
      notify(t('Copied share link: {url}', { url }));
    } catch {
      notify(t('Share link: {url}', { url }));
    }
  };

  const selectedRunPreset = runPricingPreset(selectedRun, bootstrap?.modelPresets);

  return {
    ...models,
    production,
    sceneCount, titleOffset,
    updateVisualPhotos,
    ownerId: bootstrap?.userId,
    presets: bootstrap?.modelPresets,
    handleTaskChange,
    copyRun,
    activeSlug,
    activeApp,
    chrome,
    modelProvidersEnabled,
    account,
    toast,
    authRequired,
    submitting,
    runs,
    filteredRuns,
    selectedRun,
    selectedRunPreset,
    selectedRunCastUsd: turnaroundUnitUsd(selectedRunPreset, bootstrap?.modelPresets),
    rerollPreset: models.selectedVideoModel ? selectedPreset : selectedRunPreset,
    selectedShotCounts,
    drafts,
    setDrafts,
    activeDraft,
    setActiveDraftId,
    selectedDraftCount: selectedDrafts.length,
    batchWarning,
    runMode,
    setRunMode,
    liveEstimate,
    castEstimateUsd,
    queueScope,
    setQueueScope,
    queueFilter,
    setQueueFilter,
    queueCounts,
    queueOpen,
    setQueueOpen,
    stageOpen,
    setStageOpen,
    queueButtonRef,
    activeRunCount,
    todayCompletedCount,
    concurrencyLimit: bootstrap?.concurrencyLimit ?? 3,
    deliverMode,
    setDeliverMode,
    castAdjustNote,
    setCastAdjustNote,
    viewingCastVersion,
    setViewingCastVersion,
    lightboxUrl,
    setLightboxUrl,
    cloneModalOpen,
    setCloneModalOpen,
    cloneCount,
    setCloneCount,
    cloneScenes,
    setCloneScenes,
    clonePersonas,
    setClonePersonas,
    exportModalOpen,
    setExportModalOpen,
    exportIncludes,
    setExportIncludes,
    pricingModalOpen,
    setPricingModalOpen,
    formTitle,
    setFormTitle,
    formValues,
    setFormValues,
    showRun,
    refreshManual,
    addBlankDraft,
    updateActiveDraft,
    removeActiveDraft,
    handleFilesSelected,
    handleProductPhoto,
    scene,
    triggerSignIn,
    handleSubmitDramaBatch,
    handleSubmitSchemaForm,
    handleConfirmRun,
    handleBatchApprove,
    handleRerollCast,
    ...clipRecovery,
    handleCloneVariants,
    handleCancelRun,
    handleCopyShareLink,
  };
}
