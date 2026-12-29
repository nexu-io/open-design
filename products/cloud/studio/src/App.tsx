import "../../packages/design-system/studio/editor-workspace.css";
import { useTimelineSessionLocks } from "./hooks/useTimelineSessionLocks";
import { TimelineCaptionActions } from './motion/TimelineCaptionActions';
import { TimelineCaptionsMenu } from './motion/TimelineCaptionsMenu';
import { useOwnPreviewIframe, usePreviewIframeStore } from "./player/store/previewIframeStore";
import { buildProjectApiPath } from "./utils/projectRouting";
import { Fragment, useState, useCallback, useRef, useMemo, useEffect, type SetStateAction } from "react";
import { useStableHandlers } from "./hooks/useStableHandlers";
import { useHistoryFlags, useToolbarSession } from "./hooks/useShellSlices";
import { useDismissingTabSetter, useRightPanelIntent } from "./hooks/useRightPanelIntents";
import { useRenderQueue } from "./components/renders/useRenderQueue";
import { usePlayerStore } from "./player";
import { StudioOverlays } from "./components/StudioOverlays";
import {
  EditorAssetLoadingOverlay,
  useEditorAssetReadiness,
} from "./components/EditorAssetLoadingOverlay";
import { ExternalFileConflictBanner } from "./components/ExternalFileConflictBanner";
import { ProjectUnreachableBanner } from "./components/ProjectUnreachableBanner";
import { CompositionMissingBanner } from "./components/CompositionMissingBanner";
import { useCaptionStore } from "./captions/store";
import { useCaptionSync } from "./captions/hooks/useCaptionSync";
import { usePersistentEditHistory } from "./hooks/usePersistentEditHistory";
import { usePanelLayout } from "./hooks/usePanelLayout";
import { useFileManager } from "./hooks/useFileManager";
import { usePreviewPersistence } from "./hooks/usePreviewPersistence";
import { usePreviewDocumentVersion } from "./hooks/usePreviewDocumentVersion";
import { useTimelineEditing } from "./hooks/useTimelineEditing";
import { useTimelineMoveEditsHandler } from "./hooks/timelineMoveAdapter";
import type { TimelineZIndexReorderCommit } from "./hooks/useTimelineEditingTypes";
import type { BlockPreviewInfo } from "./components/sidebar/BlocksTab";
import { useDomEditSession } from "./hooks/useDomEditSession";
import { useSdkSelectionSync } from "./hooks/useSdkSelectionSync";
import { useStudioSdkSessions } from "./hooks/useStudioSdkSessions";
import { useStudioExternalFileChanges } from "./hooks/useStudioExternalFileChanges";
import { useBlockHandlers } from "./hooks/useBlockHandlers";
import { useAppHotkeys } from "./hooks/useAppHotkeys";
import { trackedStudioEdit } from "./utils/studioPendingEdits";
import { useClipboard } from "./hooks/useClipboard";
import { deleteSelectedKeyframes } from "./hooks/timelineEditingHelpers";
import { useCaptionDetection } from "./hooks/useCaptionDetection";
import { useRenderClipContent } from "./hooks/useRenderClipContent";
import { useConsoleErrorCapture } from "./hooks/useConsoleErrorCapture";
import { useFrameCapture } from "./hooks/useFrameCapture";
import { useLintModal } from "./hooks/useLintModal";
import { useCompositionDimensions } from "./hooks/useCompositionDimensions";
import { useToast } from "./hooks/useToast";
import { useStudioUrlState } from "./hooks/useStudioUrlState";
import { useEffectiveTimelineDuration } from "./hooks/useEffectiveTimelineDuration";
import {
  buildStudioContextValue,
  useGlobalFileDrop,
  useInspectorState,
} from "./hooks/useStudioContextValue";
import { resolveDomEditSelection, type DomEditSelection } from "./components/editor/domEditing";
import { StudioHeader } from "./components/StudioHeader";
import { useGestureCommit } from "./hooks/useGestureCommit";
import { useGestureTrailOverlay } from "./hooks/useGestureTrailOverlay";
import { EditorShell } from "./components/EditorShell";
import { useStudioSidePanels } from "./hooks/useStudioSidePanels";
import { TimelineToolbar } from "./components/TimelineToolbar";
import { StudioPlaybackProvider, StudioShellProvider } from "./contexts/StudioContext";
import { PanelLayoutProvider } from "./contexts/PanelLayoutContext";
import { FileManagerProvider } from "./contexts/FileManagerContext";
import { DomEditProvider } from "./contexts/DomEditContext";
import { StudioSplash } from "./components/StudioSplash";
import { useServerConnection } from "./hooks/useServerConnection";
import { useStudioSessionStart } from "./hooks/useStudioSessionStart";
import { useTimelineAddAtPlayhead } from "./hooks/useTimelineAddAtPlayhead";
import { readStudioUrlStateFromWindow, resolveMasterCompositionPath } from "./utils/studioUrlState";
import { useActiveComposition } from "./hooks/useActiveComposition";
import { forgetPreviewHtmlSources } from "./player/lib/previewHtmlSources";
import { whenTimelineIdle } from "./player/components/timelineMotion";
import { requestPreviewReload } from "./player/previewReloading";
import { useStudioHost } from "./motion/StudioHost";
import { useOptionalWorkspaceChrome } from "./motion/WorkspaceChromeContext";
import { useI18n } from "./i18n/I18n";
import { preloadFontLists } from "./components/editor/propertyPanelFont";
import { saveFailureFeedback } from "./utils/saveFailureFeedback";
import { getStudioSaveErrorMessage, getStudioSaveStatusCode } from "./utils/studioSaveDiagnostics";
const getTimelineSelectionSet = () => usePlayerStore.getState().selectedElementIds;

export interface StudioAppProps {
  /** A project whose native context has already been prepared by the workspace. */
  resolvedProjectId?: string;
  /** Clicks still select and report; the preview cannot move, edit or delete anything. */
  readOnlyPreview?: boolean;
  /** Short text shown on disabled hand-edit controls while `readOnlyPreview` is set. */
  readOnlyPreviewReason?: string;
}

// fallow-ignore-next-line complexity
export function StudioApp({ readOnlyPreview = false, readOnlyPreviewReason, resolvedProjectId }: StudioAppProps = {}) {
  const { t } = useI18n();
  const mvpEditor = useStudioHost()?.mvpEditor ?? false;
  const AppFrame = useStudioHost()?.AppFrame ?? Fragment;
  const EditorFrame = useStudioHost()?.EditorFrame ?? Fragment;
  const workspaceChrome = useOptionalWorkspaceChrome();
  const { projectId, resolving, waitingForServer } = useServerConnection(resolvedProjectId);
  const activeAgentTurn = projectId && workspaceChrome?.workspace.status?.projectId === projectId
    ? workspaceChrome.workspace.status.activeAgentTurn ?? null
    : null;
  const agentBlockedReason = activeAgentTurn
    ? t('Super Agent is updating this project. Editing is locked until the run finishes.')
    : null;
  const effectiveReadOnlyPreview = readOnlyPreview || Boolean(activeAgentTurn);
  const effectiveReadOnlyPreviewReason = readOnlyPreviewReason ?? agentBlockedReason ?? undefined;
  useEffect(() => {
    if (!resolving && !waitingForServer && projectId) preloadFontLists();
  }, [projectId, resolving, waitingForServer]);
  const initialUrlStateRef = useRef(readStudioUrlStateFromWindow());
  useStudioSessionStart(projectId, resolving, waitingForServer);
  const [compIdToSrc, setCompIdToSrc] = useState<Map<string, string>>(new Map());
  const previewIframe = useOwnPreviewIframe();
  const [compositionLoading, setCompositionLoading] = useState(true);
  const [refreshKey, setRefreshKeyState] = useState(0);
  const [previewDocumentVersion, refreshPreviewDocumentVersion] = usePreviewDocumentVersion();
  const [blockPreview, setBlockPreview] = useState<BlockPreviewInfo | null>(null);
  const previewIframeRef = useRef<HTMLIFrameElement | null>(null);
  const captionEditMode = useCaptionStore((s) => s.isEditMode);
  const captionHasSelection = useCaptionStore((s) => s.selectedSegmentIds.size > 0);
  const captionSync = useCaptionSync(projectId);
  const timelineElements = usePlayerStore((s) => s.elements);
  const setSelectedTimelineElementId = usePlayerStore((s) => s.setSelectedElementId);
  const setTimelineSelectionSet = usePlayerStore((s) => s.setSelectedElementIds);
  const timelineDuration = usePlayerStore((s) => s.duration);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const effectiveTimelineDuration = useEffectiveTimelineDuration(
    timelineDuration,
    timelineElements,
  );
  const { toasts, showToast, dismissToast } = useToast();
  const panelLayout = usePanelLayout({
    rightCollapsed: initialUrlStateRef.current.rightCollapsed,
    rightPanelTab: initialUrlStateRef.current.rightPanelTab,
  });
  const editHistory = useStableHandlers(usePersistentEditHistory({ projectId }), projectId);
  const handleDomZIndexReorderCommitRef = useRef<TimelineZIndexReorderCommit | null>(null);
  const pendingTimelineEditPathRef = useRef(new Set<string>());
  const isGestureRecordingRef = useRef(false);
  const invalidateGsapCacheRef = useRef<(path?: string | readonly string[]) => void>(() => {});
  const refreshPreviewFrame = useCallback((next: SetStateAction<number>) => {
    forgetPreviewHtmlSources(previewIframeRef.current);
    requestPreviewReload();
    setRefreshKeyState(next);
  }, []);
  const setRefreshKey = useCallback((next: SetStateAction<number>, path?: string | readonly string[]) => {
    invalidateGsapCacheRef.current(path);
    refreshPreviewFrame(next);
  }, [refreshPreviewFrame]);
  const reloadHistoryPreview = useCallback(() => refreshPreviewFrame(k => k + 1), [refreshPreviewFrame]);
  const invalidateHistoryCompositions = useCallback((paths: readonly string[]) => invalidateGsapCacheRef.current(paths), []);
  const reloadPreview = useCallback((path?: string | readonly string[]) => setRefreshKey((k) => k + 1, path), [setRefreshKey]);
  const fileManagerResult = useFileManager({
    projectId,
    showToast,
    recordEdit: editHistory.recordEdit,
    setRefreshKey,
  });
  const fileManager = useStableHandlers(fileManagerResult, projectId);
  const masterCompPath = useMemo(
    () => resolveMasterCompositionPath(fileManager.compositions),
    [fileManager.compositions],
  );
  const { activeCompPath, activeCompPathHydrated, setActiveCompPath, handleSelectComposition } =
    useActiveComposition({
      projectId,
      initialUrlStateRef,
      fileTree: fileManager.fileTree,
      fileTreeLoaded: fileManager.fileTreeLoaded,
      masterCompPath,
      setEditingFile: fileManager.setEditingFile,
      showToast,
    });
  const { sdkHandle, editFlowSdkSession } = useStudioSdkSessions(
    projectId,
    activeCompPath,
    masterCompPath,
    fileManager.fileTree,
    fileManager.fileTreeLoaded,
    fileManager.refreshFileTree,
  );
  const activeCompPathRef = useRef(activeCompPath);
  activeCompPathRef.current = activeCompPath;
  const renderQueue = useStableHandlers(useRenderQueue(projectId, activeCompPathRef), projectId);
  const previewPersistenceResult = usePreviewPersistence({
    showToast,
    readOptionalProjectFile: fileManager.readOptionalProjectFile,
    writeProjectFile: fileManager.writeProjectFile,
    recordEdit: editHistory.recordEdit,
    previewIframeRef,
    activeCompPathRef,
    reloadPreview: reloadHistoryPreview,
    invalidateHistoryCompositions,
  });
  const previewPersistence = useStableHandlers(previewPersistenceResult, projectId);
  const externalFileChanges = useStudioExternalFileChanges({
    projectId,
    previewIframeRef,
    activeCompPath,
    masterCompPath,
    fileManager,
    previewPersistence,
    pendingTimelineEditPathRef,
    reloadPreview,
    onOutsideChange: editHistory.noteOutsideChange,
    onHistoryChanged: editHistory.refreshAfterEvent,
  });
  const invalidateGsapCache = useCallback((path?: string) => invalidateGsapCacheRef.current(path), []);
  const timelineEditing = useTimelineEditing({
    projectId,
    activeCompPath,
    timelineElements,
    showToast,
    writeProjectFile: fileManager.writeProjectFile,
    observeProjectFileVersion: fileManager.observeProjectFileVersion,
    recordEdit: editHistory.recordEdit,
    reloadPreview,
    previewIframeRef,
    pendingTimelineEditPathRef,
    uploadProjectFiles: fileManager.uploadProjectFiles,
    isRecordingRef: isGestureRecordingRef,
    sdkSession: editFlowSdkSession,
    publishSdkSession: sdkHandle.publish,
    forceReloadSdkSession: sdkHandle.forceReload,
    invalidateGsapCache,
    handleDomZIndexReorderCommitRef,
  });
  const timelineReady = activeCompPathHydrated && !compositionLoading && !effectiveReadOnlyPreview
    && !previewPersistence.domEditSaveQueuePaused && !externalFileChanges.blocked && !renderQueue.isRendering;
  useEffect(() => {
    if (!mvpEditor || !projectId || !timelineReady) return;
    let active = true;
    // Load the same chunk used by the first edit after the project is visible and the timeline is idle.
    void whenTimelineIdle().then(() => {
      if (active) return import("../../packages/edit-core/timeline-commands");
    }).catch(() => {});
    return () => { active = false; };
  }, [mvpEditor, projectId, timelineReady]);
  useTimelineSessionLocks({
    projectId,
    activeCompPath,
    elements: timelineElements,
    iframe: previewIframe,
    ready: timelineReady,
    save: timelineEditing.setElementFxAttribute.setMany,
  });
  const handleTimelineElementsMove = useTimelineMoveEditsHandler(
    timelineEditing.handleTimelineGroupMove,
  );
  const {
    addAssetAtPlayhead: handleAddAssetAtPlayhead,
    addCompositionAtPlayhead: handleAddCompositionAtPlayhead,
  } = useTimelineAddAtPlayhead(
    timelineEditing.handleTimelineAssetDrop,
    timelineEditing.handleTimelineCompositionDrop,
    projectId,
  );
  const blockHandlersResult = useBlockHandlers({
    projectId,
    blockCtxDeps: {
      activeCompPath,
      timelineElements,
      readProjectFile: fileManager.readProjectFile,
      writeProjectFile: fileManager.writeProjectFile,
      recordEdit: editHistory.recordEdit,
      refreshFileTree: fileManager.refreshFileTree,
      reloadPreview,
      showToast,
      dismissToast,
    },
    previewIframeRef,
    setRightCollapsed: panelLayout.setRightCollapsed,
    setRightPanelTab: panelLayout.setRightPanelTab,
  });
  const {
    activeBlockParams,
    setActiveBlockParams,
    handleAddBlock,
    handleTimelineBlockDrop,
    handleAddMediaOverlay,
    handlePreviewBlockDrop,
  } = useStableHandlers(blockHandlersResult, projectId);
  const dismissBlockParams = useCallback(() => setActiveBlockParams(null), [setActiveBlockParams]);
  const setRightPanelTab = useDismissingTabSetter(panelLayout.setRightPanelTab, dismissBlockParams);
  const layout = useMemo(
    () => ({ ...panelLayout, setRightPanelTab }),
    [panelLayout, setRightPanelTab],
  );

  const clearDomSelectionRef = useRef<() => void>(() => {});
  const domEditSelectionBridgeRef = useRef<DomEditSelection | null>(null);
  type DomEditDelete = (s: DomEditSelection, o?: { expandGroup?: boolean }) => Promise<void>;
  const handleDomEditElementDeleteRef = useRef<DomEditDelete>(async () => {});
  const domEditDeleteBridge: DomEditDelete = (s, o) => handleDomEditElementDeleteRef.current(s, o);
  const resetKeyframesRef = useRef<() => boolean>(() => false);
  const deleteSelectedKeyframesRef = useRef<() => void>(() => {});
  const { pastedDomElementRef, handleCopy, handlePaste, handleCut, handleDuplicate, canPaste } = useClipboard({
    projectId,
    activeCompPath,
    domEditSelectionRef: domEditSelectionBridgeRef,
    fileTree: fileManager.fileTree,
    showToast,
    writeProjectFile: fileManager.writeProjectFile,
    recordEdit: editHistory.recordEdit,
    reloadPreview,
    handleTimelineElementsDelete: timelineEditing.handleTimelineElementsDelete,
    handleDomEditElementDelete: domEditDeleteBridge,
    previewIframeRef,
    waitForPendingDomEditSaves: previewPersistence.waitForPendingDomEditSaves,
  });
  const appHotkeys = useAppHotkeys({
    disableRazorTool: mvpEditor,
    disableKeyframeReset: mvpEditor,
    projectId,
    handleTimelineElementsDelete: timelineEditing.handleTimelineElementsDelete,
    handleLinkEdit: timelineEditing.handleLinkEdit,
    handleTimelineElementDeleteOnly: timelineEditing.handleTimelineElementDeleteOnly,
    handleTimelineElementSplit: timelineEditing.handleTimelineElementSplit,
    handleSplitAtPlayhead: timelineEditing.handleSplitAtPlayhead,
    handleDomEditElementDelete: domEditDeleteBridge,
    domEditSelectionRef: domEditSelectionBridgeRef,
    clearDomSelectionRef,
    editHistory,
    readOptionalProjectFile: fileManager.readOptionalProjectFile,
    readProjectFile: fileManager.readProjectFile,
    writeProjectFile: fileManager.writeProjectFile,
    showToast,
    syncHistoryPreviewAfterApply: previewPersistence.syncHistoryPreviewAfterApply,
    showHistoryRestoreNow: previewPersistence.showHistoryRestoreNow,
    settlePendingEdits: previewPersistence.settlePendingEdits,
    handleCopy,
    handlePaste,
    handleCut,
    handleDuplicate,
    onResetKeyframes: () => resetKeyframesRef.current(),
    onDeleteSelectedKeyframes: () => deleteSelectedKeyframesRef.current(),
    onAfterUndoRedo: timelineEditing.restoreLiveLanes,
    onGroupSelection: () => domEditSessionRef.current.handleGroupSelection(),
    onUngroupSelection: () => domEditSessionRef.current.handleUngroupSelection(),
    activeCompPath,
    forceReloadSdkSession: sdkHandle.forceReload,
    onToggleRecording: () => handleToggleRecordingRef.current("keyboard"),
    readOnlyPreview: effectiveReadOnlyPreview,
  });
  const domEditSessionResult = useDomEditSession({
    projectId,
    activeCompPath,
    compIdToSrc,
    captionEditMode,
    compositionLoading,
    previewIframeRef,
    timelineElements,
    getTimelineSelectionSet,
    setSelectedTimelineElementId,
    setTimelineSelectionSet,
    setRightCollapsed: panelLayout.setRightCollapsed,
    setRightPanelTab,
    showToast,
    isRecordingRef: isGestureRecordingRef,
    refreshPreviewDocumentVersion,
    queueDomEditSave: previewPersistence.queueDomEditSave,
    readProjectFile: fileManager.readProjectFile,
    writeProjectFile: fileManager.writeProjectFile,
    updateEditingFileContent: fileManager.updateEditingFileContent,
    editHistory: { recordEdit: editHistory.recordEdit },
    fileTree: fileManager.fileTree,
    importedFontAssetsRef: fileManager.importedFontAssetsRef,
    fontAssets: fileManager.fontAssets,
    projectDir: fileManager.projectDir,
    projectIdRef: fileManager.projectIdRef,
    previewIframe,
    refreshKey,
    previewDocumentVersion,
    rightPanelTab: panelLayout.rightPanelTab,
    applyStudioManualEditsToPreviewRef: previewPersistence.applyStudioManualEditsToPreviewRef,
    syncPreviewHotkeys: appHotkeys.syncPreviewHotkeys,
    reloadPreview,
    setRefreshKey,
    openSourceForSelection: mvpEditor ? undefined : fileManager.openSourceForSelection,
    sdkSession: editFlowSdkSession,
    publishSdkSession: sdkHandle.publish,
    forceReloadSdkSession: sdkHandle.forceReload,
    handleTimelineElementsDelete: timelineEditing.handleTimelineElementsDelete,
    readOnlyPreview: effectiveReadOnlyPreview,
    onFileConflict: externalFileChanges.reportConflict,
  });
  const domEditSession = useStableHandlers(domEditSessionResult, projectId);
  domEditSelectionBridgeRef.current = domEditSession.domEditSelection;
  // Select the freshly saved element only after its preview node exists. Keep
  // the clone's authored position; its outline and inspector expose the copy.
  useEffect(() => {
    const pending = pastedDomElementRef.current;
    if (!pending) return;
    if (pending.projectId !== projectId || pending.path !== (activeCompPath || "index.html")) {
      pastedDomElementRef.current = null;
      return;
    }
    const doc = previewIframeRef.current?.contentDocument;
    const element = Array.from(doc?.querySelectorAll<HTMLElement>("[data-hf-id]") ?? [])
      .find((node) => node.getAttribute("data-hf-id") === pending.hfId);
    if (!element) return;
    let cancelled = false;
    void resolveDomEditSelection(element, {
      projectId, activeCompositionPath: activeCompPath,
      isMasterView: !activeCompPath || activeCompPath === "index.html", exactTarget: true,
    }).then((selection) => {
      if (cancelled || pastedDomElementRef.current !== pending || !selection || !element.isConnected) return;
      pastedDomElementRef.current = null;
      domEditSession.applyDomSelection(selection);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [projectId, activeCompPath, previewDocumentVersion, pastedDomElementRef, previewIframeRef, domEditSession.applyDomSelection]);

  const { handleDomZIndexReorderCommit: zCommit, handleDomEditElementDelete: del } = domEditSession;
  handleDomZIndexReorderCommitRef.current = trackedStudioEdit(zCommit);
  clearDomSelectionRef.current = domEditSession.clearDomSelection;
  handleDomEditElementDeleteRef.current = trackedStudioEdit(del);
  resetKeyframesRef.current = domEditSession.handleResetSelectedElementKeyframes;
  invalidateGsapCacheRef.current = domEditSession.invalidateGsapCache;
  deleteSelectedKeyframesRef.current = () => deleteSelectedKeyframes(domEditSession);
  useSdkSelectionSync(
    editFlowSdkSession,
    domEditSession.domEditSelection,
    domEditSession.domEditGroupSelections,
  );
  useCaptionDetection({
    projectId,
    activeCompPath,
    compIdToSrc,
    captionEditMode,
    captionHasSelection,
    previewIframeRef,
    captionSync,
    setRightCollapsed: panelLayout.setRightCollapsed,
  });
  const renderClipContent = useRenderClipContent({
    fileTreeLoaded: fileManager.fileTreeLoaded,
    fileTree: fileManager.fileTree,
    projectIdRef: fileManager.projectIdRef,
    compIdToSrc,
    activePreviewUrl:
      activeCompPath && projectId
        ? buildProjectApiPath(projectId, `/preview/comp/${activeCompPath}`)
        : null,
    effectiveTimelineDuration,
  });
  const compositionDimensions = useCompositionDimensions(previewIframeRef);
  const lint = useStableHandlers(useLintModal(projectId, refreshKey), projectId);
  const frameCaptureResult = useFrameCapture({
    projectId,
    activeCompPath,
    showToast,
    waitForPendingDomEditSaves: previewPersistence.waitForPendingDomEditSaves,
  });
  const frameCapture = useStableHandlers(frameCaptureResult, projectId);
  const { consoleErrors, setConsoleErrors } = useConsoleErrorCapture(previewIframe);
  const fileDrop = useGlobalFileDrop(timelineEditing.handleTimelineFileDrop);
  const handleToggleRecordingRef = useRef<(method?: "button" | "keyboard") => void>(() => {});
  const domEditSessionRef = useRef(domEditSession);
  domEditSessionRef.current = domEditSession;
  const { gestureState, gestureRecording, handleToggleRecording } = useGestureCommit({
    projectId,
    domEditSessionRef,
    previewIframeRef,
    showToast,
    isGestureRecordingRef,
    readOnlyPreview: effectiveReadOnlyPreview,
  });
  handleToggleRecordingRef.current = handleToggleRecording;
  const gestureOverlay = useGestureTrailOverlay(
    { gestureState, gestureRecording },
    previewIframe,
    compositionDimensions,
  );
  const handlePreviewIframeRef = useCallback(
    (iframe: HTMLIFrameElement | null) => {
      previewIframeRef.current = iframe;
      usePreviewIframeStore.getState().setIframe(iframe);
      appHotkeys.syncPreviewHotkeys(iframe);
      refreshPreviewDocumentVersion();
    },
    [appHotkeys, refreshPreviewDocumentVersion],
  );
  const rightPanel = useRightPanelIntent();
  const { inspectorPanelActive, shouldShowMotionPath, shouldShowSelectedDomBounds } =
    useInspectorState(
      rightPanel,
      isPlaying,
      domEditSession.domEditSelection,
      gestureState === "recording",
    );
  // The dock has no separate "railed by window width" state (it shrinks
  // panels, never auto-hides the group), so rightCollapsed is already the
  // value that decides whether the panel is actually showing.
  const inspectorButtonActive = !panelLayout.rightCollapsed && inspectorPanelActive;
  useStudioUrlState({
    projectId,
    activeCompPath,
    duration: effectiveTimelineDuration,
    isPlaying,
    compositionLoading,
    refreshKey,
    previewIframeRef,
    rightPanelTab: panelLayout.rightPanelTab,
    rightCollapsed: panelLayout.rightCollapsed,
    activeCompPathHydrated,
    domEditSelection: domEditSession.domEditSelection,
    domEditGroupSelections: domEditSession.domEditGroupSelections,
    applyMarqueeSelection: domEditSession.applyMarqueeSelection,
    buildDomSelectionFromTarget: domEditSession.buildDomSelectionFromTarget,
    applyDomSelection: domEditSession.applyDomSelection,
    setRightPanelTab,
    initialState: initialUrlStateRef.current,
  });
  const historyFlags = useHistoryFlags({
    ...editHistory,
    canUndo: editHistory.canUndo || appHotkeys.historyPending,
    canRedo: editHistory.canRedo || appHotkeys.historyPending,
  });
  const toolbarSession = useToolbarSession(domEditSession);
  const studioCtxValue = buildStudioContextValue({
    projectId: projectId!,
    activeCompPath,
    setActiveCompPath,
    showToast,
    previewIframeRef,
    captionEditMode,
    compositionLoading,
    refreshKey,
    setRefreshKey,
    timelineElements,
    isPlaying,
    editHistory: historyFlags,
    writeProjectFile: fileManager.writeProjectFile,
    recordEdit: editHistory.recordEdit,
    reloadPreview,
    handleUndo: appHotkeys.handleUndo,
    handleRedo: appHotkeys.handleRedo,
    renderQueue,
    compositionDimensions,
    domEditSaveQueuePaused: previewPersistence.domEditSaveQueuePaused,
    externalFileConflict: externalFileChanges.blocked?.status === "conflict",
    externalFileBlockedReason:
      agentBlockedReason ??
      (externalFileChanges.blocked?.status === "conflict"
        ? "an external change to this file is waiting to be resolved"
        : externalFileChanges.blocked?.status === "failed"
          ? saveFailureFeedback(
              getStudioSaveStatusCode(externalFileChanges.blocked.error) ?? null,
              getStudioSaveErrorMessage(externalFileChanges.blocked.error),
            )
          : null),
    waitForPendingDomEditSaves: previewPersistence.waitForPendingDomEditSaves,
    handlePreviewIframeRef,
    refreshPreviewDocumentVersion,
  });
  const timelineToolbar = useMemo(
    () => (
      <TimelineToolbar
        leftActions={<TimelineCaptionActions onAddToTimeline={handleAddAssetAtPlayhead} />}
        rightActions={<TimelineCaptionsMenu />}
        domEditSession={toolbarSession}
        onResizeElement={timelineEditing.handleTimelineElementResize}
        onSplitElement={timelineEditing.handleTimelineElementSplit}
        onSplitAtPlayhead={timelineEditing.handleSplitAtPlayhead}
      />
    ),
    [handleAddAssetAtPlayhead, toolbarSession, timelineEditing.handleTimelineElementSplit, timelineEditing.handleSplitAtPlayhead, timelineEditing.handleTimelineElementResize],
  );
  const handleExport = useCallback(() => {
    void previewPersistence
      .waitForPendingDomEditSaves()
      .then(() => renderQueue.startRender({ origin: "header" }));
  }, [previewPersistence, renderQueue]);
  const clearConsoleErrors = useCallback(() => setConsoleErrors(null), [setConsoleErrors]);
  const panels = useStudioSidePanels(
    {
      onSelectComposition: handleSelectComposition,
      onAddBlock: handleAddBlock,
      onPreviewBlock: setBlockPreview,
      onLint: lint.handleLint,
      linting: lint.linting,
      lintFindingCount: lint.lintFindingCount,
      lintFindingsByFile: lint.findingsByFile,
      lintHasError: lint.hasLintError,
      onAddAssetToTimeline: handleAddAssetAtPlayhead,
      onAddCompositionToTimeline: handleAddCompositionAtPlayhead,
    },
    {
      activeBlockParams,
      onDismissBlockParams: dismissBlockParams,
      onCloseBlockParams: () => {
        setActiveBlockParams(null);
        panelLayout.setRightPanelTab("design");
      },
      recordingState: gestureState,
      recordingDuration: gestureRecording.recordingDuration,
      onToggleRecording: handleToggleRecording,
      sdkSourcePath: activeCompPath ?? masterCompPath,
      sdkSession: sdkHandle.session,
      publishSdkSession: sdkHandle.publish,
      forceReloadSdkSession: sdkHandle.forceReload,
      reloadPreview,
      recordEdit: editHistory.recordEdit,
      onToggleElementHidden: timelineEditing.handleToggleElementHidden,
      onAutoGroupCarveSources: timelineEditing.handleAutoGroupCarveSources,
      onAddMediaOverlay: handleAddMediaOverlay,
    },
    projectId,
  );
  const editorReadiness = useEditorAssetReadiness({
    projectId,
    fileTreeLoaded: fileManager.fileTreeLoaded,
    unreachableProject: Boolean(sdkHandle.unreachableProject),
    compositionMissing: Boolean(sdkHandle.compositionMissing && activeCompPath),
    agentUpdating: Boolean(activeAgentTurn),
    toasts,
    showToast,
    dismissToast,
    onReloadPreview: reloadPreview,
  });
  if (resolving || waitingForServer || !projectId)
    return <StudioSplash waiting={waitingForServer} />;
  return (
    <StudioShellProvider value={studioCtxValue}>
      <StudioPlaybackProvider value={studioCtxValue}>
        <PanelLayoutProvider value={layout}>
          <FileManagerProvider value={fileManager}>
            <DomEditProvider value={domEditSession}>
              <AppFrame>
              <div
                className="flex flex-col h-full w-full bg-neutral-950 relative"
                onDragOver={fileDrop.onDragOver}
                onDrop={fileDrop.onDrop}
              >
                <div
                  className="flex flex-col flex-1 min-h-0"
                  inert={editorReadiness.blocking || undefined}
                  aria-hidden={editorReadiness.blocking || undefined}
                >
                  <StudioHeader
                    captureFrameHref={frameCapture.captureFrameHref}
                    captureFrameFilename={frameCapture.captureFrameFilename}
                    handleCaptureFrameClick={frameCapture.handleCaptureFrameClick}
                    refreshCaptureFrameTime={frameCapture.refreshCaptureFrameTime}
                    capturing={frameCapture.capturing}
                    inspectorButtonActive={inspectorButtonActive}
                    inspectorPanelActive={inspectorPanelActive}
                    onExport={handleExport}
                  />
                  <ExternalFileConflictBanner coordinator={externalFileChanges} />
                  {sdkHandle.unreachableProject && (
                    <ProjectUnreachableBanner projectId={sdkHandle.unreachableProject} />
                  )}
                  {sdkHandle.compositionMissing && activeCompPath && (
                    <CompositionMissingBanner path={activeCompPath} />
                  )}
                  <div className="relative flex-1 min-h-0 flex flex-col">
                    <EditorFrame><EditorShell
                    readOnlyPreview={effectiveReadOnlyPreview}
                    readOnlyPreviewReason={effectiveReadOnlyPreviewReason}
                    panels={panels}
                    timelineToolbar={timelineToolbar}
                    renderClipContent={renderClipContent}
                    handleTimelineElementDelete={timelineEditing.handleTimelineElementDelete}
                    handleTimelineAssetDrop={timelineEditing.handleTimelineAssetDrop}
                    handleTimelineBlockDrop={handleTimelineBlockDrop}
                    handleTimelineCompositionDrop={timelineEditing.handleTimelineCompositionDrop}
                    handlePreviewBlockDrop={handlePreviewBlockDrop}
                    handleTimelineFileDrop={timelineEditing.handleTimelineFileDrop}
                    handleTimelineElementMove={timelineEditing.handleTimelineElementMove}
                    handleTimelineElementsMove={handleTimelineElementsMove}
                    handleTimelineElementResize={timelineEditing.handleTimelineElementResize}
                    handleTimelineGroupResize={timelineEditing.handleTimelineGroupResize}
                    handleToggleTrackHidden={timelineEditing.handleToggleTrackHidden}
                    setAudioGroupAttribute={timelineEditing.setAudioGroupAttribute}
                    handleGroupClips={timelineEditing.handleAutoGroupCarveSources}
                    setElementFxAttribute={timelineEditing.setElementFxAttribute}
                    handleBlockedTimelineEdit={timelineEditing.handleBlockedTimelineEdit}
                    handleTimelineElementSplit={timelineEditing.handleTimelineElementSplit}
                    handleRazorSplit={timelineEditing.handleRazorSplit}
                    handleRazorSplitAll={timelineEditing.handleRazorSplitAll}
                    handleFreezeFrame={timelineEditing.handleFreezeFrame}
                    handleLinkEdit={timelineEditing.handleLinkEdit}
                    handleTimelineTrackDelete={timelineEditing.handleTimelineTrackDelete}
                    handleTimelineElementDeleteOnly={timelineEditing.handleTimelineElementDeleteOnly}
                    onCopyClip={handleCopy}
                    onPasteClip={handlePaste}
                    onDuplicateClip={handleDuplicate}
                    canPasteClip={canPaste}
                    setCompIdToSrc={setCompIdToSrc}
                    setCompositionLoading={setCompositionLoading}
                    shouldShowMotionPath={shouldShowMotionPath}
                    shouldShowSelectedDomBounds={shouldShowSelectedDomBounds}
                    isGestureRecording={gestureState === "recording"}
                    recordingState={gestureState}
                    onToggleRecording={handleToggleRecording}
                    blockPreview={blockPreview}
                    gestureOverlay={gestureOverlay}
                  /></EditorFrame>
                  </div>
                </div>
                <EditorAssetLoadingOverlay
                  visible={editorReadiness.blocking}
                  onSkip={editorReadiness.skip}
                />
                <StudioOverlays
                  projectId={projectId}
                  projectDir={fileManager.projectDir}
                  lintModal={lint.lintModal}
                  closeLintModal={lint.closeLintModal}
                  consoleErrors={consoleErrors}
                  clearConsoleErrors={clearConsoleErrors}
                  domEditSession={domEditSession}
                  activeCompPath={activeCompPath}
                  toasts={toasts}
                  dismissToast={dismissToast}
                />
              </div>
              </AppFrame>
            </DomEditProvider>
          </FileManagerProvider>
        </PanelLayoutProvider>
      </StudioPlaybackProvider>
    </StudioShellProvider>
  );
}
