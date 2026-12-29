import { useEffect, useRef, useState, type RefObject } from 'react';
import type { ReactFlowInstance } from '@xyflow/react';
import { ensureNonOverlappingLayout } from '@shared/canvas-graph';
import type { CanvasDocument, CanvasNode } from '@shared/types';

const pendingTemplateLayoutKeys = new Set<string>();

function makeCanvasKey(projectId: string, canvasId: string): string {
  return `${projectId}:${canvasId}`;
}

export function markCanvasPendingTemplateLayout(projectId?: string | null, canvasId?: string | null): void {
  if (!projectId || !canvasId) return;
  pendingTemplateLayoutKeys.add(makeCanvasKey(projectId, canvasId));
}

interface UseTemplateAutoLayoutOptions {
  canvas: CanvasDocument | undefined;
  nodesInitialized: boolean;
  dimsTick: number;
  measuredRef: RefObject<Record<string, { width?: number; height?: number }>>;
  reactFlow: ReactFlowInstance;
  setNodes: (nodes: CanvasNode[], save?: boolean, recordHistory?: boolean) => void;
  dismissCanvasMenus: () => void;
  onAutoLayout: () => void;
  isModalOpen: () => boolean;
}

export function useTemplateAutoLayout({
  canvas,
  nodesInitialized,
  dimsTick,
  measuredRef,
  reactFlow,
  setNodes,
  dismissCanvasMenus,
  onAutoLayout,
  isModalOpen,
}: UseTemplateAutoLayoutOptions): number {
  const [fitRevision, setFitRevision] = useState(0);
  const lastFittedCanvasRef = useRef<string | null>(null);

  const canvasKey = canvas ? makeCanvasKey(canvas.projectId, canvas.id) : null;
  const nodeCount = canvas?.nodes.length ?? 0;
  const canvasIdentity = canvas
    ? `${canvasKey}:${nodeCount > 0 ? 'nonempty' : 'empty'}`
    : null;
  const pendingTemplateLayout = canvasKey ? pendingTemplateLayoutKeys.has(canvasKey) : false;

  // Safeguard newly instantiated templates once React Flow measures real card DOM sizes.
  useEffect(() => {
    if (!canvas || !canvasKey || !pendingTemplateLayout) return;
    if (canvas.nodes.length < 2) {
      pendingTemplateLayoutKeys.delete(canvasKey);
      return;
    }
    if (!nodesInitialized) return;

    const measuredSnapshot: Record<string, { width?: number; height?: number }> = {};
    for (const node of canvas.nodes) {
      const domDim = measuredRef.current[node.id] ?? reactFlow.getNode(node.id)?.measured;
      if (
        typeof domDim?.width !== 'number' ||
        !Number.isFinite(domDim.width) ||
        domDim.width <= 0 ||
        typeof domDim?.height !== 'number' ||
        !Number.isFinite(domDim.height) ||
        domDim.height <= 0
      ) {
        return;
      }
      measuredSnapshot[node.id] = { width: domDim.width, height: domDim.height };
    }

    pendingTemplateLayoutKeys.delete(canvasKey);
    const { nodes: laidOut, relaidOut } = ensureNonOverlappingLayout(
      canvas.nodes,
      canvas.edges,
      measuredSnapshot,
    );
    if (relaidOut) {
      lastFittedCanvasRef.current = null;
      setNodes(laidOut, true, false);
      return;
    }

    // No relayout needed — still trigger fitView now that the pending flag was cleared.
    setFitRevision((revision) => revision + 1);
  }, [
    canvas,
    canvasKey,
    pendingTemplateLayout,
    nodesInitialized,
    dimsTick,
    measuredRef,
    reactFlow,
    setNodes,
  ]);

  // Auto-fit newly opened or template-instantiated canvases once measured and clear of overlaps.
  useEffect(() => {
    if (!canvasIdentity || nodeCount === 0 || !nodesInitialized) return;
    if (canvasKey && pendingTemplateLayoutKeys.has(canvasKey)) return;
    if (lastFittedCanvasRef.current === canvasIdentity) return;
    const raf = window.requestAnimationFrame(() => {
      lastFittedCanvasRef.current = canvasIdentity;
      void reactFlow.fitView({ padding: 0.16, maxZoom: 1, duration: 240 })
        .then(() => setFitRevision((revision) => revision + 1));
    });
    return () => window.cancelAnimationFrame(raf);
  }, [canvasIdentity, canvasKey, nodeCount, nodesInitialized, fitRevision, reactFlow]);

  // Shift+L keyboard shortcut for full-canvas auto-layout.
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const target = ev.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (
        !ev.shiftKey ||
        ev.metaKey ||
        ev.ctrlKey ||
        ev.altKey ||
        ev.isComposing ||
        ev.repeat ||
        ev.key.toLowerCase() !== 'l' ||
        isModalOpen()
      ) {
        return;
      }
      ev.preventDefault();
      dismissCanvasMenus();
      onAutoLayout();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dismissCanvasMenus, onAutoLayout, isModalOpen]);

  return fitRevision;
}
