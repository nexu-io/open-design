export const HTML_PASTE_PREVIEW_PATH = '/api/html-community-paste-preview.html';
export const HTML_PASTE_PREVIEW_BYTES = 8 * 1024 * 1024;

// Cookies are hostname scoped, even across ports. Only use an exact, secure origin.
export function pastePreviewOrigin(raw: string | undefined, studioOrigin: string): string | null {
  if (!raw || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  return url.origin === raw && url.protocol === 'https:' && !url.hostname.includes('*')
    && url.hostname !== new URL(studioOrigin).hostname ? raw : null;
}
