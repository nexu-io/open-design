import { toPublic } from '../../../../shared/public-base.ts';
import { tvPublicHost, tvPublicHref } from '../../../../shared/tv-route.ts';
import { cloudScope, cloudWorkspaceReady, isCloud, isCloudGuest, setCloudGuest, standaloneWorkspace, switchWorkspace } from './api/cloud';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'open-design-ui/fonts.css';
import 'open-design-ui/styles.css';
import './styles/tokens.css';
import './styles/global.css';
import './styles/toast.css';
import './components/chrome/login-notice.css';
import './components/billing/billing.css';
import { App } from './App';
import { api } from './api/client';
import { HomePage, HomeShell } from './router/lazyPages';
import { ConnectionStatus, useServiceOffline } from './components/chrome/ConnectionStatus';
import { initializeStore, useAppStore } from './store/useAppStore';
import { matchLanguage } from './i18n/locale';
import { localPreferences, tabStorage } from './store/preferences';
import { installVitePreloadErrorHandler } from './utils/lazyWithRetry';
import { installGlobalClientDiagnostics } from './diagnostics/clientDiagnostics';
import {
  createCloudReactErrorHandlers,
  initCloudBrowserObservability,
  setCloudObservabilityContext,
} from './observability/cloudSentry';
import { installOpenTvCloudMemoryMonitor } from './observability/cloudMemory';
import {
  getTrackingRuntimeStatus,
  shouldSuppressServerTracking,
  trackRendererMemorySample,
} from './tracking/tracert';
import { syncHostVisibility } from './utils/pageVisibility';
import { isStudioEmbed } from './utils/studioEmbed';
import { queueHostFocusRequest } from './utils/remoteCanvasFocus';

const currentPath = window.location.pathname + window.location.search;
const destination = tvPublicHref(currentPath, toPublic('/opentv-app'), tvPublicHost());
if (window.self === window.top && destination !== currentPath) {
  window.location.replace(destination);
} else {
  startApp();
}

function startApp() {
  installVitePreloadErrorHandler();
  const initialUrl = new URL(window.location.href);
  const initialGuest = initialUrl.searchParams.get('guest') === '1';
  const studioEmbed = isStudioEmbed();
  const initialWorkspace = initialGuest ? '' : standaloneWorkspace(initialUrl, tabStorage(), studioEmbed);
  switchWorkspace(initialWorkspace);
  if (studioEmbed && initialGuest) {
    setCloudGuest(true);
  }
  const cloudReporter = isCloud()
    ? initCloudBrowserObservability({
        embedded: studioEmbed,
        workspaceId: initialWorkspace || undefined,
      })
    : null;
  installGlobalClientDiagnostics();
  if (isCloud()) {
    const stopMemoryMonitor = installOpenTvCloudMemoryMonitor({
      embedded: studioEmbed,
      getTrackingStatus: getTrackingRuntimeStatus,
      shouldSuppressServerTracking,
      trackSample: (sample) => {
        trackRendererMemorySample({ ...sample });
      },
    });
    import.meta.hot?.dispose(stopMemoryMonitor);
  }
  const prefs = localPreferences();
  if (studioEmbed) {
    const hostTheme = initialUrl.searchParams.get('theme');
    const hostLocale = matchLanguage(initialUrl.searchParams.get('locale'));
    initializeStore(prefs);
    if (hostLocale) {
      useAppStore.getState().setLocale(hostLocale);
    }
    if (hostTheme === 'light' || hostTheme === 'dark') {
      useAppStore.getState().setTheme(hostTheme);
    }
    window.addEventListener('message', (event) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as {
        type?: unknown;
        theme?: unknown;
        locale?: unknown;
        guest?: unknown;
        workspaceId?: unknown;
        effectiveWriteAccess?: unknown;
        agentModels?: unknown;
        defaultAgentModelId?: unknown;
        projectId?: unknown;
        canvasId?: unknown;
        nodeIds?: unknown;
        force?: unknown;
      } | null;
      if (!data) return;
      if (data.type === 'opentv:focus-nodes') {
        if (!Array.isArray(data.nodeIds)) return;
        queueHostFocusRequest({
          ...(typeof data.projectId === 'string' && data.projectId.trim() ? { projectId: data.projectId.trim() } : {}),
          ...(typeof data.canvasId === 'string' && data.canvasId.trim() ? { canvasId: data.canvasId.trim() } : {}),
          nodeIds: data.nodeIds.filter((id): id is string => typeof id === 'string'),
          force: data.force !== false,
        });
        return;
      }
      if (data.type !== 'opentv:host-sync' || event.source !== window.parent) return;
      // The ready handshake may finish before the lazy routes subscribe.
      syncHostVisibility(event);
      if (data.theme === 'light' || data.theme === 'dark') {
        useAppStore.getState().setTheme(data.theme);
      }
      const nextLocale = typeof data.locale === 'string' ? matchLanguage(data.locale) : undefined;
      if (nextLocale) {
        useAppStore.getState().setLocale(nextLocale);
      }
      if (data.guest === true) {
        if (!isCloudGuest()) {
          switchWorkspace('');
          setCloudGuest(true);
          void useAppStore.getState().bootstrap().catch(() => {});
        }
      } else if (typeof data.workspaceId === 'string' && /^[\w-]+$/.test(data.workspaceId)) {
        setCloudObservabilityContext({ workspaceId: data.workspaceId });
        if (cloudScope()?.id !== data.workspaceId) {
          switchWorkspace(data.workspaceId);
          void useAppStore.getState().bootstrap().catch(() => {});
        }
      }
      if (
        data.effectiveWriteAccess === 'writable' ||
        data.effectiveWriteAccess === 'read_only' ||
        data.effectiveWriteAccess === 'unknown'
      ) {
        const effectiveWriteAccess = data.effectiveWriteAccess;
        const writable = effectiveWriteAccess === 'writable';
        useAppStore.setState((state) => {
          const current = state.accountStatus;
          if (!current) {
            const wsId =
              typeof data.workspaceId === 'string' && /^[\w-]+$/.test(data.workspaceId)
                ? data.workspaceId
                : cloudScope()?.id;
            return {
              accountStatus: {
                mode: 'opendesign',
                signedIn: true,
                connectorInstalled: false,
                workspaceId: wsId,
                accountScope: wsId,
                writable,
                effectiveWriteAccess,
                checkedAt: new Date().toISOString(),
              },
            };
          }
          if (current.effectiveWriteAccess === effectiveWriteAccess && current.writable === writable) {
            return state;
          }
          return {
            accountStatus: {
              ...current,
              writable,
              effectiveWriteAccess,
            },
          };
        });
      }
      if (Array.isArray(data.agentModels)) {
        const parsedModels: Array<{ id: string; label: string; provider?: string }> = [];
        const seen = new Set<string>();
        for (const item of data.agentModels) {
          if (!item || typeof item !== 'object') continue;
          const rec = item as { id?: unknown; label?: unknown; provider?: unknown };
          const id = typeof rec.id === 'string' ? rec.id.trim() : '';
          if (!id || seen.has(id)) continue;
          seen.add(id);
          const label = typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : id;
          const provider = typeof rec.provider === 'string' && rec.provider.trim() ? rec.provider.trim() : undefined;
          parsedModels.push({ id, label, ...(provider ? { provider } : {}) });
        }
        const defaultId =
          typeof data.defaultAgentModelId === 'string' && data.defaultAgentModelId.trim()
            ? data.defaultAgentModelId.trim()
            : parsedModels[0]?.id ?? null;
        useAppStore.setState({
          cloudAgentModels: parsedModels,
          cloudDefaultAgentModelId: defaultId,
        });
      }
    });
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: 'opentv:host-ready' }, window.location.origin);
    }
  } else {
    initializeStore(prefs);
  }
  if (cloudWorkspaceReady()) {
    // Collapse CloudGate -> RootLayout -> HomeShell -> bootstrap serial waterfall
    // by warming features, Home chunks, and read-only bootstrap data immediately in parallel.
    void api.cloudFeatures().catch(() => {});
    const embedBase = toPublic('/opentv-app');
    const normalizedPath = initialUrl.pathname.replace(/\/+$/, '') || '/';
    if (normalizedPath === '/' || normalizedPath === embedBase) {
      void import('./layouts/RootLayout').catch(() => {});
      void HomeShell.preload().catch(() => {});
      void HomePage.preload().catch(() => {});
    }
    void useAppStore.getState().bootstrap(initialUrl.searchParams.get('projectId') ? 'local' : undefined).catch(() => {});
  }
  window.addEventListener('opentv:service-offline', () => {
    useServiceOffline.setState(true);
  });
  window.addEventListener('opentv:service-recovered', () => {
    useServiceOffline.setState(false);
    void useAppStore.getState().refreshMcpConfig('recovered');
    const { locale, pushToast } = useAppStore.getState();
    pushToast(locale === 'zh-CN' ? '本地服务已恢复' : 'Local service restored');
  });

  createRoot(
    document.getElementById('root')!,
    cloudReporter ? createCloudReactErrorHandlers() : undefined,
  ).render(
    <StrictMode>
      <App />
      {!isCloud() && <ConnectionStatus />}
    </StrictMode>,
  );
}
