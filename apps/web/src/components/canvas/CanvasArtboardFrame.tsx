import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { CanvasArtboard, PreviewComment } from '@open-design/contracts';
import { useT } from '../../i18n';
import { Icon } from '../Icon';
import { hasTweaksTemplate } from '../file-viewer-render-mode';
import {
  buildCanvasArtboardSrcdoc,
  type CanvasPickedElement,
} from './artboard-inspect-bridge';
import styles from './CanvasWorkspaceView.module.css';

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
  zoom: number;
  inViewport: boolean;
  selected: boolean;
  interactiveMode: boolean;
  activeTool: CanvasTool;
  pickedElement: CanvasPickedElement | null;
  comments: readonly PreviewComment[];
  readOnly: boolean;
  onSelect: (artboardId: string) => void;
  onPickElement: (element: CanvasPickedElement | null) => void;
  onFocusSingle: (artboardId: string) => void;
  onExportArtboard: (artboard: CanvasArtboard) => void;
  onRemoveArtboard: (artboard: CanvasArtboard) => void;
  onRenameArtboard: (artboardId: string, nextTitle: string) => void;
  onDragMove: (artboardId: string, x: number, y: number, commit: boolean) => void;
  onResizeMove: (artboardId: string, width: number, height: number, commit: boolean) => void;
  onCommentClick: (artboard: CanvasArtboard, localX: number, localY: number) => void;
  onTextEditRequest: (artboard: CanvasArtboard) => void;
}

export const CanvasArtboardFrame = memo(function CanvasArtboardFrame({
  artboard,
  htmlSource,
  baseHref,
  zoom,
  inViewport,
  selected,
  interactiveMode,
  activeTool,
  pickedElement,
  comments,
  readOnly,
  onSelect,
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
            ? { ...data.element, file: artboard.file }
            : null,
        );
        return;
      }
      if (data.type === 'od-canvas:element-picked') {
        onPickElement(
          data.element
            ? { ...data.element, file: artboard.file }
            : null,
        );
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [artboard.id, artboard.file, onPickElement]);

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
      const dx = (ev.clientX - startClientX) / zoom;
      const dy = (ev.clientY - startClientY) / zoom;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) moved = true;
      onDragMove(artboard.id, Math.round(startX + dx), Math.round(startY + dy), false);
    };
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (moved) {
        const dx = (ev.clientX - startClientX) / zoom;
        const dy = (ev.clientY - startClientY) / zoom;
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
      const dw = (ev.clientX - startClientX) / zoom;
      const dh = (ev.clientY - startClientY) / zoom;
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
      const dw = (ev.clientX - startClientX) / zoom;
      const dh = (ev.clientY - startClientY) / zoom;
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
    return {
      x: Math.round((e.clientX - rect.left) / zoom),
      y: Math.round((e.clientY - rect.top) / zoom),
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
      onTextEditRequest(artboard);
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

  // Counter-scale header gently so labels stay legible even at 25%-40% zoom.
  const headerScale = Math.min(2.2, Math.max(1, 1 / Math.max(zoom, 0.32)));
  const showOverlay = !interactiveMode && activeTool !== 'hand';

  return (
    <div
      className={`${styles.artboard} ${selected ? styles.artboardSelected : ''}`}
      data-testid={`canvas-artboard-${artboard.id}`}
      style={{
        transform: `translate3d(${artboard.x}px, ${artboard.y}px, 0)`,
        width: `${artboard.width}px`,
        height: `${artboard.height}px`,
      }}
    >
      <div
        className={styles.artboardHeader}
        style={{
          transform: `scale(${headerScale})`,
          width: `${artboard.width / headerScale}px`,
        }}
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
                if (readOnly) return;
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
          {!readOnly ? (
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

      <div className={styles.artboardSurface}>
        {srcDoc !== null ? (
          <iframe
            ref={iframeRef}
            className={styles.artboardIframe}
            title={artboard.title}
            srcDoc={srcDoc}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-downloads"
          />
        ) : (
          <div className={styles.artboardSkeleton} aria-label={t('canvas.loadingArtboard')}>
            •••
          </div>
        )}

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
              left: `${Math.max(24, Math.min(artboard.width - 24, comment.xPct * artboard.width))}px`,
              top: `${Math.max(24, Math.min(artboard.height - 24, comment.yPct * artboard.height))}px`,
            }}
            title={comment.note}
            onClick={(e) => {
              e.stopPropagation();
              onFocusSingle(artboard.id);
            }}
          >
            {idx + 1}
          </button>
        ))}
      </div>

      {selected && !readOnly ? (
        <div
          className={styles.resizeHandleSE}
          title={t('canvas.resizeArtboard')}
          onPointerDown={handleResizePointerDown}
        />
      ) : null}
    </div>
  );
});
