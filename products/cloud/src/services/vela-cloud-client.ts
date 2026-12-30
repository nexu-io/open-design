import { observePreflight, type BillingGuidance, type PreflightEvent } from './vela-preflight.ts';
import { createRequire } from 'node:module';
import { GatewayError, type GatewayCallContext, type MediaSdkProduct } from './model-gateway.ts';
import type { VelaPrepareClient } from './vela-prepare.ts';

type Factory = (options: {
  baseUrl: string;
  consoleUrl?: string;
  onPreflight: (event: PreflightEvent) => void;
  auth: { kind: 'internal'; internalToken: string; headers: Record<string, string> };
  fetcher: typeof fetch;
  timeouts: { request: number };
  idempotentRetries: false;
}) => VelaPrepareClient;

function hasWorkspaceIdentity(ctx: GatewayCallContext): ctx is GatewayCallContext & { externalWorkspaceId: string } {
  return Boolean(ctx.externalWorkspaceId?.trim() && ctx.amrWorkspaceMemberId?.trim() && ctx.amrWorkspaceRole?.trim());
}

/** Admission is independent of SDK installation and never retries a submission. */
export async function resolveVelaRollout(
  ctx: GatewayCallContext,
  product: MediaSdkProduct,
  apiUrl: string,
  read: (url: string) => Promise<Record<string, unknown>>,
): Promise<boolean> {
  if ((product !== 'game' && product !== 'design') || !hasWorkspaceIdentity(ctx)) return false;
  const flag = product === 'design' ? 'designEnabled' : 'enabled';
  try {
    const decision = await read(`${apiUrl}/api/v1/media/sdk-rollout`);
    return Object.hasOwn(decision, flag) && decision[flag] === true;
  } catch (error) {
    ctx.signal?.throwIfAborted();
    console.warn('Media SDK rollout unavailable, using legacy admission', error instanceof Error ? error.name : 'unknown');
    return false;
  }
}

/** Only the dedicated cloud build installs the optional candidate package. */
function loadSdk(): {
  createMediaClient: Factory;
  mediaPrepareInput: NonNullable<VelaPrepareClient['mediaPrepareInput']>;
  mediaGuidance: (code: string, workspaceId?: string, consoleUrl?: string) => ReturnType<BillingGuidance>;
} {
  const sdk = createRequire(import.meta.url)('@powerformer-internal/vela-sdk');
  if (typeof sdk?.createMediaClient !== 'function' || typeof sdk.mediaGuidance !== 'function') {
    throw new Error('INVALID_CONFIG: the installed Vela SDK requires createMediaClient and mediaGuidance');
  }
  return sdk;
}

export function createVelaCloudClient(options: {
  apiUrl: string;
  consoleUrl?: string;
  fetcher: typeof fetch;
  timeoutMs: number;
  headers: (ctx: GatewayCallContext) => Record<string, string>;
}, injectedFactory?: Factory): (ctx: GatewayCallContext) => VelaPrepareClient {
  const sdk = injectedFactory
    ? { createMediaClient: injectedFactory, mediaGuidance: undefined, mediaPrepareInput: undefined }
    : loadSdk();
  // No per-user state, pending requests or credentials may cross this boundary.
  return ctx => {
    const { 'x-internal-token': internalToken, ...headers } = options.headers(ctx);
    const missingIdentity = 'Vela media requires an authenticated workspace member';
    if (!internalToken?.trim()) {
      throw new GatewayError('unauthorized', missingIdentity, { status: 401 });
    }
    if (!hasWorkspaceIdentity(ctx)) {
      throw new GatewayError('forbidden_api_key', missingIdentity, { status: 403 });
    }
    const client = sdk.createMediaClient({
      baseUrl: options.apiUrl,
      consoleUrl: options.consoleUrl,
      onPreflight: observePreflight,
      auth: { kind: 'internal', internalToken, headers },
      fetcher: options.fetcher,
      timeouts: { request: options.timeoutMs },
      idempotentRetries: false,
    });
    if (!injectedFactory && typeof client?.preflight !== 'function') {
      throw new Error('INVALID_CONFIG: Vela SDK must support preflight');
    }
    if ((typeof client?.prepare !== 'function' && typeof client?.preflight !== 'function') || typeof client.submitPrepared !== 'function') {
      throw new Error('INVALID_CONFIG: Vela SDK must support prepare and submitPrepared');
    }
    if (!sdk.mediaGuidance) return client;
    const { mediaGuidance } = sdk;
    const workspaceId = ctx.externalWorkspaceId;
    return {
      mediaPrepareInput: sdk.mediaPrepareInput,
      preflight: client.preflight?.bind(client),
      submitPrepared: client.submitPrepared.bind(client),
      images: client.images,
      videos: client.videos,
      guidanceFor: code => options.consoleUrl || options.apiUrl === 'https://amr-api.open-design.ai'
        ? mediaGuidance(code, workspaceId, options.consoleUrl) : undefined,
    };
  };
}
