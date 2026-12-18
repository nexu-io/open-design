import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Input, Textarea } from '@open-design/components';
import { Button } from 'open-design-ui/button';
import { RiCursorLine, RiMarkupLine, RiRectangleLine } from 'open-design-ui/icons';
import { renderMarkdownToSafeHtml } from '../../artifacts/markdown';
import { cloudProjectAccess } from '../../collab/cloud-project';
import {
  captureCloudPreviewPng,
  cloudAnnotationMapper,
  readCloudCommentAnchorMeta,
  sanitizePenMarks,
  type CloudCommentBox,
  type CloudCommentPenMark,
} from '../../comments/cloud-comment-handoff';
import { getCloudCommentStreamCopy } from '../../comments/cloud-comments-copy';
import {
  applyVisualPatchToElement,
  applyVisualPatchToHtml,
  canRedoVisualHistory,
  canUndoVisualHistory,
  createVisualHistory,
  describeVisualElement,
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
import { useI18n } from '../../i18n';
import {
  DesignCloudApiError,
  type DesignCommentRecord,
  type DesignCommentStatus,
  type DesignManifestFile,
} from '../../providers/design-cloud-client';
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
import { projectStylesheets, renderPreviewMarkup } from './preview-stylesheets';
import { assetUrl, usePreviewAssets } from './usePreviewAssets';
import { editorCopy } from './editor-copy';
import styles from './CloudEditor.module.css';

export interface CloudLocateRequest {
  commentId: string;
  filePath: string;
  selector: string;
  elementId?: string;
  seq: number;
}

interface CanvasPinLayout {
  commentId: string;
  index: number;
  x: number;
  y: number;
  status: DesignCommentStatus;
  label: string;
}

interface Props extends CloudEditorProps {
  path: string;
  manifest: DesignManifestFile[];
  versionId?: string;
  historical: boolean;
  inspect: boolean;
  annotate?: boolean;
  focusedCommentId?: string | null;
  locateRequest?: CloudLocateRequest | null;
  onPinClick?: (commentId: string) => void;
  onBrokenAnchorsChange?: (brokenIds: Set<string>) => void;
  capturePreview?: (
    iframe: HTMLIFrameElement | null,
    highlight?: { box?: CloudCommentBox; marks?: CloudCommentPenMark[] },
  ) => Promise<string | undefined>;
}

type VisualShortcutAction = 'save' | 'undo' | 'redo';
type AnnotateTool = 'element' | 'region' | 'pen';

interface CloudPreviewHandle {
  applyLivePatch(
    selector: string,
    elementId: string | undefined,
    patch: CloudVisualPatch,
  ): { applied: boolean; element: CloudVisualSelectedElement | null };
  selectElement(selector: string, elementId?: string): CloudVisualSelectedElement | null;
  locateElement(request: CloudLocateRequest): boolean;
  clearLocatedOutline(): void;
  getElementRect(selector: string, elementId?: string): CloudCommentBox | undefined;
  getScrollPosition(): { x: number; y: number };
  getScrollY(): number;
  getIframe(): HTMLIFrameElement | null;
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
    annotate = false, focusedCommentId = null, locateRequest = null,
    onPinClick, onBrokenAnchorsChange, capturePreview = captureCloudPreviewPng,
    comments, onReload, agentBusy = false,
  } = props;
  const { t, locale } = useI18n();
  const commentCopy = getCloudCommentStreamCopy(locale);

  // FileViewer remounts for a different file, history entry, restore or remote revision.
  // A local visual save already has the committed HTML and must not re-read it.
  const [initialVersionId] = useState(versionId);
  const [text, setText] = useState<string>();
  const [history, setHistory] = useState<CloudVisualHistory>();
  const [previewMarkup, setPreviewMarkup] = useState<string>();
  const [previewReloadSeq, setPreviewReloadSeq] = useState(0);
  const [panelSyncVersion, setPanelSyncVersion] = useState(0);
  const [restoreScrollY, setRestoreScrollY] = useState<number>();
  const [readFailure, setReadFailure] = useState<'gone' | 'failed'>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [visual, setVisual] = useState(false);
  const [selected, setSelected] = useState<CloudVisualSelectedElement | null>(null);
  const [note, setNote] = useState('');
  const [submittingVisualNote, setSubmittingVisualNote] = useState(false);
  const [attempt, retry] = useState(0);
  const [stagedAssets, setStagedAssets] = useState<Map<string, StagedCloudVisualAsset>>(() => new Map());

  // WP3 canvas annotation state (normalized 0..1 coordinates so stage resize never distorts marks)
  const [annotateTool, setAnnotateTool] = useState<AnnotateTool>('element');
  const [annotateNote, setAnnotateNote] = useState('');
  const [submittingAnnotation, setSubmittingAnnotation] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);
  const [draftRegionNorm, setDraftRegionNorm] = useState<CloudCommentBox | null>(null);
  const [draftMarks, setDraftMarks] = useState<CloudCommentPenMark[]>([]);
  const [canvasPins, setCanvasPins] = useState<CanvasPinLayout[]>([]);

  const stageRef = useRef<HTMLDivElement>(null);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);
  const activePenPointsRef = useRef<Array<{ x: number; y: number }> | null>(null);
  const lastPenPxRef = useRef<{ x: number; y: number } | null>(null);

  const previewRef = useRef<CloudPreviewHandle>(null);
  const stagedAssetsRef = useRef<Map<string, StagedCloudVisualAsset>>(stagedAssets);
  stagedAssetsRef.current = stagedAssets;
  const latestTextRef = useRef(text);
  latestTextRef.current = text;
  const activePathRef = useRef(path);
  activePathRef.current = path;

  const file = manifest.find(item => item.path === path)!;
  const html = /\.html?$/i.test(path);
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
  const showVisualPanel = inspect && !source && html;
  const showAnnotateControls = annotate && !source && html && !historical && Boolean(comments?.canComment);
  const interactiveElementPick = showVisualPanel || (showAnnotateControls && annotateTool === 'element');
  const { client, project: { projectId } } = cloud;

  const fileComments = useMemo(
    () => (historical ? [] : (comments?.comments ?? []).filter(row => row.filePath === path)),
    [comments?.comments, path, historical],
  );

  // Unconditionally reset transient annotation drafts on file switch or leaving annotate mode.
  useEffect(() => {
    setDraftRegionNorm(null);
    setDraftMarks([]);
    setAnnotateNote('');
    setIsDrawing(false);
    dragOriginRef.current = null;
    activePenPointsRef.current = null;
    lastPenPxRef.current = null;
  }, [showAnnotateControls, path]);

  const previewReady = text !== undefined && previewMarkup !== undefined && Boolean(history);
  useEffect(() => {
    if (!locateRequest || !previewReady) return;
    previewRef.current?.locateElement(locateRequest);
  }, [locateRequest, previewReady]);

  useEffect(() => {
    if (!focusedCommentId && !interactiveElementPick) {
      previewRef.current?.clearLocatedOutline();
    }
  }, [focusedCommentId, interactiveElementPick]);

  useEffect(() => {
    if (binary) return;
    const abort = new AbortController();
    stagedAssetsRef.current = new Map();
    setStagedAssets(stagedAssetsRef.current);
    const options = { versionId: initialVersionId, signal: abort.signal };
    const read = preview ? client.readPreviewFile(projectId, path, options).then(r => r.text())
      : controller.readFileText(path, options);
    void read.then(value => {
      if (abort.signal.aborted) return;
      setText(value);
      setHistory(createVisualHistory(value));
      setPreviewMarkup(value);
      setPreviewReloadSeq(n => n + 1);
      setPanelSyncVersion(n => n + 1);
      setSelected(null);
    }, cause => {
      if (!abort.signal.aborted) {
        setReadFailure(cause instanceof DesignCloudApiError && cause.status === 410 ? 'gone' : 'failed');
      }
    });
    return () => abort.abort();
  }, [client, projectId, controller, path, initialVersionId, binary, preview, attempt]);

  // Keep previewMarkup synced while in Source view so switching back to Preview renders
  // the latest visual/source HTML on the very first mount without a double reload.
  useEffect(() => {
    if (source && text !== undefined && previewMarkup !== text) {
      setPreviewMarkup(text);
    }
  }, [source, text, previewMarkup]);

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
    setText(value);
    setHistory(prev => (prev ? pushVisualSnapshot(prev, value) : createVisualHistory(value)));
    if (!manual) setPreviewMarkup(value);
    setError('');
  }, [writable, saving, agentBusy, controller]);

  const save = useCallback(async (content: string, manual = visual, overwrite = false) => {
    if (!writable || saving || agentBusy) return false;
    if (!overwrite && hasConflict) return false;
    setSaving(true);
    setError('');
    try {
      const staged = stagedAssetsRef.current.size > 0
        ? materializeStagedVisualAssets(content, stagedAssetsRef.current.values(), path)
        : { html: content, assetFiles: [] };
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
      });
      stagedAssetsRef.current = new Map();
      setStagedAssets(stagedAssetsRef.current);
      setText(staged.html);
      setHistory(createVisualHistory(staged.html));
      setRestoreScrollY(previewRef.current?.getScrollY());
      setPreviewMarkup(staged.html);
      setPanelSyncVersion(n => n + 1);
      return true;
    } catch (cause) {
      if (!(cause instanceof DesignCloudApiError && [401, 403, 404, 409, 423].includes(cause.status))) {
        setError(editorCopy[locale][4]);
      }
      return false;
    } finally {
      setSaving(false);
    }
  }, [
    writable, saving, agentBusy, hasConflict, visual, controller, path, file.contentType,
    locale, state.remoteHeadRevision, state.headRevision,
  ]);

  const handleApplyVisualPatch = useCallback((patch: CloudVisualPatch, options?: CloudVisualApplyOptions) => {
    if (!writable || saving || agentBusy || !history) return;
    const targetSelector = options?.target?.selector ?? selected?.selector;
    const targetElementId = options?.target ? options.target.elementId : selected?.elementId;
    if (!targetSelector) return;

    const { html: nextHtml, applied } = applyVisualPatchToHtml(
      history.present,
      targetSelector,
      patch,
      targetElementId,
    );
    if (!applied) return;
    const nextHistory = pushVisualSnapshot(history, nextHtml, { coalesceKey: options?.coalesceKey });
    setHistory(nextHistory);
    setText(nextHtml);
    setVisual(true);
    setError('');
    controller.setDirty(isVisualHistoryDirty(nextHistory));

    // Apply directly to the live iframe DOM at 60fps without reloading srcDoc.
    const liveResult = previewRef.current?.applyLivePatch(targetSelector, targetElementId, patch)
      ?? { applied: false, element: null };
    if (!liveResult.applied) {
      setRestoreScrollY(previewRef.current?.getScrollY());
      setPreviewMarkup(nextHtml);
      setPreviewReloadSeq(n => n + 1);
    }

    const editingCurrentSelection = selected?.selector === targetSelector
      && selected?.elementId === targetElementId;
    if (!editingCurrentSelection) return;

    if (patch.delete) {
      setSelected(null);
      setPanelSyncVersion(n => n + 1);
      return;
    }
    if (liveResult.element) {
      setSelected(withCleanImageSrc(liveResult.element, nextHtml));
      return;
    }
    setSelected(prev => (prev ? inspectElementInHtml(nextHtml, prev) ?? prev : null));
  }, [writable, saving, agentBusy, selected, history, controller, withCleanImageSrc]);

  const handleUndo = useCallback(() => {
    if (!writable || saving || agentBusy || !history || !canUndoVisualHistory(history)) return;
    const nextHistory = undoVisualHistory(history);
    setHistory(nextHistory);
    setText(nextHistory.present);
    setRestoreScrollY(previewRef.current?.getScrollY());
    setPreviewMarkup(nextHistory.present);
    setPreviewReloadSeq(n => n + 1);
    setPanelSyncVersion(n => n + 1);
    controller.setDirty(isVisualHistoryDirty(nextHistory));
    setSelected(prev => inspectElementInHtml(nextHistory.present, prev));
  }, [writable, saving, agentBusy, history, controller]);

  const handleRedo = useCallback(() => {
    if (!writable || saving || agentBusy || !history || !canRedoVisualHistory(history)) return;
    const nextHistory = redoVisualHistory(history);
    setHistory(nextHistory);
    setText(nextHistory.present);
    setRestoreScrollY(previewRef.current?.getScrollY());
    setPreviewMarkup(nextHistory.present);
    setPreviewReloadSeq(n => n + 1);
    setPanelSyncVersion(n => n + 1);
    controller.setDirty(isVisualHistoryDirty(nextHistory));
    setSelected(prev => inspectElementInHtml(nextHistory.present, prev));
  }, [writable, saving, agentBusy, history, controller]);

  const handleDiscard = useCallback(() => {
    if (saving) return;
    stagedAssetsRef.current = new Map();
    setStagedAssets(stagedAssetsRef.current);
    controller.setDirty(false);
    setError('');
    if (hasConflict) {
      onReload();
      return;
    }
    if (!history) return;
    const reset = createVisualHistory(history.baseHtml);
    setHistory(reset);
    setText(reset.present);
    setRestoreScrollY(previewRef.current?.getScrollY());
    setPreviewMarkup(reset.present);
    setPreviewReloadSeq(n => n + 1);
    setPanelSyncVersion(n => n + 1);
    setSelected(prev => inspectElementInHtml(reset.present, prev));
  }, [saving, controller, hasConflict, onReload, history]);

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

  const handleSelectAncestor = useCallback((selector: string, elementId?: string) => {
    const next = previewRef.current?.selectElement(selector, elementId);
    if (next) {
      setSelected(withCleanImageSrc(next));
      setPanelSyncVersion(n => n + 1);
      setNote('');
    }
  }, [withCleanImageSrc]);

  const handleVisualShortcut = useCallback((action: VisualShortcutAction) => {
    if (!inspect || source || !html || !writable) return;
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
  }, [inspect, source, html, writable, state.hasUnsavedChanges, visual, save, handleUndo, handleRedo]);

  // Keyboard shortcuts for Visual Edit mode on parent window (iframe window delegates to the same handler).
  useEffect(() => {
    if (!inspect || source || !html || !writable) return;
    const onKeyDown = (event: KeyboardEvent) => {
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

  const handlePinsLayout = useCallback((pins: CanvasPinLayout[], brokenIds: Set<string>) => {
    const { toStage } = cloudAnnotationMapper(stageRef.current, previewRef.current?.getIframe() ?? null);
    setCanvasPins(pins.map(pin => ({ ...pin, ...toStage(pin) })));
    onBrokenAnchorsChange?.(brokenIds);
  }, [onBrokenAnchorsChange]);

  const getStageRelativePoint = useCallback((event: ReactPointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    const x = Math.max(0, Math.min(width, event.clientX - rect.left));
    const y = Math.max(0, Math.min(height, event.clientY - rect.top));
    return { x, y, nx: x / width, ny: y / height, width, height };
  }, []);

  const handleOverlayPointerDown = useCallback((event: ReactPointerEvent<SVGSVGElement>) => {
    if (submittingAnnotation || !showAnnotateControls || (annotateTool !== 'region' && annotateTool !== 'pen')) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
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
  }, [submittingAnnotation, showAnnotateControls, annotateTool, getStageRelativePoint]);

  const handleOverlayPointerMove = useCallback((event: ReactPointerEvent<SVGSVGElement>) => {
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
  }, [annotateTool, getStageRelativePoint]);

  const handleOverlayPointerUp = useCallback((event: ReactPointerEvent<SVGSVGElement>) => {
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
  }, [annotateTool, getStageRelativePoint]);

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

  const draftRegionPx = useMemo(() => draftRegionNorm && getStageViewport().regionPixels(draftRegionNorm),
    [draftRegionNorm, getStageViewport]);

  const hasAnnotateAnchor = showAnnotateControls && !isDrawing && (
    (annotateTool === 'element' && Boolean(selected))
    || (annotateTool === 'region' && Boolean(draftRegionNorm))
    || (annotateTool === 'pen' && draftMarks.length > 0)
  );

  const submitAnnotatedComment = useCallback(async () => {
    if (!showAnnotateControls || submittingAnnotation || !annotateNote.trim()) return;
    const submitPath = path;
    const { iframe, width: vw, height: vh, toFrame, regionPixels } = getStageViewport();
    const scrollPos = previewRef.current?.getScrollPosition() ?? { x: 0, y: 0 };

    let target: PreviewCommentTarget | null = null;
    let highlightBox: CloudCommentBox | undefined;
    let highlightMarks: CloudCommentPenMark[] | undefined;
    const anchorExtra: Record<string, unknown> = {
      viewport: { width: vw, height: vh },
      scroll: scrollPos,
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
        ...(highlightBox && { box: highlightBox }),
        ...(highlightMarks && { marks: highlightMarks }),
      });
      if (activePathRef.current !== submitPath) return;
      const saved = await comments?.save(
        target,
        annotateNote,
        false,
        undefined,
        undefined,
        { previewDataUrl, anchorExtra },
      );
      if (saved) {
        setAnnotateNote('');
        setDraftRegionNorm(null);
        setDraftMarks([]);
        setSelected(null);
        onPinClick?.(saved.id);
      }
    } finally {
      setSubmittingAnnotation(false);
    }
  }, [
    showAnnotateControls, submittingAnnotation, annotateNote, annotateTool, selected,
    draftRegionNorm, draftMarks, path, getStageViewport, commentCopy.modeRegion, commentCopy.modePen,
    capturePreview, comments, onPinClick,
  ]);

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

  const commentTarget = selected ? toCommentTarget(path, selected) : undefined;
  const targetPins = commentTarget
    ? (comments?.previews ?? []).filter(pin => pin.filePath === path && pin.selector === commentTarget.selector)
    : [];

  return (
    <>
      <div className={styles.surface}>
        {error && <div role="alert" className={styles.notice}>{error}</div>}
        {showAnnotateControls && (
          <div className={styles.annotateBar} data-testid="cloud-annotate-toolbar">
            <div className={styles.row} role="group" aria-label={commentCopy.annotate}>
              {([
                ['element', commentCopy.modeElement, RiCursorLine],
                ['region', commentCopy.modeRegion, RiRectangleLine],
                ['pen', commentCopy.modePen, RiMarkupLine],
              ] as const).map(([tool, label, Icon]) => (
                <Button size="xs" variant="ghost"
                  key={tool} icon={<Icon />}
                  type="button"
                  disabled={submittingAnnotation}
                  aria-pressed={annotateTool === tool}
                  onClick={() => {
                    setAnnotateTool(tool);
                    setSelected(null);
                    setDraftRegionNorm(null);
                    setDraftMarks([]);
                    setIsDrawing(false);
                  }}
                >
                  {label}
                </Button>
              ))}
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
          </div>
        )}
        {sketch && writable && !source ? (
          <SketchEditor
            fileName={path}
            scene={sketch.scene}
            legacyItems={sketch.items}
            dirty={state.hasUnsavedChanges}
            saving={saving}
            onSceneChange={scene => edit(serializeExcalidrawSketchScene(scene, path), true)}
            onSave={scene => save(scene ? serializeExcalidrawSketchScene(scene, path) : text, true)}
          />
        ) : preview && !source ? (
          <div ref={stageRef} className={styles.stage}>
            <CloudPreview
              ref={previewRef}
              {...props}
              inspect={interactiveElementPick && !submittingAnnotation}
              fileComments={fileComments}
              markup={markdown ? renderMarkdownToSafeHtml(previewMarkup) : previewMarkup}
              reloadSeq={previewReloadSeq}
              stagedAssets={stagedAssets}
              getStagedAsset={getStagedAsset}
              selectedSelector={selected?.selector}
              selectedElementId={selected?.elementId}
              restoreScrollY={restoreScrollY}
              onSyncPreviewMarkup={syncPreviewMarkupToLatest}
              onShortcut={handleVisualShortcut}
              onPinsLayout={handlePinsLayout}
              onSelect={(element, fromHydration) => {
                setSelected(withCleanImageSrc(element));
                setPanelSyncVersion(n => n + 1);
                if (!fromHydration) setNote('');
              }}
            />

            {html && !historical && canvasPins.length > 0 && (
              <div className={styles.pinLayer} aria-label={commentCopy.title}>
                {canvasPins.map(pin => (
                  <Button size="xs" variant="plain"
                    key={pin.commentId}
                    type="button"
                    data-testid={`cloud-canvas-pin-${pin.commentId}`}
                    title={pin.label}
                    className={[
                      styles.pinMarker,
                      pin.status === 'pending_review' ? styles.pinMarkerPending : '',
                      pin.status === 'resolved' ? styles.pinMarkerResolved : '',
                      focusedCommentId === pin.commentId ? styles.pinMarkerFocused : '',
                    ].filter(Boolean).join(' ')}
                    style={{ left: `${pin.x}px`, top: `${pin.y}px` }}
                    onClick={() => onPinClick?.(pin.commentId)}
                  >
                    {pin.index}
                  </Button>
                ))}
              </div>
            )}

            {showAnnotateControls && (annotateTool === 'region' || annotateTool === 'pen') && (
              <svg
                className={styles.annotateOverlay}
                data-testid="cloud-annotate-svg-overlay"
                viewBox="0 0 1 1"
                preserveAspectRatio="none"
                onPointerDown={handleOverlayPointerDown}
                onPointerMove={handleOverlayPointerMove}
                onPointerUp={handleOverlayPointerUp}
                onPointerCancel={handleOverlayPointerUp}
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

            {hasAnnotateAnchor && (
              <form
                className={styles.annotateComposer}
                data-testid="cloud-annotate-composer"
                onSubmit={event => {
                  event.preventDefault();
                  void submitAnnotatedComment();
                }}
              >
                <div className={styles.row}>
                  <span className={styles.badge}>
                    {annotateTool === 'element' && selected
                      ? selected.label
                      : annotateTool === 'region' && draftRegionPx
                        ? commentCopy.modeRegion
                        : `${commentCopy.modePen} (${draftMarks.length})`}
                  </span>
                </div>
                <Textarea
                  aria-label={commentCopy.addCommentTitle}
                  placeholder={commentCopy.commentPlaceholder}
                  rows={2}
                  dir="auto"
                  disabled={submittingAnnotation || Boolean(comments?.pending)}
                  value={annotateNote}
                  onChange={e => setAnnotateNote(e.target.value)}
                />
                <div className={styles.row}>
                  <Button size="xs" variant="primary"
                    type="submit"
                    disabled={!annotateNote.trim() || submittingAnnotation || Boolean(comments?.pending)}
                  >
                    {submittingAnnotation ? commentCopy.submittingComment : commentCopy.submitComment}
                  </Button>
                  <Button size="xs" variant="ghost"
                    type="button"
                    disabled={submittingAnnotation}
                    onClick={() => {
                      setAnnotateNote('');
                      setDraftRegionNorm(null);
                      setDraftMarks([]);
                      if (annotateTool === 'element') setSelected(null);
                    }}
                  >
                    {commentCopy.cancel}
                  </Button>
                </div>
              </form>
            )}
          </div>
        ) : (
          <textarea
            className={styles.source}
            dir="ltr"
            spellCheck={false}
            aria-label={t('fileViewer.source')}
            value={text}
            readOnly={!writable || saving || agentBusy}
            onChange={event => { setSelected(null); edit(event.target.value, false); }}
            onKeyDown={event => {
              if ((event.ctrlKey || event.metaKey) && event.key === 's') {
                event.preventDefault();
                if (state.hasUnsavedChanges) void save(text, false);
              }
            }}
          />
        )}
        {writable && !showVisualPanel && !showAnnotateControls && (source || state.hasUnsavedChanges) && (
          <div className={`${styles.toolbar} ${styles.row}`}>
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
      {showVisualPanel && (
        <aside className={styles.panel}>
          <CloudVisualEditPanel
            selected={selected}
            syncVersion={panelSyncVersion}
            writable={writable}
            dirty={state.hasUnsavedChanges}
            canUndo={canUndoVisualHistory(history)}
            canRedo={canRedoVisualHistory(history)}
            saving={saving}
            conflict={hasConflict}
            busy={Boolean(state.busy)}
            agentBusy={agentBusy}
            onApplyPatch={handleApplyVisualPatch}
            onSelectAncestor={handleSelectAncestor}
            onUploadImage={handleUploadImage}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onSave={overwrite => void save(text, true, overwrite)}
            onDiscard={handleDiscard}
          >
            {commentTarget && (targetPins.length > 0 || (!historical && comments?.canComment)) && (
              <div className={styles.commentSection}>
                {targetPins.map(pin => (
                  <p key={pin.id}>
                    <strong>{pin.authorDisplayName}</strong> {pin.note}
                  </p>
                ))}
                {!historical && Boolean(comments?.canComment) && (
                  <>
                    <Input
                      placeholder={commentCopy.commentPlaceholder}
                      aria-label={t('chat.comments.placeholder')}
                      value={note}
                      disabled={submittingVisualNote || Boolean(comments?.pending)}
                      onChange={event => setNote(event.target.value)}
                    />
                    <Button size="xs" variant="ghost"
                      type="button"
                      disabled={!note.trim() || submittingVisualNote || Boolean(comments?.pending)}
                      onClick={async () => {
                        if (submittingVisualNote || !selected) return;
                        const submitPath = path;
                        setSubmittingVisualNote(true);
                        try {
                          const { iframe, width: vw, height: vh } = getStageViewport();
                          const liveRect = previewRef.current?.getElementRect(selected.selector, selected.elementId)
                            ?? selected.rect;
                          const scrollPos = previewRef.current?.getScrollPosition() ?? { x: 0, y: 0 };
                          const previewDataUrl = await capturePreview(iframe, { box: liveRect });
                          if (activePathRef.current !== submitPath) return;
                          if (await comments?.save(
                            { ...commentTarget, position: liveRect },
                            note,
                            false,
                            undefined,
                            undefined,
                            { previewDataUrl, anchorExtra: { viewport: { width: vw, height: vh }, scroll: scrollPos } },
                          )) {
                            setNote('');
                          }
                        } finally {
                          setSubmittingVisualNote(false);
                        }
                      }}
                    >
                      {t('chat.comments.add')}
                    </Button>
                  </>
                )}
              </div>
            )}
          </CloudVisualEditPanel>
        </aside>
      )}
    </>
  );
}

function CloudImage({ cloud, path, versionId, manifest }: Pick<Props, 'cloud' | 'path' | 'versionId' | 'manifest'>) {
  const urls = usePreviewAssets(cloud, versionId, manifest, [path])?.urls;
  return <img alt={path} src={urls?.get(path)} />;
}

interface CloudPreviewProps extends Props {
  markup: string;
  reloadSeq: number;
  fileComments: DesignCommentRecord[];
  stagedAssets: Map<string, StagedCloudVisualAsset>;
  getStagedAsset: (projectPath: string) => StagedCloudVisualAsset | undefined;
  selectedSelector?: string;
  selectedElementId?: string;
  restoreScrollY?: number;
  onSyncPreviewMarkup: () => void;
  onShortcut: (action: VisualShortcutAction) => void;
  onPinsLayout: (pins: CanvasPinLayout[], brokenIds: Set<string>) => void;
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
    markup, cloud, reloadSeq, fileComments, stagedAssets, getStagedAsset, controller, manifest, versionId,
    path, inspect, selectedSelector, selectedElementId, restoreScrollY,
    onSyncPreviewMarkup, onShortcut, onPinsLayout, onSelect,
  },
  ref,
) {
  const { t } = useI18n();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const hoverBoxRef = useRef<HTMLDivElement | null>(null);
  const selectBoxRef = useRef<HTMLDivElement | null>(null);
  const selectedElRef = useRef<Element | null>(null);
  const locatedElRef = useRef<Element | null>(null);
  const pendingLocateRef = useRef<CloudLocateRequest | null>(null);
  const cleanupListenersRef = useRef<(() => void) | null>(null);
  const lastPinsSignatureRef = useRef('');

  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const onShortcutRef = useRef(onShortcut);
  onShortcutRef.current = onShortcut;
  const onSyncPreviewMarkupRef = useRef(onSyncPreviewMarkup);
  onSyncPreviewMarkupRef.current = onSyncPreviewMarkup;
  const onPinsLayoutRef = useRef(onPinsLayout);
  onPinsLayoutRef.current = onPinsLayout;
  const fileCommentsRef = useRef(fileComments);
  fileCommentsRef.current = fileComments;
  const inspectRef = useRef(inspect);
  inspectRef.current = inspect;
  const pathRef = useRef(path);
  pathRef.current = path;

  const paths = useMemo(() => new Set(manifest.map(item => item.path)), [manifest]);
  const effectivePaths = useMemo(() => {
    if (stagedAssets.size === 0) return paths;
    const merged = new Set(paths);
    stagedAssets.forEach((_, assetPath) => merged.add(assetPath));
    return merged;
  }, [paths, stagedAssets]);

  const sheets = useMemo(() => projectStylesheets(markup, path, paths), [markup, path, paths]);
  const assets = useMemo(() => [...new Set([
    ...collectPreviewAssetPaths(markup, path, paths).filter(name => paths.has(name)),
    ...sheets.flatMap(sheet => sheet.path ? [sheet.path] : []),
  ])], [markup, path, paths, sheets]);
  const syncMarkupBeforeAssetsCommit = useCallback(() => {
    // Flush any 60fps live edits into previewMarkup in the same batch before srcDoc reloads.
    onSyncPreviewMarkupRef.current();
  }, []);
  const loaded = usePreviewAssets(cloud, versionId, manifest, assets, syncMarkupBeforeAssetsCommit);
  const urls = loaded?.urls;

  useEffect(() => () => {
    cleanupListenersRef.current?.();
    cleanupListenersRef.current = null;
  }, []);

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

    list.forEach((row, idx) => {
      const meta = readCloudCommentAnchorMeta(row);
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
          index: idx + 1,
          x: Math.max(12, Math.min(Math.max(12, vw - 12), Math.round(rawX))),
          y: Math.max(12, Math.min(Math.max(12, vh - 12), Math.round(rawY))),
          status: row.status,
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
          index: idx + 1,
          x: Math.max(12, Math.min(Math.max(12, vw - 12), Math.round(rawX))),
          y: Math.max(12, Math.min(Math.max(12, vh - 12), Math.round(rawY))),
          status: row.status,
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
        index: idx + 1,
        x: Math.max(12, Math.min(Math.max(12, vw - 12), Math.round(rawX))),
        y: Math.max(12, Math.min(Math.max(12, vh - 12), Math.round(rawY))),
        status: row.status,
        label: meta.label || row.body.slice(0, 48),
      });
    });

    const sig = JSON.stringify([pins, [...broken].sort()]);
    if (sig !== lastPinsSignatureRef.current) {
      lastPinsSignatureRef.current = sig;
      onPinsLayoutRef.current(pins, broken);
    }
  }, []);

  // Recompute pins whenever comments for this file change.
  useEffect(() => {
    recomputePins(iframeRef.current?.contentDocument);
  }, [fileComments, recomputePins]);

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
    const target = resolveVisualTarget(doc, request.selector, request.elementId);
    if (!target) return false;
    if (typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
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
        positionOutline(selectBoxRef.current, null);
        recomputePins(doc);
        return { applied: true, element: null };
      }
      selectedElRef.current = target;
      positionOutline(selectBoxRef.current, target);
      recomputePins(doc);
      return { applied: true, element: describeVisualElement(target, doc) };
    },
    selectElement(selector, elementId) {
      const doc = iframeRef.current?.contentDocument;
      if (!doc || doc.URL !== 'about:srcdoc') return null;
      const target = resolveVisualTarget(doc, selector, elementId);
      if (!target) return null;
      selectedElRef.current = target;
      locatedElRef.current = null;
      ensureOutlines(doc);
      positionOutline(selectBoxRef.current, target);
      return describeVisualElement(target, doc);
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
      if (!inspectRef.current) {
        positionOutline(selectBoxRef.current, null);
      }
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
    getIframe() {
      return iframeRef.current;
    },
  }), [resolveLiveImageSrc, ensureOutlines, recomputePins, applyLocateInDoc]);

  // Hide outlines when leaving inspect/element-pick mode and restore when re-entering.
  useEffect(() => {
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
      name => stagedAssets.get(name)?.dataUrl ?? assetUrl(loaded?.urls.get(name)))),
  [markup, sheets, loaded, path, effectivePaths, stagedAssets]);
  // The parent may inspect the DOM, but project scripts, forms and nested browsing contexts stay disabled.
  const policy = "default-src 'none'; style-src 'unsafe-inline' blob:; img-src data: blob:; font-src data: blob:; base-uri 'none'";

  return (
    <iframe
      key={reloadSeq}
      ref={iframeRef}
      title={t('common.preview')}
      sandbox="allow-same-origin"
      referrerPolicy="no-referrer"
      srcDoc={`<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}">${body}`}
      onLoad={event => {
        const iframe = event.currentTarget;
        const doc = iframe.contentDocument;
        if (!doc || doc.URL !== 'about:srcdoc') return;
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
        }
        recomputePins(doc);

        const syncOutlinePosition = () => {
          const activeTarget = inspectRef.current ? selectedElRef.current : locatedElRef.current;
          if (activeTarget) {
            positionOutline(selectBoxRef.current, activeTarget);
          }
          recomputePins(doc);
        };
        const win = iframe.contentWindow;
        if (win && typeof win.addEventListener === 'function') {
          win.addEventListener('scroll', syncOutlinePosition, { passive: true });
          win.addEventListener('resize', syncOutlinePosition, { passive: true });
          cleanupListenersRef.current = () => {
            win.removeEventListener('scroll', syncOutlinePosition);
            win.removeEventListener('resize', syncOutlinePosition);
          };
        }

        doc.onkeydown = keyEvent => {
          if (!inspectRef.current || !(keyEvent.metaKey || keyEvent.ctrlKey)) return;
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
          const raw = move.target as Element | null;
          const target = normalizeVisualTarget(raw);
          if (!target || target === doc.body || target === doc.documentElement || isVisualOutlineNode(target)) {
            positionOutline(hoverBoxRef.current, null);
            return;
          }
          ensureOutlines(doc);
          positionOutline(hoverBoxRef.current, target);
        };
        doc.onmouseleave = () => {
          positionOutline(hoverBoxRef.current, null);
        };
        doc.onclick = click => {
          // Always block link navigation inside the sandboxed srcdoc preview so the iframe
          // cannot escape `about:srcdoc` into same-origin host routes.
          click.preventDefault();
          if (!inspectRef.current) {
            if (locatedElRef.current) {
              locatedElRef.current = null;
              positionOutline(selectBoxRef.current, null);
            }
            return;
          }
          const raw = click.target as Element | null;
          const target = normalizeVisualTarget(raw);
          if (!target || target === doc.body || target === doc.documentElement || !doc.body.contains(target)) return;
          selectedElRef.current = target;
          locatedElRef.current = null;
          ensureOutlines(doc);
          positionOutline(selectBoxRef.current, target);
          const described = describeVisualElement(target, doc);
          if (described) onSelectRef.current(described, false);
        };
      }}
    />
  );
});
