// Desktop-only APIs belong to the shell. The mounted browser has no local file bridge.
export function isDesktopApp(): false {
  return false;
}

export function getDesktopBridge(): undefined {
  return undefined;
}

export async function openExternalUrl(url: string): Promise<void> {
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}
