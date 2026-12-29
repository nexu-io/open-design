import type { ErrorEvent } from '@sentry/react';

// Limit both Lens observers before they construct errors for decorative assets.
export const PAGE_BUNDLE = /^(?:https?:\/\/[^/?#]+)?\/editor-assets\/[^/?#]+\.(?:m?js|css)(?:[?#]|$)/;
const MAX_FAILURES_PER_PAGE = 3;

function bundleUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || typeof window === 'undefined') return;
  try {
    const url = new URL(raw, window.location.href);
    if (url.origin === window.location.origin && PAGE_BUNDLE.test(url.pathname)) {
      return url.origin + url.pathname;
    }
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
  }
}

/** Snapshot the shell and initial route before lazy navigation inserts more preload links. */
export function createPageBundleFilter() {
  const initial = new Set<string>();
  const seen = new Set<string>();
  if (typeof document !== 'undefined') {
    const selector = 'script[src], link[rel~="modulepreload"], link[rel~="stylesheet"], link[rel~="preload"][as="style"]';
    document.querySelectorAll(selector).forEach(node => {
      const url = bundleUrl(node.getAttribute('src') ?? node.getAttribute('href'));
      if (url) initial.add(url);
    });
  }

  return (event: ErrorEvent): boolean => {
    const failure = event.exception?.values?.find(value => value.type === 'ResourceLoadError');
    if (!failure && event.tags?.error_source !== 'resource_load') return true;
    const url = bundleUrl(event.extra?.url);
    if (!url || !initial.has(url) || seen.has(url) || seen.size >= MAX_FAILURES_PER_PAGE) return false;
    const tag = event.tags?.resource_tag;
    // Vite can report the same module through a preload link and a script.
    if (tag !== 'link' && !(tag === 'script' && !url.endsWith('.css'))) return false;

    seen.add(url);
    event.extra = { ...event.extra, url };
    event.tags = { ...event.tags, resource_url: url };
    event.fingerprint = ['studio-bundle', url];
    // The project ignores generic ResourceLoadError events. Keep verified boot failures visible.
    if (failure) failure.type = 'StudioBundleLoadError';
    return true;
  };
}
