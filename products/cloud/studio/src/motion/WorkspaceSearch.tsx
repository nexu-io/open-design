import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { CloudWorkspaceSearch } from './CloudWorkspaceSearch';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import type { CreativeStudio, ExploreCommunity } from '../../../shared/studio-catalog';
import type { ScenarioId } from '../../../shared/scenarios';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import type { StudioDestination } from './creativeStudios';
import type { DesignSceneTarget, SettingsSection } from './workspacePageRouting';
import * as tracking from './pageTracking';
import { WorkspaceSearchResults, loadWorkspaceSearchResults, preloadOnIntent } from './workspaceFeatureImports';
import { RiSearchLine } from 'open-design-ui/icons';

function shortcutKeyLabel(): string {
  if (typeof navigator === 'undefined') return 'Ctrl+K';
  return /Mac|iP(?:hone|ad|od)/i.test(navigator.platform || navigator.userAgent) ? '⌘K' : 'Ctrl+K';
}

export type WorkspaceSearchProps = {
  onChoose?: () => void;
  onSkill: (id: string) => void;
  onScene: (scene: StudioDestination) => void;
  onStudio: (studio: CreativeStudio) => void;
  onAsset: (id: string, version: string) => void;
  onCommunity: (community: ExploreCommunity) => void;
  destination: StudioDestination | null;
  onLibrary: () => void;
  onBrowseTemplates?: () => void;
  onAccount: () => void;
  onNewAgentChat?: () => void;
  onAgentChat?: (chatId: string) => void;
  onOpenDesignScene?: (scene: DesignSceneTarget) => void;
  onOpenDesignProject?: (id: string, scenario?: DesignSceneTarget) => void;
  onOpenMotionProject?: (id: string) => void;
  onOpenGame?: (gameId: string) => void;
  onOpenBrandKit?: (kitId?: string | null) => void;
  onOpenMcp?: () => void;
  onOpenSettings?: (section: SettingsSection) => void;
  onOpenScenario?: (id: ScenarioId) => void;
  onOpenScenarioHub?: () => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  initialOpenMethod?: 'pointer' | 'keyboard';
};

export function WorkspaceSearch(props: WorkspaceSearchProps) {
  return useCloudDisklessMode() ? <CloudWorkspaceSearch {...props} /> : <LocalWorkspaceSearch {...props} />;
}

function LocalWorkspaceSearch(props: WorkspaceSearchProps) {
  const { t } = useI18n();
  const { onChoose, initialOpenMethod } = props;
  const [open, setOpen] = useState(false);
  const [visited, setVisited] = useState(false);
  const shortcutLabel = shortcutKeyLabel();
  const openPalette = useCallback((method: 'pointer' | 'keyboard') => {
    setVisited(true);
    tracking.reportCommandPaletteOpened(method);
    setOpen(true);
  }, []);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const didInitialOpenRef = useRef(false);
  useEffect(() => {
    if (!initialOpenMethod || didInitialOpenRef.current) return;
    didInitialOpenRef.current = true;
    openPalette(initialOpenMethod);
  }, [initialOpenMethod, openPalette]);

  // Global Cmd/Ctrl+K toggle (yields when hidden/inert or inside another modal/palette)
  useEffect(() => {
    if (onChoose) return;
    const onGlobalKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'k' || event.defaultPrevented) return;
      if (open) {
        event.preventDefault();
        setOpen(false);
        return;
      }
      if (triggerRef.current?.closest('[inert], [aria-hidden="true"]')) return;
      if (document.querySelector('dialog[open]:not([data-workspace-gallery]), [role="dialog"][aria-modal="true"]:not([data-workspace-gallery]), [data-slot="modal-panel"]:not([data-workspace-gallery]), .om-command-palette')) return;
      event.preventDefault();
      openPalette('keyboard');
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [onChoose, open, openPalette]);

  const triggerButton = (
    <Button
      ref={triggerRef}
      variant="plain"
      type="button"
      onPointerEnter={() => preloadOnIntent(loadWorkspaceSearchResults)}
      onFocus={() => preloadOnIntent(loadWorkspaceSearchResults)}
      onClick={() => openPalette('pointer')}
      className={onChoose ? 'om-nav-item om-workspace-search-trigger' : 'om-nav-item om-workspace-search-trigger om-header-icon'}
      aria-label={t('Search workspace')}
    >
      <RiSearchLine size={17} />
      {onChoose && t('Search workspace')}
    </Button>
  );

  return (
    <>
      {onChoose ? triggerButton : (
        <Tooltip label={`${t('Search workspace')} (${shortcutLabel})`}>
          {triggerButton}
        </Tooltip>
      )}

      {visited && <Suspense fallback={null}><WorkspaceSearchResults {...props} open={open} setOpen={setOpen} /></Suspense>}
    </>
  );
}
