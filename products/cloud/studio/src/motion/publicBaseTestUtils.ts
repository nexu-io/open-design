import { onTestFinished } from 'vitest';
import { renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';

export const authPrefixes = ['', '/studio', '/studio/_api/game'];

export function mountAuthPrefix(authPrefix: string) {
  if (!authPrefix) return;
  document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta({
    origin: window.location.origin,
    pagePrefix: '/studio',
    apiPrefix: authPrefix === '/studio' ? '/studio' : '/studio/_api/site',
    authPrefix,
    assetPrefix: '/studio-assets/game/build',
  }));
  resetPublicBaseCache();
  onTestFinished(() => {
    document.querySelector('meta[name="od-public-base"]')?.remove();
    resetPublicBaseCache();
  });
}
