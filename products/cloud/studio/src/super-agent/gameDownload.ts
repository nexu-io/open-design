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
