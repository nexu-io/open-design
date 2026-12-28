import { useEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router';
import { CanvasWorkspace } from '../components/canvas/CanvasWorkspace';
import { TemplateQuickEdit } from '../components/canvas/TemplateQuickEdit';
import { resolveAutoFocusStarterNodeId } from '../components/canvas/starterFocus';
import { useAppStore } from '../store/useAppStore';

export function CanvasPage() {
  const location = useLocation();
  const navigation = useNavigationType();
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const activeCanvasId = useAppStore((s) => s.activeCanvasId);
  const canvas = useAppStore((s) => s.getActiveCanvas());
  const selectedNodeIds = useAppStore((s) => s.selectedNodeIds);
  const requestFocusNode = useAppStore((s) => s.requestFocusNode);
  const autoFocusedCanvasesRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!activeProjectId || !activeCanvasId || !canvas) return;
    if (canvas.projectId !== activeProjectId || canvas.id !== activeCanvasId) return;
    const key = `${activeProjectId}:${activeCanvasId}`;
    if (autoFocusedCanvasesRef.current.has(key)) return;
    const starterId = resolveAutoFocusStarterNodeId(canvas.nodes, selectedNodeIds);
    if (!starterId) return;
    autoFocusedCanvasesRef.current.add(key);
    requestFocusNode(starterId);
  }, [activeProjectId, activeCanvasId, canvas, selectedNodeIds, requestFocusNode]);

  // Only the original remix navigation should offer guidance, never reload or Back.
  const showQuickEdit = navigation === 'PUSH' && location.state?.remixedTemplateId === 'tpl-comic-changan-16x9';
  return (
    <>
      {showQuickEdit && <TemplateQuickEdit key={location.key} />}
      <CanvasWorkspace />
    </>
  );
}

export default CanvasPage;
