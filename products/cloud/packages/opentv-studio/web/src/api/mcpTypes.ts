export type McpHostConnectionStatus =
  | 'connected'
  | 'outdated'
  | 'not_installed'
  | 'external_conflict'
  | 'handoff_ready';

export interface McpHostStatusSummary {
  host: string;
  status: McpHostConnectionStatus;
  transport?: 'stdio' | 'http';
  configFile?: string;
  configExists: boolean;
  skillsDirectory?: string;
  installedSkills: string[];
  availableSkills: string[];
  skillsUpToDate: boolean;
  launcherUpToDate: boolean;
  autoConnected?: boolean;
  dismissed?: boolean;
  updatedAt?: string;
  reason?: string;
}

export interface McpClientNativePlugin {
  pathHint: string;
  startCommand: string;
  configText: string;
}

export interface McpClientConfig {
  id: string;
  hostId?: string;
  name: string;
  format: 'json' | 'toml' | 'yaml';
  configText: string;
  stdioConfigText?: string;
  httpConfigText?: string;
  pathHint?: string;
  setupCommand?: string;
  stdioSetupCommand?: string;
  httpSetupCommand?: string;
  deeplinkUrl?: string;
  stdioDeeplinkUrl?: string;
  httpDeeplinkUrl?: string;
  pluginInstallCommand?: string;
  supportsOneClickSetup?: boolean;
  nativePlugin?: McpClientNativePlugin;
  connection?: McpHostStatusSummary;
}

export type McpToolCategory = 'project' | 'canvas' | 'asset' | 'execution' | 'export';

export interface McpToolCatalogItem {
  name: string;
  title?: string;
  description?: string;
  category?: McpToolCategory;
  readOnly?: boolean;
  destructive?: boolean;
  params?: string[];
}

export interface McpResourceCatalogItem {
  uri: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
}

export interface McpConfigResponse {
  endpoint: string;
  stdioCommand: string;
  managedLauncherPath?: string;
  recommendedTimeoutSec?: number;
  translocated?: boolean;
  appVersion?: string;
  availableSkills?: string[];
  lastSyncedAt?: string;
  lastAutoConnectAt?: string;
  autoConnectedHosts?: string[];
  failedHosts?: string[];
  newHosts?: string[];
  dismissedHosts?: string[];
  hostStatuses?: Record<string, McpHostStatusSummary>;
  clients: McpClientConfig[];
  tools?: McpToolCatalogItem[];
  resources?: McpResourceCatalogItem[];
}

export interface McpProbeResult {
  ok: boolean;
  transport: 'stdio' | 'http';
  target: string;
  serverName?: string;
  serverVersion?: string;
  protocolVersion?: string;
  toolCount?: number;
  resourceCount?: number;
  projectCount?: number;
  latencyMs: number;
  code?: string;
  error?: string;
}

export interface McpCheckResponse {
  ok: boolean;
  endpoint: string;
  http: McpProbeResult | null;
  stdio: McpProbeResult | null;
  checkedAt: string;
}

export interface McpSetupResponse {
  setup: {
    ok: boolean;
    host: string;
    adapter: string;
    transport: 'stdio' | 'http';
    dryRun: boolean;
    serverName: string;
    launcherPath: string;
    endpoint: string;
    configFile?: string;
    skillsDirectory?: string;
    installedSkills: string[];
    registrationMode: string;
    notes: string[];
  };
  verification: McpProbeResult | null;
}

export interface McpUninstallResponse {
  ok: boolean;
  uninstall: {
    ok: boolean;
    host: string;
    configFile?: string;
    removedConfig: boolean;
    removedSkills: string[];
    keptSharedSkills: boolean;
    removedLauncher: boolean;
  };
}

export interface McpSyncResponse {
  ok: boolean;
  sync: {
    synced: boolean;
    skippedTranslocated?: boolean;
    reason?: string;
    launcherUpdated: boolean;
    updatedHosts: string[];
    failedHosts?: string[];
    updatedSkills: string[];
    skippedSkills: string[];
  };
}
