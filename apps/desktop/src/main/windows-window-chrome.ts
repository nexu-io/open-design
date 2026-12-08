import { WINDOW_CHROME_INTERACTION_CSS } from './window-chrome-interaction.js';

// Match Windows' app-wash.css opaque ground (50% --bg-panel + 50%
// --bg-subtle), --text-strong tokens and 44px workspace
// tab strip. Keep Electron's real caption buttons (including Windows snap
// layouts, maximize/restore state and accessibility), not JS lookalikes.
export function windowsTitleBarOverlay(dark: boolean) {
  return {
    color: dark ? '#3f3f3f' : '#f4f4f4',
    symbolColor: dark ? '#fafafa' : '#202020',
    height: 44,
  };
}

// Chromium supplies the actual caption-button bounds in CSS pixels, including
// maximized windows and DPI scaling. Don't guess the width from button counts.
export const WINDOWS_WINDOW_CHROME_CSS = `
  html:not(.is-window-fullscreen) .workspace-shell {
    --workspace-tabs-chrome-height: max(44px, env(titlebar-area-height, 44px)) !important;
    grid-template-rows: var(--workspace-tabs-chrome-height) minmax(0, 1fr) !important;
  }
  html:not(.is-window-fullscreen) .workspace-shell .workspace-tabs-chrome.app-chrome-header {
    --workspace-tabs-chrome-height: max(44px, env(titlebar-area-height, 44px)) !important;
    height: var(--workspace-tabs-chrome-height) !important;
    min-height: var(--workspace-tabs-chrome-height) !important;
    /* Paint the same solid neutral as native, even if the web wash is
       disabled by reduced transparency. Keep the system button surface
       opaque, rather than relying on Windows transparent caption painting. */
    background: color-mix(in srgb, var(--bg-panel) 50%, var(--bg-subtle)) !important;
    padding-right: calc(8px + 100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw)) !important;
  }
  ${WINDOW_CHROME_INTERACTION_CSS}
`;
