export type AgentModelOption = {
  id: string;
  label: string;
  source: 'cli' | 'alias' | 'custom';
  reasoning?: string[];
};

export type AgentAuthStatus = 'ready' | 'missing' | 'unknown';

export type AgentDiscoveryKind =
  | 'codex'
  | 'lines'
  | 'pi'
  | 'acp'
  | 'claude'
  | 'qwen'
  | 'help'
  | 'vibe'
  | 'amp';

export type AgentPermissionMode = 'on-request' | 'auto';
export type AgentFollowUpMode = 'steer' | 'queue';
export type AgentSessionState = 'idle' | 'running' | 'waiting' | 'failed' | 'cancelled';

export type AgentErrorCode =
  | 'AUTH_ERROR'
  | 'TIMEOUT'
  | 'RATE_LIMITED'
  | 'ABORTED'
  | 'PROCESS_EXITED'
  | 'QUEUE_BLOCKED'
  | 'SPAWN_FAILED'
  | 'UNKNOWN';

export type AgentToolCategory =
  | 'file_read'
  | 'file_write'
  | 'file_edit'
  | 'file_delete'
  | 'command'
  | 'search'
  | 'web'
  | 'mcp'
  | 'canvas'
  | 'media'
  | 'agent'
  | 'tool';

export type AgentFileOperation = {
  action: 'read' | 'create' | 'edit' | 'delete' | 'move';
  path: string;
  oldPath?: string;
  lineStart?: number;
  lineEnd?: number;
  addedLines?: number;
  removedLines?: number;
  diffPreview?: string;
  binary?: boolean;
  sizeBytes?: number;
  previewUrl?: string;
};

export type AgentPlanEntry = {
  content: string;
  status: 'pending' | 'in_progress' | 'completed';
  priority?: 'low' | 'medium' | 'high';
};

export type AgentUsage = {
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  reasoningOutputTokens?: number;
  totalTokens?: number;
};

export type AgentTurnActivity = {
  phase: 'connecting' | 'thinking' | 'tool' | 'streaming' | 'waiting_approval';
  label?: string;
  startedAt: number;
  updatedAt: number;
  activeToolName?: string;
  plan?: AgentPlanEntry[];
  usage?: AgentUsage;
};

export type AgentToolEvent = {
  callId: string;
  tool: string;
  label: string;
  status: 'running' | 'completed' | 'failed';
  category?: AgentToolCategory;
  readOnly?: boolean;
  healKey?: string;
  command?: string;
  exitCode?: number;
  fileOp?: AgentFileOperation;
  files?: AgentFileOperation[];
  durationMs?: number;
  summary?: string;
  inputPreview?: string;
  outputPreview?: string;
  nodeId?: string;
  artifactPath?: string;
  waitingApproval?: boolean;
  startedAt: number;
  finishedAt?: number;
};

export type AgentChoiceOption = {
  id: string;
  label: string;
  description?: string;
};

export type AgentChoiceGroup = {
  id: string;
  label: string;
  selectionMode: 'single' | 'multi';
  options: AgentChoiceOption[];
  defaultOptionIds: string[];
};

export type AgentChoiceCardSubmission = {
  selections: Record<string, string[]>;
  usedDefaults: boolean;
  submittedAt: number;
};

export type AgentChoiceCard = {
  id: string;
  title: string;
  subtitle?: string;
  groups: AgentChoiceGroup[];
  defaultActionLabel: string;
  confirmActionLabel?: string;
  submitted?: AgentChoiceCardSubmission;
};

export type AgentChoiceCardResponse = {
  cardId: string;
  selections: Record<string, string[]>;
  usedDefaults?: boolean;
};

export type AgentApproval = {
  expiresAt?: number;
  id: string;
  kind: 'generation' | 'canvas' | 'command' | 'file' | 'tool';
  title: string;
  detail: string;
  summary?: string;
  target?: string;
  tool?: string;
  stepIndex?: number;
  stepTotal?: number;
  charge?: { workspace?: string; changed: boolean; settings?: string; localOnly?: boolean; videoAudio?: { id: string; enabled: boolean }[] };
};

export type AgentTurnFeedback = {
  rating: 'positive' | 'negative';
  reasons?: string[];
  note?: string;
  updatedAt: number;
};

export type AgentMessagePhase = 'commentary' | 'partial_answer' | 'final_answer';

export type AgentTaskSummary = {
  id: string;
  projectId: string;
  projectName?: string;
  canvasId?: string;
  title: string;
  pinned?: boolean;
  agentId: string;
  modelId: string;
  reasoning?: string;
  state: AgentSessionState;
  messageCount: number;
  queuedCount?: number;
  lastTurnId?: string;
  readTurnId?: string;
  activeLabel?: string;
  updatedAt: string;
  createdAt: string;
};
