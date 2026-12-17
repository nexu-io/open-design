import type {
  DesignMcpCreateTokenRequest, DesignMcpCreateTokenResponse, DesignMcpListTokensRequest,
  DesignMcpListTokensResponse, DesignMcpRevokeTokenRequest, DesignMcpRevokeTokenResponse,
} from '@open-design/contracts';
import { CloudError } from '../contracts/errors.js';
import type { McpBinding, McpSubject } from '../contracts/external-mcp.js';
import type { Queryable, TransactionalDb } from '../db/types.js';
import type { DesignAuthority, DesignResources } from './design-authorize.js';
import type { BrowserWorkspaceLookup } from './routes.js';
import type { DesignToolHost } from './tools.js';

export interface McpManagerContext {
  browser: BrowserWorkspaceLookup;
  workspaceId: string;
}

export interface McpCredentials {
  create(ctx: McpManagerContext, request: DesignMcpCreateTokenRequest): Promise<DesignMcpCreateTokenResponse>;
  list(ctx: McpManagerContext, request: DesignMcpListTokensRequest): Promise<DesignMcpListTokensResponse>;
  revoke(ctx: McpManagerContext, request: DesignMcpRevokeTokenRequest): Promise<DesignMcpRevokeTokenResponse>;
  authenticate(bearer: string): Promise<McpSubject>;
  resolveCredential: DesignToolHost['resolveCredential'];
  /** Lock and validate the original PAT in the publication transaction. */
  lockForPublication(tx: Queryable, binding: McpBinding<'design_write_entry'>): Promise<void>;
}

export function createMcpCredentials(_deps: {
  db: TransactionalDb; authority: DesignAuthority; resources: DesignResources;
}): McpCredentials {
  throw new CloudError('SERVICE_UNAVAILABLE', 'External MCP credentials unavailable');
}
