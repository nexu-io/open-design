import { gamePortalRoot } from '../gameHostBoundary/chrome';

export function downloadGameFile(href: string, filename: string, root = gamePortalRoot()) {
  if (!root.isConnected) throw new DOMException('Download cancelled', 'AbortError');
  const link = root.ownerDocument.createElement('a');
  link.href = href;
  link.download = filename;
  link.rel = 'noopener';
  root.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
}

export function parseDispositionFilename(disposition: string): string | null {
  const utf8Match = /filename\*=UTF-8''([^;\s]+)/i.exec(disposition);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      // fail-open: malformed percent-encoding in Content-Disposition falls back to plain filename
    }
  }
  const plainMatch = /filename=(?:"([^"]+)"|([^";\s]+))/i.exec(disposition);
  return plainMatch?.[1] ?? plainMatch?.[2] ?? null;
}
