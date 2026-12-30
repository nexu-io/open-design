import { isDesktopApp } from './platformHost';

// The 1.0 shell leaves Electron's UA intact but exposes no OpenMotion bridge.
// Use this hint only for download delivery, never to infer native capabilities.
export function shouldStreamCloudExport(): boolean {
  return isDesktopApp() || (typeof navigator !== 'undefined' && /\bElectron\/\d/.test(navigator.userAgent));
}
