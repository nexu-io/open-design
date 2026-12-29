import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { authorization, type McpSession } from './session.ts';
import { stringify as stringifyYaml } from 'yaml';
import { mediaType, trustedSource, type Peer } from '../request-guard.ts';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { buildCursorMcpDeeplink, buildVsCodeMcpDeeplink } from '../../../../packages/opentv-shared/external-urls.ts';
import { closeEventStreamOnAbort } from '../events.ts';
import { mcpArgs } from '../paths.ts';
import type { AgentRuntime } from '../agents/runtime.ts';
import type { ProjectStore } from '../projects/store.ts';
import type { TemplateStore } from '../projects/templates.ts';
import type { ProviderService } from '../providers/store.ts';
import type { SkillStore } from '../skills/store.ts';
import type { WorkflowExecutor } from '../workflows/executor.ts';
import type { AdaptService } from '../remake/adapt.ts';
import {
  DEFAULT_MCP_TOOL_TIMEOUT_SEC,
  isMacAppTranslocated,
  OPENTV_INSTALLER_APP_VERSION,
  resolveExternalNodeRuntime,
  type McpHostStatusSummary,
} from './hosts.ts';
import { resolveOpenTvHome } from './runtime-state.ts';
import { extractRequestTrackingContext, type OpenTvTracker } from '../tracking.ts';
import {
  callOpenTvMcpTool,
  listMcpResourceCatalog,
  listMcpResourceCatalogAsync,
  listMcpToolCatalog,
  listMcpToolSchemas,
  mcpClientApp,
  mcpServerInfo,
  OPENTV_MCP_INSTRUCTIONS,
  readMcpResourceByUri,
  type McpDeps,
  type McpResourceCatalogEntry,
  type McpSessionState,
  type McpToolCatalogEntry,
} from './tools.ts';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const SESSION_TTL_MS = 30 * 60_000;
const MAX_SESSIONS = 128;
const SUPPORTED_PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
] as const;

export interface McpClientNativePlugin {
  pathHint: string;
  startCommand: string;
  configText: string;
}

export interface McpClientSnippet {
  id: string;
  hostId: string;
  name: string;
  format: 'json' | 'toml' | 'yaml';
  pathHint: string;
  setupCommand: string;
  stdioSetupCommand: string;
  httpSetupCommand: string;
  supportsOneClickSetup?: boolean;
  deeplinkUrl?: string;
  stdioDeeplinkUrl?: string;
  httpDeeplinkUrl?: string;
  pluginInstallCommand?: string;
  connection?: McpHostStatusSummary;
  nativePlugin?: McpClientNativePlugin;
  configText: string;
  stdioConfigText: string;
  httpConfigText: string;
}

export interface McpClientConfigsResult {
  endpoint: string;
  stdioCommand: string;
  managedLauncherPath: string;
  recommendedTimeoutSec: number;
  translocated?: boolean;
  appVersion?: string;
  availableSkills?: string[];
  lastSyncedAt?: string;
  hostStatuses?: Record<string, McpHostStatusSummary>;
  clients: McpClientSnippet[];
  tools: McpToolCatalogEntry[];
  resources: McpResourceCatalogEntry[];
}

export function getClientConfigs(
  baseUrl: string,
  repoDir: string,
  resourcesOverride?: McpResourceCatalogEntry[], session?: McpSession,
): McpClientConfigsResult {
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const endpoint = `${normalizedBase}/mcp`;
  const auth = authorization(endpoint, session);
  const http = auth.Authorization ? { headers: auth } : {};
  const args = mcpArgs(repoDir);
  const managedLauncherPath = path.join(resolveOpenTvHome(), 'run-mcp.mjs');
  const externalNode = resolveExternalNodeRuntime();
  const stdioCommand = `node ${args.map(arg => arg.startsWith('--') ? arg : `"${arg}"`).join(' ')}`;
  const codexEnvBlock = externalNode.env
    ? `\n\n[mcp_servers.opentv.env]\n${Object.entries(externalNode.env)
        .map(([k, v]) => `${JSON.stringify(k)} = ${JSON.stringify(v)}`)
        .join('\n')}`
    : '';

  const claudeStdio = JSON.stringify(
    {
      mcpServers: {
        opentv: {
          type: 'stdio',
          command: externalNode.command,
          args: [managedLauncherPath],
          ...(externalNode.env ? { env: externalNode.env } : {}),
        },
      },
    },
    null, 2,
  );
  const claudeHttp = JSON.stringify(
    {
      mcpServers: {
        opentv: {
          type: 'http',
          url: endpoint, ...http,
        },
      },
    },
    null, 2,
  );

  const codexStdio = `[mcp_servers.opentv]\ncommand = ${JSON.stringify(externalNode.command)}\nargs = ${JSON.stringify([managedLauncherPath])}\ntool_timeout_sec = ${DEFAULT_MCP_TOOL_TIMEOUT_SEC}${codexEnvBlock}`;
  const codexHttp = `[mcp_servers.opentv]\nurl = ${JSON.stringify(endpoint)}${auth.Authorization ? '\nhttp_headers = { Authorization = ' + JSON.stringify(auth.Authorization) + ' }' : ''}\ntool_timeout_sec = ${DEFAULT_MCP_TOOL_TIMEOUT_SEC}`;

  const agyStdio = JSON.stringify(
    {
      mcpServers: {
        opentv: {
          command: externalNode.command,
          args: [managedLauncherPath],
          ...(externalNode.env ? { env: externalNode.env } : {}),
          timeoutSeconds: DEFAULT_MCP_TOOL_TIMEOUT_SEC,
        },
      },
    },
    null, 2,
  );
  const agyHttp = JSON.stringify(
    {
      mcpServers: {
        opentv: {
          url: endpoint, ...http,
          timeoutSeconds: DEFAULT_MCP_TOOL_TIMEOUT_SEC,
        },
      },
    },
    null, 2,
  );

  const cursorStdioEntry = {
    command: externalNode.command,
    args: [managedLauncherPath],
    ...(externalNode.env ? { env: externalNode.env } : {}),
  };
  const cursorHttpEntry = {
    url: endpoint, ...http,
  };
  const cursorStdio = JSON.stringify(
    {
      mcpServers: {
        opentv: cursorStdioEntry,
      },
    },
    null, 2,
  );
  const cursorHttp = JSON.stringify(
    {
      mcpServers: {
        opentv: cursorHttpEntry,
      },
    },
    null,
    2,
  );
  const cursorStdioDeeplink = buildCursorMcpDeeplink('opentv', cursorStdioEntry);
  const cursorHttpDeeplink = auth.Authorization ? '' : buildCursorMcpDeeplink('opentv', cursorHttpEntry);

  const claudeDesktopStdio = JSON.stringify(
    {
      mcpServers: {
        opentv: cursorStdioEntry,
      },
    },
    null,
    2,
  );
  const claudeDesktopHttp = JSON.stringify(
    {
      mcpServers: {
        opentv: {
          url: endpoint, ...http,
        },
      },
    },
    null,
    2,
  );

  const vscodeStdioEntry = {
    name: 'opentv',
    type: 'stdio',
    command: externalNode.command,
    args: [managedLauncherPath],
    ...(externalNode.env ? { env: externalNode.env } : {}),
  };
  const vscodeHttpEntry = {
    name: 'opentv',
    type: 'http',
    url: endpoint, ...http,
  };
  const vscodeStdio = JSON.stringify(
    {
      servers: {
        opentv: {
          type: 'stdio',
          command: externalNode.command,
          args: [managedLauncherPath],
          ...(externalNode.env ? { env: externalNode.env } : {}),
        },
      },
    },
    null,
    2,
  );
  const vscodeHttp = JSON.stringify(
    {
      servers: {
        opentv: {
          type: 'http',
          url: endpoint, ...http,
        },
      },
    },
    null,
    2,
  );
  const vscodeStdioDeeplink = buildVsCodeMcpDeeplink(vscodeStdioEntry);
  const vscodeHttpDeeplink = auth.Authorization ? '' : buildVsCodeMcpDeeplink(vscodeHttpEntry);
  const claudeDesktopPathHint =
    process.platform === 'win32'
      ? '%APPDATA%\\Claude\\claude_desktop_config.json'
      : process.platform === 'linux'
        ? '~/.config/Claude/claude_desktop_config.json'
        : '~/Library/Application Support/Claude/claude_desktop_config.json';

  const hermesStdio = stringifyYaml({ mcp_servers: { opentv: {
    command: externalNode.command, args: [managedLauncherPath], ...(externalNode.env ? { env: externalNode.env } : {}),
  } } });
  const opencodeStdio = JSON.stringify(
    {
      mcp: {
        opentv: {
          type: 'local',
          command: [externalNode.command, managedLauncherPath],
          ...(externalNode.env ? { environment: externalNode.env } : {}),
          enabled: true,
        },
      },
    },
    null,
    2,
  );
  const opencodeHttp = JSON.stringify(
    {
      mcp: {
        opentv: {
          type: 'remote',
          url: endpoint, ...http,
          enabled: true,
        },
      },
    },
    null,
    2,
  );

  const workbuddyStdio = JSON.stringify(
    {
      mcpServers: {
        opentv: {
          command: externalNode.command,
          args: [managedLauncherPath],
          ...(externalNode.env ? { env: externalNode.env } : {}),
        },
      },
    },
    null,
    2,
  );
  const workbuddyHttp = JSON.stringify(
    {
      mcpServers: {
        opentv: {
          type: 'http',
          url: endpoint, ...http,
        },
      },
    },
    null,
    2,
  );

  const deepseekStdio = JSON.stringify(
    {
      mcpServers: {
        opentv: {
          command: externalNode.command,
          args: [managedLauncherPath],
          ...(externalNode.env ? { env: externalNode.env } : {}),
          toolCallTimeoutMs: DEFAULT_MCP_TOOL_TIMEOUT_SEC * 1000,
        },
      },
    },
    null,
    2,
  );
  const deepseekHttp = JSON.stringify(
    {
      mcpServers: {
        opentv: {
          type: 'http',
          url: endpoint, ...http,
          toolCallTimeoutMs: DEFAULT_MCP_TOOL_TIMEOUT_SEC * 1000,
        },
      },
    },
    null,
    2,
  );

  const chatgptStdio = JSON.stringify(
    {
      mcpServers: {
        opentv: {
          command: externalNode.command,
          args: [managedLauncherPath],
          ...(externalNode.env ? { env: externalNode.env } : {}),
        },
      },
    },
    null,
    2,
  );
  const chatgptHttp = JSON.stringify(
    {
      mcpServers: {
        opentv: {
          type: 'http',
          url: endpoint, ...http,
          tool_timeout_sec: DEFAULT_MCP_TOOL_TIMEOUT_SEC,
        },
      },
    },
    null,
    2,
  );

  const clients: McpClientSnippet[] = [
    {
      id: 'claude-code',
      hostId: 'claude',
      name: 'Claude Code',
      format: 'json',
      pathHint: '~/.claude.json',
      setupCommand: 'npm run setup -- --host claude',
      stdioSetupCommand: 'npm run setup -- --host claude',
      httpSetupCommand: 'npm run setup -- --host claude --transport http',
      pluginInstallCommand:
        `claude plugin marketplace add ${BRAND.repositorySlug} && claude plugin install opentv@opentv`,
      supportsOneClickSetup: true,
      configText: claudeStdio,
      stdioConfigText: claudeStdio,
      httpConfigText: claudeHttp,
    },
    {
      id: 'codex',
      hostId: 'codex',
      name: 'Codex CLI',
      format: 'toml',
      pathHint: '~/.codex/config.toml',
      setupCommand: 'npm run setup -- --host codex',
      stdioSetupCommand: 'npm run setup -- --host codex',
      httpSetupCommand: 'npm run setup -- --host codex --transport http',
      pluginInstallCommand:
        `codex plugin marketplace add https://github.com/${BRAND.repositorySlug} && codex plugin add opentv@opentv`,
      supportsOneClickSetup: true,
      configText: codexStdio,
      stdioConfigText: codexStdio,
      httpConfigText: codexHttp,
    },
    {
      id: 'antigravity',
      hostId: 'agy',
      name: 'Antigravity',
      format: 'json',
      pathHint: '~/.gemini/config/mcp_config.json',
      setupCommand: 'npm run setup -- --host agy',
      stdioSetupCommand: 'npm run setup -- --host agy',
      httpSetupCommand: 'npm run setup -- --host agy --transport http',
      supportsOneClickSetup: true,
      configText: agyStdio,
      stdioConfigText: agyStdio,
      httpConfigText: agyHttp,
    },
    {
      id: 'cursor',
      hostId: 'cursor',
      name: 'Cursor',
      format: 'json',
      pathHint: '~/.cursor/mcp.json',
      setupCommand: 'npm run setup -- --host cursor',
      stdioSetupCommand: 'npm run setup -- --host cursor',
      httpSetupCommand: 'npm run setup -- --host cursor --transport http',
      deeplinkUrl: cursorStdioDeeplink,
      stdioDeeplinkUrl: cursorStdioDeeplink,
      httpDeeplinkUrl: cursorHttpDeeplink,
      supportsOneClickSetup: true,
      configText: cursorStdio,
      stdioConfigText: cursorStdio,
      httpConfigText: cursorHttp,
    },
    {
      id: 'claude-desktop',
      hostId: 'claude-desktop',
      name: 'Claude Desktop',
      format: 'json',
      pathHint: claudeDesktopPathHint,
      setupCommand: 'npm run setup -- --host claude-desktop',
      stdioSetupCommand: 'npm run setup -- --host claude-desktop',
      httpSetupCommand: 'npm run setup -- --host claude-desktop --transport http',
      supportsOneClickSetup: true,
      configText: claudeDesktopStdio,
      stdioConfigText: claudeDesktopStdio,
      httpConfigText: claudeDesktopHttp,
    },
    {
      id: 'vscode',
      hostId: 'vscode',
      name: 'VS Code',
      format: 'json',
      pathHint: '.vscode/mcp.json (or User mcp.json)',
      setupCommand: 'npm run setup -- --host vscode',
      stdioSetupCommand: 'npm run setup -- --host vscode',
      httpSetupCommand: 'npm run setup -- --host vscode --transport http',
      deeplinkUrl: vscodeStdioDeeplink,
      stdioDeeplinkUrl: vscodeStdioDeeplink,
      httpDeeplinkUrl: vscodeHttpDeeplink,
      supportsOneClickSetup: false,
      configText: vscodeStdio,
      stdioConfigText: vscodeStdio,
      httpConfigText: vscodeHttp,
    },
    {
      id: 'dsh',
      hostId: 'dsh',
      name: 'DeepSeek Harness (DSH)',
      format: 'json',
      pathHint: 'DSH MCP Config / ~/.dsh/profiles/web/cordis.patch.yml',
      setupCommand: 'npm run setup -- --host dsh',
      stdioSetupCommand: 'npm run setup -- --host dsh',
      httpSetupCommand: 'npm run setup -- --host dsh --transport http',
      supportsOneClickSetup: false,
      configText: deepseekStdio,
      stdioConfigText: deepseekStdio,
      httpConfigText: deepseekHttp,
      nativePlugin: {
        pathHint: '~/.dsh/profiles/web/cordis.patch.yml (or integrations/dsh/)',
        startCommand: `node --experimental-strip-types ${JSON.stringify(path.join(repoDir, 'integrations', 'dsh', 'start.ts'))}`,
        configText: `# 1) Install the native ${BRAND.displayName} DSH Cordis plugin (Sidebar + Canvas + MCP + Action Cards):
# npm run pack --prefix ${JSON.stringify(path.join(repoDir, 'integrations', 'dsh'))}
# dsh plugin --profile web add ${JSON.stringify(path.join(repoDir, 'integrations', 'dsh', 'dist', 'opentv-dsh-0.1.0.tgz'))}
#
# 2) Add to ~/.dsh/profiles/web/cordis.patch.yml:
- insert:
    - id: opentv-workspace
      name: opentv-dsh
      config:
        root: ${JSON.stringify(repoDir)}`,
      },
    },
    {
      id: 'hermes',
      hostId: 'hermes',
      name: 'Hermes Agent',
      format: 'yaml',
      pathHint: 'Hermes active profile / config.yaml',
      setupCommand: 'npm run setup -- --host hermes',
      stdioSetupCommand: 'npm run setup -- --host hermes',
      httpSetupCommand: 'npm run setup -- --host hermes --transport http',
      supportsOneClickSetup: true,
      configText: hermesStdio,
      stdioConfigText: hermesStdio,
      httpConfigText: stringifyYaml({ mcp_servers: { opentv: { url: endpoint, ...http } } }),
    },
    {
      id: 'opencode',
      hostId: 'opencode',
      name: 'OpenCode',
      format: 'json',
      pathHint: '~/.config/opencode/opencode.json',
      setupCommand: 'npm run setup -- --host opencode',
      stdioSetupCommand: 'npm run setup -- --host opencode',
      httpSetupCommand: 'npm run setup -- --host opencode --transport http',
      supportsOneClickSetup: true,
      configText: opencodeStdio,
      stdioConfigText: opencodeStdio,
      httpConfigText: opencodeHttp,
    },
    {
      id: 'workbuddy',
      hostId: 'workbuddy',
      name: 'WorkBuddy',
      format: 'json',
      pathHint: 'WorkBuddy MCP Settings (Stdio / HTTP)',
      setupCommand: 'npm run setup -- --host workbuddy',
      stdioSetupCommand: 'npm run setup -- --host workbuddy',
      httpSetupCommand: 'npm run setup -- --host workbuddy --transport http',
      supportsOneClickSetup: false,
      configText: workbuddyStdio,
      stdioConfigText: workbuddyStdio,
      httpConfigText: workbuddyHttp,
    },
    {
      id: 'chatgpt',
      hostId: 'chatgpt',
      name: 'ChatGPT / Generic',
      format: 'json',
      pathHint: 'Any Streamable HTTP or Stdio MCP Host',
      setupCommand: 'npm run setup -- --host chatgpt',
      stdioSetupCommand: 'npm run setup -- --host chatgpt',
      httpSetupCommand: 'npm run setup -- --host chatgpt --transport http',
      supportsOneClickSetup: false,
      configText: chatgptHttp,
      stdioConfigText: chatgptStdio,
      httpConfigText: chatgptHttp,
    },
  ];

  return {
    endpoint,
    stdioCommand,
    managedLauncherPath,
    recommendedTimeoutSec: DEFAULT_MCP_TOOL_TIMEOUT_SEC,
    translocated: isMacAppTranslocated({ repoRoot: repoDir }),
    appVersion: OPENTV_INSTALLER_APP_VERSION,
    clients,
    tools: listMcpToolCatalog(),
    resources: resourcesOverride ?? listMcpResourceCatalog(),
  };
}

interface HttpSessionRecord {
  id: string;
  lastActiveAt: number;
  turnKey?: string;
  clientApp?: string;
  state: McpSessionState;
}

const sessions = new Map<string, HttpSessionRecord>();
const fallbackState: McpSessionState = {};

function pruneSessions(): void {
  const now = Date.now();
  for (const [id, session] of sessions) {
    if (now - session.lastActiveAt > SESSION_TTL_MS) {
      sessions.delete(id);
    }
  }
}

function createSession(): HttpSessionRecord {
  pruneSessions();
  if (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (oldestKey) sessions.delete(oldestKey);
  }
  const session: HttpSessionRecord = {
    id: randomUUID(),
    lastActiveAt: Date.now(),
    state: {},
  };
  sessions.set(session.id, session);
  return session;
}

function corsHeaders(
  allowedOrigin?: string,
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    ...(allowedOrigin
      ? {
          'Access-Control-Allow-Origin': allowedOrigin,
          Vary: 'Origin',
        }
      : {}),
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Accept',
    'Access-Control-Expose-Headers': 'Mcp-Session-Id',
    'Cache-Control': 'no-store',
    ...extra,
  };
}

function jsonResponse(
  status: number,
  body: unknown,
  allowedOrigin?: string,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: corsHeaders(allowedOrigin, {
      'Content-Type': 'application/json; charset=utf-8',
      ...headers,
    }),
  });
}

async function handleJsonRpcMessage(
  message: any,
  deps: McpDeps,
): Promise<Record<string, unknown> | null> {
  if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    return {
      jsonrpc: '2.0',
      id: message?.id ?? null,
      error: { code: -32600, message: 'Invalid Request' },
    };
  }

  // JSON-RPC notifications (e.g. notifications/initialized) have no id and return no payload.
  if (message.id === undefined || message.id === null) {
    return null;
  }

  const ok = (result: unknown) => ({
    jsonrpc: '2.0',
    id: message.id,
    result,
  });

  const err = (code: number, msg: string) => ({
    jsonrpc: '2.0',
    id: message.id,
    error: { code, message: msg },
  });

  switch (message.method) {
    case 'initialize': {
      const requested = message.params?.protocolVersion;
      const protocolVersion =
        typeof requested === 'string' &&
        (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
          ? requested
          : SUPPORTED_PROTOCOL_VERSIONS[0];
      return ok({
        protocolVersion,
        capabilities: {
          tools: {},
          resources: {},
        },
        serverInfo: mcpServerInfo(),
        instructions: OPENTV_MCP_INSTRUCTIONS,
      });
    }

    case 'ping':
      return ok({});

    case 'tools/list':
      return ok({
        tools: listMcpToolSchemas(Boolean(deps.turn)),
      });

    case 'tools/call': {
      const name = message.params?.name;
      if (typeof name !== 'string' || !name) {
        return err(-32602, 'Invalid params: tool name is required');
      }
      const args = message.params?.arguments ?? {};
      const result = await callOpenTvMcpTool(name, args, deps);
      return ok(result);
    }

    case 'resources/list': {
      const resources = await listMcpResourceCatalogAsync(deps.skillStore);
      return ok({ resources });
    }

    case 'resources/templates/list':
      return ok({
        resourceTemplates: [
          {
            uriTemplate: 'opentv://skills/{slug}',
            name: 'opentv-skills',
            title: `${BRAND.displayName} Skill Playbooks`,
            description: `Dynamic ${BRAND.displayName} skill playbooks (SKILL.md) enabled in the Skill Marketplace.`,
            mimeType: 'text/markdown',
          },
        ],
      });

    case 'resources/read': {
      const uri = message.params?.uri;
      if (typeof uri !== 'string' || !uri) {
        return err(-32602, 'Invalid params: resource uri is required');
      }
      try {
        const resolved = await readMcpResourceByUri(uri, deps);
        if (!resolved) {
          return err(-32602, `Resource not found: ${uri}`);
        }
        return ok({
          contents: [
            {
              uri: resolved.uri,
              mimeType: resolved.mimeType,
              text: resolved.text,
            },
          ],
        });
      } catch (error) {
        return err(
          -32603,
          error instanceof Error ? error.message : String(error),
        );
      }
    }

    default:
      return err(-32601, `Method not found: ${message.method}`);
  }
}

export async function handleMcpHttp(
  req: Request,
  serverDeps: {
    studioOrigin?: string;
    onFailure?: McpDeps['onFailure'];
    peer?: Peer;
    eventsShutdown?: AbortSignal;
    store: ProjectStore;
    canAccessProject?: McpDeps['canAccessProject'];
    executor: WorkflowExecutor;
    providers: ProviderService;
    templateStore?: TemplateStore;
    adaptService?: AdaptService;
    onProjectCreated?: (projectId: string) => void | Promise<void>;
    skillStore?: SkillStore;
    agentRuntime?: Pick<AgentRuntime, 'getMcpTurn'>;
    tracker?: OpenTvTracker;
  },
): Promise<Response> {
  // This endpoint serves local agents even when Studio uses hosted REST routes.
  if (!trustedSource(req, serverDeps.peer, false)) {
    return Response.json({ error: 'Forbidden request source' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }
  const allowedOrigin = req.headers.get('origin') ?? undefined;
  if (req.method === 'POST' && mediaType(req) !== 'application/json') {
    return jsonResponse(415, { error: 'Content-Type must be application/json' }, allowedOrigin);
  }

  if (req.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: corsHeaders(allowedOrigin, { Allow: 'GET, POST, DELETE, OPTIONS' }),
    });
  }

  const sessionHeader = req.headers.get('mcp-session-id')?.trim() || '';

  const turnKey = new URL(req.url).searchParams.get('turn') ?? undefined;
  const turn = turnKey ? serverDeps.agentRuntime?.getMcpTurn(turnKey) : undefined;
  if ((turnKey !== undefined && !turn) || (sessionHeader && sessions.get(sessionHeader)?.turnKey !== turnKey)) {
    return jsonResponse(404, { error: 'Invalid or expired Studio turn.' }, allowedOrigin);
  }

  if (req.method === 'DELETE') {
    if (!sessionHeader || !sessions.has(sessionHeader)) {
      return new Response(null, { status: 404, headers: corsHeaders(allowedOrigin) });
    }
    sessions.delete(sessionHeader);
    return new Response(null, { status: 204, headers: corsHeaders(allowedOrigin) });
  }

  if (req.method === 'GET') {
    let session: HttpSessionRecord | undefined;
    if (sessionHeader) {
      session = sessions.get(sessionHeader);
      if (!session) {
        return jsonResponse(404, { error: 'MCP session not found' }, allowedOrigin);
      }
      session.lastActiveAt = Date.now();
    }

    if (serverDeps.eventsShutdown?.aborted) {
      return new Response(null, { status: 204, headers: corsHeaders(allowedOrigin) });
    }
    const encoder = new TextEncoder();
    let pingTimer: ReturnType<typeof setInterval> | undefined;
    const cleanup = () => {
      clearInterval(pingTimer);
      pingTimer = undefined;
    };
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(
            `event: ready\ndata: ${JSON.stringify({
              sessionId: session?.id ?? null,
              transport: 'streamable-http',
            })}\n\n`,
          ),
        );
        pingTimer = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(': ping\n\n'));
          } catch {
            cleanup();
          }
        }, 20_000);
        closeEventStreamOnAbort(req.signal, serverDeps.eventsShutdown, controller, cleanup);
      },
      cancel: cleanup,
    });

    return new Response(stream, {
      status: 200,
      headers: corsHeaders(allowedOrigin, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        ...(session ? { 'Mcp-Session-Id': session.id } : {}),
      }),
    });
  }

  if (req.method !== 'POST') {
    return jsonResponse(
      405,
      {
        error: 'Method not allowed; use GET, POST, or DELETE',
      },
      allowedOrigin,
    );
  }

  let rawBody = '';
  try {
    const buf = Buffer.from(await req.arrayBuffer());
    if (buf.byteLength > MAX_BODY_BYTES) {
      return jsonResponse(
        413,
        {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32000, message: 'MCP request body exceeds 2 MiB limit' },
        },
        allowedOrigin,
      );
    }
    rawBody = buf.toString('utf8').trim();
  } catch {
    return jsonResponse(
      400,
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Failed to read request body' },
      },
      allowedOrigin,
    );
  }

  let payload: unknown;
  try {
    payload = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    return jsonResponse(
      400,
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      },
      allowedOrigin,
    );
  }

  const isBatch = Array.isArray(payload);
  const messages: unknown[] = isBatch ? (payload as unknown[]) : [payload];
  if (isBatch && messages.length === 0) {
    return jsonResponse(
      400,
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid Request' },
      },
      allowedOrigin,
    );
  }

  let session: HttpSessionRecord | undefined;
  if (sessionHeader) session = sessions.get(sessionHeader);
  if (session) session.lastActiveAt = Date.now();
  const init = messages.find((m): m is { params?: { clientInfo?: { name?: unknown } } } =>
    !!m && typeof m === 'object' && 'method' in m && m.method === 'initialize');
  if (!session && init) {
    session = createSession();
    session.turnKey = turnKey;
    session.clientApp = mcpClientApp(init.params?.clientInfo?.name);
  }

  const mcpDeps: McpDeps = {
    onFailure: serverDeps.onFailure,
    projectStore: serverDeps.store,
    canAccessProject: serverDeps.canAccessProject,
    executor: serverDeps.executor,
    providers: serverDeps.providers,
    templateStore: serverDeps.templateStore,
    ...(serverDeps.adaptService ? { adaptService: serverDeps.adaptService } : {}),
    ...(serverDeps.onProjectCreated ? { onProjectCreated: serverDeps.onProjectCreated } : {}),
    skillStore: serverDeps.skillStore,
    turn,
    // Sessionless hosted requests can come from unrelated accounts.
    state: session?.state ?? (turn || serverDeps.canAccessProject ? {} : fallbackState),
    ...(serverDeps.tracker ? { tracker: serverDeps.tracker } : {}),
    transport: 'http', studioOrigin: serverDeps.studioOrigin,
    clientApp: session?.clientApp,
    dshPanel: req.headers.get('X-OpenTV-Host') === 'dsh',
    locale: req.headers.get('accept-language')?.split(',')[0]?.trim(),
    trackingContext: turn?.trackingContext ?? extractRequestTrackingContext(req, 'external_mcp'),
  };

  const responses: Array<Record<string, unknown>> = [];
  for (const msg of messages) {
    const reply = await handleJsonRpcMessage(msg, mcpDeps);
    if (reply !== null) {
      responses.push(reply);
    }
  }

  const extraHeaders: Record<string, string> = session
    ? { 'Mcp-Session-Id': session.id }
    : {};

  if (responses.length === 0) {
    return new Response(null, {
      status: 202,
      headers: corsHeaders(allowedOrigin, extraHeaders),
    });
  }

  const resultPayload = isBatch ? responses : responses[0];
  const accept = req.headers.get('accept') || '';
  const prefersSse =
    accept.includes('text/event-stream') && !accept.includes('application/json');
  if (prefersSse) {
    return new Response(
      `event: message\ndata: ${JSON.stringify(resultPayload)}\n\n`,
      {
        status: 200,
        headers: corsHeaders(allowedOrigin, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          ...extraHeaders,
        }),
      },
    );
  }

  return jsonResponse(200, resultPayload, allowedOrigin, extraHeaders);
}
