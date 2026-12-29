export type AgentId = 'codex' | 'claude' | 'antigravity' | 'opencode' | 'hermes';

export type AgentState = 'not-installed' | 'unsupported' | 'original' | 'switched' | 'drifted';

export interface AgentStatus {
  id: AgentId;
  displayName: string;
  installed: boolean;
  version?: string;
  state: AgentState;
  model?: string;
  restartHint: string;
  notes: string[];
}

export interface AgentModelsStatus {
  enabled: boolean;
  signedIn: boolean;
  /** 已登录且拿到了运行钥匙 */
  keyReady: boolean;
  agents: AgentStatus[];
}

export interface PreviewResult {
  previewId: string;
  files: { path: string; changes: { field: string; before?: string; after?: string }[] }[];
  warnings: string[];
}

export interface RestoreResult {
  agents: AgentStatus[];
  conflicts: { agent: AgentId; file: string; field: string; current?: string; written?: string }[];
}
