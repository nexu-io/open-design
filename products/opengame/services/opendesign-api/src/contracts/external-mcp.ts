import type { DesignMcpFailure, DesignMcpTools } from '@open-design/contracts';
import type { createDesignIntegration } from '../auth/integration.js';
import type { DesignToolBinding } from '../auth/tools.js';

/** Fixed by the server, never reconstructed from tool arguments. */
export type McpSubject = Pick<DesignToolBinding,
  'credentialId' | 'credentialRevision' | 'authUserId' | 'appUserId' |
  'workspaceId' | 'workspaceMemberId' | 'projectId'>;

export type McpToolName = keyof DesignMcpTools;
export type McpBinding<K extends McpToolName = McpToolName> = {
  [Name in K]: McpSubject & {
    readonly source: 'mcp';
    readonly credentialKind: 'mcp';
    readonly tool: Name;
    readonly action: Name extends 'design_write_entry' ? 'project.write' : 'project.read';
  }
}[K];

export type McpBindTool = ReturnType<typeof createDesignIntegration>['bindTool'];

/** Safe failure payload only. Never forward a raw storage or authority error. */
export class ExternalMcpError extends Error {
  constructor(readonly failure: DesignMcpFailure) {
    super(failure.error.code);
  }
}
