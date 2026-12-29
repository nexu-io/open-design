import { getInteractiveShareCopy } from '@/i18n/interactive-share';
import { getInteractiveStudioCopy } from '@/i18n/interactive-studio';
import { isCloud } from '@/api/cloud';
import { useI18n } from '@/store/useI18n';
import { use, useEffect, useEffectEvent, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { Badge } from 'open-design-ui/badge';
import { Divider } from 'open-design-ui/divider';
import {
  Dropdown, DropdownContent, DropdownGroup, DropdownGroupLabel, DropdownItem,
  DropdownSeparator, DropdownSub, DropdownSubTrigger, DropdownTrigger,
} from 'open-design-ui/dropdown';
import RiAddLine from 'open-design-ui/icons/add-line';
import RiArrowDownSLine from 'open-design-ui/icons/arrow-down-s-line';
import RiArrowLeftSLine from 'open-design-ui/icons/arrow-left-s-line';
import RiAspectRatioLine from 'open-design-ui/icons/aspect-ratio-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiClapperboardLine from 'open-design-ui/icons/clapperboard-line';
import RiDownloadLine from 'open-design-ui/icons/download-line';
import RiFileTextLine from 'open-design-ui/icons/file-text-line';
import RiFilmLine from 'open-design-ui/icons/film-line';
import RiHomeLine from 'open-design-ui/icons/home-line';
import RiImageAddLine from 'open-design-ui/icons/image-add-line';
import RiLayoutGridLine from 'open-design-ui/icons/layout-grid-line';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiMoreLine from 'open-design-ui/icons/more-line';
import RiPencilLine from 'open-design-ui/icons/pencil-line';
import RiSaveLine from 'open-design-ui/icons/save-line';
import RiShareForwardLine from 'open-design-ui/icons/share-forward-line';
import RiSparklingLine from 'open-design-ui/icons/sparkling-line';
import RiUploadLine from 'open-design-ui/icons/upload-line';
import RiVideoAddLine from 'open-design-ui/icons/video-add-line';
import { getStoryNodeProductionStage } from '@shared/interactive-engine';
import { getLocalizedInteractiveTemplates, localizeInteractiveTemplateMeta } from '@shared/interactive-templates';
import { validateInteractiveStory } from '@shared/interactive-validator';
import type { InteractiveShareStatusResponse } from '@shared/interactive-share';
import type {
  InteractiveExportOptions, InteractiveStoryDocument, InteractiveStorySummary, InteractiveTemplateMeta,
  MediaSwapReport, PlaySessionState, SimulationResult, StoryNodeGenerateRequest, StoryVariableMap, ValidationReport,
} from '@shared/interactive-types';
import { normalizeTrackingTemplateId } from '@shared/tracking-config';
import { api } from '@/api/client';
import { interactiveApi, InteractiveExportBlockedError } from '@/api/interactive';
import { getTranslations } from '@/i18n';
import { PortalContainer } from '@/productRoot';
import { buildWorkspacePath } from '@/router/paths';
import { rememberCanvasBase } from '@/store/canvasBase';
import { canvasKey, useAppStore } from '@/store/useAppStore';
import { isStudioPaneEmbed } from '@/utils/studioEmbed';
import { trackUiClick } from '@/tracking/tracert';
import {
  runCloudInteractiveBatchGeneration,
  runCloudInteractiveNodeGeneration,
  type CloudInteractiveGenerateDeps,
} from './cloudInteractiveGenerate';
import { InteractivePlayer, type InteractivePlayerHandle } from './InteractivePlayer';
import { InteractiveDebuggerPanel } from './InteractiveDebuggerPanel';
import { ExportIssuesDialog, InteractiveShareModal } from './InteractiveShareModal';
import { ScriptImport } from './InteractiveHubView';
import { StoryGraphCanvas } from './StoryGraphCanvas';
import { StoryNodeInspector } from './StoryNodeInspector';
import { StoryVariablesAndDiagnostics } from './StoryVariablesAndDiagnostics';
import { LazyStyle } from '../common/LazyStyle';
import interactiveCss from './interactive.css?inline';

export interface InteractiveStudioViewProps {
  projectId: string;
  canvasId?: string;
  initialStoryId?: string;
}

type Mode = 'edit' | 'split' | 'play';
type Story = InteractiveStoryDocument;
type Format = InteractiveExportOptions['format'];
const stack: CSSProperties = { display: 'grid', gap: 'var(--od-space-12)', alignContent: 'start' };
const scroll: CSSProperties = { minHeight: 0, minWidth: 0, overflow: 'auto' };

export function InteractiveStudioView(props: InteractiveStudioViewProps) {
  const [params] = useSearchParams();
  const storyId = params.get('story') || props.initialStoryId;
  return <Studio key={`${props.projectId}:${storyId ?? ''}`} {...props} initialStoryId={storyId} />;
}

function Studio({ projectId, canvasId, initialStoryId }: InteractiveStudioViewProps) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { studio, locale, isZh: zh } = getInteractiveStudioCopy(useAppStore(state => state.locale));
  const shareCopy = getInteractiveShareCopy(locale);
  const activeCanvasId = useAppStore(state => state.activeCanvasId);
  const paneEmbed = isStudioPaneEmbed();
  const standalone = useAppStore(state => state.standalone) && !isCloud();
  const { cloud } = useI18n();
  const [release, setRelease] = useState('');
  const projectAssets = useAppStore(state => state.projectAssets[projectId]);
  const refreshProjectAssets = useAppStore(state => state.refreshProjectAssets);
  const openCanvas = useAppStore(state => state.openCanvas);
  const selectCanvasNode = useAppStore(state => state.selectNode);
  const requestFocusNode = useAppStore(state => state.requestFocusNode);
  const pushToast = useAppStore(state => state.pushToast);
  const setViewMode = useAppStore(state => state.setViewMode);
  const saves = useAppStore(state => state.canvasSaves);
  const portalContainer = use(PortalContainer);
  const canvas = canvasId || activeCanvasId || undefined;
  const [stories, setStories] = useState<InteractiveStorySummary[]>([]);
  const [templates, setTemplates] = useState<InteractiveTemplateMeta[]>(() => getLocalizedInteractiveTemplates(locale));
  const [story, setStory] = useState<Story | null>(null);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const interactiveSyncSeq = useAppStore(state => state.interactiveSyncSeq);
  const lastSync = useRef(interactiveSyncSeq);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const manifestFile = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState<'saved' | 'pending' | 'failed'>('saved');
  const queryMode = params.get('mode');
  const [mode, setMode] = useState<Mode>(queryMode === 'play' ? 'play' : queryMode === 'split' ? 'split' : 'edit');
  const [selected, selectNode] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<'basic' | 'media'>('basic');
  const [productionOpen, setProductionOpen] = useState(0);
  const [generatingNodeId, setGeneratingNodeId] = useState<string | null>(null);
  const [batchTarget, setBatchTarget] = useState<'image' | 'video'>();
  const [debug, setDebug] = useState<{ start?: string; variables?: StoryVariableMap; key: number }>({ key: 0 });
  const [session, setSession] = useState<PlaySessionState | null>(null);
  const player = useRef<InteractivePlayerHandle>(null);
  const [swap, setSwap] = useState<MediaSwapReport | null>(null);
  const [simulation, setSimulation] = useState<SimulationResult | null>(null);
  const [simulating, setSimulating] = useState(false);
  const [blocked, setBlocked] = useState<{ format: Format; report: ValidationReport }>();
  const [showScript, setShowScript] = useState(false);
  const [showIssues, setShowIssues] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [shareStatus, setShareStatus] = useState<InteractiveShareStatusResponse | null>(null);
  const latest = useRef<Story | null>(null);
  const mounted = useRef(true);
  const generationAbort = useRef<AbortController | null>(null);
  const validation = useMemo(() => story && validateInteractiveStory(story, { strictMedia: true }), [story]);
  const featured = templates.find(item => item.featured) ?? templates[0];
  const saveKey = `interactive:${projectId}:${story?.id}`;
  const stages = story?.nodes.map(getStoryNodeProductionStage) ?? [];
  const storyboardCount = stages.filter(stage => stage !== 'draft').length;
  const videoCount = stages.filter(stage => stage === 'video').length;
  const node = story?.nodes.find(item => item.id === selected) ?? null;

  useEffect(() => {
    if (lastSync.current === interactiveSyncSeq) return;
    lastSync.current = interactiveSyncSeq;
    if (!isCloud() && saving === 'saved' && !saves.hasUnsavedChanges(saveKey)) setReload(current => current + 1);
  }, [interactiveSyncSeq, saveKey, saves, saving]);

  // Reading the latest locale and selection must not restart the story request.
  const checkSaved = useEffectEvent((key: string) => {
    if (saves.hasUnsavedChanges(key)) throw new Error(studio.unsavedEdits);
  });
  const selectStartNode = useEffectEvent((id: string) => setSelected(id));

  useEffect(() => {
    let cancelled = false;
    interactiveApi.listTemplates({ locale }).then(result => {
      if (!cancelled && result.templates.length > 0) setTemplates(result.templates);
    }).catch(() => {
      // fail-open: keep bundled built-in interactive templates if catalog fetch fails.
      return undefined;
    });
    return () => { cancelled = true; };
  }, [locale]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    async function load() {
      const result = await interactiveApi.listProjectStories(projectId);
      if (cancelled) return;
      setStories(result.stories);
      const id = initialStoryId ?? result.stories[0]?.id;
      if (!id) return;
      const key = `interactive:${projectId}:${id}`;
      await saves.flush(key);
      if (cancelled) return;
      checkSaved(key);
      const response = await interactiveApi.getStory(projectId, id);
      if (cancelled) return;
      checkSaved(key);
      latest.current = response.story;
      setStory(response.story);
      selectStartNode(response.story.startNodeId);
    }
    void load().catch(error => {
      if (!cancelled) setLoadError(String(error));
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [projectId, initialStoryId, reload, saves]);

  useEffect(() => {
    const targetMode: Mode = queryMode === 'play' ? 'play' : queryMode === 'split' ? 'split' : 'edit';
    setMode(current => (current === targetMode ? current : targetMode));
  }, [queryMode]);

  useEffect(() => {
    if (!paneEmbed || typeof window === 'undefined' || window.self === window.top) return;
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window.parent) return;
      const data = event.data as { type?: unknown; projectId?: unknown; storyId?: unknown } | null;
      if (!data || data.type !== 'opentv:refresh-interactive') return;
      if (typeof data.projectId === 'string' && data.projectId.trim() && data.projectId.trim() !== projectId) return;
      const targetStoryId = typeof data.storyId === 'string' && data.storyId.trim() ? data.storyId.trim() : undefined;
      const currentStoryId = latest.current?.id ?? initialStoryId;
      if (targetStoryId && currentStoryId && targetStoryId !== currentStoryId) return;
      setReload(current => current + 1);
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [paneEmbed, projectId, initialStoryId]);

  useEffect(() => {
    void refreshProjectAssets(projectId);
  }, [projectId, refreshProjectAssets]);

  useEffect(() => {
    if (!isCloud()) return;
    const state = useAppStore.getState();
    if (state.models.length === 0) {
      void state.refreshModels();
    }
  }, []);

  useEffect(() => {
    if (!standalone || !story?.id) { setShareStatus(null); return; }
    let cancelled = false;
    interactiveApi.getShareStatus(projectId, story.id).then(res => {
      if (!cancelled) setShareStatus(res);
    }).catch(() => {
      // fail-open: passive share status badge is optional on studio open.
      if (!cancelled) setShareStatus(null);
    });
    return () => { cancelled = true; };
  }, [projectId, story?.id, standalone]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generationAbort.current?.abort();
      generationAbort.current = null;
      if (latest.current) {
        void saves.flush(`interactive:${projectId}:${latest.current.id}`);
      }
    };
  }, [projectId, saves]);

  function setSelected(id: string | null) {
    selectNode(id);
    if (id !== selected) setInspectorTab('basic');
  }
  function openNodeProduction(nodeId: string) {
    selectNode(nodeId);
    setInspectorTab('media');
    // Reopen production even after manually switching tabs on the same scene.
    setProductionOpen(previous => previous + 1);
    if (mode !== 'edit') switchMode('edit');
  }
  function apply(next: Story) {
    latest.current = next;
    setStory(next);
    setSimulation(null);
    setSwap(null);
  }
  function edit(next: Story) {
    if (busy) return;
    apply(next);
    setShareStatus(previous => (previous?.active?.status === 'published' ? { ...previous, freshness: 'outdated' } : previous));
    setSaving('pending');
    const key = `interactive:${projectId}:${next.id}`;
    saves.enqueue(key, async () => {
      try {
        const result = await interactiveApi.saveStory(projectId, next.id, next);
        if (latest.current !== next) return;
        latest.current = result.story;
        setStory(result.story);
        setSaving('saved');
      } catch (error) {
        if (latest.current === next) {
          setSaving('failed');
          pushToast(studio.saveFailed, 'error');
        }
        throw error;
      }
    });
  }
  async function run(operation: () => Promise<void> | void) {
    if (busy) return;
    if (saving === 'failed' && story) edit(story);
    setBusy(true);
    try {
      await saves.flush(saveKey);
      if (saves.hasUnsavedChanges(saveKey)) return;
      await operation();
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (!mounted.current) return;
      pushToast(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  function open(id: string) {
    const next = new URLSearchParams(params);
    next.set('story', id);
    next.delete('mode');
    setParams(next);
  }
  function importManifest(file: File) {
    void run(async () => {
      const text = await file.text();
      let manifest: unknown;
      try {
        manifest = JSON.parse(text);
      } catch {
        throw new Error(studio.invalidFile);
      }
      const result = await interactiveApi.importInteractiveManifest(projectId, { manifest });
      open(result.story.id);
    });
  }
  function renderVideos(nodeId?: string) {
    return run(async () => {
      if (!story) return;
      setRendering(true);
      try {
        const result = nodeId
          ? await interactiveApi.renderInteractiveVideos(projectId, story.id, { nodeIds: [nodeId] })
          : await interactiveApi.renderInteractiveVideos(projectId, story.id);
        apply(result.story);
        void refreshProjectAssets(projectId);
        const rendered = result.renderedNodeIds.length;
        const skipped = result.skippedNodeIds.length;
        pushToast(studio.rendered(rendered, skipped), 'success');
      } finally {
        setRendering(false);
      }
    });
  }
  function buildCloudGenerateDeps(signal: AbortSignal): CloudInteractiveGenerateDeps {
    return {
      locale,
      copy: getTranslations(locale).cloud,
      signal,
      getModels: () => useAppStore.getState().models,
      refreshModels: () => useAppStore.getState().refreshModels(),
      linkNodeToCanvas: interactiveApi.linkNodeToCanvas,
      syncNodeFromCanvas: interactiveApi.syncNodeFromCanvas,
      getCanvas: api.getCanvas,
      rememberCanvasBase,
      saveCanvas: api.saveCanvas,
      quoteBatch: api.quoteBatch,
      listJobs: api.listJobs,
      requestConfirmation: (message) => useAppStore.getState().requestConfirmation(message),
      pushToast,
      onStoryUpdated: (updated) => {
        if (!mounted.current) return;
        apply(updated);
      },
      onCanvasSaved: (savedCanvas) => {
        const key = canvasKey(projectId, savedCanvas.id);
        const state = useAppStore.getState();
        if (
          state.activeProjectId === projectId &&
          state.activeCanvasId === savedCanvas.id &&
          state.canvases[key] &&
          !saves.hasUnsavedChanges(key)
        ) {
          void openCanvas(projectId, savedCanvas.id, { preserveViewMode: true });
        }
      },
      onJobsUpdated: (pid) => {
        void useAppStore.getState().refreshProjectJobs(pid);
      },
    };
  }
  async function flushLinkedCanvasEdits() {
    if (!canvas) return;
    const key = canvasKey(projectId, canvas);
    await saves.flush(key);
    if (saves.hasUnsavedChanges(key)) throw new Error(studio.saveCanvas);
  }
  function generateNodeMedia(req: StoryNodeGenerateRequest) {
    return run(async () => {
      const currentStory = latest.current ?? story;
      if (!currentStory) return;
      trackUiClick('interactive', 'generate_media', { work_id: projectId, option_value: req.target, trigger: 'inspector' });
      const controller = new AbortController();
      generationAbort.current = controller;
      setGeneratingNodeId(req.nodeId);
      try {
        if (isCloud()) {
          await flushLinkedCanvasEdits();
          const result = await runCloudInteractiveNodeGeneration(
            buildCloudGenerateDeps(controller.signal),
            { projectId, story: currentStory, request: req, canvasId: canvas },
          );
          if (!mounted.current || controller.signal.aborted || result.cancelled) return;
          apply(result.story);
          if (result.report) setSwap(result.report);
          void refreshProjectAssets(projectId);
          if (result.failedMessage) {
            pushToast(result.failedMessage, 'error');
            return;
          }
          const output = req.target === 'image' ? studio.frame : studio.video;
          const note = result.usedParentLastFrame ? studio.continued : '';
          pushToast(studio.generated(output, note), 'success');
          return;
        }
        const result = await interactiveApi.generateNodeMedia(projectId, currentStory.id, req, controller.signal);
        if (!mounted.current || controller.signal.aborted) return;
        apply(result.story);
        setSwap(result.report);
        void refreshProjectAssets(projectId);
        const output = req.target === 'image' ? studio.frame : studio.video;
        const note = result.usedParentLastFrame ? studio.continued : '';
        pushToast(studio.generated(output, note), 'success');
      } finally {
        if (generationAbort.current === controller) generationAbort.current = null;
        if (mounted.current) setGeneratingNodeId(null);
      }
    });
  }
  function batchGenerate(target: 'image' | 'video') {
    return run(async () => {
      const currentStory = latest.current ?? story;
      if (!currentStory) return;
      trackUiClick('interactive', 'generate_media', { work_id: projectId, option_value: target, trigger: 'batch' });
      const controller = new AbortController();
      generationAbort.current = controller;
      setBatchTarget(target);
      try {
        if (isCloud()) {
          await flushLinkedCanvasEdits();
          const result = await runCloudInteractiveBatchGeneration(
            buildCloudGenerateDeps(controller.signal),
            {
              projectId,
              story: currentStory,
              request: { target, onlyMissing: true, inheritParentLastFrame: true, useCastReferences: true },
              canvasId: canvas,
            },
          );
          if (!mounted.current || controller.signal.aborted || result.cancelled) return;
          apply(result.story);
          void refreshProjectAssets(projectId);
          const generated = result.generatedNodeIds.length;
          const skipped = result.skippedNodeIds.length;
          const failed = result.failedNodes.length;
          pushToast(studio.batchResult(generated, skipped, failed), failed ? 'warning' : 'success');
          return;
        }
        const result = await interactiveApi.batchGenerateMedia(projectId, currentStory.id, {
          target, onlyMissing: true, inheritParentLastFrame: true, useCastReferences: true,
        }, controller.signal);
        if (!mounted.current || controller.signal.aborted) return;
        apply(result.story);
        void refreshProjectAssets(projectId);
        const generated = result.generatedNodeIds.length;
        const skipped = result.skippedNodeIds.length;
        const failed = result.failedNodes.length;
        pushToast(studio.batchResult(generated, skipped, failed), failed ? 'warning' : 'success');
      } finally {
        if (generationAbort.current === controller) generationAbort.current = null;
        if (mounted.current) setBatchTarget(undefined);
      }
    });
  }
  function linkNodeToCanvas(nodeId: string, nodeType: 'image' | 'video' = 'video') {
    return run(async () => {
      if (!story) return;
      trackUiClick('interactive', 'canvas_sync', { work_id: projectId, option_value: 'link' });
      if (canvas) {
        const key = canvasKey(projectId, canvas);
        await saves.flush(key);
        if (saves.hasUnsavedChanges(key)) throw new Error(studio.saveCanvas);
      }
      const result = await interactiveApi.linkNodeToCanvas(projectId, story.id, { nodeId, canvasId: canvas, nodeType });
      if (!mounted.current) return;
      apply(result.story);
      if (paneEmbed) {
        pushToast(studio.saved, 'success');
        return;
      }
      // Switching views alone keeps the old canvas in memory.
      const opened = await openCanvas(projectId, result.canvasId, { preserveViewMode: true });
      if (!opened.ok) return;
      selectCanvasNode(result.canvasNodeId);
      requestFocusNode(result.canvasNodeId);
      setViewMode('canvas');
      void navigate(buildWorkspacePath(projectId, 'canvas', result.canvasId));
    });
  }
  function syncNodeFromCanvas(nodeId: string) {
    return run(async () => {
      if (!story) return;
      trackUiClick('interactive', 'canvas_sync', { work_id: projectId, option_value: 'sync' });
      const result = await interactiveApi.syncNodeFromCanvas(projectId, story.id, { nodeId });
      apply(result.story);
      if (result.report) setSwap(result.report);
      if (result.synced) void refreshProjectAssets(projectId);
      pushToast(result.synced ? studio.synced
        : studio.noNewOutput, result.synced ? 'success' : 'info');
    });
  }
  function create(input: Parameters<typeof interactiveApi.createStory>[1] | { mode: 'canvas' }) {
    if (input.mode === 'canvas') {
      trackUiClick('interactive', 'import_canvas', { work_id: projectId, trigger: 'studio' });
    } else {
      const trackedTemplateId = input.templateId ? normalizeTrackingTemplateId(input.templateId, true) : undefined;
      trackUiClick('interactive', 'create_story', {
        work_id: projectId,
        option_value: input.mode,
        ...(trackedTemplateId ? { template_id: trackedTemplateId } : {}),
        trigger: 'studio',
      });
    }
    void run(async () => {
      const response = input.mode === 'canvas'
        ? await interactiveApi.importFromCanvas(projectId, { canvasId: canvas })
        : await interactiveApi.createStory(projectId, { ...input, sourceCanvasId: canvas });
      open(response.story.id);
    });
  }
  function syncModeParam(next: Mode) {
    const updated = new URLSearchParams(params);
    if (next === 'edit') updated.delete('mode');
    else updated.set('mode', next);
    setParams(updated, { replace: true });
  }
  function launch(start?: string, variables?: StoryVariableMap) {
    setSession(null);
    setDebug(previous => ({ start, variables, key: previous.key + 1 }));
    setMode('split');
    syncModeParam('split');
  }
  function switchMode(next: Mode) {
    trackUiClick('interactive', 'switch_mode', { work_id: projectId, option_value: next });
    setShowScript(false);
    setShowIssues(false);
    if (next === 'split') launch();
    else {
      setMode(next);
      syncModeParam(next);
    }
  }
  function focusIssue(id?: string) {
    setBlocked(undefined);
    setMode('edit');
    syncModeParam('edit');
    if (id) setSelected(id);
    setShowIssues(!id);
  }
  function exportFilm(format: Format, allowPlaceholders = false) {
    if (!story) return;
    trackUiClick('interactive', 'export_story', { work_id: projectId, option_value: format });
    setBlocked(undefined);
    void run(async () => {
      try {
        const result = await interactiveApi.exportStory(projectId, story.id, { format, allowPlaceholders });
        const url = URL.createObjectURL(result.blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = result.filename;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (error) {
        if (!(error instanceof InteractiveExportBlockedError)) throw error;
        setBlocked({ format, report: error.validation });
      }
    });
  }
  function duplicate(id: string) {
    const original = story?.nodes.find(item => item.id === id);
    if (!original || !story) return;
    const copy = structuredClone(original);
    copy.id = crypto.randomUUID();
    copy.title += studio.copySuffix;
    let index = 1;
    do { copy.code = `${original.code}-${index++}`; } while (story.nodes.some(item => item.code === copy.code));
    do { copy.position.y += 300; } while (story.nodes.some(item =>
      Math.abs(item.position.x - copy.position.x) < 240 && Math.abs(item.position.y - copy.position.y) < 230));
    if (copy.ending) copy.ending.id = crypto.randomUUID();
    for (const choice of copy.choices) {
      const next = crypto.randomUUID();
      if (copy.choiceTrigger?.timeoutChoiceId === choice.id) copy.choiceTrigger.timeoutChoiceId = next;
      const zone = copy.branchInteraction?.zones?.find(item => item.choiceId === choice.id);
      if (zone) zone.choiceId = next;
      choice.id = next;
    }
    for (const event of copy.events) {
      event.id = crypto.randomUUID();
      if (event.branches) {
        for (const branch of event.branches) branch.id = crypto.randomUUID();
      }
    }
    if (copy.subtitles) {
      for (const line of copy.subtitles) line.id = crypto.randomUUID();
    }
    edit({ ...story, nodes: [...story.nodes, copy] });
    setSelected(copy.id);
  }
  function remove(id: string) {
    if (!story || !window.confirm(studio.confirmDelete)) return;
    const nodes = story.nodes.filter(item => item.id !== id);
    edit({ ...story, nodes, startNodeId: story.startNodeId === id ? nodes[0]?.id ?? '' : story.startNodeId });
    setSelected(nodes[0]?.id ?? null);
  }

  const back = (view: 'canvas' | 'storyboard') => void run(() => {
    setViewMode(view);
    void navigate(buildWorkspacePath(projectId, view, canvas));
  });
  const script = <ScriptImport zh={zh} busy={busy} onImport={(scriptText, title) => create({ mode: 'script', scriptText, title })} />;
  const importCanvas = (
    <Button disabled={busy} size="sm" variant="secondary" data-testid="studio-import-canvas" icon={<RiFilmLine />}
      onClick={() => create({ mode: 'canvas' })}>{studio.importCanvas}</Button>
  );
  const importJson = (
    <Button size="sm" variant="secondary" disabled={busy} icon={<RiUploadLine />} data-testid="studio-import-manifest"
      title={studio.importFileTitle} onClick={() => manifestFile.current?.click()}>
      {studio.importFile}
    </Button>
  );
  const blank = <Button size="sm" disabled={busy} variant="outline" icon={<RiAddLine />} data-testid="studio-new-blank"
    onClick={() => create({ mode: 'blank' })}>{studio.newBlank}</Button>;
  const modes = { edit: studio.edit, split: studio.split, play: studio.play };
  const saveLabel = studio.saveStatus;
  const issues = validation?.issues.filter(issue => issue.severity === 'error') ?? [];
  const producing = Boolean(batchTarget || rendering);
  const fixTiming = (id: string) => run(async () => {
    if (story) apply((await interactiveApi.fixNodeTiming(projectId, story.id, id)).story);
  });
  const exportItems = (['html', 'zip'] as const).map(format => (
    <DropdownItem key={format} icon={<RiDownloadLine size={14} />} data-testid={`studio-export-${format}`} onClick={() => exportFilm(format)}>
      {format === 'html' ? studio.exportHtml : studio.exportZip}
    </DropdownItem>
  ));
  const graph = story && <StoryGraphCanvas story={story} locale={locale} validation={validation}
    selectedNodeId={selected} activePlayNodeId={mode === 'split' ? session?.currentNodeId : undefined}
    onProduceNode={openNodeProduction} generatingNodeId={generatingNodeId}
    onChangeStory={edit} onPlayFromNode={launch} onSelectNode={setSelected} />;
  return (
    <section className="otv-ig-studio" data-testid="interactive-studio" data-mode={mode}
      style={{ minWidth: 0, minHeight: 0, height: '100%', flex: 1, display: 'flex', flexDirection: 'column' }}>
      <LazyStyle id="interactive" css={interactiveCss} />
      <input type="file" hidden accept=".json,application/json" ref={manifestFile} onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) importManifest(file);
      }} />
      <header className="otv-ig-topbar">
        <div className="otv-ig-topbar-left">
          {!paneEmbed && (
            <>
              <Button size="sm" variant="ghost" icon={<RiArrowLeftSLine size={16} />} disabled={busy} onClick={() => back('canvas')}>
                {studio.canvas}
              </Button>
              <Divider orientation="vertical" />
            </>
          )}
          {renaming && story ? (
            <Input
              autoFocus
              size="small"
              className="otv-ig-rename-input"
              aria-label={studio.filmTitle}
              data-testid="studio-title"
              value={story.title}
              disabled={busy}
              onChange={event => edit({ ...story, title: event.target.value })}
              onBlur={() => setRenaming(false)}
              onKeyDown={event => { if (event.key === 'Enter' || event.key === 'Escape') setRenaming(false); }}
            />
          ) : (
            <Dropdown>
              <DropdownTrigger render={
                <Button size="sm" variant="ghost" className="otv-ig-story-trigger" disabled={busy || loading}
                  data-testid="studio-story-select">
                  <span className="otv-ig-ellipsis">{story?.title ?? studio.title}</span>
                  <RiArrowDownSLine size={14} aria-hidden="true" />
                </Button>
              } />
              <DropdownContent container={portalContainer} placement="bottom-start" positionerClassName="otv-od-positioner">
                {!!stories.length && <>
                  <DropdownGroup>
                    <DropdownGroupLabel>{studio.projectFilms}</DropdownGroupLabel>
                    {stories.map(item => (
                      <DropdownItem key={item.id} icon={item.id === story?.id ? <RiCheckLine size={14} /> : undefined}
                        onClick={() => void run(() => open(item.id))}>
                        {item.id === story?.id ? story.title : item.title}
                      </DropdownItem>
                    ))}
                  </DropdownGroup>
                  <DropdownSeparator />
                </>}
                {story && <DropdownItem icon={<RiPencilLine size={14} />} onClick={() => setRenaming(true)}>
                  {studio.rename}
                </DropdownItem>}
                <DropdownGroup>
                  <DropdownGroupLabel>{studio.newAndImport}</DropdownGroupLabel>
                  <DropdownItem icon={<RiAddLine size={14} />} data-testid="studio-new-blank" onClick={() => create({ mode: 'blank' })}>
                    {studio.newFilm}
                  </DropdownItem>
                  <DropdownSub>
                    <DropdownSubTrigger icon={<RiLayoutGridLine size={14} />} data-testid="studio-template">
                      {studio.fromTemplate}
                    </DropdownSubTrigger>
                    <DropdownContent container={portalContainer} placement="right-start" positionerClassName="otv-od-positioner">
                      {templates.map(template => (
                        <DropdownItem key={template.id} onClick={() => create({ mode: 'template', templateId: template.id })}>
                          {template.title}
                        </DropdownItem>
                      ))}
                    </DropdownContent>
                  </DropdownSub>
                  <DropdownItem icon={<RiFilmLine size={14} />} data-testid="studio-import-canvas" onClick={() => create({ mode: 'canvas' })}>
                    {studio.fromCanvas}
                  </DropdownItem>
                  <DropdownItem icon={<RiFileTextLine size={14} />} onClick={() => { setMode('edit'); syncModeParam('edit'); setShowScript(v => !v); }}>
                    {studio.importScript}
                  </DropdownItem>
                  <DropdownItem icon={<RiUploadLine size={14} />} data-testid="studio-import-manifest"
                    onClick={() => manifestFile.current?.click()}>
                    {studio.importFilm}
                  </DropdownItem>
                </DropdownGroup>
              </DropdownContent>
            </Dropdown>
          )}
        </div>

        <div className="otv-ig-topbar-center">
          {story && (
            <div className="otv-ig-segmented" role="group" aria-label={studio.mode}>
              {(['edit', 'split', 'play'] as const).map(item => (
                <Button key={item} size="xs" variant="plain" data-testid={`studio-mode-${item}`}
                  aria-pressed={mode === item} disabled={busy} onClick={() => switchMode(item)}>
                  {modes[item]}
                </Button>
              ))}
            </div>
          )}
        </div>

        <div className="otv-ig-topbar-right">
          {story && <>
            {mode !== 'play' && <>
              {saving !== 'saved' && (
                <span role="status" className="otv-ig-save-hint" data-testid="studio-save-status">{saveLabel[saving]}</span>
              )}
              <Button size="sm" variant="ghost" data-testid="studio-validation"
                title={saveLabel[saving]} onClick={() => { setMode('edit'); syncModeParam('edit'); setShowIssues(!showIssues); }}>
                <Badge dot variant={validation?.valid ? 'success' : 'warning'} />
                {validation?.budgetExceeded ? studio.partial
                  : issues.length ? studio.issues(issues.length) : studio.valid}
              </Button>
              <Dropdown>
                <DropdownTrigger render={
                  <Button size="sm" variant="secondary" icon={<RiSparklingLine size={14} />} disabled={busy || !stages.length}
                    loading={producing} data-testid="studio-batch-produce">
                    {producing ? studio.producing : studio.produce}
                    <RiArrowDownSLine size={13} aria-hidden="true" />
                  </Button>
                } />
                <DropdownContent container={portalContainer} placement="bottom-end" positionerClassName="otv-od-positioner">
                  <DropdownGroup>
                    <DropdownGroupLabel data-testid="studio-production-progress">
                      {studio.progress(storyboardCount, videoCount, stages.length)}
                    </DropdownGroupLabel>
                    <DropdownItem icon={<RiImageAddLine size={14} />} onClick={() => void batchGenerate('image')}>
                      {studio.missingFrames}
                    </DropdownItem>
                    <DropdownItem icon={<RiSparklingLine size={14} />} onClick={() => void batchGenerate('video')}>
                      {studio.missingVideos}
                    </DropdownItem>
                  </DropdownGroup>
                  {!isCloud() && <>
                    <DropdownSeparator />
                    <DropdownItem icon={<RiVideoAddLine size={14} />} data-testid="studio-render-videos"
                      onClick={() => void renderVideos()}>
                      {studio.renderPreviews}
                    </DropdownItem>
                  </>}
                </DropdownContent>
              </Dropdown>
            </>}
            {isCloud() && <>
              <Button size="sm" disabled={busy} onClick={() => void run(async () => setRelease(await interactiveApi.release(story.id)))}>{cloud.publish}</Button>
              {release && <a href={release} target="_blank" rel="noreferrer">{release}</a>}
            </>}
            {standalone ? (
              <Button size="sm" variant="primary" icon={<RiShareForwardLine size={14} />} disabled={busy} data-testid="studio-share"
                onClick={() => { trackUiClick('interactive', 'share_story', { work_id: projectId, option_value: 'open' }); setShowShare(true); }}>
                {shareStatus?.active?.status === 'published' && (shareStatus.freshness === 'outdated' || saving !== 'saved') && <Badge dot variant="warning" />}
                {shareCopy.button}
              </Button>
            ) : (
              <Dropdown>
                <DropdownTrigger render={
                  <Button size="sm" variant="primary" icon={<RiDownloadLine size={14} />} disabled={busy}>
                    {studio.export}
                    <RiArrowDownSLine size={13} aria-hidden="true" />
                  </Button>
                } />
                <DropdownContent container={portalContainer} placement="bottom-end" positionerClassName="otv-od-positioner">
                  {exportItems}
                </DropdownContent>
              </Dropdown>
            )}
            <Dropdown>
              <DropdownTrigger render={
                <Button size="sm" variant="ghost" disabled={busy} icon={<RiMoreLine size={16} />}
                  aria-label={studio.moreActions} />
              } />
              <DropdownContent container={portalContainer} placement="bottom-end" positionerClassName="otv-od-positioner">
                {standalone && <>{exportItems}<DropdownSeparator /></>}
                <DropdownItem icon={<RiAspectRatioLine size={14} />} data-testid="studio-aspect"
                  shortcut={story.aspectRatio}
                  onClick={() => edit({ ...story, aspectRatio: story.aspectRatio === '16:9' ? '9:16' : '16:9' })}>
                  {studio.aspectRatio}
                </DropdownItem>
                <DropdownItem icon={<RiSaveLine size={14} />} data-testid="studio-save"
                  onClick={() => void run(() => pushToast(studio.saved, 'success'))}>
                  {studio.saveNow}
                </DropdownItem>
                {!paneEmbed && (
                  <>
                    <DropdownSeparator />
                    <DropdownItem icon={<RiClapperboardLine size={14} />} onClick={() => back('storyboard')}>
                      {studio.storyboard}
                    </DropdownItem>
                    <DropdownItem icon={<RiHomeLine size={14} />} onClick={() => void run(() => void navigate('/interactive'))}>
                      {studio.hub}
                    </DropdownItem>
                  </>
                )}
              </DropdownContent>
            </Dropdown>
          </>}
        </div>
      </header>
      {loading ? (
        <div
          className="otv-ig-studio-loading"
          role="status"
          aria-live="polite"
          data-testid="interactive-studio-loading"
        >
          {mode !== 'play' && (
            <div className="otv-ig-studio-loading-grid" aria-hidden="true">
              <div className="otv-ig-studio-loading-pane">
                <span className="otv-ig-skel-line is-title" />
                <span className="otv-ig-skel-line is-md" />
                <span className="otv-ig-skel-line is-sm" />
              </div>
              <div className="otv-ig-studio-loading-canvas" />
              <div className="otv-ig-studio-loading-pane">
                <span className="otv-ig-skel-line is-title" />
                <span className="otv-ig-skel-line is-md" />
                <span className="otv-ig-skel-line is-md" />
              </div>
            </div>
          )}
          <div className="otv-ig-studio-loading-pill">
            <RiLoader4Line size={16} className="otv-spin" aria-hidden="true" />
            <span>{studio.loading}</span>
          </div>
        </div>
      ) : loadError ? (
        <div role="alert">{loadError} <Button onClick={() => setReload(reload + 1)}>{studio.retry}</Button></div>
      ) : !story ? (
        <div className="otv-ig-empty" data-testid="studio-empty"
          style={{ ...stack, ...scroll, maxWidth: 660, margin: 'auto', padding: 'var(--od-space-24)' }}>
          <h2>{studio.start}</h2>
          {importCanvas}
          {importJson}
          <Button data-testid="studio-create-featured" disabled={busy} onClick={() => create({ mode: 'template', templateId: featured.id })}>
            {studio.tryFeatured(featured.title)}
          </Button>
          {blank}
          <Divider />
          {script}
        </div>
      ) : <>
        {showScript && mode === 'edit' && script}
        {showIssues && mode === 'edit' && <div data-testid="studio-issues" role="region" style={{ ...scroll, maxHeight: '22dvh' }}>
          {validation?.budgetExceeded && <p>{studio.budgetExceeded}</p>}
          {!issues.length && validation?.valid && <p>{studio.noIssues}</p>}
          {issues.map(issue => <div key={issue.id}>
            <Button variant="ghost" size="sm" onClick={() => focusIssue(issue.nodeId)}>{issue.message} · {issue.fixHint}</Button>
          </div>)}
        </div>}
        {mode === 'edit' ? (
          <div className="otv-ig-workspace" data-testid="studio-editor" inert={busy}
            style={{ ...scroll, flex: 1, display: 'grid', gridTemplateColumns: 'minmax(min(230px, 25%), 21%) minmax(0, 1fr) minmax(min(290px, 33%), 26%)', gridTemplateRows: 'minmax(300px, 1fr)' }}>
            <StoryVariablesAndDiagnostics projectAssets={projectAssets} story={story} locale={locale} validation={validation} simulation={simulation}
              simulating={simulating} onChangeStory={edit} onFocusNode={setSelected} onFixTiming={fixTiming} onPlayPath={launch}
              onRunFullSimulation={() => run(async () => {
                trackUiClick('interactive', 'run_simulation', { work_id: projectId });
                setSimulating(true);
                try {
                  const result = await interactiveApi.simulateStory(projectId, story.id, { enumerateAll: true });
                  setSimulation(result.simulation);
                } finally {
                  setSimulating(false);
                }
              })} />
            {graph}
            <StoryNodeInspector key={`${selected}:${productionOpen}`} initialTab={inspectorTab}
              generating={generatingNodeId === selected} onGenerateNodeMedia={generateNodeMedia}
              onLinkNodeToCanvas={linkNodeToCanvas} onSyncNodeFromCanvas={syncNodeFromCanvas}
              story={story} node={node} validation={validation} locale={locale}
              projectAssets={projectAssets ?? []} lastSwapReport={swap} onChangeStory={edit}
              onRenderNodeVideo={isCloud() ? undefined : renderVideos}
              onPlayFromNode={launch} onDuplicateNode={duplicate} onDeleteNode={remove} onFixTiming={fixTiming}
              onSwapMedia={(id, media) => run(async () => {
                trackUiClick('interactive', 'swap_media', { work_id: projectId, option_value: media.kind });
                const result = await interactiveApi.swapNodeMedia(projectId, story.id, id, media);
                apply(result.story);
                setSwap(result.report);
              })} onRevertMedia={id => run(async () => apply((await interactiveApi.revertNodeMedia(projectId, story.id, id)).story))} />
          </div>
        ) : mode === 'split' ? (
          <div className="otv-ig-split" data-testid="studio-split"
            style={{ ...scroll, flex: 1, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gridTemplateRows: 'minmax(300px, 1fr)' }}>
            {graph}
            <div style={scroll}>
              <InteractivePlayer ref={player} story={story} mode="author_debug" sessionKey={String(debug.key)}
                initialStartNodeId={debug.start} initialVariables={debug.variables} locale={locale}
                onSessionChange={next => setSession(previous => previous?.nextSeq === next.nextSeq && previous.status === next.status ? previous : next)} />
              {session && <InteractiveDebuggerPanel story={story} session={session} onLaunchDebug={launch}
                onRewindNode={id => player.current?.rewind(id)} locale={locale} />}
            </div>
          </div>
        ) : (
          <InteractivePlayer
            story={story}
            mode="player"
            locale={locale}
            onExit={() => switchMode('edit')}
            {...(standalone ? { onShare: () => {
              trackUiClick('interactive', 'share_story', { work_id: projectId, option_value: 'open', trigger: 'ending' });
              setShowShare(true);
            } } : {})}
          />
        )}
        {blocked && <ExportIssuesDialog report={blocked.report} zh={zh} onFocus={focusIssue}
          onClose={() => setBlocked(undefined)} onRetry={() => exportFilm(blocked.format, true)} />}
        {standalone && showShare && (
          <InteractiveShareModal
            projectId={projectId}
            story={story}
            locale={locale}
            hasUnsavedEdits={saving !== 'saved' || saves.hasUnsavedChanges(saveKey)}
            onSaveBeforeShare={async () => {
              await saves.flush(saveKey);
              return !saves.hasUnsavedChanges(saveKey);
            }}
            onFocusIssue={focusIssue}
            onStatusChange={setShareStatus}
            onClose={() => setShowShare(false)}
          />
        )}
      </>}
    </section>
  );
}
