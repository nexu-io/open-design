import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { cloudEnabled } from '../../api/cloud';
import { useAppStore } from '../../store/useAppStore';
import { lazyWithRetry } from '../../utils/lazyWithRetry';
import { LazyBoundary } from '../common/RouteBoundary';

const SettingsModal = lazyWithRetry(
  () => import('../settings/SettingsModal').then((m) => ({ default: m.SettingsModal })),
  { name: 'SettingsModal' },
);
const PricingModal = lazyWithRetry(
  () => import('./PricingModal').then((m) => ({ default: m.PricingModal })),
  { name: 'PricingModal' },
);
const MissingAssetsDialog = lazyWithRetry(
  () => import('./MissingAssetsDialog').then((m) => ({ default: m.MissingAssetsDialog })),
  { name: 'MissingAssetsDialog' },
);
const ExportModal = lazyWithRetry(
  () => import('./ExportModal').then((m) => ({ default: m.ExportModal })),
  { name: 'ExportModal' },
);
const ShortcutsModal = lazyWithRetry(
  () => import('./ShortcutsModal').then((m) => ({ default: m.ShortcutsModal })),
  { name: 'ShortcutsModal' },
);
const HelpModal = lazyWithRetry(
  () => import('./HelpModal').then((m) => ({ default: m.HelpModal })),
  { name: 'HelpModal' },
);
const LinkFolderModal = lazyWithRetry(
  () => import('./LinkFolderModal').then((m) => ({ default: m.LinkFolderModal })),
  { name: 'LinkFolderModal' },
);
const ScultaStudioModal = lazyWithRetry(
  () => import('./ScultaStudioModal').then((m) => ({ default: m.ScultaStudioModal })),
  { name: 'ScultaStudioModal' },
);
const ProviderSetupModal = lazyWithRetry(
  () => import('./ProviderSetupModal').then((m) => ({ default: m.ProviderSetupModal })),
  { name: 'ProviderSetupModal' },
);
const Director3DWorkbench = lazyWithRetry(
  () =>
    import('@/components/workbenches/director3d/Director3DWorkbench').then((m) => ({
      default: m.Director3DWorkbench,
    })),
  { name: 'Director3DWorkbench' },
);
const VideoEditorWorkbench = lazyWithRetry(
  () =>
    import('@/components/workbenches/videoeditor/VideoEditorWorkbench').then((m) => ({
      default: m.VideoEditorWorkbench,
    })),
  { name: 'VideoEditorWorkbench' },
);

export function LazyModalHost() {
  const navigate = useNavigate();
  const location = useLocation();
  const modal = useAppStore((s) => s.modal);
  const activeProjectId = useAppStore((s) => s.activeProjectId);
  const activeCanvasId = useAppStore((s) => s.activeCanvasId);
  const closeModal = useAppStore((s) => s.closeModal);

  const openedContextRef = useRef<{
    modal: typeof modal;
    pathname: string;
    projectId: string | null;
    canvasId: string | null;
  } | null>(null);

  useEffect(() => {
    const isWorkspaceOverlay = modal?.kind === 'video-editor' || modal?.kind === 'director-3d';
    if (!isWorkspaceOverlay) {
      openedContextRef.current = null;
      return;
    }
    const prev = openedContextRef.current;
    if (!prev || prev.modal !== modal) {
      openedContextRef.current = {
        modal,
        pathname: location.pathname,
        projectId: activeProjectId,
        canvasId: activeCanvasId,
      };
      return;
    }
    const leftWorkspace = !location.pathname.startsWith('/projects/');
    const switchedTarget =
      prev.projectId !== activeProjectId || prev.canvasId !== activeCanvasId;
    if (leftWorkspace || switchedTarget) {
      openedContextRef.current = null;
      closeModal();
    }
  }, [modal, location.pathname, activeProjectId, activeCanvasId, closeModal]);

  if (!modal) return null;

  const resetKey = 'nodeId' in modal ? `${modal.kind}:${modal.nodeId}` : modal.kind;

  return (
    <LazyBoundary
      variant="modal"
      resetKey={resetKey}
      onClose={closeModal}
      onGoHome={() => {
        closeModal();
        void navigate('/');
      }}
    >
      {modal.kind === 'settings' && <SettingsModal initialSection={modal.section} />}
      {modal.kind === 'pricing' && <PricingModal triggerHookId={modal.hookId} />}
      {modal.kind === 'missing-assets' && <MissingAssetsDialog items={modal.items} onClose={closeModal} />}
      {modal.kind === 'export' && <ExportModal initialTab={modal.tab} />}
      {modal.kind === 'shortcuts' && <ShortcutsModal />}
      {modal.kind === 'help' && <HelpModal />}
      {modal.kind === 'link-folder' && <LinkFolderModal />}
      {modal.kind === 'sculta-3d' && cloudEnabled('Sculta3D') && (
        <ScultaStudioModal initialAssetPath={modal.initialAssetPath} />
      )}
      {modal.kind === 'provider-setup' && (
        <ProviderSetupModal pendingAction={modal.pendingAction} />
      )}
      {modal.kind === 'director-3d' && <Director3DWorkbench nodeId={modal.nodeId} />}
      {modal.kind === 'video-editor' && <VideoEditorWorkbench nodeId={modal.nodeId} />}
    </LazyBoundary>
  );
}
