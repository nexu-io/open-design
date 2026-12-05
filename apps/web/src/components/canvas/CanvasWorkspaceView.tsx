import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { Button } from '@open-design/components';
import {
  DEFAULT_CANVAS_PAGE_ID,
  DEFAULT_CANVAS_PAGE_NAME,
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
import { CanvasArtboardFrame, type CanvasTool } from './CanvasArtboardFrame';
import { CanvasToolbarCapsule } from './CanvasToolbarCapsule';
import {
  CANVAS_ZOOM_PRESETS,
  computeArtboardsBounds,
  computeFitTransform,
  computeSingleFocusScale,
  isArtboardInViewport,
  screenToCanvas,
  zoomAroundPoint,
  type CanvasTransform,
  type SingleFocusScaleMode,
} from './canvas-viewport';
import styles from './CanvasWorkspaceView.module.css';

interface CanvasAnnotation {
  id: string;
  kind: 'draw' | 'rect' | 'ellipse';
  points?: Array<{ x: number; y: number }>;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  artboardId?: string;
}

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
  onRefreshFiles: () => void;
  onOpenFileAsTab: (fileName: string) => void;
  onSavePreviewComment?: (input: {
    target: PreviewCommentTarget;
    note: string;
    xPct: number;
    yPct: number;
  }) => Promise<unknown> | unknown;
  onSendBoardCommentAttachments?: (
    attachments: ChatCommentAttachment[],
    images?: File[],
  ) => Promise<CommentSendResult> | CommentSendResult;
  renderFocusedFileViewer: (file: ProjectFile) => ReactNode;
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
  onRefreshFiles,
  onOpenFileAsTab,
  onSavePreviewComment,
  onSendBoardCommentAttachments,
  renderFocusedFileViewer,
}: CanvasWorkspaceViewProps) {
  const t = useT();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const singleStageRef = useRef<HTMLDivElement | null>(null);

  const [manifest, setManifest] = useState<CanvasManifest | null>(null);
  const [loading, setLoading] = useState(true);
  const [activePageId, setActivePageId] = useState<string>(DEFAULT_CANVAS_PAGE_ID);
  const [viewMode, setViewMode] = useState<'canvas' | 'single'>('canvas');
  const [selectedArtboardId, setSelectedArtboardId] = useState<string | null>(null);
  const [pickedElement, setPickedElement] = useState<CanvasPickedElement | null>(null);
  const [activeTool, setActiveTool] = useState<CanvasTool>('select');
  const [interactiveMode, setInteractiveMode] = useState(false);
  const [spacePressed, setSpacePressed] = useState(false);
  const [panning, setPanning] = useState(false);

  const [transform, setTransform] = useState<CanvasTransform>({ x: 48, y: 64, scale: 0.4 });
  const [stageSize, setStageSize] = useState({ width: 1000, height: 700 });
  const hasAutoFittedRef = useRef(false);

  // Single-artboard focus zoom bar (`填满 | 适应 | 100%`)
  const [singleZoomMode, setSingleZoomMode] = useState<SingleFocusScaleMode>('fit');
  const [singleZoomPercent, setSingleZoomPercent] = useState<number>(100);
  const [singleStageSize, setSingleStageSize] = useState({ width: 900, height: 700 });
  const [singlePercentMenuOpen, setSinglePercentMenuOpen] = useState(false);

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
    setAnnotations([]);
    setPendingComment(null);
  }, [projectId]);

  // Measure canvas stage viewport for fit-all and lazy culling
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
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

  // Load canvas manifest from daemon
  const reloadCanvas = useCallback(async () => {
    try {
      const res = await fetchProjectCanvas(projectId, workspaceContext);
      setManifest(res.manifest);
      setActivePageId((prev) => {
        if (res.manifest.pages.some((p) => p.id === prev)) return prev;
        return res.manifest.pages[0]?.id ?? DEFAULT_CANVAS_PAGE_ID;
      });
    } catch {
      // Keep existing manifest if background refresh transiently fails
    } finally {
      setLoading(false);
    }
  }, [projectId, workspaceContext]);

  useEffect(() => {
    void reloadCanvas();
  }, [reloadCanvas, filesRefreshKey]);

  const activePage = useMemo(() => {
    if (!manifest) return null;
    return manifest.pages.find((p) => p.id === activePageId) ?? manifest.pages[0] ?? null;
  }, [manifest, activePageId]);

  const artboards = activePage?.artboards ?? [];

  // Sync selected artboard when artboards or initialFocusFile change
  useEffect(() => {
    if (artboards.length === 0) {
      setSelectedArtboardId(null);
      return;
    }
    if (initialFocusFile) {
      const byFile = artboards.find((a) => a.file === initialFocusFile);
      if (byFile) {
        setSelectedArtboardId(byFile.id);
        return;
      }
    }
    setSelectedArtboardId((prev) =>
      prev && artboards.some((a) => a.id === prev) ? prev : artboards[0]!.id,
    );
  }, [artboards, initialFocusFile]);

  const selectedArtboard = useMemo(
    () => artboards.find((a) => a.id === selectedArtboardId) ?? artboards[0] ?? null,
    [artboards, selectedArtboardId],
  );

  // Auto-fit once after first manifest + viewport size settle
  useEffect(() => {
    if (hasAutoFittedRef.current) return;
    if (artboards.length === 0 || stageSize.width <= 0 || stageSize.height <= 0) return;
    const bounds = computeArtboardsBounds(artboards);
    setTransform(computeFitTransform(bounds, stageSize.width, stageSize.height));
    hasAutoFittedRef.current = true;
  }, [artboards, stageSize.width, stageSize.height]);

  // Compute which artboards are currently in viewport (with generous overscan)
  const visibleArtboardIds = useMemo(() => {
    const ids = new Set<string>();
    for (const ab of artboards) {
      if (isArtboardInViewport(ab, transform, stageSize.width, stageSize.height, 360)) {
        ids.add(ab.id);
      }
    }
    return ids;
  }, [artboards, transform, stageSize.width, stageSize.height]);

  // Fetch HTML source lazily for in-viewport artboards
  useEffect(() => {
    if (viewMode !== 'canvas') return;
    let cancelled = false;
    const filesToFetch = artboards
      .filter((ab) => visibleArtboardIds.has(ab.id))
      .map((ab) => ab.file);
    if (filesToFetch.length === 0) return;

    void Promise.all(
      filesToFetch.map(async (filePath) => {
        try {
          const text = await fetchProjectFileText(projectId, filePath, workspaceContext);
          if (!cancelled) {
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

  // Keyboard shortcuts (Space to pan, single-letter tools, 0 to fit)
  useEffect(() => {
    const isTyping = (target: EventTarget | null) =>
      target instanceof HTMLElement
      && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

    const onKeyDown = (e: KeyboardEvent) => {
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
          setTransform(computeFitTransform(bounds, stageSize.width, stageSize.height));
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
  }, [artboards, stageSize.width, stageSize.height]);

  const fitAll = useCallback(() => {
    const bounds = computeArtboardsBounds(artboards);
    setTransform(computeFitTransform(bounds, stageSize.width, stageSize.height));
    setZoomMenuOpen(false);
  }, [artboards, stageSize.width, stageSize.height]);

  const fitSelected = useCallback(() => {
    if (!selectedArtboard) return;
    const bounds = computeArtboardsBounds([selectedArtboard]);
    setTransform(computeFitTransform(bounds, stageSize.width, stageSize.height));
    setZoomMenuOpen(false);
  }, [selectedArtboard, stageSize.width, stageSize.height]);

  const setZoomPreset = useCallback(
    (scale: number) => {
      setTransform((prev) =>
        zoomAroundPoint(prev, scale, stageSize.width / 2, stageSize.height / 2),
      );
      setZoomMenuOpen(false);
    },
    [stageSize.width, stageSize.height],
  );

  // Wheel: Ctrl/Meta/pinch zooms around pointer; normal wheel pans smoothly
  const handleStageWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    const pointerX = e.clientX - rect.left;
    const pointerY = e.clientY - rect.top;
    if (e.ctrlKey || e.metaKey) {
      const zoomFactor = Math.exp(-e.deltaY * 0.008);
      setTransform((prev) => zoomAroundPoint(prev, prev.scale * zoomFactor, pointerX, pointerY));
    } else {
      setTransform((prev) => ({
        ...prev,
        x: prev.x - e.deltaX,
        y: prev.y - e.deltaY,
      }));
    }
  };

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
      const originX = transform.x;
      const originY = transform.y;
      const onMove = (ev: PointerEvent) => {
        setTransform((prev) => ({
          ...prev,
          x: originX + (ev.clientX - startX),
          y: originY + (ev.clientY - startY),
        }));
      };
      const onUp = () => {
        setPanning(false);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return;
    }

    if (activeTool === 'draw' || activeTool === 'rect' || activeTool === 'ellipse') {
      const rect = e.currentTarget.getBoundingClientRect();
      const startPt = screenToCanvas(e.clientX - rect.left, e.clientY - rect.top, transform);
      const hitArtboard = artboards.find(
        (ab) =>
          startPt.x >= ab.x
          && startPt.x <= ab.x + ab.width
          && startPt.y >= ab.y
          && startPt.y <= ab.y + ab.height,
      );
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
        const pt = screenToCanvas(ev.clientX - rect.left, ev.clientY - rect.top, transform);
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
    [projectId, readOnly, workspaceContext],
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
    const res = await saveProjectCanvas(
      projectId,
      { manifest: nextManifest, baseRevision: manifest.revision, mergeStrategy: 'merge-layout' },
      workspaceContext,
    );
    setManifest(res.manifest);
    setActivePageId(nextPageId);
    setPageMenuOpen(false);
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
    void downloadProjectArchive(projectId, projectName || projectId, workspaceContext);
    setExportMenuOpen(false);
  }, [projectId, projectName, workspaceContext]);

  const handleFocusSingle = useCallback((artboardId: string) => {
    setSelectedArtboardId(artboardId);
    setViewMode('single');
  }, []);

  const handleTextEditRequest = useCallback(
    (artboard: CanvasArtboard) => {
      setSelectedArtboardId(artboard.id);
      setViewMode('single');
    },
    [],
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
    const xPct = Math.max(0, Math.min(1, localX / Math.max(1, artboard.width)));
    const yPct = Math.max(0, Math.min(1, localY / Math.max(1, artboard.height)));
    const target: PreviewCommentTarget = {
      filePath: artboard.file,
      elementId: `canvas:${artboard.id}:${localX},${localY}`,
      selector: pickedElement?.artboardId === artboard.id ? pickedElement.selector : 'body',
      label: pickedElement?.artboardId === artboard.id
        ? `${artboard.title} › ${pickedElement.label}`
        : `${artboard.title} (${artboard.width}×${artboard.height})`,
      text: pickedElement?.artboardId === artboard.id ? pickedElement.text : '',
      htmlHint: pickedElement?.artboardId === artboard.id ? pickedElement.htmlHint : '',
    };
    if (onSavePreviewComment) {
      await onSavePreviewComment({ target, note, xPct, yPct });
    } else if (onSendBoardCommentAttachments) {
      await onSendBoardCommentAttachments([
        {
          id: `canvas-cmt-${Date.now()}`,
          filePath: artboard.file,
          label: target.label,
          selector: target.selector,
          text: target.text,
          htmlHint: target.htmlHint,
          note,
          selectionKind: 'element',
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
          filePath: targetArtboard.file,
          label: pickedElement
            ? `${targetArtboard.title} › ${pickedElement.label}`
            : `${targetArtboard.title} (${targetArtboard.width}×${targetArtboard.height})`,
          selector: pickedElement?.selector || 'body',
          text: pickedElement?.text || '',
          htmlHint: pickedElement?.htmlHint || '',
          note: `${note}${annotationSummary}`,
          selectionKind: pickedElement ? 'element' : 'area',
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
                  mime: 'text/html',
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

  const focusedFile: ProjectFile | null = useMemo(() => {
    if (!selectedArtboard) return null;
    return (
      files.find((f) => f.name === selectedArtboard.file)
      ?? {
        name: selectedArtboard.file,
        kind: 'html',
        size: 0,
        mtime: Date.now(),
      }
    );
  }, [files, selectedArtboard]);

  const singleScale = useMemo(() => {
    if (!selectedArtboard) return 1;
    return computeSingleFocusScale(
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
    <div className={styles.root} data-testid="canvas-workspace-view">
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
                if (!selectedArtboardId && artboards[0]) {
                  setSelectedArtboardId(artboards[0].id);
                }
                setViewMode('single');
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
            <button
              type="button"
              className={styles.exportBtn}
              data-testid="canvas-export-btn"
              onClick={() => {
                setExportMenuOpen((v) => !v);
                setPageMenuOpen(false);
              }}
            >
              <Icon name="download" size={13} />
              <span>{t('canvas.export')}</span>
            </button>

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
          onWheel={handleStageWheel}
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
              className={styles.world}
              style={{
                transform: `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${transform.scale})`,
              }}
            >
              {artboards.map((artboard) => (
                <CanvasArtboardFrame
                  key={artboard.id}
                  artboard={artboard}
                  htmlSource={htmlByFile[artboard.file] ?? null}
                  baseHref={baseHref}
                  zoom={transform.scale}
                  inViewport={visibleArtboardIds.has(artboard.id)}
                  selected={artboard.id === selectedArtboard?.id}
                  interactiveMode={interactiveMode}
                  activeTool={activeTool}
                  pickedElement={pickedElement}
                  comments={commentsByFile.get(artboard.file) ?? []}
                  readOnly={readOnly}
                  onSelect={(id) => {
                    setSelectedArtboardId(id);
                    if (pickedElement && pickedElement.artboardId !== id) {
                      setPickedElement(null);
                    }
                  }}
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
              ))}

              {/* Canvas-space SVG Annotation Layer */}
              {allRenderAnnotations.length > 0 ? (
                <svg className={styles.annotationSvg} width="1" height="1">
                  {allRenderAnnotations.map((ann) => {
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
              <span>{zoomPercent}%</span>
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
        /* Single-Artboard Focus Mode (□) with floating `填满 | 适应 | 100%` bar */
        <div ref={singleStageRef} className={styles.singleStage} data-testid="canvas-single-stage">
          <div className={styles.singleFloatingZoomBar} role="group" aria-label={t('canvas.singleZoomControls')}>
            <button
              type="button"
              className={`${styles.singleZoomBtn} ${
                singleZoomMode === 'fill' ? styles.singleZoomBtnActive : ''
              }`}
              onClick={() => {
                setSingleZoomMode('fill');
                setSinglePercentMenuOpen(false);
              }}
            >
              {t('canvas.zoomFill')}
            </button>
            <button
              type="button"
              className={`${styles.singleZoomBtn} ${
                singleZoomMode === 'fit' ? styles.singleZoomBtnActive : ''
              }`}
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
                className={`${styles.singleZoomBtn} ${
                  singleZoomMode === 'percent' ? styles.singleZoomBtnActive : ''
                }`}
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

          {focusedFile && selectedArtboard ? (
            singleZoomMode === 'fill' ? (
              <div className={styles.singleViewerFullHost}>
                {renderFocusedFileViewer(focusedFile)}
              </div>
            ) : (
              <div className={styles.singleViewerScroll}>
                <div
                  className={styles.singleViewerScaledFrame}
                  style={{
                    width: `${selectedArtboard.width}px`,
                    height: `${selectedArtboard.height}px`,
                    transform: `scale(${singleScale})`,
                    marginBottom: `${Math.max(0, selectedArtboard.height * (singleScale - 1))}px`,
                  }}
                >
                  {renderFocusedFileViewer(focusedFile)}
                </div>
              </div>
            )
          ) : (
            <div className={styles.emptyState}>
              <Icon name="artboard" size={28} />
              <div className={styles.emptyTitle}>{t('canvas.emptyTitle')}</div>
            </div>
          )}
        </div>
      )}

      {/* Floating Bottom Capsule Toolbar (shared across ⊞ Canvas and □ Single modes) */}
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
    </div>
  );
}
