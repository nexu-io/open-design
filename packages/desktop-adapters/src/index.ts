export { studioProfiles, studioPartition, startupRepair } from "./storage/studio-profiles.js";
export { createDownloadPart, openDownloadPart, publishDownload, removePart, type DownloadPart } from "./transfer/download-part.js";
export { AsyncSecretStore } from "./os-security/safe-storage.js";
export type {
  DecryptedSecretResult,
  Electron46AsyncSafeStorage,
  SecretTupleBinding,
} from "./os-security/safe-storage.js";

export {
  issueScopedFileHandle,
  readPinnedHandleBytes,
  resolveSafeFilePath,
} from "./os-security/handle-guard.js";
export type { IssueHandleRequest, ScopedHandleRecord } from "./os-security/handle-guard.js";

export {
  activationRequest,
  buildWindowsProtocolCommand,
  parseExternalDeepLink,
  sanitizeProcessArgv,
} from "./os-security/protocol-guard.js";
export type {
  ExternalDeepLinkResult,
  ParsedExternalDeepLink,
  RejectedExternalDeepLink,
  SanitizedArgvResult,
} from "./os-security/protocol-guard.js";

export { fireAndLog, redactError, redactSensitiveText, truncateRedacted } from "./redaction/redact.js";

export { type DesktopOptions, desktopOptions, usableDownloadFolder } from "./storage/desktop-options.js";
export { SafeJsonFile, JsonStorageError } from "./storage/safe-json-file.js";
export type { SafeJsonFileOptions, VersionedJsonEnvelope } from "./storage/safe-json-file.js";

export {
  deriveAccountKey,
  initializeDesktopDataLayout,
  resolveAccountDbPath,
} from "./storage/data-layout.js";
export type { DataLayoutManifest, DesktopStoragePaths } from "./storage/data-layout.js";

export {
  HardenedSqliteStore,
  IncompatibleSqliteSchemaError,
  SqliteRecoveryRequiredError,
} from "./storage/sqlite-store.js";
export type {
  PersistedDraftRecord,
  SqliteOpenOptions,
  SqliteOpenReport,
} from "./storage/sqlite-store.js";

export { executeStorageEffects } from "./storage/effect-executor.js";
export type { EffectExecutionRecord } from "./storage/effect-executor.js";

export { preparePinnedTransfer } from "./transfer/index.js";
export type { TransferPlan } from "./transfer/index.js";
export {
  fetchHttpText,
  httpsGetWithCustomCa,
  parsePacProxyDirective,
} from "./transfer/network-proxy.js";
export type { HttpsGetResult, PacProxyRoute } from "./transfer/network-proxy.js";

export { handOffUpdate, readUpdateAttempt, saveRecovery, UpdateInstallFailure } from "./updater/recovery.js";
export { resolveEffectiveUpdateArch, checkUpdateLocation, prepareUpdate, selectUpdateTarget } from "./updater/index.js";
export type { EffectiveUpdateArchResult } from "./updater/index.js";

export { loadLegacyHandoffContract } from "./legacy/index.js";
export type { LegacyHandoffContractSummary } from "./legacy/index.js";

export {
  openLegacy027,
  verifyOffline,
  writeOfflinePackageAtomic,
} from "./legacy/offline.js";
export type { LegacyView, OfflinePackage } from "./legacy/offline.js";

export { LegacyAdapterError } from "./storage/legacy-catalog.js";
export type {
  LegacyErrorCode,
  LegacyProject,
  SkippedLegacyProject,
  SkippedLegacyReason,
} from "./storage/legacy-catalog.js";

export { TelemetryGate } from "./telemetry/index.js";
export { exportDiagnosticBundle } from "./telemetry/diagnostics.js";
export type { ExportDiagnosticBundleOptions } from "./telemetry/diagnostics.js";
export { UpdateFailure, updateFailureKind } from "./updater/failure.js";
export { checkUpdateManifest, assetRedirect, MissingUpdateError, cleanUpdateStaging, checkReleaseTime, isUpdateVersion, stageUpdate, updateFeedUrl } from "./updater/feed.js";
export type { UpdateReader, UpdateRelease, UpdateSource, UpdateTarget } from "./updater/feed.js";
export * from "./updater/feed-v2.js";
export * from "./updater/client-v2.js";
export { locateUpdateBackup, prepareMacUpdate, UpdateLocationError } from "./updater/mac.js";
export { installBudgetMs, requireTime as requireUpdateTime, UpdateExpiredError } from "./updater/expiry.js";
export { prepareWindowsUpdate } from "./updater/windows.js";
export type { HealthReports } from "./telemetry/reporting.js";

export { endpoint, findAgent, invocation, runAgent } from "./os-security/agent-cli.js";
export type { Agent, Command, Program } from "./os-security/agent-cli.js";
export { backupPath, prepareAgentDirectory } from "./storage/agent-config.js";
export { changeAgent, drainAgentChanges, hasAgentChanges, inspect, stopAgentCleanup, type Action } from "./storage/agent-change.js";
export { agentPaths, checkBackups, recoveryWarning } from "./storage/agent-recovery.js";
export { mediaObservation, mediaOutcome } from "./os-security/media-outcome.js";

export { applyProxyEnv, mergeLoopbackNoProxy, readLocalAgentEnv, LEGACY_ENV_KEY_NAMES } from "./os-security/local-agent-env.js";
export type { LocalAgentEnvSnapshot } from "./os-security/local-agent-env.js";
export { buildSecretBinding, createElectronLocalAgentVault, LocalAgentSecretVault, maskSecret } from "./os-security/secret-vault.js";
export type { SealedSecretValue, SecretVaultKind, UnsealedSecretValue } from "./os-security/secret-vault.js";

export { LocalAgentStore } from "./storage/local-agent-store.js";
export type {
  LocalAgentSettingsRow,
  StoredByokMediaRow,
  StoredByokTextRow,
  StoredOAuthTokenRow,
} from "./storage/local-agent-store.js";
export {
  defaultLegacyDataDirs,
  parseLegacyImportPayload,
  readEnvMediaKey,
  scanLegacyConfigs,
} from "./storage/legacy-config-reader.js";
export type {
  LegacyImportedMediaCredential,
  LegacyImportedTextCredential,
  LegacyScanFullResult,
} from "./storage/legacy-config-reader.js";

export {
  BYOK_MEDIA_PRESET_MAP,
  BYOK_MEDIA_PROVIDER_PRESETS,
  BYOK_TEXT_PRESET_MAP,
  BYOK_TEXT_PROVIDER_PRESETS,
  getMediaPreset,
} from "./local-agent/presets.js";
export type { ByokMediaProviderPreset, ByokTextProviderPreset } from "./local-agent/presets.js";
export {
  generateByokMedia,
  testByokMediaConnection,
  testByokTextConnection,
} from "./local-agent/byok-media.js";
export type { ByokMediaGenerateRequest, ByokMediaGenerateResult } from "./local-agent/byok-media.js";
export type { HttpTransportFetch } from "./local-agent/http-client.js";
export { CloudMcpOAuthClient } from "./local-agent/oauth-mcp.js";
export type { CloudMcpAuthorizeRequest, CloudMcpOAuthClientOptions, OAuthMetadata } from "./local-agent/oauth-mcp.js";
export { LocalMcpRelayServer } from "./local-agent/mcp-relay.js";
export type { ActiveTurnContext, LocalMcpRelayOptions, LocalMediaCredentialLookup, McpToolSchema } from "./local-agent/mcp-relay.js";
export {
  buildConversationHistoryDigest,
  buildLocalAgentInstructions,
} from "./local-agent/instructions.js";
export type { LocalAgentInstructionContext } from "./local-agent/instructions.js";
export { classifyClaudeToolCategory, parseClaudeInitModels, probeClaudeCli } from "./local-agent/providers/claude.js";
export { mergeCodexConfigToml, parseCodexJsonlItem, parseCodexModelList, probeCodexCli } from "./local-agent/providers/codex.js";
export { LocalAgentRuntime } from "./local-agent/service.js";
export type { AbortTurnInput, LegacyImportResult, LocalAgentRuntimeOptions, SendMessageInput } from "./local-agent/service.js";
