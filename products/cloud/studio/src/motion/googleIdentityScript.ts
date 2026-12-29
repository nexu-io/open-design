import type { GoogleAccountsIdApi } from './googleIdentityTypes';

export const GOOGLE_GIS_SCRIPT_URL = 'https://accounts.google.com/gsi/client' as const;
export const GOOGLE_GIS_LOAD_TIMEOUT_MS = 5000;

export function loadGoogleGisScript(timeoutMs = GOOGLE_GIS_LOAD_TIMEOUT_MS, signal?: AbortSignal): Promise<GoogleAccountsIdApi> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('script_load_failed'));
  }
  const existingApi = window.google?.accounts?.id;
  if (existingApi) {
    return Promise.resolve(existingApi);
  }

  return new Promise<GoogleAccountsIdApi>((resolve, reject) => {
    let settled = false;
    let scriptEl = document.querySelector<HTMLScriptElement>(
      `script[src="${GOOGLE_GIS_SCRIPT_URL}"]`,
    );

    const cleanup = () => {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', fail);
      scriptEl?.removeEventListener('load', onLoad);
      scriptEl?.removeEventListener('error', onError);
    };

    const fail = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('script_load_failed'));
    };

    const onLoad = () => {
      if (settled) return;
      const api = window.google?.accounts?.id;
      if (!api) {
        fail();
        return;
      }
      settled = true;
      cleanup();
      resolve(api);
    };

    const onError = () => {
      fail();
    };

    const timer = window.setTimeout(fail, timeoutMs);
    signal?.addEventListener('abort', fail, { once: true });

    if (!scriptEl) {
      scriptEl = document.createElement('script');
      scriptEl.src = GOOGLE_GIS_SCRIPT_URL;
      scriptEl.async = true;
      scriptEl.defer = true;
      scriptEl.addEventListener('load', onLoad);
      scriptEl.addEventListener('error', onError);
      document.head.appendChild(scriptEl);
    } else {
      scriptEl.addEventListener('load', onLoad);
      scriptEl.addEventListener('error', onError);
      if (window.google?.accounts?.id) {
        onLoad();
      }
    }
  });
}
