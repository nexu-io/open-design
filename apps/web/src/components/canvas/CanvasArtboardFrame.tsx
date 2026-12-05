import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import type { CanvasArtboard, PreviewComment } from '@open-design/contracts';
import { useT } from '../../i18n';
import { Icon } from '../Icon';
import { hasTweaksTemplate } from '../file-viewer-render-mode';
import {
  buildCanvasArtboardSrcdoc,
  normalizePickedElementToArtboard,
  type CanvasPickedElement,
} from './artboard-inspect-bridge';
import {
  buildArtboardChildren,
  getVisibleChildrenInArtboard,
  type CanvasArtboardChild,
  type CanvasAssetGridMeta,
  type CanvasWorldRect,
} from './canvas-viewport';
import styles from './CanvasWorkspaceView.module.css';

export interface CanvasArtboardLocalAnnotation {
  id: string;
  kind: 'draw' | 'rect' | 'ellipse';
  /** Coordinates strictly relative to the parent artboard's (0, 0). */
  points?: Array<{ x: number; y: number }>;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  artboardId?: string;
}

export type CanvasTool =
  | 'select'
  | 'hand'
  | 'comment'
  | 'text'
  | 'artboard'
  | 'draw'
  | 'rect'
  | 'ellipse';

interface CanvasArtboardFrameProps {
  artboard: CanvasArtboard;
  htmlSource: string | null;
  baseHref: string;
  /** Pages and images/scripts/fonts/files belonging to this artboard, rendered as child nodes inside its bounds. */
  childNodes?: readonly CanvasArtboardChild[];
  /** True when this artboard is a sectioned uniform-grid container of asset tiles. */
  isAssetGrid?: boolean;
  /** Uniform grid metadata for O(1) tile-level virtualization. */
  gridMeta?: CanvasAssetGridMeta;
  /** Visible world-space viewport rect (with overscan) for tile-level virtualization. */
  viewportWorldRect?: CanvasWorldRect | null;
  /** Currently selected child file path inside an asset-grid artboard. */
  selectedChildFile?: string | null;
  /** Resolve a project-relative image path to a browser-loadable URL. */
  resolveAssetUrl?: (filePath: string) => string;
  /** Artboard-local vector annotations owned by this artboard container. */
  annotations?: readonly CanvasArtboardLocalAnnotation[];
  /** Live zoom ref read imperatively on pointer gestures so zooming does not bust memo. */
  zoomRef: RefObject<number>;
  /** Scale used for SVG annotation stroke compensation (constant `1` when artboard has no annotations). */
  annotationZoom: number;
  inViewport: boolean;
  selected: boolean;
  interactiveMode: boolean;
  activeTool: CanvasTool;
  pickedElement: CanvasPickedElement | null;
  comments: readonly PreviewComment[];
  readOnly: boolean;
  onSelect: (artboardId: string) => void;
  onSelectChildTile?: (artboardId: string, child: CanvasArtboardChild) => void;
  onFocusChildTile?: (artboardId: string, child: CanvasArtboardChild) => void;
  onPickElement: (element: CanvasPickedElement | null) => void;
  onFocusSingle: (artboardId: string) => void;
  onExportArtboard: (artboard: CanvasArtboard) => void;
  onRemoveArtboard: (artboard: CanvasArtboard) => void;
  onRenameArtboard: (artboardId: string, nextTitle: string) => void;
  onDragMove: (artboardId: string, x: number, y: number, commit: boolean) => void;
  onResizeMove: (artboardId: string, width: number, height: number, commit: boolean) => void;
  onCommentClick: (artboard: CanvasArtboard, localX: number, localY: number) => void;
  onTextEditRequest: (artboard: CanvasArtboard, isAssetGrid: boolean) => void;
}

function formatTileBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function iconForAssetChildKind(kind: CanvasArtboardChild['kind']) {
  switch (kind) {
    case 'script':
      return 'file-code' as const;
    case 'text':
      return 'file-text' as const;
    case 'font':
      return 'file-text' as const;
    case 'media':
      return 'video-ai' as const;
    case 'image':
      return 'image' as const;
    default:
      return 'file' as const;
  }
}

const EMPTY_ANNOTATIONS: readonly CanvasArtboardLocalAnnotation[] = [];

interface CanvasAssetTileProps {
  artboardId: string;
  child: CanvasArtboardChild;
  baseHref: string;
  tileSelected: boolean;
  activeTool: CanvasTool;
  resolveAssetUrl?: (filePath: string) => string;
  onSelect: (artboardId: string) => void;
  onSelectChildTile?: (artboardId: string, child: CanvasArtboardChild) => void;
  onFocusChildTile?: (artboardId: string, child: CanvasArtboardChild) => void;
}

const CanvasAssetTile = memo(function CanvasAssetTile({
  artboardId,
  child,
  baseHref,
  tileSelected,
  activeTool,
  resolveAssetUrl,
  onSelect,
  onSelectChildTile,
  onFocusChildTile,
}: CanvasAssetTileProps) {
  const tileSizeLabel = formatTileBytes(child.size);
  const handlePointerDown = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (
      activeTool === 'hand'
      || activeTool === 'draw'
      || activeTool === 'rect'
      || activeTool === 'ellipse'
    ) {
      return;
    }
    e.stopPropagation();
  };

  return (
    <div
      className={styles.artboardChildNode}
      data-artboard-child-kind={child.kind}
      data-parent-artboard-id={artboardId}
      data-child-file={child.file}
      style={{
        transform: `translate3d(${child.x}px, ${child.y}px, 0)`,
        width: `${child.width}px`,
        height: `${child.height}px`,
      }}
    >
      {child.kind === 'image' ? (
        <button
          type="button"
          className={`${styles.assetTileCard} ${
            tileSelected ? styles.assetTileCardSelected : ''
          }`}
          data-testid={`canvas-tile-${child.file}`}
          title={child.file}
          onPointerDown={handlePointerDown}
          onClick={(e) => {
            e.stopPropagation();
            onSelect(artboardId);
            onSelectChildTile?.(artboardId, child);
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onFocusChildTile?.(artboardId, child);
          }}
        >
          <div className={styles.assetTileImageWrap}>
            <img
              className={styles.artboardChildImage}
              src={resolveAssetUrl ? resolveAssetUrl(child.file) : `${baseHref}${child.file}`}
              alt={child.label}
              loading="lazy"
              decoding="async"
              fetchPriority="low"
              draggable={false}
            />
          </div>
          <div className={styles.assetTileCaption}>
            <span className={styles.assetTileName}>{child.label}</span>
            {tileSizeLabel ? <span className={styles.assetTileMeta}>{tileSizeLabel}</span> : null}
          </div>
        </button>
      ) : (
        <button
          type="button"
          className={`${styles.assetTileCard} ${
            tileSelected ? styles.assetTileCardSelected : ''
          }`}
          data-testid={`canvas-tile-${child.file}`}
          title={child.file}
          onPointerDown={handlePointerDown}
          onClick={(e) => {
            e.stopPropagation();
            onSelect(artboardId);
            onSelectChildTile?.(artboardId, child);
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onFocusChildTile?.(artboardId, child);
          }}
        >
          <div className={styles.assetTileFileBody}>
            <div className={styles.assetTileFileTop}>
              <span className={styles.assetTileBadge}>
                <Icon name={iconForAssetChildKind(child.kind)} size={12} />
                <span>{child.ext ?? child.kind.toUpperCase()}</span>
              </span>
              {tileSizeLabel ? <span className={styles.assetTileMeta}>{tileSizeLabel}</span> : null}
            </div>
            <span className={styles.assetTileFileName}>{child.label}</span>
          </div>
        </button>
      )}
    </div>
  );
});

export const CanvasArtboardFrame = memo(function CanvasArtboardFrame({
  artboard,
  htmlSource,
  baseHref,
  childNodes,
  isAssetGrid = false,
  gridMeta,
  viewportWorldRect = null,
  selectedChildFile = null,
  resolveAssetUrl,
  annotations = EMPTY_ANNOTATIONS,
  zoomRef,
  annotationZoom,
  inViewport,
  selected,
  interactiveMode,
  activeTool,
  pickedElement,
  comments,
  readOnly,
  onSelect,
  onSelectChildTile,
  onFocusChildTile,
  onPickElement,
  onFocusSingle,
  onExportArtboard,
  onRemoveArtboard,
  onRenameArtboard,
  onDragMove,
  onResizeMove,
  onCommentClick,
  onTextEditRequest,
}: CanvasArtboardFrameProps) {
  const t = useT();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(artboard.title);
  const [hoveredElement, setHoveredElement] = useState<CanvasPickedElement | null>(null);
  const [tweaksAvailable, setTweaksAvailable] = useState(false);
  const hasDetectedTweaks = useMemo(
    () => tweaksAvailable || hasTweaksTemplate(htmlSource),
    [tweaksAvailable, htmlSource],
  );

  useEffect(() => {
    setTitleDraft(artboard.title);
  }, [artboard.title]);

  const srcDoc = useMemo(() => {
    if (!inViewport || htmlSource === null) return null;
    return buildCanvasArtboardSrcdoc(htmlSource, {
      artboardId: artboard.id,
      baseHref,
    });
  }, [inViewport, htmlSource, artboard.id, baseHref]);

  const resolvedChildren = useMemo<readonly CanvasArtboardChild[]>(
    () => (childNodes && childNodes.length > 0 ? childNodes : buildArtboardChildren(artboard)),
    [childNodes, artboard],
  );

  const visibleChildren = useMemo<readonly CanvasArtboardChild[]>(() => {
    if (!inViewport) return [];
    return getVisibleChildrenInArtboard(artboard, resolvedChildren, viewportWorldRect, gridMeta);
  }, [artboard, gridMeta, inViewport, resolvedChildren, viewportWorldRect]);

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (!iframeRef.current || ev.source !== iframeRef.current.contentWindow) return;
      const data = ev.data;
      if (!data || typeof data !== 'object' || data.artboardId !== artboard.id) return;
      if (data.type === 'od-canvas:tweaks-status') {
        setTweaksAvailable(Boolean(data.available));
        return;
      }
      if (data.type === 'od-canvas:element-hovered') {
        setHoveredElement(
          data.element
            ? normalizePickedElementToArtboard(data.element, artboard)
            : null,
        );
        return;
      }
      if (data.type === 'od-canvas:element-picked') {
        onPickElement(
          data.element
            ? normalizePickedElementToArtboard(data.element, artboard)
            : null,
        );
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [artboard, onPickElement]);

  const handleHeaderPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (readOnly || editingTitle) return;
    if ((e.target as HTMLElement).closest('button, input')) return;
    e.stopPropagation();
    onSelect(artboard.id);
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startX = artboard.x;
    const startY = artboard.y;
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const z = zoomRef.current || 1;
      const dx = (ev.clientX - startClientX) / z;
      const dy = (ev.clientY - startClientY) / z;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) moved = true;
      onDragMove(artboard.id, Math.round(startX + dx), Math.round(startY + dy), false);
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (moved) {
        const z = zoomRef.current || 1;
        const dx = (ev.clientX - startClientX) / z;
        const dy = (ev.clientY - startClientY) / z;
        onDragMove(artboard.id, Math.round(startX + dx), Math.round(startY + dy), true);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleResizePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (readOnly) return;
    e.stopPropagation();
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const startW = artboard.width;
    const startH = artboard.height;

    const onMove = (ev: PointerEvent) => {
      const z = zoomRef.current || 1;
      const dw = (ev.clientX - startClientX) / z;
      const dh = (ev.clientY - startClientY) / z;
      onResizeMove(
        artboard.id,
        Math.max(200, Math.round(startW + dw)),
        Math.max(200, Math.round(startH + dh)),
        false,
      );
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const z = zoomRef.current || 1;
      const dw = (ev.clientX - startClientX) / z;
      const dh = (ev.clientY - startClientY) / z;
      onResizeMove(
        artboard.id,
        Math.max(200, Math.round(startW + dw)),
        Math.max(200, Math.round(startH + dh)),
        true,
      );
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const localPointFromEvent = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const z = zoomRef.current || 1;
    return {
      x: Math.round((e.clientX - rect.left) / z),
      y: Math.round((e.clientY - rect.top) / z),
    };
  };

  const handleOverlayPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (activeTool !== 'select' || !selected || interactiveMode) return;
    const pt = localPointFromEvent(e);
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'od-canvas:hover-at', artboardId: artboard.id, x: pt.x, y: pt.y },
      '*',
    );
  };

  const handleOverlayPointerLeave = () => {
    if (hoveredElement) setHoveredElement(null);
  };

  const handleOverlayPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (activeTool === 'hand' || activeTool === 'draw' || activeTool === 'rect' || activeTool === 'ellipse') {
      return;
    }
    e.stopPropagation();
    const pt = localPointFromEvent(e);
    if (activeTool === 'comment') {
      onSelect(artboard.id);
      onCommentClick(artboard, pt.x, pt.y);
      return;
    }
    if (activeTool === 'text') {
      onSelect(artboard.id);
      onTextEditRequest(artboard, isAssetGrid);
      return;
    }
    // Figma select-first mode: first click selects artboard, clicking while
    // selected picks the exact element under the cursor inside the iframe.
    if (!selected) {
      onSelect(artboard.id);
      onPickElement(null);
      return;
    }
    iframeRef.current?.contentWindow?.postMessage(
      { type: 'od-canvas:pick-at', artboardId: artboard.id, x: pt.x, y: pt.y },
      '*',
    );
  };

  const handleOverlayDoubleClick = (e: ReactPointerEvent<HTMLDivElement> | React.MouseEvent<HTMLDivElement>) => {
    if (activeTool !== 'select') return;
    e.stopPropagation();
    onFocusSingle(artboard.id);
  };

  const commitTitle = () => {
    setEditingTitle(false);
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== artboard.title) {
      onRenameArtboard(artboard.id, trimmed);
    } else {
      setTitleDraft(artboard.title);
    }
  };

  // Asset-grid containers let users directly click/double-click individual tiles
  // unless an annotation or comment tool is active.
  const showOverlay = isAssetGrid
    ? activeTool === 'comment' || activeTool === 'text'
    : !interactiveMode && activeTool !== 'hand';

  return (
    <div
      className={`${styles.artboard} ${selected ? styles.artboardSelected : ''}`}
      data-testid={`canvas-artboard-${artboard.id}`}
      data-artboard-container="true"
      data-artboard-in-viewport={inViewport ? 'true' : 'false'}
      style={{
        transform: `translate3d(${artboard.x}px, ${artboard.y}px, 0)`,
        width: `${artboard.width}px`,
        height: `${artboard.height}px`,
      }}
    >
      <div
        className={styles.artboardHeader}
        onPointerDown={handleHeaderPointerDown}
      >
        <div className={styles.artboardTitleGroup}>
          {editingTitle ? (
            <input
              className={styles.artboardTitleInput}
              value={titleDraft}
              autoFocus
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitTitle();
                if (e.key === 'Escape') {
                  setTitleDraft(artboard.title);
                  setEditingTitle(false);
                }
              }}
            />
          ) : (
            <span
              className={styles.artboardTitle}
              onDoubleClick={(e) => {
                if (readOnly || isAssetGrid) return;
                e.stopPropagation();
                setEditingTitle(true);
              }}
              title={artboard.file}
            >
              {artboard.title}
            </span>
          )}
          <span className={styles.artboardDims}>
            {artboard.width}×{artboard.height}
          </span>
        </div>

        <div className={styles.artboardActions}>
          {hasDetectedTweaks ? (
            <button
              type="button"
              className={styles.artboardActionBtn}
              title={t('canvas.toggleTweaks')}
              aria-label={t('canvas.toggleTweaks')}
              onClick={(e) => {
                e.stopPropagation();
                iframeRef.current?.contentWindow?.postMessage(
                  { type: 'od-canvas:toggle-tweaks', artboardId: artboard.id },
                  '*',
                );
              }}
            >
              <Icon name="sliders" size={14} />
            </button>
          ) : null}
          <button
            type="button"
            className={styles.artboardActionBtn}
            title={t('canvas.focusArtboard')}
            aria-label={t('canvas.focusArtboard')}
            onClick={(e) => {
              e.stopPropagation();
              onFocusSingle(artboard.id);
            }}
          >
            <Icon name="maximize" size={14} />
          </button>
          {!isAssetGrid ? (
            <button
              type="button"
              className={styles.artboardActionBtn}
              title={t('canvas.exportArtboard')}
              aria-label={t('canvas.exportArtboard')}
              onClick={(e) => {
                e.stopPropagation();
                onExportArtboard(artboard);
              }}
            >
              <Icon name="download" size={14} />
            </button>
          ) : null}
          {!readOnly && !isAssetGrid ? (
            <button
              type="button"
              className={styles.artboardActionBtn}
              title={t('canvas.removeArtboard')}
              aria-label={t('canvas.removeArtboard')}
              onClick={(e) => {
                e.stopPropagation();
                onRemoveArtboard(artboard);
              }}
            >
              <Icon name="close" size={13} />
            </button>
          ) : null}
        </div>
      </div>

      <div
        className={`${styles.artboardSurface} ${
          isAssetGrid ? styles.artboardSurfaceAssetGrid : ''
        }`}
      >
        <div
          className={styles.artboardChildrenLayer}
          data-testid={`canvas-artboard-children-${artboard.id}`}
        >
          {visibleChildren.map((child) => {
            if (child.kind === 'page') {
              return (
                <div
                  key={child.id}
                  className={styles.artboardChildNode}
                  data-artboard-child-kind={child.kind}
                  data-parent-artboard-id={artboard.id}
                  data-child-file={child.file}
                  style={{
                    transform: `translate3d(${child.x}px, ${child.y}px, 0)`,
                    width: `${child.width}px`,
                    height: `${child.height}px`,
                  }}
                >
                  {srcDoc !== null ? (
                    <iframe
                      ref={iframeRef}
                      className={styles.artboardIframe}
                      title={child.label}
                      srcDoc={srcDoc}
                      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"
                    />
                  ) : (
                    <div className={styles.artboardSkeleton} aria-label={t('canvas.loadingArtboard')}>
                      •••
                    </div>
                  )}
                </div>
              );
            }
            return (
              <CanvasAssetTile
                key={child.id}
                artboardId={artboard.id}
                child={child}
                baseHref={baseHref}
                tileSelected={selected && selectedChildFile === child.file}
                activeTool={activeTool}
                resolveAssetUrl={resolveAssetUrl}
                onSelect={onSelect}
                onSelectChildTile={onSelectChildTile}
                onFocusChildTile={onFocusChildTile}
              />
            );
          })}
        </div>

        {annotations.length > 0 ? (
          <svg
            className={styles.artboardAnnotationSvg}
            viewBox={`0 0 ${artboard.width} ${artboard.height}`}
            data-testid={`canvas-artboard-annotations-${artboard.id}`}
          >
            {annotations.map((ann) => {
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
                    strokeWidth={Math.max(2, 3 / annotationZoom)}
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
                    strokeWidth={Math.max(2, 2.5 / annotationZoom)}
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
                    strokeWidth={Math.max(2, 2.5 / annotationZoom)}
                  />
                );
              }
              return null;
            })}
          </svg>
        ) : null}

        {showOverlay ? (
          <div
            className={styles.artboardOverlay}
            onPointerDown={handleOverlayPointerDown}
            onPointerMove={handleOverlayPointerMove}
            onPointerLeave={handleOverlayPointerLeave}
            onDoubleClick={handleOverlayDoubleClick}
          />
        ) : null}

        {hoveredElement && (!pickedElement || pickedElement.selector !== hoveredElement.selector) ? (
          <div
            className={styles.elementHoverBox}
            style={{
              left: `${hoveredElement.rect.x}px`,
              top: `${hoveredElement.rect.y}px`,
              width: `${hoveredElement.rect.width}px`,
              height: `${hoveredElement.rect.height}px`,
            }}
          />
        ) : null}

        {pickedElement && pickedElement.artboardId === artboard.id ? (
          <div
            className={styles.elementSelectBox}
            data-testid="canvas-picked-element-box"
            style={{
              left: `${pickedElement.rect.x}px`,
              top: `${pickedElement.rect.y}px`,
              width: `${pickedElement.rect.width}px`,
              height: `${pickedElement.rect.height}px`,
            }}
          >
            <span className={`${styles.elementAnchor} ${styles.anchorTL}`} />
            <span className={`${styles.elementAnchor} ${styles.anchorTR}`} />
            <span className={`${styles.elementAnchor} ${styles.anchorBL}`} />
            <span className={`${styles.elementAnchor} ${styles.anchorBR}`} />
            <span className={styles.elementTagPill}>
              {pickedElement.label} · {pickedElement.rect.width}×{pickedElement.rect.height}
            </span>
          </div>
        ) : null}

        {comments.map((comment, idx) => (
          <button
            key={comment.id}
            type="button"
            className={styles.commentPin}
            style={{
              left: `${Math.max(24, Math.min(artboard.width - 24, comment.position.x))}px`,
              top: `${Math.max(24, Math.min(artboard.height - 24, comment.position.y))}px`,
            }}
            title={comment.note}
            onClick={(e) => {
              e.stopPropagation();
              onFocusSingle(artboard.id);
            }}
          >
            {comment.pinSeq ?? idx + 1}
          </button>
        ))}
      </div>

      {selected && !readOnly && !isAssetGrid ? (
        <div
          className={styles.resizeHandleSE}
          title={t('canvas.resizeArtboard')}
          onPointerDown={handleResizePointerDown}
        />
      ) : null}
    </div>
  );
});
