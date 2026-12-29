import { GAME_CDN_ORIGINS, gameScriptAndStylePolicy } from '../../shared/game-preview-policy.ts';
import { normalizeStrictHttpsCspOrigin } from './studio-csp.ts';

/** Both environment configuration and direct service callers must supply exact HTTPS origins. */
export function normalizeTemplateFrameAncestors(values: readonly string[]): string[] {
  const origins = new Set<string>();
  for (const item of values) {
    const value = item.trim();
    const origin = normalizeStrictHttpsCspOrigin(value);
    const url = origin && new URL(origin);
    if (!url || value.endsWith('/') || value.endsWith(':') || url.port === '0' || /^\.+$/.test(url.hostname)) {
      throw new Error('INVALID_CONFIG: GAME_PUBLIC_TEMPLATE_EXTRA_FRAME_ANCESTORS requires exact HTTPS origins without paths or wildcards');
    }
    origins.add(url.origin);
  }
  return [...origins];
}

export function buildGamePlayCsp(options: {
  gameId: string;
  isEntry: boolean;
  isolatedPreview: boolean;
  playOrigin: string;
  frameAncestors: string;
}): string {
  const { gameId, isEntry, isolatedPreview, playOrigin, frameAncestors } = options;
  const encodedId = encodeURIComponent(gameId);
  // Only configured origins may supply CSP sources, never forwarded request headers.
  const playOrigins = `${playOrigin}/api/games/${encodedId}/play/ ${playOrigin}/motion-api/games/${encodedId}/play/ ${playOrigin}/cloud-api/games/${encodedId}/play/`;
  const sandbox = isolatedPreview ? ' allow-same-origin' : '';
  return [
    `sandbox allow-scripts allow-forms allow-pointer-lock allow-popups allow-modals${sandbox}`,
    `default-src 'self' data: blob: ${playOrigins}`,
    `connect-src 'self' blob: data: ${playOrigins} ${GAME_CDN_ORIGINS}`,
    gameScriptAndStylePolicy(playOrigins, isEntry),
    `img-src 'self' data: blob: ${playOrigins}`,
    `media-src 'self' data: blob: ${playOrigins}`,
    `font-src 'self' data: blob: ${playOrigins}`,
    `form-action 'none'`,
    `worker-src 'none'`,
    `object-src 'none'`,
    `base-uri 'none'`,
    `frame-ancestors ${frameAncestors}`,
  ].join('; ');
}
