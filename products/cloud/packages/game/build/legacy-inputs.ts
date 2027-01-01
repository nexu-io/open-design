import { workspaceInputs } from "./workspace-inputs.ts";
import { resolve } from "node:path";
import { normalizePath } from "vite";

const legacyStudio = /(?:^|\/)studio\/src\/(?:(?:design|i18n|player|render|router|legacy-host|legacy-shell|gameHostBoundary)\/|motion\/(?!game\/)|(?:App|index|main|playerEntry|startStudio)\.[jt]sx?$)/;
const legacyHostUtility = /(?:^|\/)studio\/src\/utils\/(?:cloudRuntime|platformHost|legacyDesktopHost|localConnectBridge|workspaceLink|workspaceHistory|studioApiFetch|studioUiPreferences)\.[jt]sx?$/;
const legacyHostComponent = /(?:^|\/)studio\/src\/components\/(?:webPublishClient|EditorShell)\.[jt]sx?$/;
const legacyShellModule = /(?:^|\/)studio\/src\/.*\/(?:externalConflictStorage|googleOneTap|popupAuth|campaign[^/]*|[^/]*launchModal[^/]*)\.[\w.]+$/i;
const editorKernel = /(?:^|\/)(?:packages\/edit-core\/|(?:editor-runtime|editor-server|kernel-dispatcher)\.ts$|node_modules\/@hyperframes\/(?:core|studio-server)\/)/;

// Only the reviewed helpers and event builders can cross this boundary.
// Their imports, including the reporting transport, still pass through the gate.
const sharedLeaves = new Set([
  "requestTimeout", "assetUploadError", "balanceFormat", "pageTracking", "exploreTracking", "yearEndTracking", "yearEndFlagships", "useTemplateImpressions", "teamInvite", "generationOwner",
].map((name) => normalizePath(resolve(import.meta.dirname, "../../../studio/src/motion", name + ".ts"))));

sharedLeaves.add(normalizePath(resolve(import.meta.dirname, "../../../studio/src/i18n/assetUploadMessages.ts")));

export function isLegacyInput(file: string) {
  return (
    (legacyStudio.test(file) && !sharedLeaves.has(file) && !workspaceInputs.has(file)) ||
    legacyHostUtility.test(file) ||
    legacyHostComponent.test(file) ||
    legacyShellModule.test(file) ||
    editorKernel.test(file) ||
    file.endsWith("/shared/auth-popup.ts")
  );
}
