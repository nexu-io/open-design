import type { TvSuperAgentLaunchOptions } from '../../../../../opentv-contracts/index.ts';
import { isStudioEmbed } from '../../utils/studioEmbed.ts';

export type SuperAgentExecutionMode = 'auto' | 'plan' | 'canvas';
export type SuperAgentPermissionMode = 'on-request' | 'auto';

export interface SuperAgentHandoffPayload extends TvSuperAgentLaunchOptions {
  handoffId?: string;
  prompt: string;
  title?: string;
  autoSend?: boolean;
  adaptation?: { analysisId?: string; runId?: string; blobSha256?: string; list?: boolean };
  projectId?: string;
  canvasId?: string;
  files?: File[];
  aspectRatio?: string;
  executionMode?: SuperAgentExecutionMode;
  permissionMode?: SuperAgentPermissionMode;
  modelId?: string;
}

export type SuperAgentMessage = {
  type: 'opentv:super-agent';
} & SuperAgentHandoffPayload;

export interface SuperAgentHandoffResult {
  handedOff: boolean;
  ok: boolean;
  error?: string;
}

export const DEFAULT_HANDOFF_ACK_TIMEOUT_MS = 60_000;
export const DEFAULT_TEXT_HANDOFF_ACK_TIMEOUT_MS = 8_000;

/**
 * Resolves the host ACK timeout for an embedded Super Agent handoff.
 * Launches with attachments wait up to 60s for host upload completion, while
 * text-only handoffs are synchronous on the host and fail fast after 8s so the
 * composer never appears silently frozen on version skew or missed ACKs.
 */
export function resolveSuperAgentHandoffTimeoutMs(
  payload: Pick<SuperAgentHandoffPayload, 'files'>,
): number {
  return payload.files && payload.files.length > 0
    ? DEFAULT_HANDOFF_ACK_TIMEOUT_MS
    : DEFAULT_TEXT_HANDOFF_ACK_TIMEOUT_MS;
}

export function mapExecutionModeForSuperAgent(mode?: string): SuperAgentExecutionMode | undefined {
  if (!mode) return undefined;
  if (mode === 'plan') return 'plan';
  if (mode === 'canvas' || mode === 'canvas-only') return 'canvas';
  if (mode === 'auto') return 'auto';
  return undefined;
}

export function stripTrailingMentionTrigger(text: string): string {
  return text.endsWith('@') ? text.slice(0, -1) : text;
}

export function appendCloudMentionContext(
  prompt: string,
  mentions: ReadonlyArray<{ kind: string; id: string; label: string; value: string }>,
  preferredModelsLabel: string,
): string {
  const directives: string[] = [];
  const modelMentions = mentions.filter((m) => m.kind === 'model');
  if (modelMentions.length > 0) {
    const formatted = modelMentions
      .map((m) => (m.id && m.id !== m.label ? `${m.label} (${m.id})` : m.label || m.id))
      .join(', ');
    directives.push(`${preferredModelsLabel}: ${formatted}`);
  }
  const skillMentions = mentions.filter((m) => m.kind === 'skill');
  if (skillMentions.length > 0) {
    directives.push(skillMentions.map((m) => m.value).join(' '));
  }
  if (!directives.length) return prompt;
  const trimmed = prompt.trim();
  return trimmed ? `${trimmed}\n\n${directives.join('\n')}` : directives.join('\n');
}

export function buildSuperAgentMessage(payload: SuperAgentHandoffPayload): SuperAgentMessage {
  const msg: SuperAgentMessage = {
    type: 'opentv:super-agent',
    prompt: payload.prompt,
  };
  if (payload.handoffId) msg.handoffId = payload.handoffId;
  if (payload.title) msg.title = payload.title;
  if (payload.intent === 'adapt_drama') {
    msg.intent = payload.intent;
    if (payload.adaptation) msg.adaptation = payload.adaptation;
  }
  if (payload.intent === 'interactive_drama') msg.intent = payload.intent;
  if (payload.aspectRatioSource === 'default' || payload.aspectRatioSource === 'explicit') {
    msg.aspectRatioSource = payload.aspectRatioSource;
  }
  if (typeof payload.autoSend === 'boolean') msg.autoSend = payload.autoSend;
  if (payload.projectId) msg.projectId = payload.projectId;
  if (payload.canvasId) msg.canvasId = payload.canvasId;
  if (payload.files?.length) msg.files = payload.files;
  if (payload.aspectRatio && (payload.intent !== 'interactive_drama' || payload.aspectRatio === '9:16' || payload.aspectRatio === '16:9')) {
    msg.aspectRatio = payload.aspectRatio;
  }
  if (payload.executionMode) msg.executionMode = payload.executionMode;
  if (payload.permissionMode) msg.permissionMode = payload.permissionMode;
  if (payload.modelId) msg.modelId = payload.modelId;
  return msg;
}

export interface TvCanvasNodeAttachRef {
  id: string;
  type: string;
  label: string;
  prompt?: string;
  model?: string;
  status?: string;
}

export interface TvCanvasAttachNodesPayload {
  handoffId?: string;
  projectId?: string;
  canvasId?: string;
  nodes: TvCanvasNodeAttachRef[];
}

export type TvCanvasAttachNodesMessage = {
  type: 'opentv:attach-nodes';
} & TvCanvasAttachNodesPayload;

export function buildTvCanvasAttachNodesMessage(
  payload: TvCanvasAttachNodesPayload,
): TvCanvasAttachNodesMessage {
  const msg: TvCanvasAttachNodesMessage = {
    type: 'opentv:attach-nodes',
    nodes: payload.nodes,
  };
  if (payload.handoffId) msg.handoffId = payload.handoffId;
  if (payload.projectId) msg.projectId = payload.projectId;
  if (payload.canvasId) msg.canvasId = payload.canvasId;
  return msg;
}

export function postTvCanvasAttachNodes(payload: TvCanvasAttachNodesPayload): boolean {
  if (!isStudioEmbed() || typeof window === 'undefined' || window.self === window.top) {
    return false;
  }
  if (!payload.nodes.length) return false;
  window.parent.postMessage(buildTvCanvasAttachNodesMessage(payload), window.location.origin);
  return true;
}

export function postSuperAgentHandoff(payload: SuperAgentHandoffPayload): boolean {
  if (!isStudioEmbed() || typeof window === 'undefined' || window.self === window.top) {
    return false;
  }
  window.parent.postMessage(buildSuperAgentMessage(payload), window.location.origin);
  return true;
}

/**
 * Posts an embedded `opentv:super-agent` handoff and waits for the host's
 * `opentv:super-agent-ack` confirmation before callers clear staged prompt/files.
 */
export function requestSuperAgentHandoff(
  payload: SuperAgentHandoffPayload,
  timeoutMs = resolveSuperAgentHandoffTimeoutMs(payload),
): Promise<SuperAgentHandoffResult> {
  if (!isStudioEmbed() || typeof window === 'undefined' || window.self === window.top) {
    return Promise.resolve({ handedOff: false, ok: false });
  }
  const handoffId =
    payload.handoffId
    ?? (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `tv-handoff-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  return new Promise<SuperAgentHandoffResult>((resolve) => {
    let settled = false;
    const finish = (result: SuperAgentHandoffResult) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve(result);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window.parent) return;
      const data = event.data as { type?: unknown; handoffId?: unknown; ok?: unknown; error?: unknown } | null;
      if (!data || data.type !== 'opentv:super-agent-ack' || data.handoffId !== handoffId) return;
      finish({
        handedOff: true,
        ok: data.ok === true,
        ...(typeof data.error === 'string' && data.error.trim() ? { error: data.error.trim() } : {}),
      });
    };
    const timer = window.setTimeout(() => {
      finish({
        handedOff: true,
        ok: false,
        error: 'Timed out waiting for Super Agent handoff confirmation. Please retry.',
      });
    }, timeoutMs);
    window.addEventListener('message', onMessage);
    try {
      window.parent.postMessage(buildSuperAgentMessage({ ...payload, handoffId }), window.location.origin);
    } catch (error) {
      finish({
        handedOff: false,
        ok: false,
        error: error instanceof Error && error.message ? error.message : 'Failed to post Super Agent handoff message.',
      });
    }
  });
}
