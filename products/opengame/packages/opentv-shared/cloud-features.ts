// Opt in only from the cloud entry point. Unknown capabilities stay disabled.
export const cloudFeatures = Object.freeze({
  AdaptStudio: true,
  Sculta3D: false,
  CanvasDirector: false,
  InteractiveStudio: true,
  RemoteMcp: false,
  SingleMainShell: true,
  MultiCanvas: false,
  YtDlpScrape: false,
  LocalH3: false,
  LocalFileSystem: false,
  LocalMcp: false,
  DesktopUpdates: false,
  LocalAgents: false,
});
