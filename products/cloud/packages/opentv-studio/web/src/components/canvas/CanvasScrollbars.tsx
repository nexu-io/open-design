import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Node } from '@xyflow/react';
import { normalizeWheelDeltas, type CanvasScrollbarMode } from '@/utils/canvasInput';

interface CanvasScrollbarsProps {
  stageRef: React.RefObject<HTMLDivElement | null>;
  nodes: Pick<Node, 'position' | 'measured'>[];
  viewport: { x: number; y: number; zoom: number };
  mode: CanvasScrollbarMode;
  onSetViewport: (next: { x: number; y: number; zoom: number }) => void;
}

const DEFAULT_NODE_W = 300;
const DEFAULT_NODE_H = 240;
const WORLD_PADDING = 360;
const MIN_THUMB_PX = 36;
const MAX_THUMB_RATIO = 0.92;

interface AxisGeometry {
  trackLen: number;
  thumbLen: number;
  thumbOffset: number;
  worldSpan: number;
  visibleSpan: number;
  worldMin: number;
  worldMax: number;
}

function computeAxis(
  stageLen: number,
  trackLen: number,
  envMin: number,
  envMax: number,
  visStart: number,
  zoom: number,
): AxisGeometry {
  const safeZoom = Math.max(zoom, 0.05);
  const safeTrack = Math.max(trackLen, 80);
  const visibleSpan = Math.max(stageLen / safeZoom, 1);
  const visEnd = visStart + visibleSpan;

  const worldMin = Math.min(envMin, visStart);
  const worldMax = Math.max(envMax, visEnd);
  const worldSpan = Math.max(worldMax - worldMin, visibleSpan);

  const rawRatio = visibleSpan / worldSpan;
  const maxThumb = Math.max(MIN_THUMB_PX, Math.round(safeTrack * MAX_THUMB_RATIO));
  const thumbLen = Math.min(maxThumb, Math.max(MIN_THUMB_PX, Math.round(safeTrack * rawRatio)));
  const availablePx = Math.max(1, safeTrack - thumbLen);
  const scrollableWorld = Math.max(1, worldSpan - visibleSpan);

  const offsetRatio = Math.min(1, Math.max(0, (visStart - worldMin) / scrollableWorld));
  const thumbOffset = Math.round(offsetRatio * availablePx);

  return {
    trackLen: safeTrack,
    thumbLen,
    thumbOffset,
    worldSpan,
    visibleSpan,
    worldMin,
    worldMax,
  };
}

export const CanvasScrollbars: React.FC<CanvasScrollbarsProps> = ({
  stageRef,
  nodes,
  viewport,
  mode,
  onSetViewport,
}) => {
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 960,
    height: 600,
  });
  const [activityVisible, setActivityVisible] = useState(false);
  const [hoveredAxis, setHoveredAxis] = useState<'x' | 'y' | null>(null);
  const [draggingAxis, setDraggingAxis] = useState<'x' | 'y' | null>(null);

  const hideTimerRef = useRef<number | null>(null);
  const hasMountedRef = useRef(false);
  const trackXRef = useRef<HTMLDivElement>(null);
  const trackYRef = useRef<HTMLDivElement>(null);
  const dragStateRef = useRef<{
    axis: 'x' | 'y';
    startPointer: number;
    startViewportX: number;
    startViewportY: number;
    availablePx: number;
    scrollableWorld: number;
    zoom: number;
  } | null>(null);

  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    };
    updateSize();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [stageRef]);

  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }
    if (mode !== 'auto' || nodes.length === 0) return;
    setActivityVisible(true);
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
    }
    hideTimerRef.current = window.setTimeout(() => {
      setActivityVisible(false);
      hideTimerRef.current = null;
    }, 1100);
  }, [viewport.x, viewport.y, viewport.zoom, mode, nodes.length]);

  useEffect(() => {
    return () => {
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
    };
  }, []);

  const envelope = useMemo(() => {
    if (nodes.length === 0) {
      return { minX: -400, minY: -300, maxX: 1200, maxY: 900 };
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const { position, measured } of nodes) {
      minX = Math.min(minX, position.x);
      minY = Math.min(minY, position.y);
      maxX = Math.max(maxX, position.x + (measured?.width ?? DEFAULT_NODE_W));
      maxY = Math.max(maxY, position.y + (measured?.height ?? DEFAULT_NODE_H));
    }
    return { minX, minY, maxX, maxY };
  }, [nodes]);

  if (mode === 'hidden' || nodes.length === 0) return null;

  const trackW = Math.max(80, stageSize.width - 34);
  const trackH = Math.max(80, stageSize.height - 30);

  const visLeft = -viewport.x / Math.max(viewport.zoom, 0.05);
  const visTop = -viewport.y / Math.max(viewport.zoom, 0.05);

  const axisX = computeAxis(stageSize.width, trackW, envelope.minX - WORLD_PADDING, envelope.maxX + WORLD_PADDING, visLeft, viewport.zoom);
  const axisY = computeAxis(stageSize.height, trackH, envelope.minY - WORLD_PADDING, envelope.maxY + WORLD_PADDING, visTop, viewport.zoom);

  const overflowsX = envelope.minX < visLeft || envelope.maxX > visLeft + axisX.visibleSpan;
  const showX = mode === 'always' || (activityVisible && overflowsX) || hoveredAxis === 'x' || draggingAxis === 'x';
  const showY = mode === 'always' || activityVisible || hoveredAxis === 'y' || draggingAxis === 'y';

  const startThumbDrag = (axis: 'x' | 'y', e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const geom = axis === 'x' ? axisX : axisY;
    dragStateRef.current = {
      axis,
      startPointer: axis === 'x' ? e.clientX : e.clientY,
      startViewportX: viewportRef.current.x,
      startViewportY: viewportRef.current.y,
      availablePx: Math.max(1, geom.trackLen - geom.thumbLen),
      scrollableWorld: Math.max(1, geom.worldSpan - geom.visibleSpan),
      zoom: viewportRef.current.zoom,
    };
    setDraggingAxis(axis);
  };

  const moveThumbDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag) return;
    e.stopPropagation();
    const pointer = drag.axis === 'x' ? e.clientX : e.clientY;
    const deltaPx = pointer - drag.startPointer;
    const deltaWorld = (deltaPx / drag.availablePx) * drag.scrollableWorld;
    const deltaScreen = deltaWorld * drag.zoom;
    if (drag.axis === 'x') {
      onSetViewport({
        x: drag.startViewportX - deltaScreen,
        y: viewportRef.current.y,
        zoom: viewportRef.current.zoom,
      });
    } else {
      onSetViewport({
        x: viewportRef.current.x,
        y: drag.startViewportY - deltaScreen,
        zoom: viewportRef.current.zoom,
      });
    }
  };

  const endThumbDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStateRef.current) return;
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    dragStateRef.current = null;
    setDraggingAxis(null);
  };

  const handleTrackClick = (axis: 'x' | 'y', e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('.otv-canvas-sb-thumb')) return;
    e.stopPropagation();
    const trackEl = axis === 'x' ? trackXRef.current : trackYRef.current;
    if (!trackEl) return;
    const rect = trackEl.getBoundingClientRect();
    const geom = axis === 'x' ? axisX : axisY;
    const clickPos = axis === 'x' ? e.clientX - rect.left : e.clientY - rect.top;
    const targetThumbStart = Math.min(
      Math.max(0, clickPos - geom.thumbLen / 2),
      Math.max(1, geom.trackLen - geom.thumbLen),
    );
    const ratio = targetThumbStart / Math.max(1, geom.trackLen - geom.thumbLen);
    const scrollableWorld = Math.max(0, geom.worldSpan - geom.visibleSpan);
    const nextVisStart = geom.worldMin + ratio * scrollableWorld;
    if (axis === 'x') {
      onSetViewport({
        x: -nextVisStart * viewport.zoom,
        y: viewport.y,
        zoom: viewport.zoom,
      });
    } else {
      onSetViewport({
        x: viewport.x,
        y: -nextVisStart * viewport.zoom,
        zoom: viewport.zoom,
      });
    }
  };

  const handleTrackWheel = (axis: 'x' | 'y', e: React.WheelEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const { dx, dy } = normalizeWheelDeltas(e.nativeEvent);
    const delta = axis === 'x' ? (Math.abs(dx) > Math.abs(dy) ? dx : dy) : dy;
    onSetViewport({
      x: axis === 'x' ? viewport.x - delta : viewport.x,
      y: axis === 'y' ? viewport.y - delta : viewport.y,
      zoom: viewport.zoom,
    });
  };

  return (
    <>
      <div
        ref={trackXRef}
        className={`otv-canvas-sb-track-x nodrag nowheel ${showX ? 'visible' : ''}`}
        data-testid="canvas-scrollbar-x"
        onMouseEnter={() => setHoveredAxis('x')}
        onMouseLeave={() => setHoveredAxis((curr) => (curr === 'x' ? null : curr))}
        onClick={(e) => handleTrackClick('x', e)}
        onWheel={(e) => handleTrackWheel('x', e)}
        role="scrollbar"
        aria-orientation="horizontal"
        aria-valuenow={Math.round(axisX.thumbOffset)}
      >
        <div
          className={`otv-canvas-sb-thumb otv-canvas-sb-thumb-x ${draggingAxis === 'x' ? 'dragging' : ''}`}
          data-testid="canvas-scrollbar-thumb-x"
          style={{
            width: `${axisX.thumbLen}px`,
            transform: `translateX(${axisX.thumbOffset}px)`,
          }}
          onPointerDown={(e) => startThumbDrag('x', e)}
          onPointerMove={moveThumbDrag}
          onPointerUp={endThumbDrag}
          onPointerCancel={endThumbDrag}
        />
      </div>

      <div
        ref={trackYRef}
        className={`otv-canvas-sb-track-y nodrag nowheel ${showY ? 'visible' : ''}`}
        data-testid="canvas-scrollbar-y"
        onMouseEnter={() => setHoveredAxis('y')}
        onMouseLeave={() => setHoveredAxis((curr) => (curr === 'y' ? null : curr))}
        onClick={(e) => handleTrackClick('y', e)}
        onWheel={(e) => handleTrackWheel('y', e)}
        role="scrollbar"
        aria-orientation="vertical"
        aria-valuenow={Math.round(axisY.thumbOffset)}
      >
        <div
          className={`otv-canvas-sb-thumb otv-canvas-sb-thumb-y ${draggingAxis === 'y' ? 'dragging' : ''}`}
          data-testid="canvas-scrollbar-thumb-y"
          style={{
            height: `${axisY.thumbLen}px`,
            transform: `translateY(${axisY.thumbOffset}px)`,
          }}
          onPointerDown={(e) => startThumbDrag('y', e)}
          onPointerMove={moveThumbDrag}
          onPointerUp={endThumbDrag}
          onPointerCancel={endThumbDrag}
        />
      </div>
    </>
  );
};
