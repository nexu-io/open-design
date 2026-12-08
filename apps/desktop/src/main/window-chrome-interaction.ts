// Both macOS hiddenInset and Windows titleBarOverlay make app-region drag
// hit-testing active: opt actual chrome controls and overlays back into input.
export const WINDOW_CHROME_INTERACTION_CSS = `
  .app-chrome-header button,
  .app-chrome-header a,
  .app-chrome-header [role="button"],
  .app-chrome-header [contenteditable],
  .app-chrome-actions,
  .app-chrome-actions *,
  .avatar-popover,
  .avatar-popover *,
  .inline-switcher__popover,
  .inline-switcher__popover *,
  .workspace-tabs-popover,
  .workspace-tabs-popover * {
    -webkit-app-region: no-drag;
  }
  .app-chrome-drag {
    -webkit-app-region: drag;
  }
  .modal-backdrop,
  .modal-backdrop *,
  .modal,
  .modal *,
  .new-project-modal-backdrop,
  .new-project-modal-backdrop *,
  .automation-modal-backdrop,
  .automation-modal-backdrop *,
  .use-everywhere-modal-backdrop,
  .use-everywhere-modal-backdrop *,
  .plugin-details-modal-backdrop,
  .plugin-details-modal-backdrop *,
  .plugins-import-modal__backdrop,
  .plugins-import-modal__backdrop *,
  .ds-modal-backdrop,
  .ds-modal-backdrop *,
  .ds-modal,
  .ds-modal *,
  .prompt-template-modal-backdrop,
  .prompt-template-modal-backdrop *,
  .prompt-template-modal,
  .prompt-template-modal *,
  .prompt-template-lightbox-backdrop,
  .prompt-template-lightbox-backdrop *,
  .project-instructions-modal-backdrop,
  .project-instructions-modal-backdrop *,
  .home-hero-confirm__backdrop,
  .home-hero-confirm__backdrop *,
  .project-ds-picker-fullscreen,
  .project-ds-picker-fullscreen *,
  .staged-preview-modal,
  .staged-preview-modal *,
  .qs-overlay,
  .qs-overlay * {
    -webkit-app-region: no-drag;
  }
`;
