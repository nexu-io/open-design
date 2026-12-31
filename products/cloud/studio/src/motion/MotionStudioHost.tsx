import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip';
import { EditorLayoutMenu, useEditorLayout } from "./EditorLayoutMenu";
import { StudioErrorBoundary } from '../components/StudioErrorBoundary';
import { I18nProvider, useI18n } from "../i18n/I18n";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react';
import { useStudioShellContext } from '../contexts/StudioContext';
import { TimelineHistoryButtons } from '../components/TimelineHistoryButtons';
import { MotionHistoryPopover } from './MotionHistoryPopover';
import { isStudioEditSaving, subscribeStudioEditSaving } from '../utils/studioPendingEdits';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { useCloudMotionEditor } from './cloudMotionEntry';
import cloudMotionEditorCss from '../styles/cloudMotionEditor.css?inline';
import { blocksProjectWork, readRenderStatus } from '../components/renders/renderQueueState';
import { useStudioAutosave } from '../hooks/useStudioAutosave';
import { StudioHostContext, type StudioHost } from './StudioHost';
import { WorkspaceFrame, useOptionalWorkspaceChrome } from './WorkspaceFrame';
import { MotionHistoryProvider, useMotionHistoryOperation } from './MotionHistoryState';
import { MediaGatewayProvider } from './MediaGatewayContext';
import { usePlayerStore } from '../player/store/playerStore';
import { workspacePresentation } from '../../../shared/workspace-url';
import { WorkspaceProject } from './WorkspaceProject';
import { ProjectAgentAction } from './ProjectAgentAction';
import { useArtifactViewActive } from './ArtifactViewState';
import { ProjectPresenceBar, ProjectVisibilityControl } from './ProjectCollabControls';
import { getSuperAgentMotionEmbedConfig, SA_MOTION_TOOLBAR_EVENT, type MotionToolbarHost, type MotionHistoryOpener } from './superAgentMotionBridge';
import { WorkspaceSaveStatus } from './WorkspaceSaveStatus';
import {
  recordPerformanceMetric,
  setObservabilityContext,
} from '@openmotion/observability/browser';
import { trackMotion } from './tracking';
import { trackV2WorkLoadFinished } from './trackingV2';
import { sanitizeV2EntityId } from '../../../tracking/v2/contract.ts';
import { installEditorTracking, openTemplateFields, projectFields, projectScaleFields, setProjectTemplate } from './editorTracking';
import { OpenMotionAgentTools } from './OpenMotionAgentTools';
import { bindThumbnailPageLifecycle } from '../player/lib/thumbnailPageLifecycle';

installEditorTracking(trackMotion);

function hasActiveBrowserLocalRender(jobs: unknown): boolean {
  if (!Array.isArray(jobs)) return false;
  return jobs.some((job) => {
    if (!job || typeof job !== 'object') return false;
    const record = job as { browserLocal?: unknown; status?: unknown; workerActive?: unknown };
    if (record.browserLocal !== true) return false;
    const status = readRenderStatus(record.status);
    return status
      ? blocksProjectWork({
          status,
          workerActive: typeof record.workerActive === 'boolean' ? record.workerActive : undefined,
        })
      : false;
  });
}

export function MotionEditorFrame({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const { projectId, waitForPendingDomEditSaves, writeBlockedReason, renderQueue } = useStudioShellContext();
  const cloudDiskless = useCloudDisklessMode();
  const cloudEditor = useCloudMotionEditor();
  const historyOperation = useMotionHistoryOperation();
  const chrome = useOptionalWorkspaceChrome();
  const register = chrome?.registerEditor;
  useEffect(() => {
    if (chrome?.settingsOpen) usePlayerStore.getState().requestPlayback(false);
  }, [chrome?.settingsOpen]);
  const saving = useSyncExternalStore(subscribeStudioEditSaving, isStudioEditSaving, isStudioEditSaving);
  const load = useRef({ id: crypto.randomUUID(), started: performance.now(), sent: false });
  // The workspace catalogue already says which template a project came from; exports are attributed to it.
  const templateId = chrome?.workspace.projects.find(project => project.id === projectId)?.templateId;
  useEffect(() => { setProjectTemplate(templateId); return () => setProjectTemplate(undefined); }, [templateId]);
  useEffect(() => { setObservabilityContext({ projectId: projectId ?? null }); }, [projectId]);
  useEffect(() => {
    if (load.current.sent) return;
    load.current.sent = true;
    setProjectTemplate(templateId);
    // Whatever is in memory right now; the timeline and file tree are usually still loading, so `unknown`.
    const player = usePlayerStore.getState();
    const loadDurationMs = Math.min(86_400_000, Math.max(0, Math.round(performance.now() - load.current.started)));
    const embedded = workspacePresentation(location.search).embedded;
    const project = projectFields(projectId);
    recordPerformanceMetric('openmotion.studio.load_ms', loadDurationMs, {
      unit: 'millisecond',
      attributes: {
        embedded,
        ...(project.project_scope ? { project_scope: project.project_scope } : {}),
      },
    });
    void trackMotion('studio_load_result', { load_id: load.current.id, outcome: 'success',
      embedded, duration_ms: loadDurationMs, ...project,
      ...projectScaleFields(player.timelineReady ? player.elements.length : undefined), ...openTemplateFields() });
    const v2WorkId = sanitizeV2EntityId(projectId);
    if (v2WorkId) {
      trackV2WorkLoadFinished(
        {
          load_id: load.current.id,
          work_id: v2WorkId,
          load_scene: 'studio_preview',
          is_owner_view: true,
          outcome: 'success',
          duration_ms: loadDurationMs,
        },
        { studio: 'motion', workType: 'motion', traceId: load.current.id },
      );
    }
  }, []);
  // Cloud server-side exports run asynchronously on worker-render against an immutable frozen
  // snapshot, so keep autosave and project switching available unless an in-tab browser-local
  // WebCodecs render or a local-disk native render is active.
  const renderBlocksWorkspace =
    renderQueue.isRendering && (!cloudDiskless || hasActiveBrowserLocalRender(renderQueue.jobs));
  const agentLocked = Boolean(
    chrome?.workspace.status?.activeAgentTurn && chrome.workspace.status.projectId === projectId,
  );
  // The workspace frame uses the canonical key to identify and translate the lock notice.
  const agentBlockedKey = 'Super Agent is updating this project. Editing is locked until the run finishes.';
  const agentBlockedMessage = agentLocked ? agentBlockedKey : '';
  const autosaveBlocked = renderBlocksWorkspace || historyOperation.busy || agentLocked || Boolean(writeBlockedReason);
  const nonAgentWriteBlocked = Boolean(writeBlockedReason)
    && writeBlockedReason !== agentBlockedKey
    && writeBlockedReason !== t(agentBlockedKey);
  // Active Super Agent turns pause edits and autosave on this project without trapping the user from switching away.
  const navigationBlocked = renderBlocksWorkspace || historyOperation.busy || nonAgentWriteBlocked;
  useStudioAutosave({ projectId, blocked: autosaveBlocked, flush: () => waitForPendingDomEditSaves({ blur: false }) });
  const saveState = t(
    historyOperation.busy
      ? 'Updating version…'
      : renderQueue.isRendering
        ? 'Rendering…'
        : agentLocked
          ? 'Agent updating…'
          : writeBlockedReason
            ? 'Needs attention'
            : saving
              ? 'Saving…'
              : '',
  );
  const blockedMessage = agentBlockedMessage || writeBlockedReason || '';
  useEffect(() => {
    register?.({ waitForSaves: waitForPendingDomEditSaves, blocked: navigationBlocked, saveState, message: blockedMessage });
    return () => register?.(null);
  }, [register, waitForPendingDomEditSaves, navigationBlocked, saveState, blockedMessage]);
  const editor = <MediaGatewayProvider>
    {cloudEditor && <style>{cloudMotionEditorCss}</style>}
    <HistoryRestoreFeedback />
    {children}
  </MediaGatewayProvider>;
  if (chrome) return editor;
  return <WorkspaceFrame projectId={projectId} waitForSaves={waitForPendingDomEditSaves} blocked={navigationBlocked} message={blockedMessage} saveState={saveState}>{editor}</WorkspaceFrame>;
}

function HistoryRestoreFeedback() {
  const { projectId, showToast } = useStudioShellContext();
  const status = useOptionalWorkspaceChrome()?.workspace.status;
  const shown = useRef(new Set<string>());
  useEffect(() => {
    const error = status?.historyRestoreError;
    if (status?.projectId !== projectId || !error || shown.current.has(error.requestId)) return;
    shown.current.add(error.requestId);
    showToast(error.message, 'error');
  }, [projectId, status, showToast]);
  return null;
}

const ViewerToolbar = createContext<{
  compactHistory: boolean;
  historyOpener?: RefObject<MotionHistoryOpener | null>;
  hasMenu: boolean;
  shareSlot: RefObject<HTMLDivElement | null>;
} | null>(null);

function WorkspaceEditActions() {
  const { busy } = useMotionHistoryOperation();
  return <TimelineHistoryButtons canUndo={busy ? false : undefined} canRedo={busy ? false : undefined} />;
}

function WorkspaceHistoryActions() {
  const viewer = useContext(ViewerToolbar);
  const history = <MotionHistoryPopover menuOpener={viewer?.historyOpener} actions={viewer?.compactHistory ? (
    <div className="motion-history-actions"><WorkspaceEditActions /></div>
  ) : null} />;
  if (viewer?.historyOpener) return history;
  return <div className="motion-history-actions motion-header-history-actions">
    {!viewer && <WorkspaceEditActions />}
    {history}
  </div>;
}

function WorkspaceHeaderActions() {
  const chrome = useOptionalWorkspaceChrome();
  const viewer = useContext(ViewerToolbar);
  return <>
    {chrome?.projectNavigation}
    {viewer && !viewer.compactHistory && (
      <div className="motion-history-actions motion-header-history-actions"><WorkspaceEditActions /></div>
    )}
    <WorkspaceSaveStatus />
  </>;
}

function WorkspaceCollabActions() {
  const chrome = useOptionalWorkspaceChrome();
  const active = useArtifactViewActive();
  const [busy, setBusy] = useState(false);
  const [optimisticVisibility, setOptimisticVisibility] = useState<'private' | 'team' | null>(null);
  const project = chrome?.workspace.projects.find(item => item.id === chrome.workspace.status?.projectId);
  useEffect(() => {
    setOptimisticVisibility(null);
  }, [project?.id, project?.visibility]);
  if (!project || !active) return null;
  const effectiveVisibility = optimisticVisibility ?? project.visibility;
  return (
    <div className="om-motion-collab-group">
      <ProjectPresenceBar
        kind="motion"
        projectId={project.id}
        visibility={effectiveVisibility}
        enabled={active}
      />
      <ProjectVisibilityControl
        visibility={effectiveVisibility}
        isOwner={project.isOwner !== false}
        busy={busy}
        onChangeVisibility={async (next) => {
          if (busy) return;
          setBusy(true);
          try {
            const res = await fetch(`/motion-api/projects/${encodeURIComponent(project.id)}/visibility`, {
              method: 'PATCH',
              credentials: 'include',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ visibility: next }),
            });
            if (res.ok) {
              setOptimisticVisibility(next);
              chrome?.workspace.refreshCatalog();
            }
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}

const ViewerHasLayoutMenu = createContext(false);

function WorkspaceLayoutMenu() {
  return useContext(ViewerToolbar)?.hasMenu ? null : <EditorLayoutMenu />;
}

function WorkspaceProjectActions() {
  const viewer = useContext(ViewerToolbar);
  return (
    <>
      <ProjectAgentAction />
      {viewer && <div className="motion-viewer-share" ref={viewer.shareSlot} />}
    </>
  );
}

function EmbeddedMotionHeader({ children }: { children: ReactNode }) {
  const beforeViewChange = useOptionalWorkspaceChrome()?.beforeViewChange;
  const navigationSlot = useRef<HTMLDivElement>(null);
  const shareSlot = useRef<HTMLDivElement>(null);
  const menuSlot = useRef<HTMLDivElement>(null);
  const cloud = useCloudMotionEditor();
  const historyOpener = useRef<MotionHistoryOpener | null>(null);
  const [hasMenu, setHasMenu] = useState(false);
  const [compactHistory, setCompactHistory] = useState(false);
  useLayoutEffect(() => {
    const query = window.matchMedia('(max-width: 420px)');
    const update = () => setCompactHistory(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const { disabled, selectedPreset, selectPreset } = useEditorLayout();
  useLayoutEffect(() => {
    const frame = window.frameElement;
    if (!frame || !navigationSlot.current || !shareSlot.current || !menuSlot.current) return;
    // Only viewers providing a More menu claim the layout controls.
    setHasMenu(dispatchMotionToolbar(frame, {
      pausePlayback: () => usePlayerStore.getState().requestPlayback(false),
      beforeViewChange,
      navigationSlot: navigationSlot.current,
      shareSlot: shareSlot.current,
      menuSlot: menuSlot.current,
      openHistory: cloud ? trigger => historyOpener.current?.(trigger) : undefined,
      layout: { disabled, selectedPreset, selectPreset },
    }));
    return () => { frame.dispatchEvent(new CustomEvent(SA_MOTION_TOOLBAR_EVENT, { detail: null })); };
  }, [beforeViewChange, cloud, disabled, selectedPreset, selectPreset]);
  return (
    <div className="motion-embedded-header">
      <div className="motion-viewer-navigation" ref={navigationSlot} />
      <ViewerToolbar.Provider value={{
        compactHistory, hasMenu, shareSlot,
        historyOpener: cloud && hasMenu ? historyOpener : undefined,
      }}>
        {children}
      </ViewerToolbar.Provider>
      <div className="motion-viewer-actions" ref={menuSlot} />
    </div>
  );
}

function MotionHeaderFrame({ children }: { children: ReactNode }) {
  return getSuperAgentMotionEmbedConfig() ? <EmbeddedMotionHeader>{children}</EmbeddedMotionHeader> : <>{children}</>;
}

export const motionEditorHost: StudioHost = {
  HeaderFrame: MotionHeaderFrame,
  mvpEditor: true,
  headerActions: <WorkspaceHeaderActions />,
  projectLabel: <WorkspaceProject />,
  communityAction: <></>,
  historyActions: <WorkspaceHistoryActions />,
  previewAction: <WorkspaceCollabActions />,
  windowMenu: <WorkspaceLayoutMenu />,
  projectAction: <WorkspaceProjectActions />,
  themeToggle: false,

  AppFrame: MotionEditorFrame,
  desktopLink: false,
  feedback: false,
};

export function MotionEditorHost({ children }: { children: ReactNode }) {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    return bindThumbnailPageLifecycle(window, document);
  }, []);
  return <MotionHistoryProvider><StudioHostContext.Provider value={motionEditorHost}><OpenMotionAgentTools polyfillOnly />{children}</StudioHostContext.Provider></MotionHistoryProvider>;
}

export function MotionStudioHost({ children }: { children: ReactNode }) {
  return <I18nProvider><MotionHistoryProvider><BaseTooltip.Provider delay={200} timeout={400}><StudioHostContext.Provider value={motionEditorHost}><StudioErrorBoundary><OpenMotionAgentTools />{children}</StudioErrorBoundary></StudioHostContext.Provider></BaseTooltip.Provider></MotionHistoryProvider></I18nProvider>;
}

export function dispatchMotionToolbar(frame: Element, detail: MotionToolbarHost) {
  return !frame.dispatchEvent(new CustomEvent<MotionToolbarHost>(SA_MOTION_TOOLBAR_EVENT, { cancelable: true, detail }));
}
