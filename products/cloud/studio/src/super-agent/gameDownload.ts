import { gameFetch } from '../gameHostBoundary/api';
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

export async function triggerFetchDownload(
  url: string,
  fallbackFilename: string,
  init?: RequestInit,
): Promise<string> {
  const root = gamePortalRoot();
  const res = init ? await gameFetch(url, init) : await gameFetch(url);
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const payload = (await res.json()) as { error?: string };
      if (payload.error) message = payload.error;
    } catch {
      // Non-JSON error body; keep HTTP status.
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  const disposition = res.headers.get('content-disposition') ?? '';
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;\s]+)/i);
  const plainMatch = disposition.match(/filename="([^"]+)"/i);
  const filename = utf8Match?.[1]
    ? decodeURIComponent(utf8Match[1])
    : plainMatch?.[1] || fallbackFilename;
  if (!root.isConnected) throw new DOMException('Download cancelled', 'AbortError');
  const href = URL.createObjectURL(blob);
  try {
    downloadGameFile(href, filename, root);
  } finally {
    setTimeout(() => URL.revokeObjectURL(href), 1500);
  }
  return filename;
}
