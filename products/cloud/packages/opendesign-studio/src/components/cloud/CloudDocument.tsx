import { CloudTooltip } from './CloudTooltip';
import { createPortal } from 'react-dom';
import {
  createContext, forwardRef, useCallback, useContext, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
  type CSSProperties,
} from 'react';
import { INTERACTIVE_PREVIEW_POLICY } from '../../../../../shared/design-preview-runner';
import { previewScreenshotGeometry, requestPreviewScreenshot } from './preview-screenshot';
import { useDesignPreviewRunner } from './useDesignPreviewRunner';
import { CloudToolbarButton, useCloudToolbar } from './CloudToolbarButton';
import { getCloudVisualEditCopy } from './visual-edit-copy';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { RiArrowGoBackLine, RiArrowGoForwardLine, RiCursorLine, RiMarkupLine, RiRectangleLine } from 'open-design-ui/icons';
import { ChevronLeft, ChevronRight } from '../../shims/lucide-icons';
import { wrapMarkdownDocument } from '../../artifacts/markdown';
import { cloudProjectAccess } from '../../collab/cloud-project';
import {
  buildDesignCommentBatchHandoff,
  captureCloudPreviewPng,
  cloudAnnotationMapper,
  readCloudCommentAnchorMeta,
  sanitizePenMarks,
  type CloudCommentBox,
  type CloudCommentPenMark,
} from '../../comments/cloud-comment-handoff';
import { getCloudCommentStreamCopy } from '../../comments/cloud-comments-copy';
import { CommentAvatar } from '../../comments/CommentAvatar';
import {
  applyVisualPatchToElement,
  applyVisualPatchToHtml,
  canRedoVisualHistory,
  canUndoVisualHistory,
  createVisualHistory,
  describeVisualElement,
  hasVisibleBodyContent,
  inspectElementInHtml,
  isVisualHistoryDirty,
  isVisualOutlineNode,
  materializeStagedVisualAssets,
  normalizeVisualTarget,
  pushVisualSnapshot,
  redoVisualHistory,
  resolveVisualTarget,
  stageUploadedVisualImage,
  undoVisualHistory,
  VISUAL_OUTLINE_ATTR,
  type CloudVisualHistory,
  type CloudVisualPatch,
  type CloudVisualSelectedElement,
  type StagedCloudVisualAsset,
} from '../../edit-mode/cloud-visual-engine';
import { handleCanvasInlineDblClick, type CanvasInlineTextSession } from '../../edit-mode/cloud-inline-text';
import { useI18n } from '../../i18n';
import {
  DesignCloudApiError,
  type DesignCommentRecord,
  type DesignManifestFile,
} from '../../providers/design-cloud-client';
import { consumePrefetchedDesignPreviewText } from '../../providers/design-cloud-cache';
import { workbenchHost } from '../../platform/hosted-runtime';
import type { PreviewCommentTarget } from '../../types';
import type { CloudEditorProps } from '../FileViewer';
import {
  collectPreviewAssetPaths,
  ownerRelativeAssetPath,
  resolveRelativeAssetPath,
  rewriteProjectAssetRefsToRawUrls,
  rootRelativeProjectAssetPath,
} from '../file-viewer-preview-assets';
import { SketchEditor } from '../SketchEditor';
import {
  isSketchJsonFileName,
  parseSketchWorkspaceDocument,
  serializeExcalidrawSketchScene,
} from '../sketch-model';
import { CloudVisualEditPanel, type CloudVisualApplyOptions } from './CloudVisualEditPanel';
import {
  buildInteractivePreviewSrcDoc,
  buildStaticPreviewSrcDoc,
  collectInlineModulePaths,
  fitFixedDeckStageInDoc,
  projectScripts,
  projectStylesheets,
  renderPreviewMarkup,
} from './preview-stylesheets';
import {
  collectPreviewSlideElements, estimateHtmlSlideCount, focusPreviewSlide, sourceLooksLikeExportableDeck, sourcesDifferOnlyInSpeakerNotes,
} from '../../runtime/speaker-notes';
import { CloudSpeakerNotes, type CloudNotesState } from './CloudSpeakerNotes';
import type { CloudViewportPreset, CloudZoomPreset } from './CloudStudio';
import { preparePreviewMedia, previewMediaScript, usePreviewMedia } from './preview-media';
import { assetUrl, usePreviewAssets } from './usePreviewAssets';
import { useRevokedDraft } from './useCloudWorkspaceSession';
import { editorCopy } from './editor-copy';
import styles from './CloudEditor.module.css';

// A toolbar reload remounts the editor, but the project session survives.
export const DeckPositionContext = createContext<{ current: { path: string; index: number } | null } | null>(null);

export interface CloudLocateRequest {
  commentId: string;
  filePath: string;
  selector: string;
  elementId?: string;
  slideIndex?: number;
  seq: number;
}

function slideKeyDelta(event: KeyboardEvent) {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey
    || event.isComposing || event.keyCode === 229) return 0;
  const target = event.target as HTMLElement | null;
  if (target?.isContentEditable || target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return 0;
  if (event.key === 'ArrowLeft' || event.key === 'PageUp') return -1;
  if (event.key === 'ArrowRight' || event.key === 'PageDown') return 1;
  return 0;
}

function pinCoordinate(value: number, extent: number) {
  // Keep the avatar and its focus ring inside the preview near an edge.
  const inset = Math.min(22, extent / 2);
  return Math.max(inset, Math.min(extent - inset, Math.round(value)));
}

interface CanvasPinLayout {
  commentId: string;
  x: number;
  y: number;
  label: string;
}

export type ScreenshotCapture = () => Promise<{
  dataUrl: string;
  viewport: { width: number; height: number };
  origin?: CloudCommentBox;
} | null>;

interface Props extends CloudEditorProps {
  path: string;
  manifest: DesignManifestFile[];
  versionId?: string;
  historical: boolean;
  inspect: boolean;
  visualHistoryHost?: HTMLDivElement | null;
  staticPreview?: boolean;
  onModeEscape?: (event: KeyboardEvent) => void;
  annotate?: boolean;
  focusedCommentId?: string | null;
  locateRequest?: CloudLocateRequest | null;
  speakerNotes?: CloudNotesState & {
    deckTemplate: boolean;
    onSlideIndexChange: (index: number) => void;
  };
  canvasCommentRef?: (node: HTMLElement | null) => void;
  onDismissComment?: () => void;
  onPinClick?: (commentId: string) => void;
  onBrokenAnchorsChange?: (brokenIds: Set<string>) => void;
  viewport?: CloudViewportPreset;
  zoom?: CloudZoomPreset;
  registerScreenshotCapture?: (fn: ScreenshotCapture | null) => void;
  capturePreview?: (
    iframe: HTMLIFrameElement | null,
    highlight?: { clip?: CloudCommentBox; box?: CloudCommentBox; marks?: CloudCommentPenMark[]; scroll?: { x: number; y: number } },
  ) => Promise<string | undefined>;
}

type VisualShortcutAction = 'save' | 'undo' | 'redo' | 'delete';
type AnnotateTool = 'element' | 'region' | 'pen';

function isVisualDeleteKey(event: KeyboardEvent) {
  if (event.key !== 'Delete' && event.key !== 'Backspace') return false;
  if (event.defaultPrevented || event.repeat || event.isComposing
    || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
  // The preview lives in another window, so instanceof HTMLElement is unreliable.
  const target = event.target as HTMLElement | null;
  return !target?.isContentEditable && !target?.closest?.(
    'input, textarea, select, [contenteditable], [role="textbox"], [role="combobox"], [role="spinbutton"]',
  );
}

const STATIC_PREVIEW_POLICY = "default-src 'none'; style-src 'unsafe-inline' blob:; img-src data: blob:; font-src data: blob:; base-uri 'none'";

interface CloudPreviewHandle {
  applyLivePatch(
    selector: string,
    elementId: string | undefined,
    patch: CloudVisualPatch,
  ): { applied: boolean; element: CloudVisualSelectedElement | null };
  locateElement(request: CloudLocateRequest): boolean;
  clearLocatedOutline(): void;
  getElementRect(selector: string, elementId?: string): CloudCommentBox | undefined;
  getScrollPosition(): { x: number; y: number };
  getScrollY(): number;
  getIframe(): HTMLIFrameElement | null;
  stopInlineEdit(): void;
}

function toCommentTarget(path: string, el: CloudVisualSelectedElement): PreviewCommentTarget {
  return {
    filePath: path,
    selector: el.selector,
    elementId: el.elementId || el.selector,
    label: el.label || el.tagName.toUpperCase(),
    text: el.text,
    htmlHint: el.hasElementChildren ? 'container' : 'text',
    position: el.rect,
  };
}

export function CloudDocument(props: Props) {
  const {
    controller, state, cloud, path, manifest, versionId, historical, source, inspect,
    staticPreview = false, annotate = false, focusedCommentId = null, locateRequest = null, speakerNotes,
    onPinClick, onDismissComment, onBrokenAnchorsChange, capturePreview = captureCloudPreviewPng,
    viewport = 'desktop', zoom = 100,
    comments, onSendBatchToAi, onReload, agentBusy = false,
  } = props;
  const { t, locale } = useI18n();
  const isZh = locale === 'zh-CN' || locale === 'zh-TW';
  const commentCopy = getCloudCommentStreamCopy(locale);
  const toolbar = useCloudToolbar();
  const CommentTextarea = toolbar?.FieldTextarea ?? 'textarea';

  // FileViewer remounts for a different file, history entry, restore or remote revision.
  // A local visual save already has the committed HTML and must not re-read it.
  // Track the latest versionId in a ref so a retry after an in-place visual save reads the latest version.
  const latestVersionIdRef = useRef(versionId);
  latestVersionIdRef.current = versionId;
  const [text, setText] = useState<string>();
  useRevokedDraft(state.hasUnsavedChanges ? text : undefined, cloud.draftOwner?.appUserId, cloud.draftOwner?.workspaceId);
  const [history, setHistory] = useState<CloudVisualHistory>();
  const [previewMarkup, setPreviewMarkup] = useState<string>();
  const [previewReloadSeq, setPreviewReloadSeq] = useState(0);
  const [panelSyncVersion, setPanelSyncVersion] = useState(0);
  const [restoreScrollY, setRestoreScrollY] = useState<number>();
  const [readFailure, setReadFailure] = useState<'gone' | 'failed'>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [visualSaveFailed, setVisualSaveFailed] = useState(false);
  const savingVisual = useRef<string | undefined>(undefined);
  const [visual, setVisual] = useState(false);
  const [selected, setSelected] = useState<CloudVisualSelectedElement | null>(null);
  const [propertiesMode, setPropertiesMode] = useState<'quick' | 'full' | 'comment'>('quick');
  const [focusTextSeq, setFocusTextSeq] = useState(0);
  const [attempt, retry] = useState(0);
  const [stagedAssets, setStagedAssets] = useState<Map<string, StagedCloudVisualAsset>>(() => new Map());

  // WP3 canvas annotation state (normalized 0..1 coordinates so stage resize never distorts marks)
  const [annotateTool, setAnnotateTool] = useState<AnnotateTool>('element');
  const [annotateNote, setAnnotateNote] = useState('');
  const [submittingAnnotation, setSubmittingAnnotation] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);
  const [draftRegionNorm, setDraftRegionNorm] = useState<CloudCommentBox | null>(null);
  const [draftMarks, setDraftMarks] = useState<CloudCommentPenMark[]>([]);
  const [canvasPins, setCanvasPins] = useState<(CanvasPinLayout & { above: boolean })[]>([]);

  const surfaceRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [surfaceSize, setSurfaceSize] = useState({ width: 0, height: 0 });
  const zoomFramed = viewport !== 'desktop' || zoom !== 100;
  const hasLoadedText = text !== undefined && previewMarkup !== undefined && Boolean(history);
  const deckTemplate = speakerNotes?.deckTemplate;
  const html = /\.html?$/i.test(path);
  const slideCount = useMemo(() => {
    if (!html || source || !text || deckTemplate === undefined) return 0;
    return deckTemplate || sourceLooksLikeExportableDeck(text) ? estimateHtmlSlideCount(text) : 0;
  }, [html, source, text, deckTemplate]);
  const hasSpeakerNotesPanel = Boolean(speakerNotes && slideCount > 0);
  useEffect(() => {
    if (!zoomFramed || !hasLoadedText) return;
    const el = surfaceRef.current;
    if (!el) return;
    const notesEl = el.querySelector<HTMLElement>('[data-testid="cloud-speaker-notes-panel"]');
    const measure = () => {
      const width = Math.round(el.clientWidth || el.getBoundingClientRect().width || 0);
      const rawHeight = Math.round(el.clientHeight || el.getBoundingClientRect().height || 0);
      const notesHeight = notesEl ? Math.round(notesEl.offsetHeight || notesEl.getBoundingClientRect().height || 0) : 0;
      const height = Math.max(0, rawHeight - notesHeight);
      setSurfaceSize(prev => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (notesEl) observer.observe(notesEl);
    return () => observer.disconnect();
  }, [zoomFramed, viewport, zoom, hasLoadedText, hasSpeakerNotesPanel]);
  const composerRef = useRef<HTMLFormElement>(null);
  const drawingRef = useRef<SVGSVGElement>(null);
  const drawingScrollRef = useRef({ x: 0, y: 0 });
  const drawingPointerRef = useRef<number | null>(null);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);
  const activePenPointsRef = useRef<Array<{ x: number; y: number }> | null>(null);
  const lastPenPxRef = useRef<{ x: number; y: number } | null>(null);

  const previewRef = useRef<CloudPreviewHandle>(null);
  const stagedAssetsRef = useRef<Map<string, StagedCloudVisualAsset>>(stagedAssets);
  stagedAssetsRef.current = stagedAssets;
  const latestTextRef = useRef(text);
  latestTextRef.current = text;
  const historyRef = useRef(history);
  historyRef.current = history;
  const inlineEditDepthsRef = useRef<Set<number>>(new Set());
  const hasUnsavedChangesRef = useRef(state.hasUnsavedChanges);
  hasUnsavedChangesRef.current = state.hasUnsavedChanges;
  const activePathRef = useRef(path);
  activePathRef.current = path;

  const file = manifest.find(item => item.path === path)!;
  const markdown = /\.(md|markdown)$/i.test(path);
  const archiveImage = cloud.project.projectMode === 'archived'
    && /\.(svg|png|jpe?g|gif|webp|avif|bmp|ico)$/i.test(path);
  const binary = archiveImage || (
    !/\.(html?|md|markdown|css|tsx?|jsx?|mjs|json|svg|txt|xml|csv|ya?ml|excalidraw)$/i.test(path)
    && !file.contentType?.startsWith('text/')
  );
  const writable = !historical && !cloudProjectAccess(cloud.project).viewerOnly;
  const hasConflict = Boolean(state.conflict)
    || (state.hasUnsavedChanges && state.remoteHeadRevision !== state.headRevision);
  const canSave = writable && !saving && !agentBusy && !hasConflict;
  const sketch = useMemo(() => (isSketchJsonFileName(path) && text !== undefined
    ? parseSketchWorkspaceDocument(text) : null), [path, text]);
  const preview = html || markdown;
  const visualEditing = inspect && !source && html;
  // A local HTML snapshot advances the project version, but the live editing
  // frame still uses the same asset files. Keep it mounted with its caret and scroll.
  const previewFiles = useRef({ manifest, versionId });
  if (!visualEditing) previewFiles.current = { manifest, versionId };
  const showAnnotateControls = annotate && !source && html && !historical && Boolean(comments?.canComment);
  // A selection belongs to one editing session. Keep it across preview reloads
  // within that session, but never carry it into another mode.
  useLayoutEffect(() => {
    setSelected(null);
    setPropertiesMode('quick');
  }, [visualEditing, showAnnotateControls, path]);
  const canCommentSelection = visualEditing && !historical && !state.accessDenied
    && cloud.project.capabilities.canComment && comments?.canComment;
  const quickComment = canCommentSelection && propertiesMode === 'comment' && !!selected;
  const interactiveElementPick = visualEditing || (showAnnotateControls && annotateTool === 'element');
  // Normal HTML preview runs inside an opaque-origin sandbox (`allow-scripts` only, strictly
  // without `allow-same-origin`) so project inline/local scripts execute safely with a single CSP.
  // DOM-inspection modes (Visual Edit, Annotate, Comments, Archived, Markdown)
  // switch to the mutually exclusive scriptless `allow-same-origin` sandbox.
  const interactivePreview = html
    && !markdown
    && cloud.project.projectMode !== 'archived'
    && !inspect
    && !annotate
    && !staticPreview
    && !locateRequest;
  const activeSlideIndex = slideCount > 0 ? Math.max(0, Math.min(speakerNotes?.slideIndex ?? 0, slideCount - 1)) : 0;
  const showDeckSlideNav = slideCount > 1 && Boolean(speakerNotes);
  const position = useContext(DeckPositionContext);
  const initializedPosition = useRef(false);
  useLayoutEffect(() => {
    if (!position || !speakerNotes || historical) return;
    if (!initializedPosition.current) {
      initializedPosition.current = true;
      if (position.current?.path === path && position.current.index !== speakerNotes.slideIndex) {
        speakerNotes.onSlideIndexChange(position.current.index);
        return;
      }
    }
    if (slideCount) position.current = { path, index: activeSlideIndex };
  }, [position, speakerNotes, historical, slideCount, path, activeSlideIndex]);
  const showStaticSlideNav = !interactivePreview && showDeckSlideNav;
  const showInteractiveSlideNav = interactivePreview && showDeckSlideNav;
  const { client, project: { projectId } } = cloud;

  const fileComments = useMemo(
    () => (historical ? [] : (comments?.comments ?? []).filter(row => row.filePath === path)),
    [comments?.comments, path, historical],
  );

  const pinnedComments = useMemo(() => new Map(fileComments.map(row => [row.commentId, row])), [fileComments]);
  const focusedComment = staticPreview && !historical && focusedCommentId
    ? comments?.comments?.find(row => row.commentId === focusedCommentId && (!row.filePath || row.filePath === path))
    : undefined;
  const focusedPin = canvasPins.find(pin => pin.commentId === focusedCommentId);

  // Unconditionally reset transient annotation drafts on file switch or leaving annotate mode.
  useEffect(() => {
    setAnnotateTool('element');
    setDraftRegionNorm(null);
    setDraftMarks([]);
    setAnnotateNote('');
    setIsDrawing(false);
    drawingPointerRef.current = null;
    dragOriginRef.current = null;
    activePenPointsRef.current = null;
    lastPenPxRef.current = null;
  }, [showAnnotateControls, path, visualEditing]);

  const previewReady = text !== undefined && previewMarkup !== undefined && Boolean(history);
  useEffect(() => {
    const preview = previewRef.current;
    if (!previewReady || !preview) return;
    preview.clearLocatedOutline();
    if (locateRequest && locateRequest.commentId === focusedComment?.commentId) {
      preview.locateElement(locateRequest);
    }
  }, [locateRequest, previewReady, focusedComment?.commentId]);

  useEffect(() => {
    if (binary) return;
    const abort = new AbortController();
    stagedAssetsRef.current = new Map();
    setStagedAssets(stagedAssetsRef.current);
    const options = { versionId: latestVersionIdRef.current, signal: abort.signal };
    const prefetched = preview && attempt === 0
      ? consumePrefetchedDesignPreviewText(client.workspaceId, projectId, latestVersionIdRef.current, path)
      : undefined;
    const read = prefetched
      ? prefetched.catch(() => client.readPreviewFile(projectId, path, options).then((r: Response) => r.text()))
      : preview
        ? client.readPreviewFile(projectId, path, options).then((r: Response) => r.text())
        : controller.readFileText(path, options);
    void read.then((value: string) => {
      if (abort.signal.aborted) return;
      inlineEditDepthsRef.current.clear();
      setText(value);
      setHistory(createVisualHistory(value));
      setPreviewMarkup(value);
      setPreviewReloadSeq(n => n + 1);
      setPanelSyncVersion(n => n + 1);
      setSelected(null);
    }, (cause: unknown) => {
      if (!abort.signal.aborted) {
        setReadFailure(cause instanceof DesignCloudApiError && cause.status === 410 ? 'gone' : 'failed');
      }
    });
    return () => abort.abort();
  }, [client, projectId, controller, path, binary, preview, attempt]);

  // Live edits patch the iframe in place. Refresh its snapshot once we leave visual editing
  // so reopening the inspector retains unsaved changes without reloading on every keystroke.
  useEffect(() => {
    if (!visualEditing && text !== undefined && previewMarkup !== text) {
      setPreviewMarkup(text);
    }
  }, [visualEditing, text, previewMarkup]);

  const syncPreviewMarkupToLatest = useCallback(() => {
    if (latestTextRef.current !== undefined) {
      setPreviewMarkup(latestTextRef.current);
    }
  }, []);

  const withCleanImageSrc = useCallback(
    (el: CloudVisualSelectedElement, sourceHtml = latestTextRef.current): CloudVisualSelectedElement => {
      if (!el.isImage || !sourceHtml) return el;
      const fromSource = inspectElementInHtml(sourceHtml, el);
      return fromSource && fromSource.imageSrc !== undefined
        ? { ...el, imageSrc: fromSource.imageSrc }
        : el;
    },
    [],
  );

  const edit = useCallback((value: string, manual = false) => {
    if (!writable || saving || agentBusy) return;
    controller.setDirty(true);
    setVisual(manual);
    setVisualSaveFailed(false);
    setText(value);
    setHistory(prev => (prev ? pushVisualSnapshot(prev, value) : createVisualHistory(value)));
    if (!manual) setPreviewMarkup(value);
    setError('');
  }, [writable, saving, agentBusy, controller]);

  const save = useCallback(async (
    content: string,
    manual = visual,
    overwrite = false,
    telemetrySaveMode?: 'visual' | 'manual',
    saveOrigin?: 'visual' | 'sketch' | 'speaker_notes' | 'source',
  ) => {
    if (!writable || saving || agentBusy || controller.mutating) return false;
    if (!overwrite && hasConflict) return false;
    const isVisualSave = manual && html && !sketch && (saveOrigin === undefined || saveOrigin === 'visual');
    if (!isVisualSave) previewRef.current?.stopInlineEdit();
    if (html && !hasVisibleBodyContent(content)) {
      const promptMessage = locale === 'zh-CN'
        ? '当前保存后页面正文将没有任何可见内容，确认继续保存吗？'
        : locale === 'zh-TW'
          ? '目前儲存後頁面正文將沒有任何可見內容，確定要繼續儲存嗎？'
          : 'Saving now will leave no visible content in the page body. Save anyway?';
      const confirmed = typeof window !== 'undefined' && typeof window.confirm === 'function'
        ? window.confirm(promptMessage)
        : false;
      if (!confirmed) {
        if (isVisualSave) setVisualSaveFailed(true);
        setError(
          locale === 'zh-CN'
            ? '已取消保存空白正文。'
            : locale === 'zh-TW'
              ? '已取消儲存空白正文。'
              : 'Cancelled saving an empty page body.',
        );
        return false;
      }
    }
    if (isVisualSave) savingVisual.current = content;
    setSaving(true);
    setVisualSaveFailed(false);
    setError('');
    try {
      const currentDepth = historyRef.current?.past.length ?? 0;
      const hadInlineTextEdit = Array.from(inlineEditDepthsRef.current).some(depth => depth > 0 && depth <= currentDepth);
      // Keep local previews for undo/redo, but never upload an already committed image again.
      const staged = materializeStagedVisualAssets(content,
        Array.from(stagedAssetsRef.current.values()).filter(asset => !manifest.some(entry => entry.path === asset.path)), path);
      const expectedRevision = overwrite
        ? (state.remoteHeadRevision ?? state.headRevision ?? undefined)
        : undefined;
      await controller.saveSnapshot({
        puts: [
          { path, content: staged.html, contentType: file.contentType },
          ...staged.assetFiles,
        ],
        source: manual ? 'visual' : 'manual',
        label: path,
        ...(expectedRevision !== undefined && { expectedRevision }),
        ...(telemetrySaveMode !== undefined && { telemetrySaveMode }),
      });
      const current = historyRef.current;
      if (isVisualSave && current) {
        // Acknowledge only the submitted snapshot. Edits and undo/redo can happen
        // while the request is in flight and must remain available for the next save.
        const next = { ...current, baseHtml: staged.html };
        if (current.present === content) {
          next.present = staged.html;
          next.lastCoalesceKey = undefined;
          inlineEditDepthsRef.current.clear();
          if (staged.html !== content) setText(staged.html);
        }
        historyRef.current = next;
        setHistory(next);
        const dirty = isVisualHistoryDirty(next);
        if (controller.hasUnsavedChanges !== dirty) controller.setDirty(dirty);
        workbenchHost()?.track('element_clicked', {
          page: 'studio',
          area: 'design_editor',
          element: 'visual_save',
          work_id: cloud.project.projectId,
          option_value: hadInlineTextEdit ? 'inline_text' : 'visual',
        });
      } else {
        stagedAssetsRef.current = new Map();
        setStagedAssets(stagedAssetsRef.current);
        inlineEditDepthsRef.current.clear();
        setText(staged.html);
        setHistory(createVisualHistory(staged.html));
        setRestoreScrollY(previewRef.current?.getScrollY());
        setPreviewMarkup(staged.html);
        setPanelSyncVersion(n => n + 1);
      }
      return true;
    } catch (cause) {
      if (isVisualSave) setVisualSaveFailed(true);
      if (!(cause instanceof DesignCloudApiError && [401, 403, 404, 409, 423].includes(cause.status))) {
        setError(editorCopy[locale][4]);
      }
      return false;
    } finally {
      savingVisual.current = undefined;
      setSaving(false);
    }
  }, [
    writable, saving, agentBusy, hasConflict, html, sketch, visual, controller, path, file.contentType,
    locale, state.remoteHeadRevision, state.headRevision, manifest, cloud.project.projectId,
  ]);

  const autoSaveVisual = useEffectEvent(() => {
    if (text !== undefined && controller.hasUnsavedChanges) void save(text, true, false, undefined, 'visual');
  });
  const autoSavePending = visual && html && !sketch && state.hasUnsavedChanges && !visualSaveFailed
    && !state.busy && !state.accessDenied && canSave;
  useEffect(() => {
    if (!autoSavePending) return;
    const timer = window.setTimeout(autoSaveVisual, 600);
    return () => window.clearTimeout(timer);
  }, [autoSavePending, text]);

  const updateVisualHistory = useCallback((next: CloudVisualHistory) => {
    historyRef.current = next;
    setHistory(next);
    setText(next.present);
    setVisual(true);
    setVisualSaveFailed(false);
    setError('');
    // Undoing to the previous base during a save still requires a follow-up write.
    controller.setDirty(savingVisual.current !== undefined || isVisualHistoryDirty(next));
  }, [controller]);

  const handleApplyVisualPatch = useCallback((patch: CloudVisualPatch, options?: CloudVisualApplyOptions & { isInlineText?: boolean }) => {
    if (!writable || agentBusy || !history) return;
    const targetSelector = options?.target?.selector ?? selected?.selector;
    const targetElementId = options?.target ? options.target.elementId : selected?.elementId;
    if (!targetSelector) return;
    const { html: nextHtml, applied } = applyVisualPatchToHtml(history.present, targetSelector, patch, targetElementId);
    if (!applied) return;
    const previous = savingVisual.current === history.present ? { ...history, lastCoalesceKey: undefined } : history;
    const nextHistory = pushVisualSnapshot(previous, nextHtml, { coalesceKey: options?.coalesceKey });
    const nextDepth = nextHistory.past.length;
    for (const depth of Array.from(inlineEditDepthsRef.current)) {
      if (depth >= nextDepth) inlineEditDepthsRef.current.delete(depth);
    }
    if (options?.isInlineText) inlineEditDepthsRef.current.add(nextDepth);
    updateVisualHistory(nextHistory);
    if (options?.skipLiveDom) {
      if (selected?.selector === targetSelector && selected?.elementId === targetElementId && patch.text !== undefined) {
        const compact = patch.text.replace(/\s+/g, ' ').trim();
        setSelected(prev => (prev ? { ...prev, text: patch.text!, label: compact ? compact.slice(0, 48) : prev.tagName } : null));
        setPanelSyncVersion(n => n + 1);
      }
      return;
    }
    const liveResult = previewRef.current?.applyLivePatch(targetSelector, targetElementId, patch) ?? { applied: false, element: null };
    if (!liveResult.applied) {
      setRestoreScrollY(previewRef.current?.getScrollY()); setPreviewMarkup(nextHtml); setPreviewReloadSeq(n => n + 1);
    }
    if (selected?.selector !== targetSelector || selected?.elementId !== targetElementId) return;
    if (patch.delete) { setSelected(null); setPanelSyncVersion(n => n + 1); return; }
    if (liveResult.element) { setSelected(withCleanImageSrc(liveResult.element, nextHtml)); return; }
    setSelected(prev => (prev ? inspectElementInHtml(nextHtml, prev) ?? prev : null));
  }, [writable, agentBusy, selected, history, updateVisualHistory, withCleanImageSrc]);

  const handleUndo = useCallback(() => {
    if (!writable || agentBusy || !history || !canUndoVisualHistory(history)) return;
    previewRef.current?.stopInlineEdit();
    const nextHistory = undoVisualHistory(history);
    updateVisualHistory(nextHistory);
    setRestoreScrollY(previewRef.current?.getScrollY());
    setPreviewMarkup(nextHistory.present); setPreviewReloadSeq(n => n + 1); setPanelSyncVersion(n => n + 1);
    setSelected(prev => inspectElementInHtml(nextHistory.present, prev));
  }, [writable, agentBusy, history, updateVisualHistory]);

  const handleRedo = useCallback(() => {
    if (!writable || agentBusy || !history || !canRedoVisualHistory(history)) return;
    previewRef.current?.stopInlineEdit();
    const nextHistory = redoVisualHistory(history);
    updateVisualHistory(nextHistory);
    setRestoreScrollY(previewRef.current?.getScrollY());
    setPreviewMarkup(nextHistory.present); setPreviewReloadSeq(n => n + 1); setPanelSyncVersion(n => n + 1);
    setSelected(prev => inspectElementInHtml(nextHistory.present, prev));
  }, [writable, agentBusy, history, updateVisualHistory]);

  const handleDiscardConflict = useCallback(() => {
    if (saving || !hasConflict) return;
    previewRef.current?.stopInlineEdit();
    stagedAssetsRef.current = new Map();
    setStagedAssets(stagedAssetsRef.current);
    inlineEditDepthsRef.current.clear();
    controller.setDirty(false);
    setError('');
    onReload();
  }, [saving, controller, hasConflict, onReload]);

  const handleUploadImage = useCallback(async (uploadFile: File): Promise<string | null> => {
    const staged = await stageUploadedVisualImage(uploadFile);
    const next = new Map(stagedAssetsRef.current);
    next.set(staged.path, staged);
    stagedAssetsRef.current = next;
    setStagedAssets(next);
    return ownerRelativeAssetPath(path, staged.path);
  }, [path]);

  const getStagedAsset = useCallback(
    (projectPath: string) => stagedAssetsRef.current.get(projectPath),
    [],
  );

  const handleVisualShortcut = useCallback((action: VisualShortcutAction, event?: KeyboardEvent) => {
    if (!inspect || source || !html || !writable) return;
    if (action === 'delete') {
      if (!selected || selected.canDelete === false || quickComment || focusedComment || agentBusy || state.accessDenied) return;
      event?.preventDefault();
      handleApplyVisualPatch({ delete: true });
      return;
    }
    if (action === 'save') {
      if (state.hasUnsavedChanges && latestTextRef.current !== undefined) {
        void save(latestTextRef.current, visual, false);
      }
      return;
    }
    if (action === 'undo') {
      handleUndo();
    } else if (action === 'redo') {
      handleRedo();
    }
  }, [inspect, source, html, writable, state.hasUnsavedChanges, visual, save, handleUndo, handleRedo,
    selected, quickComment, focusedComment, agentBusy, state.accessDenied, handleApplyVisualPatch]);

  // Keyboard shortcuts for Visual Edit mode on parent window (iframe window delegates to the same handler).
  useEffect(() => {
    if (!inspect || source || !html || !writable) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isVisualDeleteKey(event) && event.target instanceof Node && surfaceRef.current?.contains(event.target)) {
        handleVisualShortcut('delete', event);
        return;
      }
      if (!(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      if (key === 's') {
        event.preventDefault();
        handleVisualShortcut('save');
        return;
      }
      const activeTag = (event.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (activeTag === 'input' || activeTag === 'textarea' || activeTag === 'select') return;
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        handleVisualShortcut('undo');
      } else if ((key === 'z' && event.shiftKey) || key === 'y') {
        event.preventDefault();
        handleVisualShortcut('redo');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspect, source, html, writable, handleVisualShortcut]);

  const stepStaticSlide = useCallback((delta: number) => {
    if (!speakerNotes || slideCount < 2) return;
    const nextIndex = Math.max(0, Math.min(activeSlideIndex + delta, slideCount - 1));
    if (nextIndex === activeSlideIndex) return;
    onDismissComment?.();
    setSelected(null);
    setDraftRegionNorm(null);
    setDraftMarks([]);
    setAnnotateNote('');
    setIsDrawing(false);
    dragOriginRef.current = null;
    activePenPointsRef.current = null;
    lastPenPxRef.current = null;
    speakerNotes.onSlideIndexChange(nextIndex);
  }, [speakerNotes, slideCount, activeSlideIndex, onDismissComment]);

  const stepInteractiveSlide = useCallback((delta: number) => {
    if (!speakerNotes || slideCount < 2) return;
    const nextIndex = Math.max(0, Math.min(activeSlideIndex + delta, slideCount - 1));
    if (nextIndex === activeSlideIndex) return;
    const frameWin = previewRef.current?.getIframe()?.contentWindow;
    try {
      frameWin?.postMessage({ type: 'od:preview-step-slide', index: nextIndex, delta }, '*');
    } catch {
      // Opaque sandbox frame may have unmounted mid-navigation.
    }
    speakerNotes.onSlideIndexChange(nextIndex);
  }, [speakerNotes, slideCount, activeSlideIndex]);

  const pointerOutsideEditor = useRef(false);
  // Allow keyboard slide flipping for multi-slide decks in both interactive preview (ODC-66/174)
  // and static Comment / Visual Edit mode (OPEND-8428).
  useEffect(() => {
    if (!showDeckSlideNav) return;
    const editor = surfaceRef.current?.closest('[data-embedded]') ?? surfaceRef.current;
    if (!editor) return;
    // Clicking non-focusable history text can leave the next key targeted at body.
    const trackPointer = (event: PointerEvent) => {
      pointerOutsideEditor.current = !editor.contains(event.target as Node);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      const delta = slideKeyDelta(event);
      if (!delta) return;
      const target = event.target instanceof Element && event.target !== document.body
        ? event.target : document.activeElement;
      if (!target || target === document.body) {
        if (pointerOutsideEditor.current) return;
      } else if (!editor.contains(target)) return;
      event.preventDefault();
      if (interactivePreview) stepInteractiveSlide(delta);
      else stepStaticSlide(delta);
    };
    document.addEventListener('pointerdown', trackPointer, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', trackPointer, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showDeckSlideNav, interactivePreview, stepInteractiveSlide, stepStaticSlide]);

  const handlePinsLayout = useCallback((pins: CanvasPinLayout[], brokenIds: Set<string>) => {
    const { toStage } = cloudAnnotationMapper(stageRef.current, previewRef.current?.getIframe() ?? null);
    const midline = (stageRef.current?.clientHeight ?? 0) / 2;
    setCanvasPins(pins.map(pin => {
      const point = toStage(pin);
      return { ...pin, ...point, above: point.y > midline };
    }));
    onBrokenAnchorsChange?.(brokenIds);
  }, [onBrokenAnchorsChange]);

  const drawingOffset = useCallback(() => {
    const frame = previewRef.current?.getIframe();
    const win = frame?.contentWindow;
    if (!frame || !win) return { x: 0, y: 0 };
    const { toStage } = cloudAnnotationMapper(stageRef.current, frame);
    const origin = toStage({ x: 0, y: 0 });
    const point = toStage({ x: drawingScrollRef.current.x - win.scrollX, y: drawingScrollRef.current.y - win.scrollY });
    return { x: point.x - origin.x, y: point.y - origin.y };
  }, []);

  const getStageRelativePoint = useCallback((event: PointerEvent) => {
    const stage = stageRef.current!;
    const frame = previewRef.current!.getIframe()!;
    const { toStage } = cloudAnnotationMapper(stage, frame);
    const point = toStage({ x: event.clientX, y: event.clientY });
    const offset = drawingOffset();
    const width = Math.max(1, stage.clientWidth);
    const height = Math.max(1, stage.clientHeight);
    const x = Math.max(0, Math.min(width, point.x - offset.x));
    const y = Math.max(0, Math.min(height, point.y - offset.y));
    return { x, y, nx: x / width, ny: y / height, width, height };
  }, [drawingOffset]);

  const handleOverlayPointerDown = useEffectEvent((event: PointerEvent) => {
    if (submittingAnnotation || event.button !== 0 || drawingPointerRef.current !== null) return;
    if (annotateTool === 'pen' && !writable) return;
    const doc = event.currentTarget as Document;
    const root = doc.documentElement;
    if (event.clientX >= root.clientWidth || event.clientY >= root.clientHeight) return;
    event.preventDefault();
    onDismissComment?.();
    if (!root.hasPointerCapture?.(event.pointerId)) root.setPointerCapture?.(event.pointerId);
    drawingPointerRef.current = event.pointerId;
    if (annotateTool === 'region' || !draftMarks.length) {
      drawingScrollRef.current = previewRef.current?.getScrollPosition() ?? { x: 0, y: 0 };
      if (drawingRef.current) drawingRef.current.style.transform = '';
    }
    const pt = getStageRelativePoint(event);
    setIsDrawing(true);
    if (annotateTool === 'region') {
      dragOriginRef.current = { x: pt.nx, y: pt.ny };
      setDraftRegionNorm({ x: pt.nx, y: pt.ny, width: 0, height: 0 });
    } else if (annotateTool === 'pen') {
      const first = { x: pt.nx, y: pt.ny };
      activePenPointsRef.current = [first];
      lastPenPxRef.current = { x: pt.x, y: pt.y };
      setDraftMarks(prev => [...prev, { kind: 'pen', points: [first] }]);
    }
  });

  const handleOverlayPointerMove = useEffectEvent((event: PointerEvent) => {
    if (drawingPointerRef.current !== event.pointerId) return;
    const pt = getStageRelativePoint(event);
    if (annotateTool === 'region' && dragOriginRef.current) {
      const origin = dragOriginRef.current;
      setDraftRegionNorm({
        x: Math.min(origin.x, pt.nx),
        y: Math.min(origin.y, pt.ny),
        width: Math.abs(pt.nx - origin.x),
        height: Math.abs(pt.ny - origin.y),
      });
    } else if (annotateTool === 'pen' && activePenPointsRef.current) {
      const lastPx = lastPenPxRef.current;
      if (lastPx && Math.hypot(pt.x - lastPx.x, pt.y - lastPx.y) < 2) return;
      lastPenPxRef.current = { x: pt.x, y: pt.y };
      activePenPointsRef.current.push({ x: pt.nx, y: pt.ny });
      const snapshot = [...activePenPointsRef.current];
      setDraftMarks(prev => {
        if (prev.length === 0) return [{ kind: 'pen', points: snapshot }];
        return [...prev.slice(0, -1), { kind: 'pen', points: snapshot }];
      });
    }
  });

  const handleOverlayPointerUp = useEffectEvent((event: PointerEvent) => {
    if (drawingPointerRef.current !== event.pointerId) return;
    drawingPointerRef.current = null;
    const pt = getStageRelativePoint(event);
    setIsDrawing(false);
    if (annotateTool === 'region' && dragOriginRef.current) {
      dragOriginRef.current = null;
      setDraftRegionNorm(prev => (
        prev && prev.width * pt.width >= 6 && prev.height * pt.height >= 6 ? prev : null
      ));
    } else if (annotateTool === 'pen' && activePenPointsRef.current) {
      activePenPointsRef.current = null;
      lastPenPxRef.current = null;
      setDraftMarks(prev => sanitizePenMarks(prev));
    }
  });

  // Keep native scrolling and scrollbar hit testing inside the static preview.
  // The SVG only paints the marks; pointer capture keeps drags in the frame.
  const drawingEnabled = showAnnotateControls && annotateTool !== 'element';
  useLayoutEffect(() => {
    const frame = previewRef.current?.getIframe();
    if (!drawingEnabled || !frame) return;
    const down = (event: PointerEvent) => handleOverlayPointerDown(event);
    const move = (event: PointerEvent) => handleOverlayPointerMove(event);
    const up = (event: PointerEvent) => handleOverlayPointerUp(event);
    let detach: (() => void) | undefined;
    const attach = () => {
      detach?.();
      const doc = frame.contentDocument;
      if (doc?.URL !== 'about:srcdoc') return;
      const style = doc.createElement('style');
      style.textContent = ':root, :root body, :root body * { cursor: crosshair !important; user-select: none !important; touch-action: pinch-zoom; }';
      doc.head.append(style);
      const syncDrawing = () => {
        if (!drawingRef.current) return;
        const { x, y } = drawingOffset();
        drawingRef.current.style.transform = `translate(${x}px, ${y}px)`;
      };
      doc.addEventListener('pointerdown', down, true);
      doc.addEventListener('pointermove', move, true);
      doc.addEventListener('pointerup', up, true);
      doc.addEventListener('pointercancel', up, true);
      const win = frame.contentWindow;
      win?.addEventListener('scroll', syncDrawing, { passive: true });
      detach = () => {
        style.remove();
        doc.removeEventListener('pointerdown', down, true);
        doc.removeEventListener('pointermove', move, true);
        doc.removeEventListener('pointerup', up, true);
        doc.removeEventListener('pointercancel', up, true);
        win?.removeEventListener('scroll', syncDrawing);
      };
    };
    attach();
    frame.addEventListener('load', attach);
    return () => {
      frame.removeEventListener('load', attach);
      detach?.();
    };
  }, [drawingEnabled, previewReady, previewReloadSeq, drawingOffset]);

  const getStageViewport = useCallback(() => {
    const iframe = previewRef.current?.getIframe() ?? null;
    const stageRect = stageRef.current?.getBoundingClientRect();
    const width = Math.max(1, Math.round(iframe?.clientWidth || stageRect?.width || 1024));
    const height = Math.max(1, Math.round(iframe?.clientHeight || stageRect?.height || 640));
    const { toFrame } = cloudAnnotationMapper(stageRef.current, iframe);
    const regionPixels = (region: CloudCommentBox) => {
      const start = toFrame(region);
      const end = toFrame({ x: region.x + region.width, y: region.y + region.height });
      return {
        x: Math.round(start.x * width),
        y: Math.round(start.y * height),
        width: Math.round((end.x - start.x) * width),
        height: Math.round((end.y - start.y) * height),
      };
    };
    return { iframe, width, height, toFrame, regionPixels };
  }, []);

  const hasAnnotateAnchor = quickComment || (showAnnotateControls && !isDrawing && (
    (annotateTool === 'element' && Boolean(selected))
    || (annotateTool === 'region' && Boolean(draftRegionNorm))
    || (annotateTool === 'pen' && draftMarks.length > 0)
  ));

  useLayoutEffect(() => {
    if (quickComment) composerRef.current?.querySelector('textarea')?.focus({ preventScroll: true });
  }, [quickComment]);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    const composer = composerRef.current;
    const iframe = previewRef.current?.getIframe();
    if (!hasAnnotateAnchor || focusedComment || !stage || !composer || !iframe) return;

    const updatePosition = () => {
      const width = stage.clientWidth;
      const height = stage.clientHeight;
      let left, right, top, bottom;
      if (annotateTool === 'element' && selected) {
        const rect = previewRef.current?.getElementRect(selected.selector, selected.elementId) ?? selected.rect;
        const { toStage } = cloudAnnotationMapper(stage, iframe);
        ({ x: left, y: top } = toStage(rect));
        ({ x: right, y: bottom } = toStage({ x: rect.x + rect.width, y: rect.y + rect.height }));
      } else {
        // The drawing overlay uses a normalized 0–1 viewBox.
        const box = drawingRef.current?.getBBox();
        if (!box) return;
        const offset = drawingOffset();
        left = box.x * width + offset.x;
        right = (box.x + box.width) * width + offset.x;
        top = box.y * height + offset.y;
        bottom = (box.y + box.height) * height + offset.y;
      }

      const gap = 8;
      const halfWidth = composer.offsetWidth / 2;
      const panelHeight = composer.offsetHeight;
      const below = height - bottom;
      const above = below < panelHeight + gap * 2 && top > below;
      const y = above ? top - panelHeight - gap : bottom + gap;
      const center = (left + right) / 2;
      composer.style.left = `${Math.max(gap + halfWidth, Math.min(center, width - halfWidth - gap))}px`;
      composer.style.top = `${Math.max(gap, Math.min(y, height - panelHeight - gap))}px`;
    };

    updatePosition();
    const observer = new ResizeObserver(updatePosition);
    observer.observe(stage);
    observer.observe(composer);
    const win = iframe.contentWindow;
    win?.addEventListener('scroll', updatePosition, true);
    win?.addEventListener('resize', updatePosition);
    return () => {
      observer.disconnect();
      win?.removeEventListener('scroll', updatePosition, true);
      win?.removeEventListener('resize', updatePosition);
    };
  }, [hasAnnotateAnchor, focusedComment, annotateTool, selected, draftRegionNorm, draftMarks, drawingOffset]);

  const submitAnnotatedComment = useCallback(async (sendImmediately: boolean) => {
    if (!hasAnnotateAnchor || submittingAnnotation || !annotateNote.trim()) return;
    const submitPath = path;
    const { iframe, width: vw, height: vh, toFrame, regionPixels } = getStageViewport();
    const scrollPos = annotateTool === 'element'
      ? previewRef.current?.getScrollPosition() ?? { x: 0, y: 0 }
      : drawingScrollRef.current;

    let target: PreviewCommentTarget | null = null;
    let highlightBox: CloudCommentBox | undefined;
    let highlightMarks: CloudCommentPenMark[] | undefined;
    const anchorExtra: Record<string, unknown> = {
      viewport: { width: vw, height: vh },
      scroll: scrollPos,
      ...(slideCount > 1 ? { slideIndex: activeSlideIndex } : {}),
    };

    if (annotateTool === 'element' && selected) {
      const liveRect = previewRef.current?.getElementRect(selected.selector, selected.elementId) ?? selected.rect;
      target = { ...toCommentTarget(submitPath, selected), position: liveRect };
      highlightBox = liveRect;
    } else if (annotateTool === 'region' && draftRegionNorm) {
      const regionBox = regionPixels(draftRegionNorm);
      target = {
        filePath: submitPath,
        selector: 'body',
        elementId: `region-${regionBox.x}-${regionBox.y}`,
        label: `${commentCopy.modeRegion} (${regionBox.width}×${regionBox.height})`,
        text: '',
        htmlHint: 'region',
        position: regionBox,
      };
      highlightBox = regionBox;
      anchorExtra.region = regionBox;
    } else if (annotateTool === 'pen' && draftMarks.length > 0) {
      const cleanMarks = sanitizePenMarks(draftMarks.map(mark => ({ ...mark, points: mark.points.map(toFrame) })));
      if (cleanMarks.length === 0) return;
      const firstPt = cleanMarks[0]!.points[0]!;
      const box: CloudCommentBox = {
        x: Math.round(firstPt.x * vw),
        y: Math.round(firstPt.y * vh),
        width: 24,
        height: 24,
      };
      target = {
        filePath: submitPath,
        selector: 'body',
        elementId: `draw-${box.x}-${box.y}`,
        label: `${commentCopy.modePen} (${cleanMarks.length})`,
        text: '',
        htmlHint: 'drawing',
        position: box,
      };
      highlightMarks = cleanMarks;
      anchorExtra.annotation = { marks: cleanMarks };
    }
    if (!target) return;

    setSubmittingAnnotation(true);
    try {
      const previewDataUrl = await capturePreview(iframe, {
        scroll: scrollPos,
        ...(highlightBox && { box: highlightBox }),
        ...(highlightMarks && { marks: highlightMarks }),
      });
      if (activePathRef.current !== submitPath) return;
      const saved = await comments.mutate(undefined, 'save', annotateNote, target, { previewDataUrl, anchorExtra });
      if (!saved) return;
      setAnnotateNote('');
      setDraftRegionNorm(null);
      setDraftMarks([]);
      setSelected(null);
      onPinClick?.(saved.commentId);

      // Use the server record directly. Sending must not depend on list refresh or pin focus.
      if (sendImmediately && onSendBatchToAi) {
        const batch = buildDesignCommentBatchHandoff({
          workspaceId: comments.workspaceId ?? cloud.project.workspaceId,
          projectId,
          projectRevision: cloud.project.headRevision,
          comments: [saved],
          selectedIds: [saved.commentId],
          client,
        });
        try {
          if (batch && (await onSendBatchToAi(batch, true))?.handled) return;
        } catch {
          // The comment already exists. Only the AI request failed.
        }
        if (toolbar) toolbar.showToast(commentCopy.notSentToAi, 'error');
        else setError(commentCopy.notSentToAi);
      }
    } finally {
      setSubmittingAnnotation(false);
    }
  }, [
    hasAnnotateAnchor, submittingAnnotation, annotateNote, annotateTool, selected,
    draftRegionNorm, draftMarks, path, getStageViewport, commentCopy.modeRegion, commentCopy.modePen,
    capturePreview, comments, onPinClick, slideCount, activeSlideIndex, onSendBatchToAi,
    cloud.project, projectId, client, toolbar, commentCopy.notSentToAi,
  ]);

  const captureCurrentScreenshot = useCallback<ScreenshotCapture>(async () => {
    const frame = previewRef.current?.getIframe();
    const surface = surfaceRef.current;
    if (!preview || source || !frame || !surface) return null;
    const geometry = previewScreenshotGeometry(frame, surface);
    if (!geometry) return null;
    const { clip, origin } = geometry;
    const dataUrl = interactivePreview
      ? await requestPreviewScreenshot(frame, clip)
      : await capturePreview(frame, { clip });
    if (!dataUrl || frame !== previewRef.current?.getIframe()) return null;
    return { dataUrl, viewport: { width: clip.width, height: clip.height }, origin };
  }, [preview, source, interactivePreview, capturePreview]);

  if (binary) {
    const url = controller.buildFileUrl(path, { versionId });
    return (
      <div className={styles.surface}>
        {cloud.project.projectMode === 'archived' && (
          <p className={styles.notice}>
            <bdi>{path}</bdi> · {file.sizeBytes} B · {file.contentType || 'application/octet-stream'}
          </p>
        )}
        {(archiveImage || file.contentType?.startsWith('image/'))
          && <CloudImage cloud={cloud} manifest={manifest} path={path} versionId={versionId} />}
        <a href={url} download={path.split('/').pop()}>{t('fileViewer.download')}</a>
      </div>
    );
  }

  if (text === undefined || previewMarkup === undefined || !history) {
    return (
      <div className={styles.notice}>
        {readFailure ? (
          <span role="alert">
            {readFailure === 'gone' ? editorCopy[locale][2] : t('fileViewer.versions.previewFailed')}
            <Button size="xs" variant="ghost" onClick={() => { setReadFailure(undefined); retry(n => n + 1); }}>{t('preview.retry')}</Button>
          </span>
        ) : t('common.loading')}
      </div>
    );
  }

  const previewContent = visualEditing ? previewMarkup : text;
  const visualCopy = getCloudVisualEditCopy(locale);
  const canUndo = canUndoVisualHistory(history);
  const canRedo = canRedoVisualHistory(history);
  const desktopDeck = viewport === 'desktop' && slideCount > 0;
  const targetViewportWidth = viewport === 'mobile' ? 390 : viewport === 'tablet' ? 768 : 1280;
  const deckHeight = 720;
  const availableWidth = Math.max(1, surfaceSize.width - 24);
  const availableHeight = Math.max(1, surfaceSize.height - 24);
  const scaleX = availableWidth / targetViewportWidth;
  const fitScale = surfaceSize.width <= 0 ? 1
    : desktopDeck ? Math.min(1, scaleX, surfaceSize.height > 0 ? availableHeight / deckHeight : 1)
    : Math.max(0.25, Math.min(1, Number(scaleX.toFixed(3))));
  const effectiveScale = zoom === 'fit' ? fitScale : zoom / 100;
  // At 1:1 a fitted deck still needs its authored aspect ratio instead of stretching to the pane.
  const fixedStage = effectiveScale !== 1 || (desktopDeck && zoom === 'fit');
  const isViewportFramed = preview && !source && (viewport !== 'desktop' || fixedStage);
  const stageLayoutWidth = targetViewportWidth;
  const stageLayoutHeight = desktopDeck ? deckHeight
    : surfaceSize.height > 0
      ? Math.max(viewport === 'mobile' ? 844 : 720, Math.round(availableHeight / Math.min(1, effectiveScale)))
      : (viewport === 'mobile' ? 844 : viewport === 'tablet' ? 1024 : 720);
  const stageStyle: CSSProperties | undefined = fixedStage
    ? {
        width: `${stageLayoutWidth}px`,
        height: `${stageLayoutHeight}px`,
        transform: `scale(${effectiveScale})`,
        marginRight: `${Math.round(stageLayoutWidth * effectiveScale) - stageLayoutWidth}px`,
        marginBottom: `${Math.round(stageLayoutHeight * effectiveScale) - stageLayoutHeight + 12}px`,
        '--stage-scale': String(effectiveScale),
      } as CSSProperties
    : undefined;
  const penReadOnlyLabel = isZh ? '只读模式：无法进行涂鸦标注' : 'Read-only: drawing is disabled';
  const renderSlideNavControls = (testId: string, onStep: (delta: number) => void) => (
    <div
      className={styles.slideNavGroup}
      role="group"
      data-testid={testId}
      aria-label={t('fileViewer.slideNav')}
    >
      <Button
        size="xs"
        variant="ghost"
        type="button"
        icon={<ChevronLeft size={14} />}
        aria-label={t('fileViewer.previousSlide')}
        data-testid="cloud-slide-prev"
        disabled={activeSlideIndex <= 0}
        onClick={() => onStep(-1)}
      />
      <span className={styles.slideNavCounter} data-testid="cloud-slide-counter">
        {activeSlideIndex + 1} / {slideCount}
      </span>
      <Button
        size="xs"
        variant="ghost"
        type="button"
        icon={<ChevronRight size={14} />}
        aria-label={t('fileViewer.nextSlide')}
        data-testid="cloud-slide-next"
        disabled={activeSlideIndex >= slideCount - 1}
        onClick={() => onStep(1)}
      />
    </div>
  );

  return (
    <>
      {visualEditing && writable && props.visualHistoryHost && createPortal(
        <>
          <CloudToolbarButton label={visualCopy.undo} icon={<RiArrowGoBackLine />}
            disabled={!canUndo || agentBusy || !!quickComment} onClick={handleUndo} />
          <CloudToolbarButton label={visualCopy.redo} icon={<RiArrowGoForwardLine />}
            disabled={!canRedo || agentBusy || !!quickComment} onClick={handleRedo} />
        </>,
        props.visualHistoryHost,
      )}
      <div
        ref={surfaceRef}
        className={styles.surface}
        data-viewport-framed={isViewportFramed ? 'true' : undefined}
      >
        {error && <div role="alert" className={styles.notice}>{error}</div>}
        {sketch && writable && !source ? (
          <SketchEditor
            fileName={path}
            scene={sketch.scene}
            legacyItems={sketch.items}
            dirty={state.hasUnsavedChanges}
            saving={saving}
            onSceneChange={(scene: unknown) => edit(serializeExcalidrawSketchScene(scene, path), true)}
            onSave={(scene: unknown) => save(scene ? serializeExcalidrawSketchScene(scene, path) : text, true, false, undefined, 'sketch')}
          />
        ) : preview && !source ? (
          <div
            ref={stageRef}
            className={styles.stage}
            data-testid="cloud-preview-stage"
            data-viewport={viewport}
            data-zoom={String(zoom)}
            data-zoomed={fixedStage ? 'true' : undefined}
            style={stageStyle}
          >
            {(showAnnotateControls || showStaticSlideNav) && (
              <div className={styles.annotateBar} data-testid={showAnnotateControls ? 'cloud-annotate-toolbar' : 'cloud-static-slide-nav'}>
                <div className={styles.row}>
                  {showAnnotateControls && (
                    <div className={styles.row} role="group" aria-label={commentCopy.annotate}>
                      {([
                        ['element', commentCopy.modeElement, RiCursorLine],
                        ['region', commentCopy.modeRegion, RiRectangleLine],
                        ['pen', commentCopy.modePen, RiMarkupLine],
                      ] as const).map(([tool, label, Icon]) => {
                        const penBlocked = tool === 'pen' && !writable;
                        return (
                          <CloudTooltip key={tool} label={penBlocked ? penReadOnlyLabel : undefined}>
                            <Button size="xs" variant="ghost"
                              icon={<Icon />}
                              type="button"
                              data-testid={`cloud-annotate-tool-${tool}`}
                              disabled={submittingAnnotation || penBlocked}
                              aria-label={penBlocked ? penReadOnlyLabel : undefined}
                              aria-pressed={annotateTool === tool}
                              onClick={() => {
                                if (penBlocked) return;
                                onDismissComment?.();
                                setAnnotateTool(tool);
                                setSelected(null);
                                setDraftRegionNorm(null);
                                setDraftMarks([]);
                                setIsDrawing(false);
                              }}
                            >
                              {label}
                            </Button>
                          </CloudTooltip>
                        );
                      })}
                      {(draftRegionNorm || draftMarks.length > 0) && (
                        <Button size="xs" variant="ghost"
                          type="button"
                          onClick={() => {
                            setDraftRegionNorm(null);
                            setDraftMarks([]);
                          }}
                        >
                          {commentCopy.clearDrawing}
                        </Button>
                      )}
                    </div>
                  )}
                  {showAnnotateControls && showStaticSlideNav && (
                    <span className={styles.annotateDivider} aria-hidden="true" />
                  )}
                  {showStaticSlideNav && renderSlideNavControls('cloud-static-slide-nav-controls', stepStaticSlide)}
                </div>
              </div>
            )}
            {showInteractiveSlideNav && (
              <div
                className={`${styles.annotateBar} ${styles.slideNavFloating}`}
                data-testid="cloud-interactive-slide-nav"
              >
                <div className={styles.row}>
                  {renderSlideNavControls('cloud-interactive-slide-nav-controls', stepInteractiveSlide)}
                </div>
              </div>
            )}
            <CloudPreview
              ref={previewRef} {...props} {...previewFiles.current} captureCurrentScreenshot={captureCurrentScreenshot}
              interactivePreview={interactivePreview} slideCount={slideCount}
              onStepSlide={showStaticSlideNav ? stepStaticSlide : undefined}
              visualEdit={visualEditing} canInlineEdit={visualEditing && !quickComment && writable && !agentBusy}
              inspect={interactiveElementPick && !submittingAnnotation} fileComments={fileComments}
              markup={markdown ? wrapMarkdownDocument(previewContent, path) : previewContent}
              reloadSeq={previewReloadSeq} stagedAssets={stagedAssets} getStagedAsset={getStagedAsset}
              selectedSelector={focusedComment ? undefined : selected?.selector}
              selectedElementId={selected?.elementId} restoreScrollY={restoreScrollY}
              onSyncPreviewMarkup={syncPreviewMarkupToLatest} onShortcut={handleVisualShortcut}
              onPinsLayout={handlePinsLayout}
              onInlineText={(selector, elementId, nextText) => handleApplyVisualPatch(
                { text: nextText }, { coalesceKey: `${selector}:text`, target: { selector, elementId }, skipLiveDom: true, isInlineText: true },
              )}
              onInlineEnd={changed => {
                if (!changed) return;
                const depth = historyRef.current?.past.length ?? 0;
                if (depth > 0) inlineEditDepthsRef.current.add(depth);
                workbenchHost()?.track('element_clicked', {
                  page: 'studio',
                  area: 'design_editor',
                  element: 'inline_text_edit',
                  work_id: cloud.project.projectId,
                  option_value: 'inline_text',
                });
              }}
              onFocusPanelText={() => { setPropertiesMode('full'); setFocusTextSeq(n => n + 1); }}
              onSelect={(element, fromHydration) => {
                setSelected(withCleanImageSrc(element));
                setPanelSyncVersion(n => n + 1);
                if (!fromHydration) {
                  if (focusedCommentId) onDismissComment?.();
                  if (!quickComment) setPropertiesMode('quick');
                }
              }}
            />

            {visualEditing && !quickComment && (
              <div className={styles.visualLayer}>
                <CloudVisualEditPanel
                  selected={selected} focusTextSeq={focusTextSeq} onClose={() => setPropertiesMode('quick')}
                  quick={propertiesMode !== 'full' ? {
                    previewRef, surfaceRef, scale: effectiveScale,
                    showSelectionHint: !canUndo && !canRedo,
                    comment: canCommentSelection ? {
                      label: commentCopy.addCommentTitle,
                      onClick: () => setPropertiesMode('comment'),
                    } : undefined,
                    onExpand: () => {
                      const rect = selected && previewRef.current?.getElementRect(selected.selector, selected.elementId);
                      if (selected && rect) setSelected({ ...selected, rect });
                      setPropertiesMode('full');
                    },
                  } : undefined}
                  syncVersion={panelSyncVersion} writable={writable} dirty={state.hasUnsavedChanges}
                  saving={saving} conflict={hasConflict} saveFailed={visualSaveFailed || Boolean(state.busy)} agentBusy={agentBusy}
                  onPreviewColor={patch => {
                    if (selected && writable && !agentBusy) {
                      previewRef.current?.applyLivePatch(selected.selector, selected.elementId, patch);
                    }
                  }}
                  onApplyPatch={handleApplyVisualPatch} onUploadImage={handleUploadImage}
                  onDiscard={handleDiscardConflict}
                  onSave={overwrite => void save(text, true, overwrite)}
                />
              </div>
            )}

            {staticPreview && html && !historical && canvasPins.length > 0 && (
              <div className={styles.pinLayer} aria-label={commentCopy.title}>
                {canvasPins.map(pin => {
                  const row = pinnedComments.get(pin.commentId);
                  if (!row) return null;
                  const status = row.status === 'resolved' ? commentCopy.resolved : commentCopy.filterOpen;
                  return <Button size="xs" variant="plain"
                    key={pin.commentId}
                    type="button"
                    data-testid={`cloud-canvas-pin-${pin.commentId}`}
                    data-status={row.status}
                    aria-label={`${commentCopy.title} · ${row.authorDisplayName} · ${status} · ${pin.label}`}
                    aria-expanded={focusedCommentId === pin.commentId}
                    className={styles.pinMarker}
                    style={{ left: `${pin.x}px`, top: `${pin.y}px` }}
                    onClick={() => focusedCommentId === pin.commentId ? onDismissComment?.() : onPinClick?.(pin.commentId)}
                  >
                    <CommentAvatar author={row} size={28} />
                  </Button>;
                })}
              </div>
            )}

            {drawingEnabled && (
              <svg
                ref={drawingRef}
                className={styles.annotateOverlay}
                data-testid="cloud-annotate-svg-overlay"
                viewBox="0 0 1 1"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                {draftRegionNorm && draftRegionNorm.width > 0 && draftRegionNorm.height > 0 && (
                  <rect
                    x={draftRegionNorm.x}
                    y={draftRegionNorm.y}
                    width={draftRegionNorm.width}
                    height={draftRegionNorm.height}
                    fill="rgba(34, 197, 94, 0.14)"
                    stroke="#22c55e"
                    strokeWidth={2}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                {draftMarks.map((mark, idx) => (
                  <polyline
                    key={idx}
                    points={mark.points.map(pt => `${pt.x.toFixed(4)},${pt.y.toFixed(4)}`).join(' ')}
                    fill="none"
                    stroke="#22c55e"
                    strokeWidth={3}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </svg>
            )}

            {focusedComment && (
              <section ref={props.canvasCommentRef} className={styles.canvasComment} data-testid="cloud-canvas-comment"
                aria-label={commentCopy.title}
                style={focusedPin ? {
                  left: `clamp(min(148px, 50%), ${focusedPin.x}px, max(50%, 100% - 148px))`,
                  transform: 'translateX(-50%)',
                  ...(focusedPin.above
                    ? { bottom: `calc(100% - ${focusedPin.y}px + 26px)` }
                    : { top: focusedPin.y + 26 }),
                } : { right: 12, top: 60 }} />
            )}

            {hasAnnotateAnchor && (
              <form
                ref={composerRef}
                hidden={Boolean(focusedComment)}
                className={styles.annotateComposer}
                data-testid="cloud-annotate-composer"
                onSubmit={event => {
                  event.preventDefault();
                  void submitAnnotatedComment(new FormData(event.currentTarget).has('sendToAi'));
                }}
              >
                <CommentTextarea
                  aria-label={commentCopy.addCommentTitle}
                  placeholder={commentCopy.commentPlaceholder}
                  rows={2}
                  dir="auto"
                  disabled={submittingAnnotation || Boolean(comments?.pending)}
                  value={annotateNote}
                  onChange={e => setAnnotateNote(e.target.value)}
                />
                {quickComment && comments?.error && <p role="alert" className={styles.visualError}>{comments.error}</p>}
                <div className={styles.annotateActions}>
                  {cloud.project.capabilities.canWrite && onSendBatchToAi && (
                    <Checkbox key={selected?.selector ?? annotateTool} name="sendToAi" data-variant="white"
                      disabled={agentBusy || submittingAnnotation || Boolean(comments?.pending)}>
                      {commentCopy.sendToAgent}
                    </Checkbox>
                  )}
                  <div className={styles.actionPair}>
                    <Button size="xs" variant="ghost"
                      type="button"
                      data-visual-collapse={quickComment ? '' : undefined}
                      disabled={submittingAnnotation}
                      onClick={() => {
                        setAnnotateNote('');
                        setDraftRegionNorm(null);
                        setDraftMarks([]);
                        if (quickComment) setPropertiesMode('quick');
                        else if (annotateTool === 'element') setSelected(null);
                      }}
                    >
                      {commentCopy.cancel}
                    </Button>
                    <Button size="xs" variant="primary"
                      type="submit"
                      disabled={!annotateNote.trim() || submittingAnnotation || Boolean(comments?.pending)}
                    >
                      {submittingAnnotation ? commentCopy.submittingComment : commentCopy.submitComment}
                    </Button>
                  </div>
                </div>
              </form>
            )}
          </div>
        ) : toolbar?.CodeEditor ? (
          <toolbar.CodeEditor
            value={text} filePath={path} readOnly={!writable || saving || agentBusy}
            ariaLabel={t('fileViewer.source')}
            onChange={next => { setSelected(null); edit(next, false); }}
            onSave={() => { if (hasUnsavedChangesRef.current && latestTextRef.current !== undefined) void save(latestTextRef.current, false, false, undefined, 'source'); }}
          />
        ) : (
          <textarea
            className={styles.source} dir="ltr" spellCheck={false} aria-label={t('fileViewer.source')}
            value={text} readOnly={!writable || saving || agentBusy}
            onChange={event => { setSelected(null); edit(event.target.value, false); }}
            onKeyDown={event => {
              if ((event.ctrlKey || event.metaKey) && event.key === 's') {
                event.preventDefault();
                if (state.hasUnsavedChanges) void save(text, false, false, undefined, 'source');
              }
            }}
          />
        )}
        {speakerNotes && slideCount > 0 && (
          <CloudSpeakerNotes
            {...speakerNotes}
            html={text}
            slideIndex={Math.min(speakerNotes.slideIndex, slideCount - 1)}
            slideCount={slideCount}
            readOnly={!canSave || Boolean(cloud.workspaceReadOnly) || state.hasUnsavedChanges}
            // Keep wire source='visual' so saving notes does not bump documentRevision and remount the deck iframe,
            // while classifying failure/lost-draft telemetry as 'manual' to match unsavedNotes tracking.
            onSave={updated => save(updated, true, false, 'manual', 'speaker_notes')}
          />
        )}
        {writable && !visualEditing && !showAnnotateControls &&
          (source || (state.hasUnsavedChanges && (!visual || !html || visualSaveFailed || state.busy))) && (
          <div className={`${styles.toolbar} ${styles.row} ${styles.saveFooter}`}>
            <span className={styles.fill} />
            <Button size="xs" variant="primary"
              disabled={!canSave || !state.hasUnsavedChanges}
              onClick={() => void save(text, visual, false)}
            >
              {state.busy ? t('preview.retry') : t('fileViewer.save')}
            </Button>
          </div>
        )}
      </div>
    </>
  );
}

function CloudImage({ cloud, path, versionId, manifest }: Pick<Props, 'cloud' | 'path' | 'versionId' | 'manifest'>) {
  const urls = usePreviewAssets(cloud, versionId, manifest, [path])?.urls;
  return <img alt={path} src={urls?.get(path)} />;
}

// The bubble's lower-left tip marks the element being commented on.
const commentCursor = `url("data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26" viewBox="0 0 26 26"><path fill="#69baff" stroke="white" d="M.5 25.5V13a12.5 12.5 0 1 1 12.5 12.5Z"/></svg>',
)}") 0 25, pointer`;

interface CloudPreviewProps extends Props {
  captureCurrentScreenshot: ScreenshotCapture;
  interactivePreview: boolean;
  slideCount: number;
  onStepSlide?: (delta: number) => void;
  visualEdit: boolean;
  canInlineEdit?: boolean;
  markup: string;
  reloadSeq: number;
  fileComments: DesignCommentRecord[];
  stagedAssets: Map<string, StagedCloudVisualAsset>;
  getStagedAsset: (projectPath: string) => StagedCloudVisualAsset | undefined;
  selectedSelector?: string;
  selectedElementId?: string;
  restoreScrollY?: number;
  onSyncPreviewMarkup: () => void;
  onShortcut: (action: VisualShortcutAction, event?: KeyboardEvent) => void;
  onPinsLayout: (pins: CanvasPinLayout[], brokenIds: Set<string>) => void;
  onInlineText?: (selector: string, elementId: string | undefined, nextText: string) => void;
  onInlineEnd?: (changed: boolean) => void;
  onFocusPanelText?: () => void;
  onSelect: (target: CloudVisualSelectedElement, fromHydration?: boolean) => void;
}

function positionOutline(box: HTMLDivElement | null, target: Element | null) {
  if (!box) return;
  if (!target || !target.isConnected) {
    box.style.display = 'none';
    return;
  }
  const rect = typeof target.getBoundingClientRect === 'function'
    ? target.getBoundingClientRect()
    : { left: 0, top: 0, width: 0, height: 0 };
  if (rect.width <= 0 && rect.height <= 0) {
    box.style.display = 'none';
    return;
  }
  box.style.display = 'block';
  box.style.left = `${rect.left}px`;
  box.style.top = `${rect.top}px`;
  box.style.width = `${rect.width}px`;
  box.style.height = `${rect.height}px`;
}

const CloudPreview = forwardRef<CloudPreviewHandle, CloudPreviewProps>(function CloudPreview(
  {
    interactivePreview, visualEdit, canInlineEdit = false, markup: source, cloud, reloadSeq, fileComments, stagedAssets,
    getStagedAsset, controller, manifest, versionId, path, inspect, speakerNotes, slideCount, onStepSlide,
    selectedSelector, selectedElementId, restoreScrollY, onSyncPreviewMarkup, onShortcut, onModeEscape,
    onPinsLayout, onInlineText, onInlineEnd, onFocusPanelText, onSelect, registerScreenshotCapture, captureCurrentScreenshot,
  },
  ref,
) {
  const { t } = useI18n();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const hoverBoxRef = useRef<HTMLDivElement | null>(null);
  const selectBoxRef = useRef<HTMLDivElement | null>(null);
  const selectedElRef = useRef<Element | null>(null);
  const locatedElRef = useRef<Element | null>(null);
  const inlineEditRef = useRef<CanvasInlineTextSession | null>(null);
  const pendingLocateRef = useRef<CloudLocateRequest | null>(null);
  const cleanupListenersRef = useRef<(() => void) | null>(null);
  const lastPinsSignatureRef = useRef('');

  const onSelectRef = useRef(onSelect); onSelectRef.current = onSelect;
  const onModeEscapeRef = useRef(onModeEscape); onModeEscapeRef.current = onModeEscape;
  const onShortcutRef = useRef(onShortcut); onShortcutRef.current = onShortcut;
  const onSyncPreviewMarkupRef = useRef(onSyncPreviewMarkup); onSyncPreviewMarkupRef.current = onSyncPreviewMarkup;
  const onPinsLayoutRef = useRef(onPinsLayout); onPinsLayoutRef.current = onPinsLayout;
  const onInlineTextRef = useRef(onInlineText); onInlineTextRef.current = onInlineText;
  const onInlineEndRef = useRef(onInlineEnd); onInlineEndRef.current = onInlineEnd;
  const onFocusPanelTextRef = useRef(onFocusPanelText); onFocusPanelTextRef.current = onFocusPanelText;
  const canInlineEditRef = useRef(canInlineEdit); canInlineEditRef.current = canInlineEdit;
  const fileCommentsRef = useRef(fileComments); fileCommentsRef.current = fileComments;
  const inspectRef = useRef(inspect); inspectRef.current = inspect;
  const pathRef = useRef(path); pathRef.current = path;
  const activeSlideIndex = slideCount > 0 ? Math.max(0, Math.min(speakerNotes?.slideIndex ?? 0, slideCount - 1)) : 0;
  const activeSlideIndexRef = useRef(activeSlideIndex); activeSlideIndexRef.current = activeSlideIndex;
  const slideCountRef = useRef(slideCount); slideCountRef.current = slideCount;
  const onSlideIndexChangeRef = useRef(speakerNotes?.onSlideIndexChange); onSlideIndexChangeRef.current = speakerNotes?.onSlideIndexChange;
  const onStepSlideRef = useRef(onStepSlide); onStepSlideRef.current = onStepSlide;

  const paths = useMemo(() => new Set(manifest.map(item => item.path)), [manifest]);
  const effectivePaths = useMemo(() => {
    if (stagedAssets.size === 0) return paths;
    const merged = new Set(paths);
    stagedAssets.forEach((_, assetPath) => merged.add(assetPath));
    return merged;
  }, [paths, stagedAssets]);

  const { markup, files } = useMemo(
    () => interactivePreview ? preparePreviewMedia(source, path, paths) : { markup: source, files: [] },
    [interactivePreview, source, path, paths],
  );
  // A notes save can advance the version before the new markup arrives. Keep the
  // channel and asset snapshot together while the deck and its files are unchanged.
  const candidate = useMemo(() => {
    if (!files.length) return;
    const projectId = cloud.project.projectId;
    const key = slideCount > 0 ? JSON.stringify([projectId, path, manifest
      .filter(item => item.path !== path)
      .map(item => [item.path, item.blobSha256]).sort()]) : undefined;
    return { id: crypto.randomUUID(), files, projectId, versionId, manifest, source, key };
  }, [files, cloud.project.projectId, versionId, manifest, source, path, slideCount]);
  const lastMedia = useRef<typeof candidate>(undefined);
  const prior = lastMedia.current;
  const media = candidate?.key && prior?.key === candidate.key
    && (prior.source === source || sourcesDifferOnlyInSpeakerNotes(prior.source, source))
    ? prior : candidate;
  useLayoutEffect(() => { lastMedia.current = media; }, [media]);
  const sheets = useMemo(() => projectStylesheets(markup, path, paths), [markup, path, paths]);
  const scripts = useMemo(
    () => (interactivePreview ? projectScripts(markup, path, paths) : []),
    [interactivePreview, markup, path, paths],
  );
  const inlineModuleAssets = useMemo(
    () => (interactivePreview ? collectInlineModulePaths(markup, path, paths) : []),
    [interactivePreview, markup, path, paths],
  );
  const dataAssets = useMemo(() => {
    if (!interactivePreview) return [];
    const out: string[] = [];
    for (const item of manifest) {
      if (out.length >= 16) break;
      if (!/\.(?:json|csv|tsv)$/i.test(item.path)) continue;
      if (typeof item.sizeBytes === 'number' && item.sizeBytes > 4 * 1024 * 1024) continue;
      out.push(item.path);
    }
    return out;
  }, [interactivePreview, manifest]);
  const scriptReferencedMediaAssets = useMemo(() => {
    if (!interactivePreview || !/<script\b/i.test(markup)) return [] as string[];
    const out: string[] = [];
    for (const item of manifest) {
      if (out.length >= 32) break;
      if (!/\.(?:svg|png|jpe?g|webp|gif|avif|bmp|ico|jfif)$/i.test(item.path)) continue;
      if (typeof item.sizeBytes === 'number' && item.sizeBytes > 8 * 1024 * 1024) continue;
      const baseName = item.path.slice(item.path.lastIndexOf('/') + 1);
      if (baseName && (markup.includes(baseName) || markup.includes(item.path))) {
        out.push(item.path);
      }
    }
    return out;
  }, [interactivePreview, manifest, markup]);
  const assets = useMemo(() => [...new Set([
    ...collectPreviewAssetPaths(markup, path, paths).filter(name => paths.has(name)),
    ...sheets.flatMap(sheet => sheet.path ? [sheet.path] : []),
    ...scripts.map(script => script.path),
    ...inlineModuleAssets,
    ...dataAssets,
    ...scriptReferencedMediaAssets,
  ])], [markup, path, paths, sheets, scripts, inlineModuleAssets, dataAssets, scriptReferencedMediaAssets]);
  const syncMarkupBeforeAssetsCommit = useCallback(() => {
    // Flush any 60fps live edits into previewMarkup in the same batch before srcDoc reloads.
    onSyncPreviewMarkupRef.current();
  }, []);
  const loaded = usePreviewAssets(cloud, media ? media.versionId : versionId, media?.manifest ?? manifest, assets, syncMarkupBeforeAssetsCommit);
  const urls = loaded?.urls;
  const waitingForAssets = assets.length > 0 && !loaded;
  const previewScope = `${cloud.project.projectId}:${versionId ?? ''}:${path}:${interactivePreview ? 'interactive' : 'static'}`;
  const lastReadyRef = useRef<{ scope: string; srcDoc: string } | null>(null);

  useEffect(() => () => {
    inlineEditRef.current?.stop();
    inlineEditRef.current = null;
    cleanupListenersRef.current?.();
    cleanupListenersRef.current = null;
  }, []);
  useEffect(() => {
    if (!canInlineEdit) { inlineEditRef.current?.stop(); inlineEditRef.current = null; }
  }, [canInlineEdit]);

  const recomputePins = useCallback((doc: Document | null | undefined) => {
    if (!doc || doc.URL !== 'about:srcdoc') return;
    const iframe = iframeRef.current;
    const win = iframe?.contentWindow;
    const vw = Math.max(1, iframe?.clientWidth || win?.innerWidth || 1024);
    const vh = Math.max(1, iframe?.clientHeight || win?.innerHeight || 640);
    const curScrollX = win?.scrollX ?? 0;
    const curScrollY = win?.scrollY ?? 0;

    const pins: CanvasPinLayout[] = [];
    const broken = new Set<string>();
    const list = fileCommentsRef.current;
    const isMultiSlide = slideCountRef.current > 1;
    const currentSlideIdx = activeSlideIndexRef.current;
    const slides = isMultiSlide ? collectPreviewSlideElements(doc) : [];

    list.forEach(row => {
      const meta = readCloudCommentAnchorMeta(row);
      if (isMultiSlide && meta.slideIndex !== undefined && meta.slideIndex !== currentSlideIdx) {
        return;
      }
      if (meta.region) {
        const scaleX = meta.viewport ? vw / meta.viewport.width : 1;
        const scaleY = meta.viewport ? vh / meta.viewport.height : 1;
        const savedScrollX = meta.scroll?.x ?? 0;
        const savedScrollY = meta.scroll?.y ?? 0;
        const rawX = (meta.region.x + meta.region.width) * scaleX - (curScrollX - savedScrollX);
        const rawY = meta.region.y * scaleY - (curScrollY - savedScrollY);
        if (rawX < -24 || rawX > vw + 24 || rawY < -24 || rawY > vh + 24) return;
        pins.push({
          commentId: row.commentId,
          x: pinCoordinate(rawX, vw),
          y: pinCoordinate(rawY, vh),
          label: meta.label || row.body.slice(0, 48),
        });
        return;
      }
      if (meta.hasMarks && meta.position) {
        const scaleX = meta.viewport ? vw / meta.viewport.width : 1;
        const scaleY = meta.viewport ? vh / meta.viewport.height : 1;
        const savedScrollX = meta.scroll?.x ?? 0;
        const savedScrollY = meta.scroll?.y ?? 0;
        const rawX = meta.position.x * scaleX - (curScrollX - savedScrollX);
        const rawY = meta.position.y * scaleY - (curScrollY - savedScrollY);
        if (rawX < -24 || rawX > vw + 24 || rawY < -24 || rawY > vh + 24) return;
        pins.push({
          commentId: row.commentId,
          x: pinCoordinate(rawX, vw),
          y: pinCoordinate(rawY, vh),
          label: meta.label || row.body.slice(0, 48),
        });
        return;
      }
      if (!meta.selector || meta.selector === 'body') return;
      const target = resolveVisualTarget(doc, meta.selector, meta.elementId);
      if (!target) {
        broken.add(row.commentId);
        return;
      }
      if (slides.length > 1) {
        const ownerSlide = slides.findIndex(slide => slide === target || slide.contains(target));
        if (ownerSlide >= 0 && ownerSlide !== currentSlideIdx) return;
      }
      const rect = typeof target.getBoundingClientRect === 'function'
        ? target.getBoundingClientRect()
        : { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
      const hasLiveBox = rect.width > 0 || rect.height > 0;
      if (hasLiveBox) {
        // Hide pins whose anchored element has scrolled completely out of the visible viewport.
        if (rect.bottom < 0 || rect.top > vh || rect.right < 0 || rect.left > vw) return;
      }
      const rawX = hasLiveBox
        ? rect.left + rect.width - 4
        : (meta.position?.x ?? 24) + (meta.position?.width ?? 0);
      const rawY = hasLiveBox
        ? rect.top + 4
        : (meta.position?.y ?? 24);
      pins.push({
        commentId: row.commentId,
        x: pinCoordinate(rawX, vw),
        y: pinCoordinate(rawY, vh),
        label: meta.label || row.body.slice(0, 48),
      });
    });

    const sig = JSON.stringify([currentSlideIdx, vw, vh, pins, [...broken].sort()]);
    if (sig !== lastPinsSignatureRef.current) {
      lastPinsSignatureRef.current = sig;
      onPinsLayoutRef.current(pins, broken);
    }
  }, []);

  // Recompute pins whenever comments for this file change; clear stale pins in opaque interactive mode.
  useEffect(() => {
    if (interactivePreview) {
      if (lastPinsSignatureRef.current !== '[[],[]]') {
        lastPinsSignatureRef.current = '[[],[]]';
        onPinsLayoutRef.current([], new Set());
      }
      return;
    }
    recomputePins(iframeRef.current?.contentDocument);
  }, [interactivePreview, fileComments, recomputePins]);

  // Keep static preview focused on the active slide whenever the user flips slides in Comment / Visual Edit mode.
  useEffect(() => {
    if (interactivePreview || slideCount < 2) return;
    const doc = iframeRef.current?.contentDocument;
    if (!doc || doc.URL !== 'about:srcdoc') return;
    focusPreviewSlide(doc, activeSlideIndex);
    fitFixedDeckStageInDoc(doc);
    positionOutline(hoverBoxRef.current, null);
    if (selectedElRef.current) {
      const slides = collectPreviewSlideElements(doc);
      const ownerSlide = slides.findIndex(slide => slide === selectedElRef.current || slide.contains(selectedElRef.current));
      if (ownerSlide >= 0 && ownerSlide !== activeSlideIndex) {
        selectedElRef.current = null;
        positionOutline(selectBoxRef.current, null);
      }
    }
    recomputePins(doc);
  }, [interactivePreview, slideCount, activeSlideIndex, recomputePins]);

  const resolveLiveImageSrc = useCallback((rawSrc: string) => {
    if (!rawSrc || /^data:/i.test(rawSrc)) return rawSrc;
    const rootPath = rootRelativeProjectAssetPath(rawSrc, effectivePaths)
      ?? (rawSrc.startsWith('/') && !rawSrc.startsWith('//')
        ? rawSrc.replace(/^\/+/, '').split(/[?#]/)[0] || null
        : null);
    const projectPath = rootPath ?? resolveRelativeAssetPath(path, rawSrc);
    if (!projectPath) return rawSrc;
    const staged = getStagedAsset(projectPath);
    if (staged) return staged.dataUrl;
    if (!paths.has(projectPath)) return rawSrc;
    const resolved = urls?.get(projectPath);
    return resolved !== undefined ? assetUrl(resolved) : controller.buildFileUrl(projectPath, { versionId });
  }, [effectivePaths, paths, path, getStagedAsset, urls, controller, versionId]);

  const ensureOutlines = useCallback((doc: Document) => {
    if (!doc.body) return;
    if (!hoverBoxRef.current || hoverBoxRef.current.ownerDocument !== doc || !hoverBoxRef.current.isConnected) {
      const hoverBox = doc.createElement('div');
      hoverBox.setAttribute(VISUAL_OUTLINE_ATTR, 'hover');
      hoverBox.style.cssText =
        'position:fixed;pointer-events:none;z-index:2147483645;outline:1.5px dashed #38bdf8;' +
        'background:rgba(56,189,248,0.08);border-radius:3px;display:none;';
      doc.body.appendChild(hoverBox);
      hoverBoxRef.current = hoverBox;
    }
    if (!selectBoxRef.current || selectBoxRef.current.ownerDocument !== doc || !selectBoxRef.current.isConnected) {
      const selectBox = doc.createElement('div');
      selectBox.setAttribute(VISUAL_OUTLINE_ATTR, 'select');
      selectBox.style.cssText =
        'position:fixed;pointer-events:none;z-index:2147483646;outline:2px solid #22c55e;' +
        'background:rgba(34,197,94,0.08);border-radius:3px;display:none;';
      doc.body.appendChild(selectBox);
      selectBoxRef.current = selectBox;
    }
  }, []);

  const applyLocateInDoc = useCallback((doc: Document, request: CloudLocateRequest): boolean => {
    if (doc.URL !== 'about:srcdoc' || request.filePath !== pathRef.current) return false;
    const row = fileCommentsRef.current.find(item => item.commentId === request.commentId);
    const meta = row && readCloudCommentAnchorMeta(row);
    const isDrawing = Boolean(meta && (meta.region || (meta.hasMarks && meta.position)));
    const target = !isDrawing && request.selector && request.selector !== 'body'
      ? resolveVisualTarget(doc, request.selector, request.elementId)
      : null;

    let targetSlideIdx: number | undefined;
    if (slideCountRef.current > 1) {
      const explicitSlide = request.slideIndex ?? meta?.slideIndex;
      if (typeof explicitSlide === 'number' && Number.isInteger(explicitSlide) && explicitSlide >= 0 && explicitSlide < slideCountRef.current) {
        targetSlideIdx = explicitSlide;
      } else if (target) {
        const slides = collectPreviewSlideElements(doc);
        const ownerIdx = slides.findIndex(slide => slide === target || slide.contains(target));
        if (ownerIdx >= 0) targetSlideIdx = ownerIdx;
      }
      if (targetSlideIdx !== undefined) {
        focusPreviewSlide(doc, targetSlideIdx);
        fitFixedDeckStageInDoc(doc);
        activeSlideIndexRef.current = targetSlideIdx;
        onSlideIndexChangeRef.current?.(targetSlideIdx);
      }
    }

    if (isDrawing && meta) {
      if (targetSlideIdx === undefined && meta.scroll) {
        doc.defaultView?.scrollTo({ left: meta.scroll.x, top: meta.scroll.y });
      }
      recomputePins(doc);
      return true;
    }
    if (!target) {
      if (targetSlideIdx !== undefined) {
        recomputePins(doc);
        return true;
      }
      return false;
    }
    if (targetSlideIdx === undefined && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }
    locatedElRef.current = target;
    ensureOutlines(doc);
    positionOutline(selectBoxRef.current, target);
    recomputePins(doc);
    return true;
  }, [ensureOutlines, recomputePins]);

  useImperativeHandle(ref, () => ({
    applyLivePatch(selector, elementId, patch) {
      const doc = iframeRef.current?.contentDocument;
      if (!doc || doc.URL !== 'about:srcdoc') return { applied: false, element: null };
      const target = resolveVisualTarget(doc, selector, elementId);
      if (!target) return { applied: false, element: null };
      const ok = applyVisualPatchToElement(target, patch, resolveLiveImageSrc);
      if (!ok) return { applied: false, element: null };
      if (patch.delete) {
        selectedElRef.current = null;
        locatedElRef.current = null;
        positionOutline(hoverBoxRef.current, null);
        positionOutline(selectBoxRef.current, null);
        recomputePins(doc);
        return { applied: true, element: null };
      }
      selectedElRef.current = target;
      positionOutline(selectBoxRef.current, target);
      recomputePins(doc);
      return { applied: true, element: describeVisualElement(target, doc) };
    },
    locateElement(request) {
      const doc = iframeRef.current?.contentDocument;
      if (!doc || doc.URL !== 'about:srcdoc' || request.filePath !== pathRef.current) {
        // Defer until iframe onLoad completes (e.g. when returning from Source view or switching files).
        pendingLocateRef.current = request;
        return false;
      }
      pendingLocateRef.current = null;
      return applyLocateInDoc(doc, request);
    },
    clearLocatedOutline() {
      locatedElRef.current = null;
      pendingLocateRef.current = null;
      positionOutline(selectBoxRef.current, selectedElRef.current);
    },
    getElementRect(selector, elementId) {
      const doc = iframeRef.current?.contentDocument;
      if (!doc || doc.URL !== 'about:srcdoc') return undefined;
      const target = resolveVisualTarget(doc, selector, elementId);
      if (!target || typeof target.getBoundingClientRect !== 'function') return undefined;
      const r = target.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    },
    getScrollPosition() {
      const doc = iframeRef.current?.contentDocument;
      if (!doc || doc.URL !== 'about:srcdoc') return { x: 0, y: 0 };
      return {
        x: iframeRef.current?.contentWindow?.scrollX ?? 0,
        y: iframeRef.current?.contentWindow?.scrollY ?? 0,
      };
    },
    getScrollY() {
      const doc = iframeRef.current?.contentDocument;
      if (!doc || doc.URL !== 'about:srcdoc') return 0;
      return iframeRef.current?.contentWindow?.scrollY ?? 0;
    },
    getIframe() { return iframeRef.current; },
    stopInlineEdit() { inlineEditRef.current?.stop(); inlineEditRef.current = null; },
  }), [resolveLiveImageSrc, recomputePins, applyLocateInDoc]);

  // Keep the frame outline in sync with the current selection before painting.
  useLayoutEffect(() => {
    if (!inspect || !selectedSelector) {
      selectedElRef.current = null;
      positionOutline(hoverBoxRef.current, null);
      if (!locatedElRef.current) {
        positionOutline(selectBoxRef.current, null);
      }
      return;
    }
    const doc = iframeRef.current?.contentDocument;
    if (!doc || doc.URL !== 'about:srcdoc') return;
    const restored = resolveVisualTarget(doc, selectedSelector, selectedElementId);
    if (restored) {
      selectedElRef.current = restored;
      ensureOutlines(doc);
      positionOutline(selectBoxRef.current, restored);
    }
  }, [inspect, selectedSelector, selectedElementId, ensureOutlines]);

  const body = useMemo(() => renderPreviewMarkup(markup, sheets, loaded, html =>
    rewriteProjectAssetRefsToRawUrls(html, path, effectivePaths,
      name => stagedAssets.get(name)?.dataUrl ?? assetUrl(loaded?.urls.get(name))),
  scripts, paths),
  [markup, sheets, loaded, path, effectivePaths, stagedAssets, scripts, paths]);
  // Two mutually exclusive sandbox modes (never combining allow-scripts + allow-same-origin):
  // - interactivePreview: opaque `null` origin (`allow-scripts` only) with a single authoritative CSP
  //   allowing inline/inlined project scripts while blocking network egress and host access.
  // - static DOM-inspect mode: scriptless `allow-same-origin` for Visual Edit, Annotate and Comments.
  const policy = interactivePreview ? INTERACTIVE_PREVIEW_POLICY : STATIC_PREVIEW_POLICY;
  const runtimeAssetUrls = useMemo(() => {
    const merged = new Map<string, string>();
    if (loaded?.urls) {
      for (const [k, v] of loaded.urls) merged.set(k, v);
    }
    for (const [k, staged] of stagedAssets) {
      if (staged.dataUrl) merged.set(k, staged.dataUrl);
    }
    return merged;
  }, [loaded?.urls, stagedAssets]);
  const srcDoc = useMemo(
    () => (waitingForAssets
      ? undefined
      : interactivePreview
        ? buildInteractivePreviewSrcDoc(media ? previewMediaScript(media.id) + body : body, policy, {
            reportSlides: slideCount > 1,
            dataFiles: loaded?.dataByPath,
            jsByPath: loaded?.jsByPath,
            assetUrls: runtimeAssetUrls,
            paths,
            entryPath: path,
          })
        : buildStaticPreviewSrcDoc(body, policy)),
    [waitingForAssets, interactivePreview, slideCount, body, media, policy, loaded?.dataByPath, loaded?.jsByPath, runtimeAssetUrls, paths, path],
  );
  // A notes-only save changes the HTML but must not restart the presentation.
  const previous = lastReadyRef.current?.srcDoc;
  if (srcDoc !== undefined) {
    const keepPreview = slideCount > 0 && previous && sourcesDifferOnlyInSpeakerNotes(previous, srcDoc);
    lastReadyRef.current = { scope: previewScope, srcDoc: keepPreview ? previous : srcDoc };
  }
  const effectiveSrcDoc = lastReadyRef.current?.scope === previewScope ? lastReadyRef.current.srcDoc : undefined;

  // Asset reads can keep the previous frame visible. Only expose capture for the loaded document.
  const [frameLoaded, setFrameLoaded] = useState(false);
  useLayoutEffect(() => {
    setFrameLoaded(false);
  }, [effectiveSrcDoc, interactivePreview, reloadSeq]);
  useLayoutEffect(() => {
    if (!registerScreenshotCapture || !frameLoaded || waitingForAssets) return;
    registerScreenshotCapture(captureCurrentScreenshot);
    return () => registerScreenshotCapture(null);
  }, [registerScreenshotCapture, frameLoaded, waitingForAssets, captureCurrentScreenshot]);

  // A new frame can report its initial page before load or while the restore command is in flight.
  const restoringSlide = useRef(false);
  useLayoutEffect(() => {
    restoringSlide.current = interactivePreview && activeSlideIndexRef.current > 0;
  }, [interactivePreview, effectiveSrcDoc, reloadSeq]);

  // Only a bounded page index crosses the opaque sandbox. Never accept edits from project scripts.
  const onSlideIndexChange = speakerNotes?.onSlideIndexChange;
  useEffect(() => {
    if (!interactivePreview || slideCount < 2 || !onSlideIndexChange) return;
    function report(event: MessageEvent) {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow || event.origin !== 'null') return;
      const data = event.data;
      if (data?.type !== 'od:preview-slide' || !Number.isInteger(data.index)) return;
      if (data.index < 0 || data.index >= slideCount) return;
      if (restoringSlide.current && data.index !== activeSlideIndexRef.current) return;
      restoringSlide.current = false;
      onSlideIndexChange?.(data.index);
    }
    window.addEventListener('message', report);
    return () => window.removeEventListener('message', report);
  }, [interactivePreview, slideCount, onSlideIndexChange]);

  // The static iframe can survive a switch to comments. Keep the cursor
  // in its live document so changing tools doesn't reload the page or edit the file.
  const hasPreview = effectiveSrcDoc !== undefined;
  useEffect(() => {
    const frame = iframeRef.current;
    if (!frame || !hasPreview || !inspect || interactivePreview) return;
    const cursor = visualEdit ? 'pointer' : commentCursor;
    let style: HTMLStyleElement | undefined;
    const applyCursor = () => {
      const doc = frame.contentDocument;
      if (doc?.URL !== 'about:srcdoc' || style?.ownerDocument === doc) return;
      style = doc.createElement('style');
      style.textContent = `:root, :root body, :root body * { cursor: ${cursor} !important; }`;
      doc.head.append(style);
    };
    applyCursor();
    frame.addEventListener('load', applyCursor);
    return () => {
      frame.removeEventListener('load', applyCursor);
      style?.remove();
    };
  }, [hasPreview, inspect, visualEdit, interactivePreview, reloadSeq]);

  function interactiveLoaded() {
    setFrameLoaded(true);
    if (slideCountRef.current > 1 && activeSlideIndexRef.current > 0) {
      try {
        iframeRef.current?.contentWindow?.postMessage({
          type: 'od:preview-step-slide',
          index: activeSlideIndexRef.current,
          delta: 0,
        }, '*');
      } catch {
        restoringSlide.current = false;
      }
    }
  }
  function interactiveRestarting() {
    setFrameLoaded(false);
    restoringSlide.current = activeSlideIndexRef.current > 0;
  }
  const { runner, failed } = useDesignPreviewRunner(
    iframeRef, interactivePreview ? effectiveSrcDoc : undefined, reloadSeq,
    interactiveLoaded, interactiveRestarting,
  );
  usePreviewMedia(iframeRef, cloud.client, media, runner?.id ?? effectiveSrcDoc, reloadSeq);
  if (failed) return <div role="alert">{t('fileViewer.versions.previewFailed')}</div>;
  if (effectiveSrcDoc === undefined) {
    return <div className={styles.previewLoading} data-preview-loading="true" role="status" aria-busy="true" />;
  }

  return (
    <iframe
      key={runner?.id ?? `${reloadSeq}:${interactivePreview ? 'interactive' : 'static'}`}
      ref={iframeRef}
      title={t('common.preview')}
      data-preview-mode={interactivePreview ? 'interactive' : 'static'}
      sandbox={interactivePreview ? 'allow-scripts' : 'allow-same-origin'}
      referrerPolicy="no-referrer"
      src={runner?.src}
      srcDoc={runner ? undefined : effectiveSrcDoc}
      onErrorCapture={() => setFrameLoaded(false)}
      onLoad={event => {
        if (event.currentTarget !== iframeRef.current) return;
        if (interactivePreview) {
          if (!runner) interactiveLoaded();
          return;
        }
        const iframe = event.currentTarget;
        const doc = iframe.contentDocument;
        if (!doc || doc.URL !== 'about:srcdoc') return;
        setFrameLoaded(true);
        inlineEditRef.current?.stop();
        inlineEditRef.current = null;
        cleanupListenersRef.current?.();
        cleanupListenersRef.current = null;
        hoverBoxRef.current = null;
        selectBoxRef.current = null;
        selectedElRef.current = null;
        locatedElRef.current = null;
        lastPinsSignatureRef.current = '';

        if (restoreScrollY && iframe.contentWindow && typeof iframe.contentWindow.scrollTo === 'function') {
          iframe.contentWindow.scrollTo(0, restoreScrollY);
        }
        if (inspectRef.current && selectedSelector) {
          const restored = resolveVisualTarget(doc, selectedSelector, selectedElementId);
          if (restored) {
            selectedElRef.current = restored;
            ensureOutlines(doc);
            positionOutline(selectBoxRef.current, restored);
            const hydrated = describeVisualElement(restored, doc);
            if (hydrated) onSelectRef.current(hydrated, true);
          }
        }
        if (pendingLocateRef.current && pendingLocateRef.current.filePath === pathRef.current) {
          const deferred = pendingLocateRef.current;
          pendingLocateRef.current = null;
          applyLocateInDoc(doc, deferred);
        } else if (slideCountRef.current > 1) {
          focusPreviewSlide(doc, activeSlideIndexRef.current);
        }
        fitFixedDeckStageInDoc(doc);
        recomputePins(doc);

        const syncOutlinePosition = () => {
          fitFixedDeckStageInDoc(doc);
          const activeTarget = locatedElRef.current ?? selectedElRef.current;
          if (activeTarget) {
            positionOutline(selectBoxRef.current, activeTarget);
          }
          recomputePins(doc);
        };
        const win = iframe.contentWindow;
        if (win && typeof win.addEventListener === 'function') {
          win.addEventListener('scroll', syncOutlinePosition, { passive: true, capture: true });
          win.addEventListener('resize', syncOutlinePosition, { passive: true });
          cleanupListenersRef.current = () => {
            win.removeEventListener('scroll', syncOutlinePosition, true);
            win.removeEventListener('resize', syncOutlinePosition);
          };
        }

        doc.onkeydown = keyEvent => {
          // Keyboard events in the preview cannot bubble to the editor window.
          if (keyEvent.key === 'Escape') {
            onModeEscapeRef.current?.(keyEvent);
            return;
          }
          const delta = slideKeyDelta(keyEvent);
          if (delta && onStepSlideRef.current) {
            keyEvent.preventDefault();
            onStepSlideRef.current(delta);
            return;
          }
          if (!inspectRef.current) return;
          if (!inlineEditRef.current && isVisualDeleteKey(keyEvent)) {
            onShortcutRef.current('delete', keyEvent);
            return;
          }
          if (!(keyEvent.metaKey || keyEvent.ctrlKey)) return;
          const key = keyEvent.key.toLowerCase();
          if (key === 's') {
            keyEvent.preventDefault();
            onShortcutRef.current('save');
          } else if (key === 'z' && !keyEvent.shiftKey) {
            keyEvent.preventDefault();
            onShortcutRef.current('undo');
          } else if ((key === 'z' && keyEvent.shiftKey) || key === 'y') {
            keyEvent.preventDefault();
            onShortcutRef.current('redo');
          }
        };

        doc.onmousemove = move => {
          if (!inspectRef.current) return;
          const target = normalizeVisualTarget(move.target as Element | null);
          if (!target || target === doc.body || target === doc.documentElement
            || isVisualOutlineNode(target) || inlineEditRef.current?.target === target) {
            positionOutline(hoverBoxRef.current, null);
            return;
          }
          ensureOutlines(doc);
          positionOutline(hoverBoxRef.current, target);
        };
        doc.onmouseleave = () => { positionOutline(hoverBoxRef.current, null); };
        doc.onclick = click => {
          if (inlineEditRef.current) {
            if (inlineEditRef.current.target.contains(click.target as Node | null)) return;
            inlineEditRef.current.stop();
            inlineEditRef.current = null;
          }
          // Block link navigation inside the sandboxed srcdoc preview so the iframe stays on about:srcdoc.
          click.preventDefault();
          if (!inspectRef.current) {
            if (locatedElRef.current) { locatedElRef.current = null; positionOutline(selectBoxRef.current, null); }
            return;
          }
          const target = normalizeVisualTarget(click.target as Element | null);
          if (!target || target === doc.body || target === doc.documentElement || !doc.body.contains(target)) return;
          selectedElRef.current = target;
          locatedElRef.current = null;
          ensureOutlines(doc);
          positionOutline(selectBoxRef.current, target);
          const described = describeVisualElement(target, doc);
          if (described) onSelectRef.current(described, false);
        };
        doc.ondblclick = dbl => handleCanvasInlineDblClick({
          event: dbl, doc, canInlineEdit: canInlineEditRef.current, inspect: inspectRef.current,
          selectBox: selectBoxRef.current, hoverBox: hoverBoxRef.current, currentSession: inlineEditRef.current,
          onSelectElement: (target, described) => {
            selectedElRef.current = target; locatedElRef.current = null;
            ensureOutlines(doc); positionOutline(selectBoxRef.current, target); onSelectRef.current(described, false);
          },
          onFocusPanelText: () => onFocusPanelTextRef.current?.(),
          onLiveText: (sel, id, next) => onInlineTextRef.current?.(sel, id, next),
          onSyncOutline: el => positionOutline(selectBoxRef.current, el),
          onSaveShortcut: () => onShortcutRef.current('save'),
          onSessionChange: session => { inlineEditRef.current = session; },
          onInlineEnd: changed => onInlineEndRef.current?.(changed),
        });
      }}
    />
  );
});
