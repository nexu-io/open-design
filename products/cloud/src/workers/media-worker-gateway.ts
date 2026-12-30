import type { Model } from '../../shared/gateway.ts';
import type { AssetModality } from '../db/schema/blobs-assets.ts';
import type {
  GatewayBillingSummary,
  GatewaySubmitInput as ServiceSubmitInput,
  GatewayTaskOutput,
  GatewayTaskPollResult,
} from '../services/model-gateway.ts';

export interface GatewayCallContext {
  readonly workspaceId: string;
  readonly externalWorkspaceId?: string;
  readonly externalUserId?: string;
  readonly appUserId?: string;
  readonly amrWorkspaceMemberId?: string;
  readonly amrWorkspaceRole?: 'owner' | 'admin' | 'member';
  readonly amrWorkspaceLifecycleState?: string;
  readonly signal: AbortSignal;
  readonly idempotencyKey?: string;
}

// The worker receives model IDs from the queue and never accepts an inline catalogue entry.
export type GatewaySubmitInput = Omit<ServiceSubmitInput, 'model'>;

export interface PlatformModelGateway {
  readonly providerId: 'opendesign';
  listMediaModels(ctx: GatewayCallContext): Promise<Model[]>;
  getBillingSummary?(
    ctx: GatewayCallContext,
    options?: { refresh?: boolean },
  ): Promise<GatewayBillingSummary>;
  uploadReference(
    ctx: GatewayCallContext,
    input: { bytes: Buffer; mimeType: string; idempotencyKey: string },
  ): Promise<{ remoteAssetId: string }>;
  submitTask(ctx: GatewayCallContext, input: GatewaySubmitInput): Promise<{ remoteTaskId: string }>;
  pollTask(
    ctx: GatewayCallContext,
    input: { modality: AssetModality; remoteTaskId: string },
  ): Promise<GatewayTaskPollResult>;
  downloadOutput(
    ctx: GatewayCallContext,
    output: GatewayTaskOutput,
  ): Promise<ReadableStream<Uint8Array>>;
}
