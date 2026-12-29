import { getHost, nativePermissions, type NativeCursorOverlayPayload } from '../../host';

// Dispatch an OS-level 2.5D cursor update when running on Desktop; returns true if handled natively.
export function sendDesktopCursorOverlay(
  x: number,
  y: number,
  label: string,
  mode: 'drive' | 'guide' | 'dry-run',
  opts?: { action?: 'move' | 'click' | 'guide'; rect?: { x: number; y: number; width: number; height: number }; autoHideMs?: number },
): boolean {
  const host = getHost();
  if (host.surface !== 'desktop' || !host.available(nativePermissions)) return false;
  const payload: NativeCursorOverlayPayload = {
    action: opts?.action ?? 'move',
    space: 'viewport',
    x: Math.round(x),
    y: Math.round(y),
    label,
    mode,
    ...(opts?.rect ? { rect: opts.rect } : {}),
    autoHideMs: opts?.autoHideMs ?? 2800,
  };
  void host
    .invoke(nativePermissions, 'cursorOverlay', payload as unknown as Record<string, unknown>)
    .catch(() => { /* fail-open: native cursor overlay is purely visual */ });
  return true;
}

export async function captureDesktopWindowDataUrl(): Promise<string | null> {
  const host = getHost();
  if (host.surface !== 'desktop' || !host.available(nativePermissions)) return null;
  const shot = await host
    .invoke<string | null>(nativePermissions, 'captureWindow')
    .catch(() => { /* fail-open: desktop window capture falls back to tab share */ return null; });
  return shot?.ok && typeof shot.data === 'string' && shot.data.startsWith('data:image/') ? shot.data : null;
}

// Bold Hyperframes Dart silhouette for browser-only fallback
// (Desktop builds render the full OS-level Dart + Agent kinetic overlay via desktop/src/cursorOverlay.ts).
export function OpenSkydiveCursorSvg() {
  return (
    <svg className="otv-vc-cursor-svg" viewBox="-26 -14 96 112" fill="none" aria-hidden="true">
      <g transform="scale(1.09 1)">
        <polygon
          points="-5,1 -14,82 -11,83 6,64 20,58 34,57 53,62 49,52 0,0"
          fill="#ffffff"
          stroke="#ffffff"
          strokeWidth="22"
          strokeLinejoin="round"
        />
        <polygon
          points="-5,1 -14,82 -11,83 6,64 20,58 34,57 53,62 49,52 0,0"
          fill="#0b0b0c"
          stroke="#0b0b0c"
          strokeWidth="3"
          strokeLinejoin="round"
        />
      </g>
    </svg>
  );
}
