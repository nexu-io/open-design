import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Button } from '@open-design/components';
import {
  DEFAULT_CANVAS_PAGE_ID,
  DEFAULT_CANVAS_PAGE_NAME,
  deriveAutoCanvasManifest,
  type CanvasArtboard,
  type CanvasManifest,
  type ChatCommentAttachment,
  type PreviewComment,
  type PreviewCommentTarget,
  type WorkspaceCollabContext,
} from '@open-design/contracts';
import { useT } from '../../i18n';
import {
  createCanvasArtboard,
  deleteCanvasArtboard,
  fetchProjectCanvas,
  patchCanvasArtboard,
  saveProjectCanvas,
} from '../../providers/canvas';
import { fetchProjectFileText, projectRawUrl } from '../../providers/registry';
import { downloadProjectArchive } from '../../runtime/exports';
import type { ProjectFile } from '../../types';
import type { CommentSendResult } from '../comment-send-result';
import { STAGE_ATTACHMENT_EVENT, type StageAttachmentEventDetail } from '../ChatComposer';
import { Icon } from '../Icon';
import type { CanvasPickedElement } from './artboard-inspect-bridge';
import {
  CanvasArtboardFrame,
  type CanvasArtboardLocalAnnotation,
  type CanvasTool,
} from './CanvasArtboardFrame';
import { CanvasToolbarCapsule } from './CanvasToolbarCapsule';
import {
  buildProjectCanvasGridLayout,
  CANVAS_ZOOM_PRESETS,
  canvasToArtboardLocal,
  computeArtboardsBounds,
  computeFitTransform,
  computeSingleArtboardDetailFitLayoutMargin,
  computeSingleArtboardDetailScale,
  defaultSingleArtboardDetailZoomMode,
  findArtboardContainingPoint,
  getViewportWorldRect,
  isArtboardInWorldRect,
  isImageFilePath,
  screenToCanvas,
  shouldSyncViewportWindow,
  zoomAroundPoint,
  type CanvasArtboardChild,
  type CanvasResolvedArtboard,
  type CanvasTransform,
  type SingleFocusScaleMode,
} from './canvas-viewport';
import {
  CANVAS_LAYOUT_WORKER_THRESHOLD,
  computeProjectCanvasGridLayoutAsync,
} from './canvas-layout-worker';
import {
  isCanvasArtboardInlineEditable,
  shouldExitCanvasInlineEditOnEscape,
  shouldShowCanvasArtboardDetailEditButton,
  shouldShowCanvasArtboardDetailExitEditButton,
} from './canvas-inline-edit';
import styles from './CanvasWorkspaceView.module.css';

export interface CanvasFileViewerRenderOptions {
  artboardId: string;
  workspaceActive: boolean;
  canvasArtboardDetailEmbed: boolean;
  canvasDetailViewerToolbarHost: HTMLElement | null;
  canvasDetailFileActionsHost: HTMLElement | null;
  manualEditEnterRequest: { nonce: number } | null;
  manualEditExitRequest: { nonce: number } | null;
  onManualEditActiveChange: (active: boolean) => void;
}

const EMPTY_ANNOTATIONS: readonly CanvasArtboardLocalAnnotation[] = [];
const EMPTY_COMMENTS: readonly PreviewComment[] = [];
const VIEWPORT_OVERSCAN_PX = 480;
const GESTURE_SETTLE_MS = 140;

function computeHeaderCounterScale(scale: number): number {
  return Math.min(2.2, Math.max(1, 1 / Math.max(scale, 0.32)));
}

type CanvasAnnotation = CanvasArtboardLocalAnnotation;

interface PendingCommentAnchor {
  artboard: CanvasArtboard;
  localX: number;
  localY: number;
}

export interface CanvasWorkspaceViewProps {
  projectId: string;
  projectName?: string;
  files: ProjectFile[];
  filesRefreshKey: number;
  workspaceContext?: WorkspaceCollabContext | null;
  previewComments: PreviewComment[];
  readOnly: boolean;
  initialFocusFile?: string | null;
  /** External request to focus/pan to a file on the canvas without spawning a separate workspace tab. */
  focusRequest?: { file: string; nonce: number } | null;
  onRefreshFiles: () => void;
  onOpenFileAsTab: (fileName: string) => void;
  onSavePreviewComment?: (
    target: PreviewCommentTarget,
    note: string,
    attachAfterSave: boolean,
    images?: File[],
    commentId?: string,
  ) => Promise<PreviewComment | null>;
  onSendBoardCommentAttachments?: (
    attachments: ChatCommentAttachment[],
    images?: File[],
  ) => Promise<CommentSendResult> | CommentSendResult;
  renderArtboardFileViewer: (
    file: ProjectFile,
    options: CanvasFileViewerRenderOptions,
  ) => ReactNode;
}

const SINGLE_PERCENT_OPTIONS = [50, 75, 100, 125, 150, 200] as const;

export function CanvasWorkspaceView({
  projectId,
  projectName,
  files,
  filesRefreshKey,
  workspaceContext,
  previewComments,
  readOnly,
  initialFocusFile,
  focusRequest,
  onRefreshFiles,
  onOpenFileAsTab,
  onSavePreviewComment,
  onSendBoardCommentAttachments,
  renderArtboardFileViewer,
}: CanvasWorkspaceViewProps) {
  const t = useT();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const worldRef = useRef<HTMLDivElement | null>(null);
  const zoomLabelRef = useRef<HTMLSpanElement | null>(null);
  const singleStageRef = useRef<HTMLDivElement | null>(null);

  const [manifest, setManifest] = useState<CanvasManifest | null>(null);
  const [loading, setLoading] = useState(true);
  const [activePageId, setActivePageId] = useState<string>(DEFAULT_CANVAS_PAGE_ID);
  const [viewMode, setViewMode] = useState<'canvas' | 'single'>('canvas');
  const [selectedArtboardId, setSelectedArtboardId] = useState<string | null>(null);
  const [selectedTileFile, setSelectedTileFile] = useState<string | null>(null);
  const [assetGridOffsets, setAssetGridOffsets] = useState<Record<string, { x: number; y: number }>>({});
  const [pickedElement, setPickedElement] = useState<CanvasPickedElement | null>(null);
  const [activeTool, setActiveTool] = useState<CanvasTool>('select');
  const [interactiveMode, setInteractiveMode] = useState(false);
  const [singleModeEditEnterNonce, setSingleModeEditEnterNonce] = useState(0);
  const [singleModeEditExitNonce, setSingleModeEditExitNonce] = useState(0);
  const [singleDetailManualEditActive, setSingleDetailManualEditActive] = useState(false);
  const [spacePressed, setSpacePressed] = useState(false);
  const [panning, setPanning] = useState(false);

  // Committed camera state drives virtualization windows, settled header
  // counter-scaling, and zoom menu highlight. Live pan/zoom updates bypass
  // React via `transformRef` + coalesced rAF writes to `worldRef.current`.
  const initialTransform: CanvasTransform = { x: 48, y: 64, scale: 0.4 };
  const [transform, setTransform] = useState<CanvasTransform>(initialTransform);
  const transformRef = useRef<CanvasTransform>(initialTransform);
  const committedTransformRef = useRef<CanvasTransform>(initialTransform);
  const zoomRef = useRef<number>(initialTransform.scale);
  const cameraRafRef = useRef<number | null>(null);
  const gestureSettleTimerRef = useRef<number | null>(null);

  const [stageSize, setStageSize] = useState({ width: 1000, height: 700 });
  const stageSizeRef = useRef(stageSize);
  stageSizeRef.current = stageSize;
  const stageOriginRef = useRef({ left: 0, top: 0 });
  const hasAutoFittedRef = useRef(false);

  const applyCameraImmediate = useCallback(
    (next: CanvasTransform, options?: { gesturing?: boolean; isZoom?: boolean }) => {
      transformRef.current = next;
      zoomRef.current = next.scale;

      const writeDom = () => {
        cameraRafRef.current = null;
        const cur = transformRef.current;
        const worldEl = worldRef.current;
        if (worldEl) {
          worldEl.style.transform = `translate3d(${cur.x}px, ${cur.y}px, 0) scale(${cur.scale})`;
          if (!options?.gesturing) {
            worldEl.style.setProperty(
              '--canvas-header-scale',
              computeHeaderCounterScale(cur.scale).toFixed(3),
            );
          }
        }
        const labelEl = zoomLabelRef.current;
        if (labelEl) {
          const text = `${Math.round(cur.scale * 100)}%`;
          if (labelEl.textContent !== text) labelEl.textContent = text;
        }
      };

      if (!options?.gesturing) {
        if (cameraRafRef.current !== null) {
          cancelAnimationFrame(cameraRafRef.current);
          cameraRafRef.current = null;
        }
        if (gestureSettleTimerRef.current !== null) {
          window.clearTimeout(gestureSettleTimerRef.current);
          gestureSettleTimerRef.current = null;
        }
        if (stageRef.current?.dataset.gesturing) {
          delete stageRef.current.dataset.gesturing;
        }
        writeDom();
        committedTransformRef.current = next;
        setTransform(next);
        return;
      }

      // Active wheel/drag gesture: update GPU transform in coalesced rAF with
      // ZERO React re-renders unless newly revealed offscreen tiles need streaming.
      if (stageRef.current && stageRef.current.dataset.gesturing !== 'true') {
        stageRef.current.dataset.gesturing = 'true';
      }
      if (cameraRafRef.current === null) {
        cameraRafRef.current = requestAnimationFrame(writeDom);
      }

      // Zooming IN never reveals new tiles (everything visible is already mounted),
      // so defer pruning offscreen tiles until gesture settles for flat 120 FPS.
      // Zooming OUT or panning far streams newly revealed tiles via startTransition.
      const committed = committedTransformRef.current;
      const needsWindowSync = options.isZoom
        ? next.scale < committed.scale * 0.65
        : shouldSyncViewportWindow(
            committed,
            next,
            stageSizeRef.current.width,
            stageSizeRef.current.height,
            VIEWPORT_OVERSCAN_PX * 0.6,
            0.35,
          );
      if (needsWindowSync) {
        committedTransformRef.current = next;
        startTransition(() => {
          setTransform(next);
        });
      }

      if (gestureSettleTimerRef.current !== null) {
        window.clearTimeout(gestureSettleTimerRef.current);
      }
      gestureSettleTimerRef.current = window.setTimeout(() => {
        gestureSettleTimerRef.current = null;
        if (stageRef.current?.dataset.gesturing) {
          delete stageRef.current.dataset.gesturing;
        }
        const settled = transformRef.current;
        if (worldRef.current) {
          worldRef.current.style.setProperty(
            '--canvas-header-scale',
            computeHeaderCounterScale(settled.scale).toFixed(3),
          );
        }
        committedTransformRef.current = settled;
        startTransition(() => {
          setTransform(settled);
        });
      }, GESTURE_SETTLE_MS);
    },
    [],
  );

  useEffect(
    () => () => {
      if (cameraRafRef.current !== null) cancelAnimationFrame(cameraRafRef.current);
      if (gestureSettleTimerRef.current !== null) window.clearTimeout(gestureSettleTimerRef.current);
    },
    [],
  );

  // Single-artboard focus zoom bar (`填满 | 适应 | 100%`)
  const [singleZoomMode, setSingleZoomMode] = useState<SingleFocusScaleMode>(
    defaultSingleArtboardDetailZoomMode(),
  );
  const [singleZoomPercent, setSingleZoomPercent] = useState<number>(100);
  const [singleStageSize, setSingleStageSize] = useState({ width: 900, height: 700 });
  const [singlePercentMenuOpen, setSinglePercentMenuOpen] = useState(false);
  const [canvasDetailViewerToolbarHost, setCanvasDetailViewerToolbarHost] = useState<HTMLElement | null>(
    null,
  );
  const [canvasDetailFileActionsHost, setCanvasDetailFileActionsHost] = useState<HTMLElement | null>(
    null,
  );

  // Topbar / bottom-right dropdowns
  const [pageMenuOpen, setPageMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false);

  // Loaded HTML content cache keyed by `${file}:${filesRefreshKey}`
  const [htmlByFile, setHtmlByFile] = useState<Record<string, string>>({});

  // Canvas vector annotations
  const [annotations, setAnnotations] = useState<CanvasAnnotation[]>([]);
  const [draftAnnotation, setDraftAnnotation] = useState<CanvasAnnotation | null>(null);

  // Pending inline comment pin
  const [pendingComment, setPendingComment] = useState<PendingCommentAnchor | null>(null);
  const [commentDraft, setCommentDraft] = useState('');

  // Reset auto-fit when switching project
  useEffect(() => {
    hasAutoFittedRef.current = false;
    setPickedElement(null);
    setSelectedTileFile(null);
    setAssetGridOffsets({});
    setAnnotations([]);
    setPendingComment(null);
    setSingleDetailManualEditActive(false);
  }, [projectId]);

  const requestSingleModeManualEditEnter = useCallback(() => {
    setSingleModeEditEnterNonce((value) => value + 1);
  }, []);

  const requestSingleModeManualEditExit = useCallback(() => {
    setSingleModeEditExitNonce((value) => value + 1);
  }, []);

  const handleDetailManualEditActiveChange = useCallback((active: boolean) => {
    setSingleDetailManualEditActive(active);
  }, []);

  useEffect(() => {
    if (viewMode !== 'single') {
      setSingleDetailManualEditActive(false);
      return;
    }
    singleStageRef.current?.focus({ preventScroll: true });
  }, [viewMode, selectedArtboardId]);

  // Measure canvas stage viewport for fit-all and lazy culling
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const syncOrigin = () => {
      const box = el.getBoundingClientRect();
      stageOriginRef.current = { left: box.left, top: box.top };
    };
    syncOrigin();
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      syncOrigin();
      if (rect && rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    });
    ro.observe(el);
    window.addEventListener('resize', syncOrigin);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncOrigin);
    };
  }, [viewMode]);

  useEffect(() => {
    const el = singleStageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setSingleStageSize({ width: rect.width, height: rect.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewMode]);

  // Load canvas manifest from daemon, falling back to local auto-derivation if
  // the daemon route is temporarily unreachable so pages/images still appear.
  const reloadCanvas = useCallback(async () => {
    try {
      const res = await fetchProjectCanvas(projectId, workspaceContext);
      setManifest(res.manifest);
      setActivePageId((prev) => {
        if (res.manifest.pages.some((p) => p.id === prev)) return prev;
        return res.manifest.pages[0]?.id ?? DEFAULT_CANVAS_PAGE_ID;
      });
    } catch {
      setManifest((prev) => {
        if (prev && prev.pages.some((p) => p.artboards.length > 0)) return prev;
        return deriveAutoCanvasManifest(files);
      });
    } finally {
      setLoading(false);
    }
  }, [files, projectId, workspaceContext]);

  useEffect(() => {
    void reloadCanvas();
  }, [reloadCanvas, filesRefreshKey]);

  const activePage = useMemo(() => {
    if (!manifest) return null;
    return manifest.pages.find((p) => p.id === activePageId) ?? manifest.pages[0] ?? null;
  }, [manifest, activePageId]);

  const manifestArtboards = activePage?.artboards ?? [];

  const layoutLabels = useMemo(
    () => ({
      images: t('designFiles.sectionImages'),
      scripts: t('designFiles.sectionScripts'),
      texts: t('designFiles.kindText'),
      fonts: 'Fonts',
      media: t('designFiles.kindBinary'),
      files: t('designFiles.sectionOther'),
    }),
    [t],
  );

  // Adaptive layout engine:
  // - Small/medium projects (< 1,500 files): single-pass sync (<0.2ms, zero IPC overhead).
  // - Large projects (>= 1,500 files): off-main-thread Web Worker so UI never blocks.
  const [workerBaseLayout, setWorkerBaseLayout] = useState<CanvasResolvedArtboard[] | null>(null);
  const useWorkerLayout = files.length >= CANVAS_LAYOUT_WORKER_THRESHOLD;

  useEffect(() => {
    if (!useWorkerLayout) {
      setWorkerBaseLayout(null);
      return;
    }
    let cancelled = false;
    void computeProjectCanvasGridLayoutAsync(manifestArtboards, files, layoutLabels).then(
      (layout) => {
        if (!cancelled) setWorkerBaseLayout(layout);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [files, layoutLabels, manifestArtboards, useWorkerLayout]);

  const baseResolvedArtboards = useMemo<CanvasResolvedArtboard[]>(() => {
    if (useWorkerLayout) {
      return workerBaseLayout ?? [];
    }
    return buildProjectCanvasGridLayout(manifestArtboards, files, layoutLabels);
  }, [files, layoutLabels, manifestArtboards, useWorkerLayout, workerBaseLayout]);

  const resolvedArtboards = useMemo<CanvasResolvedArtboard[]>(() => {
    if (Object.keys(assetGridOffsets).length === 0) return baseResolvedArtboards;
    return baseResolvedArtboards.map((entry) => {
      const custom = assetGridOffsets[entry.artboard.id];
      if (!entry.isAssetGrid || !custom) return entry;
      return {
        ...entry,
        artboard: { ...entry.artboard, x: custom.x, y: custom.y },
      };
    });
  }, [assetGridOffsets, baseResolvedArtboards]);

  const artboards = useMemo(
    () => resolvedArtboards.map((item) => item.artboard),
    [resolvedArtboards],
  );

  // External focus request from FileWorkspace (when Canvas Mode suppresses new
  // standalone file tabs and routes the resource onto the Canvas instead).
  useEffect(() => {
    if (!focusRequest?.file || resolvedArtboards.length === 0) return;
    const match = resolvedArtboards.find(
      (entry) =>
        entry.artboard.file === focusRequest.file
        || entry.children.some((child) => child.file === focusRequest.file),
    );
    if (!match) return;
    setSelectedArtboardId(match.artboard.id);
    setSelectedTileFile(focusRequest.file);
    setViewMode('canvas');
    if (stageSize.width > 0 && stageSize.height > 0) {
      applyCameraImmediate(
        computeFitTransform(
          computeArtboardsBounds([match.artboard]),
          stageSize.width,
          stageSize.height,
        ),
      );
    }
  }, [applyCameraImmediate, focusRequest, resolvedArtboards, stageSize.height, stageSize.width]);

  // Sync selected artboard when artboards or initialFocusFile change
  useEffect(() => {
    if (artboards.length === 0) {
      setSelectedArtboardId(null);
      return;
    }
    if (initialFocusFile) {
      const byFile = resolvedArtboards.find(
        (entry) =>
          entry.artboard.file === initialFocusFile
          || entry.children.some((c) => c.file === initialFocusFile),
      );
      if (byFile) {
        setSelectedArtboardId(byFile.artboard.id);
        setSelectedTileFile(initialFocusFile);
        return;
      }
    }
    setSelectedArtboardId((prev) =>
      prev && artboards.some((a) => a.id === prev) ? prev : artboards[0]!.id,
    );
  }, [artboards, initialFocusFile, resolvedArtboards]);

  const selectedArtboard = useMemo(
    () => artboards.find((a) => a.id === selectedArtboardId) ?? artboards[0] ?? null,
    [artboards, selectedArtboardId],
  );

  // Auto-fit once after first manifest + viewport size settle
  useEffect(() => {
    if (hasAutoFittedRef.current) return;
    if (artboards.length === 0 || stageSize.width <= 0 || stageSize.height <= 0) return;
    const bounds = computeArtboardsBounds(artboards);
    applyCameraImmediate(computeFitTransform(bounds, stageSize.width, stageSize.height));
    hasAutoFittedRef.current = true;
  }, [applyCameraImmediate, artboards, stageSize.width, stageSize.height]);

  // Visible world-space viewport rect (with overscan) shared across artboard &
  // tile-level spatial virtualization.
  const viewportWorldRect = useMemo(
    () => getViewportWorldRect(transform, stageSize.width, stageSize.height, VIEWPORT_OVERSCAN_PX),
    [transform, stageSize.width, stageSize.height],
  );

  // Compute which artboards are currently in viewport (with generous overscan)
  const visibleArtboardIds = useMemo(() => {
    const ids = new Set<string>();
    for (const ab of artboards) {
      if (isArtboardInWorldRect(ab, viewportWorldRect)) {
        ids.add(ab.id);
      }
    }
    return ids;
  }, [artboards, viewportWorldRect]);

  // Fetch HTML source lazily for in-viewport page artboards
  useEffect(() => {
    if (viewMode !== 'canvas') return;
    let cancelled = false;
    const filesToFetch = resolvedArtboards
      .filter(
        (entry) =>
          !entry.isAssetGrid
          && visibleArtboardIds.has(entry.artboard.id)
          && entry.artboard.file
          && !isImageFilePath(entry.artboard.file),
      )
      .map((entry) => entry.artboard.file);
    if (filesToFetch.length === 0) return;

    void Promise.all(
      filesToFetch.map(async (filePath) => {
        try {
          const text = await fetchProjectFileText(projectId, filePath, { workspaceContext });
          if (!cancelled && text != null) {
            setHtmlByFile((prev) => (prev[filePath] === text ? prev : { ...prev, [filePath]: text }));
          }
        } catch {
          // Ignore missing files (artboard stays skeleton)
        }
      }),
    );

    return () => {
      cancelled = true;
    };
  }, [artboards, visibleArtboardIds, projectId, filesRefreshKey, workspaceContext, viewMode]);

  const selectedResolvedArtboard = useMemo(
    () => resolvedArtboards.find((entry) => entry.artboard.id === selectedArtboardId) ?? null,
    [resolvedArtboards, selectedArtboardId],
  );

  const selectedArtboardInlineEditable = useMemo(
    () =>
      selectedResolvedArtboard
        ? isCanvasArtboardInlineEditable({
            readOnly,
            isAssetGrid: selectedResolvedArtboard.isAssetGrid,
            primaryFile: selectedResolvedArtboard.artboard.file,
          })
        : false,
    [readOnly, selectedResolvedArtboard],
  );

  // Keyboard shortcuts (Space to pan, single-letter tools, 0 to fit)
  useEffect(() => {
    const isTyping = (target: EventTarget | null) =>
      target instanceof HTMLElement
      && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        viewMode === 'single'
        && e.code === 'Escape'
        && shouldExitCanvasInlineEditOnEscape(singleDetailManualEditActive)
      ) {
        e.preventDefault();
        requestSingleModeManualEditExit();
        return;
      }
      if (viewMode === 'single') {
        if (isTyping(e.target)) return;
        if (e.key === 'Escape' && !singleDetailManualEditActive) {
          setSinglePercentMenuOpen(false);
        }
        return;
      }
      if (isTyping(e.target)) return;
      if (e.code === 'Space' && !e.repeat) {
        setSpacePressed(true);
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      switch (e.key.toLowerCase()) {
        case 'v':
          setActiveTool('select');
          break;
        case 'h':
          setActiveTool('hand');
          break;
        case 'c':
          setActiveTool('comment');
          break;
        case 't':
          setActiveTool('text');
          break;
        case 'p':
          setActiveTool('draw');
          break;
        case 'r':
          setActiveTool('rect');
          break;
        case 'o':
          setActiveTool('ellipse');
          break;
        case '0': {
          const bounds = computeArtboardsBounds(artboards);
          applyCameraImmediate(computeFitTransform(bounds, stageSize.width, stageSize.height));
          break;
        }
        case 'escape':
          setPickedElement(null);
          setPendingComment(null);
          setActiveTool('select');
          setPageMenuOpen(false);
          setExportMenuOpen(false);
          setZoomMenuOpen(false);
          setSinglePercentMenuOpen(false);
          break;
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    applyCameraImmediate,
    artboards,
    readOnly,
    requestSingleModeManualEditExit,
    singleDetailManualEditActive,
    stageSize.width,
    stageSize.height,
    viewMode,
  ]);

  const fitAll = useCallback(() => {
    const bounds = computeArtboardsBounds(artboards);
    applyCameraImmediate(computeFitTransform(bounds, stageSize.width, stageSize.height));
    setZoomMenuOpen(false);
  }, [applyCameraImmediate, artboards, stageSize.width, stageSize.height]);

  const fitSelected = useCallback(() => {
    if (!selectedArtboard) return;
    const bounds = computeArtboardsBounds([selectedArtboard]);
    applyCameraImmediate(computeFitTransform(bounds, stageSize.width, stageSize.height));
    setZoomMenuOpen(false);
  }, [applyCameraImmediate, selectedArtboard, stageSize.width, stageSize.height]);

  const setZoomPreset = useCallback(
    (scale: number) => {
      applyCameraImmediate(
        zoomAroundPoint(transformRef.current, scale, stageSize.width / 2, stageSize.height / 2),
      );
      setZoomMenuOpen(false);
    },
    [applyCameraImmediate, stageSize.width, stageSize.height],
  );

  // Wheel: attach native `{ passive: false }` listener so Ctrl/Meta/pinch zoom
  // and pan can cleanly preventDefault without passive-listener console errors,
  // and route directly into the imperative rAF GPU camera pipeline with zero
  // per-event layout reads (`getBoundingClientRect` is cached via ResizeObserver).
  useEffect(() => {
    const el = stageRef.current;
    if (!el || viewMode !== 'canvas') return;
    const refreshOrigin = () => {
      const box = el.getBoundingClientRect();
      stageOriginRef.current = { left: box.left, top: box.top };
    };
    refreshOrigin();
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const cur = transformRef.current;
      if (e.ctrlKey || e.metaKey) {
        const pointerX = e.clientX - stageOriginRef.current.left;
        const pointerY = e.clientY - stageOriginRef.current.top;
        const zoomFactor = Math.exp(-e.deltaY * 0.008);
        applyCameraImmediate(
          zoomAroundPoint(cur, cur.scale * zoomFactor, pointerX, pointerY),
          { gesturing: true, isZoom: true },
        );
      } else {
        applyCameraImmediate(
          {
            scale: cur.scale,
            x: cur.x - e.deltaX,
            y: cur.y - e.deltaY,
          },
          { gesturing: true, isZoom: false },
        );
      }
    };
    el.addEventListener('pointerenter', refreshOrigin, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('pointerenter', refreshOrigin);
      el.removeEventListener('wheel', onWheel);
    };
  }, [applyCameraImmediate, viewMode]);

  // Stage pointer-down: pan (hand/Space/middle-click) or draw/shape annotations
  const handleStagePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    setPageMenuOpen(false);
    setExportMenuOpen(false);
    setZoomMenuOpen(false);

    const isPanGesture =
      activeTool === 'hand' || spacePressed || e.button === 1;
    if (isPanGesture) {
      e.preventDefault();
      setPanning(true);
      const startX = e.clientX;
      const startY = e.clientY;
      const originX = transformRef.current.x;
      const originY = transformRef.current.y;
      const onMove = (ev: PointerEvent) => {
        applyCameraImmediate(
          {
            scale: transformRef.current.scale,
            x: originX + (ev.clientX - startX),
            y: originY + (ev.clientY - startY),
          },
          { gesturing: true },
        );
      };
      const onUp = () => {
        setPanning(false);
        applyCameraImmediate(transformRef.current);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return;
    }

    if (activeTool === 'draw' || activeTool === 'rect' || activeTool === 'ellipse') {
      const rect = e.currentTarget.getBoundingClientRect();
      const startWorld = screenToCanvas(
        e.clientX - rect.left,
        e.clientY - rect.top,
        transformRef.current,
      );
      const hitArtboard = findArtboardContainingPoint(artboards, startWorld.x, startWorld.y);
      const toLocal = (world: { x: number; y: number }) =>
        hitArtboard ? canvasToArtboardLocal(world.x, world.y, hitArtboard) : world;
      const startPt = toLocal(startWorld);
      const id = `ann-${Date.now()}`;
      const initial: CanvasAnnotation =
        activeTool === 'draw'
          ? { id, kind: 'draw', points: [startPt], artboardId: hitArtboard?.id }
          : {
              id,
              kind: activeTool,
              x: startPt.x,
              y: startPt.y,
              width: 1,
              height: 1,
              artboardId: hitArtboard?.id,
            };
      let latest = initial;
      setDraftAnnotation(initial);

      const onMove = (ev: PointerEvent) => {
        const worldPt = screenToCanvas(
          ev.clientX - rect.left,
          ev.clientY - rect.top,
          transformRef.current,
        );
        const pt = toLocal(worldPt);
        if (activeTool === 'draw') {
          latest = { ...latest, points: [...(latest.points ?? []), pt] };
        } else {
          latest = {
            ...latest,
            x: Math.min(startPt.x, pt.x),
            y: Math.min(startPt.y, pt.y),
            width: Math.abs(pt.x - startPt.x),
            height: Math.abs(pt.y - startPt.y),
          };
        }
        setDraftAnnotation(latest);
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        setDraftAnnotation(null);
        const isMeaningful =
          latest.kind === 'draw'
            ? (latest.points?.length ?? 0) > 2
            : (latest.width ?? 0) > 6 || (latest.height ?? 0) > 6;
        if (isMeaningful) {
          setAnnotations((prev) => [...prev, latest]);
          if (hitArtboard) setSelectedArtboardId(hitArtboard.id);
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return;
    }

    // Clicking empty background deselects picked element
    if (e.target === e.currentTarget) {
      setPickedElement(null);
    }
  };

  // Artboard drag / resize / rename / create / delete handlers
  const handleArtboardDrag = useCallback(
    (artboardId: string, x: number, y: number, commit: boolean) => {
      const entry = resolvedArtboards.find((item) => item.artboard.id === artboardId);
      if (entry?.isAssetGrid) {
        setAssetGridOffsets((prev) => ({ ...prev, [artboardId]: { x, y } }));
        return;
      }
      setManifest((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          pages: prev.pages.map((p) => ({
            ...p,
            artboards: p.artboards.map((a) =>
              a.id === artboardId ? { ...a, x, y } : a,
            ),
          })),
        };
      });
      if (commit && !readOnly) {
        void patchCanvasArtboard(projectId, artboardId, { x, y }, workspaceContext)
          .then((res) => setManifest(res.manifest))
          .catch(() => {});
      }
    },
    [projectId, readOnly, resolvedArtboards, workspaceContext],
  );

  const handleArtboardResize = useCallback(
    (artboardId: string, width: number, height: number, commit: boolean) => {
      setManifest((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          pages: prev.pages.map((p) => ({
            ...p,
            artboards: p.artboards.map((a) =>
              a.id === artboardId ? { ...a, width, height } : a,
            ),
          })),
        };
      });
      if (commit && !readOnly) {
        void patchCanvasArtboard(projectId, artboardId, { width, height }, workspaceContext)
          .then((res) => setManifest(res.manifest))
          .catch(() => {});
      }
    },
    [projectId, readOnly, workspaceContext],
  );

  const handleRenameArtboard = useCallback(
    (artboardId: string, title: string) => {
      setManifest((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          pages: prev.pages.map((p) => ({
            ...p,
            artboards: p.artboards.map((a) =>
              a.id === artboardId ? { ...a, title } : a,
            ),
          })),
        };
      });
      if (!readOnly) {
        void patchCanvasArtboard(projectId, artboardId, { title }, workspaceContext)
          .then((res) => setManifest(res.manifest))
          .catch(() => {});
      }
    },
    [projectId, readOnly, workspaceContext],
  );

  const handleCreateArtboard = useCallback(
    async (input: { title: string; width: number; height: number; preset?: string }) => {
      if (readOnly) return;
      try {
        const res = await createCanvasArtboard(
          projectId,
          {
            pageId: activePage?.id,
            title: input.title,
            width: input.width,
            height: input.height,
            preset: input.preset,
          },
          workspaceContext,
        );
        setManifest(res.manifest);
        setSelectedArtboardId(res.artboard.id);
        onRefreshFiles();
      } catch (err) {
        console.warn('[CanvasWorkspaceView] create artboard failed:', err);
      }
    },
    [activePage?.id, onRefreshFiles, projectId, readOnly, workspaceContext],
  );

  const handleRemoveArtboard = useCallback(
    (artboard: CanvasArtboard) => {
      if (readOnly) return;
      void deleteCanvasArtboard(projectId, artboard.id, { deleteFile: false }, workspaceContext)
        .then((res) => {
          setManifest(res.manifest);
          if (selectedArtboardId === artboard.id) setSelectedArtboardId(null);
        })
        .catch(() => {});
    },
    [projectId, readOnly, selectedArtboardId, workspaceContext],
  );

  const handleAddPage = useCallback(async () => {
    if (!manifest || readOnly) return;
    const nextIdx = manifest.pages.length + 1;
    const nextPageId = `page-${nextIdx}`;
    const nextManifest: CanvasManifest = {
      ...manifest,
      pages: [
        ...manifest.pages,
        { id: nextPageId, name: `Page ${nextIdx}`, artboards: [] },
      ],
    };
    try {
      const res = await saveProjectCanvas(
        projectId,
        { manifest: nextManifest, baseRevision: manifest.revision, mergeStrategy: 'merge-layout' },
        workspaceContext,
      );
      setManifest(res.manifest);
      setActivePageId(nextPageId);
      setPageMenuOpen(false);
    } catch (err) {
      console.warn('[CanvasWorkspaceView] add page failed:', err);
    }
  }, [manifest, projectId, readOnly, workspaceContext]);

  const handleExportSingleArtboard = useCallback(
    (artboard: CanvasArtboard) => {
      const url = projectRawUrl(projectId, artboard.file, workspaceContext);
      const a = document.createElement('a');
      a.href = url;
      a.download = artboard.file.split('/').pop() || `${artboard.id}.html`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setExportMenuOpen(false);
    },
    [projectId, workspaceContext],
  );

  const handleExportAllArchive = useCallback(() => {
    void downloadProjectArchive({
      projectId,
      fallbackTitle: projectName || projectId,
      workspaceContext,
    });
    setExportMenuOpen(false);
  }, [projectId, projectName, workspaceContext]);

  const openArtboardDetail = useCallback((artboardId: string) => {
    setSelectedArtboardId(artboardId);
    setInteractiveMode(false);
    setPendingComment(null);
    setPickedElement(null);
    setZoomMenuOpen(false);
    setSingleZoomMode(defaultSingleArtboardDetailZoomMode());
    setSinglePercentMenuOpen(false);
    setActiveTool('select');
    setViewMode('single');
  }, []);

  const handleFocusSingle = useCallback(
    (artboardId: string) => {
      openArtboardDetail(artboardId);
    },
    [openArtboardDetail],
  );

  const handleTextEditRequest = useCallback(
    (artboard: CanvasArtboard) => {
      openArtboardDetail(artboard.id);
    },
    [openArtboardDetail],
  );

  const buildFileViewerOptions = useCallback(
    (
      artboardId: string,
      options: { enterNonce: number; exitNonce: number },
    ): CanvasFileViewerRenderOptions => ({
      artboardId,
      workspaceActive: true,
      canvasArtboardDetailEmbed: true,
      canvasDetailViewerToolbarHost,
      canvasDetailFileActionsHost,
      manualEditEnterRequest: options.enterNonce > 0 ? { nonce: options.enterNonce } : null,
      manualEditExitRequest: options.exitNonce > 0 ? { nonce: options.exitNonce } : null,
      onManualEditActiveChange: handleDetailManualEditActiveChange,
    }),
    [
      canvasDetailFileActionsHost,
      canvasDetailViewerToolbarHost,
      handleDetailManualEditActiveChange,
    ],
  );

  const handleCommentClick = useCallback(
    (artboard: CanvasArtboard, localX: number, localY: number) => {
      setPendingComment({ artboard, localX, localY });
      setCommentDraft('');
    },
    [],
  );

  const handleSubmitPendingComment = async () => {
    if (!pendingComment) return;
    const note = commentDraft.trim();
    if (!note) return;
    const { artboard, localX, localY } = pendingComment;
    const position = {
      x: Math.round(localX),
      y: Math.round(localY),
      width: 24,
      height: 24,
    };
    const target: PreviewCommentTarget = {
      filePath: artboard.file,
      elementId: `canvas:${artboard.id}:${Math.round(localX)},${Math.round(localY)}`,
      selector: pickedElement?.artboardId === artboard.id ? pickedElement.selector : 'body',
      label: pickedElement?.artboardId === artboard.id
        ? `${artboard.title} › ${pickedElement.label}`
        : `${artboard.title} (${artboard.width}×${artboard.height})`,
      text: pickedElement?.artboardId === artboard.id ? pickedElement.text : '',
      position,
      htmlHint: pickedElement?.artboardId === artboard.id ? pickedElement.htmlHint : '',
    };
    if (onSavePreviewComment) {
      await onSavePreviewComment(target, note, false);
    } else if (onSendBoardCommentAttachments) {
      await onSendBoardCommentAttachments([
        {
          id: `canvas-cmt-${Date.now()}`,
          order: 1,
          filePath: artboard.file,
          elementId: target.elementId,
          label: target.label,
          selector: target.selector,
          comment: note,
          currentText: target.text,
          pagePosition: position,
          htmlHint: target.htmlHint,
          selectionKind: pickedElement?.artboardId === artboard.id ? 'element' : 'visual',
        },
      ]);
    }
    setPendingComment(null);
    setCommentDraft('');
    setActiveTool('select');
  };

  const handleAskAi = useCallback(
    (promptText: string) => {
      const targetArtboard = selectedArtboard ?? artboards[0] ?? null;
      const annotationSummary =
        annotations.length > 0
          ? ` [${annotations.length} canvas annotation(s)]`
          : '';
      const note =
        promptText
        || (pickedElement
          ? `Refine ${pickedElement.label} on artboard "${targetArtboard?.title ?? pickedElement.file}"${annotationSummary}`
          : targetArtboard
            ? `Update artboard "${targetArtboard.title}" (${targetArtboard.file}, ${targetArtboard.width}×${targetArtboard.height})${annotationSummary}`
            : `Update this canvas${annotationSummary}`);

      if (targetArtboard && onSendBoardCommentAttachments && promptText.length > 0) {
        const attachment: ChatCommentAttachment = {
          id: `canvas-ask-${Date.now()}`,
          order: 1,
          filePath: targetArtboard.file,
          elementId: pickedElement?.selector || `canvas:${targetArtboard.id}`,
          label: pickedElement
            ? `${targetArtboard.title} › ${pickedElement.label}`
            : `${targetArtboard.title} (${targetArtboard.width}×${targetArtboard.height})`,
          selector: pickedElement?.selector || 'body',
          comment: `${note}${annotationSummary}`,
          currentText: pickedElement?.text || '',
          pagePosition: pickedElement
            ? {
                x: pickedElement.rect.x,
                y: pickedElement.rect.y,
                width: pickedElement.rect.width,
                height: pickedElement.rect.height,
              }
            : { x: 0, y: 0, width: targetArtboard.width, height: targetArtboard.height },
          htmlHint: pickedElement?.htmlHint || '',
          selectionKind: pickedElement ? 'element' : 'visual',
        };
        void onSendBoardCommentAttachments([attachment]);
        setAnnotations([]);
        return;
      }

      // Stage file context into ChatComposer so user can compose freely in chat
      if (targetArtboard) {
        window.dispatchEvent(
          new CustomEvent<StageAttachmentEventDetail>(STAGE_ATTACHMENT_EVENT, {
            detail: {
              attachments: [
                {
                  name: targetArtboard.file,
                  path: targetArtboard.file,
                  kind: 'file',
                },
              ],
            },
          }),
        );
      }
    },
    [annotations.length, artboards, onSendBoardCommentAttachments, pickedElement, selectedArtboard],
  );

  // Comments indexed by filePath for pin rendering
  const commentsByFile = useMemo(() => {
    const map = new Map<string, PreviewComment[]>();
    for (const c of previewComments) {
      if (c.status === 'resolved') continue;
      const list = map.get(c.filePath) ?? [];
      list.push(c);
      map.set(c.filePath, list);
    }
    return map;
  }, [previewComments]);

  const handleSelectArtboard = useCallback((id: string) => {
    setSelectedArtboardId(id);
    setPickedElement((prev) => (prev && prev.artboardId !== id ? null : prev));
  }, []);

  const handleSelectChildTile = useCallback(
    (artboardId: string, child: CanvasArtboardChild) => {
      setSelectedArtboardId(artboardId);
      setSelectedTileFile(child.file);
      setPickedElement(null);
    },
    [],
  );

  const handleFocusChildTile = useCallback(
    (artboardId: string, child: CanvasArtboardChild) => {
      setSelectedTileFile(child.file);
      openArtboardDetail(artboardId);
    },
    [openArtboardDetail],
  );

  const focusedFile: ProjectFile | null = useMemo(() => {
    const selectedResolved = resolvedArtboards.find((r) => r.artboard.id === selectedArtboard?.id);
    const targetName =
      (selectedTileFile && selectedResolved?.children.some((c) => c.file === selectedTileFile)
        ? selectedTileFile
        : null)
      ?? selectedResolved?.children[0]?.file
      ?? selectedArtboard?.file
      ?? null;
    if (!targetName) return null;
    return (
      files.find((f) => f.name === targetName)
      ?? {
        name: targetName,
        kind: isImageFilePath(targetName) ? 'image' : 'html',
        mime: isImageFilePath(targetName) ? 'image/png' : 'text/html',
        size: 0,
        mtime: Date.now(),
      }
    );
  }, [files, resolvedArtboards, selectedArtboard, selectedTileFile]);

  const singleScale = useMemo(() => {
    if (!selectedArtboard) return 1;
    return computeSingleArtboardDetailScale(
      singleZoomMode,
      singleStageSize.width,
      singleStageSize.height,
      selectedArtboard.width,
      selectedArtboard.height,
      singleZoomPercent,
    );
  }, [
    selectedArtboard,
    singleStageSize.height,
    singleStageSize.width,
    singleZoomMode,
    singleZoomPercent,
  ]);

  const allRenderAnnotations = draftAnnotation
    ? [...annotations, draftAnnotation]
    : annotations;

  const annotationsByArtboard = useMemo(() => {
    const map = new Map<string, CanvasAnnotation[]>();
    for (const ann of allRenderAnnotations) {
      if (!ann.artboardId) continue;
      const list = map.get(ann.artboardId) ?? [];
      list.push(ann);
      map.set(ann.artboardId, list);
    }
    return map;
  }, [allRenderAnnotations]);

  const worldOnlyAnnotations = useMemo(
    () => allRenderAnnotations.filter((ann) => !ann.artboardId),
    [allRenderAnnotations],
  );

  const resolveAssetUrl = useCallback(
    (filePath: string) => projectRawUrl(projectId, filePath, workspaceContext),
    [projectId, workspaceContext],
  );

  const resolveProjectFile = useCallback(
    (fileName: string): ProjectFile =>
      files.find((f) => f.name === fileName)
      ?? {
        name: fileName,
        kind: isImageFilePath(fileName) ? 'image' : 'html',
        mime: isImageFilePath(fileName) ? 'image/png' : 'text/html',
        size: 0,
        mtime: Date.now(),
      },
    [files],
  );

  const renderArtboardDetailFileViewer = useCallback(
    (artboardId: string, fileName: string, enterNonce: number, exitNonce: number) =>
      renderArtboardFileViewer(
        resolveProjectFile(fileName),
        buildFileViewerOptions(artboardId, { enterNonce, exitNonce }),
      ),
    [buildFileViewerOptions, renderArtboardFileViewer, resolveProjectFile],
  );

  const baseHref = `/api/projects/${encodeURIComponent(projectId)}/raw/`;
  const zoomPercent = Math.round(transform.scale * 100);
  const stageClass = `${styles.stage} ${
    panning
      ? styles.stagePanning
      : activeTool === 'hand' || spacePressed
        ? styles.stageHand
        : activeTool === 'draw' || activeTool === 'rect' || activeTool === 'ellipse' || activeTool === 'comment'
          ? styles.stageCrosshair
          : ''
  }`;

  return (
    <div
      className={styles.root}
      data-testid="canvas-workspace-view"
      data-canvas-view-mode={viewMode}
    >
      {/* Secondary Top Bar: Page / Artboard Switcher + [⊞ | □] + Play / Tweaks / Export */}
      <div className={styles.topBar}>
        <div className={styles.topBarLeft}>
          <div className={styles.dropdownWrap}>
            <button
              type="button"
              className={styles.dropdownTrigger}
              data-testid="canvas-page-or-artboard-trigger"
              onClick={() => {
                setPageMenuOpen((v) => !v);
                setExportMenuOpen(false);
              }}
            >
              <span className={styles.dropdownTriggerLabel}>
                {viewMode === 'single' && selectedArtboard
                  ? selectedArtboard.title
                  : activePage?.name ?? DEFAULT_CANVAS_PAGE_NAME}
              </span>
              <Icon name="chevron-down" size={13} />
            </button>

            {pageMenuOpen ? (
              <div className={styles.menuPopover} role="menu">
                {viewMode === 'single' ? (
                  artboards.map((ab) => (
                    <button
                      key={ab.id}
                      type="button"
                      className={`${styles.menuItem} ${
                        ab.id === selectedArtboard?.id ? styles.menuItemActive : ''
                      }`}
                      onClick={() => {
                        setSelectedArtboardId(ab.id);
                        setPageMenuOpen(false);
                      }}
                    >
                      <span>{ab.title}</span>
                      <span className={styles.menuItemMeta}>
                        {ab.width}×{ab.height}
                      </span>
                    </button>
                  ))
                ) : (
                  <>
                    {(manifest?.pages ?? []).map((page) => (
                      <button
                        key={page.id}
                        type="button"
                        className={`${styles.menuItem} ${
                          page.id === activePage?.id ? styles.menuItemActive : ''
                        }`}
                        onClick={() => {
                          setActivePageId(page.id);
                          hasAutoFittedRef.current = false;
                          setPageMenuOpen(false);
                        }}
                      >
                        <span>{page.name}</span>
                        <span className={styles.menuItemMeta}>{page.artboards.length}</span>
                      </button>
                    ))}
                    {!readOnly ? (
                      <>
                        <div className={styles.menuDivider} />
                        <button
                          type="button"
                          className={styles.menuItem}
                          onClick={() => void handleAddPage()}
                        >
                          <span>+ {t('canvas.addPage')}</span>
                        </button>
                      </>
                    ) : null}
                  </>
                )}
              </div>
            ) : null}
          </div>

          <div className={styles.viewSwitch} role="group" aria-label={t('canvas.viewModeSwitch')}>
            <button
              type="button"
              className={`${styles.viewSwitchBtn} ${
                viewMode === 'canvas' ? styles.viewSwitchBtnActive : ''
              }`}
              data-testid="canvas-mode-overview-btn"
              title={t('canvas.modeCanvas')}
              aria-label={t('canvas.modeCanvas')}
              aria-pressed={viewMode === 'canvas'}
              onClick={() => setViewMode('canvas')}
            >
              <Icon name="grid-4" size={14} />
            </button>
            <button
              type="button"
              className={`${styles.viewSwitchBtn} ${
                viewMode === 'single' ? styles.viewSwitchBtnActive : ''
              }`}
              data-testid="canvas-mode-single-btn"
              title={t('canvas.modeSingle')}
              aria-label={t('canvas.modeSingle')}
              aria-pressed={viewMode === 'single'}
              onClick={() => {
                const artboardId = selectedArtboardId ?? artboards[0]?.id;
                if (artboardId) openArtboardDetail(artboardId);
              }}
            >
              <Icon name="artboard" size={14} />
            </button>
          </div>
        </div>

        <div className={styles.topBarRight}>
          {viewMode === 'canvas' ? (
            <button
              type="button"
              className={`${styles.topIconBtn} ${interactiveMode ? styles.topIconBtnActive : ''}`}
              title={interactiveMode ? t('canvas.exitInteractiveMode') : t('canvas.enterInteractiveMode')}
              aria-label={interactiveMode ? t('canvas.exitInteractiveMode') : t('canvas.enterInteractiveMode')}
              aria-pressed={interactiveMode}
              onClick={() => setInteractiveMode((v) => !v)}
            >
              <Icon name="play" size={14} />
            </button>
          ) : selectedArtboard ? (
            <button
              type="button"
              className={styles.topIconBtn}
              title={t('canvas.openAsFileTab')}
              aria-label={t('canvas.openAsFileTab')}
              onClick={() => onOpenFileAsTab(selectedArtboard.file)}
            >
              <Icon name="external-link" size={14} />
            </button>
          ) : null}

          <div className={styles.dropdownWrap}>
            <Button
              variant="primary"
              className={styles.exportBtn}
              data-testid="canvas-export-btn"
              onClick={() => {
                setExportMenuOpen((v) => !v);
                setPageMenuOpen(false);
              }}
            >
              <Icon name="download" size={13} />
              <span>{t('canvas.export')}</span>
            </Button>

            {exportMenuOpen ? (
              <div className={`${styles.menuPopover} ${styles.menuPopoverRight}`} role="menu">
                {selectedArtboard ? (
                  <button
                    type="button"
                    className={styles.menuItem}
                    onClick={() => handleExportSingleArtboard(selectedArtboard)}
                  >
                    <span>{t('canvas.exportSelectedArtboard')}</span>
                    <span className={styles.menuItemMeta}>{selectedArtboard.title}</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  className={styles.menuItem}
                  onClick={handleExportAllArchive}
                >
                  <span>{t('canvas.exportAllArchive')}</span>
                  <span className={styles.menuItemMeta}>ZIP</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Main Content: Infinite Canvas Overview (⊞) OR Single Artboard Focus (□) */}
      {viewMode === 'canvas' ? (
        <div
          ref={stageRef}
          className={stageClass}
          onPointerDown={handleStagePointerDown}
          onDoubleClick={(e) => {
            if (e.target === e.currentTarget) fitAll();
          }}
        >
          {!loading && artboards.length === 0 ? (
            <div className={styles.emptyState}>
              <Icon name="artboard" size={32} />
              <div className={styles.emptyTitle}>{t('canvas.emptyTitle')}</div>
              <div className={styles.emptyHint}>{t('canvas.emptyHint')}</div>
              {!readOnly ? (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() =>
                    void handleCreateArtboard({
                      title: 'Desktop Page',
                      width: 1440,
                      height: 900,
                      preset: 'desktop-web',
                    })
                  }
                >
                  <Icon name="plus" size={14} />
                  <span>{t('canvas.addArtboard')}</span>
                </Button>
              ) : null}
            </div>
          ) : (
            <div
              ref={worldRef}
              className={styles.world}
              style={{
                transform: `translate3d(${transformRef.current.x}px, ${transformRef.current.y}px, 0) scale(${transformRef.current.scale})`,
                ['--canvas-header-scale' as string]: computeHeaderCounterScale(transform.scale).toFixed(3),
              }}
            >
              {resolvedArtboards.map(({ artboard, children, isAssetGrid, gridMeta }) => {
                const isSelected = artboard.id === selectedArtboard?.id;
                const artboardAnnotations =
                  annotationsByArtboard.get(artboard.id) ?? EMPTY_ANNOTATIONS;
                const artboardComments = isAssetGrid
                  ? EMPTY_COMMENTS
                  : (commentsByFile.get(artboard.file) ?? EMPTY_COMMENTS);
                return (
                  <CanvasArtboardFrame
                    key={artboard.id}
                    artboard={artboard}
                    htmlSource={isAssetGrid ? null : (htmlByFile[artboard.file] ?? null)}
                    baseHref={baseHref}
                    childNodes={children}
                    isAssetGrid={isAssetGrid}
                    gridMeta={gridMeta}
                    viewportWorldRect={viewportWorldRect}
                    selectedChildFile={isSelected ? selectedTileFile : null}
                    resolveAssetUrl={resolveAssetUrl}
                    annotations={artboardAnnotations}
                    zoomRef={zoomRef}
                    annotationZoom={artboardAnnotations.length > 0 ? transform.scale : 1}
                    inViewport={visibleArtboardIds.has(artboard.id)}
                    selected={isSelected}
                    interactiveMode={interactiveMode}
                    activeTool={activeTool}
                    pickedElement={
                      pickedElement?.artboardId === artboard.id ? pickedElement : null
                    }
                    comments={artboardComments}
                    readOnly={readOnly}
                    onSelect={handleSelectArtboard}
                    onSelectChildTile={handleSelectChildTile}
                    onFocusChildTile={handleFocusChildTile}
                    onPickElement={setPickedElement}
                    onFocusSingle={handleFocusSingle}
                    onExportArtboard={handleExportSingleArtboard}
                    onRemoveArtboard={handleRemoveArtboard}
                    onRenameArtboard={handleRenameArtboard}
                    onDragMove={handleArtboardDrag}
                    onResizeMove={handleArtboardResize}
                    onCommentClick={handleCommentClick}
                    onTextEditRequest={handleTextEditRequest}
                  />
                );
              })}

              {/* Free-canvas SVG Annotation Layer (only strokes drawn outside every artboard) */}
              {worldOnlyAnnotations.length > 0 ? (
                <svg className={styles.annotationSvg} width="1" height="1">
                  {worldOnlyAnnotations.map((ann) => {
                    if (ann.kind === 'draw' && ann.points && ann.points.length > 1) {
                      const d = ann.points
                        .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`)
                        .join(' ');
                      return (
                        <path
                          key={ann.id}
                          d={d}
                          fill="none"
                          stroke="#1A74FF"
                          strokeWidth={Math.max(2, 3 / transform.scale)}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      );
                    }
                    if (ann.kind === 'rect') {
                      return (
                        <rect
                          key={ann.id}
                          x={ann.x ?? 0}
                          y={ann.y ?? 0}
                          width={ann.width ?? 0}
                          height={ann.height ?? 0}
                          fill="rgba(26, 116, 255, 0.08)"
                          stroke="#1A74FF"
                          strokeWidth={Math.max(2, 2.5 / transform.scale)}
                          rx={6}
                        />
                      );
                    }
                    if (ann.kind === 'ellipse') {
                      return (
                        <ellipse
                          key={ann.id}
                          cx={(ann.x ?? 0) + (ann.width ?? 0) / 2}
                          cy={(ann.y ?? 0) + (ann.height ?? 0) / 2}
                          rx={(ann.width ?? 0) / 2}
                          ry={(ann.height ?? 0) / 2}
                          fill="rgba(26, 116, 255, 0.08)"
                          stroke="#1A74FF"
                          strokeWidth={Math.max(2, 2.5 / transform.scale)}
                        />
                      );
                    }
                    return null;
                  })}
                </svg>
              ) : null}
            </div>
          )}

          {/* Inline Comment Composer anchored above capsule */}
          {pendingComment ? (
            <div className={styles.capsuleAnchor} style={{ bottom: '68px' }}>
              <div className={styles.capsulePopover} role="dialog" aria-label={t('canvas.toolComment')}>
                <div className={styles.popoverHeader}>
                  <span className={styles.popoverTitle}>
                    {pendingComment.artboard.title}
                  </span>
                  <button
                    type="button"
                    className={styles.artboardActionBtn}
                    aria-label={t('common.close')}
                    onClick={() => setPendingComment(null)}
                  >
                    <Icon name="close" size={13} />
                  </button>
                </div>
                <textarea
                  className={styles.askTextarea}
                  autoFocus
                  placeholder={t('canvas.commentPlaceholder')}
                  value={commentDraft}
                  onChange={(e) => setCommentDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handleSubmitPendingComment();
                    }
                  }}
                />
                <div className={styles.popoverFooter}>
                  <Button size="sm" variant="ghost" onClick={() => setPendingComment(null)}>
                    {t('common.cancel')}
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!commentDraft.trim()}
                    onClick={() => void handleSubmitPendingComment()}
                  >
                    {t('canvas.saveComment')}
                  </Button>
                </div>
              </div>
            </div>
          ) : null}

          {/* Bottom-Right Zoom Pill */}
          <div className={styles.zoomPillAnchor}>
            <button
              type="button"
              className={styles.zoomPill}
              data-testid="canvas-zoom-pill"
              onClick={() => setZoomMenuOpen((v) => !v)}
            >
              <span ref={zoomLabelRef}>{zoomPercent}%</span>
              <Icon name="chevron-down" size={12} />
            </button>
            {zoomMenuOpen ? (
              <div
                className={`${styles.menuPopover} ${styles.menuPopoverRight} ${styles.menuPopoverUp}`}
                role="menu"
              >
                <button type="button" className={styles.menuItem} onClick={fitAll}>
                  <span>{t('canvas.zoomFitAll')}</span>
                  <span className={styles.menuItemMeta}>0</span>
                </button>
                {selectedArtboard ? (
                  <button type="button" className={styles.menuItem} onClick={fitSelected}>
                    <span>{t('canvas.zoomFitSelected')}</span>
                  </button>
                ) : null}
                <div className={styles.menuDivider} />
                {CANVAS_ZOOM_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={`${styles.menuItem} ${
                      Math.abs(transform.scale - preset) < 0.02 ? styles.menuItemActive : ''
                    }`}
                    onClick={() => setZoomPreset(preset)}
                  >
                    <span>{Math.round(preset * 100)}%</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        /* Single-Artboard Focus Mode (□) with in-flow chrome + full-stage FileViewer */
        <div
          ref={singleStageRef}
          className={styles.singleStage}
          data-testid="canvas-single-stage"
          tabIndex={-1}
        >
          <div className={styles.singleDetailChrome} data-testid="canvas-detail-chrome">
            <div className={styles.singleDetailToolbarRow}>
              <div
                className={styles.singleDetailEditCluster}
                role="group"
                aria-label={t('canvas.editArtboard')}
              >
                {shouldShowCanvasArtboardDetailEditButton({
                  inArtboardDetail: true,
                  readOnly,
                  artboardEditable: selectedArtboardInlineEditable,
                  manualEditActive: singleDetailManualEditActive,
                }) ? (
                  <button
                    type="button"
                    className="viewer-action"
                    data-testid="canvas-detail-edit-btn"
                    title={t('canvas.editArtboardDetailHint')}
                    aria-label={t('canvas.editArtboardDetailHint')}
                    onClick={() => requestSingleModeManualEditEnter()}
                  >
                    <Icon name="edit" size={14} />
                    <span>{t('canvas.editArtboard')}</span>
                  </button>
                ) : null}
                {shouldShowCanvasArtboardDetailExitEditButton({
                  inArtboardDetail: true,
                  manualEditActive: singleDetailManualEditActive,
                }) ? (
                  <button
                    type="button"
                    className="viewer-action active"
                    data-testid="canvas-detail-exit-edit-btn"
                    title={t('canvas.exitInlineEdit')}
                    aria-label={t('canvas.exitInlineEdit')}
                    onClick={() => requestSingleModeManualEditExit()}
                  >
                    <Icon name="close" size={14} />
                    <span>{t('canvas.exitInlineEdit')}</span>
                  </button>
                ) : null}
              </div>
              <div
                ref={setCanvasDetailViewerToolbarHost}
                className={styles.singleDetailViewerToolbarSlot}
                data-testid="canvas-detail-viewer-toolbar-host"
              />
              <div
                className={`viewer-tabs ${styles.singleDetailZoomCluster}`}
                role="group"
                aria-label={t('canvas.singleZoomControls')}
              >
                <button
                  type="button"
                  className={`viewer-tab ${singleZoomMode === 'fill' ? 'active' : ''}`}
                  data-testid="canvas-detail-zoom-fill"
                  onClick={() => {
                    setSingleZoomMode('fill');
                    setSinglePercentMenuOpen(false);
                  }}
                >
                  {t('canvas.zoomFill')}
                </button>
                <button
                  type="button"
                  className={`viewer-tab ${singleZoomMode === 'fit' ? 'active' : ''}`}
                  data-testid="canvas-detail-zoom-fit"
                  onClick={() => {
                    setSingleZoomMode('fit');
                    setSinglePercentMenuOpen(false);
                  }}
                >
                  {t('canvas.zoomFit')}
                </button>
                <div className={styles.dropdownWrap}>
                  <button
                    type="button"
                    className={`viewer-tab ${singleZoomMode === 'percent' ? 'active' : ''}`}
                    data-testid="canvas-detail-zoom-percent"
                    onClick={() => setSinglePercentMenuOpen((v) => !v)}
                  >
                    {Math.round(singleScale * 100)}% ▾
                  </button>
                  {singlePercentMenuOpen ? (
                    <div className={`${styles.menuPopover} ${styles.menuPopoverRight}`} role="menu">
                      {SINGLE_PERCENT_OPTIONS.map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          className={`${styles.menuItem} ${
                            singleZoomMode === 'percent' && singleZoomPercent === pct
                              ? styles.menuItemActive
                              : ''
                          }`}
                          onClick={() => {
                            setSingleZoomMode('percent');
                            setSingleZoomPercent(pct);
                            setSinglePercentMenuOpen(false);
                          }}
                        >
                          <span>{pct}%</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
              <div
                ref={setCanvasDetailFileActionsHost}
                className={styles.singleDetailFileActionsSlot}
                data-testid="canvas-detail-file-actions-host"
              />
            </div>
          </div>

          {focusedFile && selectedArtboard ? (
            <div
              className={
                singleZoomMode === 'fill'
                  ? styles.singleViewerScrollFill
                  : styles.singleViewerScroll
              }
            >
              <div
                key={`${selectedArtboard.id}:${focusedFile.name}:${singleZoomMode}`}
                className={styles.singleViewerFullHost}
                style={
                  singleZoomMode === 'fit' || singleZoomMode === 'percent'
                    ? {
                        transform: `scale(${singleScale})`,
                        transformOrigin: 'top center',
                        marginBottom: `${computeSingleArtboardDetailFitLayoutMargin(
                          singleScale,
                          selectedArtboard.height,
                        )}px`,
                      }
                    : undefined
                }
              >
                {renderArtboardDetailFileViewer(
                  selectedArtboard.id,
                  focusedFile.name,
                  singleModeEditEnterNonce,
                  singleModeEditExitNonce,
                )}
              </div>
            </div>
          ) : (
            <div className={styles.emptyState}>
              <Icon name="artboard" size={28} />
              <div className={styles.emptyTitle}>{t('canvas.emptyTitle')}</div>
            </div>
          )}
        </div>
      )}

      {/* Overview-only floating tools — hidden in artboard detail to avoid stale canvas chrome */}
      {viewMode === 'canvas' ? (
        <CanvasToolbarCapsule
          activeTool={activeTool}
          viewMode={viewMode}
          selectedArtboard={selectedArtboard}
          pickedElement={pickedElement}
          annotationCount={annotations.length}
          readOnly={readOnly}
          onSelectTool={(tool) => {
            setActiveTool(tool);
            if (tool !== 'select') setInteractiveMode(false);
          }}
          onClearAnnotations={() => setAnnotations([])}
          onCreateArtboard={handleCreateArtboard}
          onAskAi={handleAskAi}
        />
      ) : null}
    </div>
  );
}
