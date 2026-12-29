declare const __OPENTV_MOUNTED__: boolean;

let latchedHostChrome: boolean | null = null;

/**
 * Detects whether OpenTV was booted inside an external host split pane (e.g. DSH `?hostChrome=1`
 * or inside a host iframe where the host already provides its own chat sidebar).
 * Latches in memory so client-side React Router transitions preserve host-chrome layout.
 */
export function isHostChromeMode(): boolean {
  if (typeof __OPENTV_MOUNTED__ !== 'undefined' && __OPENTV_MOUNTED__) return false;
  if (latchedHostChrome !== null) return latchedHostChrome;
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('hostChrome') === '1') {
      latchedHostChrome = true;
      return true;
    }
    if (window.self !== window.top) {
      latchedHostChrome = true;
      return true;
    }
  } catch {
    // Cross-origin iframe access throws SecurityError -> still embedded in a host iframe
    latchedHostChrome = true;
    return true;
  }
  latchedHostChrome = false;
  return false;
}
