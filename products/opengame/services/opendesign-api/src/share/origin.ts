import { CloudError } from '../contracts/errors.js';
import { previewGuard } from '../preview-guard.js';

export interface ShareOrigins {
  previewPublicOrigin?: string | undefined;
  sharePublicOrigin?: string | undefined;
  appPublicOrigin?: string | undefined;
}

function parseOrigin(raw: string | undefined): string | null {
  if (!raw || !/^https?:\/\/[^/?#@\\\s]+\/?$/i.test(raw)) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

export function resolvePublicShareOrigin({
  previewPublicOrigin = process.env.PREVIEW_PUBLIC_ORIGIN,
  appPublicOrigin = process.env.APP_PUBLIC_ORIGIN,
}: ShareOrigins = {}): string {
  const unavailable = new CloudError('SERVICE_UNAVAILABLE', 'Dedicated cookie-free PREVIEW_PUBLIC_ORIGIN is required');
  const parsed = parseOrigin(previewPublicOrigin);
  if (!parsed) throw unavailable;
  try {
    const matches = previewGuard(parsed);
    if (appPublicOrigin && matches(new URL(appPublicOrigin).host)) throw unavailable;
    return parsed;
  } catch {
    throw unavailable;
  }
}

/**
 * Optional dedicated third origin for the 1:1 interactive share shell (e.g.
 * `https://open-design.app`). When configured, it must be strictly distinct
 * from both `APP_PUBLIC_ORIGIN` (console/studio) and `PREVIEW_PUBLIC_ORIGIN`
 * (cookie-free untrusted artifact host) to maintain three-origin isolation.
 *
 * Returns `null` when unset so existing preview-only deployments keep working
 * without requiring new DNS before cutover.
 */
export function resolveShareShellOrigin({
  sharePublicOrigin = process.env.SHARE_PUBLIC_ORIGIN,
  previewPublicOrigin = process.env.PREVIEW_PUBLIC_ORIGIN,
  appPublicOrigin = process.env.APP_PUBLIC_ORIGIN,
}: ShareOrigins = {}): string | null {
  const trimmed = sharePublicOrigin?.trim();
  if (!trimmed) return null;
  const unavailable = new CloudError(
    'SERVICE_UNAVAILABLE',
    'Dedicated SHARE_PUBLIC_ORIGIN must be distinct from APP_PUBLIC_ORIGIN and PREVIEW_PUBLIC_ORIGIN',
  );
  const parsed = parseOrigin(trimmed);
  if (!parsed) throw unavailable;
  const matchesShell = previewGuard(parsed);
  if (appPublicOrigin) {
    const parsedApp = parseOrigin(appPublicOrigin);
    if (!parsedApp || matchesShell(new URL(parsedApp).host)) throw unavailable;
  }
  if (previewPublicOrigin) {
    const parsedPreview = parseOrigin(previewPublicOrigin);
    if (!parsedPreview || matchesShell(new URL(parsedPreview).host)) throw unavailable;
  }
  return parsed;
}

/**
 * Canonical origin embedded in published share URLs returned to editors.
 * Prefers the dedicated `SHARE_PUBLIC_ORIGIN` interactive shell when configured,
 * falling back to `PREVIEW_PUBLIC_ORIGIN` for legacy preview-only deployments.
 */
export function resolveShareLinkOrigin(origins: ShareOrigins = {}): string {
  return resolveShareShellOrigin(origins) ?? resolvePublicShareOrigin(origins);
}
