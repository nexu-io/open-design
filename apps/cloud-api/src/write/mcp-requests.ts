import type { DesignMcpErrorCode, DesignMcpWriteInput, DesignMcpWriteResult } from '@open-design/contracts';
import { CloudError } from '../contracts/errors.js';
import type { McpBinding } from '../contracts/external-mcp.js';
import type { Queryable, TransactionalDb } from '../db/types.js';

export type McpWriteBinding = McpBinding<'design_write_entry'>;

export interface McpRequestLease {
  readonly binding: McpWriteBinding;
  readonly requestId: string;
  readonly key: string;
  readonly expectedRevision: string;
  readonly payloadSha256: string;
  readonly generation: string;
  readonly expiresAt: Date;
}

export type McpClaim =
  | { state: 'acquired' | 'recovering'; lease: McpRequestLease }
  | { state: 'completed'; result: DesignMcpWriteResult & { idempotentReplay: true } };

export type McpFailureEvidence = { code: DesignMcpErrorCode } & (
  | { outcome: 'not_applied' }
  | { outcome: 'unknown' }
  | { outcome: 'committed'; shelfRevision: string }
);

export interface McpRequests {
  /** Short, independent transaction. Authenticate before looking up a request. */
  claim(binding: McpWriteBinding, input: Readonly<DesignMcpWriteInput>): Promise<McpClaim>;
  /** Recheck the generation under the project lock, including immediately before dispatch. */
  assertHeld(tx: Queryable, lease: McpRequestLease): Promise<void>;
  complete(tx: Queryable, lease: McpRequestLease, result: DesignMcpWriteResult): Promise<void>;
  /** After rollback, preserve any existing success and fence an uncertain Shelf head. */
  fail(lease: McpRequestLease, evidence: McpFailureEvidence): Promise<void>;
  /** For all writers. Only the matching live holder may resume a pending project. */
  assertWritable(tx: Queryable, projectId: string, lease?: McpRequestLease): Promise<void>;
}

export function createMcpRequests(_db: TransactionalDb): McpRequests {
  throw new CloudError('SERVICE_UNAVAILABLE', 'External MCP request store unavailable');
}

/** B calls this under the project lock for non-MCP writes, before any receipt lookup.
 * D1 implements the fence before F can enable MCP. No MCP writers exist in the base. */
export async function guardOtherWrite(_tx: Queryable, _write: {
  projectId: string; requestId: string; source: 'manual' | 'visual' | 'restore' | 'agent';
  agentRevision?: string;
}): Promise<void> {}
