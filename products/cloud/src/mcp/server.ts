import { hostedDiscoverySchema } from './hosted-discovery-schema.ts';
import { htmlPublishTool, htmlWorkflow } from '../../shared/html-community-mcp.ts';
import { isHtmlCommunityPublishCall } from './html-community-tools.ts';
import { publicToolName } from '../../shared/public-names.mjs';
import { publishApprovalMcpResult, publishApprovalRetry } from '../../shared/mcp-publish-approval.ts';
import { imageUploadBranches, imageUploadFields } from '../../shared/mcp-image-upload.ts';
import { externalBillingTools, externalMediaTools, mediaApprovalGuide, mediaBatchGuidance, mediaUseName } from '../../shared/external-media-mcp.ts';
import { externalGameTools } from '../../shared/external-game-mcp.ts';
import { externalCatalogTools } from '../../shared/external-social-catalog-mcp.ts'; const [externalSocialCatalogTool] = externalCatalogTools;
import { withQuoteAction } from './media-quote-schema.ts';
import { assetUseTool } from '../../shared/cloud-asset-tools.ts';
import { CLIENT_CAPABILITIES_META_KEY, Server, inputRequired, type RequestId } from '@modelcontextprotocol/server';
import { createToolRegistry } from '../../shared/mcp-registry.ts';
import { cloudMcpLocalMigrationInstructions, cloudMcpPostAuthorizationInstructions } from '../../shared/integration.ts';
import { wechatGameTool, gameCustomizeTool } from '../../shared/game-tools.ts';
import { cloudPhase1Tools } from '../../shared/cloud-phase1-tools.ts';
import { finalVideoTool, validateInput } from '../../shared/phase1-tools.ts';
import { VERSION } from '../../shared/version.ts';
import { hasScope, type AuthContext } from '../contracts/auth.ts';
import { listCloudMcpResources, readCloudMcpResource, type McpTemplatePresentation } from './resources.ts';
import { CloudError } from '../contracts/errors.ts';
import { elapsedSecondsSince, normalizeProductLabel, recordMcpToolCall, recordMcpToolOutcome, resolveMcpCallerSource } from '../observability/metrics.ts';
import {
  extractRejectedField,
  sanitizeLogErrorMessage,
  type Logger,
} from '../infra/logger.ts';
import { canDiscoverExternalGameTool, type ExternalGameProjectTool } from '../services/external-game-projects.ts';
import { canDiscoverExternalSocialCatalogTool } from './social-template-catalog.ts';
import { formatErrorResult, type McpToolDispatcher } from './tool-dispatcher.ts';
import { pilotTurnTools } from './pilot-turn-tools.ts';
import type { PilotShelfRevisions } from '../auth/pilot-turn-token.ts';
import { runtimeEnv } from '../../shared/runtime-env.ts';

export interface McpSessionState {
  sessionId: string;
  workspaceId: string;
  userId: string;
  protocolVersion: string;
  clientInfo?: { name?: string; version?: string };
  supportsMcpAppsUi: boolean;
  templatePresentationUri?: string;
  boundSessionId?: string;
  boundProjectId?: string;
  createdAt: number;
  lastSeenAt: number;
}

export interface CreatePerRequestMcpServerOptions {
  hostedOpenGame?: boolean;
  externalGameTool?: ExternalGameProjectTool;
  auth: AuthContext;
  sessionState: McpSessionState | null;
  dispatcher: McpToolDispatcher;
  trackRequest?: (id: RequestId) => { signal: AbortSignal; release: () => void };
  publicOrigin: string;
  product?: string;
  logger?: Logger;
  templatePresentation?: McpTemplatePresentation | null;
  onBindSelection?: (selection: { projectId: string; sessionId: string }) => Promise<void> | void;
  synthetic?: boolean;
  /** The validated Shelf revision headers of this request (Pilot turns only). */
  shelfRevisions?: PilotShelfRevisions;
}

let cachedTemplatePresentation: McpTemplatePresentation | null | undefined;
let cachedShowTemplateRecommendations:
  | ((
      presentation: McpTemplatePresentation,
      args: { templateIds: string[]; onboarding?: boolean; language?: string },
    ) => Record<string, unknown> & { recommendationId: string; onboarding?: boolean })
  | null = null;

/**
 * Lazily loads optional prebuilt template recommendation presentation assets at runtime
 * without creating a static compile-time dependency on legacy `template-library.ts`/`hyperframes.ts`.
 */
export async function loadOptionalTemplatePresentation(): Promise<McpTemplatePresentation | null> {
  if (cachedTemplatePresentation !== undefined) return cachedTemplatePresentation;
  if (runtimeEnv.get('templateCards') === '0') {
    cachedTemplatePresentation = null;
    return null;
  }
  try {
    const modPath = '../../shared/mcp-template-recommendations' + '.ts';
    const mod = (await import(modPath)) as {
      loadTemplatePresentation: () => McpTemplatePresentation;
      showTemplateRecommendations: (
        presentation: McpTemplatePresentation,
        args: { templateIds: string[]; onboarding?: boolean; language?: string },
      ) => Record<string, unknown> & { recommendationId: string; onboarding?: boolean };
    };
    cachedShowTemplateRecommendations = mod.showTemplateRecommendations;
    cachedTemplatePresentation = mod.loadTemplatePresentation();
  } catch {
    cachedTemplatePresentation = null;
  }
  return cachedTemplatePresentation;
}

export function getCachedTemplatePresentation(): McpTemplatePresentation | null {
  return cachedTemplatePresentation ?? null;
}

export function getTemplateRecommendationRenderer() {
  return cachedShowTemplateRecommendations;
}

export function detectMcpAppsUiSupport(capabilities: unknown): boolean {
  if (!capabilities || typeof capabilities !== 'object') return false;
  const extensions = (capabilities as Record<string, unknown>).extensions;
  if (!extensions || typeof extensions !== 'object') return false;
  const ui = (extensions as Record<string, unknown>)['io.modelcontextprotocol/ui'];
  if (!ui || typeof ui !== 'object') return false;
  const mimeTypes = (ui as Record<string, unknown>).mimeTypes;
  return Array.isArray(mimeTypes) && mimeTypes.includes('text/html;profile=mcp-app');
}

const mediaToolDefinitions = externalMediaTools.map(({ name, description, actions, fields }) => {
  const tool = name === assetUseTool.name ? assetUseTool : cloudPhase1Tools().find(entry => entry.name === name)!;
  const properties = Object.fromEntries(Object.entries(tool.inputSchema.properties as Record<string, unknown>)
    .filter(([key]) => fields.includes(key)));
  const inputSchema = {
    type: 'object', required: ['action'], additionalProperties: false,
    properties: { action: { enum: actions }, ...properties, ...(name === assetUseTool.name ? imageUploadFields : {}) },
    ...(name === assetUseTool.name ? {
      oneOf: [...assetUseTool.inputSchema.oneOf.filter(branch => actions.includes(branch.properties.action.enum[0])), ...imageUploadBranches],
    } : {}),
  };
  const annotations = name === 'openmotion_media_use'
    ? { readOnlyHint: true, openWorldHint: true }
    : tool.annotations;
  return { ...tool, description, inputSchema: actions.includes('estimate') ? withQuoteAction(inputSchema) : inputSchema, annotations };
});

function discoverExternalTools(auth: AuthContext, htmlAgent: boolean) {
  if (!hasScope(auth, 'mcp:tools')) return [];
  const assetsRead = hasScope(auth, 'assets:read');
  return [
    ...mediaToolDefinitions.filter(tool => assetsRead
      || (tool.name === assetUseTool.name && (hasScope(auth, 'media:generate') || hasScope(auth, 'assets:write')))),
    ...(assetsRead ? externalBillingTools : []),
    ...externalGameTools.filter(tool => canDiscoverExternalGameTool(auth, tool.name)),
    ...(canDiscoverExternalSocialCatalogTool(auth) ? [externalSocialCatalogTool] : []),
    ...(htmlAgent && (hasScope(auth, 'projects:read') || hasScope(auth, 'projects:write')) ? [htmlPublishTool] : []),
  ];
}

// Keep tool-specific details in tools/list. Claude Code truncates server instructions at 4096 characters.
function hostedInstructions(tools: readonly { name: string }[]) {
  if (!tools.length) return [];
  const names = new Set(tools.map(tool => tool.name));
  const guidance: string[] = [];
  if (names.has(mediaUseName)) {
    guidance.push(
      `Before generating media, call get_balance_and_plans first, then ${mediaUseName} action=inspect and action=models for eligible live models and supported settings.`,
      mediaApprovalGuide,
    );
  } else if (names.has(assetUseTool.name)) {
    guidance.push('Do not start paid generation without a price quote and explicit user approval. Request access to media discovery and estimates first.');
  }
  if (names.has('opendesign_studio_action')) {
    guidance.push('For TV production, preview the quote with stage_produce params.dryRun=true. Run a quoteId only after explicit user confirmation.');
  }
  if (names.has('opendesign_present')) {
    guidance.push('For previews, open the returned studioUrl locally or give the user a clickable link. Use opendesign_present for public sharing only on explicit request. Publishing or stopping a link requires Studio approval.');
  }
  if (names.has('opendesign_publish')) {
    guidance.push('Before using opendesign_publish, read opendesign://workflow/html-community/start. Publish, submit or withdraw only with browser approval.');
  }
  if (names.has('opendesign_present') || names.has('opendesign_publish')) {
    guidance.push('On PUBLISH_APPROVAL_REQUIRED, give the user approvalUrl. Only after approval retry the unchanged call with top-level approvalId.');
  }
  if (names.has('opendesign_project_read')) {
    guidance.push('For existing projects, call opendesign_project_read first to get the projectId and current version or revision.');
  }
  guidance.push('Check isError even on HTTP 200. Read structuredContent.error for code, status, message, applied and retryable. Never automatically retry a non-retryable or uncertain operation. Reuse requestId only for identical retries.');
  if (names.has(assetUseTool.name)) guidance.push(mediaBatchGuidance);
  return guidance;
}

/**
 * Constructs a lightweight per-request `@modelcontextprotocol/server@2.4.0` `Server`
 * hydrated with `(auth, sessionState)` so multi-replica `api` pods need ZERO sticky sessions
 * while preserving negotiated MCP Apps UI extensions and HostContext.
 */
export function createPerRequestMcpServer(options: CreatePerRequestMcpServerOptions): Server {
  const supportsUi = !options.hostedOpenGame && options.sessionState?.supportsMcpAppsUi === true;
  const templatePresentation = supportsUi
    ? (options.templatePresentation ?? getCachedTemplatePresentation())
    : null;

  const extensions = supportsUi
    ? [...(templatePresentation ? [templatePresentation.tool] : []), finalVideoTool]
    : [];

  const htmlAgent = options.dispatcher.supportsHtmlAgent;
  const allowResources = !options.hostedOpenGame || htmlAgent;
  const htmlOnly = options.hostedOpenGame && htmlAgent;
  const registry = createToolRegistry(cloudPhase1Tools(options.publicOrigin), 'phase1-cloud', [
    ...(options.dispatcher.supportsWechatPublish ? [wechatGameTool] : []),
    ...(options.dispatcher.supportsGameCustomize ? [gameCustomizeTool] : []),
    ...(htmlAgent ? [htmlPublishTool] : []),
    ...extensions,
  ]);
  // A cloud Pilot turn gets the 11 cloud-safe Kernel v2 workspace tools (Game, Design, Motion, Catalog, Workspace
  // Assets, Presentation, and Publish). The conversation's project table decides which games/designs those tools may
  // touch (OPEND-6489). Pilot owns the 7 built-in media/job/search tools (`opendesign_discover`,
  // `opendesign_capability_run`, `opendesign_job_read`, `opendesign_job_write`, `opendesign_image_search`,
  // `opendesign_image_import`, `opendesign_web_search`), which are strictly excluded here to avoid `mcp__app__*` collisions.
  const pilotTurn = options.auth.authMethod === 'pilot_turn' ? options.auth.pilotTurn : undefined;
  const tools = options.hostedOpenGame
    ? discoverExternalTools(options.auth, htmlAgent)
    : pilotTurn
      ? pilotTurnTools(registry.tools, options.dispatcher.supportsHtmlCommunity)
      : [
          ...registry.tools,
          ...(hasScope(options.auth, 'assets:read') ? externalBillingTools : []),
        ];
  const envLine = `Connected cloud server origin: ${options.publicOrigin.replace(/\/+$/, '')} (workspace: ${options.auth.workspaceId}, auth: ${options.auth.authMode}).`;
  const instructions = (pilotTurn
    ? [
        envLine,
        'Motion tools read Skills and templates and create, edit, preview and export Motion video projects in this workspace.',
        'Game and Design tools act only on projects mounted in this conversation, read-only for referenced projects, and read the Shelf revisions named by the X-Shelf-Revisions header.',
        'Workspace asset and presentation tools inspect/index library assets and return Studio preview handoffs; multimodal generation, async job, web search, and internet/stock image search & import tools are provided natively by the session runtime.',
      ]
    : options.hostedOpenGame ? [envLine, ...hostedInstructions(tools)] : [
        registry.instructions,
        envLine,
        cloudMcpLocalMigrationInstructions(options.publicOrigin),
        cloudMcpPostAuthorizationInstructions(options.publicOrigin),
      ]).filter(Boolean).join('\n\n');

  const server = new Server(
    {
      name: options.hostedOpenGame ? 'opendesign' : 'openmotion',
      title: options.hostedOpenGame ? 'OpenDesign' : 'OpenMotion',
      version: VERSION,
    },
    {
      capabilities: {
        tools: {},
        ...(allowResources ? { resources: {} } : {}),
      },
      instructions,
    },
  );

  server.setRequestHandler('tools/list', async () => {
    return {
      tools: tools.map((tool) => ({
        name: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: (options.hostedOpenGame ? hostedDiscoverySchema(tool.inputSchema) : tool.inputSchema) as { type: 'object'; [key: string]: unknown },
        annotations: tool.annotations,
        ...('_meta' in tool && tool._meta ? { _meta: tool._meta } : {}),
      })),
    };
  });

  server.setRequestHandler('tools/call', async (request, { mcpReq, http }) => {
    const startedNs = process.hrtime.bigint();
    let args = request.params.arguments ?? {};
    const name = publicToolName(request.params.name);
    const callerSource = resolveMcpCallerSource(options.auth.authMethod);
    const product = normalizeProductLabel(options.product);
    const retry = publishApprovalRetry({
      requestState: mcpReq.requestState(), inputResponses: mcpReq.inputResponses,
      droppedInputResponseKeys: mcpReq.droppedInputResponseKeys,
    });
    const htmlPublish = htmlAgent && isHtmlCommunityPublishCall(name, args);
    const legacyPublish = (name === 'openmotion_assets_use' || name === 'openmotion_assets') && args.action === 'web_publish';
    const hostedPublish = options.hostedOpenGame && name === 'opendesign_present' && args.target === 'share';
    if ((legacyPublish || hostedPublish || htmlPublish) && retry?.cancelled) {
      recordMcpToolCall({ tool: name, outcome: 'error', durationSeconds: elapsedSecondsSince(startedNs) });
      recordMcpToolOutcome({ product, callerSource, outcome: 'error', failureCode: 'policy_blocked' });
      return { isError: true, content: [{ type: 'text', text: 'Publication approval was cancelled.' }] };
    }
    if (retry?.approvalId) {
      if (hostedPublish || htmlPublish) args = { ...args, approvalId: retry.approvalId };
      if (legacyPublish && args.webPublish && typeof args.webPublish === 'object' && !Array.isArray(args.webPublish)) {
        args = { ...args, webPublish: { ...args.webPublish, approvalId: retry.approvalId } };
      }
    }
    const gameTool = options.hostedOpenGame && externalGameTools.find(tool => tool.name === request.params.name);
    const billingTool = options.hostedOpenGame && externalBillingTools.find(tool => tool.name === request.params.name);
    if (options.hostedOpenGame) {
      const hostedToolName = request.params.name;
      const validatedTool = mediaToolDefinitions.find(entry => entry.name === hostedToolName)
        ?? (hostedToolName === externalSocialCatalogTool.name ? externalSocialCatalogTool : undefined);
      if (validatedTool) {
        try {
          validateInput(validatedTool.inputSchema, request.params.arguments ?? {});
        } catch (error) {
          const durationSec = elapsedSecondsSince(startedNs);
          recordMcpToolCall({ tool: name, outcome: 'error', durationSeconds: durationSec });
          recordMcpToolOutcome({ product, callerSource, outcome: 'error', failureCode: 'invalid_input' });
          const rejectedField = extractRejectedField(error);
          options.logger?.warn('mcp_tool_invalid_input', {
            event: 'invalid_input', product, caller_source: callerSource, route: '/mcp', tool: name,
            failure_code: 'invalid_input', ...(rejectedField ? { rejected_field: rejectedField } : {}),
            error_message: sanitizeLogErrorMessage(error), duration_ms: Math.round(durationSec * 1000),
            ...(options.sessionState?.sessionId ? { session_id: options.sessionState.sessionId } : {}),
          });
          return formatErrorResult(error);
        }
      } else if (billingTool) {
        try {
          validateInput(billingTool.inputSchema, request.params.arguments ?? {});
        } catch (error) {
          recordMcpToolCall({
            tool: name,
            outcome: 'error',
            durationSeconds: elapsedSecondsSince(startedNs),
          });
          return formatErrorResult(error);
        }
      } else if (!gameTool && !htmlPublish) {
        recordMcpToolCall({ tool: name, outcome: 'error', durationSeconds: elapsedSecondsSince(startedNs) });
        recordMcpToolOutcome({ product, callerSource, outcome: 'error', failureCode: 'not_found' });
        return formatErrorResult(new CloudError('NOT_FOUND', 'Unknown hosted OpenGame tool.', { applied: false }));
      }
    }
    const tracked = options.trackRequest?.(mcpReq.id);
    const signals = [mcpReq.signal];
    if (http?.req) signals.push(http.req.signal);
    if (tracked) signals.push(tracked.signal);
    const result = await options.dispatcher.dispatch(
      request.params.name,
      args,
      {
        auth: options.auth,
        signal: AbortSignal.any(signals),
        clientName: options.sessionState?.clientInfo?.name,
        boundSessionId: options.sessionState?.boundSessionId,
        boundProjectId: options.sessionState?.boundProjectId,
        ...(options.sessionState?.clientInfo ? { clientInfo: options.sessionState.clientInfo } : {}),
        supportsMcpAppsUi: supportsUi,
        templatePresentation,
        renderTemplateRecommendations: cachedShowTemplateRecommendations ?? undefined,
        onBindSelection: options.onBindSelection,
        ...(options.synthetic ? { synthetic: true } : {}),
        ...(gameTool ? { externalGame: { definition: gameTool, call: options.externalGameTool } } : {}),
        ...(options.shelfRevisions ? { shelfRevisions: options.shelfRevisions } : {}),
      },
    ).finally(tracked?.release);
    const approval = publishApprovalMcpResult(result.structuredContent, (mcpReq.envelope as Record<string, unknown> | undefined)?.[CLIENT_CAPABILITIES_META_KEY]);
    if (approval?.resultType === 'input_required') {
      const { message, url } = approval.inputRequests.publish_approval.params;
      return inputRequired({ requestState: approval.requestState, inputRequests: { publish_approval: inputRequired.elicitUrl({ message, url }) } });
    }
    return result;
  });

  if (!allowResources) return server;

  server.setRequestHandler('resources/list', async () => {
    return {
      resources: [
        ...(htmlOnly ? [] : listCloudMcpResources({ templatePresentation })),
        ...(htmlAgent ? [htmlWorkflow] : []),
      ],
    };
  });

  server.setRequestHandler('resources/read', async (request) => {
    if (request.params.uri === htmlWorkflow.uri ? !htmlAgent : htmlOnly) {
      throw new CloudError('NOT_FOUND', 'Unknown resource.', { status: 404 });
    }
    const content = await readCloudMcpResource(request.params.uri, {
      templatePresentation,
      publicOrigin: options.publicOrigin,
    });
    return { contents: [content] };
  });

  return server;
}
