import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { codexBearer, registerTurn, turnEnvironment, turnHeaders } from '../local-auth.ts';
import { buildExternalAgentEnv } from './environment.ts';
import { runCommand, spawnManaged as spawn, stopChild } from '../child-processes.ts';
import { currentTextTarget, describeTextTarget, type TextRoute } from './text-target.ts';
import { hasTextHistory, type CreateSessionInput, type UpdateAgentSessionPatch } from '../../../../packages/opentv-shared/agent-session-utils.ts';
import { activeCharge, chargeDetail, chargeScope, chargeSnapshot, withOriginalSettings, type ChargeSnapshot } from './charge.ts';
import { agentModelRequest, agentProviderModelId } from '../../../../packages/opentv-shared/agent-model-id.ts';
import { AgentImportError, importTurnFiles, requestedVideoVersions, requiresConfirmation, turnAuthorization, workflowPreflight } from './turn-policy.ts';
import { actionBlockMessage, generationLabel, mayUseCredits } from '../../../../packages/opentv-shared/agent-action.ts';
import { assertValidMediaInputs } from '../media/validate-media.ts';
import type { OpenTvAgentTool } from './pi-contract.ts';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readdir, readFile, rmdir, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { setImmediate as yieldToEventLoop } from 'node:timers/promises';
import { parseWorkflowScope } from '../../../../packages/opentv-shared/workflow-scope.ts';
import { ensureNonOverlappingLayout } from '../../../../packages/opentv-shared/canvas-graph.ts';
import { fileURLToPath } from 'node:url';
import { parseDocument } from 'yaml';
import { WORKFLOW_TEMPLATE_CATEGORIES } from '../../../../packages/opentv-shared/types.ts';
import type {
  AgentApproval,
  AgentChoiceCardResponse,
  AgentFileOperation,
  AgentFollowUpMode,
  AgentMessagePhase,
  AgentPermissionMode,
  AgentPlanEntry,
  AgentToolEvent,
  AgentTurnActivity,
  AgentTurnFeedback,
  AgentUsage,
} from '../../../../packages/opentv-shared/agent-types.ts';
import {
  buildUnifiedDiffPreview,
  classifyAgentErrorCode,
  classifyAgentTool,
  extractChoiceCardFromText,
  hasStreamingChoiceCardFence,
  normalizeOpenTvToolName,
  resolveLegacyCanvasId,
  sessionBelongsToCanvas,
  stripStreamingChoiceCardFence,
  summarizeAgentSession,
} from '../../../../packages/opentv-shared/agent-utils.ts';
import { readCommittedModel } from '../agent-models/engine/index.ts';
import { requiresSpecializedModel } from '../../../../packages/opentv-shared/account-models.ts';
import { listNativeModels } from './model-catalog.ts';
import { isModelAvailable, NODE_RESOLUTIONS } from '../../../../packages/opentv-shared/model-capabilities.ts';
import { DEFAULT_MODEL_BY_MODALITY, resolveModelAlias } from '../../../../packages/opentv-shared/model-presets.ts';
import type {
  AgentExecutionMode,
  AgentExplicitSettings,
  AgentMessage,
  AgentQueuedMessage,
  AgentSession,
  AgentTaskSummary,
  AgentToolCall,
  AspectRatio,
  AssetCategory,
  AssetRef,
  CanvasDocument,
  CanvasEdge,
  CanvasNode,
  LocalAgentInfo,
  MentionItem,
  NodeType,
  StoryEntity,
} from '../../../../packages/opentv-shared/types.ts';
import { emitEvent } from '../events.ts';
import { DEFAULT_MCP_TOOL_TIMEOUT_SEC, resolveElectronHelperBinary } from '../mcp/hosts.ts';
import { mcpArgs } from '../paths.ts';
import { redactSecrets } from '../mcp/doctor.ts';
import { READ_TOOL_RESULT } from './turn-progress.ts';
import { loadCreativeSopBundle } from '../remake/creative-sop.ts';
import { ffmpegMedia } from '../media/ffmpeg.ts';
import { storedAsset } from '../projects/asset-paths.ts';
import { extractProjectEntities } from '../projects/entities.ts';
import { CanvasRevisionConflictError, computeCanvasRevision, ProjectStore, readJsonFile, sanitizeId, writeJsonAtomic } from '../projects/store.ts';
import {
  audioTrackForBinding,
  loadGraphModels,
  modelUpdateModes,
  normalizeCanvasMedia,
  prepareAudioModelUpdate,
  reconcileAudioNodeModelUpdate,
} from '../projects/account-models.ts';
import { RUNTIME_SESSIONS, SESSION_DIRECTORIES } from '../projects/session-files.ts';
import { TemplateStore } from '../projects/templates.ts';
import { getSkillStore, SkillStore } from '../skills/store.ts';
import type { ChatMessage, ChatToolDefinition } from '../providers/atlascloud.ts';
import { WorkspaceUnavailableError } from '../providers/opendesign.ts';
import { AgentTurnError } from './turn-error.ts';
import { NO_FINAL_ANSWER, TurnSummary } from './turn-summary.ts';
import { LinkError, storedLinkBilling } from '../providers/link.ts';
import {
  createWorkflowProviderAdapter,
  getProviderService,
  ProviderService,
} from '../providers/store.ts';
import { NodeValidationError, WorkflowExecutor } from '../workflows/executor.ts';
import { singleProjectInputs } from '../projects/source-access.ts';
import {
  AcpBootstrapError,
  runAcpAdapter,
  runAgyStreamJsonAdapter,
  runClaudeStreamAdapter,
  runCliFallbackAdapter,
  runCodexTurnAdapter,
  runPiRpcAdapter,
  type AcpMcpServerEntry,
  type AdapterLiveHandle,
  type ProviderAdapterCallbacks,
} from './adapters.ts';
import {
  agentInvocation, discoverLocalAgents, getBuiltinAgentDef, resolveAgentIdAlias, resolveDiscoveredAgentBinary,
} from './discovery.ts';
import { AgentSettingsConflict, compactDecisions, resolveTurnDecisions } from './turn-decisions.ts';
import { canvasWrites, computeStructuralCanvasRevision, TurnGuard } from './turn-guard.ts';
import { portraitChecks, summarizeNode } from './model-context.ts';
import { buildTurnContext, TURN_GUIDANCE } from './turn-context.ts';
import { buildDshHeadlessArgs, parseDshOutputLine } from './dsh-recovery.ts';
import { resolveTrackingBillingRoute, type TrackingBillingRoute } from '../../../../packages/opentv-shared/tracking-config.ts';
import type { OpenTvTracker, RequestTrackingContext } from '../tracking.ts';

function parseAgentModelTracking(rawModelId?: string) {
  const trimmed = rawModelId?.trim();
  if (!trimmed || trimmed === 'default') return {};
  if (trimmed.startsWith('opendesign:')) {
    return { modelId: trimmed.slice('opendesign:'.length), modelProvider: 'opendesign-account' };
  }
  const parsed = agentModelRequest(trimmed);
  return { modelId: parsed.model, modelProvider: parsed.providerId };
}

export class TurnInProgressError extends Error {}
export class SessionProviderMismatchError extends Error {
  constructor() {
    super('Select the new model and open a blank conversation before sending.');
  }
}

function runKey(projectId: string, sessionId: string) {
  return JSON.stringify([projectId, sessionId]);
}

export const NATIVE_AGENT_ID = 'opentv-native';

// Account owners are SHA-256 digests. Reserve a distinct, stable owner for offline work.
const LOCAL_SESSION_OWNER = 'local';
function nativeSessionOwner(identity?: { owner: string }) {
  return identity?.owner ?? LOCAL_SESSION_OWNER;
}

// The composer persists explicit selections with PATCH. A turn must not
// silently hand the saved conversation to another endpoint. Legacy bare IDs
// carry no provider identity, so only an exact match is safe for those.
function textProviderId(modelId: string) {
  return modelId.startsWith('opendesign:') ? 'opendesign-account' : agentModelRequest(modelId).providerId;
}

function checkSessionProvider(session: AgentSession, input: SendAgentMessageInput) {
  const agent = input.agentId ? resolveAgentIdAlias(input.agentId) : session.agentId;
  if (session.agentId !== NATIVE_AGENT_ID && agent !== NATIVE_AGENT_ID) return input;
  if (agent !== session.agentId) throw new SessionProviderMismatchError();
  const saved = session.modelId;
  if (!saved || saved === 'default') return input;
  if (input.modelId === undefined) return { ...input, modelId: saved };
  const requested = input.modelId;
  if (saved === requested) return input;
  if (typeof requested === 'string') {
    if (saved.startsWith('opendesign:') && requested.startsWith('opendesign:')) return input;
    const provider = /^byok:([^:]+):.+$/.exec(saved)?.[1];
    if (provider && /^byok:([^:]+):.+$/.exec(requested)?.[1] === provider) return input;
  }
  throw new SessionProviderMismatchError();
}

export class SessionCanvasMismatchError extends Error {
  readonly code = 'session_canvas_mismatch';
  readonly sessionId: string;
  readonly sessionCanvasId: string;
  readonly requestedCanvasId: string;

  constructor(sessionId: string, sessionCanvasId: string, requestedCanvasId: string) {
    super(
      `Agent session ${sessionId} is bound to canvas ${sessionCanvasId} and cannot run against canvas ${requestedCanvasId}`,
    );
    this.name = 'SessionCanvasMismatchError';
    this.sessionId = sessionId;
    this.sessionCanvasId = sessionCanvasId;
    this.requestedCanvasId = requestedCanvasId;
  }
}

const DEFAULT_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function conversationKey(session: AgentSession): string {
  return JSON.stringify([session.projectId, session.id, session.createdAt]);
}

export interface AgentRuntimeDeps {
  autoDetect?: () => boolean;
  projectStore: ProjectStore;
  providers?: ProviderService;
  executor?: WorkflowExecutor;
  templateStore?: TemplateStore;
  tracker?: OpenTvTracker;
  skillStore?: SkillStore;
  mcpUrl?: string;
  repoRoot?: string;
}

export class StaleAgentSelectionError extends Error {}
export class AgentTurnNotSavedError extends Error {}

type TurnReporter = (result: {
  executionTurnId: string;
  ttftMs?: number;
  workId: string;
  chatId: string;
  turnId: string;
  agentId: string;
  mode: AgentExecutionMode;
  modelId?: string;
  modelProvider?: string;
  billingRoute?: TrackingBillingRoute;
  toolCallCount: number;
  toolFailureCount: number;
  attachmentCount: number;
  isWorkModified: boolean;
  hadChoiceCard: boolean;
  hadApprovalCard: boolean;
  durationMs: number;
  outcome: 'success' | 'failure' | 'cancelled';
  error?: unknown;
}) => void;

interface QueuedTurnTelemetry {
  onTurnFinished?: TurnReporter;
  trackingContext?: RequestTrackingContext;
}

export interface SendAgentMessageInput {
  singleReference?: string;
  onTurnFinished?: TurnReporter;
  trackingContext?: RequestTrackingContext;
  content: string;
  canvasId?: string;
  agentId?: string;
  modelId?: string;
  reasoning?: string;
  mode?: AgentExecutionMode;
  permissionMode?: AgentPermissionMode;
  followUpMode?: AgentFollowUpMode;
  expectedRevision?: string;
  explicitSettings?: AgentExplicitSettings;
  mentions?: MentionItem[];
  skillIds?: string[];
  attachments?: AssetRef[];
  selectedNodeIds?: string[];
  choiceCardResponse?: AgentChoiceCardResponse;
  requestId?: string;
  receiptId?: string;
  stagePrompt?: string;
  mcpUrl?: string;
  signal?: AbortSignal;
}

interface ResolvedMentions {
  canvas?: CanvasDocument;
  contextLines: string[];
  textModelOverride?: string;
  preferredMediaModels: string[];
  localImagePaths: string[];
}

const ATTACHMENT_EXCERPT_MAX_BYTES = 16 * 1024;
const MAX_TURN_IMAGES = 8;
const MAX_CODEX_IMAGE_BYTES = 20 * 1024 * 1024;

function isExcerptTextFile(mimeType?: string, filename?: string): boolean {
  const mime = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (mime.startsWith('text/')) return true;
  if (
    /^application\/(?:json|javascript|typescript|xml|yaml|x-yaml|x-subrip|x-shellscript|x-python)$/i.test(
      mime,
    )
  ) {
    return true;
  }
  const ext = path.extname(filename || '').toLowerCase();
  return [
    '.txt',
    '.md',
    '.markdown',
    '.csv',
    '.fountain',
    '.srt',
    '.vtt',
    '.lrc',
    '.ass',
    '.ssa',
    '.json',
    '.yaml',
    '.yml',
    '.xml',
    '.toml',
    '.ts',
    '.tsx',
    '.js',
    '.jsx',
    '.mjs',
    '.cjs',
    '.py',
    '.sh',
    '.html',
    '.css',
    '.scss',
    '.sql',
    '.svg',
  ].includes(ext);
}

function isCodexLocalImageFile(mimeType?: string, filename?: string): boolean {
  const mime = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/jpg' || mime === 'image/webp' || mime === 'image/gif') {
    return true;
  }
  const ext = path.extname(filename || '').toLowerCase();
  return ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext);
}

function sliceUtf8Bytes(buf: Buffer, maxBytes: number): Buffer {
  if (buf.length <= maxBytes) return buf;
  let end = maxBytes;
  while (end > 0 && (buf[end] & 0xc0) === 0x80) {
    end -= 1;
  }
  return buf.subarray(0, end > 0 ? end : maxBytes);
}

interface PreparedTurn {
  authorizeText: (route: TextRoute) => Promise<void>;
  adaptation: boolean;
  canvas: CanvasDocument;
  guard: TurnGuard;
  turn: string;
  prior: AgentMessage[];
  projectDir: string;
  textModelOverride?: string;
  switchedModel?: string;
}

interface NativeToolOutput {
  result: unknown;
  fileOps?: AgentFileOperation[];
  nodeId?: string;
  plan?: AgentPlanEntry[];
}

const APPROVAL_TIMEOUT_MS = 120_000;

interface ActiveRunEntry {
  sessionId: string;
  projectId: string;
  session: AgentSession;
  abortController: AbortController;
  liveHandle?: AdapterLiveHandle;
  pendingApprovals: Map<string, (approved: boolean, remember?: boolean) => void>;
  promise: Promise<{ session: AgentSession; assistantMessage?: AgentMessage }>;
  stopped: boolean;
  guard: TurnGuard;
  pendingStageCleanup?: Promise<void>;
  hadApproval?: boolean;
  stopChecks?: Set<Promise<AgentSession | null>>;
}

export const NATIVE_AGENT_TOOLS: ChatToolDefinition[] = [
  {
    type: 'function',
    function: {
      name: 'get_project_snapshot',
      description:
        `Read the current ${BRAND.displayName} project metadata, story entities (characters/scenes/props), active canvas nodes, edges, and workspace files.`,
      parameters: {
        type: 'object',
        properties: {
          canvasId: { type: 'string', description: 'Optional canvas ID, defaults to active canvas' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_models',
      description:
        'List currently usable (available: true) AI models for text, image, video, or audio generation based on active credentials/OpenDesign sign-in.',
      parameters: {
        type: 'object',
        properties: {
          modality: { type: 'string', enum: ['text', 'image', 'video', 'audio'] },
          providerId: { type: 'string' },
          query: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_plan',
      description: 'Update the structured multi-step execution plan shown live in the timeline.',
      parameters: {
        type: 'object',
        properties: {
          entries: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                content: { type: 'string' },
                status: { type: 'string', enum: ['pending', 'in_progress', 'completed'] },
              },
              required: ['content', 'status'],
            },
          },
        },
        required: ['entries'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_canvas_node',
      description: 'Create a node on the project canvas (script/text, image, video, audio, or editor).',
      parameters: {
        type: 'object',
        properties: {
          canvasId: { type: 'string' },
          type: { type: 'string', enum: ['text', 'script', 'image', 'video', 'audio', 'editor', 'director'] },
          title: { type: 'string' },
          x: { type: 'number' },
          y: { type: 'number' },
          prompt: { type: 'string' },
          dialogueText: { type: 'string' },
          voiceId: { type: 'string', description: 'Preserve existing voices. Only omit for a new shot with a declared default. Ask before changing a voice.' },
          speakerVoice: { type: 'string' },
          model: { type: 'string' },
          providerId: { type: 'string' },
          mode: { type: 'string' },
          audioTrackKind: { type: 'string', enum: ['voiceover', 'bgm', 'sfx'] },
          aspectRatio: { type: 'string', enum: ['auto', '16:9', '9:16', '1:1', '4:3', '3:4'] },
          durationSec: { type: 'number' },
          generateAudio: { type: 'boolean' },
          resolution: { type: 'string', enum: NODE_RESOLUTIONS },
        },
        required: ['type', 'title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'update_canvas_node',
      description: 'Update an existing node prompt, title, model, parameters, or dialogue.',
      parameters: {
        type: 'object',
        properties: {
          canvasId: { type: 'string' },
          nodeId: { type: 'string' },
          title: { type: 'string' },
          prompt: { type: 'string' },
          dialogueText: { type: 'string' },
          voiceId: { type: 'string', description: 'Use the user-confirmed voice ID for this shot only.' },
          speakerVoice: { type: 'string' },
          model: { type: 'string' },
          providerId: { type: 'string' },
          mode: { type: 'string' },
          audioTrackKind: { type: 'string', enum: ['voiceover', 'bgm', 'sfx'] },
          aspectRatio: { type: 'string' },
          durationSec: { type: 'number' },
          generateAudio: { type: 'boolean' },
          resolution: { type: 'string' },
        },
        required: ['nodeId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_node',
      description: 'Delete a node and all edges connected to it from the active canvas.',
      parameters: {
        type: 'object',
        required: ['nodeId'],
        properties: {
          canvasId: { type: 'string' },
          nodeId: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'connect_nodes',
      description: 'Connect an upstream source node to a downstream target node (prompt / image / video / audio flow).',
      parameters: {
        type: 'object',
        properties: {
          canvasId: { type: 'string' },
          sourceNodeId: { type: 'string' },
          targetNodeId: { type: 'string' },
          label: { type: 'string' },
        },
        required: ['sourceNodeId', 'targetNodeId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_story_entity',
      description: 'Save a reusable character, scene, or prop bible entity for consistent multi-shot creation.',
      parameters: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['character', 'scene', 'prop'] },
          name: { type: 'string' },
          description: { type: 'string' },
          visualPrompt: { type: 'string' },
          voiceId: { type: 'string' },
        },
        required: ['kind', 'name', 'description'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'disconnect_nodes',
      description: 'Disconnect an edge by edgeId or by (source, target) node IDs on the active canvas.',
      parameters: {
        type: 'object',
        properties: {
          canvasId: { type: 'string' },
          edgeId: { type: 'string' },
          source: { type: 'string' },
          target: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'batch_build_workflow',
      description: 'Create or replace multiple connected workflow nodes and edges in one atomic operation (great for multi-shot short dramas or motion comics).',
      parameters: {
        type: 'object',
        required: ['nodes'],
        properties: {
          replaceExisting: { type: 'boolean' },
          nodes: {
            type: 'array',
            items: {
              type: 'object',
              required: ['type'],
              properties: {
                id: { type: 'string' },
                key: { type: 'string' },
                refId: { type: 'string' },
                type: { type: 'string', enum: ['text', 'script', 'director', 'image', 'video', 'audio', 'editor'] },
                label: { type: 'string' },
                prompt: { type: 'string' },
                dialogueText: { type: 'string' },
                model: { type: 'string' },
                providerId: { type: 'string' },
                mode: { type: 'string' },
                audioTrackKind: { type: 'string', enum: ['voiceover', 'bgm', 'sfx'] },
                aspectRatio: { type: 'string' },
                resolution: { type: 'string' },
                durationSec: { type: 'number' },
                generateAudio: { type: 'boolean' },
                voiceId: { type: 'string', description: 'Preserve existing voices. Only omit for a new shot with a declared default. Ask before changing a voice.' },
                speakerVoice: { type: 'string' },
                position: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } } },
              },
            },
          },
          edges: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                source: { type: 'string' },
                target: { type: 'string' },
                sourceKey: { type: 'string' },
                targetKey: { type: 'string' },
                sourceHandle: { type: 'string' },
                targetHandle: { type: 'string' },
                label: { type: 'string' },
              },
            },
          },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_node',
      description: 'Execute a single generation node (script/text, image, video, audio, or editor stitch) immediately.',
      parameters: {
        type: 'object',
        properties: {
          canvasId: { type: 'string' },
          nodeId: { type: 'string' },
        },
        required: ['nodeId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_workflow',
      description: 'Execute only the named nodes in dependency order. Specify non-empty nodeIds OR all:true for an explicitly authorized full run.',
      parameters: {
        type: 'object',
        properties: {
          canvasId: { type: 'string' },
          nodeIds: { type: 'array', minItems: 1, items: { type: 'string' } },
          all: { type: 'boolean' },
          concurrency: { type: 'number' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'stitch_video_clips',
      description: 'Concatenate multiple generated video clips and optional voiceover/BGM audio using FFmpeg into a final MP4.',
      parameters: {
        type: 'object',
        properties: {
          clipUrlsOrPaths: { type: 'array', items: { type: 'string' } },
          audioUrlOrPath: { type: 'string' },
          outputTitle: { type: 'string' },
        },
        required: ['clipUrlsOrPaths'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_canvas_file',
      description: 'Read any project workspace file (e.g. project.json, canvases/canvas-1.canvas.json, assets/scripts/...).',
      parameters: {
        type: 'object',
        properties: {
          relativePath: { type: 'string' },
        },
        required: ['relativePath'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_canvas_file',
      description: 'Create or update a text/Markdown/JSON file inside the project workspace.',
      parameters: {
        type: 'object',
        properties: {
          relativePath: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['relativePath', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'extract_entities',
      description: 'Extract recurring characters (with distinct voiceIds), scenes, and props from text or a script/director node and persist them to project.entities.',
      parameters: {
        type: 'object',
        properties: {
          nodeId: { type: 'string' },
          text: { type: 'string' },
          createCharacterNodes: { type: 'boolean' },
          createMaterialPresets: { type: 'boolean' },
          model: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_project_files',
      description: `List files inside the ${BRAND.displayName} project folder.`,
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_templates',
      description: `List built-in and saved WorkflowTemplates (${WORKFLOW_TEMPLATE_CATEGORIES.join(', ')}).`,
      parameters: {
        type: 'object',
        properties: {
          category: { type: 'string', enum: [...WORKFLOW_TEMPLATE_CATEGORIES] },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'instantiate_template',
      description: 'Create a new canvas tab inside the current project from a WorkflowTemplate.',
      parameters: {
        type: 'object',
        required: ['templateId'],
        properties: {
          templateId: { type: 'string' },
          name: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_node',
      description: 'Read one node in detail (prompt, params, input/output assets, takeHistory, errorMessage, and connected edges).',
      parameters: {
        type: 'object',
        required: ['nodeId'],
        properties: {
          nodeId: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_job',
      description: 'Read live status, progress, and outputs of a WorkflowJob by jobId.',
      parameters: {
        type: 'object',
        required: ['jobId'],
        properties: {
          jobId: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_jobs',
      description: 'List recent and active WorkflowJobs for the current project, optionally filtered by status.',
      parameters: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['queued', 'running', 'waiting', 'completed', 'error', 'cancelled'] },
          limit: { type: 'number' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'inspect_media',
      description: 'Probe a project asset or canvas node outputs with FFprobe to verify playability, duration, resolution, and codecs.',
      parameters: {
        type: 'object',
        properties: {
          nodeId: { type: 'string' },
          relativePath: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'import_asset',
      description: 'Reference an existing project asset by assetRelativePath and optionally attach it to a node or create a media node.',
      parameters: {
        type: 'object',
        properties: {
          assetRelativePath: { type: 'string' },
          category: { type: 'string' },
          role: { type: 'string' },
          attachToNodeId: { type: 'string' },
          createNode: { type: 'boolean' },
          nodeLabel: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'cancel_job',
      description: 'Abort an in-flight WorkflowJob via AbortController and mark it cancelled.',
      parameters: {
        type: 'object',
        required: ['jobId'],
        properties: {
          jobId: { type: 'string' },
        },
      },
    },
  },
];

// Old sessions recorded only the last host and canvas. Keep the original
// messages byte-for-byte intact, including across subsequent engine switches.
function historyWithOrigin(session: AgentSession): AgentMessage[] {
  const last = session.messages.findLast(m => m.role === 'user');
  if (!session.legacyOrigin && session.canvasId && last && (!last.agentId || !last.canvasId)
    && (!last.agentId || last.agentId === session.agentId) && (!last.canvasId || last.canvasId === session.canvasId)) {
    session.legacyOrigin = { messageId: last.id, agentId: session.agentId, canvasId: session.canvasId };
  }
  const origin = session.legacyOrigin;
  if (!origin) return session.messages;
  let legacyTurn = false;
  return session.messages.map(m => {
    if (m.role === 'user') legacyTurn = m.id === origin.messageId;
    if (!legacyTurn || (m.role !== 'user' && m.role !== 'assistant')) return m;
    return { ...m, agentId: m.agentId ?? origin.agentId, canvasId: m.canvasId ?? origin.canvasId };
  });
}

function summarizeConversationDigest(messages: AgentMessage[], maxItems = 12): string {
  const relevant = messages
    .filter((m) => !m.omitFromContext && (m.role === 'user' || m.role === 'assistant') && m.content.trim())
    .slice(-maxItems);
  return relevant
    .map((m) => {
      const label = m.role === 'user' ? 'User' : `Assistant (${m.agentId || 'agent'})`;
      const trimmed = m.content.trim().slice(0, 600);
      return `- **${label}**: ${trimmed}`;
    })
    .join('\n');
}

function summarizeChangedFilesForMessage(session: AgentSession, msg: AgentMessage): AgentFileOperation[] | undefined {
  const byTurn = session.turnChangedFiles?.[msg.id];
  if (byTurn?.length) return byTurn;
  return undefined;
}

function safeParseJsonObject(raw: string): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function resolveNativeTurnMaxTokens(modelId: string): number {
  const id = (modelId || '').trim().toLowerCase();
  const isModernClaude =
    /(?:claude|sonnet|opus|haiku)/.test(id) &&
    !/claude-(?:2|instant|3-opus|3-sonnet|3-haiku)/.test(id);
  const isModernOpenAi = /(?:gpt-4\.1|gpt-5|gpt-6|\bo[134](?:[-.]|$))/.test(id);
  const isModernGemini = /gemini-[2-9]/.test(id);
  const isHighCapDeepSeek = /deepseek-(?:r1|reasoner|v[4-9])/.test(id);
  const isModernQwen = /qwen[-.]?3/.test(id);

  if (isModernClaude || isModernOpenAi || isModernGemini || isHighCapDeepSeek || isModernQwen) {
    return 16384;
  }
  return 8192;
}

export function isLengthTruncatedFinishReason(finishReason?: string): boolean {
  const norm = (finishReason || '').trim().toLowerCase();
  return norm === 'length' || norm === 'max_tokens' || norm === 'max_output_tokens';
}

export function parseToolArgumentsJson(
  raw: string,
): { ok: true; args: Record<string, unknown> } | { ok: false; error: string } {
  if (!raw || !raw.trim()) {
    return { ok: true, args: {} };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Tool arguments must be a JSON object' };
    }
    return { ok: true, args: parsed as Record<string, unknown> };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function looksLikePendingUserQuestion(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const lastLine =
    trimmed
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .at(-1) ?? '';
  const cleaned = lastLine.replace(/[*_`~)"'」】\]]+$/g, '').trim();
  return cleaned.endsWith('?') || cleaned.endsWith('？');
}

function voiceFields(args: Record<string, unknown>): Partial<CanvasNode['data']> {
  const voice = args.voiceId ?? args.speakerVoice;
  return typeof voice === 'string' ? { voiceId: voice, speakerVoice: voice } : {};
}

function dimensionsForAspectRatio(aspectRatio?: AspectRatio): { width: number; height: number } {
  switch (aspectRatio) {
    case '16:9':
      return { width: 1280, height: 720 };
    case '1:1':
      return { width: 1024, height: 1024 };
    case '4:3':
      return { width: 1024, height: 768 };
    case '3:4':
      return { width: 768, height: 1024 };
    case '9:16':
    default:
      return { width: 720, height: 1280 };
  }
}

const VALID_NODE_TYPES = new Set<NodeType>([
  'text',
  'script',
  'director',
  'image',
  'video',
  'audio',
  'editor',
]);

export interface LocalCliInvocation {
  args: string[];
  stdinPayload?: string;
  env: NodeJS.ProcessEnv;
  requiresAgyMcpPlugin: boolean;
}

export async function readSwitchedAgentModel(
  agentId: string,
  home = process.env.HOME || process.env.USERPROFILE || homedir(),
): Promise<string | undefined> {
  const id = agentId === 'agy' ? 'antigravity' : agentId;
  if (id !== 'codex' && id !== 'claude' && id !== 'antigravity' && id !== 'hermes') return;
  const model = await readCommittedModel(home, id);
  if (model && id === 'antigravity') {
    try {
      const settings = await readFile(path.join(home, '.gemini', 'antigravity-cli', 'settings.json'), 'utf8');
      if (JSON.parse(settings.replace(/^\uFEFF/, ''))?.modelProvider === 'gemini') return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return;
    }
  }
  return model;
}

async function oneShotInvocation(bin: string, args: string[]) {
  // One-shot prompts are multiline user input. Resolve known Windows shims
  // directly and never fall back to passing the prompt through cmd.exe.
  return agentInvocation(bin, args);
}

function missingDshProvider() {
  return new AgentTurnError('dsh_missing_provider', 'DSH is missing agent-default-model.provider. Select provider/model.');
}

async function writeDshModelPatch(
  args: string[], projectDir: string, patch: string, modelId: string,
  bin: string, env: NodeJS.ProcessEnv, signal: AbortSignal,
) {
  const [prefix, ...rest] = modelId.split('/');
  const id = 'agent-default-model';
  const flag = args.indexOf('--patch');
  try {
    // A configured Cordis overlay can also contain plugin registrations.
    // Preserve its operations and never modify the user's original file.
    const source = flag < 0 ? '[]' : await readFile(path.resolve(projectDir, args[flag + 1]), 'utf8');
    const document = parseDocument(source, { logLevel: 'silent' });
    if (document.errors.length) throw new Error();
    const entries: unknown = document.toJS();
    if (!Array.isArray(entries)) throw new Error();
    const existing = entries.findLast(entry => entry?.id === id);
    let provider: unknown = rest.length ? prefix : existing?.config?.provider;
    if (!rest.length && provider == null) {
      // Cordis replaces the whole config. Ask DSH to compose bundle, profile
      // and home layers without booting the agent or passing the user prompt.
      const command = await oneShotInvocation(bin, ['--profile', args[1], '--dump-config']);
      const { stdout } = await runCommand(command.bin, command.args, {
        cwd: projectDir, env: { ...env, ...command.spawnOptions?.env }, signal, timeout: 10_000, windowsHide: true,
      });
      const profile = parseDocument(stdout, { logLevel: 'silent' });
      if (profile.errors.length) throw new Error();
      const rows = profile.toJS();
      if (!Array.isArray(rows)) throw new Error();
      provider = rows.findLast(row => row?.id === id)?.config?.provider;
    }
    if (typeof provider !== 'string' || !provider.trim()) throw missingDshProvider();
    const config = { provider, model: rest.length ? rest.join('/') : modelId };
    if (existing) existing.config = { ...existing.config, ...config };
    else entries.push({ id, config });
    await writeFile(patch, JSON.stringify(entries), { mode: 0o600 });
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof AgentTurnError) throw error;
    // A config dump or YAML diagnostic may contain private settings.
    throw new AgentTurnError('dsh_config_error', 'Check the DSH installation, profile, OPENTV_DSH_PATCH and temporary directory.');
  }
  if (flag < 0) args.splice(-1, 0, '--patch', patch);
  else args[flag + 1] = patch;
}

function cliFailureSummary(agentId: string, diagnostic: string): string {
  if (agentId === 'dsh' && /MISSING_CREDENTIAL|DEEPSEEK_API_KEY/i.test(diagnostic)) {
    return `DeepSeek Harness 缺少凭据。请在启动 ${BRAND.displayName} 的环境中设置 DEEPSEEK_API_KEY，重启 ${BRAND.displayName} 后重试。`;
  }
  if (agentId === 'hermes' && /--toolsets/i.test(diagnostic)) {
    return '请在 Hermes 的 config.yaml 中配置并启用 mcp_servers.opentv 后重试。';
  }
  if (agentId === 'hermes') {
    return 'Hermes 执行失败。请在终端运行 hermes setup 检查模型和登录配置，再用 hermes -z "hello" 验证。';
  }
  return '本地 Agent 执行失败。请在终端检查 CLI 版本、登录状态和模型配置后重试。';
}

export function buildLocalCliInvocation(options: {
  agentId: string;
  mode: AgentExecutionMode;
  modelId?: string;
  switchedModel?: string;
  agentInfo?: Pick<LocalAgentInfo, 'models' | 'argsTemplate'>;
  projectRootDir: string;
  instructions: string;
  latestUserMsg: string;
  mcpUrl?: string;
  baseEnv?: NodeJS.ProcessEnv;
}): LocalCliInvocation {
  const {
    agentId: rawAgentId,
    mode,
    modelId,
    agentInfo,
    projectRootDir,
    instructions,
    latestUserMsg,
    mcpUrl,
  } = options;
  const agentId = resolveAgentIdAlias(rawAgentId);
  const fullPrompt = `${instructions}\n\nUser request:\n${latestUserMsg}`;
  // A switched CLI reads its model (including provider/model IDs) from its own config.
  const requestedModel =
    !options.switchedModel && modelId && modelId !== 'default' ? modelId : undefined;
  const env = buildExternalAgentEnv(options.baseEnv, mcpUrl);

  const mountSessionMcp = Boolean(mcpUrl && mode !== 'plan');

  if (agentId === 'codex') {
    const codexModel =
      requestedModel && (!agentInfo?.models.length || agentInfo.models.includes(requestedModel))
        ? requestedModel
        : agentInfo?.models[0] || 'gpt-6.2-astra';
    return {
      args: [
        'exec',
        '--json',
        '--ephemeral',
        '--skip-git-repo-check',
        ...(mode === 'auto'
          ? ['--dangerously-bypass-approvals-and-sandbox']
          : ['-s', mode === 'plan' ? 'read-only' : 'workspace-write', '-c', 'approval_policy="never"']),
        // Use a dedicated session server key so it never merges url onto a persistent stdio [mcp_servers.opentv] table.
        ...(mountSessionMcp
          ? [
              '-c', `mcp_servers.opentv_session.url=${JSON.stringify(mcpUrl)}`,
              ...codexBearer(mcpUrl),
              '-c', `mcp_servers.opentv_session.tool_timeout_sec=${DEFAULT_MCP_TOOL_TIMEOUT_SEC}`,
            ]
          : []),
        '-C',
        projectRootDir,
        ...(options.switchedModel ? [] : ['-m', codexModel]),
        '-',
      ],
      stdinPayload: fullPrompt,
      env,
      requiresAgyMcpPlugin: false,
    };
  }

  if (agentId === 'agy' || agentId === 'antigravity') {
    const agyModel =
      requestedModel && (!agentInfo?.models.length || agentInfo.models.includes(requestedModel))
        ? requestedModel
        : undefined;
    return {
      args: [
        '--output-format',
        'stream-json',
        '--input-format',
        'stream-json',
        '--mode',
        mode === 'plan' ? 'plan' : 'auto',
        ...(mode === 'auto' ? ['--dangerously-skip-permissions'] : []),
        ...(agyModel ? ['--model', agyModel] : []),
      ],
      stdinPayload: JSON.stringify({ event: 'user', message: { content: fullPrompt } }) + '\n',
      env,
      requiresAgyMcpPlugin: mountSessionMcp,
    };
  }

  if (agentId === 'claude') {
    const claudeModel =
      requestedModel && (!agentInfo?.models.length || agentInfo.models.includes(requestedModel))
        ? requestedModel
        : undefined;
    const mcpConfigJson = mountSessionMcp
      ? JSON.stringify({
          mcpServers: {
            opentv: { type: 'http', url: mcpUrl, ...turnHeaders(mcpUrl, true) },
          },
        })
      : undefined;
    return {
      args: [
        '-p',
        '--output-format',
        'stream-json',
        '--verbose',
        ...(mode === 'auto' ? ['--permission-mode', 'bypassPermissions'] : []),
        ...(claudeModel ? ['--model', claudeModel] : []),
        ...(mcpConfigJson ? ['--mcp-config', mcpConfigJson] : []),
        '--append-system-prompt',
        instructions,
      ],
      stdinPayload: latestUserMsg,
      env,
      requiresAgyMcpPlugin: false,
    };
  }

  if (agentId === 'hermes') {
    const hermesModel = requestedModel && (!agentInfo?.models.length || agentInfo.models.includes(requestedModel))
      ? requestedModel
      : undefined;
    // One-shot uses the profile's enabled tools without interactive approvals.
    // Limit plan mode to todos and canvas mode to the configured OpenTV MCP server.
    const scoped = mcpUrl && URL.parse(mcpUrl)?.searchParams.has('turn');
    const toolset = mode === 'plan' ? 'todo' : scoped || mode === 'canvas-only' ? 'opentv' : undefined;
    return {
      args: [
        ...(hermesModel ? ['--model', hermesModel] : []),
        ...(toolset ? ['--toolsets', toolset] : []),
        '-z',
        fullPrompt,
      ],
      env,
      requiresAgyMcpPlugin: false,
    };
  }

  if (agentId === 'dsh') {
    const dshModel =
      requestedModel && (!agentInfo?.models.length || agentInfo.models.includes(requestedModel))
        ? requestedModel
        : undefined;
    return {
      args: buildDshHeadlessArgs({
        prompt: fullPrompt,
        model: dshModel,
        env: options.baseEnv ?? process.env,
        mode,
        mcpUrl: mountSessionMcp ? mcpUrl : undefined,
        cwd: projectRootDir,
      }),
      env,
      requiresAgyMcpPlugin: false,
    };
  }

  if (agentInfo?.argsTemplate?.length) {
    return {
      args: agentInfo.argsTemplate.map((t) =>
        t.replaceAll('{prompt}', fullPrompt).replaceAll('{cwd}', projectRootDir),
      ),
      env,
      requiresAgyMcpPlugin: false,
    };
  }

  return {
    args: [fullPrompt],
    env,
    requiresAgyMcpPlugin: false,
  };
}

export async function stageAgySessionMcpPlugin(
  projectRootDir: string,
  mcpUrl: string,
): Promise<{ pluginDir: string; cleanup: () => Promise<void> }> {
  const agentsDir = path.join(projectRootDir, '.agents');
  const pluginsDir = path.join(agentsDir, 'plugins');
  const pluginName = `opentv-session-${randomUUID().slice(0, 8)}`;
  const pluginDir = path.join(pluginsDir, pluginName);
  await mkdir(pluginDir, { recursive: true });
  await writeFile(
    path.join(pluginDir, 'plugin.json'),
    JSON.stringify({ name: pluginName }, null, 2) + '\n',
    'utf8',
  );
  await writeFile(
    path.join(pluginDir, 'mcp_config.json'),
    JSON.stringify(
      {
        mcpServers: {
          opentv: {
            url: mcpUrl, ...turnHeaders(mcpUrl),
            timeoutSeconds: DEFAULT_MCP_TOOL_TIMEOUT_SEC,
          },
        },
      },
      null,
      2,
    ) + '\n',
    { encoding: 'utf8', mode: 0o600 },
  );

  const cleanup = async () => {
    await rm(pluginDir, { recursive: true, force: true }).catch(() => undefined);
    // Prune parent directories only if empty so user customizations are never touched.
    await rmdir(pluginsDir).catch(() => undefined);
    await rmdir(agentsDir).catch(() => undefined);
  };

  return { pluginDir, cleanup };
}

export interface BuildAcpMcpServersOptions {
  repoRoot: string;
  projectsDir: string;
  mcpUrl: string;
  configPath?: string;
  nodeRuntime?: { command: string; env?: Record<string, string> };
  args?: string[];
}

function resolveAcpMcpNodeRuntime(): { command: string; env?: Record<string, string> } {
  const runningInElectron = Boolean(
    (process.versions as Record<string, string | undefined>).electron ||
      process.env.ELECTRON_RUN_AS_NODE === '1',
  );
  if (runningInElectron) {
    return {
      command: resolveElectronHelperBinary(),
      env: { ELECTRON_RUN_AS_NODE: '1' },
    };
  }
  return { command: process.execPath };
}

export function buildAcpMcpServers(options: BuildAcpMcpServersOptions): AcpMcpServerEntry[] {
  const nodeRuntime = options.nodeRuntime ?? resolveAcpMcpNodeRuntime();
  const envMap: Record<string, string> = {
    ...(nodeRuntime.env ?? {}),
    OPENTV_PROJECTS_DIR: options.projectsDir,
    OPENTV_MCP_URL: options.mcpUrl, ...turnEnvironment(options.mcpUrl),
    ...(options.configPath ? { OPENTV_CONFIG_PATH: options.configPath } : {}),
  };
  return [
    {
      name: 'opentv',
      command: nodeRuntime.command,
      args: options.args ?? mcpArgs(options.repoRoot),
      env: Object.entries(envMap).map(([name, value]) => ({ name, value })),
    },
  ];
}

type DeletedNode = { canvasId: string; node: CanvasNode; edges: CanvasEdge[] };

export class AgentRuntime {
  private readonly autoDetect: () => boolean;
  readonly projectStore: ProjectStore;
  readonly providers: ProviderService;
  readonly templateStore: TemplateStore;
  readonly skillStore: SkillStore;
  private readonly executor?: WorkflowExecutor;
  private readonly tracker?: OpenTvTracker;
  private defaultMcpUrl: string;
  private readonly repoRoot: string;
  private readonly grants = new Map<string, Set<string>>();
  private grantLogin?: string;
  private readonly selecting = new Set<string>();
  private readonly starting = new Map<string, Promise<void>>();
  private readonly deleting = new Set<string>();
  private closing = false;
  // Direct tool chains can follow a template without moving the persisted conversation.
  private readonly templateTargets = new WeakMap<AgentSession, string>();
  private readonly removed = new Map<string, DeletedNode[]>();
  private accountGeneration = 0;
  private readonly activeRuns = new Map<string, ActiveRunEntry>();
  // Never serialize attribution into project files, agent inputs or SSE.
  private readonly queuedReports = new Map<string, Map<string, QueuedTurnTelemetry>>();
  private readonly sessionLocks = new Map<string, Promise<void>>();
  private readonly sessionListeners = new Map<string, Set<(session: AgentSession) => void>>();
  private readonly lastEmitAt = new Map<string, number>();
  private readonly pendingEmitTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly pendingEmitSessions = new Map<string, AgentSession>();
  private readonly activeTurns = new Map<string, TurnGuard>();
  private readonly preparing = new Map<string, Promise<void>>();

  private takeQueuedReport(session: AgentSession, queueId: string): QueuedTurnTelemetry | undefined {
    const key = JSON.stringify([session.projectId, session.id]);
    const pending = this.queuedReports.get(key);
    const report = pending?.get(queueId);
    pending?.delete(queueId);
    if (!pending?.size) this.queuedReports.delete(key);
    return report;
  }

  // activeTurns only tracks MCP access. Native and Pi turns also hold an active run.
  get hasActiveTurns() {
    return this.starting.size > 0 || this.preparing.size > 0 || this.activeRuns.size > 0 || this.activeTurns.size > 0;
  }

  getMcpTurn(key: string) {
    return this.activeTurns.get(key);
  }

  constructor(deps: AgentRuntimeDeps) {
    this.autoDetect = deps.autoDetect ?? (() => true);
    this.projectStore = deps.projectStore;
    this.providers = deps.providers ?? getProviderService();
    this.templateStore = deps.templateStore ?? new TemplateStore();
    this.skillStore = deps.skillStore ?? getSkillStore();
    this.executor = deps.executor;
    this.tracker = deps.tracker;
    this.defaultMcpUrl = deps.mcpUrl ?? 'http://127.0.0.1:41730/mcp';
    this.repoRoot = deps.repoRoot ?? DEFAULT_REPO_ROOT;
  }

  private async resolveProjectDir(projectId: string): Promise<string> {
    return this.projectStore.resolveProjectRoot(projectId);
  }

  setMcpUrl(mcpUrl: string): void {
    this.defaultMcpUrl = mcpUrl;
  }

  subscribeSession(projectId: string, id: string, listener: (session: AgentSession) => void): () => void {
    const sessionId = runKey(projectId, id);
    let set = this.sessionListeners.get(sessionId);
    if (!set) {
      set = new Set();
      this.sessionListeners.set(sessionId, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set?.size === 0) this.sessionListeners.delete(sessionId);
    };
  }

  private clearPendingEmit(sessionId: string): void {
    const timer = this.pendingEmitTimers.get(sessionId);
    if (timer) {
      clearTimeout(timer);
      this.pendingEmitTimers.delete(sessionId);
    }
    this.pendingEmitSessions.delete(sessionId);
  }

  private dispatchSessionSnapshot(session: AgentSession): void {
    emitEvent({
      type: 'agent:session',
      projectId: session.projectId,
      canvasId: session.canvasId,
      payload: { session },
    });
    const listeners = this.sessionListeners.get(runKey(session.projectId, session.id));
    if (listeners) {
      for (const listener of listeners) {
        try {
          listener(session);
        } catch {
          // ignore listener errors
        }
      }
    }
  }

  private emitSessionSnapshot(session: AgentSession, immediate = true): void {
    const STREAM_EMIT_INTERVAL_MS = 60;
    const now = Date.now();
    if (immediate) {
      this.clearPendingEmit(session.id);
      this.lastEmitAt.set(session.id, now);
      this.dispatchSessionSnapshot(session);
      return;
    }

    const prev = this.lastEmitAt.get(session.id) ?? 0;
    const elapsed = now - prev;
    if (elapsed >= STREAM_EMIT_INTERVAL_MS && !this.pendingEmitTimers.has(session.id)) {
      this.lastEmitAt.set(session.id, now);
      this.dispatchSessionSnapshot(session);
      return;
    }

    // Coalesce rapid streaming updates and guarantee trailing-edge delivery.
    this.pendingEmitSessions.set(session.id, session);
    if (!this.pendingEmitTimers.has(session.id)) {
      const waitMs = Math.max(10, STREAM_EMIT_INTERVAL_MS - elapsed);
      const timer = setTimeout(() => {
        this.pendingEmitTimers.delete(session.id);
        const latest = this.pendingEmitSessions.get(session.id);
        this.pendingEmitSessions.delete(session.id);
        if (!latest) return;
        this.lastEmitAt.set(session.id, Date.now());
        this.dispatchSessionSnapshot(latest);
      }, waitMs);
      timer.unref?.();
      this.pendingEmitTimers.set(session.id, timer);
    }
  }

  private async withSessionFile<Result>(file: string, work: () => Promise<Result>): Promise<Result> {
    const pending = this.sessionLocks.get(file) ?? Promise.resolve();
    const result = pending.then(work);
    const settled = result.then(() => undefined, () => undefined);
    this.sessionLocks.set(file, settled);
    try {
      return await result;
    } finally {
      if (this.sessionLocks.get(file) === settled) this.sessionLocks.delete(file);
    }
  }

  private async normalizeSession(session: AgentSession, file?: string): Promise<AgentSession> {
    let dirty = false;
    session.canUndoDeletion = !!this.removed.get(runKey(session.projectId, session.id))?.length;
    const resolvedAgent = resolveAgentIdAlias(session.agentId || NATIVE_AGENT_ID);
    if (resolvedAgent !== session.agentId) {
      session.agentId = resolvedAgent;
      dirty = true;
    }
    // Never let the first signed-in reader claim a legacy conversation. Keep it
    // available locally and persist the binding on the next explicit edit.
    if (resolvedAgent === NATIVE_AGENT_ID && !session.accountOwner) session.accountOwner = LOCAL_SESSION_OWNER;
    if (!session.state) {
      session.state = 'idle';
      dirty = true;
    }
    if (!session.permissionMode) {
      session.permissionMode = 'auto';
      dirty = true;
    }
    if (session.billing) {
      session.billing = session.state === 'failed' ? storedLinkBilling.safeParse(session.billing).data : undefined;
    }

    // Recover orphaned `running` / `waiting` sessions across server restarts.
    // A session waiting on a stateless ChoiceCard (without active tool approvals) simply returns to idle.
    if ((session.state === 'running' || session.state === 'waiting') && !this.activeRuns.has(runKey(session.projectId, session.id))) {
      const lastAssistant = [...session.messages].reverse().find((m) => m.role === 'assistant');
      const isChoiceCardWaitOnly =
        session.state === 'waiting' &&
        !(session.approvals?.length) &&
        Boolean(lastAssistant?.choiceCard && !lastAssistant.choiceCard.submitted && !lastAssistant.streaming);
      if (isChoiceCardWaitOnly) {
        session.state = 'idle';
        session.turnActivity = undefined;
        dirty = true;
      } else {
        session.state = 'cancelled';
        session.turnActivity = undefined;
        session.approvals = undefined;
        session.messages = session.messages.map((m) => {
          if (m.status === 'streaming' || m.streaming) {
            return { ...m, status: 'completed', streaming: false };
          }
          if (m.toolEvent && m.toolEvent.status === 'running') {
            return {
              ...m,
              toolEvent: { ...m.toolEvent, status: 'failed', finishedAt: Date.now() },
            };
          }
          return m;
        });
        session.error = '服务重启或连接断开，上次执行已安全中断，可继续发送消息。';
        session.errorCode = 'PROCESS_EXITED';
        session.updatedAt = new Date().toISOString();
        dirty = true;
      }
    }

    if (dirty && file) {
      await writeJsonAtomic(file, session);
    }
    return session;
  }

  private async readSession(root: string, projectId: string, id: string): Promise<AgentSession | null> {
    const file = path.join(root, RUNTIME_SESSIONS, `${id}.json`);
    const session = await this.withSessionFile(file, () => this.readSessionFile(root, projectId, id));
    if (!session) return null;
    const receipt = await readJsonFile<unknown>(this.receiptPath(root, id)).catch(error => {
      if (error?.code !== 'ENOENT') console.warn('Could not load agent read receipt');
      return undefined;
    });
    if (typeof receipt === 'string' && receipt === summarizeAgentSession(session).lastTurnId) session.readTurnId = receipt;
    return session;
  }

  private async readSessionFile(root: string, projectId: string, id: string): Promise<AgentSession | null> {
    for (const dir of SESSION_DIRECTORIES) {
      try {
        const file = path.join(root, dir, `${id}.json`);
        const raw = await readFile(file, 'utf8');
        const session = JSON.parse(raw) as AgentSession;
        if (session?.id !== id || !Array.isArray(session.messages)) continue;
        // A linked or imported folder may have been assigned a different ID.
        session.projectId = projectId;
        delete session.readTurnId;
        // Keep legacy files untouched. The first explicit save writes the
        // current format atomically and shadows the original on later reads.
        return await this.normalizeSession(session, dir === RUNTIME_SESSIONS ? file : undefined);
      } catch {
        // A missing or corrupt copy must not hide a readable conversation.
      }
    }
    return null;
  }

  // Separate receipts preserve portable transcripts, concurrent turns and history order.
  private receiptPath(root: string, id: string) {
    return path.join(root, 'agent', 'reads', sanitizeId(id) + '.json');
  }

  async markSessionRead(projectId: string, id: string, turnId: string): Promise<boolean> {
    const file = this.receiptPath(await this.resolveProjectDir(projectId), id);
    return this.withSessionFile(file, async () => {
      const session = await this.getSession(projectId, id);
      if (!session || session.id !== id || session.state === 'running' || session.state === 'waiting' ||
          summarizeAgentSession(session).lastTurnId !== turnId) return false;
      await writeJsonAtomic(file, turnId);
      return true;
    });
  }

  async listSessions(projectId: string, opts?: { canvasId?: string }): Promise<AgentSession[]> {
    try {
      const root = await this.resolveProjectDir(projectId);
      const targetCanvasId = opts?.canvasId?.trim() || undefined;
      const legacyCanvasId = targetCanvasId
        ? resolveLegacyCanvasId((await this.projectStore.getProject(projectId).catch(() => null))?.canvases)
        : undefined;
      const ids = new Set<string>();
      for (const dir of SESSION_DIRECTORIES) {
        const files = await readdir(path.join(root, dir)).catch(() => []);
        for (const file of files) {
          if (/^[a-zA-Z0-9_-]+\.json$/.test(file)) ids.add(file.slice(0, -5));
        }
      }
      const list: AgentSession[] = [];
      const owner = await this.providers.getAgentSessionIdentity().then(nativeSessionOwner).catch(() => null);
      for (const id of ids) {
        const session = this.activeRuns.get(runKey(projectId, id))?.session ?? await this.readSession(root, projectId, id);
        if (!session || (session.accountOwner && session.accountOwner !== owner)) continue;
        if (targetCanvasId && !sessionBelongsToCanvas(session, targetCanvasId, legacyCanvasId)) continue;
        list.push(session);
      }
      return list.sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      });
    } catch {
      return [];
    }
  }

  async listAllTaskSummaries(): Promise<AgentTaskSummary[]> {
    const projects = await this.projectStore.listProjects();
    const tasks: AgentTaskSummary[] = [];
    for (const proj of projects) {
      const sessions = await this.listSessions(proj.id);
      for (const s of sessions) {
        tasks.push(summarizeAgentSession(s, proj.name));
      }
    }
    return tasks.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }

  async getSession(projectId: string, sessionId: string): Promise<AgentSession | null> {
    const active = this.activeRuns.get(runKey(projectId, sessionId));
    try {
      const session = active?.session ?? await this.readSession(await this.resolveProjectDir(projectId), projectId, sanitizeId(sessionId));
      if (session?.accountOwner && session.accountOwner !== nativeSessionOwner(await this.providers.getAgentSessionIdentity())) return null;
      return session;
    } catch {
      return null;
    }
  }

  async saveSession(session: AgentSession): Promise<AgentSession> {
    const root = await this.resolveProjectDir(session.projectId);
    const active = this.activeRuns.get(runKey(session.projectId, session.id));
    if (active?.session === session) active.guard.advanceQueue(session);
    const file = path.join(root, RUNTIME_SESSIONS, `${sanitizeId(session.id)}.json`);
    await this.withSessionFile(file, () => writeJsonAtomic(file, { ...session, readTurnId: undefined }));
    return session;
  }

  async createSession(projectId: string, input: CreateSessionInput = {}): Promise<AgentSession> {
    const now = new Date().toISOString();
    const agentId = resolveAgentIdAlias(input.agentId || NATIVE_AGENT_ID);
    const id = input.id ? sanitizeId(input.id) : `sess-${randomUUID().slice(0, 8)}`;
    let resolvedCanvasId = input.canvasId?.trim() || undefined;
    const project = await this.projectStore.getProject(projectId);
    resolvedCanvasId ||= project.activeCanvasId || project.canvases[0]?.id;
    const target = project.canvases.find(ref => ref.id === resolvedCanvasId);
    if (!target) throw new Error('Canvas not found: ' + resolvedCanvasId);
    const defaults = !input.permissionMode || (!input.modelId && agentId === NATIVE_AGENT_ID)
      ? await this.providers.getUserSettings()
      : undefined;
    const session: AgentSession = {
      id,
      projectId,
      canvasId: resolvedCanvasId,
      title: input.title || '新导演对话',
      agentId,
      modelId: input.modelId || (agentId === NATIVE_AGENT_ID
        ? defaults?.defaultModels?.text || ''
        : 'default'),
      reasoning: input.reasoning,
      mode: target.agentSourceCanvasId && input.mode !== 'plan' ? 'canvas-only' : input.mode || 'auto',
      permissionMode: input.permissionMode || defaults?.permissionMode || 'auto',
      state: 'idle',
      messages: [],
      createdAt: now,
      updatedAt: now,
    };
    const providerId = agentId === NATIVE_AGENT_ID && textProviderId(session.modelId);
    if (providerId) session.textTarget = await currentTextTarget(this.providers, providerId).catch(() => null) ?? undefined;
    if (input.textOnlyTarget !== undefined) {
      if (!session.textTarget || input.textOnlyTarget !== session.textTarget.id) {
        throw new SessionProviderMismatchError();
      }
      session.textOnly = true;
      if (typeof input.returnSessionId === 'string') session.returnSessionId = input.returnSessionId;
      session.mode = 'plan';
    }
    if (agentId === NATIVE_AGENT_ID) session.accountOwner = nativeSessionOwner(await this.providers.getAgentSessionIdentity());
    if (input.id) {
      const existing = await this.readSession(await this.resolveProjectDir(projectId), projectId, id);
      if (existing?.accountOwner && existing.accountOwner !== session.accountOwner) throw new SessionProviderMismatchError();
    }
    return this.saveSession(session);
  }

  async updateSession(
    projectId: string,
    sessionId: string,
    patch: UpdateAgentSessionPatch,
  ): Promise<AgentSession | null> {
    if (!patch.modelId && !patch.agentId) return this.applySessionPatch(projectId, sessionId, patch);
    const key = runKey(projectId, sessionId);
    if (this.selecting.has(key) || this.starting.has(key) || this.preparing.has(key)) throw new SessionProviderMismatchError();
    this.selecting.add(key);
    try {
      return await this.applySessionPatch(projectId, sessionId, patch);
    } finally {
      this.selecting.delete(key);
    }
  }

  private async applySessionPatch(projectId: string, sessionId: string, patch: UpdateAgentSessionPatch) {
    const session = await this.getMutableSession(projectId, sessionId);
    if (!session) return null;

    const modelId = typeof patch.modelId === 'string' ? patch.modelId.trim() : '';
    const agentId = typeof patch.agentId === 'string' ? patch.agentId.trim() : '';
    const nextAgent = agentId ? resolveAgentIdAlias(agentId) : session.agentId;
    const nextModel = modelId || session.modelId;
    if (session.textOnly && (nextAgent !== NATIVE_AGENT_ID || nextModel !== session.modelId)) {
      throw new SessionProviderMismatchError();
    }
    if (session.textTarget && nextAgent === NATIVE_AGENT_ID && (modelId || agentId)) {
      const provider = textProviderId(nextModel);
      if (provider && provider !== session.textTarget.providerId) throw new SessionProviderMismatchError();
    }
    if (patch.localDraft !== undefined) {
      const draft = patch.localDraft;
      session.localDraft = draft && typeof draft.content === 'string'
        ? { content: draft.content, mentions: draft.mentions, attachments: draft.attachments } : undefined;
    }
    if (typeof patch.title === 'string' && patch.title.trim()) {
      session.title = patch.title.trim().slice(0, 120);
      session.titleCustomized = true;
    }
    if (typeof patch.pinned === 'boolean') {
      session.pinned = patch.pinned;
    }
    if (typeof patch.mode === 'string') {
      session.mode = patch.mode;
    }
    if (typeof patch.permissionMode === 'string') {
      session.permissionMode = patch.permissionMode;
    }
    if (typeof patch.reasoning === 'string') {
      session.reasoning = patch.reasoning || undefined;
    }
    session.modelId = nextModel;
    if (nextAgent !== session.agentId) {
      if (nextAgent === NATIVE_AGENT_ID && !session.accountOwner) {
        session.accountOwner = nativeSessionOwner(await this.providers.getAgentSessionIdentity());
      }
      historyWithOrigin(session);
      if (session.messages.length > 0) {
        const digest = summarizeConversationDigest(session.messages);
        session.engineSwitchHistory = digest
          ? `此前由 ${session.agentId} 执行的对话摘要：\n${digest}`
          : session.engineSwitchHistory;
        session.threadId = undefined;
      }
      session.agentId = nextAgent;
    }

    session.updatedAt = new Date().toISOString();
    await this.saveSession(session);
    this.emitSessionSnapshot(session, true);
    return session;
  }

  async close() {
    this.closing = true;
    await Promise.allSettled([...this.starting.values(), ...this.preparing.values()]);
    await Promise.allSettled([...this.activeRuns.values()].map(run => this.stopSession(run.projectId, run.sessionId)));
  }

  async deleteSession(projectId: string, sessionId: string): Promise<boolean> {
    if (!await this.getSession(projectId, sessionId)) return false;
    this.clearPendingEmit(sessionId);
    const key = runKey(projectId, sessionId);
    this.deleting.add(key);
    try {
      await this.starting.get(key);
      await this.preparing.get(key);
      if (this.activeRuns.has(key)) await this.stopSession(projectId, sessionId);
      this.grants.delete(key);
      this.removed.delete(key);
      const root = await this.resolveProjectDir(projectId);
      // Delete the shadowed original first so it cannot reappear.
      for (const dir of [...SESSION_DIRECTORIES].reverse()) {
        await rm(path.join(root, dir, `${sanitizeId(sessionId)}.json`), { force: true });
      }
      const receipt = this.receiptPath(root, sessionId);
      await this.withSessionFile(receipt, () => rm(receipt, { force: true }));
      this.queuedReports.delete(JSON.stringify([projectId, sanitizeId(sessionId)]));
      emitEvent({
        type: 'agent:session',
        projectId,
        payload: { sessionId, deleted: true },
      });
      return true;
    } catch {
      return false;
    } finally {
      this.deleting.delete(key);
    }
  }

  private async promptModels() {
    try {
      return await this.providers.listModels({});
    } catch {
      // The conversation can still use the configured model without a catalog.
      return [];
    }
  }

  async resolveMentions(
    projectId: string,
    canvasId: string | undefined,
    content: string,
    mentions: MentionItem[] = [],
    selectedNodeIds: string[] = [],
    snapshot?: CanvasDocument,
    attachments: AssetRef[] = [],
    skipCatalog = false,
  ): Promise<ResolvedMentions> {
    const hasInlineModel = /@model:[^\s,;]+/i.test(content);
    const hasInlineNode = /@node:[^\s,;]+/i.test(content);
    const hasInlineEntity = /@entity:[^\s,;]+/i.test(content);
    if (
      !mentions.length &&
      !selectedNodeIds.length &&
      !attachments.length &&
      !hasInlineModel &&
      !hasInlineNode &&
      !hasInlineEntity
    ) {
      return { contextLines: [], preferredMediaModels: [], localImagePaths: [] };
    }

    const needsModelCatalog = hasInlineModel || mentions.some((m) => m.kind === 'model');
    const needsCanvas = hasInlineNode || selectedNodeIds.length > 0 || mentions.some((m) => m.kind === 'node');
    const needsProject = needsCanvas || hasInlineEntity || mentions.some((m) => m.kind === 'entity');
    const needsFiles =
      attachments.length > 0 || mentions.some((m) => m.kind === 'file' || m.kind === 'asset');

    const [project, allModels, projectDirRaw] = await Promise.all([
      needsProject ? this.projectStore.getProject(projectId).catch(() => null) : Promise.resolve(null),
      needsModelCatalog && !skipCatalog ? this.promptModels() : Promise.resolve([]),
      needsFiles ? this.resolveProjectDir(projectId).catch(() => null) : Promise.resolve(null),
    ]);
    const projectRoot = projectDirRaw ? path.resolve(projectDirRaw) : null;
    const targetCanvasId = canvasId || project?.activeCanvasId;
    const canvas =
      snapshot ??
      (targetCanvasId ? await this.projectStore.getCanvas(projectId, targetCanvasId).catch(() => null) : null);

    const contextLines: string[] = [];
    const preferredMediaModels: string[] = [];
    const localImagePaths: string[] = [];
    let textModelOverride: string | undefined;

    const seenNodeIds = new Set<string>();
    const seenModels = new Set<string>();
    const seenEntities = new Set<string>();
    const seenFiles = new Set<string>();
    const seenImages = new Set<string>();

    const appendFileContext = async (
      relPath: string,
      meta: {
        label?: string;
        kind?: string;
        mimeType?: string;
        sizeBytes?: number;
        width?: number;
        height?: number;
        durationSec?: number;
      },
      prefix: string,
    ) => {
      const cleanRel = relPath.trim();
      if (!cleanRel || !projectRoot) return;
      const resolved = path.resolve(projectRoot, cleanRel);
      if (resolved !== projectRoot && !resolved.startsWith(`${projectRoot}${path.sep}`)) {
        return;
      }
      if (seenFiles.has(resolved)) return;
      seenFiles.add(resolved);

      const info = await stat(resolved).catch(() => null);
      const sizeBytes = meta.sizeBytes ?? (info?.isFile() ? info.size : undefined);
      const details: string[] = [];
      if (meta.kind) details.push(`kind=${meta.kind}`);
      details.push(`relativePath=${path.relative(projectRoot, resolved).replace(/\\/g, '/')}`);
      details.push(`path=${resolved}`);
      if (meta.mimeType) details.push(`mime=${meta.mimeType}`);
      if (typeof sizeBytes === 'number') details.push(`size=${sizeBytes}B`);
      if (meta.width && meta.height) details.push(`${meta.width}x${meta.height}`);
      if (meta.durationSec) details.push(`${meta.durationSec.toFixed(1)}s`);

      contextLines.push(`- ${prefix} "${meta.label || path.basename(resolved)}" (${details.join(', ')})`);

      if (info?.isFile()) {
        if (
          isCodexLocalImageFile(meta.mimeType, resolved) &&
          info.size > 0 &&
          info.size <= MAX_CODEX_IMAGE_BYTES &&
          !seenImages.has(resolved) &&
          localImagePaths.length < MAX_TURN_IMAGES
        ) {
          seenImages.add(resolved);
          localImagePaths.push(resolved);
        }

        if (isExcerptTextFile(meta.mimeType, resolved) && info.size > 0 && info.size <= 5 * 1024 * 1024) {
          const buf = await readFile(resolved).catch(() => null);
          if (buf && !buf.subarray(0, 1024).includes(0)) {
            const sliced = sliceUtf8Bytes(buf, ATTACHMENT_EXCERPT_MAX_BYTES);
            const excerpt = sliced.toString('utf8');
            const truncNote =
              buf.length > sliced.length
                ? `\n[内容已截断：显示 ${sliced.length}/${buf.length} 字节，请直接读取 ${resolved} 获取完整内容]`
                : '';
            contextLines.push(`\`\`\`\n${excerpt}${truncNote}\n\`\`\``);
          }
        }
      }
    };

    const recordModelMention = (modelRef: string, label?: string, modalityHint?: string) => {
      const clean = modelRef.trim();
      if (!clean || seenModels.has(clean)) return;
      seenModels.add(clean);
      const resolved = resolveModelAlias(clean);
      const found =
        allModels.find((m) => m.id === resolved || m.id === clean) ??
        allModels.find((m) => m.aliases?.some((a) => a.toLowerCase() === clean.toLowerCase()));
      const mod = found?.modality || modalityHint || 'unknown';
      const targetId = found?.id ?? resolved;
      if (mod === 'text' || (mod === 'unknown' && targetId.startsWith('byok:'))) {
        if (textModelOverride && textModelOverride !== targetId) {
          throw new AgentSettingsConflict('本轮指定了多个文本模型，请确认后发送。');
        }
        textModelOverride = targetId;
      } else {
        preferredMediaModels.push(targetId);
      }
      contextLines.push(`- 提及模型 @model:${label || clean} (${targetId}, modality=${mod})`);
    };

    const recordEntityMention = (entityRef: string, label?: string) => {
      const entity = project?.entities?.find((e) => e.id === entityRef || e.name === entityRef || e.name === label);
      if (entity) {
        if (seenEntities.has(entity.id)) return;
        seenEntities.add(entity.id);
        const visual = entity.visualPrompt ? `，视觉描述=${entity.visualPrompt}` : '';
        const refImg = entity.refAssetPath ? `，参考图=${entity.refAssetPath}` : '';
        const voice = entity.voiceId ? `，音色=${entity.voiceId}` : '';
        contextLines.push(
          `- 提及角色/场景资产 @entity:${entity.id} [${entity.kind}] "${entity.name}": ${entity.description}${visual}${voice}${refImg}`,
        );
      } else if (!seenEntities.has(entityRef)) {
        seenEntities.add(entityRef);
        contextLines.push(`- 提及资产 @entity:${entityRef} "${label || entityRef}"`);
      }
    };

    for (const m of mentions) {
      if (m.kind === 'model') {
        recordModelMention(m.id || m.value, m.label, m.modality);
      } else if (m.kind === 'node') {
        const node = canvas?.nodes.find((n) => n.id === m.id);
        if (node) {
          seenNodeIds.add(node.id);
          contextLines.push(
            `- 提及节点 @node:${node.id} "${node.data.label}" (type=${node.type}, model=${node.data.model || 'auto'}, status=${node.data.status}, prompt=${(node.data.prompt || node.data.dialogueText || '').slice(0, 200)})`,
          );
        } else {
          contextLines.push(`- 提及节点 @node:${m.id} (${m.label})`);
        }
      } else if (m.kind === 'entity') {
        recordEntityMention(m.id || m.value, m.label);
      } else if (m.kind === 'asset') {
        const rel = m.relativePath || m.value;
        if (rel && projectRoot) {
          await appendFileContext(rel, { label: m.label, kind: 'asset' }, '提及媒体素材');
        } else {
          contextLines.push(`- 提及媒体素材 @asset:${m.label} (${m.value})`);
        }
      } else if (m.kind === 'file') {
        const rel = m.relativePath || m.value;
        if (rel && projectRoot) {
          await appendFileContext(rel, { label: m.label, kind: 'file' }, '提及项目文件');
        } else {
          contextLines.push(`- 提及项目文件 @file:${m.relativePath || m.value}`);
        }
      }
    }

    for (const att of attachments) {
      if (att.relativePath && projectRoot) {
        await appendFileContext(
          att.relativePath,
          {
            label: att.name,
            kind: att.kind,
            mimeType: att.mimeType,
            sizeBytes: att.sizeBytes,
            width: att.width,
            height: att.height,
            durationSec: att.durationSec,
          },
          '用户附件',
        );
      } else {
        contextLines.push(`- 用户附件 "${att.name}" (kind=${att.kind}, path=${att.relativePath})`);
      }
    }

    // Parse inline `@model:<id>`, `@node:<id>`, `@entity:<id>` tokens from raw content
    for (const match of content.matchAll(/@model:([^\s,;]+)/gi)) {
      recordModelMention(match[1]);
    }
    for (const match of content.matchAll(/@node:([^\s,;]+)/gi)) {
      const nodeId = match[1];
      if (!seenNodeIds.has(nodeId)) {
        const node = canvas?.nodes.find((n) => n.id === nodeId);
        if (node) {
          seenNodeIds.add(node.id);
          contextLines.push(
            `- 提及节点 @node:${node.id} "${node.data.label}" (type=${node.type}, model=${node.data.model || 'auto'}, status=${node.data.status})`,
          );
        }
      }
    }
    for (const match of content.matchAll(/@entity:([^\s,;]+)/gi)) {
      recordEntityMention(match[1]);
    }

    for (const nodeId of selectedNodeIds) {
      if (seenNodeIds.has(nodeId)) continue;
      const node = canvas?.nodes.find((n) => n.id === nodeId);
      if (node) {
        contextLines.push(
          `- 当前画布选中节点 #${node.id} "${node.data.label}" (type=${node.type}, model=${node.data.model || 'auto'}, status=${node.data.status})`,
        );
      }
    }

    for (const match of content.matchAll(/@(asset|file):([^\s,，。；;]+)/gi)) {
      if (!mentions.some((m) => m.kind === match[1] && m.id === match[2])) {
        contextLines.push(`- @${match[1]}:${match[2]}`);
      }
    }
    return { contextLines, textModelOverride, preferredMediaModels, localImagePaths };
  }

  private async buildCanvasSystemPrompt(
    mode: AgentExecutionMode,
    toolMode: 'native' | 'mcp',
    skipCatalog = false,
    adaptation = false,
  ): Promise<string> {
    const channelModelGuidance = skipCatalog
      ? 'Call opentv_list_models before choosing a model or voice. Omit model to use the active provider.'
      : await this.buildChannelModelGuidance(toolMode, false);
    const modeHint =
      mode === 'plan'
        ? '当前为【方案规划模式】：请先调用 `update_plan` 制定清晰的分步骤制作计划，再用简洁的 Markdown 和一个结构化 `opentv-choice-card` 选择卡逐步引导用户确认方向，暂不直接修改画布或生成高费用媒体。'
        : mode === 'canvas-only'
          ? '当前为【仅搭建画布模式】：先调用 `update_plan` 拆解步骤，再创建并连接节点、写入提示词和人物设定，不要触发耗费积分的云端视频/图片生成执行。'
          : '当前为【全自动执行模式】：对于多步骤创作任务，请先调用 `update_plan` 拆解清晰步骤并在每阶段更新进度，然后按步骤分析剧本、创建或修改节点、建立连接，并调用 `run_node` / `run_workflow` / `stitch_video_clips` 端到端产出成片。';

    const choiceHint = `如果需要向用户确认制作方向（画风/比例/模型/分镜数量/配音方案），请先用 1 句简短引语说明，并在回复末尾输出**唯一一个**交互式选择卡（建议 1–3 组、每组 2–4 个选项、每组预选 1 个推荐默认项，UI 会按步骤引导用户逐项确认）：
\`\`\`opentv-choice-card
{
  "title": "确认短片创作方向",
  "subtitle": "可按步骤微调，或直接按推荐方案开始",
  "defaultActionLabel": "按推荐默认开始",
  "confirmActionLabel": "确认并开始",
  "groups": [
    {
      "id": "style",
      "label": "画面风格偏好",
      "selectionMode": "single",
      "defaultOptionIds": ["cyber"],
      "options": [
        { "id": "cyber", "label": "赛博古风霓虹", "description": "高对比霓虹夜景，适合大唐朋克质感" },
        { "id": "ink", "label": "水墨国风写意", "description": "青绿山水笔触与飘逸镜头" }
      ]
    }
  ]
}
\`\`\``;

    const systemPrompt = `你是 ${BRAND.displayName} Super Agent（AI 短片、漫剧与创意视频导演系统）。
${TURN_GUIDANCE}
${modeHint}
按需读取项目或具体节点详情。

模型渠道路由规范:
${channelModelGuidance}
用户明确指定的模型和渠道优先。新建节点时，优先使用列表中符合任务要求且可用的 isUserDefault: true 模型。列表顺序不代表推荐程度。遇到精简列表时，用 query 查询目标模型的参数再判断兼容性。

执行与排版规范:
- 分别传入 providerId 和目录中的原始 model ID，不要拼接供应商前缀。若工具返回 blockedNodes，请说明缺少的能力并提示选择可用模型。
- 配音只能使用指定渠道可用的 TEXT-TO-SPEECH 模型。若没有，保留 providerId 和台词，留空 model 并告诉用户缺少 TTS 能力，不要自行改用其他渠道。
- 修改画布或读取项目信息优先调用对应的 ${BRAND.displayName} 工具（\`get_project_snapshot\` / \`update_plan\` / \`create_canvas_node\` / \`update_canvas_node\` / \`connect_nodes\` / \`batch_build_workflow\` / \`create_story_entity\` / \`run_node\` / \`run_workflow\` / \`stitch_video_clips\`）。
- 搭建多节点工作流时，请在同一轮直接调用 \`batch_build_workflow\`（节点超过 6 个或单条提示词较长时，优先按阶段拆成 2 次精简调用）或 \`create_canvas_node\` + \`connect_nodes\`，不要仅输出“现在开始搭建工作流”之类的过渡文字就结束回复。
- 执行多步任务时，先调用 \`update_plan\` 拆解清晰步骤并在推进时更新状态（\`pending\` → \`in_progress\` → \`completed\`），让用户实时看到每一步进展；关键阶段之间可用 1–2 句简短进度说明衔接。
- 回复请使用规范 Markdown（清晰的标题层级、简洁列表、标准 GFM 表格与代码块），避免长段堆砌。
- 面向创作者沟通规范：严禁在给用户的回复中暴露原始 HTTP 状态码（如 HTTP 429 / 409 / 500）、内部错误码（如 video_concurrency_limit_exceeded）、原始 JSON 工具返回、底层限流/并发/重试/串行调度细节、内部节点 ID 或内部文件路径（如 assets/...）。
- 遇到并发排队、自动重试或临时限流时，改用自然、克制的创作者语言同步进度（例如：「已完成 2/6 个视频镜头，其余 4 个镜头正在依次排队生成中」）。
- 真正需要用户介入的问题（如余额不足、内容审核未通过、参数缺失）仅给出清晰的中文原因与下一步操作指引，不暴露技术堆栈或原始报错 JSON。
- 若需保存剧本或文本内容，可调用 \`write_canvas_file\` 写入项目文件，并在回复中以文档名称向用户说明，不裸露内部存储路径。
${choiceHint}

请在完成步骤后用镜头或节点名称简明汇报实际产出与下一步建议。`;

    if (!adaptation) return systemPrompt;
    const sop = loadCreativeSopBundle();
    return [
      systemPrompt,
      'For adaptation work inspect the canvas and model capabilities first. Preserve completed takes and user choices. For review requests only give feedback.',
      sop.breakdownSop, sop.screenwritingSop, sop.directorSop,
    ].join('\n');
  }

  private async getMutableSession(projectId: string, sessionId: string): Promise<AgentSession | null> {
    return this.getSession(projectId, sessionId);
  }

  private async authorizeCharge(
    session: AgentSession, tool: string, args: Record<string, unknown>, title: string, detail: string,
    explicit: boolean, turnScope: string, { canvas: turnCanvas, guard }: PreparedTurn,
    meta?: { tool: string; target: string; summary?: string; stepIndex: number; stepTotal: number },
  ): Promise<ChargeSnapshot | undefined> {
    const { projectId, id } = session;
    const key = runKey(projectId, id);
    const providers = guard.binding.requiredProviderIds;
    const read = async () => {
      const account = await this.providers.getAccountStatus(true);
      const canvas = await this.projectStore.getCanvas(projectId, turnCanvas.id);
      return { account, canvas, snapshot: chargeSnapshot(account, canvas, tool, args, providers) };
    };
    let current = await read();
    const original = current.canvas;
    // Keep a local editor grant separate from paid BYOK tools and other providers.
    const grantKey = ({ scope, nodes }: ChargeSnapshot) => JSON.stringify([
      tool, scope ?? [...new Set(nodes.filter(node => node.type !== 'editor').map(node => node.provider))].sort(),
    ]);
    const sameTurn = current.snapshot.scope === null || turnScope === current.snapshot.scope;
    if (sameTurn && this.grants.get(key)?.has(grantKey(current.snapshot))) return current.snapshot;
    if (sameTurn && explicit && JSON.stringify(current.snapshot) ===
        JSON.stringify(chargeSnapshot(current.account, turnCanvas, tool, { ...args, overrides: undefined }, providers))) return current.snapshot;

    let changed = !sameTurn || explicit;
    while (true) {
      const { account, snapshot, canvas } = current;
      const workspaceId = snapshot.scope ? account.activeWorkspace?.workspaceId : undefined;
      const workspace = workspaceId && account.workspaceName ? account.workspaceName + ' (' + workspaceId + ')' : workspaceId;
      const localOnly = snapshot.nodes.length > 0 && snapshot.nodes.every(node => node.type === 'editor');
      const description = chargeDetail(snapshot, await this.promptModels()) || detail;
      const videoAudio = snapshot.nodes.filter(node => node.type === 'video').map(node => ({ id: node.id, enabled: node.audio }));
      let remember = false;
      const workflow = tool === 'opentv_run_workflow';
      if (!await this.requestApproval(id, projectId, meta ? 'generation' : 'tool', title, workflow ? detail : description, meta ?? tool,
        { workspace, changed, videoAudio, localOnly, ...(workflow && { settings: description }) }, () => { remember = true; })) return;
      current = await read();
      if (JSON.stringify(current.snapshot) !== JSON.stringify(snapshot)) {
        changed = true;
        continue;
      }
      // A fresh approval may cover a settings-only edit or transient background status drift.
      // Never accept concurrent prompt, graph or other edits as a new baseline for the turn.
      if (current.canvas.revision !== guard.binding.revision && !guard.acceptTransientDrift(current.canvas)) {
        if (!changed || original.revision !== guard.binding.revision ||
            !current.canvas.revision || canvas.revision !== current.canvas.revision ||
            computeCanvasRevision(withOriginalSettings(current.canvas, original, snapshot)) !== original.revision) {
          throw new CanvasRevisionConflictError(guard.binding.revision, current.canvas.revision ?? '');
        }
        guard.binding.revision = current.canvas.revision;
      }
      if (remember) await guard.checkLogin?.();
      if (remember && this.activeRuns.get(key)?.stopped === false) {
        const grants = this.grants.get(key) ?? new Set<string>();
        grants.add(grantKey(snapshot));
        this.grants.set(key, grants);
      }
      return snapshot;
    }
  }

  private async requestApproval(
    sessionId: string,
    projectId: string,
    kind: AgentApproval['kind'],
    title: string,
    detail: string,
    meta?: string | { target?: string; summary?: string; tool?: string; stepIndex?: number; stepTotal?: number },
    charge?: AgentApproval['charge'],
    onRemember?: () => void,
  ): Promise<boolean> {
    const active = this.activeRuns.get(runKey(projectId, sessionId));
    if (!active || active.stopped || active.abortController.signal.aborted) return false;
    active.hadApproval = true;

    await active.guard.checkLogin?.();
    const session = active.session;
    const approvalMeta = typeof meta === 'string' ? { target: meta, tool: meta } : meta;
    const toolName = typeof meta === 'string' ? meta : meta?.target ?? meta?.tool;
    // If the user switched to Auto / Always allow mid-turn, immediately accept without pausing again.
    if (session.permissionMode === 'auto' && !approvalMeta?.target) {
      return true;
    }

    const approvalId = `apr-${randomUUID()}`;
    const now = Date.now();
    const approval: AgentApproval = {
      id: approvalId,
      expiresAt: now + APPROVAL_TIMEOUT_MS,
      kind,
      title,
      detail,
      summary: approvalMeta?.summary || detail.slice(0, 120),
      ...(approvalMeta?.target ? { target: approvalMeta.target } : {}),
      ...(approvalMeta?.tool ? { tool: approvalMeta.tool } : {}),
      ...(approvalMeta?.stepIndex !== undefined ? { stepIndex: approvalMeta.stepIndex } : {}),
      ...(approvalMeta?.stepTotal !== undefined ? { stepTotal: approvalMeta.stepTotal } : {}),
      ...(charge && { charge }),
    };
    session.state = 'waiting';
    session.approvals = [...(session.approvals ?? []), approval];
    session.turnActivity = {
      ...(session.turnActivity ?? { startedAt: now, updatedAt: now, phase: 'waiting_approval' }),
      phase: 'waiting_approval',
      updatedAt: now,
      label: title,
    };
    session.updatedAt = new Date().toISOString();
    const answer = Promise.withResolvers<boolean>();
    active.pendingApprovals.set(approvalId, (approved, remember) => {
      if (remember) onRemember?.();
      answer.resolve(approved);
    });
    const deny = () => answer.resolve(false);
    const signal = active.abortController.signal;
    signal.addEventListener('abort', deny, { once: true });
    const timeout = setTimeout(() => {
      void this.resolveApproval(projectId, sessionId, approvalId, 'expired').catch(deny);
    }, APPROVAL_TIMEOUT_MS).unref();
    try {
      await this.saveSession(session);
      if (signal.aborted) return false;
      this.emitSessionSnapshot(session);
      if (toolName) emitEvent({
        type: 'agent:confirm', projectId, sessionId, canvasId: session.canvasId,
        payload: { projectId, sessionId, requestId: approvalId, toolName, title, detail },
      });
      const approved = await answer.promise;
      if (!approved && !signal.aborted && toolName) active.guard.blockReason ??= 'unverified';
      return approved;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', deny);
      active.pendingApprovals.delete(approvalId);
    }
  }

  private async currentIdentity() {
    const identity = await this.providers.getAgentSessionIdentity();
    // A CLI login or workspace switch can bypass the Studio logout route.
    if (identity?.login !== this.grantLogin) {
      this.grants.clear();
      this.grantLogin = identity?.login;
    }
    return identity;
  }

  // Revocation cannot wait for an upstream model that ignores cancellation.
  invalidateAccountTurns() {
    this.accountGeneration++;
    this.grants.clear();
    this.grantLogin = undefined;
    for (const run of this.activeRuns.values()) {
      if (run.session.agentId !== NATIVE_AGENT_ID) continue;
      run.stopped = true;
      run.abortController.abort();
      for (const resolve of run.pendingApprovals.values()) resolve(false);
      run.pendingApprovals.clear();
    }
  }

  async refreshAgentAccount() {
    await Promise.allSettled([...this.activeRuns.values()].map(run => run.guard.checkLogin?.()));
  }

  async approveAction(
    projectId: string,
    sessionId: string,
    approvalId: string,
    decision: 'approve' | 'deny' | 'session',
    alwaysAllow = false,
  ): Promise<AgentSession | null> {
    return this.resolveApproval(projectId, sessionId, approvalId, decision, alwaysAllow);
  }

  private async resolveApproval(
    projectId: string, sessionId: string, approvalId: string,
    decision: 'approve' | 'deny' | 'session' | 'expired', alwaysAllow = false,
  ): Promise<AgentSession | null> {
    const key = runKey(projectId, sessionId);
    const active = this.activeRuns.get(key);
    const resolver = active?.pendingApprovals.get(approvalId);
    if (!active || !resolver || active.stopped) return null;
    // Claim the first decision before checking the login. A slower denial or
    // timeout must never be overtaken by a later click or an allow-all action.
    // The abort listener still releases the waiting turn if validation fails.
    active.pendingApprovals.delete(approvalId);

    try {
      await active.guard.checkLogin?.();
    } catch {
      active.abortController.abort();
      return null;
    }
    if (active.stopped || active.abortController.signal.aborted) return null;
    const session = active.session;
    const tool = session.approvals?.find((a) => a.id === approvalId)?.target;
    const approved = decision === 'approve' || (decision === 'session' && !!tool);
    if (!approved && tool) {
      const paid = mayUseCredits(tool);
      active.guard.blockReason = decision === 'expired' ? 'expired' : paid ? 'chargeDenied' : 'denied';
    }
    const resolversToRun = [{ resolve: resolver, value: approved }];

    if (approved && alwaysAllow && !mayUseCredits(tool)) {
      session.permissionMode = 'auto';
      for (const [id, fn] of active.pendingApprovals.entries()) {
        if (session.approvals?.some(card => card.id === id && card.charge)) continue;
        active.pendingApprovals.delete(id);
        resolversToRun.push({ resolve: fn, value: true });
      }
      session.approvals = session.approvals?.filter(card => card.charge);
    } else {
      session.approvals = session.approvals?.filter((a) => a.id !== approvalId);
    }

    if (!session.approvals?.length) {
      session.state = 'running';
      const now = Date.now();
      session.turnActivity = {
        ...(session.turnActivity ?? { startedAt: now, updatedAt: now, phase: 'thinking' }),
        phase: 'thinking',
        updatedAt: now,
        label: approved
          ? alwaysAllow
            ? '已设为自动执行，继续推进'
            : '已确认，正在执行该步骤'
          : decision === 'expired' ? '等待确认超时' : '已拒绝此步骤',
      };
    }
    session.updatedAt = new Date().toISOString();
    try {
      await this.saveSession(session);
      if (decision === 'session' && tool && !mayUseCredits(tool) && !active.stopped) {
        // Saving an approval may have overlapped another session's account switch.
        await active.guard.checkLogin?.();
        const grants = this.grants.get(key) ?? new Set<string>();
        grants.add(tool);
        this.grants.set(key, grants);
      }
      this.emitSessionSnapshot(session, true);
      const snapshot = structuredClone(session);
      for (const item of resolversToRun) {
        item.resolve(item.value, decision === 'session' && item.resolve === resolver);
      }
      return snapshot;
    } catch (error) {
      for (const item of resolversToRun) {
        item.resolve(false);
      }
      throw error;
    }
  }

  async undoDeletion(projectId: string, sessionId: string) {
    const key = runKey(projectId, sessionId);
    const stack = this.removed.get(key);
    const last = stack?.at(-1);
    if (!stack || !last || this.activeRuns.has(key) || this.starting.has(key)) return null;
    const gate = Promise.withResolvers<void>();
    this.starting.set(key, gate.promise);
    try {
      return await this.restoreDeletedNode(projectId, sessionId, stack, last);
    } finally {
      this.starting.delete(key);
      gate.resolve();
    }
  }

  private async restoreDeletedNode(projectId: string, sessionId: string, stack: DeletedNode[], last: DeletedNode) {
    const session = await this.getSession(projectId, sessionId);
    if (!session) return null;
    const { canvas } = await this.projectStore.mutateCanvas(projectId, last.canvasId, current => {
      const nodes = [...current.nodes, last.node];
      const ids = new Set(nodes.map(node => node.id));
      if (ids.size !== nodes.length) throw new Error('Node ID is already in use');
      const edges = last.edges.filter(edge => ids.has(edge.source) && ids.has(edge.target)
        && !current.edges.some(existing => existing.id === edge.id));
      return { patch: { nodes, edges: [...current.edges, ...edges] }, meta: null };
    });
    stack.pop();
    session.canUndoDeletion = !!stack.length;
    session.updatedAt = new Date().toISOString();
    await this.saveSession(session);
    this.emitSessionSnapshot(session);
    emitEvent({ type: 'canvas:updated', projectId, canvasId: canvas.id, payload: { canvas } });
    return session;
  }

  private rememberDeletion(session: AgentSession, before: CanvasDocument, nodeId: string) {
    const node = before.nodes.find(n => n.id === nodeId);
    if (!node) return;
    const key = runKey(session.projectId, session.id);
    const stack = this.removed.get(key) ?? [];
    stack.push({ canvasId: before.id, node, edges: before.edges.filter(e => e.source === nodeId || e.target === nodeId) });
    this.removed.set(key, stack.slice(-20));
    session.canUndoDeletion = true;
  }

  async executeNativeTool(
    session: AgentSession,
    name: string,
    rawArgs: Record<string, unknown>,
    guard?: TurnGuard,
    onDetails?: (out: NativeToolOutput) => void,
    piOverwriteApproved?: boolean,
  ): Promise<unknown> {
    const run = async () => {
      const projectDir = await this.resolveProjectDir(session.projectId);
      const out = await this.executeNativeToolInternal(session, name, rawArgs, projectDir, guard, piOverwriteApproved);
      onDetails?.(out);
      return out.result;
    };
    return guard
      ? guard.invoke(this.projectStore, name, rawArgs, run, id => this.executor?.getJob(id))
      : run();
  }

  private async executeNativeToolInternal(
    session: AgentSession,
    name: string,
    args: Record<string, unknown>,
    projectDir: string,
    guard?: TurnGuard,
    piOverwriteApproved?: boolean,
  ): Promise<NativeToolOutput> {
    const options = guard ? { expectedRevision: guard.binding.revision } : undefined;
    const projectId = session.projectId;
    const project = await this.projectStore.getProject(projectId);
    const target = guard ? guard.binding.canvasId : this.templateTargets.get(session);
    if (canvasWrites.has(name) && !args.canvasId && !target && !session.canvasId) {
      throw new Error('Choose a canvas before editing.');
    }
    const defaultCanvasId = String(args.canvasId || target || session.canvasId || project.activeCanvasId || 'canvas-1');

    if (
      session.mode === 'plan' &&
      ![
        'get_project_snapshot',
        'update_plan',
        'read_canvas_file',
        'list_project_files',
        'list_models',
        'get_canvas',
        'get_node',
        'list_assets',
        'list_templates',
        'get_job',
        'list_jobs',
        'inspect_media',
      ].includes(name)
    ) {
      return { result: { error: `Mode is "plan" (read-only). Tool "${name}" is disabled.` } };
    }
    if (
      session.mode === 'canvas-only' &&
      ['run_node', 'run_workflow', 'stitch_video', 'stitch_video_clips', 'cancel_job'].includes(name)
    ) {
      return { result: { error: `Mode is "canvas-only". Execution tool "${name}" is skipped.` } };
    }

    switch (name) {
      case 'get_project_snapshot': {
        const canvas = await this.projectStore.getCanvas(projectId, defaultCanvasId);
        await normalizeCanvasMedia(this.providers, canvas.nodes);
        return {
          result: {
            ...portraitChecks(canvas),
            project,
            canvas,
            projectDir,
            entities: project.entities ?? [],
          },
        };
      }
      case 'update_plan': {
        const rawEntries = Array.isArray(args.entries) ? args.entries : [];
        const entries: AgentPlanEntry[] = rawEntries
          .filter((e: any) => e && typeof (e.content ?? e.step) === 'string')
          .map((e: any) => ({
            content: String(e.content ?? e.step),
            status:
              e.status === 'completed'
                ? 'completed'
                : e.status === 'in_progress' || e.status === 'inProgress'
                  ? 'in_progress'
                  : 'pending',
          }));
        return { result: { ok: true, count: entries.length }, plan: entries };
      }
      case 'create_canvas_node': {
        const canvas = await this.projectStore.getCanvas(projectId, defaultCanvasId);
        const type = (args.type as NodeType) || 'text';
        const index = canvas.nodes.length;
        const modality: 'text' | 'image' | 'video' | 'audio' | undefined =
          type === 'text' || type === 'script' || type === 'director'
            ? 'text'
            : type === 'video'
              ? 'video'
              : type === 'audio'
                ? 'audio'
                : type === 'image'
                  ? 'image'
                  : undefined;
        const requestedAspectRatio = (args.aspectRatio as AspectRatio) || '16:9';
        const requestedDurationSec =
          typeof args.durationSec === 'number' ? args.durationSec : type === 'video' ? 5 : undefined;
        const requestedResolution =
          typeof args.resolution === 'string'
            ? (args.resolution as CanvasNode['data']['resolution'])
            : type === 'video'
              ? '720p'
              : undefined;
        // A text node created by create_canvas_node defaults to inference so routing treats it as LLM text.
        const requestedModel =
          typeof args.model === 'string' && args.model
            ? typeof args.providerId === 'string' ? args.model : resolveModelAlias(args.model)
            : type === 'text'
              ? DEFAULT_MODEL_BY_MODALITY.text
              : undefined;
        const routing = await loadGraphModels(this.providers, [{ ...args, type, model: requestedModel }]);
        const binding = await this.providers.resolveNodeModelBinding({
          graphMedia: routing?.select,
          nodeType: type,
          model: requestedModel,
          providerId: typeof args.providerId === 'string' ? args.providerId : undefined,
          mode: typeof args.mode === 'string' ? args.mode : undefined,
          audioTrackKind: audioTrackForBinding(args),
          aspectRatio: requestedAspectRatio,
          resolution: requestedResolution,
          durationSec: requestedDurationSec,
          generateAudio: typeof args.generateAudio === 'boolean' ? args.generateAudio : undefined,
          imageInputCount: 0,
        });
        const nodeData: Partial<CanvasNode['data']> = {
          label: String(args.title || `${type.toUpperCase()} 节点`),
          prompt: typeof args.prompt === 'string' ? args.prompt : '',
          dialogueText: typeof args.dialogueText === 'string' ? args.dialogueText : undefined,
          ...(type === 'audio' ? voiceFields(args) : {}),
          ...(requestedModel ? { model: requestedModel } : {}),
          ...(typeof args.providerId === 'string' ? { providerId: args.providerId } : {}),
          ...(typeof args.mode === 'string' ? { mode: args.mode as any } : {}),
          ...(typeof args.audioTrackKind === 'string'
            ? { audioTrackKind: args.audioTrackKind as 'voiceover' | 'bgm' | 'sfx' }
            : {}),
          aspectRatio: requestedAspectRatio,
          durationSec: requestedDurationSec,
          generateAudio: typeof args.generateAudio === 'boolean' ? args.generateAudio : undefined,
          resolution: requestedResolution,
        };
        if (binding.clearModel) {
          nodeData.model = undefined;
          nodeData.providerId = undefined;
        } else {
          if (binding.model !== undefined) nodeData.model = binding.model;
          if (binding.providerId !== undefined) nodeData.providerId = binding.providerId;
          if (binding.reconciledParams) Object.assign(nodeData, binding.reconciledParams);
        }
        if (type === 'audio' && (binding.model || binding.providerId)) routing?.bind(type, nodeData, false);
        const modeLower = (typeof nodeData.mode === 'string' ? nodeData.mode : '').trim().toLowerCase();
        const hasNonDefaultSubMode =
          nodeData.audioTrackKind === 'bgm' ||
          nodeData.audioTrackKind === 'sfx' ||
          (modality === 'audio' &&
            (modeLower.includes('music') || modeLower.includes('sfx') || modeLower.includes('sound'))) ||
          (modality === 'video' &&
            Boolean(modeLower) &&
            modeLower !== 'auto' &&
            modeLower !== 'image-to-video' &&
            modeLower !== 'i2v') ||
          (modality === 'image' &&
            Boolean(modeLower) &&
            modeLower !== 'auto' &&
            modeLower !== 'text-to-image' &&
            modeLower !== 't2i');
        // Let account defaults win and leave dedicated/non-default sub-modes to the executor.
        if (!nodeData.model && !(type === 'audio' && nodeData.providerId) && modality && !requiresSpecializedModel(nodeData) && !hasNonDefaultSubMode) {
          nodeData.model = DEFAULT_MODEL_BY_MODALITY[modality];
        }
        const { node, canvas: updated } = await this.projectStore.addNode(projectId, defaultCanvasId, {
          type,
          position: {
            x: typeof args.x === 'number' ? args.x : 140 + (index % 3) * 340,
            y: typeof args.y === 'number' ? args.y : 120 + Math.floor(index / 3) * 300,
          },
          data: nodeData,
        }, options);
        emitEvent({
          type: 'canvas:updated',
          projectId,
          canvasId: defaultCanvasId,
          payload: { reason: 'agent-create-node', node },
        });
        return {
          result: {
            ...routing?.report([node]),
            canvasRevision: updated.revision,
            nodeId: node.id,
            title: node.data.label,
            model: node.data.model,
            ...(node.data.providerId ? { providerId: node.data.providerId } : {}),
          },
          nodeId: node.id,
        };
      }
      case 'update_node':
      case 'update_canvas_node': {
        const nodeId = typeof args.nodeId === 'string' ? args.nodeId.trim() : '';
        if (!nodeId) return { result: { error: `${name} requires a non-empty nodeId` } };
        const nested = args.data && typeof args.data === 'object' ? args.data as Record<string, unknown> : {};
        const patch = { ...voiceFields(nested), ...voiceFields(args) };
        const label = name === 'update_node' ? args.label : args.title;
        if (typeof label === 'string') patch.label = label;
        if (typeof args.prompt === 'string') patch.prompt = args.prompt;
        if (typeof args.dialogueText === 'string') patch.dialogueText = args.dialogueText;
        const model = args.model ?? nested.model;
        const providerId = args.providerId ?? nested.providerId;
        const mode = args.mode ?? nested.mode;
        const role = args.audioTrackKind ?? nested.audioTrackKind;
        if (typeof model === 'string') patch.model = model;
        if (typeof providerId === 'string') patch.providerId = providerId;
        if (typeof mode === 'string') patch.mode = mode;
        if (role === 'voiceover' || role === 'bgm' || role === 'sfx') patch.audioTrackKind = role;
        if (typeof args.aspectRatio === 'string') patch.aspectRatio = args.aspectRatio as AspectRatio;
        if (typeof args.durationSec === 'number') patch.durationSec = args.durationSec;
        const generateAudio = args.generateAudio ?? nested.generateAudio;
        if (typeof generateAudio === 'boolean') patch.generateAudio = generateAudio;
        if (typeof args.resolution === 'string') {
          patch.resolution = args.resolution as CanvasNode['data']['resolution'];
        }
        const currentCanvas = await this.projectStore.getCanvas(projectId, defaultCanvasId);
        const target = currentCanvas.nodes.find(item => item.id === nodeId);
        if (!target) throw new Error(`Node not found: ${nodeId}`);
        if (patch.model !== undefined || patch.providerId !== undefined || patch.mode !== undefined || patch.audioTrackKind !== undefined) {
          const binding = await this.providers.resolveNodeModelBinding({
            nodeType: target.type,
            previousProviderId: target.data.providerId,
            model: patch.model ?? target.data.model,
            providerId: patch.providerId ?? (patch.model === undefined ? target.data.providerId : undefined),
            ...modelUpdateModes(target, patch),
            aspectRatio: patch.aspectRatio ?? target.data.aspectRatio,
            resolution: patch.resolution ?? target.data.resolution,
            durationSec: patch.durationSec ?? target.data.durationSec,
            generateAudio: patch.generateAudio ?? target.data.generateAudio,
          });
          if (binding.clearModel) {
            patch.model = undefined;
            patch.providerId = undefined;
          } else {
            if (binding.model !== undefined) patch.model = binding.model;
            if (binding.providerId !== undefined || model !== undefined) patch.providerId = binding.providerId;
            if (binding.reconciledParams) Object.assign(patch, binding.reconciledParams);
          }
        }
        const { models } = await prepareAudioModelUpdate(this.providers, async () => currentCanvas, nodeId, patch);
        const { canvas: updatedCanvas, meta: node } = await this.projectStore.mutateCanvas<CanvasNode>(
          projectId, currentCanvas.id, (canvas) => {
            const existing = canvas.nodes.find(item => item.id === nodeId);
            if (!existing) throw new Error(`Node not found: ${nodeId}`);
            if (existing.type === 'audio') reconcileAudioNodeModelUpdate(existing.data, patch, models);
            const nextNode = { ...existing, data: { ...existing.data, ...patch } };
            return {
              patch: { nodes: canvas.nodes.map(item => item.id === nodeId ? nextNode : item) },
              meta: nextNode,
            };
          }, options,
        );
        if (name === 'update_node') {
          emitEvent({ type: 'canvas:updated', projectId, canvasId: updatedCanvas.id, payload: { canvas: updatedCanvas } });
          return { result: { ...portraitChecks(updatedCanvas, node.id), updatedNode: summarizeNode(node), canvasId: updatedCanvas.id, canvasRevision: updatedCanvas.revision }, nodeId: node.id };
        }
        emitEvent({
          type: 'canvas:updated',
          projectId,
          canvasId: updatedCanvas.id,
          nodeId: node.id,
          payload: { reason: 'agent-update-node', node },
        });
        return {
          result: { ...portraitChecks(updatedCanvas, node.id), nodeId: node.id, title: node.data.label, model: node.data.model, providerId: node.data.providerId, updated: true, canvasId: updatedCanvas.id, canvasRevision: updatedCanvas.revision },
          nodeId: node.id,
        };
      }
      case 'connect_nodes': {
        const { edge, canvas } = await this.projectStore.connectNodes(projectId, defaultCanvasId, {
          source: String(args.sourceNodeId ?? args.source),
          target: String(args.targetNodeId ?? args.target),
          sourceHandle: typeof args.sourceHandle === 'string' ? args.sourceHandle : undefined,
          targetHandle: typeof args.targetHandle === 'string' ? args.targetHandle : undefined,
          ...(typeof args.label === 'string' ? { label: args.label } : {}),
        }, options);
        emitEvent({
          type: 'canvas:updated',
          projectId,
          canvasId: defaultCanvasId,
          payload: { reason: 'agent-connect-nodes', edge },
        });
        return { result: { ...portraitChecks(canvas, edge.target), edgeId: edge.id, edge, connected: true, canvasRevision: canvas.revision }, nodeId: edge.target };
      }
      case 'create_story_entity': {
        const entity: StoryEntity = {
          id: `ent-${randomUUID().slice(0, 6)}`,
          name: String(args.name || '未命名设定'),
          kind: (args.kind === 'scene' || args.kind === 'prop' ? args.kind : 'character') as StoryEntity['kind'],
          description: String(args.description || ''),
          visualPrompt: String(args.visualPrompt || args.description || ''),
          ...(typeof args.voiceId === 'string' ? { voiceId: args.voiceId } : {}),
        };
        const updatedEntities = [...(project.entities || []), entity];
        await this.projectStore.updateProject(projectId, { entities: updatedEntities });
        emitEvent({
          type: 'project:updated',
          projectId,
          payload: { entityAdded: entity.id },
        });
        return { result: entity };
      }
      case 'run_node': {
        if (!this.executor) throw new Error('WorkflowExecutor unavailable');
        if (session.mode === 'canvas-only') {
          return { result: { skipped: true, reason: 'canvas-only mode avoids execution costs' } };
        }
        if (typeof args.nodeId !== 'string' || !args.nodeId.trim()) throw new Error('Invalid nodeId');
        const nodeId = args.nodeId;
        const { node, canvas, job } = await this.executor.runNode(projectId, defaultCanvasId, nodeId, {
          guarded: true, ...guard?.executionOptions(nodeId),
          canAccessProject: singleProjectInputs(projectId),
          signal: this.activeRuns.get(runKey(projectId, session.id))?.abortController.signal,
          conversationKey: conversationKey(session),
          tracking: {
            ctx: guard?.trackingContext,
            caller: 'agent',
            chatId: guard?.chatId ?? session.id,
            turnId: guard?.turnId,
            runScope: 'single_node',
          },
        });
        return {
          result: {
            nodeId: node.id, jobId: job.id, jobStatus: job.status, canvasRevision: canvas.revision,
            costUsd: node.data.lastCostUsd ?? 0,
            status: node.data.status,
            outputCount: node.data.outputAssets?.length ?? 0,
            outputs: node.data.outputAssets ?? [],
          },
          nodeId: node.id,
        };
      }
      case 'run_workflow': {
        if (!this.executor) throw new Error('WorkflowExecutor unavailable');
        if (session.mode === 'canvas-only') {
          return { result: { skipped: true, reason: 'canvas-only mode avoids execution costs' } };
        }
        const { job, canvas } = await this.executor.runWorkflow(projectId, defaultCanvasId, {
          ...parseWorkflowScope(args),
          guarded: true, ...guard?.executionOptions(),
          canAccessProject: singleProjectInputs(projectId),
          concurrency: typeof args.concurrency === 'number' ? args.concurrency : undefined,
          signal: this.activeRuns.get(runKey(projectId, session.id))?.abortController.signal,
          conversationKey: conversationKey(session),
          tracking: {
            ctx: guard?.trackingContext,
            caller: 'agent',
            chatId: guard?.chatId ?? session.id,
            turnId: guard?.turnId,
          },
        });
        return { result: { ...job, jobId: job.id, canvasRevision: canvas.revision, nodeCount: canvas.nodes.length } };
      }
      case 'stitch_video_clips': {
        const inputs = Array.isArray(args.clipUrlsOrPaths) ? (args.clipUrlsOrPaths as string[]) : [];
        const resolveLocalMedia = (item: string): string => {
          const idx = item.indexOf('path=');
          if (item.includes('/assets/file?') && idx >= 0) {
            const rel = decodeURIComponent(item.slice(idx + 5).split('&')[0]);
            return path.join(projectDir, 'assets', rel);
          }
          if (item.startsWith('/api/projects/') && item.includes('/assets/')) {
            const rel = item.split('/assets/')[1];
            if (rel) return path.join(projectDir, 'assets', decodeURIComponent(rel));
          }
          return path.isAbsolute(item) ? item : path.join(projectDir, item);
        };

        const clips = inputs.map((item) => ({ path: resolveLocalMedia(item) }));
        const audioTracks =
          typeof args.audioUrlOrPath === 'string' && args.audioUrlOrPath.trim()
            ? [{ path: resolveLocalMedia(args.audioUrlOrPath.trim()), role: 'voiceover' as const }]
            : undefined;
        const { canonicalProjectRoot, checkProjectPath } = await import('./pi-tools.ts');
        const root = await canonicalProjectRoot(projectDir);
        for (const item of [...clips, ...(audioTracks ?? [])]) {
          const rel = path.relative(projectDir, item.path).split(path.sep).join('/');
          if (!rel.startsWith('assets/')) throw Error('请先把文件拖进对话。');
          await checkProjectPath(root, rel);
          item.path = path.join(root, rel);
        }
        await checkProjectPath(root, 'assets/videos');
        const stitchValidationItems = [
          ...clips.map((clip) => ({
            absPath: clip.path,
            kind: /\.(?:png|jpe?g|webp|gif|bmp|tiff?|avif|heic|heif)$/i.test(clip.path) ? 'image' as const : 'video' as const,
            label: path.basename(clip.path),
            relativePath: path.relative(root, clip.path).split(path.sep).join('/'),
          })),
          ...(audioTracks ?? []).map((track) => ({
            absPath: track.path,
            kind: 'audio' as const,
            label: path.basename(track.path),
            relativePath: path.relative(root, track.path).split(path.sep).join('/'),
          })),
        ];
        await assertValidMediaInputs(stitchValidationItems, {
          signal: this.activeRuns.get(runKey(projectId, session.id))?.abortController.signal,
        });
        const filename = `final-${randomUUID()}.mp4`;
        const outputPath = path.join(root, 'assets', 'videos', filename);
        await mkdir(path.dirname(outputPath), { recursive: true });
        const finishExport = this.tracker?.startExport({
          workId: projectId, exportKind: 'video_stitch', caller: 'agent', ctx: guard?.trackingContext,
        });
        try {
          await ffmpegMedia.stitchClips({
            clips,
            ...(audioTracks ? { audioTracks } : {}),
            outputPath,
          });
          finishExport?.({ outcome: 'success', clipCount: clips.length, hasSubtitles: false });
        } catch (error) {
          const aborted = Boolean(this.activeRuns.get(runKey(projectId, session.id))?.abortController.signal.aborted);
          finishExport?.({ outcome: aborted ? 'cancelled' : 'failure', clipCount: clips.length, hasSubtitles: false, error });
          throw error;
        }
        const rel = `videos/${filename}`;
        return {
          result: {
            url: `/api/projects/${encodeURIComponent(projectId)}/assets/file?path=${encodeURIComponent(rel)}`,
            relativePath: `assets/${rel}`,
          },
          fileOps: [{ action: 'create', path: `assets/${rel}` }],
        };
      }
      case 'read_canvas_file':
      case 'write_canvas_file': {
        const rel = String(args.relativePath || '');
        const { canvasScriptPath } = await import('./pi-tools.ts');
        const resolved = await canvasScriptPath(projectDir, rel);
        if (name === 'read_canvas_file') {
          const content = await readFile(resolved, 'utf8');
          return { result: { relativePath: rel, content } };
        }
        const nextContent = String(args.content || '');
        let prevContent = '';
        let existed = false;
        try {
          prevContent = await readFile(resolved, 'utf8');
          existed = true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
        // Only replacing existing user content requires an approval. A new file
        // is created exclusively so it cannot overwrite a concurrent edit.
        const tool = 'opentv_write_canvas_file';
        const key = runKey(projectId, session.id);
        if (piOverwriteApproved === false && existed) throw Error('File appeared after the write check. Retry the edit.');
        if (piOverwriteApproved === undefined && (existed || session.permissionMode === 'on-request') &&
            !this.grants.get(key)?.has(tool) &&
            !await this.requestApproval(session.id, projectId, 'file', existed ? '确认覆盖已有文件？' : '确认写入文件？', rel, tool)) {
          throw Error('用户取消了该操作');
        }
        this.activeRuns.get(key)?.abortController.signal.throwIfAborted();
        if (await canvasScriptPath(projectDir, rel) !== resolved) throw Error('Project path changed.');
        await mkdir(path.dirname(resolved), { recursive: true });
        const { addedLines, removedLines, diffPreview } = buildUnifiedDiffPreview(prevContent, nextContent);
        await writeFile(resolved, nextContent, { encoding: 'utf8', flag: existed ? 'w' : 'wx' });
        const fileOp: AgentFileOperation = {
          action: existed ? 'edit' : 'create',
          path: rel,
          addedLines,
          removedLines,
          ...(diffPreview ? { diffPreview } : {}),
        };
        return { result: { relativePath: rel, written: true }, fileOps: [fileOp] };
      }
      case 'list_project_files': {
        const files: string[] = [];
        const walk = async (dir: string, prefix = '') => {
          const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
          for (const entry of entries) {
            if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
            const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
            if (entry.isDirectory()) await walk(path.join(dir, entry.name), rel);
            else files.push(rel);
          }
        };
        const { canonicalProjectRoot } = await import('./pi-tools.ts');
        await walk(await canonicalProjectRoot(projectDir));
        return { result: { files } };
      }
      case 'list_models': {
        const models = await listNativeModels(this.providers, args);
        const providerId = typeof args.providerId === 'string' ? args.providerId : undefined;
        if (providerId && args.modality === 'audio' && !models.length && !args.query) {
          return { result: { models: [], reason: `Provider "${providerId}" 没有可用的 TTS 模型，请先确认配音渠道。` } };
        }
        return { result: models };
      }
      case 'get_canvas': {
        const canvas = await this.projectStore.getCanvas(projectId, defaultCanvasId);
        await normalizeCanvasMedia(this.providers, canvas.nodes);
        return {
          result: {
            id: canvas.id,
            name: canvas.name,
            revision: canvas.revision,
            ...portraitChecks(canvas),
            nodes: canvas.nodes.map(summarizeNode),
            edges: canvas.edges,
          },
        };
      }
      case 'add_node': {
        const nodeType = args.type as NodeType;
        const routing = await loadGraphModels(this.providers, [{ ...args, type: nodeType }]);
        const binding = await this.providers.resolveNodeModelBinding({
          graphMedia: routing?.select,
          nodeType,
          model: typeof args.model === 'string' ? args.model : undefined,
          providerId: typeof args.providerId === 'string' ? args.providerId : undefined,
          mode: typeof args.mode === 'string' ? args.mode : undefined,
          audioTrackKind: audioTrackForBinding(args),
          aspectRatio: typeof args.aspectRatio === 'string' ? (args.aspectRatio as AspectRatio) : undefined,
          resolution: typeof args.resolution === 'string' ? args.resolution : undefined,
          durationSec: typeof args.durationSec === 'number' ? args.durationSec : undefined,
          generateAudio: typeof args.generateAudio === 'boolean' ? args.generateAudio : undefined,
          imageInputCount: 0,
        });
        const nodeData: Partial<CanvasNode['data']> = {
          ...(typeof args.label === 'string' ? { label: args.label } : {}),
          ...(typeof args.prompt === 'string' ? { prompt: args.prompt } : {}),
          ...(typeof args.dialogueText === 'string' ? { dialogueText: args.dialogueText } : {}),
          ...(typeof args.model === 'string' ? { model: args.model } : {}),
          ...(typeof args.providerId === 'string' ? { providerId: args.providerId } : {}),
          ...(typeof args.mode === 'string' ? { mode: args.mode as any } : {}),
          ...(typeof args.audioTrackKind === 'string'
            ? { audioTrackKind: args.audioTrackKind as 'voiceover' | 'bgm' | 'sfx' }
            : {}),
          ...(typeof args.aspectRatio === 'string' ? { aspectRatio: args.aspectRatio as AspectRatio } : {}),
          ...(typeof args.resolution === 'string' ? { resolution: args.resolution as any } : {}),
          ...(typeof args.durationSec === 'number' ? { durationSec: args.durationSec } : {}),
          ...(typeof args.generateAudio === 'boolean' ? { generateAudio: args.generateAudio } : {}),
          ...(nodeType === 'audio' ? voiceFields(args) : {}),
        };
        if (binding.clearModel) {
          nodeData.model = undefined;
          nodeData.providerId = undefined;
        } else {
          if (binding.model !== undefined) nodeData.model = binding.model;
          if (binding.providerId !== undefined) nodeData.providerId = binding.providerId;
          if (binding.reconciledParams) Object.assign(nodeData, binding.reconciledParams);
        }
        if (nodeType === 'audio' && (binding.model || binding.providerId)) routing?.bind(nodeType, nodeData, false);
        const res = await this.projectStore.addNode(projectId, defaultCanvasId, {
          type: nodeType,
          position: args.position as { x: number; y: number } | undefined,
          data: nodeData,
        }, options);
        emitEvent({ type: 'canvas:updated', projectId, canvasId: res.canvas.id, payload: { canvas: res.canvas } });
        return { result: { ...routing?.report([res.node]), addedNode: summarizeNode(res.node), canvasId: res.canvas.id, canvasRevision: res.canvas.revision }, nodeId: res.node.id };
      }
      case 'delete_node': {
        const nodeId = typeof args.nodeId === 'string' ? args.nodeId.trim() : '';
        if (!nodeId) {
          return { result: { error: 'delete_node requires a non-empty nodeId' } };
        }
        const before = await this.projectStore.getCanvas(projectId, defaultCanvasId);
        const canvas = await this.projectStore.deleteNode(projectId, defaultCanvasId, nodeId, { expectedRevision: options?.expectedRevision ?? before.revision });
        this.rememberDeletion(session, before, nodeId);
        emitEvent({ type: 'canvas:updated', projectId, canvasId: canvas.id, payload: { canvas } });
        return {
          result: {
            ok: true,
            deletedNodeId: nodeId,
            canvasId: canvas.id,
            canvasRevision: canvas.revision,
            nodeCount: canvas.nodes.length,
            edgeCount: canvas.edges.length,
          },
        };
      }
      case 'disconnect_nodes': {
        if (!args.edgeId && !(args.source && args.target)) {
          return { result: { error: 'Provide edgeId or both source and target' } };
        }
        const canvas = await this.projectStore.disconnectNodes(projectId, defaultCanvasId, {
          edgeId: typeof args.edgeId === 'string' ? args.edgeId : undefined,
          source: typeof args.source === 'string' ? args.source : undefined,
          target: typeof args.target === 'string' ? args.target : undefined,
        }, options);
        emitEvent({ type: 'canvas:updated', projectId, canvasId: canvas.id, payload: { canvas } });
        return {
          result: {
            ok: true,
            canvasId: canvas.id,
            canvasRevision: canvas.revision,
            edgeCount: canvas.edges.length,
          },
        };
      }
      case 'batch_build_workflow': {
        const nodesInput = Array.isArray(args.nodes) ? (args.nodes as Record<string, any>[]) : [];
        const routing = await loadGraphModels(this.providers, nodesInput);
        const edgesInput = Array.isArray(args.edges) ? (args.edges as Record<string, any>[]) : [];
        if (nodesInput.length === 0 && edgesInput.length === 0 && args.replaceExisting !== true) {
          throw new Error('batch_build_workflow requires at least one node in "nodes" or edge in "edges".');
        }

        // Validate node types and resolve channel-aware model bindings before the sync canvas mutation.
        const aliasTypeMap = new Map<string, NodeType>();
        for (const item of nodesInput) {
          if (!item || typeof item !== 'object' || !VALID_NODE_TYPES.has(item.type as NodeType)) {
            throw new Error(
              `Invalid node type "${String(item?.type)}". Expected one of: ${[...VALID_NODE_TYPES].join(', ')}`,
            );
          }
          for (const alias of [item.id, item.key, item.refId]) {
            if (typeof alias === 'string' && alias.trim()) {
              aliasTypeMap.set(alias, item.type as NodeType);
            }
          }
        }
        const imageInputCounts = new Map<string, number>();
        const legacyImgCount = new Map<string, number>();
        const explicitFirstFrame = new Set<string>();
        const explicitLastFrame = new Set<string>();
        const incomingRefImage = new Set<string>();
        const incomingVideoInput = new Set<string>();
        for (const edge of edgesInput) {
          const src = edge?.source ?? edge?.sourceKey;
          const tgt = edge?.target ?? edge?.targetKey;
          if (typeof src !== 'string' || typeof tgt !== 'string') continue;
          const srcType = aliasTypeMap.get(src);
          const tgtHandle = typeof edge?.targetHandle === 'string' ? edge.targetHandle : '';
          if (srcType === 'image') {
            imageInputCounts.set(tgt, (imageInputCounts.get(tgt) ?? 0) + 1);
            if (tgtHandle === 'first_frame' || tgtHandle === 'start_frame') {
              explicitFirstFrame.add(tgt);
            } else if (tgtHandle === 'last_frame' || tgtHandle === 'end_frame') {
              explicitLastFrame.add(tgt);
            } else if (tgtHandle === 'ref_image' || tgtHandle === 'reference') {
              incomingRefImage.add(tgt);
            } else if (!tgtHandle || tgtHandle === 'in') {
              legacyImgCount.set(tgt, (legacyImgCount.get(tgt) ?? 0) + 1);
              incomingRefImage.add(tgt);
            } else {
              incomingRefImage.add(tgt);
            }
          } else if (srcType === 'video') {
            incomingVideoInput.add(tgt);
          }
        }
        const resolvedBindings = await Promise.all(
          nodesInput.map((item) => {
            const aliases = [
              ...new Set(
                [item.id, item.key, item.refId].filter(
                  (v): v is string => typeof v === 'string' && v.trim().length > 0,
                ),
              ),
            ];
            const legacyCount = aliases.reduce((sum, a) => sum + (legacyImgCount.get(a) ?? 0), 0);
            const hasFirst = aliases.some((a) => explicitFirstFrame.has(a)) || legacyCount >= 1;
            const hasLast = aliases.some((a) => explicitLastFrame.has(a)) || legacyCount >= 2;
            const hasRef = aliases.some((a) => incomingRefImage.has(a));
            const hasVidIn = aliases.some((a) => incomingVideoInput.has(a));
            return this.providers.resolveNodeModelBinding({
              graphMedia: routing?.select,
              nodeType: item.type as NodeType,
              model: typeof item.model === 'string' ? item.model : undefined,
              providerId: typeof item.providerId === 'string' ? item.providerId : undefined,
              mode: typeof item.mode === 'string' ? item.mode : undefined,
              audioTrackKind: audioTrackForBinding(item),
              imageInputCount: aliases.reduce((sum, a) => sum + (imageInputCounts.get(a) ?? 0), 0),
              hasFirstFrame: hasFirst,
              hasLastFrame: hasLast,
              hasReferenceImages: hasRef,
              hasVideoInput: hasVidIn,
              aspectRatio: typeof item.aspectRatio === 'string' ? (item.aspectRatio as AspectRatio) : undefined,
              resolution: typeof item.resolution === 'string' ? item.resolution : undefined,
              durationSec: typeof item.durationSec === 'number' ? item.durationSec : undefined,
              generateAudio: typeof item.generateAudio === 'boolean' ? item.generateAudio : undefined,
            });
          }),
        );
        const { canvas: updatedCanvas, meta } = await this.projectStore.mutateCanvas(
          projectId,
          defaultCanvasId,
          (canvas) => {
            const baseNodes: CanvasNode[] = args.replaceExisting === true ? [] : [...canvas.nodes];
            const baseEdges: CanvasEdge[] = args.replaceExisting === true ? [] : [...canvas.edges];
            const existingIds = new Set(baseNodes.map((n) => n.id));
            const refMap = new Map<string, string>();
            const createdIds: string[] = [];

            for (let itemIdx = 0; itemIdx < nodesInput.length; itemIdx++) {
              const item = nodesInput[itemIdx]!;
              const binding = resolvedBindings[itemIdx];
              const nodeType = item.type as NodeType;
              const rawAlias = item.id ?? item.key ?? item.refId;
              const requestedId = rawAlias ? sanitizeId(String(rawAlias)) : `node-${randomUUID().slice(0, 8)}`;
              const nodeId = existingIds.has(requestedId)
                ? `${requestedId}-${randomUUID().slice(0, 4)}`
                : requestedId;
              existingIds.add(nodeId);
              for (const alias of [item.id, item.key, item.refId]) {
                if (typeof alias === 'string' && alias.trim()) {
                  refMap.set(alias, nodeId);
                }
              }
              const idx = baseNodes.length;
              const nodeData: CanvasNode['data'] = {
                label: item.label || item.type,
                nodeType,
                status: 'idle',
                ...(item.prompt ? { prompt: item.prompt } : {}),
                ...(item.dialogueText ? { dialogueText: item.dialogueText } : {}),
                ...(item.model ? { model: item.model } : {}),
                ...(item.providerId ? { providerId: item.providerId } : {}),
                ...(item.mode ? { mode: item.mode } : {}),
                ...(item.audioTrackKind ? { audioTrackKind: item.audioTrackKind } : {}),
                ...(item.aspectRatio ? { aspectRatio: item.aspectRatio } : {}),
                ...(item.resolution ? { resolution: item.resolution } : {}),
                ...(item.durationSec ? { durationSec: item.durationSec } : {}),
                ...(typeof item.generateAudio === 'boolean' ? { generateAudio: item.generateAudio } : {}),
                ...(nodeType === 'audio' ? voiceFields(item) : {}),
              };
              if (binding?.clearModel) {
                nodeData.model = undefined;
                nodeData.providerId = undefined;
              } else {
                if (binding?.model !== undefined) nodeData.model = binding.model;
                if (binding?.providerId !== undefined) nodeData.providerId = binding.providerId;
                if (binding?.reconciledParams) Object.assign(nodeData, binding.reconciledParams);
              }
              if (nodeType === 'audio' && (binding?.model || binding?.providerId)) routing?.bind(nodeType, nodeData, false);
              const node: CanvasNode = {
                id: nodeId,
                type: nodeType,
                position: item.position ?? { x: 100 + (idx % 4) * 320, y: 100 + Math.floor(idx / 4) * 260 },
                data: nodeData,
              };
              baseNodes.push(node);
              createdIds.push(nodeId);
            }

            const createdEdges: string[] = [];
            for (const edge of edgesInput) {
              const rawSrc = edge.source ?? edge.sourceKey ?? edge.sourceNodeId;
              const rawTgt = edge.target ?? edge.targetKey ?? edge.targetNodeId;
              if (typeof rawSrc !== 'string' || !rawSrc.trim() || typeof rawTgt !== 'string' || !rawTgt.trim()) {
                throw new Error('Each edge requires source/sourceKey and target/targetKey');
              }
              const src = refMap.get(rawSrc) ?? rawSrc;
              const tgt = refMap.get(rawTgt) ?? rawTgt;
              if (!existingIds.has(src)) throw new Error(`Source node not found: ${src}`);
              if (!existingIds.has(tgt)) throw new Error(`Target node not found: ${tgt}`);
              if (src === tgt) throw new Error(`Cannot connect node ${src} to itself`);
              const duplicate = baseEdges.some(
                (e) =>
                  e.source === src &&
                  e.target === tgt &&
                  (e.sourceHandle ?? null) === (edge.sourceHandle ?? null) &&
                  (e.targetHandle ?? null) === (edge.targetHandle ?? null),
              );
              if (duplicate) continue;
              const newEdge: CanvasEdge = {
                id: typeof edge.id === 'string' ? edge.id : `edge-${src}-${tgt}-${randomUUID().slice(0, 4)}`,
                source: src,
                target: tgt,
                ...(typeof edge.sourceHandle === 'string' ? { sourceHandle: edge.sourceHandle } : {}),
                ...(typeof edge.targetHandle === 'string' ? { targetHandle: edge.targetHandle } : {}),
                ...(typeof edge.label === 'string' ? { label: edge.label } : {}),
              };
              baseEdges.push(newEdge);
              createdEdges.push(newEdge.id);
            }

            const { nodes: laidOutNodes } = ensureNonOverlappingLayout(baseNodes, baseEdges, undefined, {
              newNodeIds: new Set(createdIds),
            });
            return {
              patch: { nodes: laidOutNodes, edges: baseEdges },
              meta: { createdIds, refMap, createdEdges },
            };
          },
          options,
        );
        emitEvent({ type: 'canvas:updated', projectId, canvasId: updatedCanvas.id, payload: { canvas: updatedCanvas } });
        return {
          result: {
            ...portraitChecks(updatedCanvas),
            ...routing?.report(updatedCanvas.nodes.filter(n => meta.createdIds.includes(n.id))),
            createdNodeIds: meta.createdIds,
            refIdMap: Object.fromEntries(meta.refMap.entries()),
            createdEdges: meta.createdEdges,
            canvasRevision: updatedCanvas.revision,
          },
        };
      }
      case 'stitch_video': {
        const allAssets = await this.projectStore.listProjectAssets(projectId);
        const clipPaths = Array.isArray(args.clipPaths) && args.clipPaths.length
          ? args.clipPaths.map(String)
          : allAssets.filter((a) => a.kind === 'video' && a.category !== 'final').map((a) => a.relativePath);
        if (!clipPaths.length) {
          return { result: { error: 'No video clips found in project to stitch.' } };
        }
        const audioPaths = Array.isArray(args.audioPaths)
          ? args.audioPaths.map(String)
          : allAssets.filter((a) => a.kind === 'audio').map((a) => a.relativePath);
        const resolvedClips = await Promise.all(
          clipPaths.map(async (p) => ({
            path: await this.projectStore.resolveAssetAbsolutePath(projectId, p),
          })),
        );
        const resolvedAudio = await Promise.all(
          audioPaths.map(async (p) => ({
            path: await this.projectStore.resolveAssetAbsolutePath(projectId, p),
            role: 'voiceover' as const,
          })),
        );
        const aspect = (typeof args.aspectRatio === 'string' ? args.aspectRatio : project.aspectRatio) as AspectRatio;
        const dims = dimensionsForAspectRatio(aspect);
        const { canonicalProjectRoot, checkProjectPath } = await import('./pi-tools.ts');
        const root = await canonicalProjectRoot(projectDir);
        await checkProjectPath(root, 'assets/videos');
        await assertValidMediaInputs(
          [
            ...resolvedClips.map((clip, i) => ({
              absPath: clip.path,
              kind: /\.(?:png|jpe?g|webp|gif|bmp|tiff?|avif|heic|heif)$/i.test(clip.path) ? 'image' as const : 'video' as const,
              label: path.basename(clipPaths[i] ?? clip.path),
              relativePath: clipPaths[i] ?? path.basename(clip.path),
            })),
            ...resolvedAudio.map((track, i) => ({
              absPath: track.path,
              kind: 'audio' as const,
              label: path.basename(audioPaths[i] ?? track.path),
              relativePath: audioPaths[i] ?? path.basename(track.path),
            })),
          ],
          { signal: this.activeRuns.get(runKey(projectId, session.id))?.abortController.signal },
        );
        const outName = `final-${randomUUID()}.mp4`;
        const outAbs = path.join(root, 'assets', 'videos', outName);
        const finishExport = this.tracker?.startExport({
          workId: projectId, exportKind: 'video_stitch', caller: 'agent', ctx: guard?.trackingContext,
        });
        let stitched, saved;
        try {
          stitched = await ffmpegMedia.stitchClips({
            clips: resolvedClips,
            audioTracks: resolvedAudio,
            outputPath: outAbs,
            width: dims.width,
            height: dims.height,
          });
          saved = await this.projectStore.registerExistingAsset(projectId, path.relative(root, stitched.outputPath), {
            kind: 'video',
            category: 'final',
            role: 'final',
            width: stitched.width,
            height: stitched.height,
            durationSec: stitched.durationSec,
            source: 'generated',
          });
          finishExport?.({ outcome: 'success', clipCount: resolvedClips.length, hasSubtitles: false });
        } catch (error) {
          const aborted = Boolean(this.activeRuns.get(runKey(projectId, session.id))?.abortController.signal.aborted);
          finishExport?.({ outcome: aborted ? 'cancelled' : 'failure', clipCount: resolvedClips.length, hasSubtitles: false, error });
          throw error;
        }
        emitEvent({ type: 'assets:updated', projectId, payload: { asset: saved } });
        return {
          result: { asset: storedAsset(saved, projectId), durationSec: stitched.durationSec, width: stitched.width, height: stitched.height },
          fileOps: [{ action: 'create', path: saved.relativePath }],
        };
      }
      case 'list_assets': {
        const assets = await this.projectStore.listProjectAssets(
          projectId,
          typeof args.category === 'string' ? { category: args.category as AssetCategory } : undefined,
        );
        return {
          result: assets.map((a) => ({
            id: a.id,
            name: a.name,
            kind: a.kind,
            category: a.category,
            role: a.role,
            relativePath: a.relativePath,
            durationSec: a.durationSec,
          })),
        };
      }
      case 'extract_entities': {
        let sourceText = typeof args.text === 'string' ? args.text.trim() : '';
        if (!sourceText && typeof args.nodeId === 'string') {
          const canvas = await this.projectStore.getCanvas(projectId, defaultCanvasId);
          const node = canvas.nodes.find((n) => n.id === String(args.nodeId));
          if (!node) {
            throw new Error(`Node not found: ${args.nodeId}`);
          }
          const shotsText = node.data.scriptShots?.length
            ? node.data.scriptShots.map((s) => `${s.title}: ${s.scene} (${s.dialogue ?? ''})`).join('\n')
            : '';
          sourceText = [node.data.outputText, node.data.prompt, shotsText].filter(Boolean).join('\n\n').trim();
        }
        const result = await extractProjectEntities(
          this.projectStore,
          createWorkflowProviderAdapter(this.providers),
          projectId,
          {
            ...options,
            conversationKey: conversationKey(session),
            text: sourceText || undefined,
            canvasId: defaultCanvasId,
            sourceNodeId: typeof args.nodeId === 'string' ? args.nodeId : undefined,
            createCharacterNodes: args.createCharacterNodes === true,
            createMaterialPresets: args.createMaterialPresets === true,
            model: typeof args.model === 'string' ? args.model : undefined,
          },
        );
        return {
          result: {
            entities: result.entities,
            canvasRevision: result.canvas?.revision,
            canvasId: result.canvas?.id,
            createdNodes: result.createdNodes,
            createdEdges: result.createdEdges,
          },
        };
      }
      case 'list_templates': {
        const category = typeof args.category === 'string' ? (args.category as any) : undefined;
        const templates = await this.templateStore.listTemplates(category);
        return {
          result: {
            templates: templates.map((t) => ({
              id: t.id,
              name: t.name,
              category: t.category,
              aspectRatio: t.aspectRatio,
              description: t.description,
              nodeCount: t.nodes.length,
              builtin: t.builtin,
            })),
            totalCount: templates.length,
          },
        };
      }
      case 'instantiate_template': {
        const templateId = String(args.templateId);
        const res = await this.templateStore.instantiateCanvas(
          this.projectStore,
          projectId,
          templateId,
          { providers: this.providers, name: typeof args.name === 'string' ? args.name : undefined, agentSource: guard?.binding },
        );
        if (!guard) this.templateTargets.set(session, res.canvas.id);
        emitEvent({
          type: 'canvas:updated',
          projectId: res.canvas.projectId,
          canvasId: res.canvas.id,
          payload: { canvas: res.canvas },
        });
        return {
          result: {
            ...(res.blockedNodes ? { blockedNodes: res.blockedNodes } : {}),
            canvasId: res.canvas.id,
            name: res.canvas.name,
            nodeCount: res.canvas.nodes.length,
            edgeCount: res.canvas.edges.length,
            canvasRevision: res.canvas.revision,
          },
        };
      }
      case 'get_node': {
        const nodeId = typeof args.nodeId === 'string' ? args.nodeId.trim() : '';
        if (!nodeId) return { result: { error: 'get_node requires a non-empty nodeId' } };
        const canvas = await this.projectStore.getCanvas(projectId, defaultCanvasId);
        const node = canvas.nodes.find((n) => n.id === nodeId);
        if (!node) return { result: { error: `Node not found: ${nodeId}` } };
        return {
          result: {
            ...portraitChecks(canvas, nodeId),
            node,
            incomingEdges: canvas.edges.filter((e) => e.target === nodeId),
            outgoingEdges: canvas.edges.filter((e) => e.source === nodeId),
            takeCount: node.data.takeHistory?.length ?? 0,
            activeTakeIndex: node.data.activeTakeIndex,
            canvasRevision: canvas.revision,
          },
          nodeId,
        };
      }
      case 'get_job': {
        if (!this.executor) {
          return { result: { error: 'WorkflowExecutor is not attached to AgentRuntime.' } };
        }
        const jobId = typeof args.jobId === 'string' ? args.jobId.trim() : '';
        if (!jobId) {
          return { result: { error: 'get_job requires a non-empty jobId' } };
        }
        const foundJob = this.executor.getJob(jobId);
        const job = foundJob && foundJob.projectId === projectId ? foundJob : null;
        return { result: { found: Boolean(job), jobId, job } };
      }
      case 'list_jobs': {
        if (!this.executor) {
          return { result: { error: 'WorkflowExecutor is not attached to AgentRuntime.' } };
        }
        let jobs = this.executor.listJobs(projectId);
        if (guard) jobs = jobs.filter(job => guard.canAccessJob(job));
        if (typeof args.status === 'string') {
          jobs = jobs.filter((j) => j.status === args.status);
        }
        const limit = typeof args.limit === 'number' && args.limit > 0 ? Math.min(args.limit, 100) : 30;
        return { result: { jobs: jobs.slice(0, limit), totalCount: jobs.length } };
      }
      case 'inspect_media': {
        const { inspectLocalMediaFile } = await import('../mcp/tools.ts');
        const rel = typeof args.relativePath === 'string' ? args.relativePath.trim() : '';
        const nodeId = typeof args.nodeId === 'string' ? args.nodeId.trim() : '';
        if (rel) {
          const abs = await this.projectStore.resolveAssetAbsolutePath(projectId, rel);
          return { result: await inspectLocalMediaFile(abs, rel) };
        }
        if (nodeId) {
          const canvas = await this.projectStore.getCanvas(projectId, defaultCanvasId);
          const node = canvas.nodes.find((n) => n.id === nodeId);
          if (!node) return { result: { error: `Node not found: ${nodeId}` } };
          const outputs = node.data.outputAssets ?? [];
          const assets = await Promise.all(
            outputs.map(async (out) => {
              const abs = await this.projectStore.resolveAssetAbsolutePath(projectId, out.relativePath);
              return inspectLocalMediaFile(abs, out.relativePath);
            }),
          );
          return {
            result: {
              ok: assets.length > 0 && assets.every((a) => a.ok === true),
              nodeId,
              assetCount: assets.length,
              assets,
            },
            nodeId,
          };
        }
        return { result: { error: 'inspect_media requires relativePath or nodeId' } };
      }
      case 'import_asset': {
        if (!args.assetRelativePath || args.sourcePath) {
          throw Error('Unsupported sourcePath. 请把普通素材拖进对话，或在本轮点名要导入的完整文件路径。');
        }
        const { importProjectAssetAndAttach } = await import('../mcp/tools.ts');
        const result = await importProjectAssetAndAttach({
          projectStore: this.projectStore,
          projectId,
          canvasId: defaultCanvasId,
          assetRelativePath: typeof args.assetRelativePath === 'string' ? args.assetRelativePath : undefined,
          category: typeof args.category === 'string' ? (args.category as AssetCategory) : undefined,
          role: typeof args.role === 'string' ? (args.role as any) : undefined,
          attachToNodeId: typeof args.attachToNodeId === 'string' ? args.attachToNodeId : undefined,
          createNode: args.createNode === true,
          ...options,
          nodeLabel: typeof args.nodeLabel === 'string' ? args.nodeLabel : undefined,
        });
        return {
          result: {
            ok: true,
            asset: storedAsset(result.asset, projectId),
            canvasRevision: result.canvas?.revision,
            ...(result.node ? { node: summarizeNode(result.node) } : {}),
          },
          ...(result.node ? { nodeId: result.node.id } : {}),
        };
      }
      case 'cancel_job': {
        if (!this.executor) {
          return { result: { error: 'WorkflowExecutor is not attached to AgentRuntime.' } };
        }
        const jobId = String(args.jobId);
        if (this.executor.getJob(jobId)?.projectId !== projectId) return { result: { ok: false, jobId, cancelled: false } };
        const cancelled = this.executor.cancelJob(jobId);
        const job = this.executor.getJob(jobId);
        return { result: { ok: true, jobId, cancelled, job } };
      }
      default:
        throw new Error(`Unknown native tool: ${name}`);
    }
  }

  async buildChannelModelGuidance(toolMode: 'native' | 'mcp' = 'native', includeExamples = true): Promise<string> {
    const listTool = toolMode === 'mcp' ? 'opentv_list_models' : 'list_models';
    const [accountStatus, models] = await Promise.all([
      this.providers.getAccountStatus?.(false).catch(() => null),
      includeExamples ? this.providers.listModels().catch(() => []) : [],
    ]);
    // Keep provider-supplied identifiers out of system instructions. The model
    // tool can retrieve the current catalog when an explicit choice is needed.
    if (!includeExamples) {
      const active = accountStatus?.signedIn && accountStatus.mode === 'opendesign'
        ? '默认渠道为 OpenDesign 订阅。' : '';
      return active + '指定模型前用 ' + listTool + ` 核对 available: true 和价格。未指定时可省略 model，由 ${BRAND.displayName} 按可用渠道和节点模式绑定。用户指定的模型或渠道不可用时先询问，禁止自行替换。`;
    }

    const usable = models.filter(isModelAvailable);
    const summarizeByModality = (modality: 'text' | 'image' | 'video' | 'audio') => {
      const picked = usable.filter((m) => m.modality === modality).slice(0, 3);
      return picked.length ? picked.map((m) => `\`${m.id}\``).join(', ') : '(none available)';
    };

    if (accountStatus?.signedIn && accountStatus.mode === 'opendesign') {
      return [
        `Active model channel: OpenDesign account (no AtlasCloud BYOK API key configured).`,
        `Always call \`${listTool}\` and pick models with \`available: true\` (prefer \`opendesign:*\` with \`providerId: "opendesign-account"\`) or omit \`model\` so ${BRAND.displayName} auto-binds the active OpenDesign model for each node's modality and mode. Do NOT hardcode unconfigured AtlasCloud model IDs.`,
        `Currently available OpenDesign models — Text: ${summarizeByModality('text')}; Image: ${summarizeByModality('image')}; Video: ${summarizeByModality('video')}; Audio: ${summarizeByModality('audio')}.`,
      ].join(' ');
    }

    if (usable.length > 0) {
      return [
        `Before setting node models, call \`${listTool}\` to verify which models have \`available: true\` (or omit \`model\` so ${BRAND.displayName} auto-selects from the active configured provider).`,
        `Currently available models — Text: ${summarizeByModality('text')}; Image: ${summarizeByModality('image')}; Video: ${summarizeByModality('video')}; Audio: ${summarizeByModality('audio')}.`,
      ].join(' ');
    }

    return `No model provider credentials are currently ready. Call \`${listTool}\` to check availability; omit \`model\` when building draft canvas nodes so ${BRAND.displayName} selects from whichever provider the user enables (OpenDesign sign-in or BYOK API key).`;
  }

  private async runNativeTurn(
    session: AgentSession,
    context: PreparedTurn,
    abortSignal: AbortSignal,
    content: string,
    selected: string[],
    callbacks: ProviderAdapterCallbacks,
  ): Promise<void> {
    const { projectDir, canvas } = context;
    const turnScope = chargeScope(await this.providers.getAccountStatus());
    const authorize = turnAuthorization(content, selected, canvas.nodes, canvas.id, context.guard.binding.executionScope);
    const progress = new TurnSummary();
    const maxRounds = 10;
    const { guard, prior, turn, textModelOverride } = context;
    let modelId = textModelOverride || session.modelId;
    const history: ChatMessage[] = [{
      role: 'system', content: await this.buildCanvasSystemPrompt(session.mode, 'native', false, context.adaptation),
    }];
    for (const msg of prior.slice(-14)) {
      if ((msg.role === 'user' || msg.role === 'assistant') && msg.content.trim()) {
        history.push({ role: msg.role, content: msg.content });
      }
    }
    history.push({ role: 'user', content: turn });
    const tools = [...NATIVE_AGENT_TOOLS, READ_TOOL_RESULT];
    let continuation: ChatMessage[] = [];
    let finalAssistantText = '';
    let finalMsgId = `msg-native-${randomUUID().slice(0, 8)}`;

    const GATED_NATIVE_TOOLS = new Set([
      'batch_build_workflow',
      'create_canvas_node',
      'add_node',
      'delete_node',
      'write_canvas_file',
      'instantiate_template',
      'run_node',
      'run_workflow',
      'stitch_video',
      'stitch_video_clips',
    ]);

    const MAX_NATIVE_AGENT_STEPS = maxRounds;
    const MAX_TRUNCATION_RETRIES = 2;
    const MAX_INCOMPLETE_PLAN_RETRIES = 1;
    const CANVAS_MUTATING_NATIVE_TOOLS = new Set([
      'batch_build_workflow',
      'create_canvas_node',
      'add_node',
      'connect_nodes',
      'instantiate_template',
    ]);

    let latestPlan: AgentPlanEntry[] = [];
    let canvasMutated = false;
    let lengthTruncationRetries = 0;
    let incompletePlanRetries = 0;
    let completedNormally = false;

    for (let step = 0; step < MAX_NATIVE_AGENT_STEPS; step++) {
      abortSignal.throwIfAborted();
      await callbacks.onStatus('thinking', step === 0 ? '正在思考规划…' : `正在分析并推进第 ${step + 1} 轮…`);

      const stepMsgId = `msg-native-${randomUUID().slice(0, 8)}`;
      const stepReasoningId = `reasoning-native-${randomUUID().slice(0, 8)}`;
      let reasoningStartedAt: number | null = null;
      let streamedReasoning = '';
      let reasoningFinalized = false;
      let streamedContent = '';

      const finalizeReasoningIfNeeded = async () => {
        if (!reasoningFinalized && streamedReasoning.trim()) {
          reasoningFinalized = true;
          const dur = reasoningStartedAt ? Math.max(0, Date.now() - reasoningStartedAt) : undefined;
          await callbacks.onReasoningComplete(stepReasoningId, streamedReasoning.trim(), dur);
        }
      };

      const request = agentModelRequest(modelId);
      await guard.checkLogin?.();
      const response = await this.providers.generateText({
        beforeDispatch: guard.checkLogin,
        conversationKey: conversationKey(session),
        ...request,
        requireExactProvider: true,
        authorizeText: context.authorizeText,
        messages: [...history, ...continuation],
        tools,
        temperature: 0.4,
        maxTokens: resolveNativeTurnMaxTokens(modelId),
        stream: true,
        onReasoningDelta: async (delta) => {
          if (!delta) return;
          if (reasoningStartedAt === null) {
            reasoningStartedAt = Date.now();
            await callbacks.onStatus('thinking', '正在深入思考…');
          }
          streamedReasoning += delta;
          await callbacks.onReasoningDelta(stepReasoningId, delta);
        },
        onDelta: async (delta) => {
          if (!delta) return;
          await finalizeReasoningIfNeeded();
          if (!streamedContent) {
            await callbacks.onStatus('streaming', '正在撰写回复…');
          }
          streamedContent += delta;
          emitEvent({
            type: 'agent:delta',
            projectId: session.projectId,
            canvasId: session.canvasId,
            sessionId: session.id,
            payload: { messageId: stepMsgId, delta },
          });
          await callbacks.onMessageDelta(stepMsgId, delta, 'partial_answer');
        },
        signal: abortSignal,
      });

      modelId = response.providerId && response.providerId !== 'opendesign-account'
        ? agentProviderModelId(response.providerId, response.modelId)
        : response.modelId;
      await callbacks.onModelResolved?.(modelId);
      session.modelId = modelId;
      if (!streamedReasoning && response.reasoning?.trim()) {
        streamedReasoning = response.reasoning.trim();
      }
      await finalizeReasoningIfNeeded();
      if (response.usage) {
        await callbacks.onUsageUpdate({
          inputTokens: response.usage.promptTokens,
          outputTokens: response.usage.completionTokens,
          totalTokens: response.usage.totalTokens,
        });
      }

      const fullStepContent = (response.content || streamedContent || '').trim();

      if (response.toolCalls && response.toolCalls.length > 0) {
        if (fullStepContent) {
          await callbacks.onMessageComplete(stepMsgId, fullStepContent, 'commentary');
        }

        const gatedIndices: number[] = [];
        response.toolCalls.forEach((tc, idx) => {
          const rawName = (tc.function?.name || '').trim();
          const norm = rawName ? normalizeOpenTvToolName(rawName) : '';
          if (norm && GATED_NATIVE_TOOLS.has(norm)) gatedIndices.push(idx);
        });
        let gatedCursor = 0;
        let executedValidTool = false;
        const results: unknown[] = [];

        for (const tc of response.toolCalls) {
          abortSignal.throwIfAborted();
          const rawName = (tc.function?.name || '').trim();
          const normName = rawName ? normalizeOpenTvToolName(rawName) : '';
          const parsed = parseToolArgumentsJson(tc.function?.arguments ?? '');
          const parsedArgs = parsed.ok ? parsed.args : {};
          const displayTool = normName || 'unknown_tool';
          const classified = classifyAgentTool(displayTool, parsedArgs);
          const startedAt = Date.now();
          const toolEv: AgentToolEvent = {
            callId: tc.id,
            tool: displayTool,
            label: classified.label,
            status: 'running',
            category: classified.category,
            readOnly: classified.readOnly,
            healKey: classified.healKey,
            ...(classified.fileOp ? { fileOp: classified.fileOp } : {}),
            ...(classified.files ? { files: classified.files } : {}),
            ...(classified.nodeId ? { nodeId: classified.nodeId } : {}),
            ...(classified.summary ? { summary: classified.summary } : {}),
            inputPreview: parsed.ok
              ? JSON.stringify(parsedArgs, null, 2).slice(0, 1800)
              : String(tc.function?.arguments || '').slice(0, 1800),
            startedAt,
          };

          await callbacks.onStatus('tool', toolEv.label, displayTool);
          await callbacks.onToolStarted(toolEv);

          let toolResult: unknown;
          let ok = true;
          let finishedFileOps = classified.files;
          let finishedNodeId = classified.nodeId;

          try {
            if (!normName) {
              throw new Error('Tool call was missing a function name (likely truncated by max_tokens). Retry with a complete tool call.');
            }
            if (!parsed.ok) {
              throw new Error(
                isLengthTruncatedFinishReason(response.finishReason)
                  ? `Tool "${normName}" arguments JSON was truncated by max_tokens (finishReason=${response.finishReason}). Split large workflows into smaller batch_build_workflow or create_canvas_node calls with concise prompts and retry.`
                  : `Invalid tool "${normName}" arguments: must be a valid JSON object (${parsed.error}). Retry with valid JSON.`,
              );
            }

            const name = 'opentv_' + normName;
            if (normName === 'run_workflow') {
              const issue = workflowPreflight(guard, content, parsedArgs);
              if (typeof issue === 'object') throw new Error(issue.retry);
              if (issue) {
                guard.blockReason = issue;
                throw new Error(actionBlockMessage(issue));
              }
            }
            const needsPolicyApproval =
              (requiresConfirmation(name, parsedArgs) ||
                (session.permissionMode === 'on-request' &&
                  (GATED_NATIVE_TOOLS.has(normName) || normName === 'stitch_video_clips'))) &&
              !this.grants.get(runKey(session.projectId, session.id))?.has(name) &&
              (session.permissionMode === 'on-request' || !authorize(name, parsedArgs));
            let charge: ChargeSnapshot | undefined;
            if (mayUseCredits(name)) {
              if (needsPolicyApproval) await callbacks.onToolUpdated({ ...toolEv, waitingApproval: true });
              charge = await this.authorizeCharge(session, name, parsedArgs, classified.label,
                JSON.stringify(parsedArgs, null, 2).slice(0, 1200), !needsPolicyApproval, turnScope, context,
                { tool: normName, target: name, summary: classified.summary, stepIndex: ++gatedCursor, stepTotal: gatedIndices.length });
              if (needsPolicyApproval) await callbacks.onToolUpdated({ ...toolEv, waitingApproval: false });
              if (!charge) throw new Error(actionBlockMessage(guard.blockReason ?? 'unverified'));
            } else if (needsPolicyApproval) {
              gatedCursor += 1;
              const approvalKind: AgentApproval['kind'] =
                normName === 'write_canvas_file'
                  ? 'file'
                  : normName === 'run_node' ||
                      normName === 'run_workflow' ||
                      normName === 'stitch_video' ||
                      normName === 'stitch_video_clips'
                    ? 'generation'
                    : normName === 'batch_build_workflow' ||
                        normName === 'create_canvas_node' ||
                        normName === 'add_node' ||
                        normName === 'delete_node' ||
                        normName === 'instantiate_template'
                      ? 'canvas'
                      : 'tool';
              await callbacks.onToolUpdated({ ...toolEv, waitingApproval: true });
              const allowed = await callbacks.onApprovalRequest(
                approvalKind,
                classified.label,
                JSON.stringify(parsedArgs, null, 2).slice(0, 1200),
                {
                  tool: normName,
                  target: name,
                  summary: classified.summary,
                  stepIndex: gatedCursor,
                  stepTotal: gatedIndices.length,
                },
              );
              await callbacks.onToolUpdated({ ...toolEv, waitingApproval: false });
              if (!allowed) {
                throw new Error(actionBlockMessage(guard.blockReason ?? 'unverified'));
              }
            }
            abortSignal.throwIfAborted();
            let details: NativeToolOutput | undefined;
            const execute = () => this.executeNativeTool(session, normName, parsedArgs, guard, out => { details = out; });
            toolResult = normName === READ_TOOL_RESULT.function.name
              ? guard.progress.readPage(parsedArgs)
              : await (charge ? activeCharge.run(charge, execute) : execute());
            executedValidTool = true;
            if (toolResult && typeof toolResult === 'object' && 'error' in toolResult && toolResult.error) {
              ok = false;
              toolResult = { ...toolResult, error: redactSecrets(String(toolResult.error)) };
            }
            if (details?.fileOps?.length) finishedFileOps = details.fileOps;
            if (details?.nodeId) finishedNodeId = details.nodeId;
            if (details?.plan) {
              latestPlan = details.plan;
              await callbacks.onPlanUpdate(details.plan);
            }
            if (
              CANVAS_MUTATING_NATIVE_TOOLS.has(normName) ||
              (normName === 'extract_entities' && parsedArgs.createCharacterNodes === true)
            ) {
              canvasMutated = true;
            }
          } catch (err) {
            ok = false;
            toolResult = {
              error: redactSecrets(err instanceof Error ? err.message : String(err)),
              ...(err instanceof NodeValidationError ? { code: 'node_validation_error', reason: err.code } : {}),
            };
          }
          abortSignal.throwIfAborted();

          progress.record(normName, toolResult, parsedArgs.nodeId);
          const finishedAt = Date.now();
          const summaryStr =
            ok && finishedNodeId
              ? `节点 ${finishedNodeId}`
              : ok && finishedFileOps?.[0]?.path
                ? finishedFileOps[0].path
                : !ok && toolResult && typeof (toolResult as any).error === 'string'
                  ? (toolResult as any).error
                  : classified.summary;

          await callbacks.onToolFinished(
            {
              ...toolEv,
              waitingApproval: false,
              status: ok ? 'completed' : 'failed',
              ...(finishedFileOps ? { files: finishedFileOps, fileOp: finishedFileOps[0] } : {}),
              ...(finishedNodeId ? { nodeId: finishedNodeId } : {}),
              ...(summaryStr ? { summary: summaryStr } : {}),
              outputPreview: JSON.stringify(toolResult, null, 2).slice(0, 2400),
              finishedAt,
              durationMs: Math.max(0, finishedAt - startedAt),
            },
            toolResult,
            parsedArgs,
          );
          if (guard.blockReason) {
            await callbacks.onMessageComplete(finalMsgId, '', 'final_answer');
            return;
          }

          results.push(toolResult);
        }
        if (executedValidTool) {
          lengthTruncationRetries = 0;
        }
        continuation = guard.progress.appendNativeBatch(response.content || null, response.toolCalls, results);
        continue;
      }

      if (isLengthTruncatedFinishReason(response.finishReason)) {
        if (lengthTruncationRetries < MAX_TRUNCATION_RETRIES) {
          lengthTruncationRetries += 1;
          if (fullStepContent) {
            await callbacks.onMessageComplete(stepMsgId, fullStepContent, 'commentary');
            continuation.push({ role: 'assistant', content: fullStepContent });
          }
          continuation.push({
            role: 'user',
            content:
              '上一步输出达到长度上限被截断，导致后续工具调用未发出。请不要重复前文，直接调用工具继续完成当前步骤（如果工作流节点较多，请拆分为两次较精简的 batch_build_workflow 或使用 create_canvas_node + connect_nodes）。',
          });
          continue;
        }
        finalMsgId = stepMsgId;
        finalAssistantText = fullStepContent
          ? `${fullStepContent}\n\n（注：输出达到模型单次长度上限被截断，请回复「继续」以接着完成剩余工作流搭建。）`
          : '输出达到模型单次长度上限被截断，请回复「继续」以接着完成工作流搭建。';
        completedNormally = true;
        break;
      }

      const hasUnfinishedPlan =
        latestPlan.some((e) => e.status === 'in_progress') &&
        latestPlan.some((e) => e.status === 'pending');
      if (
        session.mode !== 'plan' &&
        incompletePlanRetries < MAX_INCOMPLETE_PLAN_RETRIES &&
        !canvasMutated &&
        hasUnfinishedPlan &&
        !extractChoiceCardFromText(fullStepContent).choiceCard &&
        !looksLikePendingUserQuestion(fullStepContent)
      ) {
        incompletePlanRetries += 1;
        if (fullStepContent) {
          await callbacks.onMessageComplete(stepMsgId, fullStepContent, 'commentary');
          continuation.push({ role: 'assistant', content: fullStepContent });
        }
        continuation.push({
          role: 'user',
          content:
            '当前计划仍有未完成步骤且画布尚未生成工作流节点。请直接调用工具（优先 batch_build_workflow 或 create_canvas_node + connect_nodes）把画布工作流搭建完成并继续执行；若需要用户确认方向，请直接提问或输出 opentv-choice-card。',
        });
        continue;
      }

      finalMsgId = stepMsgId;
      finalAssistantText = fullStepContent;
      completedNormally = true;
      break;
    }

    abortSignal.throwIfAborted();
    await callbacks.onStatus('streaming', '正在整理回复…');
    const text = finalAssistantText.trim()
      ? finalAssistantText
      : await progress.fallback(projectDir, !completedNormally ? MAX_NATIVE_AGENT_STEPS : undefined);
    await callbacks.onMessageComplete(finalMsgId, text || '已完成当前任务。', 'final_answer');
  }

  private buildMcpServersForAcp(mcpUrl: string): AcpMcpServerEntry[] {
    return buildAcpMcpServers({
      repoRoot: this.repoRoot,
      projectsDir: this.projectStore.projectsRoot,
      mcpUrl,
      configPath: process.env.OPENTV_CONFIG_PATH,
    });
  }

  private async runLocalCliTurn(
    session: AgentSession,
    projectDir: string,
    prompt: string,
    instructions: string,
    mcpUrl: string,
    switchedModel: string | undefined,
    abortSignal: AbortSignal,
    callbacks: ProviderAdapterCallbacks,
    localImagePaths: string[] = [],
  ): Promise<void> {
    const canonicalAgentId = resolveAgentIdAlias(session.agentId);
    const bin = await resolveDiscoveredAgentBinary(canonicalAgentId, this.autoDetect);
    const selectedAgent = async () => (await discoverLocalAgents(this.autoDetect() ? {} : { only: canonicalAgentId }))
      .find(agent => agent.id === canonicalAgentId);
    if (!bin) {
      throw new Error(`未检测到本地 CLI "${canonicalAgentId}"，请确认已安装并在 PATH 中，或切换为 ${BRAND.displayName} 原生智能体。`);
    }
    const agentDef = getBuiltinAgentDef(canonicalAgentId);
    const modelId = session.modelId && session.modelId !== 'default' ? session.modelId : undefined;
    const reasoning = session.reasoning && session.reasoning !== 'default' ? session.reasoning : undefined;
    const permissionMode = session.permissionMode ?? 'auto';
    const effectivePrompt = prompt;
    const isPlan = session.mode === 'plan';
    const effectiveMcpUrl = isPlan ? undefined : mcpUrl;
    const effectivePerm: AgentPermissionMode = isPlan ? 'on-request' : permissionMode;
    const effectiveCliModel =
      !switchedModel && modelId && modelId !== 'default' && !modelId.includes('/') ? modelId : undefined;
    const effectiveNonDefaultModel =
      !switchedModel && modelId && modelId !== 'default' && modelId !== DEFAULT_MODEL_BY_MODALITY.text ? modelId : undefined;

    if (canonicalAgentId === 'codex') {
      await runCodexTurnAdapter({
        bin,
        cwd: projectDir,
        prompt: effectivePrompt,
        instructions,
        model: effectiveCliModel,
        reasoning,
        threadId: session.threadId,
        mode: session.mode,
        permissionMode: effectivePerm,
        mcpUrl: effectiveMcpUrl,
        localImagePaths,
        signal: abortSignal,
        callbacks,
      });
      return;
    }

    if (canonicalAgentId === 'claude') {
      await runClaudeStreamAdapter({
        bin,
        cwd: projectDir,
        prompt: effectivePrompt,
        instructions,
        model: effectiveCliModel,
        reasoning,
        threadId: session.threadId,
        mode: session.mode,
        permissionMode: effectivePerm,
        mcpUrl: effectiveMcpUrl,
        localImagePaths,
        signal: abortSignal,
        callbacks: modelId ? { ...callbacks, onModelResolved: undefined } : callbacks,
      });
      return;
    }

    // Hermes' one-shot interface works without an ACP server. DSH reads the
    // selected model from a Cordis patch, not the prompt's context header.
    if (canonicalAgentId === 'hermes' || canonicalAgentId === 'dsh') {
      const agentInfo = await selectedAgent();
      if (switchedModel) {
        await callbacks.onModelResolved?.(switchedModel);
      } else if (effectiveNonDefaultModel && agentInfo?.models.length &&
          !agentInfo.models.includes(effectiveNonDefaultModel)) {
        throw new Error('当前 Agent 的模型列表已更新，请确认所选模型后重新发送。');
      }
      const { args, env } = buildLocalCliInvocation({
        agentId: canonicalAgentId, mode: session.mode, modelId: effectiveNonDefaultModel,
        switchedModel, agentInfo, projectRootDir: projectDir,
        instructions, latestUserMsg: effectivePrompt, mcpUrl: effectiveMcpUrl,
      });
      await callbacks.onStatus('connecting', agentInfo?.label ?? canonicalAgentId);
      let patchDir: string | undefined;
      let hermes: { cleanup: () => Promise<void> } | undefined;
      try {
        if (canonicalAgentId === 'hermes' && effectiveMcpUrl) {
          const { stageHermesSession } = await import('./hermes-session.ts');
          const profile = await stageHermesSession(env, effectiveMcpUrl);
          hermes = profile;
          env.HERMES_HOME = profile.home;
        }
        if (canonicalAgentId === 'dsh' && effectiveNonDefaultModel) {
          patchDir = await mkdtemp(path.join(tmpdir(), 'opentv-dsh-'));
          const patch = path.join(patchDir, 'model.patch.yml');
          await writeDshModelPatch(args, projectDir, patch, effectiveNonDefaultModel, bin, env, abortSignal);
        }
        const command = await oneShotInvocation(bin, args);
        abortSignal.throwIfAborted();
        const msgId = randomUUID();
        let fullText = '';
        await new Promise<void>((resolve, reject) => {
          const failure = (diagnostic: string) =>
            canonicalAgentId === 'dsh' && diagnostic.includes('$.provider missing required value')
              ? missingDshProvider()
              : new Error(cliFailureSummary(canonicalAgentId, diagnostic));
          let child;
          try {
            child = spawn(command.bin, command.args, {
              cwd: projectDir,
              env: { ...env, ...command.spawnOptions?.env },
              stdio: ['ignore', 'pipe', 'pipe'],
              windowsHide: true,
            });
          } catch (error) {
            reject(failure(error instanceof Error ? error.message : ''));
            return;
          }
          let buf = '';
          let stderr = '';
          let lastErr = '';
          let missingCredential = false;
          let settled = false;
          const idleSeconds = DEFAULT_MCP_TOOL_TIMEOUT_SEC + 60;
          const timeout = setTimeout(() => {
            if (settled) return;
            settled = true;
            void stopChild(child);
            reject(new Error(`No progress for ${idleSeconds}s. Check job status before retrying.`));
          }, idleSeconds * 1000);
          timeout.unref();
          const onAbort = () => {
            clearTimeout(timeout);
            try {
              void stopChild(child);
            } catch {
              // ignore
            }
            if (!settled) {
              settled = true;
              reject(new Error('Agent conversation stopped'));
            }
          };
          abortSignal.addEventListener('abort', onAbort, { once: true });
          const handleLine = (line: string) => {
            if (canonicalAgentId === 'hermes') {
              fullText += line + '\n';
              return;
            }
            const parsed = parseDshOutputLine(line);
            if (parsed.kind === 'delta' && parsed.text) {
              // A final snapshot can repeat the answer already streamed as deltas.
              if (parsed.snapshot && fullText.trimEnd() === parsed.text.trimEnd()) return;
              fullText += parsed.text;
              void callbacks.onStatus('streaming');
              void callbacks.onMessageDelta(msgId, parsed.text);
            } else if (parsed.kind === 'error' && parsed.text) {
              lastErr = parsed.text;
              missingCredential ||= /MISSING_CREDENTIAL|DEEPSEEK_API_KEY/i.test(lastErr);
            }
          };
          child.stdout.setEncoding('utf8');
          child.stdout.on('data', (chunk: string) => {
            if (settled) return;
            timeout.refresh();
            buf += chunk;
            const lines = buf.split(/\r?\n/);
            buf = lines.pop() ?? '';
            for (const line of lines) handleLine(line);
          });
          child.stderr.setEncoding('utf8');
          child.stderr.on('data', (chunk: string) => {
            const diagnostic = stderr + chunk;
            missingCredential ||= /MISSING_CREDENTIAL|DEEPSEEK_API_KEY/i.test(diagnostic);
            stderr = diagnostic.slice(-8000);
          });
          child.once('error', (err) => {
            clearTimeout(timeout);
            abortSignal.removeEventListener('abort', onAbort);
            if (!settled) {
              settled = true;
              reject(failure(err.message));
            }
          });
          child.once('close', (code) => {
            clearTimeout(timeout);
            abortSignal.removeEventListener('abort', onAbort);
            if (settled) return;
            if (buf.trim()) handleLine(buf);
            settled = true;
            if (code !== 0 || (lastErr && !fullText.trim())) {
              reject(failure(missingCredential ? 'MISSING_CREDENTIAL' : `${lastErr}\n${stderr}`));
              return;
            }
            void Promise.resolve(
              fullText.trim() ? callbacks.onMessageComplete(msgId, fullText.trimEnd(), 'final_answer') : undefined,
            ).then(() => resolve(), reject);
          });
        });
      } finally {
        await hermes?.cleanup();
        if (patchDir) await rm(patchDir, { recursive: true, force: true });
      }
      return;
    }

    if (canonicalAgentId === 'pi') {
      await runPiRpcAdapter({
        bin,
        mcpUrl,
        cwd: projectDir,
        prompt: effectivePrompt,
        instructions,
        model: effectiveNonDefaultModel,
        reasoning,
        mode: session.mode,
        signal: abortSignal,
        callbacks,
      });
      return;
    }

    const runAgyFallbackWithMcp = async () => {
      const agyPlugin = effectiveMcpUrl
        ? await stageAgySessionMcpPlugin(projectDir, effectiveMcpUrl)
        : null;
      try {
        await runAgyStreamJsonAdapter({
          bin,
          mcpUrl,
          cwd: projectDir,
          prompt: effectivePrompt,
          instructions,
          model: effectiveCliModel,
          threadId: session.threadId,
          mode: session.mode,
          permissionMode: effectivePerm,
          signal: abortSignal,
          callbacks,
        });
      } finally {
        if (agyPlugin) await agyPlugin.cleanup();
      }
    };

    if (agentDef?.acpArgs || agentDef?.acpBin) {
      try {
        await runAcpAdapter({
          agentDef,
          bin,
          mcpUrl,
          cwd: projectDir,
          prompt: effectivePrompt,
          instructions,
          model: canonicalAgentId === 'agy' ? effectiveCliModel : effectiveNonDefaultModel,
          reasoning,
          threadId: session.threadId,
          mode: session.mode,
          permissionMode: effectivePerm,
          mcpServers: isPlan ? [] : this.buildMcpServersForAcp(mcpUrl),
          signal: abortSignal,
          callbacks,
        });
        return;
      } catch (err) {
        if (err instanceof AcpBootstrapError && canonicalAgentId === 'agy') {
          await runAgyFallbackWithMcp();
          return;
        }
        throw err;
      }
    }

    if (canonicalAgentId === 'agy') {
      await runAgyFallbackWithMcp();
      return;
    }

    const customInfo = await selectedAgent().catch(() => undefined);
    await runCliFallbackAdapter({
      agentDef,
      bin,
      mcpUrl,
      cwd: projectDir,
      prompt: effectivePrompt,
      instructions,
      model: effectiveNonDefaultModel,
      customStartArgs: customInfo?.argsTemplate,
      signal: abortSignal,
      callbacks,
    });
  }

  private async drainNextQueuedMessage(projectId: string, sessionId: string): Promise<void> {
    // The last queued edit can still be saving as the preceding turn finishes.
    while (this.preparing.has(runKey(projectId, sessionId))) await this.preparing.get(runKey(projectId, sessionId));
    await this.withSessionEdit(projectId, sessionId, async key => {
      if (this.activeRuns.has(runKey(projectId, key))) return;
      const session = await this.getSession(projectId, key);
      if (session?.state !== 'idle' || !session.queuedMessages?.length) return;
      await this.dispatchQueued(session, session.queuedMessages[0], false);
    });
  }

  private async dispatchQueued(session: AgentSession, item: AgentQueuedMessage, manual: boolean) {
    const { projectId, id } = session;
    try {
      const active = this.activeRuns.get(runKey(projectId, id));
      if (active?.session === session) {
        await this.assertAndBindSessionCanvas(projectId, session, item.canvasId);
        active.guard.advanceQueue(session);
        await this.turnCanvas(projectId, session.canvasId, item);
        if (this.activeRuns.get(runKey(projectId, id)) === active) await this.stopSession(projectId, id);
      }
      return await this.prepareTurn(projectId, id, item, item.id);
    } catch (error) {
      // The failed preparation used a detached snapshot. Keep the original
      // queue, without synthesizing a user message or retrying the previous task.
      if (!this.activeRuns.has(runKey(projectId, id))) {
        session.state = 'failed';
        session.errorCode = 'QUEUE_BLOCKED';
        session.error = error instanceof CanvasRevisionConflictError || error instanceof StaleAgentSelectionError
          ? '画布或选中节点已变更，排队消息已保留。请检查画布后重新选择目标并发送。'
          : error instanceof AgentSettingsConflict || error instanceof AgentImportError
            ? '排队消息已保留。' + error.message
            : '无法发送排队消息。消息已保留，请检查目标画布后重试。';
        session.updatedAt = new Date().toISOString();
        await this.saveSession(session);
        this.emitSessionSnapshot(session, true);
      }
      if (manual) {
        if (error instanceof AgentImportError || error instanceof AgentSettingsConflict || error instanceof StaleAgentSelectionError
          || error instanceof SessionCanvasMismatchError
          || error instanceof CanvasRevisionConflictError || error instanceof AgentTurnNotSavedError) throw error;
        throw new AgentTurnNotSavedError('Could not send the queued message.', { cause: error });
      }
      return { session, queued: true };
    }
  }

  private async turnCanvas(projectId: string, canvasId: string | undefined, input: SendAgentMessageInput) {
    const canvas = await this.projectStore.getCanvas(projectId, canvasId).catch(error => {
      throw new AgentTurnNotSavedError('Could not load the target canvas.', { cause: error });
    });
    if (input.expectedRevision !== undefined && input.expectedRevision !== canvas.revision) {
      throw new CanvasRevisionConflictError(input.expectedRevision, canvas.revision ?? '');
    }
    const ids = new Set(canvas.nodes.map(n => n.id));
    if (input.selectedNodeIds?.some(id => !ids.has(id))) {
      throw new StaleAgentSelectionError('Selection changed. Refresh the canvas and reselect the target nodes.');
    }
    return canvas;
  }

  // Compaction and queued sends both replace a persisted snapshot. Reject
  // concurrent edits before acknowledging a message that would be overwritten.
  private async withSessionEdit<T>(projectId: string, sessionId: string, edit: (key: string) => Promise<T>): Promise<T> {
    const id = sanitizeId(sessionId);
    const key = runKey(projectId, id);
    if (this.closing || this.deleting.has(key)) throw new TurnInProgressError('Agent session is closing');
    if (this.selecting.has(key)) throw new SessionProviderMismatchError();
    if (this.preparing.has(key)) throw new AgentSettingsConflict('对话正在保存或压缩，请稍后重试。');
    const pending = Promise.withResolvers<void>();
    this.preparing.set(key, pending.promise);
    try {
      return await edit(id);
    } finally {
      this.preparing.delete(key);
      pending.resolve();
    }
  }

  async validateMessage(projectId: string, sessionId: string, input: SendAgentMessageInput) {
    // Pin the accepted endpoint before queueing. startTurn checks again against the live session.
    if (this.selecting.has(runKey(projectId, sessionId))) throw new SessionProviderMismatchError();
    const session = await this.getMutableSession(projectId, sessionId);
    if (!session) throw new Error(`Agent session ${sessionId} not found`);
    await this.assertAndBindSessionCanvas(projectId, { ...session }, input.canvasId);
    return this.checkedInput(session, input);
  }

  private async checkedInput(session: AgentSession, input: SendAgentMessageInput) {
    const checked = checkSessionProvider(session, input);
    await this.checkTextBinding(session, checked);
    if (session.textOnly) return checked;
    if (session.agentId === NATIVE_AGENT_ID && (/@model:/i.test(input.content) || input.mentions?.some(m => m.kind === 'model'))) {
      const { textModelOverride } = await this.resolveMentions(
        session.projectId, session.canvasId, input.content, input.mentions,
      );
      if (textModelOverride) checkSessionProvider(session, { ...checked, modelId: textModelOverride });
    }
    return checked;
  }

  private async checkTextBinding(session: AgentSession, input: SendAgentMessageInput) {
    if (session.agentId !== NATIVE_AGENT_ID) return;
    if (session.textOnly && (!session.textTarget || input.modelId !== session.modelId ||
        input.mentions?.length || input.attachments?.length || input.selectedNodeIds?.length ||
        input.choiceCardResponse || input.explicitSettings || !input.content.trim())) {
      throw new SessionProviderMismatchError();
    }
    if (input.singleReference !== undefined && (!session.textOnly || typeof input.singleReference !== 'string' ||
        input.singleReference.length > 8000)) throw new SessionProviderMismatchError();
    // Do not migrate a legacy transcript by appending a rejected turn. Newer
    // sessions with bare IDs resolve later and are checked again at dispatch.
    if (!session.textTarget) {
      if (session.messages.some(m => m.role === 'assistant' && (!m.agentId || !m.canvasId))) {
        throw new SessionProviderMismatchError();
      }
      return;
    }
    const current = await currentTextTarget(this.providers, session.textTarget.providerId).catch(() => null);
    if (!current || current.id !== session.textTarget.id) throw new SessionProviderMismatchError();
  }

  // Check the actual dispatch, including model resolution, queued messages and tool continuations.
  private async bindTextRoute(session: AgentSession, route: TextRoute, allowFirst: boolean) {
    const current = await currentTextTarget(this.providers, route.providerId, route).catch(() => null);
    if (!current) {
      // Keep workspace changes during dispatch distinct from a stale saved recipient.
      if (route.providerId === 'opendesign-account') throw new WorkspaceUnavailableError();
      throw new SessionProviderMismatchError();
    }
    const target = route.providerId === 'opendesign-account'
      ? current : await describeTextTarget(this.providers.configPath, route);
    if (current.id !== target.id || (session.textTarget ? session.textTarget.id !== target.id : !allowFirst)) {
      throw new SessionProviderMismatchError();
    }
    if (!session.textTarget) {
      session.textTarget = target;
      await this.saveSession(session);
    }
  }

  private async assertAndBindSessionCanvas(
    projectId: string,
    session: AgentSession,
    requestedCanvasIdRaw?: string,
  ): Promise<void> {
    const requestedCanvasId = requestedCanvasIdRaw?.trim() || undefined;
    if (session.canvasId) {
      if (requestedCanvasId && session.canvasId !== requestedCanvasId) {
        throw new SessionCanvasMismatchError(session.id, session.canvasId, requestedCanvasId);
      }
      return;
    }

    const project = await this.projectStore.getProject(projectId).catch(() => null);
    const legacyCanvasId = resolveLegacyCanvasId(project?.canvases);
    if (requestedCanvasId) {
      if (!sessionBelongsToCanvas(session, requestedCanvasId, legacyCanvasId)) {
        throw new SessionCanvasMismatchError(
          session.id,
          legacyCanvasId ?? 'canvas-1',
          requestedCanvasId,
        );
      }
      session.canvasId = requestedCanvasId;
    } else if (legacyCanvasId) {
      session.canvasId = legacyCanvasId;
    } else {
      throw new SessionCanvasMismatchError(
        session.id,
        'canvas-1',
        project?.activeCanvasId || 'deleted',
      );
    }
  }

  async enqueueMessage(
    projectId: string, sessionId: string, input: SendAgentMessageInput,
  ): Promise<AgentSession> {
    return this.withSessionEdit(projectId, sessionId, key => this.enqueueInput(projectId, key, input));
  }

  private async enqueueInput(
    projectId: string, sessionId: string, input: SendAgentMessageInput,
  ): Promise<AgentSession> {
    // Keep the accepting run's guard even if inference finishes during the
    // first queue save. Automatic dispatch waits for this session edit.
    const active = this.activeRuns.get(runKey(projectId, sessionId));
    const session = await this.getMutableSession(projectId, sessionId);
    if (!session) throw new Error(`Agent session ${sessionId} not found`);
    await this.assertAndBindSessionCanvas(projectId, session, input.canvasId);
    input = await this.checkedInput(session, input);
    if (session.textOnly) throw new TurnInProgressError('Wait for the current text response.');
    const now = Date.now();
    const canvas = await this.turnCanvas(projectId, session.canvasId, input);
    const item: AgentQueuedMessage = {
      id: `q-${randomUUID().slice(0, 8)}`,
      requestId: input.requestId || randomUUID(),
      content: input.content,
      canvasId: canvas.id,
      expectedRevision: canvas.revision,
      explicitSettings: input.explicitSettings,
      followUpMode: input.followUpMode,
      choiceCardResponse: input.choiceCardResponse,
      agentId: input.agentId ?? session.agentId,
      modelId: input.modelId ?? session.modelId,
      reasoning: input.reasoning ?? session.reasoning,
      mode: input.mode ?? session.mode,
      permissionMode: input.permissionMode ?? session.permissionMode,
      mentions: input.mentions,
      ...(input.skillIds?.length ? { skillIds: input.skillIds } : {}),
      attachments: input.attachments,
      selectedNodeIds: input.selectedNodeIds,
      createdAt: now,
      updatedAt: now,
    };
    // A deferred write may outlive the renderer or sidecar. Keep the exact
    // seed on the accepted item so dispatch after restart can finish cleanup.
    const stageId = input.selectedNodeIds?.length === 1 ? input.selectedNodeIds[0] : undefined;
    if (stageId && input.stagePrompt && input.expectedRevision === canvas.revision &&
        canvas.nodes.some(n => n.id === stageId && n.type === 'stage3d' && n.data.prompt === input.stagePrompt)) {
      item.stagePrompt = input.stagePrompt;
    }
    session.queuedMessages = [...(session.queuedMessages ?? []), item];
    session.updatedAt = new Date().toISOString();
    try {
      await this.saveSession(session);
    } catch (error) {
      session.queuedMessages = session.queuedMessages.filter(q => q !== item);
      throw new AgentTurnNotSavedError('Could not queue the message.', { cause: error });
    }
    if (item.stagePrompt && active) {
      // Never hold the session edit or starting gate behind a long tool.
      // When free, persist the new baseline before returning the receipt.
      const busy = active.guard.hasPendingWrite();
      const cleanup = this.consumeQueuedStagePrompt(canvas, item, active);
      if (busy) {
        active.pendingStageCleanup = Promise.all([active.pendingStageCleanup, cleanup]).then(() => {});
      } else {
        await cleanup;
      }
    }
    if (input.onTurnFinished || input.trackingContext) {
      const key = JSON.stringify([session.projectId, session.id]);
      const pending = this.queuedReports.get(key) ?? new Map<string, QueuedTurnTelemetry>();
      pending.set(item.id, {
        onTurnFinished: input.onTurnFinished,
        trackingContext: input.trackingContext,
      });
      this.queuedReports.set(key, pending);
    }
    this.emitSessionSnapshot(session, true);
    return session;
  }

  async updateQueuedMessage(
    projectId: string,
    sessionId: string,
    queueId: string,
    content: string,
  ): Promise<AgentSession | null> {
    return this.withSessionEdit(projectId, sessionId, async key => {
      const session = await this.getMutableSession(projectId, key);
      if (!session) return null;
      session.queuedMessages = (session.queuedMessages ?? []).map((q) =>
        q.id === queueId ? { ...q, content, updatedAt: Date.now() } : q,
      );
      session.updatedAt = new Date().toISOString();
      await this.saveSession(session);
      this.emitSessionSnapshot(session, true);
      return session;
    });
  }

  async deleteQueuedMessage(projectId: string, sessionId: string, queueId: string): Promise<AgentSession | null> {
    return this.withSessionEdit(projectId, sessionId, async key => {
      const session = await this.getMutableSession(projectId, key);
      if (!session) return null;
      session.queuedMessages = (session.queuedMessages ?? []).filter((q) => q.id !== queueId);
      if (!session.queuedMessages.length && session.errorCode === 'QUEUE_BLOCKED') {
        session.state = 'idle';
        session.error = undefined;
        session.errorCode = undefined;
      }
      session.updatedAt = new Date().toISOString();
      await this.saveSession(session);
      this.takeQueuedReport(session, queueId);
      this.emitSessionSnapshot(session, true);
      return session;
    });
  }

  async sendQueuedMessageNow(
    projectId: string,
    sessionId: string,
    queueId: string,
  ): Promise<{ session: AgentSession; queued: boolean }> {
    return this.withSessionEdit(projectId, sessionId, async key => {
      const session = await this.getMutableSession(projectId, key);
      if (!session) throw new Error(`Agent session ${sessionId} not found`);
      const target = session.queuedMessages?.find(q => q.id === queueId);
      if (!target) throw new Error(`Queued message ${queueId} not found`);
      return this.dispatchQueued(session, target, true);
    });
  }

  private async consumeQueuedStagePrompt(canvas: CanvasDocument, item: AgentQueuedMessage, run: ActiveRunEntry) {
    const saved = await this.consumeStagePrompt(canvas, item, run.guard);
    if (!saved) return;
    // Persist the live queue, including edits made while waiting for a tool.
    // saveSession alone cannot advance it once the run has been detached.
    const current = run.session.queuedMessages?.find(q => q.id === item.id);
    if (current) delete current.stagePrompt;
    run.guard.advanceQueue(run.session);
    try {
      await this.saveSession(run.session);
      this.emitSessionSnapshot(run.session, true);
    } catch {
      // The original enqueue was already accepted. Do not invite a replay.
      this.reportQueueSaveFailure(run.session);
    }
  }

  private reportQueueSaveFailure(session: AgentSession) {
    emitEvent({ type: 'agent:error', projectId: session.projectId, sessionId: session.id, canvasId: session.canvasId,
      payload: { error: '排队消息状态保存失败，请重新打开对话后检查队列。' } });
  }

  private async consumeStagePrompt(canvas: CanvasDocument, input: SendAgentMessageInput, guard: TurnGuard) {
    const nodeId = input.selectedNodeIds?.[0];
    if (!nodeId || input.selectedNodeIds?.length !== 1 || !input.stagePrompt || input.expectedRevision !== canvas.revision) return;
    try {
      const saved = await guard.consumeStagePrompt(this.projectStore, canvas, nodeId, input.stagePrompt);
      if (saved) emitEvent({ type: 'canvas:updated', projectId: canvas.projectId, canvasId: canvas.id, payload: { canvas: saved } });
      return saved;
    } catch {
      // A concurrent edit must not turn an already persisted message into a
      // rejection. The dock can retry cleanup on completion.
    }
  }

  async startMessage(projectId: string, sessionId: string, input: SendAgentMessageInput) {
    // The dock waits for acceptance but still allows queueing. Only explicit
    // SSE correlation requests reserve a message ID and reject busy sessions.
    const messageId = input.stagePrompt ? undefined : 'msg-' + randomUUID();
    const started = await this.startTurn(projectId, sessionId, { ...input, receiptId: messageId });
    const run = this.activeRuns.get(runKey(projectId, sessionId));
    const completion = run ? run.promise.then(result => result.session) : Promise.resolve(started.session);
    return { sessionId, messageId, completion };
  }

  async startTurn(
    projectId: string, sessionId: string, input: SendAgentMessageInput,
  ) {
    const key = runKey(projectId, sessionId);
    while (this.starting.has(key)) await this.starting.get(key);
    if (this.selecting.has(key)) throw new SessionProviderMismatchError();
    if (this.closing || this.deleting.has(key) || (input.receiptId && this.activeRuns.has(key))) {
      throw new TurnInProgressError('Agent session is busy or closing');
    }
    const gate = Promise.withResolvers<void>();
    this.starting.set(key, gate.promise);
    try {
      return await this.beginTurn(projectId, sessionId, input);
    } finally {
      this.starting.delete(key);
      gate.resolve();
    }
  }

  private async beginTurn(
    projectId: string,
    sessionId: string,
    input: SendAgentMessageInput,
    queueId?: string,
  ): Promise<{ session: AgentSession; queued: boolean; steered?: boolean }> {
    try {
      return await this.withSessionEdit(projectId, sessionId, key => this.prepareTurn(projectId, key, input, queueId));
    } catch (error) {
      if (error instanceof AgentSettingsConflict || error instanceof StaleAgentSelectionError
        || error instanceof SessionCanvasMismatchError || error instanceof SessionProviderMismatchError
        || error instanceof AgentImportError || error instanceof TurnInProgressError
        || error instanceof CanvasRevisionConflictError || error instanceof AgentTurnNotSavedError) throw error;
      throw new AgentTurnNotSavedError('Could not load the target canvas or save the message.', { cause: error });
    }
  }

  private async prepareTurn(
    projectId: string, sessionId: string, input: SendAgentMessageInput, queueId?: string,
  ): Promise<{ session: AgentSession; queued: boolean; steered?: boolean }> {
    input.signal?.throwIfAborted();
    const generation = this.accountGeneration;
    const existingRun = this.activeRuns.get(runKey(projectId, sessionId));
    if (existingRun && (existingRun.guard.writesClosed || queueId || input.followUpMode !== 'steer' || !existingRun.liveHandle?.steer)) {
      if (queueId) throw new AgentSettingsConflict('A turn is already running.');
      return { session: await this.enqueueInput(projectId, sessionId, input), queued: true };
    }

    // Never mutate an active turn's authority from a follow-up message.
    const session = existingRun ? structuredClone(existingRun.session) : await this.getSession(projectId, sessionId);
    if (!session) throw new Error('Unknown agent session.');
    if (queueId) {
      const queued = session.queuedMessages?.find(q => q.id === queueId);
      if (!queued) throw new Error('Unknown queued message.');
      input = queued;
    }
    await this.assertAndBindSessionCanvas(projectId, session, input.canvasId);
    input = checkSessionProvider(session, input);
    await this.checkTextBinding(session, input);
    const canvas = await this.turnCanvas(projectId, session.canvasId, input);
    const selected = input.selectedNodeIds ?? [];
    const previousCanvas = session.canvasId;
    const previousAgent = session.agentId;
    const history = historyWithOrigin(session).filter(m => !m.omitFromContext);
    session.canvasId = canvas.id;
    if (session.mode !== 'auto' && input.mode === 'auto' && input.explicitSettings?.mode !== 'auto') {
      const project = await this.projectStore.getProject(projectId);
      if (project.canvases.some(ref => ref.id === canvas.id && ref.agentSourceCanvasId)) {
        throw new AgentSettingsConflict('Confirm Full mode before generating. 请先确认开启完整执行。');
      }
    }
    if (input.mode) session.mode = input.mode;
    if (input.permissionMode) session.permissionMode = input.permissionMode;
    if (input.reasoning !== undefined) session.reasoning = input.reasoning || undefined;
    if (input.agentId) session.agentId = resolveAgentIdAlias(input.agentId);
    if (previousAgent !== session.agentId || previousCanvas !== session.canvasId) {
      const digest = summarizeConversationDigest(session.messages);
      session.engineSwitchHistory = digest || undefined;
      session.threadId = undefined;
    }
    if (input.modelId !== undefined) session.modelId = input.modelId;
    const native = session.agentId === NATIVE_AGENT_ID;
    const pi = native && process.env.OPENTV_PI_AGENT !== '0';
    const abortController = new AbortController();
    if (input.signal) {
      if (input.signal.aborted) abortController.abort();
      else input.signal.addEventListener('abort', () => abortController.abort(), { once: true });
    }
    if (!session.textOnly && session.agentId === NATIVE_AGENT_ID && session.mode !== 'plan') {
      input = { ...input, content: await importTurnFiles(this.projectStore, projectId, input.content, abortController.signal) };
    }
    const effectiveContent =
      input.content.trim() ||
      (input.attachments?.length
        ? `请查看并处理我附带的文件（${input.attachments.map((a) => a.name).join('、')}）。`
        : '');
    const userMsg: AgentMessage = {
      id: `msg-${randomUUID().slice(0, 8)}`, role: 'user', content: effectiveContent,
      createdAt: new Date().toISOString(), status: 'completed',
      agentId: session.agentId, canvasId: canvas.id, expectedRevision: canvas.revision,
      explicitSettings: input.explicitSettings, selectedNodeIds: input.selectedNodeIds,
      choiceCardResponse: input.choiceCardResponse, mentions: input.mentions,
      ...(input.skillIds?.length ? { skillIds: input.skillIds } : {}),
      attachments: input.attachments,
    };
    const sameOrigin = (m: { agentId?: string; canvasId?: string }) =>
      m.agentId === session.agentId && m.canvasId === canvas.id;
    const { prior, decisions, requiredProviderIds } = session.textOnly ? {
      prior: history.filter(sameOrigin), decisions: [], requiredProviderIds: {},
    } : resolveTurnDecisions(
      history.filter(sameOrigin), userMsg, session, selected, session.compactedDecisions?.filter(sameOrigin),
    );
    const resolved: ResolvedMentions = session.textOnly ? { contextLines: [], preferredMediaModels: [], localImagePaths: [] } : await this.resolveMentions(projectId, canvas.id, input.content, input.mentions, [], canvas,
      input.attachments, pi && !input.mentions?.some(m => m.kind === 'model') && !/@model:/i.test(input.content));
    const switchedModel = native ? undefined : await readSwitchedAgentModel(session.agentId);
    const chosenModel = input.explicitSettings?.modelId;
    if (chosenModel && chosenModel !== 'default' && switchedModel && switchedModel !== chosenModel) {
      throw new AgentSettingsConflict('本机 Agent 已切换到其他模型，请核对模型选择后再发送。');
    }
    if (native && chosenModel && chosenModel !== 'default' && resolved.textModelOverride
      && chosenModel !== resolved.textModelOverride) {
      throw new AgentSettingsConflict('本轮 @ 引用和菜单指定的文本模型不同，请统一后发送。');
    }
    if (resolved.textModelOverride) {
      checkSessionProvider(session, { ...input, modelId: resolved.textModelOverride });
    }
    if (switchedModel) session.modelId = switchedModel;
    const oneShot = session.agentId === 'hermes' || session.agentId === 'dsh';
    // Only known pipe transports can receive raw prior turns. A custom template
    // or Aider's --message can expose its entire prompt through process arguments.
    const host = getBuiltinAgentDef(session.agentId);
    const stdinHistory = !oneShot && (['codex', 'claude', 'agy', 'pi'].includes(session.agentId)
      || Boolean(host?.acpArgs || host?.acpBin));
    const summary = (native || stdinHistory)
      && session.compactedAgentId === session.agentId && session.compactedCanvasId === canvas.id
      ? session.compactedSummary : undefined;
    // Pi requires a user-led transcript. A decision-only user message may have
    // moved into confirmed_decision, leaving its answer at the start of history.
    const piHistory = pi ? prior.slice(-16) : [];
    const firstUser = piHistory.findIndex(m => m.role === 'user');
    const leadingReplies = firstUser < 0 ? piHistory : piHistory.slice(0, firstUser);
    const skillMentionIds = (input.mentions ?? [])
      .filter((m) => m.kind === 'skill')
      .map((m) => m.id);
    const mergedSkillIds = [...new Set([...(input.skillIds ?? []), ...skillMentionIds])];
    const mountedSkills = session.textOnly
      ? { skills: [], promptBlock: '', enforcePlanOnly: false }
      : mergedSkillIds.length > 0
        ? await this.skillStore.buildMountedSkillsContext(mergedSkillIds, input.content)
        : await this.skillStore
            .buildMountedSkillsContext([], input.content)
            .catch(() => ({ skills: [], promptBlock: '', enforcePlanOnly: false }));
    const effectiveMode: AgentExecutionMode = mountedSkills.enforcePlanOnly ? 'plan' : session.mode;
    const project = await this.projectStore.getProject(projectId);
    const buildTurn = (canvas: CanvasDocument) => session.textOnly ? userMsg.content : buildTurnContext({
      project, canvas, mode: effectiveMode, selectedNodeIds: selected, explicitSettings: input.explicitSettings,
      decisions, summary, choiceCardResponse: input.choiceCardResponse,
      previousMessages: stdinHistory && !session.threadId ? prior.filter(m => m.role === 'user') : undefined,
      recentHistory: oneShot || leadingReplies.length
        ? summarizeConversationDigest(oneShot ? prior : leadingReplies, 4) : undefined,
      skills: mountedSkills.promptBlock || undefined,
      references: resolved.contextLines, query: userMsg.content,
    });
    const turn = buildTurn(canvas);
    const identity = native ? await this.currentIdentity() : undefined;
    if (native && (generation !== this.accountGeneration || session.accountOwner !== nativeSessionOwner(identity))) {
      throw new SessionProviderMismatchError();
    }
    const guard = new TurnGuard({
      projectId, canvasId: canvas.id, revision: canvas.revision!,
      structuralRevision: computeStructuralCanvasRevision(canvas),
      mode: effectiveMode,
      executionScope: input.explicitSettings?.executionScope, selectedNodeIds: selected, requiredProviderIds,
      initialNodeIds: canvas.nodes.map(n => n.id),
      videoVersions: requestedVideoVersions(input.content, selected),
    }, turn, native ? async () => {
      abortController.signal.throwIfAborted();
      const current = await this.currentIdentity();
      if (generation !== this.accountGeneration || current?.owner !== identity?.owner || current?.login !== identity?.login) {
        abortController.abort(current && identity && current.owner !== identity.owner ? new WorkspaceUnavailableError() : undefined);
      }
      abortController.signal.throwIfAborted();
    } : undefined, receipt => { userMsg.canvasReceipt = receipt; });
    if (existingRun) {
      await existingRun.guard.checkLogin?.();
      const live = existingRun.session;
      const binding = existingRun.guard.binding;
      const targets = new Set(selected);
      const scope = input.explicitSettings?.executionScope;
      const sameScope = binding.executionScope === 'selected'
        ? scope !== 'all' && targets.size === new Set(binding.selectedNodeIds).size
          && binding.selectedNodeIds.every(id => targets.has(id))
        : !scope;
      const canSteer = live.agentId === session.agentId && live.canvasId === canvas.id
        && binding.mode === effectiveMode && live.permissionMode === session.permissionMode && live.modelId === session.modelId
        && !mountedSkills.promptBlock
        && binding.revision === canvas.revision && sameScope
        && JSON.stringify(binding.requiredProviderIds) === JSON.stringify(requiredProviderIds);
      if (canSteer && !existingRun.stopped && existingRun.liveHandle?.steer) {
        try {
          await existingRun.liveHandle.steer(turn);
        } catch {
          return { session: await this.enqueueInput(projectId, sessionId, input), queued: true };
        }
        live.messages.push(userMsg);
        live.updatedAt = new Date().toISOString();
        await this.saveSession(live);
        this.emitSessionSnapshot(live, true);
        return { session: live, queued: false, steered: true };
      }
      return { session: await this.enqueueInput(projectId, sessionId, input), queued: true };
    }

    // Record interactive choiceCard response on the most recent choiceCard message
    if (input.choiceCardResponse) {
      for (let i = session.messages.length - 1; i >= 0; i--) {
        if (session.messages[i].choiceCard) {
          session.messages[i].choiceCardResponse = input.choiceCardResponse;
          session.messages[i].choiceCard!.submitted = {
            selections: input.choiceCardResponse.selections,
            usedDefaults: Boolean(input.choiceCardResponse.usedDefaults),
            submittedAt: Date.now(),
          };
          break;
        }
      }
    }

    if (queueId) session.queuedMessages = session.queuedMessages?.filter(q => q.id !== queueId);
    const allowFirst = !hasTextHistory(session);
    session.messages.push(userMsg);
    session.localDraft = undefined;

    if (!session.titleCustomized && (session.title === '新导演对话' || session.title === 'New Session')) {
      session.title = effectiveContent.replace(/\s+/g, ' ').trim().slice(0, 42) || session.title;
    }

    const turnStartedAt = Date.now();
    session.state = 'running';
    session.error = undefined;
    session.errorCode = undefined;
    session.turnError = undefined;
    session.billing = undefined;
    session.turnActivity = {
      startedAt: turnStartedAt,
      updatedAt: turnStartedAt,
      phase: 'connecting',
      label: session.agentId === NATIVE_AGENT_ID ? `${BRAND.displayName} 智能体思考中` : `${session.agentId} 准备中`,
      plan: [],
    };
    session.updatedAt = new Date().toISOString();
    await this.saveSession(session);
    // Commit the seed only after the user message is durable and before
    // inference can issue a write against this turn's canvas revision.
    const consumed = input.stagePrompt ? await this.consumeStagePrompt(canvas, input, guard) : undefined;
    this.emitSessionSnapshot(session, true);

    const runEntry: ActiveRunEntry = {
      sessionId,
      projectId,
      session,
      abortController,
      pendingApprovals: new Map(),
      promise: Promise.resolve({ session }),
      stopped: false, guard,
    };
    this.activeRuns.set(runKey(projectId, sessionId), runEntry);

    const queuedTelemetry = queueId ? this.takeQueuedReport(session, queueId) : undefined;
    const turnPromise = this.executeTurn(
      session,
      input,
      { turn: consumed ? buildTurn(consumed) : turn, guard,
        adaptation: Boolean(project.adaptationMeta || canvas.nodes.some(n => n.id === 'adapt-script')),
        authorizeText: route => this.bindTextRoute(session, route, allowFirst),
        prior: !session.textOnly && pi ? piHistory.slice(leadingReplies.length) : prior,
        canvas: consumed ?? canvas, projectDir: project.rootDir, switchedModel, textModelOverride: resolved.textModelOverride },
      turnStartedAt,
      abortController,
      pi,
      queuedTelemetry ? queuedTelemetry.onTurnFinished : input.onTurnFinished,
      queuedTelemetry ? queuedTelemetry.trackingContext : input.trackingContext,
    );
    runEntry.promise = turnPromise;

    void turnPromise.catch(() => {
      // Errors are persisted on the session object inside executeTurn
    });

    return { session, queued: false };
  }

  private async executeTurn(
    session: AgentSession,
    input: SendAgentMessageInput,
    context: PreparedTurn,
    turnStartedAt: number,
    abortController: AbortController,
    pi: boolean,
    report?: TurnReporter,
    turnTrackingContext?: RequestTrackingContext,
  ): Promise<{ session: AgentSession; assistantMessage?: AgentMessage }> {
    const turn = { ...session, mode: context.guard.binding.mode };
    const { agentId, mode } = turn;
    let turnError: unknown;
    let ttftMs: number | undefined;
    const native = agentId === NATIVE_AGENT_ID;
    const messageId = input.receiptId || 'msg-' + randomUUID();
    const sessionId = session.id;
    const projectId = session.projectId;
    context.guard.trackingContext = turnTrackingContext;
    context.guard.chatId = sessionId;
    context.guard.turnId = messageId;
    const blocked = () => native ? context.guard.blockReason : undefined;
    const turnToolCalls: AgentToolCall[] = [];
    const turnChangedFilesMap = new Map<string, AgentFileOperation>();
    const rawMessageTexts = new Map<string, string>();
    const rawReasoningTexts = new Map<string, string>();
    let lastAssistantMessage: AgentMessage | undefined;
    let turnUsage: AgentUsage | undefined;

    const upsertMessage = async (msg: AgentMessage, immediate = true) => {
      if (abortController.signal.aborted) return;
      if (session.textOnly && input.singleReference && msg.role === 'assistant') msg.omitFromContext = true;
      if (immediate && msg.role === 'assistant') await context.guard.checkLogin?.();
      msg.canvasId = session.canvasId;
      const idx = session.messages.findIndex((m) => m.id === msg.id);
      if (idx >= 0) {
        session.messages[idx] = { ...session.messages[idx], ...msg };
      } else {
        session.messages.push(msg);
      }
      session.updatedAt = new Date().toISOString();
      if (immediate) await this.saveSession(session);
      this.emitSessionSnapshot(session, immediate || idx < 0);
    };

    const callbacks: ProviderAdapterCallbacks = {
      onThreadId: async (threadId) => {
        if (session.agentId !== turn.agentId) return;
        session.threadId = threadId;
        await this.saveSession(session);
      },
      onModelResolved: (resolved) => {
        if (!context.textModelOverride && session.agentId === turn.agentId && session.modelId === turn.modelId) {
          session.modelId = resolved;
        }
        turn.modelId = resolved;
      },
      onStaleResume: async () => {
        if (session.agentId !== turn.agentId) return;
        session.threadId = undefined;
        await this.saveSession(session);
      },
      onReady: (handle) => {
        const entry = this.activeRuns.get(runKey(projectId, sessionId));
        if (entry) entry.liveHandle = handle;
      },
      onStatus: async (phase, label, activeToolName) => {
        const prev = session.turnActivity;
        const nextLabel = label || undefined;
        const nextTool = activeToolName || undefined;
        if (
          prev &&
          prev.phase === phase &&
          (prev.label ?? undefined) === nextLabel &&
          (prev.activeToolName ?? undefined) === nextTool
        ) {
          return;
        }
        const curPlan = prev?.plan;
        session.turnActivity = {
          startedAt: turnStartedAt,
          updatedAt: Date.now(),
          phase,
          ...(nextLabel ? { label: nextLabel } : {}),
          ...(nextTool ? { activeToolName: nextTool } : {}),
          ...(curPlan?.length ? { plan: curPlan } : {}),
          ...(turnUsage ? { usage: turnUsage } : {}),
        };
        const isStateTransition = prev?.phase !== phase || prev?.activeToolName !== nextTool;
        this.emitSessionSnapshot(session, isStateTransition);
      },
      onReasoningDelta: async (id, delta) => {
        const existing = session.messages.find((m) => m.id === id);
        const nextRaw = `${rawReasoningTexts.get(id) ?? existing?.content ?? ''}${delta}`;
        rawReasoningTexts.set(id, nextRaw);
        await upsertMessage(
          {
            id,
            role: 'reasoning',
            content: nextRaw,
            createdAt: existing?.createdAt ?? new Date().toISOString(),
            status: 'streaming',
            streaming: true,
          },
          false,
        );
      },
      onReasoningComplete: async (id, text, durationMs) => {
        rawReasoningTexts.delete(id);
        if (!text.trim()) return;
        const existing = session.messages.find((m) => m.id === id);
        await upsertMessage(
          {
            id,
            role: 'reasoning',
            content: text.trim(),
            createdAt: existing?.createdAt ?? new Date().toISOString(),
            status: 'completed',
            streaming: false,
            durationMs,
          },
          true,
        );
      },
      onMessageDelta: async (id, delta, phase) => {
        if (blocked()) return;
        if (delta.trim() && !abortController.signal.aborted) ttftMs ??= Math.max(0, Date.now() - turnStartedAt);
        const existing = session.messages.find((m) => m.id === id);
        const rawText = `${rawMessageTexts.get(id) ?? existing?.content ?? ''}${delta}`;
        rawMessageTexts.set(id, rawText);
        const streamingChoice = hasStreamingChoiceCardFence(rawText);
        const cleanText = stripStreamingChoiceCardFence(rawText);
        await upsertMessage(
          {
            id,
            role: 'assistant',
            content: cleanText,
            createdAt: existing?.createdAt ?? new Date().toISOString(),
            agentId: turn.agentId,
            modelId: turn.modelId,
            status: 'streaming',
            streaming: true,
            phase: phase ?? existing?.phase,
            choiceCardStreaming: streamingChoice,
          },
          false,
        );
      },
      onMessageComplete: async (id, text, phase) => {
        if (native) abortController.signal.throwIfAborted();
        const fallbackRaw = rawMessageTexts.get(id);
        rawMessageTexts.delete(id);
        const finalRaw = text || fallbackRaw || '';
        const existing = session.messages.find((m) => m.id === id);
        const actionBlockReason = blocked();
        const approvalDeclined = actionBlockReason === 'denied' || actionBlockReason === 'chargeDenied';
        const effectiveRaw = actionBlockReason ? actionBlockMessage(actionBlockReason) : finalRaw;
        const extracted = session.textOnly ? null : extractChoiceCardFromText(effectiveRaw);
        const msg: AgentMessage = {
          ...(approvalDeclined ? { approvalDeclined } : {}),
          ...(actionBlockReason ? { actionBlockReason } : {}),
          id,
          role: 'assistant',
          content: extracted ? extracted.text : effectiveRaw,
          createdAt: existing?.createdAt ?? new Date().toISOString(),
          agentId: turn.agentId,
          modelId: turn.modelId,
          status: 'completed',
          streaming: false,
          phase: phase ?? existing?.phase ?? 'final_answer',
          choiceCardStreaming: false,
          ...(extracted?.choiceCard ? { choiceCard: extracted.choiceCard } : {}),
        };
        if (pi && existing && session.messages.at(-1) !== existing) {
          session.messages.splice(session.messages.indexOf(existing), 1);
        }
        await upsertMessage(msg, true);
        if (msg.phase !== 'commentary') {
          lastAssistantMessage = session.messages.find((m) => m.id === msg.id);
        }
      },
      onToolStarted: async (ev) => {
        await upsertMessage(
          {
            id: `tool:${ev.callId}`,
            role: 'tool',
            content: `${ev.tool}: ${ev.label}`,
            createdAt: new Date(ev.startedAt).toISOString(),
            toolEvent: ev,
          },
          true,
        );
      },
      onToolUpdated: async (ev) => {
        const existing = session.messages.find((m) => m.id === `tool:${ev.callId}`);
        await upsertMessage(
          {
            id: `tool:${ev.callId}`,
            role: 'tool',
            content: `${ev.tool}: ${ev.label}`,
            createdAt: existing?.createdAt ?? new Date(ev.startedAt).toISOString(),
            toolEvent: ev,
          },
          false,
        );
      },
      onToolFinished: async (ev, _rawResult, toolArgs) => {
        const label = generationLabel(ev, blocked());
        if (label) ev = { ...ev, label };
        const existing = session.messages.find((m) => m.id === `tool:${ev.callId}`);
        if (ev.files?.length) {
          for (const f of ev.files) {
            if (f.path) turnChangedFilesMap.set(f.path, f);
          }
        }
        turnToolCalls.push({
          id: ev.callId,
          name: ev.tool,
          arguments: toolArgs ?? {},
          status: ev.status === 'failed' ? 'error' : 'completed',
          resultSummary: ev.summary || ev.label,
          ...(ev.status === 'failed' ? { error: ev.summary || 'Tool failed' } : {}),
        });
        await upsertMessage(
          {
            id: `tool:${ev.callId}`,
            role: 'tool',
            content: `${ev.tool}: ${ev.summary || ev.label}`,
            createdAt: existing?.createdAt ?? new Date(ev.startedAt).toISOString(),
            toolEvent: ev,
            ...(ev.status === 'failed' && blocked() ? { actionBlockReason: blocked() } : {}),
          },
          true,
        );
      },
      onPlanUpdate: async (entries) => {
        const now = Date.now();
        session.turnActivity = {
          ...(session.turnActivity ?? { startedAt: turnStartedAt, updatedAt: now, phase: 'thinking' }),
          updatedAt: now,
          plan: entries,
        };
        await this.saveSession(session);
        this.emitSessionSnapshot(session, true);
      },
      onUsageUpdate: async (usage) => {
        turnUsage = usage;
      },
      onApprovalRequest: async (kind, title, detail, meta) => {
        return this.requestApproval(sessionId, projectId, kind, title, detail, meta);
      },
    };

    try {
      abortController.signal.throwIfAborted();
      const { projectDir } = context;
      if (turn.textOnly) {
        // No tools, host resources, project instructions, attachments, or automatic summaries on this path.
        const messages: ChatMessage[] = [];
        for (const msg of context.prior.slice(-16)) {
          if (msg.role === 'user' || msg.role === 'assistant') messages.push({ role: msg.role, content: msg.content });
        }
        messages.push({ role: 'user', content: context.turn });
        if (input.singleReference) messages.push({ role: 'user', content: input.singleReference });
        const result = await this.providers.generateText({
          ...agentModelRequest(turn.modelId), requireExactProvider: true, authorizeText: context.authorizeText,
          beforeDispatch: context.guard.checkLogin,
          messages, signal: abortController.signal, stream: true,
          onDelta: delta => callbacks.onMessageDelta(messageId, delta),
        });
        await callbacks.onMessageComplete(messageId, result.content, 'final_answer');
      } else if (pi) {
        const systemPrompt = await this.buildCanvasSystemPrompt(turn.mode, 'mcp', true, context.adaptation);
        // Let startTurn return the running snapshot before the cold Pi import compiles its dependencies.
        await yieldToEventLoop();
        // An immediate stop may still be checking the session owner on disk.
        // Allow authorized stops to abort before loading Pi, without trusting a stale client.
        const stopChecks = this.activeRuns.get(runKey(projectId, sessionId))?.stopChecks;
        if (stopChecks?.size) await Promise.all(stopChecks);
        abortController.signal.throwIfAborted();
        const { runPiTurn } = await import('./pi-embedded.ts');
        const { canvasScriptPath, resultSanitizer, serializeWrite } = await import('./pi-tools.ts');
        const approvedScripts = new Map<string, string>();
        const sanitize = await resultSanitizer(projectDir);
        const key = runKey(projectId, sessionId);
        abortController.signal.throwIfAborted();
        const { canvas } = context;
        if (session.canvasId === turn.canvasId) session.canvasId = canvas.id;
        turn.canvasId = canvas.id;
        const charges = new Map<string, ChargeSnapshot>();
        const turnScope = chargeScope(await this.providers.getAccountStatus());
        const authorize = turnAuthorization(input.content, input.selectedNodeIds ?? [], canvas.nodes, canvas.id, context.guard.binding.executionScope);
        const signal = abortController.signal;
        const extraTools: OpenTvAgentTool[] = [];
        for (const { function: spec } of NATIVE_AGENT_TOOLS) {
          if (!['update_plan', 'get_project_snapshot', 'create_canvas_node', 'update_canvas_node',
            'create_story_entity', 'read_canvas_file', 'write_canvas_file', 'list_project_files'].includes(spec.name)) continue;
          const readOnly = ['get_project_snapshot', 'read_canvas_file', 'list_project_files'].includes(spec.name);
          extraTools.push({
            name: 'opentv_' + spec.name, parameters: spec.parameters, description: spec.description,
            readOnly, needsConfirm: false,
            prepare: spec.name !== 'write_canvas_file' ? undefined : async (args, ctx, callId) => {
              const rel = String(args.relativePath || '');
              const file = await canvasScriptPath(projectDir, rel);
              const exists = await stat(file).then(() => true, error => {
                if (error.code !== 'ENOENT') throw error;
                return false;
              });
              if (!exists && !ctx.askBeforeExecution) return true;
              const toolName = 'opentv_write_canvas_file';
              if (!ctx.authorized?.(toolName, args) && !await ctx.confirm({
                toolName, title: 'Write canvas script', detail: rel,
              })) return false;
              if (exists) approvedScripts.set(callId, rel);
              return true;
            },
            execute: async (raw, ctx) => {
              const args = raw as Record<string, unknown>;
              const id = ctx.callId ?? '';
              const overwrite = approvedScripts.has(id) && approvedScripts.get(id) === args.relativePath;
              approvedScripts.delete(id);
              const execute = async () => {
                signal.throwIfAborted();
                let out: NativeToolOutput | undefined;
                const value = await this.executeNativeTool(turn, spec.name, args, context.guard, result => { out = result; }, overwrite);
                if (out?.plan) await callbacks.onPlanUpdate(out.plan);
                for (const file of out?.fileOps ?? []) turnChangedFilesMap.set(file.path, file);
                ctx.recordResult?.(spec.name, value);
                const visible = context.guard.progress.onToolResult(spec.name, value, id);
                const text = sanitize(JSON.stringify(visible)).slice(0, 24000);
                return { content: [{ type: 'text' as const, text }] };
              };
              return readOnly ? execute() : serializeWrite(projectId, execute);
            },
          });
        }
        await runPiTurn({
          authorizeText: context.authorizeText,
          session: turn, cwd: projectDir, systemPrompt, callbacks, requested: context.textModelOverride || (turn.modelId === 'default' ? '' : turn.modelId), extraTools,
          prompt: context.turn, prior: context.prior,
          assistantMsg: { id: messageId, role: 'assistant', content: '', createdAt: new Date().toISOString() },
          deps: {
            conversationKey: conversationKey(turn), turn: context.guard,
            projectStore: this.projectStore, providers: this.providers, templateStore: this.templateStore, skillStore: this.skillStore,
            tracker: this.tracker,
            trackingContext: turnTrackingContext,
            skipToolCallTracking: true,
            executor: this.executor ?? new WorkflowExecutor(this.projectStore, createWorkflowProviderAdapter(this.providers), {}, this.tracker),
          },
          context: {
            projectId, canvasId: canvas.id, mode: turn.mode, signal,
            askBeforeExecution: turn.permissionMode === 'on-request',
            workflowIssue: args => {
              const issue = workflowPreflight(context.guard, input.content, args);
              if (typeof issue === 'object') return issue;
              if (issue) context.guard.blockReason = issue;
              return issue && actionBlockMessage(issue);
            },
            blockMessage: () => context.guard.blockReason && actionBlockMessage(context.guard.blockReason),
            authorized: (name, args) => this.grants.get(key)?.has(name) ||
              (turn.permissionMode !== 'on-request' && authorize(name, args)),
            takeCharge: callId => {
              const charge = charges.get(callId);
              charges.delete(callId);
              return charge;
            },
            confirm: async req => {
              if (!req.charge) return this.requestApproval(sessionId, projectId, 'tool', req.title, req.detail, req.toolName);
              const { args, explicit, callId } = req.charge;
              const charge = await this.authorizeCharge(turn, req.toolName, args, req.title, req.detail, explicit, turnScope, context);
              if (!charge) return false;
              charges.set(callId, charge);
              return true;
            },
            rememberDeletion: (before, nodeId) => this.rememberDeletion(session, before, nodeId),
          },
        });
      } else if (native) {
        await this.runNativeTurn(turn, context, abortController.signal, input.content, input.selectedNodeIds ?? [], callbacks);
      } else {
        const url = new URL(input.mcpUrl || this.defaultMcpUrl);
        const key = randomUUID();
        url.searchParams.set('turn', key);
        const instructions = [
          await this.buildCanvasSystemPrompt(turn.mode, 'mcp', false, context.adaptation),
          `Use only the ${BRAND.displayName} MCP server for this turn. Do not edit project files directly or bypass a rejected tool.`,
          turn.mode === 'plan' ? 'Plan only. Do not modify files or call mutating tools.'
            : turn.agentId === 'codex' ? 'Use opentv_session for this turn.' : `Use the configured ${BRAND.displayName} MCP tools.`,
        ].join('\n');
        abortController.signal.throwIfAborted();
        this.activeTurns.set(key, context.guard);
        const unregister = registerTurn(url.href);
        const revoke = () => { unregister(); this.activeTurns.delete(key); };
        abortController.signal.addEventListener('abort', revoke, { once: true });
        try {
          await this.runLocalCliTurn(turn, context.projectDir, context.turn, instructions, url.href,
            context.switchedModel, abortController.signal, callbacks);
        } finally {
          revoke();
          abortController.signal.removeEventListener('abort', revoke);
        }
      }

      abortController.signal.throwIfAborted();
      await context.guard.checkLogin?.();
      const activeRun = this.activeRuns.get(runKey(projectId, sessionId));
      if (!activeRun || activeRun.stopped || activeRun.abortController !== abortController) {
        return { session, assistantMessage: lastAssistantMessage };
      }

      if (!lastAssistantMessage) {
        const fallbackMsg: AgentMessage = {
          id: `msg-${randomUUID().slice(0, 8)}`,
          role: 'assistant',
          content: NO_FINAL_ANSWER,
          createdAt: new Date().toISOString(),
          agentId: turn.agentId,
          modelId: turn.modelId,
          status: 'completed',
          phase: 'final_answer',
        };
        session.messages.push(fallbackMsg);
        lastAssistantMessage = fallbackMsg;
      }

      if (turnToolCalls.length > 0) {
        lastAssistantMessage.toolCalls = turnToolCalls;
      }

      const filesArr = Array.from(turnChangedFilesMap.values());
      if (filesArr.length > 0) {
        session.turnChangedFiles = {
          ...(session.turnChangedFiles ?? {}),
          [lastAssistantMessage.id]: filesArr,
        };
      }

      session.lastTurnId = lastAssistantMessage.id;
      session.lastTurnDurationMs = Math.max(0, Date.now() - turnStartedAt);
      if (turnUsage) session.lastTurnUsage = turnUsage;
      session.turnActivity = undefined;
      session.approvals = undefined;
      session.state = 'idle';
      session.updatedAt = new Date().toISOString();
      await this.saveSession(session);
      this.emitSessionSnapshot(session, true);
      emitEvent({
        type: 'agent:done', projectId, sessionId, canvasId: session.canvasId,
        payload: { messageId: lastAssistantMessage.id, message: lastAssistantMessage },
      });
    } catch (error) {
      // Pi maps every cancellation to "aborted". Preserve the explicit workspace guard
      // for the caller without resuming the old account's conversation.
      if (abortController.signal.reason instanceof WorkspaceUnavailableError) error = abortController.signal.reason;
      turnError = error;
      const aborted = abortController.signal.aborted;
      const failure = error as { code?: string };
      const billing = error instanceof LinkError || error instanceof AgentTurnError ? error.billing : undefined;
      const message = error instanceof Error ? error.message : String(error);
      const code = aborted ? 'ABORTED' : failure.code === 'not_signed_in' ? 'AUTH_ERROR' : classifyAgentErrorCode(message);
      session.error = aborted ? '已手动停止当前生成' : message;
      session.errorCode = code;
      if (native || (agentId === 'dsh' && error instanceof AgentTurnError)) session.turnError = {
        code: aborted ? 'aborted' : billing?.code ?? failure.code, message: session.error,
        details: error instanceof AgentTurnError ? error.details : billing,
      };
      // No native request can leave before bindTextRoute persists a recipient.
      // Keep the failed input for explicit retry, out of later turns and summaries.
      const pending = session.messages.at(-1);
      if (native && !session.textTarget && pending?.role === 'user') pending.omitFromContext = true;
      session.billing = aborted ? undefined : billing;
      session.state = code === 'ABORTED' ? 'cancelled' : 'failed';
      session.turnActivity = undefined;
      session.approvals = undefined;
      session.lastTurnDurationMs = Math.max(0, Date.now() - turnStartedAt);
      session.messages = session.messages.map((m) =>
        m.status === 'streaming' ? { ...m, status: 'completed', streaming: false } : m,
      );
      session.updatedAt = new Date().toISOString();
      await this.saveSession(session);
      this.emitSessionSnapshot(session, true);
      if (!native) emitEvent({ type: 'agent:error', projectId, sessionId, canvasId: session.canvasId, payload: { error: message } });
      else emitEvent({ projectId, sessionId, canvasId: session.canvasId, type: 'agent:error', payload: {
        messageId, error: session.error, code: aborted ? 'aborted' : billing?.code ?? failure.code,
        details: session.turnError?.details, ...(billing ? { billing } : {}),
      } });
      throw error;
    } finally {
      try {
        const cancelled = abortController.signal.aborted || session.state === 'cancelled';
        const activeEntry = this.activeRuns.get(runKey(projectId, sessionId));
        const completed = session.state === 'idle' || session.state === 'waiting';
        const outcome = cancelled ? 'cancelled' : completed ? 'success' : 'failure';
        const parsedModel = parseAgentModelTracking(lastAssistantMessage?.modelId ?? turn.modelId);
        const provider = (native && session.textTarget?.providerId) || parsedModel.modelProvider;
        const toolFailureCount = turnToolCalls.filter((item) => item.status === 'error').length;
        const isWorkModified =
          turnChangedFilesMap.size > 0 ||
          context.guard.binding.revision !== context.canvas.revision;
        report?.({
          workId: projectId,
          chatId: sessionId,
          turnId: lastAssistantMessage?.id ?? messageId,
          executionTurnId: messageId,
          agentId: agentId === NATIVE_AGENT_ID ? agentId : getBuiltinAgentDef(agentId)?.id ?? 'custom',
          mode: mode === 'plan' || mode === 'canvas-only' ? mode : 'auto',
          modelId: parsedModel.modelId,
          modelProvider: provider,
          billingRoute: provider ? resolveTrackingBillingRoute(provider) : undefined,
          toolCallCount: turnToolCalls.length,
          toolFailureCount,
          attachmentCount: input.attachments?.length ?? 0,
          isWorkModified,
          hadChoiceCard: Boolean(lastAssistantMessage?.choiceCard),
          hadApprovalCard: Boolean(activeEntry?.hadApproval),
          outcome,
          durationMs: Date.now() - turnStartedAt, ttftMs,
          error: cancelled ? 'cancelled' : turnError,
        });
      } catch {
        // A failing reporter must not reject a completed turn or prevent queue cleanup.
      }
      const key = runKey(projectId, sessionId);
      const active = this.activeRuns.get(key);
      if (active?.abortController === abortController) {
        // Finish deferred seed writes before dispatch, shutdown or deletion
        // can replace this session with a snapshot read from disk.
        while (active.pendingStageCleanup) {
          const cleanup = active.pendingStageCleanup;
          active.pendingStageCleanup = undefined;
          await cleanup;
        }
        this.activeRuns.delete(key);
      }
      if (session.state === 'idle' && (session.queuedMessages?.length || this.preparing.has(runKey(projectId, sessionId)))) {
        void this.drainNextQueuedMessage(projectId, sessionId).catch(() => this.reportQueueSaveFailure(session));
      }
    }

    return { session, assistantMessage: lastAssistantMessage };
  }

  /**
   * Blocking convenience wrapper preserving full backwards compatibility with tests/MCP callers.
   */
  async sendMessage(
    projectId: string,
    sessionId: string,
    input: SendAgentMessageInput,
  ): Promise<AgentSession> {
    const startRes = await this.startTurn(projectId, sessionId, input);
    const active = this.activeRuns.get(runKey(projectId, sessionId));
    if (active) {
      await active.promise;
    }
    const result = await this.getSession(projectId, sessionId);
    if (!result && startRes.session.accountOwner) throw new SessionProviderMismatchError();
    return result ?? startRes.session;
  }

  async stopSession(projectId: string, sessionId: string): Promise<AgentSession | null> {
    const active = this.activeRuns.get(runKey(projectId, sessionId));
    const check = this.getMutableSession(projectId, sessionId);
    if (active) (active.stopChecks ??= new Set()).add(check);
    const session = await check;
    active?.stopChecks?.delete(check);
    if (!session || session.state === 'failed') return session;
    if (active?.projectId === projectId) {
      active.guard.advanceQueue(active.session);
      active.stopped = true;
      for (const resolve of active.pendingApprovals.values()) resolve(false);
      active.pendingApprovals.clear();
      active.abortController.abort();
      await active.promise.catch(() => {});
    }

    session.state = 'cancelled';
    session.error = '已手动停止当前生成';
    session.errorCode = 'ABORTED';
    session.billing = undefined;
    session.turnActivity = undefined;
    session.approvals = undefined;
    session.messages = session.messages.map((m) => {
      if (m.status === 'streaming' || m.streaming) return { ...m, status: 'completed', streaming: false };
      if (m.toolEvent && m.toolEvent.status === 'running') {
        return { ...m, toolEvent: { ...m.toolEvent, status: 'failed', finishedAt: Date.now() } };
      }
      return m;
    });
    session.updatedAt = new Date().toISOString();
    await this.saveSession(session);
    this.emitSessionSnapshot(session, true);
    return session;
  }

  async stopCanvasSessions(projectId: string, canvasId: string): Promise<string[]> {
    const target = canvasId.trim();
    if (!target) return [];
    const matchingIds: string[] = [];
    for (const run of this.activeRuns.values()) {
      if (run.projectId !== projectId) continue;
      if (run.session.canvasId === target || (!run.session.canvasId && target === 'canvas-1')) {
        matchingIds.push(run.session.id);
      }
    }
    if (matchingIds.length === 0) return [];
    await Promise.allSettled(matchingIds.map((sid) => this.stopSession(projectId, sid)));
    return matchingIds;
  }

  async compactSession(projectId: string, sessionId: string): Promise<AgentSession | null> {
    return this.withSessionEdit(projectId, sessionId, async key => {
      if (this.activeRuns.has(runKey(projectId, key))) throw new AgentSettingsConflict('请等当前任务结束后再压缩对话。');
      const session = await this.getSession(projectId, key);
      return session ? this.compactHistory(session) : null;
    });
  }

  private async compactHistory(session: AgentSession): Promise<AgentSession> {
    if (session.textOnly) return session;
    const history = historyWithOrigin(session).filter(m => !m.omitFromContext);
    const sameOrigin = session.compactedAgentId === session.agentId && session.compactedCanvasId === session.canvasId;
    const existingDigest = sameOrigin && session.compactedSummary ? `${session.compactedSummary}\n` : '';
    const relevant = history.filter(m => m.agentId === session.agentId && m.canvasId && m.canvasId === session.canvasId);
    let newDigest = summarizeConversationDigest(relevant, 24);
    if (newDigest) {
      try {
        const targetModel =
          session.agentId === NATIVE_AGENT_ID && session.modelId ? session.modelId : DEFAULT_MODEL_BY_MODALITY.text;
        const summaryRes = await this.providers.generateText({
          beforeDispatch: session.accountOwner ? async () => {
            if (nativeSessionOwner(await this.providers.getAgentSessionIdentity()) !== session.accountOwner) throw new SessionProviderMismatchError();
          } : undefined,
          conversationKey: conversationKey(session),
          ...agentModelRequest(targetModel),
          ...(session.agentId === NATIVE_AGENT_ID ? { authorizeText: (route: TextRoute) => this.bindTextRoute(session, route, false) } : {}),
          requireExactProvider: true,
          temperature: 0.2,
          maxTokens: 900,
          messages: [
            {
              role: 'system',
              content:
                '将以下对话整理为简洁精炼的中文上下文摘要（保留项目角色、节点ID、文件路径、已作出的决定和待完成事项），不超过400字。',
            },
            { role: 'user', content: `${existingDigest}${newDigest}` },
          ],
        });
        if (summaryRes.content?.trim()) newDigest = summaryRes.content.trim();
      } catch {
        newDigest = `${existingDigest}${newDigest}`.slice(-2400);
      }
    } else {
      newDigest = existingDigest.trim() || '当前 Agent 与画布暂无可用的历史上下文。';
    }

    session.compactedSummary = newDigest;
    session.compactedAgentId = session.agentId;
    session.compactedCanvasId = session.canvasId;
    session.compactedAt = Date.now();
    session.threadId = undefined;
    const tail = session.messages.filter((m) => m.role === 'user' || m.role === 'assistant').slice(-4);
    // Recover decisions from user evidence only. A generated summary cannot
    // create, override or cancel a provider pin. The visible tail is replayed later.
    const tailIds = new Set(tail.map(m => m.id));
    session.compactedDecisions = compactDecisions(session, history.filter(m => !tailIds.has(m.id)));
    session.messages = [
      {
        id: `msg-compact-${randomUUID().slice(0, 6)}`,
        role: 'system',
        content: `上下文已压缩（保留关键设定与最近对话）：\n${newDigest}`,
        createdAt: new Date().toISOString(),
        status: 'completed',
      },
      ...tail,
    ];
    session.updatedAt = new Date().toISOString();
    await this.saveSession(session);
    this.emitSessionSnapshot(session, true);
    return session;
  }

  async exportSessionMarkdown(projectId: string, sessionId: string): Promise<string | null> {
    const session = await this.getSession(projectId, sessionId);
    if (!session) return null;
    const project = await this.projectStore.getProject(projectId).catch(() => null);
    const lines: string[] = [
      `# ${session.title}`,
      '',
      `- **Project**: ${project?.name || projectId} (\`${projectId}\`)`,
      `- **Session ID**: \`${session.id}\``,
      `- **Engine**: \`${session.agentId}\` / \`${session.modelId}\``,
      `- **Updated**: ${session.updatedAt}`,
      '',
      '---',
      '',
    ];

    for (const m of session.messages) {
      if (m.role === 'reasoning') {
        lines.push(
          `<details><summary>Thinking (${m.durationMs ? `${Math.round(m.durationMs / 1000)}s` : 'done'})</summary>\n\n${m.content}\n\n</details>\n`,
        );
      } else if (m.role === 'tool' && m.toolEvent) {
        const icon = m.toolEvent.status === 'completed' ? '✅' : m.toolEvent.status === 'failed' ? '❌' : '⏳';
        lines.push(`- ${icon} **${m.toolEvent.label}**${m.toolEvent.summary ? ` — ${m.toolEvent.summary}` : ''}`);
      } else if (m.role === 'user') {
        lines.push(`## User\n\n${m.content}\n`);
      } else if (m.role === 'assistant') {
        lines.push(`## Assistant (${m.agentId || session.agentId})\n\n${m.content}\n`);
        const files = summarizeChangedFilesForMessage(session, m);
        if (files?.length) {
          lines.push('### Changed Files\n');
          for (const f of files) {
            lines.push(`- \`${f.path}\` (${f.action})`);
          }
          lines.push('');
        }
      } else {
        lines.push(`> ${m.content}\n`);
      }
    }

    return lines.join('\n');
  }

  async rateTurn(
    projectId: string,
    sessionId: string,
    messageId: string,
    feedback: Omit<AgentTurnFeedback, 'updatedAt'>,
  ): Promise<AgentSession | null> {
    const session = await this.getMutableSession(projectId, sessionId);
    if (!session) return null;
    session.turnFeedback = {
      ...(session.turnFeedback ?? {}),
      [messageId]: {
        rating: feedback.rating,
        ...(feedback.reasons?.length ? { reasons: feedback.reasons } : {}),
        ...(feedback.note ? { note: feedback.note } : {}),
        updatedAt: Date.now(),
      },
    };
    session.updatedAt = new Date().toISOString();
    await this.saveSession(session);
    this.emitSessionSnapshot(session, true);
    return session;
  }

  async readProjectFileContent(
    projectId: string,
    relativePath: string,
  ): Promise<{ path: string; content: string; size: number; truncated: boolean }> {
    const projectDir = path.resolve(await this.resolveProjectDir(projectId));
    const resolved = path.resolve(projectDir, relativePath);
    if (resolved !== projectDir && !resolved.startsWith(`${projectDir}${path.sep}`)) {
      throw new Error('Access denied: path escapes project directory');
    }
    const info = await stat(resolved);
    if (!info.isFile()) {
      throw new Error('Not a file');
    }
    const MAX_BYTES = 200_000;
    const raw = await readFile(resolved, 'utf8');
    const truncated = raw.length > MAX_BYTES;
    return {
      path: path.relative(projectDir, resolved).replace(/\\/g, '/'),
      content: truncated ? `${raw.slice(0, MAX_BYTES)}\n... (文件过大，已截断)` : raw,
      size: info.size,
      truncated,
    };
  }
}
