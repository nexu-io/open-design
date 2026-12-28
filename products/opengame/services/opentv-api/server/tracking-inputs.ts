import type { TrackingBillingRoute, TrackingCaller, TrackingRunScope, TrackingSurface, UtmHeaderScope, UtmTouch } from '../../../packages/opentv-shared/tracking-config.ts';

export interface TrackingIdentity {
  readonly installation_id: string;
  readonly utm_source: string | null;
  readonly utm_medium?: string | null;
  readonly utm_campaign?: string | null;
  readonly utm_content?: string | null;
  readonly utm_term?: string | null;
  readonly ref?: string | null;
  readonly created_at: string;
}

export interface SaveInstallationAttributionOptions {
  readonly configFilePath?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly execArgv?: readonly string[];
  readonly forceAllowInTests?: boolean;
}

export interface RequestTrackingContext {
  readonly fromRequest?: boolean;
  readonly sessionArch?: string;
  readonly sessionId?: string | null; // null means an unattributed replay, undefined uses this process.
  readonly anonymousId?: string;
  readonly userId?: string | null;
  readonly surface?: TrackingSurface;
  readonly dnt?: boolean;
  readonly automatedClient?: boolean;
  readonly firstTouch?: UtmTouch | null;
  readonly utm?: UtmTouch | null;
  readonly utmScope?: UtmHeaderScope;
}

export interface BrowserRuntimeConfigOptions {
  readonly includeDeviceId?: boolean;
  readonly request?: Request;
}

export interface OpenTvTrackerOptions {
  readonly configDir?: string;
  readonly configFilePath?: string;
  readonly appVersion?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly execArgv?: readonly string[];
  readonly argv?: readonly string[];
  readonly spmA?: string | number | null;
  readonly endpoint?: string | null;
  readonly environment?: string | null;
  readonly forceAllowInTests?: boolean;
  readonly fetch?: typeof fetch;
  readonly flushIntervalMs?: number;
  readonly batchSize?: number;
  readonly sdkName?: string;
  readonly initialTelemetryEnabled?: boolean;
  readonly getUserId?: () => string | null;
  readonly readMachineId?: () => string | null;
}

export interface TurnFinished {
  ttftMs?: number;
  executionTurnId?: string;
  workId?: string;
  chatId?: string;
  turnId?: string;
  agentId?: string;
  mode?: string;
  modelId?: string;
  modelProvider?: string;
  billingRoute?: TrackingBillingRoute;
  toolCallCount?: number;
  toolFailureCount?: number;
  attachmentCount?: number;
  isWorkModified?: boolean;
  hadChoiceCard?: boolean;
  hadApprovalCard?: boolean;
  durationMs: number;
  outcome: 'success' | 'failure' | 'cancelled';
  error?: unknown;
  ctx?: RequestTrackingContext;
}

export interface ToolCallFinished {
  clientApp?: string;
  workId?: string;
  chatId?: string;
  turnId?: string;
  toolName: string;
  transport: 'http' | 'stdio';
  durationMs: number;
  outcome: 'success' | 'failure';
  error?: unknown;
  ctx?: RequestTrackingContext;
}

export interface GenerationFinished {
  generationId: string;
  taskId?: string;
  httpStatus: number;
  stages: number[];
  requeues: number;
  workId?: string;
  chatId?: string;
  turnId?: string;
  nodeType?: string;
  model?: string;
  modelProvider?: string;
  providerKind?: string;
  billingRoute?: TrackingBillingRoute;
  attemptNo?: number;
  caller?: TrackingCaller;
  runScope?: TrackingRunScope;
  durationMs: number;
  estimatedCostUsd?: number;
  outcome: 'success' | 'failure' | 'cancelled';
  error?: unknown;
  ctx?: RequestTrackingContext;
}

export interface ExportFinished {
  workId?: string;
  exportKind: 'video_stitch' | 'project_zip';
  format?: 'mp4' | 'zip';
  caller?: TrackingCaller;
  durationMs: number;
  outcome: 'success' | 'failure' | 'cancelled';
  clipCount?: number;
  hasSubtitles?: boolean;
  error?: unknown;
  ctx?: RequestTrackingContext;
}

export interface WorkCreated {
  draftId?: string;
  entryId?: string;
  workId?: string;
  source: 'blank' | 'home_prompt' | 'template' | 'link_folder' | 'import_zip' | 'remake' | 'adapt' | 'seedance_banner';
  kind?: string;
  templateId?: string;
  isOfficialTemplate?: boolean;
  aspectRatio?: string;
  caller?: TrackingCaller;
  ctx?: RequestTrackingContext;
}

export function resolveProjectCreateTracking(body: {
  rootDir?: string;
  initialPrompt?: string;
  source?: string;
  entryId?: string;
}): { source: WorkCreated['source']; entryId?: string } {
  if (body.rootDir?.trim()) return { source: 'link_folder' };
  if (body.initialPrompt?.trim()) return { source: 'home_prompt' };
  if (body.source === 'seedance_banner') return { source: 'seedance_banner', entryId: body.entryId };
  return { source: 'blank' };
}

export interface WorkflowRunFinished {
  workId?: string;
  chatId?: string;
  turnId?: string;
  caller?: TrackingCaller;
  totalNodes: number;
  executedNodes?: number;
  succeededNodes?: number;
  failedNodes?: number;
  cancelledNodes?: number;
  durationMs: number;
  outcome: 'success' | 'failure' | 'cancelled';
  error?: unknown;
  ctx?: RequestTrackingContext;
}
