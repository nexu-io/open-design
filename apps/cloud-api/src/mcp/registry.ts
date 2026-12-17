import type { DesignMcpTools, DesignMcpWriteInput } from '@open-design/contracts';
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

export const requestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const revisionPattern = /^(?:0|[1-9][0-9]{0,18})$/;

function invalid(): never {
  throw new CloudError('INVALID_ARGUMENT', 'Invalid tool arguments');
}

function argumentsObject(args: unknown): asserts args is Record<string, unknown> {
  if (!args || typeof args !== 'object' || Array.isArray(args) || Object.getPrototypeOf(args) !== Object.prototype) invalid();
}

function readInput(args: unknown): Record<string, never> {
  argumentsObject(args);
  if (Object.keys(args).length) invalid();
  return {};
}

function writeInput(args: unknown): DesignMcpWriteInput {
  argumentsObject(args);
  const { requestId, expectedRevision, path, content } = args;
  if (Object.keys(args).length !== 4 || typeof requestId !== 'string' || !requestIdPattern.test(requestId) ||
      typeof expectedRevision !== 'string' || !revisionPattern.test(expectedRevision) ||
      BigInt(expectedRevision) > 9223372036854775807n ||
      typeof path !== 'string' || !/\.(?:html?|md|markdown)$/i.test(path) ||
      /[\\\p{Cc}\p{Cs}]/u.test(path) || /^ *[a-z][a-z0-9+.-]*:/i.test(path) ||
      path.split('/').some(part => !part || part === '.' || part === '..') ||
      typeof content !== 'string' || !content || /[\0\p{Cs}]/u.test(content)) invalid();
  if (Buffer.byteLength(content) > 262144) throw new CloudError('PAYLOAD_TOO_LARGE', 'Entry too large');
  return { requestId, expectedRevision, path, content };
}

export const toolNames = ['design_get_state', 'design_read_entry', 'design_write_entry'] as const;

type Registrations = {
  [K in McpToolName]: {
    visible(): Promise<boolean>;
    call(args: unknown): Promise<DesignMcpTools[K]['output']>;
  };
};

export function createMcpRegistry(deps: {
  subject: McpSubject;
  bindTool: McpBindTool;
  resolveCredential: McpCredentials['resolveCredential'];
  handlers: McpHandlers;
}): McpRegistry {
  const { subject, bindTool, resolveCredential, handlers } = deps;
  const { credentialId, credentialRevision, authUserId, appUserId, workspaceId, workspaceMemberId, projectId } = subject;
  const common = { credentialId, credentialRevision, authUserId, appUserId, workspaceId, workspaceMemberId,
    projectId, source: 'mcp', credentialKind: 'mcp' } as const;
  // Project edit already checks visibility, ownership and writability. Check the additional
  // read scope on the same fresh principal, using A's exact read tool/action pair.
  const read = Object.freeze({ workspaceId, expectedMemberId: workspaceMemberId, projectId, action: 'project.read' } as const);
  const resolveWriter: McpCredentials['resolveCredential'] = async (...args) => {
    const principal = await resolveCredential(...args);
    if (!principal) return null;
    return {
      ...principal,
      allowsTool: (source, tool, request) => principal.allowsTool(source, tool, request) === true &&
        principal.allows(read) === true && principal.allowsTool('mcp', 'design_read_entry', read) === true,
    };
  };

  function register<K extends McpToolName>(
    binding: McpBinding<K>, validate: (args: unknown) => DesignMcpTools[K]['input'],
    handler: McpHandlers[K], select: (result: DesignMcpTools[K]['output']) => DesignMcpTools[K]['output'],
  ) {
    const access = bindTool(Object.freeze(binding), binding.action === 'project.write' ? resolveWriter : resolveCredential);
    return {
      async visible() {
        return typeof handler === 'function' && await access.visible();
      },
      async call(args: unknown) {
        if (typeof handler !== 'function') throw new CloudError('NOT_FOUND', 'Unknown tool');
        const input = validate(args);
        return access.run(async grant => select(await handler(binding, input, grant)));
      },
    };
  }

  const registrations: Registrations = {
    design_get_state: register<'design_get_state'>(
      { ...common, tool: 'design_get_state', action: 'project.read' }, readInput, handlers.design_get_state,
      ({ projectId, entryPath, headRevision, currentVersionId, versionCount }) =>
        ({ projectId, entryPath, headRevision, currentVersionId, versionCount })),
    design_read_entry: register<'design_read_entry'>(
      { ...common, tool: 'design_read_entry', action: 'project.read' }, readInput, handlers.design_read_entry,
      ({ projectId, versionId, revision, path, content }) => ({ projectId, versionId, revision, path, content })),
    design_write_entry: register<'design_write_entry'>(
      { ...common, tool: 'design_write_entry', action: 'project.write' }, writeInput, handlers.design_write_entry,
      ({ projectId, requestId, versionId, revision, idempotentReplay }) =>
        ({ projectId, requestId, versionId, revision, idempotentReplay })),
  };
  return {
    async list() {
      const names: McpToolName[] = [];
      for (const name of toolNames) if (await registrations[name].visible()) names.push(name);
      return names;
    },
    async call<K extends McpToolName>(tool: K, args: unknown) {
      if (!toolNames.includes(tool)) throw new CloudError('NOT_FOUND', 'Unknown tool');
      return registrations[tool].call(args);
    },
  };
}

/** C1 consumes this optional runtime dependency. F supplies handlers only after A/B/D1. */
export interface McpEndpoint {
  /** Additional trusted TLS terminators, identified by immediate peer CIDR. */
  trustedProxyCidrs?: readonly string[];
  credentials: Pick<McpCredentials, 'authenticate' | 'resolveCredential'>;
  bindTool: McpBindTool;
  handlers: McpHandlers;
}
