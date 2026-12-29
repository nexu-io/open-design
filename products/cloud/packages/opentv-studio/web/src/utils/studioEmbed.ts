const EMBED_STORAGE_KEY = 'opentv.studio.embed';
const EMBED_PANE_STORAGE_KEY = 'opentv.studio.embed.pane';

let cachedStudioEmbed: boolean | null = null;
let cachedStudioPaneEmbed: boolean | null = null;

function isPaneQueryValue(value: string | null): boolean {
  return value === '1' || value === 'artifact';
}

export function isStudioEmbed(): boolean {
  if (cachedStudioEmbed !== null) return cachedStudioEmbed;
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('embed') === 'studio') {
      window.sessionStorage?.setItem(EMBED_STORAGE_KEY, '1');
      cachedStudioEmbed = true;
      return true;
    }
    if (window.self !== window.top && window.sessionStorage?.getItem(EMBED_STORAGE_KEY) === '1') {
      cachedStudioEmbed = true;
      return true;
    }
  } catch {
    // fail-open: restricted storage falls back to non-pane embed detection
  }
  cachedStudioEmbed = false;
  return false;
}

/**
 * True when running inside SuperAgent's right-hand TV Canvas companion pane
 * (`embed=studio&pane=1`), rather than the standalone TV Studio hub iframe.
 */
export function isStudioPaneEmbed(): boolean {
  if (cachedStudioPaneEmbed !== null) return cachedStudioPaneEmbed;
  if (!isStudioEmbed() || typeof window === 'undefined') {
    cachedStudioPaneEmbed = false;
    return false;
  }
  try {
    const params = new URLSearchParams(window.location.search);
    if (isPaneQueryValue(params.get('pane'))) {
      window.sessionStorage?.setItem(EMBED_PANE_STORAGE_KEY, '1');
      cachedStudioPaneEmbed = true;
      return true;
    }
    if (params.has('embed') && !isPaneQueryValue(params.get('pane'))) {
      window.sessionStorage?.removeItem(EMBED_PANE_STORAGE_KEY);
      cachedStudioPaneEmbed = false;
      return false;
    }
    if (window.self !== window.top && window.sessionStorage?.getItem(EMBED_PANE_STORAGE_KEY) === '1') {
      cachedStudioPaneEmbed = true;
      return true;
    }
  } catch {
    // fail-open: restricted storage falls back to non-pane embed detection
  }
  cachedStudioPaneEmbed = false;
  return false;
}

export const isArtifactPaneEmbed = isStudioPaneEmbed;

export function resetStudioEmbedCache(): void {
  cachedStudioEmbed = null;
  cachedStudioPaneEmbed = null;
}
