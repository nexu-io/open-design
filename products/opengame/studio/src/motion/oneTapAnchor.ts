import { authCaptureAttributes, canShowAuthForm } from '../../../packages/observability/auth-privacy';

export const ONETAP_ANCHOR_ID = 'od-onetap-anchor' as const;
export const ONETAP_DESKTOP_MIN_WIDTH = 768;
const ONETAP_ANCHOR_TOP_WITH_BANNER_PX = 112;
const ONETAP_ANCHOR_TOP_WITHOUT_BANNER_PX = 64;

export function removeOneTapAnchor(): void {
  if (typeof document === 'undefined') return;
  const existing = document.getElementById(ONETAP_ANCHOR_ID);
  if (existing) {
    existing.remove();
  }
}

export function syncOneTapAnchorPosition(bfBannerVisible: boolean): HTMLElement | null {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  if (window.innerWidth < ONETAP_DESKTOP_MIN_WIDTH) {
    removeOneTapAnchor();
    return null;
  }

  let anchor = document.getElementById(ONETAP_ANCHOR_ID);
  if (!anchor) {
    anchor = document.createElement('div');
    anchor.id = ONETAP_ANCHOR_ID;
  }
  if (canShowAuthForm(document)) anchor.setAttribute('data-clarity-mask', authCaptureAttributes['data-clarity-mask']);
  if (!anchor.isConnected) document.body.appendChild(anchor);
  const topPx = bfBannerVisible
    ? ONETAP_ANCHOR_TOP_WITH_BANNER_PX
    : ONETAP_ANCHOR_TOP_WITHOUT_BANNER_PX;
  anchor.style.position = 'fixed';
  anchor.style.right = '16px';
  anchor.style.top = `${topPx}px`;
  anchor.style.zIndex = '900';
  return anchor;
}
