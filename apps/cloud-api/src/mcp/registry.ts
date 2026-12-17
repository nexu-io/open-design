import type { DesignMcpTools } from '@open-design/contracts';
import type { DesignAccessGrant } from '../auth/design-auth-context.js';
import type { McpCredentials } from '../auth/mcp-credentials.js';
import { CloudError } from '../contracts/errors.js';
import type { McpBinding, McpBindTool, McpSubject, McpToolName } from '../contracts/external-mcp.js';

export type McpHandlers = {
  [K in McpToolName]?: (binding: McpBinding<K>, input: DesignMcpTools[K]['input'],
    grant: DesignAccessGrant) => Promise<DesignMcpTools[K]['output']>;
};

export interface McpRegistry {
  list(): Promise<readonly McpToolName[]>;
  /** Validate untrusted wire arguments before dispatching to the typed handler. */
  call<K extends McpToolName>(tool: K, args: unknown): Promise<DesignMcpTools[K]['output']>;
}

export function createMcpRegistry(_deps: {
  subject: McpSubject;
  bindTool: McpBindTool;
  resolveCredential: McpCredentials['resolveCredential'];
  handlers: McpHandlers;
}): McpRegistry {
  throw new CloudError('SERVICE_UNAVAILABLE', 'External MCP tools unavailable');
}

/** C1 consumes this optional runtime dependency. F supplies handlers only after A/B/D1. */
export interface McpEndpoint {
  credentials: Pick<McpCredentials, 'authenticate' | 'resolveCredential'>;
  bindTool: McpBindTool;
  handlers: McpHandlers;
}
