import { useLayoutEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import type { CloudVisualSelectedElement } from '../../edit-mode/cloud-visual-engine';

type Point = { x: number; y: number };

function place(panel: HTMLElement, point: Point) {
  const bounds = panel.parentElement!;
  const x = Math.max(0, Math.min(point.x, bounds.clientWidth - panel.offsetWidth));
  const y = Math.max(0, Math.min(point.y, bounds.clientHeight - panel.offsetHeight));
  panel.style.left = x + 'px';
  panel.style.top = y + 'px';
  return { x, y };
}

// The selection is measured in the preview iframe. The panel layer is inset from that viewport.
function besideSelection(panel: HTMLElement, rect?: CloudVisualSelectedElement['rect']): Point {
  const bounds = panel.parentElement!;
  const right = bounds.clientWidth - panel.offsetWidth;
  if (!rect) return { x: right, y: 0 };
  const gap = 12;
  const x = rect.x - bounds.offsetLeft;
  const y = rect.y - bounds.offsetTop;
  const after = x + rect.width + gap;
  const before = x - panel.offsetWidth - gap;
  if (after <= right) return { x: after, y };
  if (before >= 0) return { x: before, y };

  // Wide headings and full-width sections leave more room above or below.
  const bottom = bounds.clientHeight - panel.offsetHeight;
  const below = y + rect.height + gap;
  const above = y - panel.offsetHeight - gap;
  if (below <= bottom) return { x, y: below };
  if (above >= 0) return { x, y: above };
  return {
    x: x + rect.width / 2 < bounds.clientWidth / 2 ? right : 0,
    y: y + rect.height / 2 < bounds.clientHeight / 2 ? bottom : 0,
  };
}

export function useVisualPanelPosition(selected: CloudVisualSelectedElement | null, expanded = true) {
  const panelRef = useRef<HTMLElement>(null);
  const moved = useRef<Point | null>(null);
  const drag = useRef<{ id: number; offset: Point } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!expanded) return;
    const panel = panelRef.current!;
    const bounds = panel.parentElement!;
    // Keep the anchor stable while typing changes the element's dimensions.
    const anchor = selected?.rect;
    const fit = () => place(panel, moved.current ?? besideSelection(panel, anchor));
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(bounds);
    observer.observe(panel);
    return () => observer.disconnect();
  }, [expanded, selected?.elementId, selected?.selector]);

  function move(point: Point) {
    moved.current = place(panelRef.current!, point);
  }

  function onPointerDown(event: PointerEvent) {
    if (event.button !== 0 || drag.current) return;
    const rect = panelRef.current!.getBoundingClientRect();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      id: event.pointerId,
      offset: { x: event.clientX - rect.left, y: event.clientY - rect.top },
    };
  }

  function onPointerMove(event: PointerEvent) {
    const active = drag.current;
    if (active?.id !== event.pointerId) return;
    const bounds = panelRef.current!.parentElement!.getBoundingClientRect();
    move({ x: event.clientX - bounds.left - active.offset.x, y: event.clientY - bounds.top - active.offset.y });
  }

  function endDrag(event: PointerEvent) {
    if (drag.current?.id === event.pointerId) drag.current = null;
  }

  function onKeyDown(event: KeyboardEvent) {
    const panel = panelRef.current!;
    const step = event.shiftKey ? 32 : 8;
    const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
    const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
    if (!dx && !dy) return;
    event.preventDefault();
    event.stopPropagation();
    move({ x: panel.offsetLeft + dx, y: panel.offsetTop + dy });
  }

  return {
    panelRef,
    scrollRef,
    handleProps: {
      onPointerDown, onPointerMove, onPointerUp: endDrag, onPointerCancel: endDrag,
      onLostPointerCapture: endDrag, onKeyDown,
    },
  };
}
