import { htmlCommunityAvailable } from './utils/htmlCommunityAvailable';
import { StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import {
  createReactRootErrorHandlers,
  initBrowserObservability,
} from "@openmotion/observability/browser";
import { consumeBillingReturn } from './motion/billingReturn';
import { clearUpgradeIntent } from './motion/upgradeIntent';
import { MotionApp } from "./motion/MotionApp";
import { ShowThemeToggle } from "./components/ThemeToggle";
import { trackStudioEvent } from "./utils/studioTelemetry";
import {
  errorProps,
  isCompositionAssetError,
  isExtensionOnlyStack,
} from "./utils/rejectionTelemetry";
import { prefetchPreviewForHash } from "./utils/previewPrefetch";
// Core Studio shell styles; route-specific surface sheets load lazily with their chunks.
import "../../packages/design-system/fonts.css";
import "./styles/studio.css";
import "./motion/theme.css";
import "./motion/workspace.css";
import "../../packages/design-system/studio/shell.css";
import "./motion/application.css";
import "./motion/authRecoveryToast.css";
import { MotionAppShell } from "./motion/MotionAppShell";
import { StudioRouterProvider } from "./router/createAppRouter";
import { preloadInitialRouteForLocation, resolveInitialI18nNamespaces } from "./router/lazyPages";
import { initializeDiagnostics, recordBrowserDiagnostic } from './motion/diagnostics';
import { bindEmbeddedStudioTheme } from './utils/studioTheme';
import { bindDesktopHost, notifyDesktopRendererReady } from './utils/platformHost';
import { bootstrapStudioPairingFromHash } from './utils/localConnectBridge';
import { loadStudioProviders } from './motion/studioProviders';
import { warmGlobalPlacements } from './motion/globalPlacementsClient';
import { ensureMessageIndex } from './i18n/messageIndex';
import { resolvePendingCloudDisklessMode, warmCloudDisklessMode } from './utils/cloudRuntime';
import { lazyWithChunkReload } from './utils/chunkReload';
import { setActiveLocale } from './i18n/messages';
import { parseLocalizedModelHubPath } from '../../shared/localized-model-hub';
import { parseLocalizedHtmlCommunityPath } from '../../shared/localized-html-community';
import { ensureLocaleNamespaces, readLocale } from './i18n/I18n';
import { readPublicBase } from '../../shared/public-base';
import { studioPathname } from './utils/publicBase';

import { installPrivateSession } from './motion/privateSession';
import { acceptVerifiedSession } from './motion/AccountSettings';
import { SessionLoading } from './motion/SessionLoading';

const uninstallSession = installPrivateSession(acceptVerifiedSession);
import.meta.hot?.dispose(uninstallSession);

consumeBillingReturn(clearUpgradeIntent);
warmCloudDisklessMode();

initBrowserObservability({ publicBase: readPublicBase() });

const ComponentInspector = new URLSearchParams(location.search).get('debug') === 'ui'
  ? lazyWithChunkReload(() => import('./components/ComponentInspector'))
  : null;

const unbindHostTheme = bindEmbeddedStudioTheme();
import.meta.hot?.dispose(unbindHostTheme);

const unbindDesktopHost = bindDesktopHost({ deferReady: true });
import.meta.hot?.dispose(unbindDesktopHost);

void bootstrapStudioPairingFromHash();

const stopDiagnostics = initializeDiagnostics();
import.meta.hot?.dispose(stopDiagnostics);

prefetchPreviewForHash(window.location.hash);
window.addEventListener("hashchange", () => prefetchPreviewForHash(window.location.hash));
trackStudioEvent("session_start");

const ERROR_CAP = 50;
let errorCount = 0;
let rejectionCount = 0;
let errorCapSent = false;
let rejectionCapSent = false;

window.addEventListener("error", (event) => {
  if (event.message?.includes("ResizeObserver loop")) {
    event.stopImmediatePropagation();
    event.preventDefault();
    return;
  }

  errorCount++;
  if (errorCount > ERROR_CAP) {
    if (!errorCapSent) {
      errorCapSent = true;
      trackStudioEvent("error_cap_reached", { count: errorCount });
    }
    return;
  }

  trackStudioEvent("unhandled_error", {
    ...errorProps(event.error),
    error_message: event.message,
    filename: event.filename,
    lineno: event.lineno,
    colno: event.colno,
  });
  recordBrowserDiagnostic('unhandled_error', event.message, event.error?.stack);
});

let filteredAssetErrorCount = 0;
let filteredAbortCount = 0;
// Bounded so a hostile extension cannot grow it; a novel abort message still surfaces once.
const seenAbortMessages = new Set<string>();
const MAX_SEEN_ABORT_MESSAGES = 20;

// fallow-ignore-next-line complexity
window.addEventListener("unhandledrejection", (event) => {
  const props = errorProps(event.reason);
  if (isCompositionAssetError(props.error_message, props.error_name)) {
    filteredAssetErrorCount++;
    if (filteredAssetErrorCount === 1 || filteredAssetErrorCount % 100 === 0) {
      trackStudioEvent("composition_asset_error_filtered", {
        error_message: props.error_message.slice(0, 200),
        error_name: props.error_name,
        total_filtered: filteredAssetErrorCount,
      });
    }
    return;
  }
  // An AbortError rejection is a cancellation we asked for, not a failure. Our own
  // fetch chains handle it; the unhandled copies come from browser extensions that
  // wrap window.fetch and derive a promise from each request without a rejection
  // handler, so they reject with our abort reason whenever a thumbnail lease is
  // released mid-fetch. Filtered before the cap so a scroll burst cannot exhaust
  // ERROR_CAP and silence the session's real rejections. Sampled per distinct
  // message, so an abort we have not seen before (e.g. our own "Aborted") is
  // recorded once instead of drowning in the extension flood.
  if (props.error_name === "AbortError") {
    filteredAbortCount++;
    const message = props.error_message.slice(0, 200);
    const novel =
      !seenAbortMessages.has(message) && seenAbortMessages.size < MAX_SEEN_ABORT_MESSAGES;
    if (novel) seenAbortMessages.add(message);
    if (novel || filteredAbortCount % 100 === 0) {
      trackStudioEvent("abort_rejection_filtered", {
        error_message: message,
        total_filtered: filteredAbortCount,
      });
    }
    return;
  }
  // Not ours: an extension's own promise. Dropped before the cap so it cannot silence ours.
  if (isExtensionOnlyStack(props.stack_trace)) return;

  rejectionCount++;
  if (rejectionCount > ERROR_CAP) {
    if (!rejectionCapSent) {
      rejectionCapSent = true;
      trackStudioEvent("rejection_cap_reached", { count: rejectionCount });
    }
    return;
  }

  trackStudioEvent("unhandled_promise_rejection", props);
  recordBrowserDiagnostic('unhandled_rejection', props.error_message, props.stack_trace ?? '');
});

function mountStudio() {
  preloadInitialRouteForLocation(studioPathname(), location.search, location.hash);
  createRoot(document.getElementById("root")!, createReactRootErrorHandlers()).render(
    <StrictMode>
      <ShowThemeToggle.Provider value>
        <MotionAppShell initialRouteLocale={initialModelHubLocale}>
          <SessionLoading />
          <StudioRouterProvider>
            <MotionApp />
          </StudioRouterProvider>
          {ComponentInspector && <Suspense fallback={null}><ComponentInspector /></Suspense>}
        </MotionAppShell>
      </ShowThemeToggle.Provider>
    </StrictMode>,
  );
  // Reveal the native desktop window only after the initial React commit has painted
  // (with a wall-clock fallback if requestAnimationFrame is throttled while hidden).
  const revealFallback = window.setTimeout(notifyDesktopRendererReady, 1200);
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      window.clearTimeout(revealFallback);
      notifyDesktopRendererReady();
    });
  });
}

const initialHtmlRoute = htmlCommunityAvailable() ? parseLocalizedHtmlCommunityPath(studioPathname()) : null;
const initialModelHubLocale = parseLocalizedModelHubPath(studioPathname())?.locale
  ?? (initialHtmlRoute?.explicitLocalePrefix ? initialHtmlRoute.locale : undefined);
const initialLocale = initialModelHubLocale ?? readLocale();
setActiveLocale(initialLocale);
const initialNamespaces = resolveInitialI18nNamespaces(studioPathname(), location.search, location.hash);
// Start downloading the active route chunk and global campaign placements in parallel
// with initial locale namespaces so first paint avoids serializing behind either fetch.
preloadInitialRouteForLocation(studioPathname(), location.search, location.hash);
warmGlobalPlacements(initialLocale);
// Keep the native splash until the route, legacy labels and local provider names
// are ready. A failed optional import must not race the selected locale to paint.
void Promise.allSettled([
  ensureMessageIndex(initialLocale),
  ensureLocaleNamespaces(initialLocale, initialNamespaces).catch(() => ensureMessageIndex('en')),
  // A stalled legacy probe must not hold the splash indefinitely. Keep the
  // probe alive so only a confirmed local shell imports the preset catalog.
  Promise.race([
    resolvePendingCloudDisklessMode().then(loadStudioProviders),
    new Promise<void>(resolve => window.setTimeout(resolve, 1200)),
  ]),
]).then(mountStudio);
