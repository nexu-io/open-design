// Match the renderer's --bg / --text-strong tokens and 44px workspace
// tab strip. Keep Electron's real caption buttons (including Windows snap
// layouts, maximize/restore state and accessibility), not JS lookalikes.
export function windowsTitleBarOverlay(dark: boolean) {
  return {
    color: dark ? '#202020' : '#ffffff',
    symbolColor: dark ? '#fafafa' : '#202020',
    height: 44,
  };
}

// Chromium supplies the actual caption-button bounds in CSS pixels, including
// maximized windows and DPI scaling. Don't guess the width from button counts.
export const WINDOWS_WINDOW_CHROME_CSS = `
  html:not(.is-window-fullscreen) .workspace-shell .workspace-tabs-chrome.app-chrome-header {
    padding-right: calc(8px + 100vw - env(titlebar-area-x, 0px) - env(titlebar-area-width, 100vw)) !important;
  }
`;
