import { useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { OpenDesignLoadingMark } from '../components/ui/OpenDesignLoadingMark';
import { mediaEditorDestination, type StudioDestination } from '../motion/studioDestinations';
import type { McpEntry } from '../motion/pageTracking';
import { SettingsSurfaceBoundary } from '../motion/SettingsSurfaceBoundary';
import type { SettingsSection, WorkspacePage, WorkspacePagePatch } from '../motion/workspacePageRouting';
import type { LibraryAssetTab } from '../motion/AssetsPage';
import type { WorkspaceSource } from '../utils/workspaceHistory';
import { LazyBrandKitPage, LazySettingsCenter } from './lazyPages';
import { RouteErrorBoundary } from './RouteErrorBoundary';
import type { ProductDomain } from '@openmotion/observability/browser';

export function RouteLoadingFallback({ retryVerification }: { retryVerification?: () => Promise<unknown> }) {
  const { t } = useI18n();
  const [retrying, setRetrying] = useState(false);
  if (retryVerification) return (
    <div className="motion-route-skeleton">
      <div className="om-recovery-content">
        <p role="alert">{t('Temporarily unable to verify your login status. Your session and drafts are preserved — please retry shortly.')}</p>
        <Button type="button" variant="primary" disabled={retrying} onClick={async () => {
          setRetrying(true);
          try { await retryVerification(); } finally { setRetrying(false); }
        }}>{t('Retry')}</Button>
      </div>
    </div>
  );
  return (
    <div className="motion-route-skeleton" role="status" aria-busy="true">
      <OpenDesignLoadingMark height={32} />
    </div>
  );
}

/** Non-settings routes recover through the generic page boundary; Settings keeps its own. */
export function RouteSurface({
  children,
  surface,
  keepAlive,
  domain,
  routeTemplate,
}: {
  children: ReactNode;
  surface: string;
  keepAlive?: boolean;
  domain?: ProductDomain;
  routeTemplate?: string;
}) {
  return (
    <RouteErrorBoundary surface={surface} keepAlive={keepAlive} domain={domain} routeTemplate={routeTemplate}>
      {children}
    </RouteErrorBoundary>
  );
}

interface RouteViewportSettingsProps {
  readonly visibleSettings: SettingsSection | null;
  readonly brandKitEnabled: boolean;
  readonly hostChrome: boolean;
  readonly source: WorkspaceSource | null;
  readonly page: WorkspacePage;
  readonly connectionsOpen: boolean;
  readonly projectId?: string;
  readonly mcpPage: ReactNode;
  readonly returnToExplore: () => void;
  readonly openHome: () => void;
  readonly closeSettings: () => void;
  readonly openSettings: (section: SettingsSection, entry?: McpEntry) => void;
  readonly openLibraryAssetTab: (kind: LibraryAssetTab) => void;
  readonly openStudioFromPage: (studio: StudioDestination) => void;
  readonly navigatePage: (patch: WorkspacePagePatch) => void;
}

export function RouteViewportSettings({
  visibleSettings,
  brandKitEnabled,
  hostChrome,
  source,
  page,
  connectionsOpen,
  projectId,
  mcpPage,
  returnToExplore,
  openHome,
  closeSettings,
  openSettings,
  openLibraryAssetTab,
  openStudioFromPage,
  navigatePage,
}: RouteViewportSettingsProps) {
  if (visibleSettings === 'brand-kit' && brandKitEnabled) {
    return (
      <SettingsSurfaceBoundary key="brand-kit" surface="brand-kit">
        <LazyBrandKitPage
          inWorkspace={!hostChrome}
          onClose={source?.sidebarSearch ? returnToExplore : openHome}
          onOpenLibraryTab={openLibraryAssetTab}
          selectedId={page.brandKit}
          onSelect={brandKit => navigatePage({ brandKit })}
          previewsEnabled={!connectionsOpen}
          hasProject={Boolean(projectId)}
        />
      </SettingsSurfaceBoundary>
    );
  }
  if (!visibleSettings || visibleSettings === 'brand-kit') return null;
  return (
    <SettingsSurfaceBoundary key="settings" surface={`settings:${visibleSettings}`}>
      <LazySettingsCenter
        hasProject={Boolean(projectId)}
        section={visibleSettings}
        onBack={closeSettings}
        onHome={openHome}
        openFreeImages={modelId => openStudioFromPage(mediaEditorDestination('text-to-image', `opendesign:${modelId}`))}
        onSection={openSettings}
        openConnections={entry => openSettings('mcp', entry)}
        mcp={mcpPage}
        providerId={page.provider}
        onProviderChange={provider => navigatePage({ provider })}
      />
    </SettingsSurfaceBoundary>
  );
}
