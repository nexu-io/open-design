/**
 * Shared provenance and read-only mirror contracts for workspace artifacts
 * authored through external MCP clients (e.g. Antigravity, Claude Code, Codex, Cursor).
 */

export type ExternalMcpOrigin = {
  /** Normalized host agent identifier (matches `tracking/host.ts` hostAgents). */
  hostAgent: string;
  /** Raw sanitized MCP client name from initialize/clientInfo when available. */
  clientName?: string;
  /** Optional MCP client version string. */
  clientVersion?: string;
  /** Transport channel used for the last external MCP touch. */
  channel?: 'mcp_stdio' | 'mcp_http';
  /** Concise canonical identifier of the last external MCP action on this project. */
  lastAction?: string;
  /** ISO-8601 timestamp of the last external MCP activity. */
  lastUpdatedAt: string;
};

export type SuperAgentExternalHandoff = {
  studio: 'game';
  projectId: string;
  title: string;
  origin?: ExternalMcpOrigin;
  handedOffAt: number;
};

export type SuperAgentExternalTaskSummary = {
  /** Stable sidebar identifier (`ext-game:<projectId>`). */
  id: string;
  studio: 'game';
  projectId: string;
  title: string;
  status: 'draft' | 'building' | 'ready' | 'published' | 'failed';
  orientation?: 'portrait' | 'landscape';
  playableAd?: boolean;
  description?: string;
  cover?: string | null;
  origin?: ExternalMcpOrigin;
  updatedAt: number;
  createdAt: number;
};

type HostBrandDescriptor = {
  brandId: string | null;
  label: string;
};

const HOST_BRANDS: Record<string, HostBrandDescriptor> = {
  antigravity: { brandId: 'antigravity', label: 'Antigravity' },
  claude: { brandId: 'claude-code', label: 'Claude Code' },
  codex: { brandId: 'codex', label: 'Codex' },
  cursor: { brandId: 'cursor-agent', label: 'Cursor' },
  deepseek: { brandId: 'deepseek', label: 'DeepSeek' },
  gemini: { brandId: 'gemini', label: 'Gemini' },
  opencode: { brandId: 'opencode', label: 'OpenCode' },
  chatgpt: { brandId: 'openai', label: 'ChatGPT' },
  copilot: { brandId: 'copilot', label: 'GitHub Copilot' },
  qoder: { brandId: 'qoder', label: 'Qoder' },
  trae: { brandId: 'trae', label: 'Trae' },
  kiro: { brandId: 'kiro', label: 'Kiro' },
  kilo: { brandId: 'kilo', label: 'Kilo' },
  hermes: { brandId: 'hermes', label: 'Hermes' },
  devin: { brandId: 'devin', label: 'Devin' },
  amp: { brandId: 'amp', label: 'Amp' },
  codebuddy: { brandId: 'codebuddy', label: 'CodeBuddy' },
  kimi: { brandId: 'kimi', label: 'Kimi' },
  qwen: { brandId: 'qwencloud', label: 'Qwen' },
  mimo: { brandId: 'mimo', label: 'MiMo' },
  cline: { brandId: 'cline', label: 'Cline' },
  pi: { brandId: 'pi', label: 'Pi' },
  aider: { brandId: 'aider', label: 'Aider' },
  atomcode: { brandId: 'atomcode', label: 'AtomCode' },
  bob: { brandId: 'bob', label: 'Bob' },
  workbuddy: { brandId: null, label: 'WorkBuddy' },
  vibe: { brandId: 'mistral', label: 'Mistral Vibe' },
  'grok-build': { brandId: 'grok', label: 'Grok' },
};

const SAFE_TOKEN = /^[A-Za-z0-9_.-]{1,64}$/;
const SAFE_ACTION = /^[a-z0-9_-]{1,40}$/;

function formatFallbackClientName(raw: string): string {
  return raw
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, char => char.toUpperCase())
    .slice(0, 40);
}

export function sanitizeExternalMcpOrigin(raw: unknown): ExternalMcpOrigin | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const hostAgent = typeof obj.hostAgent === 'string' && SAFE_TOKEN.test(obj.hostAgent.trim())
    ? obj.hostAgent.trim().toLowerCase()
    : 'unknown';
  const lastUpdatedAt = typeof obj.lastUpdatedAt === 'string' && !Number.isNaN(Date.parse(obj.lastUpdatedAt))
    ? obj.lastUpdatedAt
    : new Date().toISOString();
  const clientName = typeof obj.clientName === 'string' && SAFE_TOKEN.test(obj.clientName.trim())
    ? obj.clientName.trim()
    : undefined;
  const clientVersion = typeof obj.clientVersion === 'string' && obj.clientVersion.trim().length <= 48
    ? obj.clientVersion.trim()
    : undefined;
  const channel = obj.channel === 'mcp_stdio' || obj.channel === 'mcp_http' ? obj.channel : undefined;
  const lastAction = typeof obj.lastAction === 'string' && SAFE_ACTION.test(obj.lastAction.trim())
    ? obj.lastAction.trim()
    : undefined;
  return {
    hostAgent,
    ...(clientName ? { clientName } : {}),
    ...(clientVersion ? { clientVersion } : {}),
    ...(channel ? { channel } : {}),
    ...(lastAction ? { lastAction } : {}),
    lastUpdatedAt,
  };
}

export function sanitizeExternalHandoff(raw: unknown): SuperAgentExternalHandoff | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  if (obj.studio !== 'game') return undefined;
  const projectId = typeof obj.projectId === 'string' ? obj.projectId.trim() : '';
  if (!projectId || projectId.length > 120 || /[\\/\0]/.test(projectId)) return undefined;
  const title = typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim().slice(0, 120) : projectId;
  const origin = sanitizeExternalMcpOrigin(obj.origin);
  const handedOffAt = typeof obj.handedOffAt === 'number' && Number.isFinite(obj.handedOffAt)
    ? obj.handedOffAt
    : Date.now();
  return {
    studio: 'game',
    projectId,
    title,
    ...(origin ? { origin } : {}),
    handedOffAt,
  };
}

/** Resolve display label and design-system provider icon id for an external MCP origin. */
export function describeExternalMcpOrigin(origin?: ExternalMcpOrigin | null): {
  brandId: string | null;
  label: string;
  isKnownMcp: boolean;
} {
  if (!origin) {
    return { brandId: null, label: 'MCP', isKnownMcp: false };
  }
  const normalizedHost = origin.hostAgent.toLowerCase();
  const clientName = origin.clientName?.toLowerCase();
  if (normalizedHost === 'claude' && clientName === 'claude-desktop') {
    return { brandId: 'claude-code', label: 'Claude Desktop', isKnownMcp: true };
  }
  const known = HOST_BRANDS[normalizedHost];
  if (known) {
    return { ...known, isKnownMcp: true };
  }
  if (origin.clientName) {
    return { brandId: null, label: formatFallbackClientName(origin.clientName), isKnownMcp: true };
  }
  return { brandId: null, label: 'MCP', isKnownMcp: true };
}

const ACTION_LABELS: Record<string, string> = {
  created: 'Created project',
  remixed: 'Created remix',
  updated_files: 'Updated game files',
  updated_meta: 'Updated details',
  status_updated: 'Updated status',
  validated: 'Validated build',
  playtested: 'Ran playtest',
  simulated: 'Simulated gameplay',
  cover_captured: 'Updated cover',
  published: 'Published game',
  presented: 'Presented preview',
  tuned: 'Updated tuning',
};

export function externalMcpActionLabel(action?: string): string | null {
  if (!action) return null;
  return ACTION_LABELS[action] ?? null;
}
