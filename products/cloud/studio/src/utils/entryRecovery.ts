import { readInitialLocaleChoice } from '../i18n/initialLocale';
import { attemptChunkReload, RELOAD_GRACE_MS } from './chunkLoadRecovery';
import { showStartupFailure } from './startupFailure';

// The parser-inserted module reports a failed static dependency on its own
// script element. Bind before deferred modules run, only to Vite's Studio entry.
export function bindEntryRecovery() {
  const entry = document.querySelector<HTMLScriptElement>(
    'script[type="module"][src*="/editor-assets/index-"][src$=".js"], script[type="module"][src="/src/startStudio.ts"]',
  );
  const shell = document.querySelector<HTMLElement>('#root > .motion-loading');
  if (!entry || !shell) return;

  const failed = () => {
    const showRetry = () => {
      const cloud = !!document.head.querySelector('meta[content="cloud-diskless"]');
      showStartupFailure(shell, readInitialLocaleChoice(cloud).locale);
    };
    if (attemptChunkReload()) setTimeout(showRetry, RELOAD_GRACE_MS);
    else showRetry();
  };
  entry.addEventListener('error', failed, { once: true });
  entry.addEventListener('load', () => entry.removeEventListener('error', failed), { once: true });
}
