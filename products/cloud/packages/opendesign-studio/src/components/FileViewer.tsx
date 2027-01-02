import { useCallback, useEffect, useRef, useState } from 'react';
import { Button as StudioButton } from 'open-design-ui/button';
import { cloudProjectAccess, type CloudProjectContext } from '../collab/cloud-project';
import { readCloudCommentAnchorMeta, type CloudCommentBatchSendHandler } from '../comments/cloud-comment-handoff';
import { CloudCommentStream } from '../comments/CloudCommentStream';
import type { CloudCommentController } from '../comments/useCloudComments';
import { useI18n } from '../i18n';
import { designAttachments } from '../platform/design-companion';
import { designApiPrefix, isCompanion, workbenchHost } from '../platform/hosted-runtime';
import {
  DesignCloudApiError,
  type DesignCloudClient,
  type DesignManifestFile,
  type DesignProjectCapabilities,
  type DesignVersionRecord,
} from '../providers/design-cloud-client';
import type { DesignCloudProjectController, DesignCloudSessionState } from '../providers/design-cloud-controller';
import { navigate as navigateCloud } from '../router';
import {
  exportProjectAsPrintPdf,
  isExportAbortError,
  sanitizeExportBaseName,
  type CloudBrowserExportProgress,
} from '../runtime/cloud-export';
import { runCloudBrowserExport } from '../runtime/cloud-export-image';
import { useBrowserFullscreen } from './cloud/useBrowserFullscreen';
import { sourceLooksLikeExportableDeck } from '../runtime/speaker-notes';
import { CloudDocument, type CloudLocateRequest, type ScreenshotCapture } from './cloud/CloudDocument';
import { CloudDesignFilesView } from './cloud/CloudDesignFilesView';
import type { DirtySpeakerNotesMap } from './cloud/CloudSpeakerNotes';
import {
  CloudStudio,
  type CloudPanel,
  type CloudViewportPreset,
  type CloudZoomPreset,
} from './cloud/CloudStudio';
import { DeleteImportedCopy } from './cloud/DeleteImportedCopy';
import { isSketchJsonFileName } from './sketch-model';
import { editorCopy } from './cloud/editor-copy';
import { migrationCopy } from './cloud/migration-copy';
import { workspaceReadOnlyCopy, workspaceReadOnlyMessage } from './cloud/workspace-readonly-copy';
import editorStyles from './cloud/CloudEditor.module.css';

export interface CloudEditorProps {
  controller: DesignCloudProjectController;
  state: DesignCloudSessionState;
  cloud: CloudProjectContext;
  fileName: string | null;
  onSelectFile: (path: string) => void;
  source: boolean;
  onSourceChange: (source: boolean) => void;
  comments: CloudCommentController;
  onReload: () => void;
  onLeaveRevoked?: () => void;
  onUnsavedNotesChange?: (dirty: boolean) => void;
  agentBusy?: boolean;
  commentsOpen?: boolean;
  onCommentsOpenChange?: (open: boolean) => void;
  onSendBatchToAi?: CloudCommentBatchSendHandler;
}

import {
  cloudExportMenuItems,
  type CloudExportFormat,
  type CloudExportItem,
} from '../runtime/cloud-export-menu';
export { cloudExportMenuItems, type CloudExportFormat, type CloudExportItem };

async function triggerCloudDownload(
  client: DesignCloudClient,
  projectId: string,
  format: 'html' | 'zip',
  opts: { versionId?: string; filePath?: string; fallbackTitle: string },
) {
  const baseUrl = designApiPrefix() + '/api/design';
  const params = new URLSearchParams({ format, workspaceId: client.workspaceId });
  if (client.workspaceMemberId) params.set('workspaceMemberId', client.workspaceMemberId);
  if (opts.versionId) params.set('versionId', opts.versionId);
  if (opts.filePath) params.set('filePath', opts.filePath);
  const url = `${baseUrl}/projects/${encodeURIComponent(projectId)}/export?${params.toString()}`;
  const response = await fetch(url, { credentials: 'include' });
  if (!response.ok) {
    throw new DesignCloudApiError(response.status, 'EXPORT_FAILED', 'Export failed', false, false);
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  const safeName = sanitizeExportBaseName(opts.fallbackTitle);
  anchor.download = `${safeName}.${format}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
}

function isPreviewableDesignFile(
  filePath: string | undefined,
  manifest: readonly DesignManifestFile[],
  options: { archived: boolean; writable: boolean },
): boolean {
  if (!filePath) return false;
  if (/\.(?:html?|md|markdown)$/i.test(filePath)) return true;
  if (options.writable && isSketchJsonFileName(filePath)) return true;
  if (options.archived && /\.(?:svg|png|jpe?g|gif|webp|avif|bmp|ico)$/i.test(filePath)) return true;
  const file = manifest.find(item => item.path === filePath);
  if (!file) return false;
  const isTextLike = /\.(?:html?|md|markdown|css|tsx?|jsx?|mjs|json|svg|txt|xml|csv|ya?ml|excalidraw)$/i.test(filePath)
    || Boolean(file.contentType?.startsWith('text/'));
  return !isTextLike;
}

function historicalEntryPath(manifest: readonly DesignManifestFile[], projectEntry: string, archived: boolean) {
  // Version rows only carry a manifest. The live entry can change and the first file may be an asset.
  if (manifest.some(file => file.path === projectEntry) &&
      isPreviewableDesignFile(projectEntry, manifest, { archived, writable: false })) return projectEntry;
  const documents = manifest.filter(file => /\.(?:html?|md|markdown)$/i.test(file.path));
  const html = documents.filter(file => /\.html?$/i.test(file.path));
  return html.find(file => /^index\.html?$/i.test(file.path))?.path
    ?? (html.length === 1 ? html[0]?.path : undefined)
    ?? (documents.length === 1 ? documents[0]?.path : undefined);
}

export function CloudFileViewer(props: CloudEditorProps) {
  const {
    controller,
    state,
    cloud: { project, client },
    fileName,
    onReload,
    onLeaveRevoked,
    onUnsavedNotesChange,
    commentsOpen,
    onCommentsOpenChange,
    onSendBatchToAi,
    agentBusy = false,
  } = props;
  const { projectId, workspaceId, capabilities, currentVersionId, headRevision, filesManifest } = project;
  const { t, locale } = useI18n();
  const archived = project.projectMode === 'archived';
  const copy = migrationCopy[locale];
  const [conflict, busy, purged, discard, , , accessRevokedDraft] = editorCopy[locale];
  const revoked = Boolean(state.accessDenied);
  const host = workbenchHost();
  const sendCommentBatch: CloudCommentBatchSendHandler | undefined = host?.onSendToSuperAgent
    ? (batch, sendImmediately) => {
        const attachments = designAttachments(batch, host.apiPrefix);
        const result = sendImmediately
          ? host.onSendToSuperAgent?.(attachments, true)
          : host.onSendToSuperAgent?.(attachments);
        return { handled: result !== false };
      }
    : onSendBatchToAi;
  const companion = isCompanion(host);
  const [snapshotTheme, setSnapshotTheme] = useState(() =>
    companion && !host?.theme ? host?.snapshot?.().theme : undefined,
  );
  useEffect(() => {
    if (companion && !host?.theme) return host?.subscribe(next => setSnapshotTheme(next.theme));
  }, [companion, host]);
  const [fullscreen, setFullscreen] = useState(false);
  const embedded = companion && !fullscreen;
  const editorRef = useRef<HTMLElement>(null);
  const browserFullscreen = useBrowserFullscreen(editorRef, true);
  const [panel, setPanel] = useState<CloudPanel | undefined>(commentsOpen ? 'comments' : undefined);
  const [canvasCommentHost, setCanvasCommentHost] = useState<HTMLElement | null>(null);
  const [visualHistoryHost, setVisualHistoryHost] = useState<HTMLDivElement | null>(null);
  const [focusedCommentId, setFocusedCommentId] = useState<string | null>(null);
  const [brokenAnchorIds, setBrokenAnchorIds] = useState<Set<string>>(() => new Set());
  const [locateRequest, setLocateRequest] = useState<CloudLocateRequest | null>(null);
  const [speakerNotesByKey, setSpeakerNotesByKey] = useState<
    Record<string, { slideIndex: number; dirtyDrafts: DirtySpeakerNotesMap }>
  >({});
  const [historyView, setHistoryView] = useState<{
    version: DesignVersionRecord;
    entryPath?: string;
    selectedPath?: string;
  }>();
  const version = historyView?.version;
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportProgress, setExportProgress] = useState<CloudBrowserExportProgress | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);
  const [detectedDeck, setDetectedDeck] = useState<boolean | null>(null);
  const [filesView, setFilesView] = useState(false);
  const [viewport, setViewport] = useState<CloudViewportPreset>('desktop');
  const [zoom, setZoom] = useState<CloudZoomPreset>(100);
  const [capturingScreenshot, setCapturingScreenshot] = useState(false);
  const [screenshotCapture, setScreenshotCapture] = useState<ScreenshotCapture | null>(null);
  const registerScreenshotCapture = useCallback((capture: ScreenshotCapture | null) => {
    setScreenshotCapture(() => capture);
  }, []);

  useEffect(() => {
    setFilesView(false);
  }, [projectId]);

  useEffect(() => () => {
    exportAbortRef.current?.abort();
    exportAbortRef.current = null;
  }, []);
  const { source, onSourceChange: setSource, onSelectFile } = props;
  const manifest = version ? version.files_manifest ?? [] : filesManifest;
  const entryPath = historyView ? historyView.entryPath : project.entryPath;
  const path = historyView
    ? historyView.selectedPath ?? entryPath
    : manifest.find(file => file.path === fileName)?.path ??
      manifest.find(file => file.path === project.entryPath)?.path ??
      manifest[0]?.path;
  const activeExportPath = path && /\.(?:html?|md|markdown)$/i.test(path) ? path : entryPath ?? '';
  const exportIsHtml = /\.html?$/i.test(activeExportPath);
  const exportIsMarkdown = /\.(?:md|markdown)$/i.test(activeExportPath);
  const templateHintIsDeck = Boolean(project.templateId && /^(?:deck-|html-ppt-|fs-|hps-|ve-|frontend-slides|kami-deck|open-design-landing-deck)/i.test(project.templateId));
  const exportIsDeck = detectedDeck ?? templateHintIsDeck;
  const isZh = locale === 'zh-CN' || locale === 'zh-TW';

  useEffect(() => {
    controller.setViewingFile(!revoked && project.visibility === 'team' ? path : undefined);
    return () => controller.setViewingFile(undefined);
  }, [controller, path, project.visibility, revoked]);

  const notesStateKey = path ? (version ? `${projectId}:${path}:hist:${version.version_id}` : `${projectId}:${path}`) : '';
  const activeNotesState = (notesStateKey && speakerNotesByKey[notesStateKey]) || {
    slideIndex: 0,
    dirtyDrafts: {} as DirtySpeakerNotesMap,
  };
  const hasUnsavedNotes = !version && Object.keys(activeNotesState.dirtyDrafts).length > 0;
  const onUnsavedNotesChangeRef = useRef(onUnsavedNotesChange);
  onUnsavedNotesChangeRef.current = onUnsavedNotesChange;
  useEffect(() => {
    onUnsavedNotesChangeRef.current?.(hasUnsavedNotes);
  }, [hasUnsavedNotes]);
  useEffect(() => () => { onUnsavedNotesChangeRef.current?.(false); }, []);

  const dirty = state.hasUnsavedChanges || hasUnsavedNotes;
  const ahead = !!state.conflict || (state.hasUnsavedChanges && state.remoteHeadRevision !== headRevision);
  const versionId = version?.version_id ?? currentVersionId ?? undefined;
  const canAnnotateHtml = !archived && !version && Boolean(path && /\.html?$/i.test(path)) && capabilities.canComment;

  useEffect(() => {
    if (commentsOpen === undefined) return;
    if (commentsOpen) {
      setPanel('comments');
    } else {
      setPanel(prev => (prev === 'comments' ? undefined : prev));
    }
  }, [commentsOpen]);

  useEffect(() => {
    if (panel !== 'comments') {
      setLocateRequest(null);
      setFocusedCommentId(null);
    }
  }, [panel]);

  useEffect(() => {
    if (!exportMenuOpen || revoked || archived || !capabilities.canExport || !exportIsHtml || !activeExportPath) return;
    setDetectedDeck(null);
    const abort = new AbortController();
    void client.readProjectFileText(projectId, activeExportPath, { versionId, signal: abort.signal }).then(
      html => {
        if (!abort.signal.aborted) {
          setDetectedDeck(sourceLooksLikeExportableDeck(html));
        }
      },
      () => {
        if (!abort.signal.aborted) setDetectedDeck(null);
      },
    );
    return () => abort.abort();
  }, [exportMenuOpen, revoked, archived, capabilities.canExport, exportIsHtml, activeExportPath, client, projectId, versionId, headRevision]);

  function canLeaveDocument() {
    if (revoked || pending || controller.mutating) return false;
    if (!dirty) return true;
    if (!window.confirm(discard)) return false;
    if (state.hasUnsavedChanges) controller.setDirty(false);
    if (notesStateKey && hasUnsavedNotes) {
      setSpeakerNotesByKey(prev => {
        const entry = prev[notesStateKey];
        if (!entry) return prev;
        return { ...prev, [notesStateKey]: { ...entry, dirtyDrafts: {} } };
      });
    }
    return true;
  }

  const canWriteFile = !archived && !version && !cloudProjectAccess(project).viewerOnly;

  function selectFile(next: string) {
    if (next === path) {
      setFilesView(false);
      return true;
    }
    if (!manifest.some((file: DesignManifestFile) => file.path === next) || !canLeaveDocument()) return false;
    setFilesView(false);
    if (historyView) setHistoryView({ ...historyView, selectedPath: next });
    else onSelectFile(next);
    if (!source && !isPreviewableDesignFile(next, manifest, { archived, writable: canWriteFile })) {
      setSource(true);
    }
    setError('');
    return true;
  }

  function handleOpenDesignFile(nextPath: string) {
    if (!selectFile(nextPath)) return;
    const previewable = isPreviewableDesignFile(nextPath, manifest, { archived, writable: canWriteFile });
    setSource(!previewable);
  }

  async function handleDeleteDesignFiles(deletes: string[]) {
    if (!canWriteFile || props.cloud.workspaceReadOnly || revoked || deletes.length === 0) return;
    await controller.saveSnapshot({
      source: 'manual',
      label: isZh ? `删除 ${deletes.length} 个文件` : `Delete ${deletes.length} files`,
      deletes,
    });
    if (path && deletes.includes(path)) {
      const remaining = manifest.filter(item => !deletes.includes(item.path));
      const fallback = remaining.find(item => item.path === project.entryPath)?.path ?? remaining[0]?.path;
      if (fallback) onSelectFile(fallback);
    }
  }

  async function handleCaptureScreenshot() {
    if (!canWriteFile || revoked || pending || capturingScreenshot || !path) return;
    if (!screenshotCapture) return;
    setCapturingScreenshot(true);
    setError('');
    try {
      const shot = await screenshotCapture();
      if (!shot?.dataUrl) {
        setError(isZh ? '截图失败，请稍后重试。' : 'Could not capture screenshot. Please try again.');
        return;
      }
      const payload = {
        projectId,
        revision: headRevision,
        filePath: path,
        title: project.title || path,
        dataUrl: shot.dataUrl,
        viewport: shot.viewport,
      };
      // The composer confirms the attachment after the asynchronous handoff.
      hostRef.current?.onCompanionEvent?.({ type: 'screenshot', screenshot: { ...payload, origin: shot.origin } });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('od:design-preview-screenshot', { detail: payload }));
      }
    } finally {
      setCapturingScreenshot(false);
    }
  }

  function handleSourceChange(nextSource: boolean): boolean {
    if (!nextSource && !isPreviewableDesignFile(path, manifest, { archived, writable: canWriteFile })) {
      const candidates = version ? [entryPath] : [project.entryPath, ...manifest.map(item => item.path)];
      const previewTarget =
        candidates.find(candidate => candidate && manifest.some(item => item.path === candidate) && /\.(?:html?|md|markdown)$/i.test(candidate))
        ?? candidates.find(candidate => candidate && manifest.some(item => item.path === candidate) && isPreviewableDesignFile(candidate, manifest, { archived, writable: canWriteFile }));
      if (previewTarget && previewTarget !== path) {
        if (!selectFile(previewTarget)) return false;
      }
    }
    setSource(nextSource);
    return true;
  }

  const toggle = useCallback((next: CloudPanel) => {
    const resolved = panel === next ? undefined : next;
    setPanel(resolved);
    onCommentsOpenChange?.(resolved === 'comments');
    setError('');
  }, [panel, onCommentsOpenChange]);

  const onModeEscape = useCallback((event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !panel || event.defaultPrevented || event.isComposing || event.repeat) return;
    if (panel === 'inspect' && source) return;
    if (event.target instanceof Element && event.target.closest(`.${editorStyles.commentComposer}`)) return;
    const editor = editorRef.current;
    if (!editor) return;
    if (event.target instanceof Element && event.target !== document.body && !editor.contains(event.target)) return;
    if (editor.querySelector('[aria-haspopup][aria-expanded="true"], [role="dialog"], [role="listbox"], [role="menu"]')) return;
    event.preventDefault();
    const collapseProperties = editor.querySelector<HTMLButtonElement>('[data-visual-collapse]');
    if (panel === 'inspect' && collapseProperties) {
      const note = collapseProperties.form?.querySelector('textarea')?.value.trim();
      if (note && !window.confirm(discard)) return;
      collapseProperties.click();
      return;
    }
    if (panel === 'comments') {
      const drafts = editor.querySelectorAll<HTMLTextAreaElement>(
        `.${editorStyles.annotateComposer} textarea, .${editorStyles.commentComposer} textarea`,
      );
      if (Array.from(drafts).some(field => field.value.trim()) && !window.confirm(discard)) return;
    }
    toggle(panel);
  }, [panel, source, discard, toggle]);

  useEffect(() => {
    if (!panel) return;
    // Tooltips consume Escape during bubbling. Leave interactive popups to their own handlers.
    window.addEventListener('keydown', onModeEscape, true);
    return () => window.removeEventListener('keydown', onModeEscape, true);
  }, [onModeEscape, panel]);

  async function run(action: () => Promise<unknown>, fallback: string, opts?: { includeErrorDetail?: boolean }) {
    setPending(true);
    setError('');
    try {
      await action();
    } catch (cause) {
      if (isExportAbortError(cause)) return;
      if (cause instanceof DesignCloudApiError && cause.code === 'REVISION_GC_PURGED') {
        setError(purged);
      } else if (opts?.includeErrorDetail && cause instanceof Error && cause.message.trim()) {
        setError(`${fallback}: ${cause.message.trim().slice(0, 160)}`);
      } else {
        setError(fallback);
      }
    } finally {
      setPending(false);
    }
  }

  function cancelBrowserExport() {
    exportAbortRef.current?.abort();
    exportAbortRef.current = null;
    setExportProgress(null);
  }

  function download(format: CloudExportFormat) {
    const filePath = activeExportPath;
    if (format === 'png' || format === 'jpg') {
      host?.track('element_clicked', {
        page: 'studio',
        area: 'design_studio',
        element: 'export_start',
        work_id: projectId,
        option_value: format,
      });
    }
    if (format === 'html' || format === 'zip') {
      void run(
        () =>
          triggerCloudDownload(client, projectId, format, {
            versionId,
            fallbackTitle: project.title,
            filePath,
          }),
        t('fileViewer.exportFailedTitle'),
      );
      return;
    }
    if (format === 'print-pdf') {
      void run(async () => {
        const result = await exportProjectAsPrintPdf({
          client,
          projectId,
          filePath,
          versionId,
          fallbackTitle: project.title,
        });
        if (!result.ok) {
          setError(
            isZh
              ? '浏览器拦截了打印弹窗，请允许此站点弹窗后重试。'
              : 'Popup blocked by browser. Allow pop-ups for this site and try again.',
          );
        }
      }, t('fileViewer.exportFailedTitle'));
      return;
    }
    void run(async () => {
      exportAbortRef.current?.abort();
      const abortController = new AbortController();
      exportAbortRef.current = abortController;
      setExportProgress({ done: 0, total: 1, phase: 'loading' });
      try {
        await runCloudBrowserExport(format, {
          client,
          projectId,
          filePath,
          versionId,
          fallbackTitle: project.title,
          signal: abortController.signal,
          onProgress: setExportProgress,
        });
      } finally {
        if (exportAbortRef.current === abortController) {
          exportAbortRef.current = null;
        }
        setExportProgress(null);
      }
    }, t('fileViewer.exportFailedTitle'), { includeErrorDetail: true });
  }

  useEffect(() => {
    if (!revoked) return;
    setPanel(prev => (prev === 'inspect' ? prev : undefined));
    onCommentsOpenChange?.(false);
  }, [revoked, onCommentsOpenChange]);

  const inspectable = !archived && !source && !!path && /\.html?$/i.test(path);
  function toggleFullscreen() {
    if (!fullscreen && !revoked && !panel && inspectable) toggle('inspect');
    setFullscreen(value => !value);
  }

  const [fileDrawer, setFileDrawer] = useState(false);
  const hostRef = useRef(host);
  hostRef.current = host;
  const hasFullscreenRegister = Boolean(host?.registerFullscreenToggle);
  const fullscreenToggle = useRef(toggleFullscreen);
  useEffect(() => {
    fullscreenToggle.current = toggleFullscreen;
  });
  useEffect(() => {
    if (!companion || !hasFullscreenRegister) return;
    hostRef.current?.registerFullscreenToggle?.(() => fullscreenToggle.current());
    return () => hostRef.current?.registerFullscreenToggle?.(null);
  }, [companion, hasFullscreenRegister]);
  const collapseNavigation = fullscreen || fileDrawer || (!!panel && panel !== 'inspect');
  useEffect(() => {
    if (companion) hostRef.current?.onCompanionEvent?.({ type: 'layout', fullscreen, collapseNavigation });
  }, [companion, fullscreen, collapseNavigation]);
  useEffect(
    () => () => {
      if (companion) hostRef.current?.onCompanionEvent?.({ type: 'layout', fullscreen: false, collapseNavigation: false });
    },
    [companion],
  );
  useEffect(() => {
    if (!companion || !collapseNavigation) return;
    hostRef.current?.onRequestHostSidebarCollapse?.(true);
    return () => hostRef.current?.onRequestHostSidebarCollapse?.(false);
  }, [companion, collapseNavigation]);
  useEffect(() => {
    if (!companion || !fullscreen) return;
    hostRef.current?.onToggleFullscreen?.(true);
    return () => hostRef.current?.onToggleFullscreen?.(false);
  }, [companion, fullscreen]);

  const renderFiles = (openFromDrawer?: (path: string) => void) => (
    <CloudDesignFilesView
      client={client}
      controller={controller}
      project={project}
      manifest={manifest}
      activePath={path}
      versionId={versionId}
      canExport={!revoked && capabilities.canExport}
      canDelete={canWriteFile && !props.cloud.workspaceReadOnly && !revoked}
      busy={pending || agentBusy}
      drawer={!!openFromDrawer}
      navigationDisabled={revoked || pending}
      onOpenFile={openFromDrawer ?? handleOpenDesignFile}
      beforeDelete={openFromDrawer ? canLeaveDocument : undefined}
      onDeleteFiles={handleDeleteDesignFiles}
    />
  );

  return (
    <CloudStudio
      {...props}
      onSourceChange={handleSourceChange}
      editorRef={editorRef}
      visualHistoryRef={setVisualHistoryHost}
      onFilesOpenChange={setFileDrawer}
      embedded={embedded}
      companion={companion}
      browserFullscreen={browserFullscreen.active}
      onToggleBrowserFullscreen={browserFullscreen.toggle}
      theme={host?.theme ?? (companion ? snapshotTheme : undefined)}
      onToggleFullscreen={companion ? toggleFullscreen : undefined}
      onReload={() => { if (!controller.mutating) onReload(); }}
      path={path}
      manifest={manifest}
      panel={panel}
      toggle={toggle}
      renderDrawer={renderFiles}
      filesView={filesView}
      onFilesViewChange={open => {
        if (open && !canLeaveDocument()) return false;
        if (open && panel) toggle(panel);
        setFilesView(open);
        return true;
      }}
      viewport={viewport}
      onViewportChange={setViewport}
      zoom={zoom}
      onZoomChange={setZoom}
      onCaptureScreenshot={() => void handleCaptureScreenshot()}
      screenshotDisabled={!canWriteFile || !screenshotCapture || capturingScreenshot}
      versionMenu={{
        controller,
        versionId,
        onSelect: row => {
          if (versionId === row.version_id || !canLeaveDocument()) return;
          if (panel) toggle(panel);
          setError('');
          setHistoryView(row.version_id === currentVersionId ? undefined : {
            version: row,
            entryPath: historicalEntryPath(row.files_manifest ?? [], project.entryPath, archived),
          });
        },
      }}
      exportMenu={{
        items: cloudExportMenuItems(capabilities, {
          isHtml: exportIsHtml,
          isMarkdown: exportIsMarkdown,
          isDeck: exportIsDeck,
        }).filter(({ visible, format }) => visible && (
          !archived || format === 'zip' || (format === 'html' && /\.html?$/i.test(project.entryPath))
        )),
        onOpenChange: setExportMenuOpen,
        onExport: download,
      }}
      dirty={dirty}
      pending={pending}
      revoked={revoked}
      historical={!!version}
      onSelectFile={selectFile}
      notices={
        <>
          {exportProgress && (
            <div role="status" className={`${editorStyles.row} ${editorStyles.version}`} data-testid="cloud-export-progress">
              <span>
                {exportProgress.phase === 'loading'
                  ? (isZh ? '正在准备页面资源…' : 'Preparing export assets…')
                  : exportProgress.phase === 'packaging'
                    ? (isZh ? '正在打包导出文件…' : 'Packaging export file…')
                    : exportProgress.total > 1
                      ? (isZh
                        ? `正在渲染第 ${Math.min(exportProgress.done + 1, exportProgress.total)} / ${exportProgress.total} 页…`
                        : `Rendering page ${Math.min(exportProgress.done + 1, exportProgress.total)} / ${exportProgress.total}…`)
                      : (isZh ? '正在渲染页面…' : 'Rendering page…')}
              </span>
              <StudioButton
                size="xs"
                variant="ghost"
                type="button"
                data-testid="cloud-export-cancel"
                onClick={cancelBrowserExport}
              >
                {isZh ? '取消' : 'Cancel'}
              </StudioButton>
            </div>
          )}
          {archived && (
            <div className={`${editorStyles.row} ${editorStyles.notice}`} data-testid="archived-project-banner">
              <strong>{copy.banner}</strong>
              {capabilities.canExport && (
                <StudioButton
                  size="xs"
                  variant="secondary"
                  type="button"
                  data-testid="archived-download-zip-button"
                  disabled={pending}
                  onClick={() => download('zip')}
                >
                  {copy.zip}
                </StudioButton>
              )}
              <DeleteImportedCopy
                client={client}
                project={project}
                onDeleted={() => navigateCloud({ kind: 'home', view: 'projects' })}
              />
            </div>
          )}
          {revoked && (
            <div role="alert" className={editorStyles.notice} data-testid="cloud-access-revoked-banner">
              {accessRevokedDraft}
              {onLeaveRevoked && <StudioButton size="xs" variant="secondary" type="button" onClick={onLeaveRevoked}>{t('project.backToProjects')}</StudioButton>}
            </div>
          )}
          {!revoked && !archived && (props.cloud.showWorkspaceReadOnlyBanner ?? props.cloud.workspaceReadOnly) && (
            <div role="status" className={`${editorStyles.row} ${editorStyles.notice}`} data-testid="cloud-editor-readonly-banner">
              <span>
                {workspaceReadOnlyMessage(locale, {
                  readOnly: true,
                  billingFrozen: Boolean(props.cloud.workspaceBillingFrozen),
                  canManageBilling: Boolean(props.cloud.canManageBilling),
                })}
              </span>
              {props.cloud.workspaceBillingUrl && (
                <a href={props.cloud.workspaceBillingUrl} target="_blank" rel="noopener noreferrer">
                  {workspaceReadOnlyCopy(locale).manageBilling}
                </a>
              )}
            </div>
          )}
          {!revoked && ahead && (
            <div role="alert" className={editorStyles.notice}>
              {conflict}{' '}
              <StudioButton size="xs" variant="secondary" onClick={onReload}>
                {t('fileViewer.reload')}
              </StudioButton>
            </div>
          )}
          {!revoked && state.busy && (
            <div role="alert" className={editorStyles.notice}>
              {busy}
            </div>
          )}
          {error && (
            <div role="alert" className={editorStyles.notice}>
              {error}
            </div>
          )}
          {version && (
            <div className={`${editorStyles.row} ${editorStyles.version}`}>
              <strong>{t('fileViewer.versions.versionLabel', { version: version.shelf_revision })}</strong>
              <span>{t('critiqueTheater.readOnly')}</span>
              <StudioButton
                size="xs"
                variant="secondary"
                disabled={pending}
                onClick={() => {
                  setHistoryView(undefined);
                  setError('');
                }}
              >
                {t('fileViewer.versions.current')}
              </StudioButton>
              {!revoked && capabilities.canRestoreVersion && project.projectMode === 'editable' && (
                <StudioButton
                  size="xs"
                  variant="secondary"
                  disabled={pending || dirty || agentBusy || state.remoteHeadRevision !== headRevision}
                  onClick={() =>
                    void run(async () => {
                      await controller.restoreVersion(version.version_id);
                      setHistoryView(undefined);
                    }, t('fileViewer.versions.restoreFailed'))
                  }
                >
                  {t('fileViewer.versions.restore')}
                </StudioButton>
              )}
            </div>
          )}
        </>
      }
    >
      {filesView ? renderFiles() : version && !path ? (
        <div className={editorStyles.notice} role="alert">{t('fileViewer.versions.previewFailed')}</div>
      ) : path && (
        <CloudDocument
          key={JSON.stringify([path, version?.version_id, version ? 'history' : (state.documentRevision ?? headRevision)])}
          {...props}
          path={path}
          manifest={manifest}
          versionId={versionId}
          historical={!!version}
          inspect={!archived && panel === 'inspect'}
          visualHistoryHost={visualHistoryHost}
          onModeEscape={event => {
            onModeEscape(event);
            // Static previews keep Escape inside their iframe, so the window fallback cannot hear it.
            if (!event.defaultPrevented && !event.isComposing && browserFullscreen.active) browserFullscreen.toggle?.();
          }}
          staticPreview={panel === 'comments'}
          annotate={panel === 'comments' && canAnnotateHtml && !revoked}
          focusedCommentId={focusedCommentId}
          locateRequest={locateRequest}
          viewport={viewport}
          zoom={zoom}
          registerScreenshotCapture={registerScreenshotCapture}
          speakerNotes={!archived && !revoked ? {
            ...activeNotesState,
            deckTemplate: path === project.entryPath && templateHintIsDeck,
            onSlideIndexChange: slideIndex => {
              setSpeakerNotesByKey(prev => {
                const cur = prev[notesStateKey] ?? activeNotesState;
                if (cur.slideIndex === slideIndex) return prev;
                return { ...prev, [notesStateKey]: { ...cur, slideIndex } };
              });
            },
            onDirtyDraftsChange: update => {
              controller.noteDraftChanged();
              setSpeakerNotesByKey(prev => {
                const cur = prev[notesStateKey] ?? activeNotesState;
                const dirtyDrafts = update(cur.dirtyDrafts);
                return { ...prev, [notesStateKey]: { ...cur, dirtyDrafts } };
              });
            },
          } : undefined}
          canvasCommentRef={setCanvasCommentHost}
          onBrokenAnchorsChange={setBrokenAnchorIds}
          onDismissComment={() => {
            setFocusedCommentId(null);
            setLocateRequest(null);
          }}
          onSendBatchToAi={sendCommentBatch}
          onPinClick={commentId => {
            setLocateRequest(null);
            setFocusedCommentId(commentId);
            setPanel('comments');
            onCommentsOpenChange?.(true);
          }}
        />
      )}
      {!filesView && panel === 'comments' && !revoked && !archived && (
        <CloudCommentStream
          comments={props.comments}
          workspaceId={workspaceId}
          projectId={projectId}
          headRevision={headRevision}
          canWrite={capabilities.canWrite}
          agentBusy={agentBusy}
          focusedCommentId={focusedCommentId}
          brokenAnchorIds={brokenAnchorIds}
          showProjectComposer={!version && (source || !canAnnotateHtml)}
          canvasCommentHost={canvasCommentHost}
          onFocusComment={id => {
            setFocusedCommentId(id);
            if (!id) setLocateRequest(null);
          }}
          onSendBatchToAi={sendCommentBatch}
          onLocateComment={row => {
            const targetFilePath = row.filePath || path;
            if (targetFilePath && !selectFile(targetFilePath)) return;
            setFocusedCommentId(row.commentId);
            setSource(false);
            const meta = readCloudCommentAnchorMeta(row);
            if (targetFilePath && meta.slideIndex !== undefined) {
              const targetNotesKey = version
                ? `${projectId}:${targetFilePath}:hist:${version.version_id}`
                : `${projectId}:${targetFilePath}`;
              setSpeakerNotesByKey(prev => {
                const cur = prev[targetNotesKey] ?? { slideIndex: 0, dirtyDrafts: {} as DirtySpeakerNotesMap };
                if (cur.slideIndex === meta.slideIndex) return prev;
                return { ...prev, [targetNotesKey]: { ...cur, slideIndex: meta.slideIndex! } };
              });
            }
            const drawing = meta.region || (meta.hasMarks && meta.position);
            setLocateRequest(targetFilePath && (drawing || meta.slideIndex !== undefined || (meta.selector && meta.selector !== 'body')) ? {
              commentId: row.commentId,
              filePath: targetFilePath,
              selector: meta.selector ?? 'body',
              elementId: meta.elementId,
              slideIndex: meta.slideIndex,
              seq: Date.now(),
            } : null);
          }}
        />
      )}
    </CloudStudio>
  );
}
