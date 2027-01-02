import { readPrivateView, subscribePrivateView } from '../motion/privateSession';
import { PoolUploadScope, usePoolOwner } from './poolUploadScope';
import { buildScenarioRunProgress, type ScenarioLifecycleStatus } from '../../../shared/scenario-delivery';
import { peekAdsStudioSeed, writeSavedOutputsPanelPref } from './adsStudioSeed';
import {
  useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { Button } from 'open-design-ui/button';
import { localizedScenarioMediaLabel } from '../../../shared/scenario-media-names';
import {
  scenarioConcisePrompt,
  findScenarioStep,
  scenarioCategories,
  type ScenarioWorkspaceMode,
} from '../../../shared/scenarios';
import type {
  PoolItem,
  PoolRef,
  ScenarioRun,
  ScenarioRunSummary,
  ScenarioStepState,
  StepIteration,
} from '../../../shared/scenario-runs';
import { Popover } from '../components/ui/Popover';
import { Skeleton } from '../components/ui/Skeleton';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { getPrivateUserLeaveEpoch, isVerifyingPrivateOwner, subscribePrivateStorageInvalidation, subscribePrivateSwrIdentity } from '../motion/swrCache';
import { useIntegrationInfo } from '../motion/useIntegrationInfo';
import { FirstExportUpsellBar } from '../motion/monetization/FirstExportUpsellBar';
import { handleScenarioRetryGateError } from './steps/MediaStepMonetization';
import { useOptionalWorkspaceChrome } from '../motion/WorkspaceChromeContext';
import { AcceptedChatOutsideScope } from '../utils/chatResponseScope';
import { chatConflict } from '../utils/chatConflict';
import type { ChatSubmission } from '../../../shared/chat-submission';
import { handleMonetizationGateError } from '../motion/monetization/monetizationGateBus';
import { startBackgroundSuperAgentTask } from '../super-agent/backgroundSuperAgentTask';
import { resolveScenarioMonetizationStudioId } from './adsMonetization';
import { buildScenarioAgentHandoff } from './scenarioLaunch';
import { ScenarioStudioView } from './ScenarioStudioView';
import { ScenarioAgentModeView } from './ScenarioAgentModeView';
import { AssetPoolPanel, type PoolPickRequest } from './AssetPoolPanel';
import { IterationHistory } from './IterationHistory';
import { scenarioClient } from './scenarioClient';
import { scenarioCover } from './scenarioCovers';
import { ScenarioDeliveryIssuesBanner } from './ScenarioDeliveryIssuesBanner';
import { ScenarioHeader } from './ScenarioHeader';
import { ScenarioRunHistoryDialog } from './ScenarioRunHistoryDialog';
import { ScenarioStage } from './ScenarioStage';
import { ScenarioStepper } from './ScenarioStepper';
import type { BriefSaveRef, ScenarioWorkspaceProps, StepOutputPanelMeta, StepProps } from './stepContract';
import { resolveStepPrompt } from './StepExportMenu';
import { StepRouter } from './steps/StepRouter';
import { isScenarioConflictError } from './steps/stepUtils';
import { useScenarioBundleExport } from './useScenarioBundleExport';
import { countStepPendingJobs, emptyStepState, useScenarioRun } from './useScenarioRun';
import {
  clampPoolWidth, clampWorkbenchWidth, DEFAULT_POOL_WIDTH, DEFAULT_WORKBENCH_WIDTH,
  HIGHLIGHT_DURATION_MS, maxPoolWidthFor, maxWorkbenchWidthFor, MIN_POOL_WIDTH, MIN_WORKBENCH_WIDTH,
  POOL_COLLAPSED_STORAGE_KEY, POOL_KEYBOARD_STEP, POOL_WIDTH_STORAGE_KEY,
  readStoredPoolCollapsed, readStoredPoolWidth, readStoredWorkbenchWidth,
  WORKBENCH_KEYBOARD_STEP, WORKBENCH_WIDTH_STORAGE_KEY,
} from './scenarioWorkspacePrefs';
import {
  primarySlotForStep,
  StepCardPopoverPortal,
  StepIterationsBridge,
  type StepOutputToolbarState,
} from './scenarioWorkspaceHelpers';
import './scenarioStyles';
import { RiArrowLeftLine, RiArrowRightLine, RiDownload2Line, RiErrorWarningLine, RiHistoryLine, RiRobotLine, RiRouteLine, RiStackLine, RiTimeLine } from 'open-design-ui/icons';

export type { ScenarioWorkspaceProps };

export function ScenarioWorkspace(props: ScenarioWorkspaceProps) {
  const { revision } = useSyncExternalStore(subscribePrivateView, readPrivateView);
  const userEpoch = useSyncExternalStore(subscribePrivateStorageInvalidation, getPrivateUserLeaveEpoch);
  const [draft, setDraft] = useState(0);
  return <AccountWorkspace key={`${userEpoch}:${revision}:${draft}`} {...props} onWorkspaceRun={() => setDraft(count => count + 1)} />;
}

function AccountWorkspace({
  scenarioId, designEntry = false, runId, stepId, mode: routedMode, active,
  onRoute, onExplore, onOpenHub, breadcrumb,
  onOpenDesignProject, onOpenMotionProject,
  onOpenModelHub,
  onOpenBlackFriday,
  onOpenTemplateLibrary,
  onOpenStudioScene,
  onOpenProviders,
  onOpenMcp, onWorkspaceRun,
}: ScenarioWorkspaceProps & { onWorkspaceRun: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { info: integration, failed: integrationFailed } = useIntegrationInfo();

  const [activeMode, setActiveMode] = useState<ScenarioWorkspaceMode>(routedMode ?? (stepId ? 'manual' : 'studio'));
  const [poolOpen, setPoolOpen] = useState(false);

  useEffect(() => {
    // The visual studio is the default; a step link or an explicit mode opens the workflow views.
    setActiveMode(routedMode ?? (stepId ? 'manual' : 'studio'));
  }, [routedMode, stepId]);
  const [outputsFocusSignal, setOutputsFocusSignal] = useState(0);
  const [studioProgressOverride, setStudioProgressOverride] = useState<{
    runId: string;
    lifecycle: ScenarioLifecycleStatus;
    hasActivity: boolean;
  } | null>(null);
  const [poolWidth, setPoolWidth] = useState<number>(readStoredPoolWidth);
  const [poolCollapsed, setPoolCollapsed] = useState<boolean>(readStoredPoolCollapsed);
  const [resizingPool, setResizingPool] = useState(false);
  const [workbenchWidth, setWorkbenchWidth] = useState<number>(readStoredWorkbenchWidth);
  const [resizingWorkbench, setResizingWorkbench] = useState(false);
  const [cardCoverFailed, setCardCoverFailed] = useState(false);
  const [containerWidth, setContainerWidth] = useState<number>(() =>
    typeof window !== 'undefined' && Number.isFinite(window.innerWidth) && window.innerWidth > 0
      ? window.innerWidth
      : 1280,
  );
  const [highlightedIds, setHighlightedIds] = useState<ReadonlySet<string>>(() => new Set());
  const workspaceEpoch = usePoolOwner();
  const [scenarioRuns, setScenarioRuns] = useState<ScenarioRunSummary[]>([]);
  const [hasMoreScenarioRuns, setHasMoreScenarioRuns] = useState(false);
  const [runsLoading, setRunsLoading] = useState(false);
  useLayoutEffect(() => {
    setScenarioRuns([]);
    setHasMoreScenarioRuns(false);
    setRunsLoading(false);
  }, [workspaceEpoch]);
  const [runHistoryOpen, setRunHistoryOpen] = useState(false);
  const [pickRequest, setPickRequest] = useState<PoolPickRequest | null>(null);
  const [outputHost, setOutputHost] = useState<HTMLDivElement | null>(null);
  const [outputPopoverOpen, setOutputPopoverOpen] = useState(false);
  const [outputMeta, setOutputMeta] = useState<StepOutputToolbarState>({ mounted: false });
  const [historyPopoverOpen, setHistoryPopoverOpen] = useState(false);
  const [capabilityHost, setCapabilityHost] = useState<HTMLDivElement | null>(null);
  const [capabilityPopoverOpen, setCapabilityPopoverOpen] = useState(false);
  const [capabilityMounted, setCapabilityMounted] = useState(false);

  const iterationsRenderOutputRef = useRef<((iteration: StepIteration) => ReactNode) | null>(null);
  const workspaceRef = useRef<HTMLElement>(null);
  const poolDragRef = useRef<{ x: number; width: number } | null>(null);
  const latestDragWidthRef = useRef<number>(poolWidth);
  const workbenchDragRef = useRef<{ x: number; width: number } | null>(null);
  const latestWorkbenchDragWidthRef = useRef<number>(workbenchWidth);
  const highlightTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const pickResolveRef = useRef<((ids: string[] | null) => void) | null>(null);

  const finishPick = useCallback((ids: string[] | null) => {
    const resolve = pickResolveRef.current;
    if (!resolve) return;
    pickResolveRef.current = null;
    setPickRequest(null);
    setPoolOpen(false);
    resolve(ids);
  }, []);

  const handleCancelPick = useCallback(() => finishPick(null), [finishPick]);

  const handlePoolOpenChange = useCallback((open: boolean) => {
    setPoolOpen(open);
    if (!open) handleCancelPick();
  }, [handleCancelPick]);

  const togglePoolOpen = useCallback(() => handlePoolOpenChange(!poolOpen), [handlePoolOpenChange, poolOpen]);

  useEffect(() => {
    setCardCoverFailed(false);
  }, [scenarioId]);

  useEffect(() => {
    const node = workspaceRef.current;
    if (!node) return;
    const measure = () => {
      const rectWidth = node.getBoundingClientRect().width;
      const nextWidth =
        rectWidth > 0
          ? rectWidth
          : typeof window !== 'undefined' && Number.isFinite(window.innerWidth) && window.innerWidth > 0
            ? window.innerWidth
            : 0;
      if (nextWidth > 0) {
        setContainerWidth(nextWidth);
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const maxPoolWidth = useMemo(() => maxPoolWidthFor(containerWidth), [containerWidth]);
  const effectivePoolWidth = useMemo(
    () => clampPoolWidth(poolWidth, maxPoolWidth),
    [maxPoolWidth, poolWidth],
  );

  const reservedPoolWidth = !poolCollapsed && containerWidth >= 1100 ? effectivePoolWidth + 12 : 0;
  const maxWorkbenchWidth = useMemo(
    () => maxWorkbenchWidthFor(containerWidth, reservedPoolWidth),
    [containerWidth, reservedPoolWidth],
  );
  const effectiveWorkbenchWidth = useMemo(
    () => clampWorkbenchWidth(workbenchWidth, maxWorkbenchWidth),
    [maxWorkbenchWidth, workbenchWidth],
  );

  const persistPoolWidth = useCallback((width: number) => {
    try {
      localStorage.setItem(POOL_WIDTH_STORAGE_KEY, String(width));
    } catch {
      // Ignore storage errors (e.g., private browsing or disabled storage).
    }
  }, []);

  const commitPoolWidth = useCallback(
    (nextWidth: number) => {
      const clamped = clampPoolWidth(nextWidth, maxPoolWidth);
      setPoolWidth(clamped);
      latestDragWidthRef.current = clamped;
      persistPoolWidth(clamped);
    },
    [maxPoolWidth, persistPoolWidth],
  );

  const persistWorkbenchWidth = useCallback((width: number) => {
    try {
      localStorage.setItem(WORKBENCH_WIDTH_STORAGE_KEY, String(width));
    } catch {
      // Ignore storage errors.
    }
  }, []);

  const commitWorkbenchWidth = useCallback(
    (nextWidth: number) => {
      const clamped = clampWorkbenchWidth(nextWidth, maxWorkbenchWidth);
      setWorkbenchWidth(clamped);
      latestWorkbenchDragWidthRef.current = clamped;
      persistWorkbenchWidth(clamped);
    },
    [maxWorkbenchWidth, persistWorkbenchWidth],
  );

  const finishWorkbenchResize = useCallback(() => {
    if (!workbenchDragRef.current) return;
    workbenchDragRef.current = null;
    setResizingWorkbench(false);
    persistWorkbenchWidth(latestWorkbenchDragWidthRef.current);
  }, [persistWorkbenchWidth]);

  const updatePoolCollapsed = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setPoolCollapsed(prev => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      try {
        localStorage.setItem(POOL_COLLAPSED_STORAGE_KEY, resolved ? 'true' : 'false');
      } catch {
        // Ignore storage errors.
      }
      return resolved;
    });
  }, []);

  const togglePoolCollapsed = useCallback(() => {
    if (!poolCollapsed) handlePoolOpenChange(false);
    updatePoolCollapsed(!poolCollapsed);
  }, [handlePoolOpenChange, poolCollapsed, updatePoolCollapsed]);

  const finishPoolResize = useCallback(() => {
    if (!poolDragRef.current) return;
    poolDragRef.current = null;
    setResizingPool(false);
    persistPoolWidth(latestDragWidthRef.current);
  }, [persistPoolWidth]);

  const highlight = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setHighlightedIds(prev => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
    for (const id of ids) {
      const existing = highlightTimersRef.current.get(id);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => {
        highlightTimersRef.current.delete(id);
        setHighlightedIds(prev => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }, HIGHLIGHT_DURATION_MS);
      highlightTimersRef.current.set(id, timer);
    }
  }, []);

  useEffect(() => {
    const timers = highlightTimersRef.current;
    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      pickResolveRef.current?.(null);
      pickResolveRef.current = null;
    };
  }, []);

  const handleRunCreated = useCallback(
    (createdRunId: string, replace = true) => {
      onRoute({ run: createdRunId }, replace);
    },
    [onRoute],
  );

  const seededEntry = useMemo(() => {
    const seed = peekAdsStudioSeed(scenarioId);
    return Boolean(seed && !seed.isGameSeed);
  }, [scenarioId]);
  const briefSaveRef: BriefSaveRef = useRef(null);
  const validateNextRef = useRef<(() => boolean) | null>(null);
  const handleRunToast = useCallback<typeof toast.showToast>(
    (message, tone, layer, action) => {
      if (activeMode === 'studio' && action?.key?.startsWith('scenario-resumed-')) {
        return 0;
      }
      return toast.showToast(message, tone, layer, action);
    },
    [activeMode, toast],
  );
  const runState = useScenarioRun({
    scenarioId,
    runId,
    active,
    locale,
    t,
    onRunCreated: handleRunCreated,
    onToast: handleRunToast,
    onNewPoolItems: highlight,
    briefSaveRef,
    resumeLatest: !designEntry && !seededEntry,
    onWorkspaceRun,
  });

  const { scenario, run, loading, deferred, error, busy, ensureRun, mutate, refresh, startNewRun, isOtherWorkspace, reload } = runState;

  const activeStep = useMemo(
    () =>
      findScenarioStep(scenario, stepId) ??
      findScenarioStep(scenario, run?.activeStepId) ??
      scenario.steps[0],
    [run?.activeStepId, scenario, stepId],
  );

  const activeStepIndex = useMemo(
    () => Math.max(0, scenario.steps.findIndex(step => step.id === activeStep.id)),
    [activeStep.id, scenario.steps],
  );

  const activeStepState: ScenarioStepState = useMemo(
    () => run?.steps[activeStep.id] ?? emptyStepState(activeStep),
    [activeStep, run],
  );

  // A pick only belongs to the active step in the current draft and mode.
  useEffect(() => {
    if (pickResolveRef.current) handleCancelPick();
  }, [active, activeMode, activeStep.id, handleCancelPick, runId, scenarioId]);

  // Close per-workflow run history modal when switching to another workflow.
  useEffect(() => {
    setRunHistoryOpen(false);
  }, [scenarioId]);

  const poolItems = useMemo(() => run?.pool.map(item => {
    const label = localizedScenarioMediaLabel(item, run, scenario, locale);
    return label === item.label ? item : { ...item, label };
  }) ?? [], [locale, run, scenario]);
  const poolById = useMemo(
    () => new Map(poolItems.map(item => [item.id, item])),
    [poolItems],
  );

  const selectStep = useCallback(
    async (nextStepId: string) => {
      const leavingBrief = activeMode === 'manual' && activeStep.type === 'brief' && nextStepId !== activeStep.id;
      try {
        const savedRunId = leavingBrief ? await briefSaveRef.current?.() : undefined;
        onRoute({ run: savedRunId ?? run?.id ?? runId, step: nextStepId }, false);
      } catch (error) {
        if (!isScenarioConflictError(error)) toast.showToast(t('Could not save edits.'), 'error', 'feedback');
      }
    },
    [activeMode, activeStep.id, activeStep.type, briefSaveRef, onRoute, run?.id, runId, t, toast],
  );

  // The studio saves its typed brief before the run or the view changes, so nothing typed is lost.
  const studioFlushRef = useRef<(() => Promise<boolean>) | null>(null);
  const flushStudio = useCallback(async () => (studioFlushRef.current ? studioFlushRef.current() : true), []);

  const flushEditor = useCallback(async () => {
    if (studioFlushRef.current) return studioFlushRef.current();
    try {
      await briefSaveRef.current?.();
      return true;
    } catch (error) {
      if (!isScenarioConflictError(error)) toast.showToast(t('Could not save edits.'), 'error', 'feedback');
      return false;
    }
  }, [briefSaveRef, t, toast]);

  const handleModeChange = useCallback(
    async (next: ScenarioWorkspaceMode) => {
      if (!(await flushEditor())) return;
      setActiveMode(next);
      onRoute(
        {
          run: run?.id ?? runId,
          step: next === 'manual' ? activeStep.id : null,
          mode: next,
        },
        false,
      );
    },
    [activeStep.id, flushEditor, onRoute, run?.id, runId],
  );

  const handleOpenStepInManual = useCallback(
    async (targetStepId: string) => {
      if (!(await flushEditor())) return;
      setActiveMode('manual');
      onRoute(
        {
          run: run?.id ?? runId,
          step: targetStepId,
          mode: 'manual',
        },
        false,
      );
    },
    [flushEditor, onRoute, run?.id, runId],
  );

  const loadScenarioRuns = useCallback(() => {
    setRunsLoading(true);
    void scenarioClient
      .list({ scenarioId, limit: 20 })
      .then(res => {
        setScenarioRuns(res.runs ?? []);
        setHasMoreScenarioRuns(res.nextOffset !== null && res.nextOffset !== undefined);
      })
      .catch(() => {})
      .finally(() => setRunsLoading(false));
  }, [scenarioId]);

  const handleSelectRun = useCallback(async (selectedRunId: string) => {
    if (!isOtherWorkspace() && !(await flushEditor())) return;
    writeSavedOutputsPanelPref(selectedRunId, true);
    onRoute({ run: selectedRunId, step: null }, false);
  }, [flushEditor, isOtherWorkspace, onRoute]);

  const handleNewRun = useCallback(async () => {
    if (!isOtherWorkspace() && !(await flushStudio())) return;
    try {
      await startNewRun();
      toast.showToast(t('Started a new draft'), 'info', 'feedback');
    } catch (err) {
      if (!isScenarioConflictError(err)) {
        toast.showToast(
          err instanceof Error ? err.message : t('Could not start a new draft'),
          'error',
          'feedback',
        );
      }
    }
  }, [flushStudio, isOtherWorkspace, startNewRun, t, toast]);

  const handleRenameRun = useCallback(
    async (title: string) => {
      try {
        await mutate('rename-run', 'update_run', { changes: { title } });
        toast.showToast(t('Draft renamed'), 'info', 'feedback');
      } catch (err) {
        if (!isScenarioConflictError(err)) {
          toast.showToast(
            err instanceof Error ? err.message : t('Could not rename draft'),
            'error',
            'feedback',
          );
        }
      }
    },
    [mutate, t, toast],
  );

  const handleArchiveRun = useCallback(async () => {
    try {
      await mutate('archive-run', 'update_run', { changes: { archived: true } });
      toast.showToast(t('Draft archived'), 'info', 'feedback');
      onOpenHub();
    } catch (err) {
      if (!isScenarioConflictError(err)) {
        toast.showToast(
          err instanceof Error ? err.message : t('Could not archive draft'),
          'error',
          'feedback',
        );
      }
    }
  }, [mutate, onOpenHub, t, toast]);

  const copyToClipboard = useCallback(
    async (text: string, successMessage: string) => {
      try {
        await navigator.clipboard.writeText(text);
        toast.showToast(successMessage, 'info', 'feedback');
        return true;
      } catch {
        toast.showToast(
          t('Could not copy. Select and copy the text manually.'),
          'error',
          'feedback',
        );
        return false;
      }
    },
    [t, toast],
  );

  const handleCopyAgentPrompt = useCallback(
    async (customPrompt?: string) => {
      let ensuredRun: ScenarioRun | null = null;
      try {
        ensuredRun = await ensureRun();
      } catch {
        ensuredRun = run;
      }
      const promptRun =
        ensuredRun && customPrompt !== undefined
          ? {
              ...ensuredRun,
              brief: {
                ...ensuredRun.brief,
                idea: customPrompt,
              },
            }
          : ensuredRun;
      const prompt = scenarioConcisePrompt(scenario, promptRun, {
        customPrompt,
        locale,
        integration,
      });
      return copyToClipboard(prompt, t('Copied. Paste into your Agent.'));
    },
    [copyToClipboard, ensureRun, integration, locale, run, scenario, t],
  );

  const chrome = useOptionalWorkspaceChrome();
  /**
   * Make the full kit with Super Agent in the background: a new chat starts right
   * away with the workflow attached and the full run instructions passed behind the
   * scenes, while people stay on this page and watch the outputs fill in.
   * Resolves the chat and run ids, or null when nothing started in the background (no local
   * Agent can run, so Super Agent opens to set one up, or the start failed).
   */
  const agentIntegrationBlocked = !integration || integrationFailed;
  const agentUnavailableReason = integrationFailed
    ? t('Could not verify task or read workflow results. Retry or open the task.')
    : !integration
      ? t('Checking task and workflow status…')
      : null;

  const scenarioStudioId = resolveScenarioMonetizationStudioId(scenario.id, designEntry);
  const handleRunInSuperAgent = useCallback(
    async (idea?: string, submission?: ChatSubmission): Promise<{ chatId: string; runId: string | null } | null> => {
      if (agentIntegrationBlocked) return null;
      let ensuredRun: ScenarioRun;
      try {
        ensuredRun = await ensureRun();
      } catch (error) {
        toast.showToast(error instanceof Error ? error.message : t('Could not save or read the workflow. Super Agent was not started.'), 'error', 'feedback');
        return null;
      }
      const { payload, title } = buildScenarioAgentHandoff({
        scenario, run: ensuredRun, idea, t, locale, integration, sourceStudio: scenarioStudioId, submission,
      });
      try {
        const started = await startBackgroundSuperAgentTask(
          { ...payload, title },
          { cloudMode: integration?.deployment?.type === 'cloud' },
        );
        if (started.ok) return { chatId: started.chat.id, runId: ensuredRun?.id ?? null };
        chrome?.openInSuperAgent?.(payload);
        return null;
      } catch (error) {
        if (error instanceof AcceptedChatOutsideScope) return null;
        if (!handleMonetizationGateError(error, { pageName: 'creative_studio', studioId: scenarioStudioId, modality: 'all' })) {
          toast.showToast(chatConflict(error, t) ?? (error instanceof Error && error.message ? t(error.message) : t('Could not start Super Agent')), 'error', 'feedback');
        }
        return null;
      }
    },
    [agentIntegrationBlocked, chrome, ensureRun, integration, locale, scenario, scenarioStudioId, t, toast],
  );

  const {
    exportingBundle,
    exportReport,
    scopedExportState,
    handleExportBundle,
    handleDownloadCurrentBundle,
  } = useScenarioBundleExport({ run, scenario, studioId: scenarioStudioId, locale, mutate, toast });

  // Retry normally starts new work. If verification interrupts it, keep that click's intent.
  const interruptedRetries = useRef(new Map<string, string>());
  const retryGenerationIteration = useCallback(
    async (stepId: string, stepState: ScenarioStepState, iteration: StepIteration) => {
      if (!iteration.job) return;
      const settings = iteration.settings ?? {};
      const prompt = iteration.prompt ?? resolveStepPrompt(stepState);
      const intent = interruptedRetries.current.get(iteration.id) ?? `retry:${stepId}:${iteration.id}:${Date.now()}`;
      const stop = subscribePrivateSwrIdentity(() => {
        if (isVerifyingPrivateOwner()) interruptedRetries.current.set(iteration.id, intent);
      });
      try {
        await mutate(intent, 'generate', {
          stepId,
          modality: iteration.job.modality,
          model: iteration.job.model,
          prompt,
          ...(typeof settings.mode === 'string' ? { mode: settings.mode } : {}),
          ...(settings.parameters && typeof settings.parameters === 'object' ? { parameters: settings.parameters } : {}),
          ...(typeof settings.scene === 'string' ? { scene: settings.scene } : {}),
          ...(iteration.inputs.length > 0 ? { referencePoolItemIds: iteration.inputs } : {}),
        });
        interruptedRetries.current.delete(iteration.id);
        toast.showToast(t('Generation started'), 'info', 'feedback');
      } catch (err) {
        if (handleScenarioRetryGateError(err, iteration.job, scenario)) return;
        if (!isScenarioConflictError(err)) {
          toast.showToast(err instanceof Error ? err.message : t('Could not retry generation'), 'error', 'feedback');
        }
      } finally {
        stop();
      }
    },
    [mutate, scenario, t, toast],
  );

  const handleRetryStep = useCallback(
    async (stepId: string, iteration: StepIteration | null) => {
      const targetStep = findScenarioStep(scenario, stepId);
      const targetState = run?.steps[stepId];
      if (!targetStep) return;
      if (iteration?.job && targetState) {
        await retryGenerationIteration(stepId, targetState, iteration);
        return;
      }
      handleOpenStepInManual(stepId);
    },
    [handleOpenStepInManual, retryGenerationIteration, run, scenario],
  );

  const handleViewOutputs = useCallback(() => {
    if (activeMode !== 'studio') {
      handleModeChange('studio');
    }
    setOutputsFocusSignal(value => value + 1);
  }, [activeMode, handleModeChange]);

  const handleCopySummaryJson = useCallback(async () => {
    const payload = {
      scenarioId: scenario.id,
      runId: run?.id ?? null,
      revision: run?.revision ?? null,
      title: run?.title ?? scenario.title,
      brief: run?.brief ?? {},
      steps: scenario.steps.map(stepDef => ({
        id: stepDef.id,
        title: stepDef.title,
        status: run?.steps[stepDef.id]?.status ?? 'todo',
        activeIterationId: run?.steps[stepDef.id]?.activeIterationId ?? null,
        links: run?.steps[stepDef.id]?.links ?? {},
      })),
      sharedAssets: (run?.pool ?? []).map(item => ({
        id: item.id,
        kind: item.kind,
        label: item.label,
        stepId: item.stepId,
        pinned: item.pinned,
        ref: item.ref,
      })),
    };
    await copyToClipboard(JSON.stringify(payload, null, 2), t('Summary JSON copied'));
  }, [copyToClipboard, run, scenario, t]);

  const requestPick = useCallback(
    (opts: PoolPickRequest): Promise<string[] | null> => {
      pickResolveRef.current?.(null);
      setPoolOpen(true);
      updatePoolCollapsed(false);
      return new Promise<string[] | null>(resolve => {
        pickResolveRef.current = resolve;
        setPickRequest(opts);
      });
    },
    [updatePoolCollapsed],
  );

  const handleAddPoolItems = useCallback(
    async (
      items: {
        ref: PoolRef;
        label?: string;
        tags?: string[];
        stepId?: string | null;
        source: PoolItem['source'];
      }[],
    ): Promise<string[]> => {
      const res = await mutate<{ run: typeof run; poolItemIds: string[] }>(
        `add-pool:${Date.now()}`,
        'add_pool',
        { items },
      );
      if (res.poolItemIds?.length) {
        highlight(res.poolItemIds);
      }
      return res.poolItemIds ?? [];
    },
    [highlight, mutate],
  );

  const handleUpdatePoolItem = useCallback(
    async (
      poolItemId: string,
      changes: { label?: string; tags?: string[]; pinned?: boolean },
    ) => {
      await mutate(`update-pool:${poolItemId}`, 'update_pool', {
        poolItemId,
        changes,
      });
    },
    [mutate],
  );

  const handleRemovePoolItem = useCallback(
    async (poolItemId: string) => {
      await mutate(`remove-pool:${poolItemId}`, 'remove_pool', { poolItemId });
    },
    [mutate],
  );

  const handleUseInCurrentStep = useCallback(
    async (item: PoolItem) => {
      const slot = primarySlotForStep(activeStep, item.kind);
      const existing = activeStepState.bindings[slot] ?? [];
      const nextIds =
        slot === 'firstFrame' || slot === 'script'
          ? [item.id]
          : existing.includes(item.id)
            ? existing
            : [...existing, item.id];

      try {
        await mutate(`bind:${activeStep.id}:${slot}`, 'update_step', {
          stepId: activeStep.id,
          bindings: { [slot]: nextIds },
        });
        toast.showToast(
          t('Added to {step}', { step: t(activeStep.title) }),
          'info',
          'feedback',
        );
      } catch (err) {
        if (!isScenarioConflictError(err)) {
          toast.showToast(
            err instanceof Error ? err.message : t('Could not bind asset to step'),
            'error',
            'feedback',
          );
        }
      }
    },
    [activeStep, activeStepState.bindings, mutate, t, toast],
  );

  const handleRefresh = useCallback(async () => {
    await refresh();
    toast.showToast(t('Synced latest assets'), 'info', 'feedback');
  }, [refresh, t, toast]);

  const handlePromoteIteration = useCallback(
    async (iterationId: string) => {
      try {
        await mutate(`promote:${activeStep.id}:${iterationId}`, 'promote', {
          stepId: activeStep.id,
          iterationId,
        });
        toast.showToast(t('Active version updated'), 'info', 'feedback');
      } catch (err) {
        if (!isScenarioConflictError(err)) {
          toast.showToast(
            err instanceof Error ? err.message : t('Could not update active version'),
            'error',
            'feedback',
          );
        }
      }
    },
    [activeStep.id, mutate, t, toast],
  );

  const handleUseIterationSettings = useCallback(
    async (iteration: StepIteration) => {
      try {
        const nextDraft: Record<string, unknown> = {
          ...(iteration.settings ?? {}),
          ...(iteration.prompt !== undefined ? { prompt: iteration.prompt, promptEdited: true } : {}),
        };
        await mutate(`use-settings:${activeStep.id}:${iteration.id}`, 'update_step', {
          stepId: activeStep.id,
          draft: nextDraft,
        });
        toast.showToast(t('Loaded version settings into form'), 'info', 'feedback');
      } catch (err) {
        if (!isScenarioConflictError(err)) {
          toast.showToast(
            err instanceof Error ? err.message : t('Could not apply version settings'),
            'error',
            'feedback',
          );
        }
      }
    },
    [activeStep.id, mutate, t, toast],
  );

  const handleSaveIterationNote = useCallback(
    async (iterationId: string, note: string) => {
      try {
        await mutate(`note:${activeStep.id}:${iterationId}`, 'update_step', {
          stepId: activeStep.id,
          iterationNote: { iterationId, note },
        });
        toast.showToast(t('Note saved'), 'info', 'feedback');
      } catch (err) {
        if (!isScenarioConflictError(err)) {
          toast.showToast(
            err instanceof Error ? err.message : t('Could not save note'),
            'error',
            'feedback',
          );
        }
      }
    },
    [activeStep.id, mutate, t, toast],
  );

  const handleRetryIteration = useCallback(
    async (iteration: StepIteration) => {
      await retryGenerationIteration(activeStep.id, activeStepState, iteration);
    },
    [activeStep.id, activeStepState, retryGenerationIteration],
  );

  const handleCancelIteration = useCallback(
    async (iterationId: string) => {
      try {
        await mutate(`cancel:${activeStep.id}:${iterationId}`, 'cancel', {
          stepId: activeStep.id,
          iterationId,
        });
        toast.showToast(t('Generation cancelled'), 'info', 'feedback');
      } catch (err) {
        if (!isScenarioConflictError(err)) {
          toast.showToast(
            err instanceof Error ? err.message : t('Could not cancel generation'),
            'error',
            'feedback',
          );
        }
      }
    },
    [activeStep.id, mutate, t, toast],
  );

  const renderExportMenu = useCallback(() => null, []);

  const updateOutputMeta = useCallback((next: StepOutputToolbarState) => {
    setOutputMeta(prev =>
      prev.mounted === next.mounted && prev.status === next.status && prev.version === next.version
        ? prev
        : next,
    );
  }, []);

  const updateCapabilityMeta = useCallback((next: StepOutputToolbarState) => {
    setCapabilityMounted(prev => (prev === next.mounted ? prev : next.mounted));
  }, []);

  const renderIterations = useCallback(
    ({ renderOutput }: { renderOutput(iteration: StepIteration): ReactNode }) => (
      <StepIterationsBridge
        renderOutput={renderOutput}
        renderOutputRef={iterationsRenderOutputRef}
      />
    ),
    [],
  );

  const renderOutputPanel = useCallback(
    (content: ReactNode, meta?: StepOutputPanelMeta) => (
      <StepCardPopoverPortal
        host={outputHost}
        status={meta?.status}
        version={meta?.version}
        onMetaChange={updateOutputMeta}
      >
        {content}
      </StepCardPopoverPortal>
    ),
    [outputHost, updateOutputMeta],
  );

  const renderCapabilityBar = useCallback(
    (content: ReactNode) => (
      <StepCardPopoverPortal
        host={capabilityHost}
        onMetaChange={updateCapabilityMeta}
      >
        {content}
      </StepCardPopoverPortal>
    ),
    [capabilityHost, updateCapabilityMeta],
  );

  const stepApi = useMemo(
    () => ({ ensureRun, mutate, refresh, busy }),
    [busy, ensureRun, mutate, refresh],
  );

  const stepPool = useMemo(
    () => ({ items: poolItems, byId: poolById, requestPick, highlight }),
    [highlight, poolById, poolItems, requestPick],
  );

  const stepToast = useMemo(
    () => ({ showToast: toast.showToast }),
    [toast.showToast],
  );

  const stepNav = useMemo(
    () => ({
      openDesignProject: onOpenDesignProject,
      openMotionProject: onOpenMotionProject,
      openModelHub: onOpenModelHub,
      openBlackFriday: onOpenBlackFriday,
      openTemplateLibrary: onOpenTemplateLibrary,
      openStudioScene: onOpenStudioScene,
      openProviders: onOpenProviders,
      selectStep,
      openMcp: onOpenMcp,
    }),
    [
      onOpenBlackFriday,
      onOpenDesignProject,
      onOpenMcp,
      onOpenModelHub,
      onOpenMotionProject,
      onOpenProviders,
      onOpenStudioScene,
      onOpenTemplateLibrary,
      selectStep,
    ],
  );

  const stepProps: StepProps = {
    scenario,
    step: activeStep,
    state: activeStepState,
    run,
    active,
    api: stepApi,
    pool: stepPool,
    toast: stepToast,
    briefSaveRef,
    nav: stepNav,
    validateNextRef,
    renderExportMenu,
    renderIterations,
    renderOutputPanel,
    renderCapabilityBar,
  };

  useEffect(() => {
    setOutputPopoverOpen(false);
    setHistoryPopoverOpen(false);
    setCapabilityPopoverOpen(false);
  }, [activeStep.id]);

  const stepPendingJobs = useMemo(
    () => countStepPendingJobs(activeStepState),
    [activeStepState],
  );
  const stepVersionsCount = activeStepState.iterations.length;

  const prevStep = activeStepIndex > 0 ? scenario.steps[activeStepIndex - 1] : null;
  const nextStep =
    activeStepIndex < scenario.steps.length - 1 ? scenario.steps[activeStepIndex + 1] : null;
  const category = useMemo(
    () => scenarioCategories.find(item => item.id === scenario.category) ?? null,
    [scenario.category],
  );

  const handleOpenAssets = useCallback(() => {
    const isNarrow =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 1099px)').matches;
    if (isNarrow) togglePoolOpen();
    else togglePoolCollapsed();
  }, [togglePoolCollapsed, togglePoolOpen]);

  const loadingStateNode = (
    <div className="om-scenario-loading" role="status" aria-label={t('Loading workflow…')}>
      <Skeleton className="om-scenario-skeleton-title" />
      <Skeleton className="om-scenario-skeleton-card" />
      <Skeleton className="om-scenario-skeleton-card" />
    </div>
  );

  const errorStateNode = deferred ? (
    <div className="om-scenario-error-panel" role="status" data-deferred-p2="true">
      <RiRouteLine size={28} />
      <h2 className="om-subtitle">{t('Workflows are coming in Phase 2.')}</h2>
      <p className="om-muted">{t('Scenario workflows are scheduled for Phase 2 in OpenMotion Cloud.')}</p>
      <div className="om-scenario-error-actions">
        <Button variant="secondary" size="xs" onClick={onExplore}>
          {t('Explore')}
        </Button>
      </div>
    </div>
  ) : error ? (
    <div className="om-scenario-error-panel" role="alert">
      <RiErrorWarningLine size={28} />
      <h2 className="om-subtitle">{t('Could not load workflow')}</h2>
      <p className="om-muted">{error}</p>
      <div className="om-scenario-error-actions">
        <Button variant="primary" size="xs" onClick={reload}>
          {t('Retry')}
        </Button>
        <Button variant="secondary" size="xs" onClick={() => void handleNewRun()}>
          {t('New draft')}
        </Button>
      </div>
    </div>
  ) : null;

  const cardCoverSrc = scenarioCover(scenario.id);
  const workspaceProgress = useMemo(
    () => buildScenarioRunProgress(run, scenario),
    [run, scenario],
  );
  const syncedLifecycle =
    studioProgressOverride && run && studioProgressOverride.runId === run.id
      ? studioProgressOverride.lifecycle
      : workspaceProgress.lifecycle;
  const syncedHasActivity =
    studioProgressOverride && run && studioProgressOverride.runId === run.id
      ? studioProgressOverride.hasActivity
      : workspaceProgress.hasActivity;

  return (
    <PoolUploadScope sameWorkspace={runState.sameWorkspace}>
    <section
      ref={workspaceRef}
      className="om-scenario-workspace"
      style={
        {
          '--om-scenario-pool-width': `${effectivePoolWidth}px`,
          '--om-scenario-workbench-width': `${effectiveWorkbenchWidth}px`,
        } as CSSProperties
      }
      data-scenario-workspace={scenario.id}
      data-run-id={run?.id ?? runId ?? ''}
      data-step-id={activeStep.id}
      data-scenario-mode={activeMode}
      data-active={active ? 'true' : 'false'}
      aria-label={t(scenario.title)}
    >
      {activeMode !== 'studio' && (
        <ScenarioHeader
          scenario={scenario}
          run={run}
          runs={scenarioRuns}
          hasMoreRuns={hasMoreScenarioRuns}
          runsLoading={runsLoading}
          onLoadRuns={loadScenarioRuns}
          onSelectRun={handleSelectRun}
          onOpenRunHistory={() => setRunHistoryOpen(true)}
          onNewRun={() => void handleNewRun()}
          onRenameRun={handleRenameRun}
          onArchiveRun={handleArchiveRun}
          onExplore={onExplore}
          onOpenHub={onOpenHub}
          breadcrumb={breadcrumb}
          mode={activeMode}
          onModeChange={handleModeChange}
          poolOpen={poolOpen}
          poolCollapsed={poolCollapsed}
          poolCount={poolItems.length}
          onTogglePool={togglePoolOpen}
          onTogglePoolCollapsed={togglePoolCollapsed}
          onCopyAgentHandoff={() => void handleCopyAgentPrompt()}
          onExportBundle={() => void handleExportBundle()}
          onViewOutputs={handleViewOutputs}
          lifecycleStatus={syncedLifecycle}
          showViewOutputs={Boolean(run && (syncedHasActivity || workspaceProgress.counts.deliverableCount > 0))}
          onOpenDesignProject={onOpenDesignProject}
          onOpenMotionProject={onOpenMotionProject}
          exporting={exportingBundle}
          busy={busy}
        />
      )}

      {run && !(activeMode === 'studio' && scopedExportState && scopedExportState.status !== 'idle') && (
        <ScenarioDeliveryIssuesBanner
          run={run}
          scenario={scenario}
          exportReport={exportReport}
          onOpenStep={handleOpenStepInManual}
        />
      )}

      {scopedExportState?.status === 'ready' && (
        <FirstExportUpsellBar studioId={scenarioStudioId} pageName="creative_studio" />
      )}

      <div
        className="om-scenario-body"
        data-mode={activeMode}
        data-pool-collapsed={activeMode !== 'manual' ? 'true' : poolCollapsed ? 'true' : 'false'}
        data-resizing-pool={activeMode === 'manual' && (resizingPool || resizingWorkbench) ? 'true' : undefined}
      >
        {activeMode === 'studio' ? (
          (loading || Boolean(runId && run?.id !== runId && !errorStateNode)) ? (
            <div className="om-agent-mode-state">{loadingStateNode}</div>
          ) : errorStateNode ? (
            <div className="om-agent-mode-state">{errorStateNode}</div>
          ) : (
            <ScenarioStudioView
              key={scenario.id}
              scenario={scenario}
              designEntry={designEntry}
              run={run}
              api={stepApi}
              toast={stepToast}
              poolItems={poolItems}
              onAddPoolItems={handleAddPoolItems}
              onRemovePoolItem={handleRemovePoolItem}
              onRegisterFlush={flush => { studioFlushRef.current = flush; }}
              onOpenDesignProject={onOpenDesignProject}
              onOpenMotionProject={onOpenMotionProject}
              onCopyAgentPrompt={handleCopyAgentPrompt}
              onRunInSuperAgent={chrome?.openInSuperAgent ? handleRunInSuperAgent : undefined}
              onOpenAgentChat={chrome?.openSuperAgentChat}
              onExportBundle={handleExportBundle}
              onDownloadBundle={handleDownloadCurrentBundle}
              exportState={scopedExportState}
              exportingBundle={exportingBundle}
              agentUnavailableReason={agentUnavailableReason}
              onCreateProductDraft={brief => startNewRun({ brief })}
              onSwitchToManual={() => handleModeChange('manual')}
              onOpenStepInManual={handleOpenStepInManual}
              onRetryStep={handleRetryStep}
              outputsFocusSignal={outputsFocusSignal}
              onProgressSync={setStudioProgressOverride}
              runs={scenarioRuns}
              runsLoading={runsLoading}
              onLoadRuns={loadScenarioRuns}
              onSelectRun={handleSelectRun}
              onNewRun={() => void handleNewRun()}
              onOpenRunHistory={() => setRunHistoryOpen(true)}
              onOpenHub={onOpenHub}
              onOpenStudioScene={onOpenStudioScene}
              onOpenMcp={onOpenMcp}
            />
          )
        ) : activeMode === 'agent' ? (
          loading ? (
            <div className="om-agent-mode-state">{loadingStateNode}</div>
          ) : errorStateNode ? (
            <div className="om-agent-mode-state">{errorStateNode}</div>
          ) : (
            <ScenarioAgentModeView
              scenario={scenario}
              run={run}
              activeStep={activeStep}
              api={stepApi}
              briefSaveRef={briefSaveRef}
              integration={integration}
              toast={stepToast}
              poolItems={poolItems}
              highlightedIds={highlightedIds}
              onRefresh={handleRefresh}
              onAddPoolItems={handleAddPoolItems}
              onUpdatePoolItem={handleUpdatePoolItem}
              onRemovePoolItem={handleRemovePoolItem}
              onOpenDesignProject={onOpenDesignProject}
              onOpenMotionProject={onOpenMotionProject}
              onExportBundle={handleExportBundle}
              exportingBundle={exportingBundle}
              onCopySummaryJson={handleCopySummaryJson}
              onCopyAgentPrompt={handleCopyAgentPrompt}
              onOpenMcp={onOpenMcp}
              onOpenStep={handleOpenStepInManual}
              onSwitchToManual={() => handleModeChange('manual')}
            />
          )
        ) : (
          <>
        <ScenarioStage
          scenario={scenario}
          run={run}
          activeStep={activeStep}
          active={active}
          poolItems={poolItems}
          onSelectStep={selectStep}
          onOpenAssets={handleOpenAssets}
          onUseInStep={handleUseInCurrentStep}
          onOpenDesignProject={onOpenDesignProject}
          onOpenMotionProject={onOpenMotionProject}
        />

        <div
          className="om-scenario-workbench-resizer"
          role="separator"
          tabIndex={0}
          aria-label={t('Resize step panel')}
          aria-orientation="vertical"
          aria-valuemin={MIN_WORKBENCH_WIDTH}
          aria-valuemax={maxWorkbenchWidth}
          aria-valuenow={effectiveWorkbenchWidth}
          data-dragging={resizingWorkbench ? 'true' : undefined}
          onDoubleClick={() => commitWorkbenchWidth(DEFAULT_WORKBENCH_WIDTH)}
          onKeyDown={event => {
            if (event.key === 'ArrowLeft') {
              event.preventDefault();
              commitWorkbenchWidth(effectiveWorkbenchWidth + WORKBENCH_KEYBOARD_STEP);
            } else if (event.key === 'ArrowRight') {
              event.preventDefault();
              commitWorkbenchWidth(effectiveWorkbenchWidth - WORKBENCH_KEYBOARD_STEP);
            } else if (event.key === 'Home') {
              event.preventDefault();
              commitWorkbenchWidth(maxWorkbenchWidth);
            } else if (event.key === 'End') {
              event.preventDefault();
              commitWorkbenchWidth(MIN_WORKBENCH_WIDTH);
            }
          }}
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.preventDefault();
            workbenchDragRef.current = { x: event.clientX, width: effectiveWorkbenchWidth };
            latestWorkbenchDragWidthRef.current = effectiveWorkbenchWidth;
            setResizingWorkbench(true);
            try {
              event.currentTarget.setPointerCapture?.(event.pointerId);
            } catch {
              // Ignore if synthetic pointer events do not register an active pointer id.
            }
          }}
          onPointerMove={event => {
            const drag = workbenchDragRef.current;
            if (!drag) return;
            const next = clampWorkbenchWidth(drag.width + (drag.x - event.clientX), maxWorkbenchWidth);
            latestWorkbenchDragWidthRef.current = next;
            setWorkbenchWidth(next);
          }}
          onPointerUp={finishWorkbenchResize}
          onPointerCancel={finishWorkbenchResize}
          onLostPointerCapture={finishWorkbenchResize}
        />

        <main className="om-scenario-workbench" data-step-type={activeStep.type}>
          <div className="om-scenario-card-top">
            <header className="om-scenario-card-identity">
              <span
                className="om-scenario-workflow-badge"
                data-category={scenario.category}
                data-has-cover={cardCoverSrc && !cardCoverFailed ? 'true' : undefined}
                aria-hidden="true"
              >
                {cardCoverSrc && !cardCoverFailed ? (
                  <img
                    src={cardCoverSrc}
                    alt=""
                    draggable={false}
                    onError={() => setCardCoverFailed(true)}
                  />
                ) : (
                  <RemixIcon name={scenario.icon} size={19} />
                )}
              </span>
              <div className="om-scenario-card-identity-copy">
                <div className="om-scenario-card-identity-row">
                  <h1 className="om-scenario-card-workflow-title">{t(scenario.title)}</h1>
                  {category && (
                    <span
                      className="om-badge om-scenario-header-category"
                      data-category={scenario.category}
                    >
                      <RemixIcon name={category.icon} size={11} />
                      <span>{t(category.label)}</span>
                    </span>
                  )}
                </div>
                <p className="om-scenario-card-workflow-subtitle">{t(scenario.subtitle)}</p>
              </div>

              {!loading && !error && !deferred && (
                <div className="om-scenario-card-tools" role="toolbar" aria-label={t(activeStep.title)}>
                  <Popover
                    keepMounted
                    align="end"
                    open={outputPopoverOpen}
                    onOpenChange={setOutputPopoverOpen}
                    aria-label={t('Active result')}
                    tooltip={
                      outputMeta.version
                        ? t('Output · v{number}', { number: outputMeta.version })
                        : t('Active result')
                    }
                    className="om-scenario-card-popover om-scenario-output-popover"
                    trigger={
                      <Button
                        variant={outputPopoverOpen ? 'secondary' : 'ghost'}
                        size="xs"
                        type="button"
                        hidden={!outputMeta.mounted}
                        className="om-scenario-card-tool-btn size-ctl-sm"
                        data-card-tool="output"
                        data-tool-status={outputMeta.status}
                        aria-label={
                          outputMeta.version
                            ? t('Output · v{number}', { number: outputMeta.version })
                            : t('Active result')
                        }
                        aria-pressed={outputPopoverOpen}
                        icon={
                          <RemixIcon
                            name={
                              outputMeta.status === 'running'
                                ? 'loader-4-line'
                                : outputMeta.status === 'failed'
                                  ? 'error-warning-line'
                                  : 'sparkling-line'
                            }
                            size={15}
                            className={outputMeta.status === 'running' ? 'om-scenario-spin' : undefined}
                          />
                        }
                      />
                    }
                  >
                    <div ref={setOutputHost} className="om-scenario-card-popover-body" />
                  </Popover>

                  <Popover
                    align="end"
                    open={historyPopoverOpen}
                    onOpenChange={setHistoryPopoverOpen}
                    aria-label={t('Version history')}
                    tooltip={
                      stepVersionsCount > 0
                        ? `${t('Version history')} (${stepVersionsCount})`
                        : t('Version history')
                    }
                    className="om-scenario-card-popover om-scenario-history-popover"
                    trigger={
                      stepVersionsCount > 0 ? (
                        <Button
                          variant={historyPopoverOpen ? 'secondary' : 'ghost'}
                          size="xs"
                          type="button"
                          className="om-scenario-card-tool-btn om-scenario-card-tool-btn--count"
                          data-card-tool="history"
                          aria-label={t('Version history')}
                          aria-pressed={historyPopoverOpen}
                          icon={<RiHistoryLine size={14} />}
                        >
                          <span className="om-scenario-card-tool-count">
                            {stepVersionsCount > 99 ? '99+' : stepVersionsCount}
                          </span>
                        </Button>
                      ) : (
                        <Button
                          variant={historyPopoverOpen ? 'secondary' : 'ghost'}
                          size="xs"
                          type="button"
                          className="om-scenario-card-tool-btn size-ctl-sm"
                          data-card-tool="history"
                          aria-label={t('Version history')}
                          aria-pressed={historyPopoverOpen}
                          icon={<RiHistoryLine size={15} />}
                        />
                      )
                    }
                  >
                    <div className="om-scenario-card-popover-body">
                      {stepVersionsCount > 0 ? (
                        <IterationHistory
                          embedded
                          step={activeStep}
                          state={activeStepState}
                          briefFields={activeStep.type === 'brief' ? scenario.briefFields : undefined}
                          renderOutput={iteration =>
                            iterationsRenderOutputRef.current?.(iteration) ?? null
                          }
                          onPromote={handlePromoteIteration}
                          onUseSettings={handleUseIterationSettings}
                          onSaveNote={handleSaveIterationNote}
                          onRetry={handleRetryIteration}
                          onCancel={handleCancelIteration}
                          busy={busy}
                        />
                      ) : (
                        <div className="om-scenario-card-popover-empty">
                          <RiHistoryLine size={18} />
                          <strong>{t('Version history')}</strong>
                          <p className="om-muted">{t('No outputs')}</p>
                        </div>
                      )}
                    </div>
                  </Popover>

                  <Popover
                    keepMounted
                    align="end"
                    open={capabilityPopoverOpen}
                    onOpenChange={setCapabilityPopoverOpen}
                    aria-label={t('Agent tools')}
                    tooltip={t('Agent tools')}
                    className="om-scenario-card-popover om-scenario-capability-popover"
                    trigger={
                      <Button
                        variant={capabilityPopoverOpen ? 'secondary' : 'ghost'}
                        size="xs"
                        type="button"
                        hidden={!capabilityMounted}
                        className="om-scenario-card-tool-btn size-ctl-sm"
                        data-card-tool="agent"
                        data-tool-status={stepPendingJobs > 0 ? 'running' : undefined}
                        aria-label={t('Agent tools')}
                        aria-pressed={capabilityPopoverOpen}
                        icon={<RiRobotLine size={15} />}
                      />
                    }
                  >
                    <div ref={setCapabilityHost} className="om-scenario-card-popover-body" />
                  </Popover>
                </div>
              )}
            </header>

            <ScenarioStepper
              scenario={scenario}
              run={run}
              activeStepId={activeStep.id}
              onSelectStep={selectStep}
            />
          </div>

          <div className="om-scenario-step-scroll">
            {loading ? (
              loadingStateNode
            ) : errorStateNode ? (
              errorStateNode
            ) : (
              <div key={activeStep.id} className="om-scenario-step-frame" data-step-frame={activeStep.id}>
                <header className="om-scenario-step-header">
                  <div className="om-scenario-step-header-row">
                    <div className="om-scenario-step-title-line">
                      <span
                        className="om-scenario-step-badge-icon"
                        data-step-type={activeStep.type}
                        aria-hidden="true"
                      >
                        <RemixIcon name={activeStep.icon} size={15} />
                      </span>
                      <h2 className="om-scenario-step-title">{t(activeStep.title)}</h2>
                      {activeStep.optional && (
                        <span className="om-badge">{t('Optional')}</span>
                      )}
                    </div>
                  </div>
                  <p className="om-scenario-step-hint">{t(activeStep.hint)}</p>
                </header>

                <div className="om-scenario-step-content">
                  <StepRouter {...stepProps} />
                </div>
              </div>
            )}
          </div>

          {!loading && !error && !deferred && (
            <div className="om-scenario-card-footer">
              <div className="om-scenario-card-meta">
                <div className="om-scenario-card-meta-group">
                  <span className="om-scenario-card-meta-item">
                    <RiTimeLine size={14} />
                    <span>
                      {t('Step {current} / {total}', {
                        current: activeStepIndex + 1,
                        total: scenario.steps.length,
                      })}
                    </span>
                  </span>
                  {category && (
                    <>
                      <span className="om-scenario-card-meta-dot" aria-hidden="true">·</span>
                      <span className="om-scenario-card-meta-item">
                        <RemixIcon name={category.icon} size={14} />
                        <span>{t(category.label)}</span>
                      </span>
                    </>
                  )}
                </div>
                <Button
                  variant="plain"
                  type="button"
                  className="om-scenario-card-meta-item om-scenario-card-meta-btn"
                  onClick={handleOpenAssets}
                >
                  <RiStackLine size={14} />
                  <span>{t('Assets ({count})', { count: poolItems.length })}</span>
                </Button>
              </div>

              <footer className="om-scenario-step-footer">
                {prevStep && (
                  <Button
                    variant="secondary"
                    size="sm"
                    type="button"
                    className="om-scenario-prev-cta"
                    aria-label={t('Previous: {step}', { step: t(prevStep.title) })}
                    title={t('Previous: {step}', { step: t(prevStep.title) })}
                    icon={<RiArrowLeftLine size={16} />}
                    onClick={() => selectStep(prevStep.id)}
                  />
                )}
                {nextStep ? (
                  <Button
                    variant="primary"
                    size="md"
                    type="button"
                    className="om-scenario-primary-cta"
                    icon={<RemixIcon name={nextStep.icon} size={15} />}
                    onClick={() => {
                      if (validateNextRef.current?.() !== false) void selectStep(nextStep.id);
                    }}
                  >
                    <span>{t('Next: {step}', { step: t(nextStep.title) })}</span>
                    <RiArrowRightLine size={15} />
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    size="md"
                    type="button"
                    className="om-scenario-primary-cta"
                    loading={exportingBundle}
                    icon={<RiDownload2Line size={15} />}
                    onClick={() => void handleExportBundle()}
                  >
                    {t('Export all')}
                  </Button>
                )}
              </footer>
            </div>
          )}
        </main>

        <div
          className="om-scenario-pool-resizer"
          role="separator"
          tabIndex={0}
          aria-label={t('Resize assets panel')}
          aria-orientation="vertical"
          aria-valuemin={MIN_POOL_WIDTH}
          aria-valuemax={maxPoolWidth}
          aria-valuenow={effectivePoolWidth}
          data-dragging={resizingPool ? 'true' : undefined}
          hidden={poolCollapsed}
          onDoubleClick={() => commitPoolWidth(DEFAULT_POOL_WIDTH)}
          onKeyDown={event => {
            if (event.key === 'ArrowLeft') {
              event.preventDefault();
              commitPoolWidth(effectivePoolWidth + POOL_KEYBOARD_STEP);
            } else if (event.key === 'ArrowRight') {
              event.preventDefault();
              commitPoolWidth(effectivePoolWidth - POOL_KEYBOARD_STEP);
            } else if (event.key === 'Home') {
              event.preventDefault();
              commitPoolWidth(maxPoolWidth);
            } else if (event.key === 'End') {
              event.preventDefault();
              commitPoolWidth(MIN_POOL_WIDTH);
            }
          }}
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.preventDefault();
            poolDragRef.current = { x: event.clientX, width: effectivePoolWidth };
            latestDragWidthRef.current = effectivePoolWidth;
            setResizingPool(true);
            try {
              event.currentTarget.setPointerCapture?.(event.pointerId);
            } catch {
              // Ignore if synthetic pointer events do not register an active pointer id.
            }
          }}
          onPointerMove={event => {
            const drag = poolDragRef.current;
            if (!drag) return;
            const next = clampPoolWidth(drag.width + (drag.x - event.clientX), maxPoolWidth);
            latestDragWidthRef.current = next;
            setPoolWidth(next);
          }}
          onPointerUp={finishPoolResize}
          onPointerCancel={finishPoolResize}
          onLostPointerCapture={finishPoolResize}
        />

        <AssetPoolPanel
          scenario={scenario}
          run={run}
          currentStep={activeStep}
          items={poolItems}
          highlightedIds={highlightedIds}
          open={poolOpen}
          onOpenChange={handlePoolOpenChange}
          collapsed={poolCollapsed}
          onToggleCollapsed={togglePoolCollapsed}
          onRefresh={handleRefresh}
          pickRequest={pickRequest}
          onConfirmPick={finishPick}
          onCancelPick={handleCancelPick}
          onAddItems={handleAddPoolItems}
          onUpdateItem={handleUpdatePoolItem}
          onRemoveItem={handleRemovePoolItem}
          onUseInCurrentStep={handleUseInCurrentStep}
          onOpenDesignProject={onOpenDesignProject}
          onOpenMotionProject={onOpenMotionProject}
          onExportBundle={handleExportBundle}
          exportingBundle={exportingBundle}
          onCopySummaryJson={handleCopySummaryJson}
          toast={stepToast}
        />
          </>
        )}
      </div>

      <ScenarioRunHistoryDialog
        key={workspaceEpoch}
        scenario={scenario}
        open={runHistoryOpen}
        onOpenChange={setRunHistoryOpen}
        activeRunId={run?.id ?? runId ?? null}
        onSelectRun={handleSelectRun}
        onNewRun={handleNewRun}
        onHistoryMutated={loadScenarioRuns}
        onActiveRunChanged={(action, _updatedRunId, nextFallbackId) => {
          if (action === 'renamed') {
            void refresh();
          } else if (action === 'archived') {
            setRunHistoryOpen(false);
            if (nextFallbackId) {
              onRoute({ run: nextFallbackId, step: null }, false);
            } else {
              onOpenHub();
            }
          }
        }}
        toast={stepToast}
      />

      <StudioToastViewport {...toast} />
    </section>
    </PoolUploadScope>
  );
}
