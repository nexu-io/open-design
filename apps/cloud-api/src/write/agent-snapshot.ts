import type { DesignMcpWriteInput, DesignMcpWriteResult } from '@open-design/contracts';
import type { McpCredentials } from '../auth/mcp-credentials.js';
import { CloudError } from '../contracts/errors.js';
import type { McpBindTool } from '../contracts/external-mcp.js';
import type { Queryable, TransactionalDb } from '../db/types.js';
import type { ShelfClient, ShelfWriteResult } from '../shelf/client.js';
import type { McpRequests, McpWriteBinding } from './mcp-requests.js';

/** No blob preparation, deletes or caller-provided receipt. Invoke beforePost after serialization. */
export interface AgentShelf extends Pick<ShelfClient, 'listFiles'> {
  commitEntry(input: {
    projectId: string; requestId: string; baseRevision: string; path: string; content: string;
    beforePost: () => Promise<void>;
  }): Promise<ShelfWriteResult>;
}

export interface AgentSnapshotDeps {
  db: TransactionalDb;
  shelf: AgentShelf;
  bindTool: McpBindTool;
  credentials: Pick<McpCredentials, 'resolveCredential' | 'lockForPublication'>;
  requests: McpRequests;
  recordSuccess(tx: Queryable, binding: McpWriteBinding,
    result: DesignMcpWriteResult): Promise<void>;
}

/** Server-only. Derive authorization from the binding and guard the actual Shelf POST. */
export async function commitSnapshot(
  _deps: AgentSnapshotDeps, _binding: McpWriteBinding, _input: Readonly<DesignMcpWriteInput>,
): Promise<DesignMcpWriteResult> {
  throw new CloudError('SERVICE_UNAVAILABLE', 'Agent snapshot unavailable');
}
