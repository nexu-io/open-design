/**
 * @module host
 *
 * Public barrel for `@open-design/host` — the OpenDesign renderer host-bridge
 * protocol. Re-exports the exact prior flat surface from the cohesive sibling
 * modules: the wire protocol (constants + types), bridge detection/validation,
 * adapter-result normalizers, and the renderer-facing action wrappers. This
 * file contains no logic.
 */

// --- protocol: constant registries + wire types ---
export {
  OPEN_DESIGN_HOST_GLOBAL,
  OPEN_DESIGN_HOST_VERSION,
  OPEN_DESIGN_HOST_DEEPLINK_OPEN_EVENT,
  OPEN_DESIGN_HOST_APPEARANCE_THEMES,
  OPEN_DESIGN_HOST_CLIENT_TYPES,
  OPEN_DESIGN_HOST_UPDATER_ACTIONS,
  OPEN_DESIGN_HOST_UPDATER_STATES,
} from "./protocol.js";
export type {
  OpenDesignHostClientType,
  OpenDesignHostClient,
  OpenDesignHostDeeplinkTarget,
  OpenDesignHostFailure,
  OpenDesignHostActionResult,
  OpenDesignHostDownloadResult,
  OpenDesignHostWorkspaceContext,
  OpenDesignHostProjectImportInit,
  OpenDesignHostProjectImportSuccess,
  OpenDesignHostProjectImportResult,
  OpenDesignHostProjectReplaceWorkingDirSuccess,
  OpenDesignHostProjectReplaceWorkingDirResult,
  OpenDesignHostPickWorkingDirSuccess,
  OpenDesignHostPickWorkingDirResult,
  OpenDesignHostPdfPrintOptions,
  OpenDesignHostCaptureClip,
  OpenDesignHostCaptureOptions,
  OpenDesignHostCaptureSuccess,
  OpenDesignHostCaptureResult,
  OpenDesignHostPreviewNavigationFailure,
  OpenDesignHostPreviewNavigationFailureListener,
  OpenDesignHostAppearanceTheme,
  OpenDesignHostDisplayRefresh,
  OpenDesignHostBrowserClearDataOptions,
  OpenDesignHostUpdaterAction,
  OpenDesignHostUpdaterState,
  OpenDesignHostUpdaterMode,
  OpenDesignHostUpdaterChannel,
  OpenDesignHostUpdaterActionOptions,
  OpenDesignHostUpdaterCapabilitySet,
  OpenDesignHostUpdaterPathSnapshot,
  OpenDesignHostUpdaterChecksumSnapshot,
  OpenDesignHostUpdaterArtifactSnapshot,
  OpenDesignHostUpdaterProgressSnapshot,
  OpenDesignHostUpdaterErrorSnapshot,
  OpenDesignHostUpdaterInstallResult,
  OpenDesignHostUpdaterReleaseSnapshot,
  OpenDesignHostUpdaterIncomingSnapshot,
  OpenDesignHostUpdaterCacheLifecycleTrigger,
  OpenDesignHostUpdaterReleaseLifecycleState,
  OpenDesignHostUpdaterCacheLifecycleSummary,
  OpenDesignHostUpdaterCacheSnapshot,
  OpenDesignHostUpdaterReinstallReason,
  OpenDesignHostUpdaterReinstallSnapshot,
  OpenDesignHostUpdaterStatusSnapshot,
  OpenDesignHostUpdaterResult,
  OpenDesignHostUpdaterStatusListener,
  OpenDesignHostUpdaterMenuLabels,
  OpenDesignHostUpdaterOpenDialogRequest,
  OpenDesignHostUpdaterOpenDialogListener,
  OpenDesignHostBridge,
  OpenDesignHostGlobalScope,
} from "./protocol.js";

// --- detection: locate + validate the injected bridge ---
export {
  isOpenDesignHostBridge,
  getOpenDesignHost,
  isOpenDesignHostAvailable,
  detectOpenDesignHostClientType,
} from "./detection.js";

// --- normalize: adapter result -> renderer contract ---
export {
  normalizeOpenDesignHostProjectImportResult,
  normalizeOpenDesignHostProjectReplaceWorkingDirResult,
  normalizeOpenDesignHostPickWorkingDirResult,
} from "./normalize.js";

// --- actions: renderer-facing host action wrappers ---
export {
  openHostExternalUrl,
  openHostProjectPath,
  clearHostBrowserData,
  captureHostPage,
  pickAndImportHostProject,
  pickAndReplaceHostProjectWorkingDir,
  pickHostWorkingDir,
  HOST_PICK_WORKING_DIR_UNSUPPORTED_REASON,
  isHostPickWorkingDirUnsupported,
  printHostPdf,
  subscribeHostDownloads,
  setHostPetVisible,
  showHostWindow,
  getHostUpdaterStatus,
  checkHostUpdater,
  clearHostUpdaterCache,
  downloadHostUpdater,
  installHostUpdater,
  quitHostAfterUpdaterInstallerOpen,
  getLatestHostPreviewNavigationFailure,
  subscribeHostUpdater,
  subscribeHostUpdaterOpenDialog,
  subscribeHostPreviewNavigationFailure,
  setHostUpdaterMenuLabels,
} from "./actions.js";
