import type { ChargeSnapshot } from './charge.ts';
import type { CanvasDocument } from '../../../../packages/opentv-shared/types.ts';

export type AgentMode = 'auto' | 'plan' | 'canvas-only';

export interface ToolConfirmRequest {
  toolName: string;
  charge?: { args: Record<string, unknown>; callId: string; explicit: boolean };
  /** 给用户看的一句话标题，例如「生成 4 段视频」 */
  title: string;
  /** 详细说明，可能包含预计消耗；不含钥匙或本机绝对路径 */
  detail: string;
}

export interface OpenTvToolContext {
  projectId: string;
  callId?: string;
  canvasId?: string;
  mode: AgentMode;
  signal?: AbortSignal;
  askBeforeExecution?: boolean;
  workflowIssue?(args: Record<string, unknown>): string | { retry: string } | undefined;
  blockMessage?(): string | undefined;
  takeCharge?(callId: string): ChargeSnapshot | undefined;
  authorized?(name: string, args: Record<string, unknown>): boolean;
  rememberDeletion?(before: CanvasDocument, nodeId: string): void;
  recordResult?(name: string, result: unknown): void;
  confirm(request: ToolConfirmRequest): Promise<boolean>;
}

export type OpenTvToolContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

export interface OpenTvToolResult {
  content: OpenTvToolContent[];
  isError?: boolean;
  /** 工具改了画布，执行层据此发 canvas:updated */
  canvasChanged?: boolean;
}

export interface OpenTvAgentTool {
  name: string;
  description: string;
  /** JSON Schema（object） */
  parameters: Record<string, unknown>;
  readOnly: boolean;
  /** 花钱或破坏性操作（批量生成、删除、覆盖导出等），执行前要 confirm */
  needsConfirm: boolean;
  /** Dynamic checks run before entering the project write queue. False ends the turn. */
  prepare?(args: Record<string, unknown>, ctx: OpenTvToolContext, callId: string): Promise<boolean>;
  execute(args: unknown, ctx: OpenTvToolContext, onUpdate?: (text: string) => void): Promise<OpenTvToolResult>;
}

export interface AgentModelInfo {
  id: string;
  name: string;
  contextWindow?: number;
  maxTokens?: number;
  reasoning: boolean;
  input: Array<'text' | 'image'>;
  isDefault: boolean;
}

/** 模型和钥匙的来源。本地实现读 vela 登录；以后托管版换成平台实现。钥匙只在服务端内存里。 */
export interface AgentModelSource {
  providerId?: string;
  id: string;
  /** 例如 https://amr-link.open-design.ai/v1 */
  baseUrl(): Promise<string | undefined>;
  apiKey(): Promise<string | undefined>;
  workspaceId?(): Promise<string | undefined>;
  listModels(signal?: AbortSignal): Promise<AgentModelInfo[]>;
}
