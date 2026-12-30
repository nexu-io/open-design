// Must stay first: installs the merged-site URL translation. Tracking wraps fetch later and still sees internal paths.
import './publicBaseBoot';
// Then write back drafts carried from the original host and clear `#og_carry`, before anything reads the address bar.
import './draftCarryBoot';
import { htmlCommunityAvailable } from './utils/htmlCommunityAvailable';
import { captureLandingAttribution } from '../../tracking/browser-attribution';
import { installTrackingContextFetch } from './utils/trackingContextFetch';
import { studioPathname } from './utils/publicBase';
import { parseLocalizedModelHubPath } from '../../shared/localized-model-hub';
import { parseLocalizedHtmlCommunityPath } from '../../shared/localized-html-community';
import { readInitialLocaleChoice } from './i18n/initialLocale';
import { ensureMessageIndex } from './i18n/messageIndex';
import { importLocaleChunk } from './i18n/importLocaleChunk';
import { RELOAD_GRACE_MS, afterLegacyHandoff, attemptChunkReload, bindVitePreloadErrorReload, isChunkLoadError, isStylesheetFailure, warmModule } from './utils/chunkLoadRecovery';
import { showStartupFailure } from './utils/startupFailure';
import { initialLandingPage } from './router/initialExplore';
import { loadExplorePage, loadSuperAgentPage } from './router/pageImports';

// Draft boot has consumed the fragment before the product library reads the scoped queue.
import './productCarryBoot';

captureLandingAttribution();
const uninstallTrackingContextFetch = installTrackingContextFetch();
import.meta.hot?.dispose(uninstallTrackingContextFetch);

let reloadInitiated: 'script' | 'stylesheet' | undefined;
const unbindPreloadErrorReload = bindVitePreloadErrorReload(window, undefined, kind => { reloadInitiated = kind; });
import.meta.hot?.dispose(unbindPreloadErrorReload);

// Discover the shell, selected dictionary and confirmed landing route together.
// Mount still waits for localization; the page uses its normal Suspense boundary.
// Before React and the runtime probe load, the server declares cloud mode in the shell.
const cloudShell = Boolean(globalThis.document?.head?.querySelector('meta[content="cloud-diskless"]'));
const initialHtmlRoute = htmlCommunityAvailable() ? parseLocalizedHtmlCommunityPath(studioPathname()) : null;
const locale = parseLocalizedModelHubPath(studioPathname())?.locale
  ?? (initialHtmlRoute?.explicitLocalePrefix ? initialHtmlRoute.locale : undefined)
  ?? readInitialLocaleChoice(cloudShell).locale;
const initialShell = typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('#root > .motion-loading');
// Start the selected lookup data alongside the shell and locale dictionary.
void warmModule(() => ensureMessageIndex(locale));
void import('./main').catch(error => {
  // Vite attempts a bounded reload for vite:preloadError, and a speculative
  // warm import defers that decision to the next task. Let it run first; if
  // the required main chunk still failed without triggering a reload (for
  // example a native dynamic import failure), attempt a single bounded chunk
  // reload before exposing manual recovery (OPEND-6657).
  setTimeout(() => afterLegacyHandoff(() => {
    const kind = isStylesheetFailure(error) ? 'stylesheet' : 'script';
    if (reloadInitiated === kind || (isChunkLoadError(error) && attemptChunkReload(undefined, undefined, kind))) {
      if (kind === 'stylesheet') return;
      // A beforeunload prompt can leave this same document alive.
      setTimeout(() => showStartupFailure(initialShell, locale), RELOAD_GRACE_MS);
      return;
    }
    showStartupFailure(initialShell, locale, undefined, kind === 'script');
    console.error('[Studio] Startup failed:', error);
  }), 0);
});
if (locale !== 'en') void importLocaleChunk(locale).catch(() => {});
const landing = initialLandingPage({ pathname: studioPathname(), search: location.search, hash: location.hash });
if (landing) void warmModule(landing === 'agent' ? loadSuperAgentPage : loadExplorePage);
