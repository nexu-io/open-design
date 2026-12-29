import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmod, copyFile, mkdir, open, rename, rm, stat } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { connect as netConnect } from 'node:net';
import type { Duplex } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { AccountAttempt, AccountErrorCode, AccountSummary, DirectoryModel } from '../shared/provider-directory.ts';
import type { ImageResolutionLimits } from '../shared/image-resolution-cap.ts';
import { parseAccountBilling } from './account-billing.ts';
import type { GenerationJob, Model } from '../shared/gateway.ts';
import {
  attributedEntryId,
  buildPlacementId,
  currentProductId,
  mcpAccountRecoveryUrl,
  type MonetizationModality,
} from '../shared/product-identity.ts';
import { toPlacementContext } from '../shared/template-attribution.ts';
import {
  buildDirectMcpBillingLink,
  consoleAttributionParams,
  validEntityId,
  validEntryFrom,
  validEntryId,
  validHookId,
  validModality,
  validPlacementId,
  validStudioId,
  type AccountAttribution,
  type MonetizationLinkOptions,
} from './account-attribution.ts';
import { validField, type EventFields } from '../tracking/core.ts';
import { accountErrorKinds, accountStages, type EntitlementHookId, type ProviderSetupEntry, type omEvents } from '../tracking/events.ts';
import { validHostContext, type HostContext } from '../tracking/host.ts';
import { resolveRemoteTaskUpstreamCode } from '../tracking/tool-fields.ts';
import { readSettings, writeSettings } from './settings-storage.ts';
import { planMediaEntitlement } from './account-media.ts';
import { registeredProvider } from '../shared/provider-registry.ts';
import { assertOpenDesignMediaRequestParameters, resolveGenerationParameters } from '../shared/generation-options.ts';
import { apiJson, boundedInvalidParam, classifyInvalidIssueReason, MAX_JSON_BYTES, MAX_MEDIA_BYTES, mediaUploadFetch, parseRetryAfterMs, ProviderError, readCappedBytes, readCappedText, readUpstreamErrorCode, retryIdempotentSubmit, retryRead, streamMedia, withErrorMeta, type Fetcher } from './network.ts';
import {
  buildOpenDesignMediaRequest,
  cloudImageParameters,
  fetchOpenDesignMediaModels,
  mediaSubmitHeaders,
  parseOpenDesignMediaCatalog,
  productionApi,
  uploadInputs,
} from './opendesign.ts';
import type { ProviderContext } from './providers.ts';
import {
  detectReferenceImageMime,
  OPEN_DESIGN_UPLOAD_LIMIT_REJECTED_MESSAGE,
  ReferencePreparationError,
  resolveOpenDesignUploadConstraints,
} from './reference-upload.ts';
import { resumableDownload, type DownloadProgress } from './resumable-download.ts';
import { accountDirectory } from './account-directory.ts';
import { withProcessLock } from '../shared/process-lock.ts';
import { connectorAdvice, connectorRuntime, connectorVersion, ConnectorUnavailable, installConnector, manualInstallCommand, verifyConnector, type ConnectorProblem } from './account-connector.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';

const execute = promisify(execFile);
const DEFAULT_PROFILE_READ_RETRY_DELAYS_MS = [25, 50, 100] as const;
/** Bump whenever parsed media model fields change so upgraded installs refresh stale snapshots once automatically. */
const ACCOUNT_MEDIA_CATALOG_SCHEMA_VERSION = 6;
const DEFAULT_ACCOUNT_MEDIA_CATALOG_TTL_MS = 15 * 60_000;
const ACCOUNT_MEDIA_CATALOG_FAILURE_COOLDOWN_MS = 60_000;

type AccountCatalogSnapshot = {
  id?: string;
  catalogPlan?: string;
  catalogRevision?: string;
  mediaCatalogSchemaVersion?: number;
  mediaCatalogFetchedAt?: number;
  models?: DirectoryModel[];
};

export type Ipv4ConnectProxy = {
  url: string;
  close: () => Promise<void>;
};

function isAllowedConnectHost(host: string, allowedHosts: readonly string[]) {
  const normalized = host.trim().toLowerCase();
  return allowedHosts.some(pattern => {
    const target = pattern.trim().toLowerCase();
    return normalized === target || normalized.endsWith('.' + target);
  });
}

/**
 * Ephemeral loopback-only HTTP CONNECT proxy that dials upstream over IPv4 (`family: 4`).
 * Used as a fallback when `vela login` fails before activation on hosts with broken IPv6/DNS paths.
 * Keeping TLS end-to-end ensures `vela` persists the canonical `https://amr-api.open-design.ai` endpoint.
 */
export async function startIpv4ConnectProxy(options: {
  allowedHosts?: readonly string[];
  allowedPorts?: readonly number[];
} = {}): Promise<Ipv4ConnectProxy> {
  const allowedHosts = options.allowedHosts ?? ['open-design.ai'];
  const allowedPorts = options.allowedPorts ?? [443];
  const sockets = new Set<Duplex>();
  const server = createHttpServer((_req, res) => {
    res.writeHead(405, { 'content-type': 'text/plain' });
    res.end('Method Not Allowed');
  });
  server.on('connect', (req, clientSocket, head) => {
    sockets.add(clientSocket);
    clientSocket.once('close', () => sockets.delete(clientSocket));
    const target = req.url ?? '';
    const colon = target.lastIndexOf(':');
    const host = colon > 0 ? target.slice(0, colon) : '';
    const port = colon > 0 ? Number(target.slice(colon + 1)) : NaN;
    if (!host || !Number.isInteger(port) || !allowedPorts.includes(port) || !isAllowedConnectHost(host, allowedHosts)) {
      clientSocket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
      clientSocket.destroy();
      return;
    }
    const upstream = netConnect({ host, port, family: 4 });
    sockets.add(upstream);
    upstream.once('close', () => sockets.delete(upstream));
    upstream.once('connect', () => {
      clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length > 0) upstream.write(head);
      upstream.pipe(clientSocket);
      clientSocket.pipe(upstream);
    });
    const tearDown = () => {
      if (!clientSocket.destroyed) clientSocket.destroy();
      if (!upstream.destroyed) upstream.destroy();
    };
    upstream.once('error', () => {
      if (!clientSocket.destroyed && clientSocket.writable) clientSocket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
      tearDown();
    });
    clientSocket.once('error', tearDown);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Failed to bind IPv4 connect proxy');
  }
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>(resolve => {
      for (const socket of sockets) socket.destroy();
      sockets.clear();
      server.close(() => resolve());
    }),
  };
}

/** The launcher for the system default browser, which is also where the connector opens sign-in. */
export function systemBrowserCommand(url: string, platform: string) {
  if (platform === 'darwin') return { command: '/usr/bin/open', args: [url] };
  if (platform === 'win32') return { command: 'rundll32.exe', args: ['url.dll,FileProtocolHandler', url] };
  return { command: 'xdg-open', args: [url] };
}
export async function openSystemBrowser(url: string) {
  const { command, args } = systemBrowserCommand(url, process.platform);
  await execute(command, args, { timeout: 10_000, windowsHide: true });
}
const consoleUrl = registeredProvider('account')!.website!;
export type SignInRecord = EventFields<typeof omEvents['account_sign_in_result']>;
export type { AccountAttribution, MonetizationLinkOptions };
export type OpenDesignWorkspacePrincipal = {
  workspaceId: string;
  workspaceName: string;
  workspaceMemberId: string;
  workspaceType: 'personal' | 'team';
};
export type OpenDesignWorkspaceInfo = {
  workspaceId: string;
  workspaceName: string;
  workspaceType: 'personal' | 'team';
  workspaceMemberId: string;
  role: string;
  isDefault: boolean;
  memberStatus: string;
  lifecycleState: string;
};
type Profile = { apiUrl?: string; controlKey?: string; controlKeyId?: string; runtimeKey?: string; pendingLogin?: unknown; user?: { id?: string; name?: string; email?: string } };
/** Connector-owned credentials file. `pendingRevocations` holds keys whose remote revocation has not been confirmed yet. */
type CredentialsFile = { profiles?: Record<string, Profile>; pendingRevocations?: unknown[] };
type AccountOptions = {
  pollMs?: number; binary?: string; authorizationMs?: number; log?: (line: string) => void;
  /** Maximum pre-link transient creation retries (default 2). */
  createRetryLimit?: number;
  /** Base delay between pre-link creation retries in ms (default 1000). */
  createRetryDelayMs?: number;
  /** Whether to fall back to a loopback IPv4 CONNECT proxy on pre-link network failures (default true). */
  ipv4ProxyFallback?: boolean;
  /** Retry delays (ms) when reading persisted credentials after stdin-v1 receipt (default [25, 50, 100]). */
  profileReadRetryDelaysMs?: readonly number[];
  /** Duration threshold below which a pre-link failure counts as an instant failure (default 2000). */
  rapidFailureThresholdMs?: number;
  /** Base cooldown applied after consecutive rapid pre-link failures (default 3000, exponential cap 30000). */
  rapidFailureCooldownMs?: number;
  run?: (args: string[], signal?: AbortSignal, envOverrides?: Record<string, string>) => Promise<string>;
  runInWorkspace?: (workspaceId: string, args: string[], signal?: AbortSignal) => Promise<string>;
  workspacePrincipal?: (signal?: AbortSignal) => Promise<OpenDesignWorkspacePrincipal | null>;
  spawn?: typeof spawn;
  fetcher?: Fetcher;
  download?: typeof import('./network.ts').streamMedia;
  /** Override account media catalog TTL in ms (default 15 minutes). */
  mediaCatalogTtlMs?: number;
  /** Receives one record per finished sign-in attempt. */
  track?: (record: SignInRecord, host?: HostContext) => void;
};

// Connector stdout contract for `login --completion-receipt=stdin-v1` with `jsonl-v1` stage lines.
const stagePrefix = 'OPEN_DESIGN_AMR_AUTH_STAGE\t', completionPrefix = 'OPEN_DESIGN_AMR_AUTH_COMPLETION\t';
const stageNames: readonly string[] = accountStages;
const failureMessages: Record<AccountErrorCode, string> = {
  connector_unavailable: "Couldn't download the OpenDesign sign-in component. Check your network or proxy, then select Retry. If it keeps failing, run this command in a terminal, then select Retry:",
  interrupted: 'Sign-in was interrupted. Sign in again.',
  setup_failed: "Can't connect to OpenDesign right now. Check your network and try again.",
  authorization_expired: 'Browser authorization expired or was cancelled. Sign in again.',
  credentials_rejected: 'Account credentials could not be verified. Sign in again, and contact us if this keeps happening.',
};
// A connector that cannot be prepared explains why; each message ends with the manual installation command.
const connectorMessages: Record<ConnectorProblem, string> = {
  npm_missing: "OpenMotion couldn't find npm to set up the OpenDesign sign-in component. Run this command in a terminal, then select Retry:",
  install_timeout: connectorAdvice.installTimeout,
  install_failed: failureMessages.connector_unavailable,
  start_failed: "The OpenDesign sign-in component couldn't start on this device. Run this command in a terminal to reinstall it, then select Retry:",
};
// A connector named by APP_ACCOUNT_CLI is used as is, so no install command is offered for it.
const explicitConnectorMessage = "The OpenDesign sign-in component set by APP_ACCOUNT_CLI couldn't start. Check or clear that path, then select Retry.";
const networkTimeoutMessage = 'Connection to OpenDesign timed out. Check your network or proxy, then try again.';
const rapidRetryBackoffMessage = 'Sign-in failed repeatedly right away. Wait a moment, check your network or security settings, then try again.';
/** Sign-in failure messages Studio translates by exact text. */
export const accountSignInMessages = [...new Set([...Object.values(failureMessages), ...Object.values(connectorMessages), ...Object.values(connectorAdvice), explicitConnectorMessage, networkTimeoutMessage, rapidRetryBackoffMessage])];
// Billing, media and sign-out use the control key; models use the runtime key. Accept only a complete pair.
const hasCredentials = (profile?: Profile) => Boolean(profile?.controlKey && profile.controlKeyId && profile.runtimeKey && profile.user?.id);
const signedInProfile = (profile?: Profile) => hasCredentials(profile) && !profile!.pendingLogin;

// Match the workspace snapshot's datetime grammar, including offsets and leap days.
const designPlanTime = /^((\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)-02-29|\d{4}-((0[13578]|1[02])-(0[1-9]|[12]\d|3[01])|(0[469]|11)-(0[1-9]|[12]\d|30)|(02)-(0[1-9]|1\d|2[0-8])))T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
function designPlanQuota(snapshot: unknown, workspaceId: string): AccountSummary['quota'] {
  if (!isRecord(snapshot) || snapshot.schemaVersion !== 1 || snapshot.workspaceId !== workspaceId || !Array.isArray(snapshot.designPlanWindows)) return;
  const seen = new Set<string>();
  let tightest: AccountSummary['quota'];
  for (const window of snapshot.designPlanWindows) {
    if (!isRecord(window) || (window.kind !== '5h' && window.kind !== '7d') || seen.has(window.kind) ||
        typeof window.remainingCredits !== 'string' || !/^(0|[1-9]\d*)$/.test(window.remainingCredits) ||
        typeof window.limitCredits !== 'string' || !/^(0|[1-9]\d*)$/.test(window.limitCredits) || window.limitCredits === '0' ||
        ![window.windowStart, window.resetsAt].every(time => time === null || (typeof time === 'string' && designPlanTime.test(time)))) return;
    const remaining = BigInt(window.remainingCredits), limit = BigInt(window.limitCredits);
    if (remaining > limit) return;
    seen.add(window.kind);
    const remainingPercent = Number((remaining * 100n + limit / 2n) / limit);
    if (!tightest || remainingPercent < tightest.remainingPercent) {
      tightest = { kind: window.kind, remainingPercent, resetsAt: window.resetsAt as string | null };
    }
  }
  return tightest;
}

const jobMessages = {
  connection: 'OpenDesign account request failed. Check your connection and sign in again if needed.',
  service: 'OpenDesign could not complete this request. Try again later, and contact us if this keeps happening.',
  resultUnreadable: 'OpenDesign accepted this task, but its result could not be read. Check the original task before retrying.',
  resultUnauthorized: 'OpenDesign accepted this task, but your sign-in was rejected while reading its result. Sign out, then sign in again, and check the original task before retrying.',
  taskFailed: 'Account media task failed. Check the original task before retrying.',
  taskBlocked: 'Account media task failed: the prompt or reference was blocked by content safety rules. Adjust your prompt or reference, then try again.',
  taskBusy: 'Account media task failed: the model service is busy right now. Wait a moment and try again.',
  taskTimedOut: 'Account media task failed: generation timed out on the model service. Try again or choose a faster model.',
  taskExpired: 'Account media task failed: the generated output expired before download. Generate a new task to try again.',
  accountChangedBeforeSubmit: 'Account changed; the queued task was not submitted',
  accountChangedAfterSubmit: 'Account changed; check the original task before retrying',
  unknownTaskStatus: 'OpenDesign reported a task status this version does not recognize. Check the original task before retrying.',
};
export const MCP_BALANCE_LOW_UPGRADE_URL = mcpAccountRecoveryUrl('mcp_balance_low');
export const MCP_PLAN_UPGRADE_URL = mcpAccountRecoveryUrl('mcp_plan_upgrade');

// Service error codes the connector reports, mapped to fixed (translatable) messages.
const requestMessages: Record<string, string> = {
  // A media 401 does not change the account state, so the user has to sign out before signing in again.
  unauthorized: 'Your OpenDesign sign-in is no longer accepted. Sign out, then sign in again.',
  invalid_request: 'OpenDesign rejected this request for the selected model. Choose another model or change the options, then try again.',
  model_unavailable_request: 'This model is no longer available on OpenDesign. Refresh models or choose another model.',
  model_edits_unsupported: 'This model does not support image editing.',
  tier_model_not_entitled: `Your OpenDesign plan does not include this model. Multimodal generation requires Plus or above — choose another model or upgrade at ${MCP_PLAN_UPGRADE_URL}.`,
  tier_request_kind_not_entitled: `Your OpenDesign plan does not include this model. Multimodal generation requires Plus or above — choose another model or upgrade at ${MCP_PLAN_UPGRADE_URL}.`,
  model_access_denied: `Your OpenDesign plan does not include this model. Multimodal generation requires Plus or above — choose another model or upgrade at ${MCP_PLAN_UPGRADE_URL}.`,
  insufficient_balance: `Your OpenDesign balance is too low for this request. Top up or upgrade at ${MCP_BALANCE_LOW_UPGRADE_URL}, then try again.`,
  quota_exceeded: `You have used up your OpenDesign plan quota. Top up or upgrade at ${MCP_BALANCE_LOW_UPGRADE_URL}, then try again.`,
  tier_limit_exceeded: 'OpenDesign media rate or concurrency limit reached. Wait for running tasks to finish, then try again.',
  video_concurrency_limit_exceeded: 'OpenDesign media rate or concurrency limit reached. Wait for running tasks to finish, then try again.',
  provider_concurrency_exceeded: 'The model provider is temporarily at capacity. Wait a moment, then try again.',
  upstream_rate_limited: 'OpenDesign media rate or concurrency limit reached. Wait for running tasks to finish, then try again.',
  rate_limit_exceeded: 'OpenDesign media rate or concurrency limit reached. Wait for running tasks to finish, then try again.',
  provider_error: 'The model provider could not complete this request. Try again later or choose another model.',
  request_state_unknown: 'OpenDesign could not confirm whether this request ran, so it was not resubmitted. Check your OpenDesign history before retrying.',
  media_execution_unknown: 'OpenDesign could not confirm whether this request ran, so it was not resubmitted. Check your OpenDesign history before retrying.',
  audio_outcome_unknown: 'OpenDesign could not confirm whether this request ran, so it was not resubmitted. Check your OpenDesign history before retrying.',
  asset_too_large: OPEN_DESIGN_UPLOAD_LIMIT_REJECTED_MESSAGE,
  unsupported_media_type: 'OpenDesign does not accept this reference image format.',
};
/** Map a confirmed remote account task error code to a user-actionable, translatable message. */
export function accountTerminalTaskMessage(code?: string): string {
  const normalized = code?.trim().toLowerCase();
  switch (normalized) {
    case 'content_policy_violation':
    case 'safety_blocked':
      return jobMessages.taskBlocked;
    case 'server_busy':
    case 'upstream_capacity_unavailable':
    case 'upstream_rate_limited':
    case 'provider_concurrency_exceeded':
    case 'rate_limit_exceeded':
    case 'tier_limit_exceeded':
    case 'video_concurrency_limit_exceeded':
      return jobMessages.taskBusy;
    case 'timeout':
    case 'provider_deadline_exceeded':
    case 'media_link_timeout':
    case 'media_operation_timeout':
    case 'upstream_timeout':
      return jobMessages.taskTimedOut;
    case 'expired':
    case 'image_task_expired':
    case 'video_content_expired':
    case 'video_task_not_found':
    case 'content_expired':
      return jobMessages.taskExpired;
    case 'insufficient_balance':
      return requestMessages.insufficient_balance;
    case 'quota_exceeded':
      return requestMessages.quota_exceeded;
    case 'tier_model_not_entitled':
    case 'tier_request_kind_not_entitled':
    case 'model_access_denied':
      return requestMessages.tier_model_not_entitled;
    case 'invalid_request':
      return requestMessages.invalid_request;
    case 'provider_error':
    case 'upstream_error':
    case 'upstream_request_failed':
      return requestMessages.provider_error;
    case 'audio_outcome_unknown':
    case 'request_state_unknown':
    case 'media_execution_unknown':
      return requestMessages.request_state_unknown;
    default:
      return jobMessages.taskFailed;
  }
}
/** Account media failures from the service or an accepted task (submit validates parameters earlier). Studio translates them by exact text, so each must stay a dictionary key. */
export const accountMediaMessages = [...new Set([...Object.values(requestMessages), ...Object.values(jobMessages)])];
/** Connector request failure. Keeps only the HTTP status and service error code; CLI stderr can contain account data. */
export class AccountRequestError extends Error {
  readonly status?: number;
  readonly code?: string;
  readonly upstreamCode?: string;
  constructor(stderr: string, options?: { cause?: unknown; media?: boolean }) {
    let parsedEnvelope: { status?: number; code?: string } | undefined;
    try {
      const parsed: unknown = JSON.parse(stderr.trim());
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && typeof (parsed as { error?: unknown }).error === 'string') {
        const record = parsed as { status?: unknown; errorCode?: unknown };
        const envelopeStatus = typeof record.status === 'number' && Number.isInteger(record.status) && record.status >= 400 && record.status <= 599
          ? record.status
          : undefined;
        const envelopeCode = typeof record.errorCode === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(record.errorCode)
          ? record.errorCode
          : undefined;
        if (envelopeStatus !== undefined || envelopeCode !== undefined) {
          parsedEnvelope = { status: envelopeStatus, code: envelopeCode };
        }
      }
    } catch {
      // Plain-text Vela stderr falls through to regex parsing below.
    }
    // Generic API errors read `API request failed with status 403: code`; media commands read `<text> (code, HTTP 400)`.
    const api = /API request failed with status (\d{3})(?:: ([A-Za-z0-9_]{1,64})(?=\s|$))?/.exec(stderr);
    // A response without a JSON body has an empty code: `(, HTTP 502)`.
    const media = parsedEnvelope || api ? undefined : [...stderr.matchAll(/\(([^,()]{0,64}), HTTP (\d{3})\)/g)].at(-1);
    const status = parsedEnvelope?.status ?? (api ? Number(api[1]) : media ? Number(media[2]) : undefined);
    const code = parsedEnvelope?.code ?? (api ? api[2] : media && /^[A-Za-z0-9_-]{1,64}$/.test(media[1]) ? media[1] : undefined);
    // Local CLI flag/argument rejections exit without an HTTP status; do not misreport them as connection or sign-in failures.
    const cliInvalid = !status && !code && /(?:^|\n)Error: (?:if any flags in the group |unknown (?:shorthand )?flag:|invalid argument |required flag\(s\) |flag needs an argument:)/.test(stderr);
    const isMediaRequest = options?.media ?? Boolean(media);
    const normalizedCode = code?.toLowerCase();
    super(
      (normalizedCode && Object.hasOwn(requestMessages, normalizedCode) ? requestMessages[normalizedCode] : undefined)
        || (cliInvalid ? requestMessages.invalid_request : status === 401 ? requestMessages.unauthorized : status === 429 && isMediaRequest ? requestMessages.tier_limit_exceeded : status ? jobMessages.service : jobMessages.connection),
      options?.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.status = status; this.code = code; this.upstreamCode = code;
  }
}
class SignInFailure extends Error {
  readonly code: AccountErrorCode;
  readonly connector?: ConnectorUnavailable;
  constructor(code: AccountErrorCode, connector?: ConnectorUnavailable) {
    super(connector ? connectorMessages[connector.problem] : failureMessages[code]); this.code = code; this.connector = connector;
  }
}
/**
 * Classifies an attempt by the furthest point it reached. Credentials that reached disk count as rejected; `authorize`
 * reports `setup_failed` instead when the connector kept them unconfirmed because the service was unreachable.
 */
function failureCode(attempt: AccountAttempt, cancelled: boolean): AccountErrorCode {
  if (attempt.persisted) return 'credentials_rejected';
  const [stage, , errorKind] = attempt.stages.findLast(entry => entry.split(':')[1] === 'failed' && !entry.startsWith('browser_open_result'))?.split(':') ?? [];
  // Exchanging or storing the authorization rejected nothing when the service was unreachable or the credentials could
  // not be written locally: nothing was accepted or persisted, so the attempt is retryable instead of a rejection.
  const unreachable = errorKind === 'network_error' || errorKind === 'credential_persist_error';
  if ((stage === 'token_exchange_result' || stage === 'credential_persist_result') && !unreachable) return 'credentials_rejected';
  if (cancelled || (stage === 'device_authorization_result' && errorKind !== 'network_error')) return 'authorization_expired';
  // Approved in the browser, then stopped before reporting a later stage (for example incomplete issued credentials).
  if (!stage && attempt.stages.includes('device_authorization_result:success')) return 'credentials_rejected';
  return attempt.interruption === 'process_signal' || attempt.exitCode === 130 ? 'interrupted' : 'setup_failed';
}

/** The account media catalogue does not list these audio models yet, though `/api/v1/media/audio/speech` and `/audio/music` accept them. */
const builtinAccountAudioModels: readonly DirectoryModel[] = [
  { id: 'account:byteplus-tts-2', provider: 'account', modelId: 'byteplus-tts-2', label: 'BytePlus Voice', kind: 'audio', enabled: true, source: 'builtin', mode: 'text-to-speech', audioKind: 'speech' },
  { id: 'account:elevenlabs-music-v2', provider: 'account', modelId: 'elevenlabs-music-v2', label: 'ElevenLabs Music', kind: 'audio', enabled: true, source: 'builtin', mode: 'text-to-audio', audioKind: 'music' },
];
const withBuiltinAudio = (models: DirectoryModel[]): DirectoryModel[] => {
  const existing = new Set(models.map(model => model.id));
  return [...models, ...builtinAccountAudioModels.filter(model => !existing.has(model.id)).map(model => ({ ...model }))];
};

/** OpenDesign's versioned CLI owns device authorization and credentials. */

export class FeedbackAccountUnavailable extends Error {}

export class OpenDesignAccount {
  readonly home: string;
  private child?: ChildProcess;
  private connecting = false;
  private signingOut = false;
  private stateWrites: Promise<void> = Promise.resolve();
  private generation = 0;
  private authorizationUrl?: string;
  private userCode?: string;
  private error?: string;
  private errorCode?: AccountErrorCode;
  /** Why the connector could not be prepared, while `errorCode` is `connector_unavailable`. */
  private connectorProblem?: ConnectorProblem;
  private attempt?: AccountAttempt;
  // Retain the last verified plan internally through transient billing failures to detect upgrades on recovery.
  private billing?: { plan: string; balance: string | null; billingInterval?: 'month' | 'year'; keyId?: string; concurrencyLimit?: number; resolution?: { sessionId: string; limits: ImageResolutionLimits } };
  private quota?: { value: NonNullable<AccountSummary['quota']>; keyId?: string };
  private billingRequestId = 0;
  private billingModelRefresh?: Promise<unknown>;
  private mediaCatalogRefresh?: Promise<void>;
  private mediaCatalogFailedUntil = 0;
  private billingUnavailable = false;
  private billingError?: { status: number; code?: string };
  /** Control key the account service rejected; cleared by a successful read or a new sign-in. */
  private rejectedKeyId?: string;
  private cachedModels: DirectoryModel[] = [];
  private cachedIdentity?: string;
  private cachedCatalogRevision?: string;
  private catalogPlan?: string;
  private catalogSyncedKeyId?: string;
  private catalogBindNextBilling = false;
  private modelRequestId = 0;
  private fullModelSyncsInFlight = 0;
  /** In-flight `logout --retry-pending`. The connector rewrites the credentials file, so sign-in and sign-out wait for it. */
  private revoking?: Promise<void>;
  private revocationChecked = false;
  private revocationRetryPending = false;
  /** The connector exited with confirmed credentials and the session and model catalogue are being set up. */
  private syncing = false;
  /** Times since the sign-in click, for the attempt record. */
  private clock?: {
    start: number;
    entryId: string;
    occurredAt: string;
    hookId?: EntitlementHookId;
    studioId?: string;
    modality?: MonetizationModality;
    entryFrom?: ProviderSetupEntry;
    gameId?: string;
    templateId?: string;
    hubId?: string;
    skillId?: string;
    subGate?: string;
    placementId?: string;
    campaignId?: string;
    hostContext?: HostContext;
    prepared?: number;
    link?: number;
    approved?: number;
  };
  private preparing?: Promise<string>;
  /** Attempts already reported; two cancels racing each other must not count one attempt twice. */
  private reported = new WeakSet<AccountAttempt>();
  /** Backoff guard for instant pre-link failures (e.g. broken local setup or security-blocked launches). */
  private consecutiveRapidFailures = 0;
  private retryBlockedUntil = 0;
  private retryAbort?: AbortController;
  /** Stops a connector installation still running when the service shuts down. */
  private closing = new AbortController();
  private runtime?: string;
  readonly directory: string;
  /** Account state shared by every workspace of this user (see account-directory.ts). */
  readonly root: string;
  readonly options: AccountOptions;
  private adoption?: Promise<void>;
  constructor(directory: string, options: AccountOptions = {}) {
    this.directory = directory; this.options = options; this.root = accountDirectory(directory); this.home = path.join(this.root, 'credentials');
  }
  /**
   * Workspaces used to keep their own sign-in. Once per process, a workspace that still holds one hands it to the shared
   * directory when nothing is signed in there and it is newer than the shared directory's last sign-in or sign-out, and
   * drops its copy either way, so neither a sign-out nor an older sign-in of another workspace can bring it back.
   */
  private adopt() {
    return this.adoption ??= (async () => {
      const own = path.join(path.resolve(this.directory), 'account'), legacy = path.join(own, 'credentials', 'config.json');
      const profile = (await readSettings<CredentialsFile>(legacy, {}).catch(() => ({} as CredentialsFile))).profiles?.prod;
      if (!hasCredentials(profile) && !profile?.pendingLogin) return;
      // The same directory spelled differently (case, links, short names) must not be taken for a legacy copy and removed.
      const same = await Promise.all([stat(own, { bigint: true }), stat(this.root, { bigint: true })])
        .then(([a, b]) => a.dev === b.dev && a.ino === b.ino, () => false);
      if (same) return;
      await withProcessLock(path.join(this.root, 'adopt.lock'), async () => {
        // Every sign-in, cancel and sign-out writes the shared session file. A workspace sign-in made after that last
        // change is newer than whatever the shared directory decided; an older one was already superseded or signed out.
        const missing = () => undefined;
        const [session, shared, workspace] = await Promise.all([stat(path.join(this.root, 'session.json')).catch(missing),
          stat(path.join(this.home, 'config.json')).catch(missing), stat(legacy).catch(missing)]);
        if (!workspace) return;
        if (!shared && (!session || workspace.mtimeMs > session.mtimeMs) && hasCredentials(profile)) {
          await this.moveLegacyAccount(own, legacy);
        }
        for (const file of [legacy, path.join(own, 'session.json'), path.join(own, 'models.json')]) await rm(file, { force: true });
      });
    })().catch(error => { (this.options.log ?? console.error)('OpenDesign account could not be moved to the shared directory: ' + (error as Error).message); });
  }
  /**
   * Copies a workspace's legacy account files into temporary paths under the shared directory before renaming them into
   * place, rolling back any committed file on error so the workspace keeps its only copy and no shared marker is left.
   */
  private async moveLegacyAccount(own: string, legacy: string) {
    await mkdir(this.home, { recursive: true, mode: 0o700 });
    const suffix = '.' + randomUUID() + '.tmp';
    const plan = [
      { source: path.join(own, 'session.json'), target: path.join(this.root, 'session.json'), optional: true },
      { source: path.join(own, 'models.json'), target: path.join(this.root, 'models.json'), optional: true },
      { source: legacy, target: path.join(this.home, 'config.json'), optional: false },
    ];
    const staged: Array<{ temp: string; target: string; backup?: string }> = [];
    const committed: Array<{ target: string; backup?: string }> = [];
    try {
      for (const entry of plan) {
        const temp = entry.target + suffix;
        try { await copyFile(entry.source, temp); }
        catch (error) {
          await rm(temp, { force: true }).catch(() => {});
          if (entry.optional && (error as NodeJS.ErrnoException).code === 'ENOENT') continue;
          throw error;
        }
        staged.push({ temp, target: entry.target });
        await chmod(temp, 0o600);
      }
      // The session and catalogue go first, so a reader that finds the credentials also finds their session.
      for (const item of staged) {
        const backup = item.target + '.bak' + suffix;
        const backedUp = await rename(item.target, backup).then(() => true, (error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return false;
          throw error;
        });
        if (backedUp) item.backup = backup;
        try { await rename(item.temp, item.target); }
        catch (error) {
          if (backedUp) await rename(backup, item.target).catch(() => {});
          throw error;
        }
        committed.push({ target: item.target, backup: item.backup });
      }
    } catch (error) {
      for (const item of committed.reverse()) {
        if (item.backup) await rename(item.backup, item.target).catch(() => {});
        else await rm(item.target, { force: true }).catch(() => {});
      }
      for (const item of staged) {
        await rm(item.temp, { force: true }).catch(() => {});
        if (item.backup) await rm(item.backup, { force: true }).catch(() => {});
      }
      throw error;
    }
    for (const item of committed) {
      if (item.backup) await rm(item.backup, { force: true }).catch(() => {});
    }
  }
  private env() {
    // A different application's environment keys must not override this account session.
    const env: NodeJS.ProcessEnv = { ...process.env, AMR_HOME: this.home, OPEN_DESIGN_AMR_PROFILE: 'prod', VELA_PROFILE: 'prod' };
    for (const key of [
      'VELA_RUNTIME_KEY', 'VELA_CONTROL_KEY', 'VELA_LINK_URL', 'VELA_API_URL', 'OD_AMR_ENDPOINT_BINDING',
      'VELA_SOURCE_PRODUCT', 'VELA_OPENMOTION_JOB_ID',
      'OPEN_DESIGN_AMR_ORIGIN', 'OPEN_DESIGN_AMR_ENTRY_ID', 'OPEN_DESIGN_AMR_ENTRY_SOURCE',
      'OPEN_DESIGN_AMR_ENTRY_AT', 'OPEN_DESIGN_AMR_PLACEMENT_ID', 'OPEN_DESIGN_AMR_CAMPAIGN_ID', 'OPEN_DESIGN_AMR_DEVICE_ID',
    ]) delete env[key];
    return env;
  }
  private async credentials() {
    await this.adopt();
    return readSettings<CredentialsFile>(path.join(this.home, 'config.json'), {});
  }
  private async profile(): Promise<Profile | undefined> { return (await this.credentials()).profiles?.prod; }
  /** Retries revocations the connector could not deliver at sign-out; the file is removed once nothing is left to revoke. */
  private retryRevocations() {
    if (this.connecting || this.signingOut) return;
    if (this.revoking) { this.revocationRetryPending = true; return; }
    this.revocationChecked = true;
    this.revocationRetryPending = false;
    const generation = this.generation;
    let pending = true;
    this.revoking = this.run(['logout', '--retry-pending', '--json']).then(async output => {
      pending = JSON.parse(output).revocationPending !== false;
      if (pending || generation !== this.generation || this.connecting || this.signingOut) return;
      const file = await this.credentials(), profile = file.profiles?.prod;
      if (!file.pendingRevocations?.length && !profile?.controlKey && !profile?.runtimeKey && !profile?.pendingLogin) await rm(path.join(this.home, 'config.json'), { force: true });
    }).catch(() => { /* Still queued; retried on the next refresh. */ }).finally(() => {
      this.revoking = undefined;
      if (this.revocationRetryPending && pending && generation === this.generation && !this.connecting && !this.signingOut) {
        this.retryRevocations();
      } else {
        this.revocationRetryPending = false;
      }
    });
  }
  /** Support logs omit identities; only successful telemetry may carry the confirmed account ID. */
  private finish(attempt: AccountAttempt, outcome: SignInRecord['outcome'], errorCode?: AccountErrorCode, amrUserId?: string, connector?: ConnectorUnavailable, cancelSource?: SignInRecord['cancel_source']) {
    if (this.reported.has(attempt)) return;
    this.reported.add(attempt);
    const durationMs = this.clock ? Math.round(performance.now() - this.clock.start) : undefined;
    if (outcome === 'success' || outcome === 'cancelled') {
      this.consecutiveRapidFailures = 0;
      this.retryBlockedUntil = 0;
    } else if (outcome === 'failure') {
      const rapidThresholdMs = this.options.rapidFailureThresholdMs ?? 2000;
      const isRapidPreLinkFailure = durationMs !== undefined
        && durationMs < rapidThresholdMs
        && this.clock?.link === undefined
        && (errorCode === 'setup_failed' || errorCode === 'connector_unavailable' || errorCode === 'interrupted');
      if (isRapidPreLinkFailure) {
        this.consecutiveRapidFailures++;
        if (this.consecutiveRapidFailures >= 2) {
          const baseCooldownMs = Math.max(0, this.options.rapidFailureCooldownMs ?? 3000);
          const cooldownMs = Math.min(30_000, baseCooldownMs * 2 ** (this.consecutiveRapidFailures - 2));
          this.retryBlockedUntil = Date.now() + cooldownMs;
        }
      } else {
        this.consecutiveRapidFailures = 0;
        this.retryBlockedUntil = 0;
      }
    }
    // The connector detail (npm output or start error) stays in the local log for support; telemetry gets only the problem.
    if (errorCode)(this.options.log ?? console.error)('OpenDesign sign-in failed ' + JSON.stringify({ errorCode, ...attempt, ...(connector ? { connectorProblem: connector.problem, connectorDetail: connector.detail } : {}) }));
    if (!this.options.track || !this.clock) return;
    const { start, prepared, link, approved } = this.clock, since = (mark?: number) => mark === undefined ? undefined : Math.round(mark - start);
    const [lastStage, lastResult] = attempt.stages.at(-1)?.split(':') ?? [];
    // Whether the browser opened is its own field; the error kind belongs to the stage that stopped the attempt.
    const failedEntry = (attempt.stages.findLast(entry => entry.split(':')[1] === 'failed' && !entry.startsWith('browser_open_result'))
      ?? attempt.stages.findLast(entry => entry.startsWith('browser_open_result:failed')))?.split(':');
    const [failedStage, , errorKind] = failedEntry ?? [];
    const browser = attempt.stages.find(entry => entry.startsWith('browser_open_result:'))?.split(':')[1];
    const product = currentProductId();
    const record = { attempt_id: attempt.id, outcome, error_code: errorCode, diagnostics_version: 1, ...(attempt.createRetries ? { create_retry_count: attempt.createRetries } : {}), ...(attempt.pollRetries ? { poll_retry_count: attempt.pollRetries } : {}), cancel_source: cancelSource, interruption: attempt.interruption, failed_stage: failedStage, connector_cause: connector?.causeCode, http_status: attempt.httpStatus, network_reason: attempt.networkReason, connector_problem: connector?.problem, connector_version: connectorVersion, resumed: Boolean(attempt.resumed),
      source_product: product, source_detail: this.clock.hookId ?? `${product}_editor_login`,
      ...(this.clock.hookId ? { hook_id: this.clock.hookId } : {}),
      entry_id: this.clock.entryId, entry_occurred_at: this.clock.occurredAt,
      ...(this.clock.entryFrom ? { entry_from: this.clock.entryFrom } : {}),
      ...(this.clock.studioId && validField('studio_slug', this.clock.studioId) ? { studio_id: this.clock.studioId } : {}),
      ...(this.clock.modality ? { modality: this.clock.modality } : {}),
      ...(outcome === 'success' && validField('code', amrUserId) ? { amr_user_id: amrUserId } : {}),
      last_stage: lastStage, last_result: lastResult, browser_opened: browser === undefined ? undefined : browser === 'success', receipt: attempt.receipt,
      error_kind: errorKind === undefined ? undefined : (accountErrorKinds as readonly string[]).includes(errorKind) ? errorKind : 'unknown',
      exit_code: typeof attempt.exitCode === 'number' && attempt.exitCode >= 0 ? attempt.exitCode : undefined,
      duration_ms: since(performance.now()), prepare_ms: since(prepared), link_ms: since(link), approved_ms: since(approved) };
    try { this.options.track(Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined)) as SignInRecord, this.clock.hostContext); }
    catch { /* Telemetry never affects sign-in. */ }
  }
  private commit(generation: number, task: () => Promise<void>) {
    this.stateWrites = this.stateWrites.catch(() => {}).then(async () => { if (generation === this.generation) await task(); });
    return this.stateWrites;
  }
  private explicitBinary() { return this.options.binary || runtimeEnv.raw('accountCli'); }
  private async resolveRuntime(install = false) {
    if (this.explicitBinary()) return this.explicitBinary()!;
    // A sign-in retry must rediscover a connector replaced since startup.
    if (!install && this.runtime) return this.runtime;
    // Prefer the locked connector installed with the application's dependencies before falling back to a runtime install.
    try { return this.runtime = await verifyConnector(import.meta.url); } catch { /* Try an installed CLI. */ }
    try { const { stdout } = await execute('vela', ['--version'], { timeout: 5000, windowsHide: true }); if (stdout.trim() === connectorVersion) return this.runtime = 'vela'; } catch { /* Try the private managed installation. */ }
    const root = connectorRuntime(this.directory);
    if (!install) return this.runtime = await verifyConnector(path.join(root, 'package.json')).catch(() => { throw new Error('Connect your OpenDesign account to prepare the account service.'); });
    return this.runtime = await installConnector(root, { signal: this.closing.signal });
  }
  /** Locates or installs the connector. Background preparation and sign-in share one installation. */
  private prepare() {
    return this.preparing ??= this.resolveRuntime(true).finally(() => { this.preparing = undefined; });
  }
  /** Prepares the connector after startup so the first sign-in does not wait for it. A failure stays silent; sign-in tries again. */
  prefetch() { void this.prepare().catch(() => {}); }
  private async executeConnector(
    args: string[],
    envOverrides: Record<string, string> | undefined,
    timeoutMs: number,
    maxBuffer: number,
    signal?: AbortSignal,
    expectedIdentity?: string,
  ) {
    // A workspace can be signed in through the shared account before its own connector is prepared.
    try {
      const binary = await this.resolveRuntime().catch(() => this.prepare());
      const profile = expectedIdentity ? await this.approvedPublishProfile(expectedIdentity) : undefined;
      const approvedEnv = profile ? {
        VELA_CONTROL_KEY: profile.controlKey!,
        VELA_RUNTIME_KEY: profile.runtimeKey!,
        ...(profile.apiUrl ? { VELA_API_URL: profile.apiUrl } : {}),
      } : {};
      const { stdout } = await execute(binary, args, {
        env: { ...this.env(), ...envOverrides, ...approvedEnv },
        timeout: timeoutMs,
        signal,
        maxBuffer,
        windowsHide: true,
      });
      return stdout;
    } catch (error) {
      if ((error as { code?: string })?.code === 'PUBLISH_ACCOUNT_CHANGED') throw error;
      const mediaCommand = args[0] === 'image' || args[0] === 'video' || args[0] === 'audio' || args[0] === 'media';
      throw new AccountRequestError(String((error as { stderr?: unknown }).stderr ?? ''), { cause: error, media: mediaCommand });
    }
  }
  async run(args: string[], signal?: AbortSignal, envOverrides?: Record<string, string>) {
    if (this.options.run) return this.options.run(args, signal, envOverrides);
    return this.executeConnector(args, envOverrides, 120_000, 2 * 1024 * 1024, signal);
  }
  async runInWorkspace(workspaceId: string, args: string[], signal?: AbortSignal) {
    const trimmedWorkspaceId = workspaceId.trim();
    if (!trimmedWorkspaceId) throw new Error('OpenDesign workspace ID is required');
    if (this.options.runInWorkspace) return this.options.runInWorkspace(trimmedWorkspaceId, args, signal);
    return this.executeConnector(
      args,
      { VELA_INVOCATION_SOURCE: 'open-design', VELA_WORKSPACE_ID: trimmedWorkspaceId },
      180_000,
      16 * 1024 * 1024,
      signal,
    );
  }
  private async fetchWorkspaceRecords(profile: Profile, signal?: AbortSignal, timeoutMs = 15_000): Promise<Record<string, unknown>[]> {
    const apiBase = (profile.apiUrl?.trim() || productionApi).replace(/\/$/, '');
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    const fetcher = this.options.fetcher ?? fetch;
    let response: Response;
    try {
      response = await fetcher(`${apiBase}/api/v1/workspaces`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${profile.controlKey}`, Accept: 'application/json' },
        redirect: 'error',
        signal: combinedSignal,
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new AccountRequestError('');
    }
    const payload = await response.json().catch(() => null) as {
      workspaces?: unknown[];
      items?: unknown[];
      error?: unknown;
    } | unknown[] | null;
    if (!response.ok) {
      if (response.status === 401) {
        this.rejectedKeyId = profile.controlKeyId;
      }
      const errField = !Array.isArray(payload) ? payload?.error : undefined;
      const code = typeof errField === 'string' && /^[a-z0-9_]{1,64}$/.test(errField) ? `: ${errField}` : '';
      throw new AccountRequestError(`API request failed with status ${response.status}${code}`);
    }
    const items = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.workspaces)
        ? payload.workspaces
        : Array.isArray(payload?.items)
          ? payload.items
          : [];
    return items.filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'));
  }
  async workspacePrincipal(signal?: AbortSignal): Promise<OpenDesignWorkspacePrincipal | null> {
    if (this.options.workspacePrincipal) return this.options.workspacePrincipal(signal);
    const profile = await this.profile();
    if (!signedInProfile(profile)) return null;
    const items = await this.fetchWorkspaceRecords(profile!, signal, 12_000);
    const active: Array<OpenDesignWorkspacePrincipal & { isDefault?: boolean }> = [];
    for (const raw of items) {
      const workspaceId = typeof raw.workspaceId === 'string' ? raw.workspaceId.trim() : '';
      const workspaceName = typeof raw.workspaceName === 'string' ? raw.workspaceName.trim() : '';
      const workspaceMemberId = typeof raw.workspaceMemberId === 'string' ? raw.workspaceMemberId.trim() : '';
      const workspaceType = raw.workspaceType === 'personal' || raw.workspaceType === 'team' ? raw.workspaceType : null;
      if (!workspaceId || !workspaceName || !workspaceMemberId || !workspaceType) continue;
      if (raw.memberStatus !== 'active' || raw.lifecycleState !== 'active') continue;
      active.push({
        workspaceId,
        workspaceName,
        workspaceMemberId,
        workspaceType,
        ...(raw.isDefault === true ? { isDefault: true } : {}),
      });
    }
    const chosen = active.find(item => item.workspaceType === 'personal')
      ?? active.find(item => item.isDefault === true)
      ?? active[0];
    return chosen
      ? {
          workspaceId: chosen.workspaceId,
          workspaceName: chosen.workspaceName,
          workspaceMemberId: chosen.workspaceMemberId,
          workspaceType: chosen.workspaceType,
        }
      : null;
  }
  async runWithEnv(
    args: string[],
    extraEnv: Record<string, string> = {},
    options: { signal?: AbortSignal; timeoutMs?: number; maxBuffer?: number; expectedIdentity?: string } = {},
  ): Promise<string> {
    if (this.options.run) {
      if (options.expectedIdentity) await this.approvedPublishProfile(options.expectedIdentity);
      return this.options.run(args, options.signal);
    }
    return this.executeConnector(
      args,
      Object.keys(extraEnv).length ? extraEnv : undefined,
      options.timeoutMs ?? 120_000,
      options.maxBuffer ?? 16 * 1024 * 1024,
      options.signal,
      options.expectedIdentity,
    );
  }
  async isSignedIn(): Promise<boolean> {
    return signedInProfile(await this.profile());
  }
  async listWorkspaces(signal?: AbortSignal, expectedIdentity?: string): Promise<OpenDesignWorkspaceInfo[]> {
    const profile = expectedIdentity ? await this.approvedPublishProfile(expectedIdentity) : await this.profile();
    if (!signedInProfile(profile) || !profile?.controlKey) {
      throw new Error('OPENDESIGN_SIGN_IN_REQUIRED: Sign in to OpenDesign in Settings -> Account before deploying to the web.');
    }
    const items = await this.fetchWorkspaceRecords(profile, signal, 15_000);
    return items
      .filter(item => typeof item.workspaceId === 'string' && item.memberStatus !== 'removed' && item.lifecycleState !== 'deleted')
      .map(item => ({
        workspaceId: String(item.workspaceId),
        workspaceName: typeof item.workspaceName === 'string' ? item.workspaceName : 'Personal',
        workspaceType: item.workspaceType === 'team' ? 'team' : 'personal',
        workspaceMemberId: typeof item.workspaceMemberId === 'string' ? item.workspaceMemberId : String(profile.user?.id || ''),
        role: typeof item.role === 'string' ? item.role : 'owner',
        isDefault: Boolean(item.isDefault),
        memberStatus: typeof item.memberStatus === 'string' ? item.memberStatus : 'active',
        lifecycleState: typeof item.lifecycleState === 'string' ? item.lifecycleState : 'active',
      }));
  }
  async summary(refresh = false): Promise<AccountSummary> {
    const generation = this.generation;
    const file = await this.credentials(), profile = file.profiles?.prod;
    // Undelivered revocations are retried once after startup and on every refresh.
    if (file.pendingRevocations?.length && (refresh || !this.revocationChecked)) this.retryRevocations();
    const sessionId = signedInProfile(profile) ? await this.identity() : undefined;
    const signedIn = Boolean(sessionId);
    if (refresh && signedIn && !this.connecting) {
      await this.readBilling(generation, profile!, sessionId!);
      await this.billingModelRefresh;
      if (sessionId !== await this.identity()) return this.summary();
    }
    if (generation !== this.generation) return this.summary();
    const rejected = signedIn && this.rejectedKeyId === profile!.controlKeyId;
    if (this.billing?.resolution && (this.billing.resolution.sessionId !== sessionId
      || this.billing.keyId !== profile?.controlKeyId || rejected || this.billingUnavailable)) {
      delete this.billing.resolution;
    }
    const limits = signedIn && !this.connecting ? this.billing?.resolution?.limits : undefined;
    const browser = this.attempt?.stages.find(entry => entry.startsWith('browser_open_result:'))?.split(':')[1];
    const syncing = this.syncing || this.attempt?.stages.includes('device_authorization_result:success');
    return { state: this.connecting ? 'authorizing' : rejected ? 'reauth-required' : signedIn ? 'signed-in' : 'signed-out',
      ...(signedIn ? { user: { name: profile?.user?.name, email: profile?.user?.email }, ...(rejected || this.billingUnavailable || this.billing?.keyId !== profile!.controlKeyId ? {} : { plan: this.billing!.plan, balance: this.billing!.balance, ...(this.billing!.billingInterval ? { billingInterval: this.billing!.billingInterval } : {}) }), billingUnavailable: this.billingUnavailable, ...(this.billingError ? { billingError: { ...this.billingError } } : {}) } : {}),
      ...(limits ? { imageResolutionLimits: structuredClone(limits) } : {}),
      ...(signedIn && !rejected && this.quota?.keyId === profile!.controlKeyId ? { quota: { ...this.quota!.value } } : {}),
      ...(this.connecting ? { signInEntryId: this.clock?.entryId, ...(syncing ? { syncing: true } : { authorizationUrl: this.authorizationUrl, userCode: this.userCode }), ...(browser ? { browserOpened: browser === 'success' } : {}) } : {}),
      ...(this.attempt ? { attempt: { ...this.attempt, stages: [...this.attempt.stages] } } : {}),
      error: this.error, errorCode: this.errorCode, consoleUrl,
      // An explicit connector path is used as is, so installing into the private directory would not help it.
      ...(!this.connecting && this.errorCode === 'connector_unavailable' && !this.explicitBinary() ? { connectorInstall: { command: manualInstallCommand(connectorRuntime(this.directory)) } } : {}) };
  }
  /** Server-reported concurrency limit when present on billing summary (forward-compatible dynamic scheduling). */
  concurrencyLimit(): number | undefined {
    return this.billing?.concurrencyLimit;
  }
  /** Last known normalized subscription plan tier (e.g. 'free', 'go', 'plus', 'pro', 'max'), if available. */
  knownPlan(): string | undefined {
    const plan = this.billing?.plan?.trim().toLowerCase();
    return plan || undefined;
  }
  private async billingSummary(profile: Profile) {
    // Other connector environments retain their own endpoint and credential handling.
    if (profile.apiUrl?.replace(/\/$/, '') !== productionApi) {
      return JSON.parse(await this.run(['billing', 'summary', '--format', 'json']));
    }
    const response = await (this.options.fetcher ?? fetch)(productionApi + '/api/v1/billing/summary', {
      headers: { Authorization: 'Bearer ' + profile.controlKey, Accept: 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(15_000),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const code = typeof data?.error === 'string' && /^[a-z0-9_]{1,64}$/.test(data.error) ? ': ' + data.error : '';
      throw new AccountRequestError('API request failed with status ' + response.status + code);
    }
    if (!data || !Object.hasOwn(data, 'membershipTier') ||
        (data.membershipTier !== null && typeof data.membershipTier !== 'string') ||
        (typeof data.balanceUsd !== 'string' && typeof data.totalAvailableCreditsUsd !== 'string')) {
      throw new Error('Invalid billing summary');
    }
    return data;
  }
  private async billingQuota(profile: Profile): Promise<AccountSummary['quota']> {
    if (profile.apiUrl?.replace(/\/$/, '') !== productionApi) return;
    try {
      const fetcher = this.options.fetcher ?? fetch;
      const init = { headers: { Authorization: 'Bearer ' + profile.controlKey, Accept: 'application/json' }, redirect: 'error' as const, signal: AbortSignal.timeout(15_000) };
      const response = await fetcher(productionApi + '/api/v1/workspaces', init);
      if (!response.ok) return;
      const data: unknown = await response.json();
      if (!isRecord(data) || !Array.isArray(data.items)) return;
      const workspaces = data.items.filter(isRecord);
      const workspace = workspaces.find(item => item.isDefault === true)
        ?? workspaces.find(item => item.workspaceType === 'personal' && item.role === 'owner');
      if (typeof workspace?.workspaceId !== 'string' || !workspace.workspaceId) return;
      const id = encodeURIComponent(workspace.workspaceId);
      const snapshot = await fetcher(`${productionApi}/api/v1/workspaces/${id}/billing/snapshot?workspaceId=${id}`, init);
      if (!snapshot.ok) return;
      return designPlanQuota(await snapshot.json(), workspace.workspaceId);
    } catch {
      // Quota is advisory: never change billing availability or account authentication on failure.
      return;
    }
  }
  private async readBilling(generation: number, profile: Profile, sessionId: string) {
    if (generation !== this.generation) return;
    const requestId = ++this.billingRequestId;
    const isCurrent = () => generation === this.generation && requestId === this.billingRequestId;
    // Consume the one-shot login catalog binding upfront so a failed post-login billing read
    // cannot leave it dangling and later bind a different plan to the sign-in catalog.
    const bindLoginCatalog = this.catalogBindNextBilling;
    this.catalogBindNextBilling = false;
    const quota = this.billingQuota(profile);
    try {
      const data = await this.billingSummary(profile);
      if (!isCurrent()) return;
      const { limits, ...billing } = parseAccountBilling(data);
      // A plan read for another key (another workspace signed in again) is not an upgrade of this one.
      const previous = this.billing?.keyId === profile.controlKeyId ? this.billing?.plan : undefined;
      const prevNorm = previous?.trim().toLowerCase();
      const nextNorm = billing.plan.trim().toLowerCase();
      let session = await this.sessionRecord();
      if (!isCurrent()) return;
      this.billing = {
        ...billing, keyId: profile.controlKeyId,
        ...(limits && session.id === sessionId ? { resolution: { sessionId, limits } } : {}),
      };
      this.billingUnavailable = false; this.billingError = undefined; this.rejectedKeyId = undefined;
      if (session.id) {
        const sid = session.id;
        const bindSnapshot = bindLoginCatalog
          && this.catalogSyncedKeyId === profile.controlKeyId
          && this.catalogPlan === undefined
          && session.catalogPlan === undefined
          && session.catalogRevision === this.cachedCatalogRevision;
        if (bindSnapshot || session.confirmedPlan !== nextNorm) {
          const expectedRevision = session.catalogRevision;
          await this.commit(generation, async () => {
            const latest = await this.sessionRecord();
            if (latest.id !== sid) return;
            const canBind = bindSnapshot && latest.catalogRevision === expectedRevision && latest.catalogPlan === undefined;
            if (canBind) {
              const snap = await this.catalogSnapshot();
              if (snap.id === sid && snap.catalogRevision === expectedRevision && Array.isArray(snap.models)) {
                await writeSettings(path.join(this.root, 'catalog-snapshot.json'), { ...snap, catalogPlan: nextNorm });
              }
              this.catalogPlan = nextNorm;
            }
            const nextCatalogPlan = canBind ? nextNorm : latest.catalogPlan;
            await writeSettings(path.join(this.root, 'session.json'), {
              id: sid,
              ...(nextCatalogPlan ? { catalogPlan: nextCatalogPlan } : {}),
              confirmedPlan: nextNorm,
              ...(latest.catalogRevision ? { catalogRevision: latest.catalogRevision } : {}),
            });
          });
          if (!isCurrent()) return;
          session = await this.sessionRecord();
          if (!isCurrent()) return;
        }
      }
      const snapshot = await this.catalogSnapshot();
      if (!isCurrent()) return;
      const catalogPlan = snapshot.id && snapshot.id === session.id ? snapshot.catalogPlan : session.catalogPlan;
      const catalogMismatch = catalogPlan !== nextNorm;
      let shouldRefreshCatalog = false;
      if (catalogMismatch && await this.mediaAccess()) {
        const hasCatalog = this.cachedModels.length > 0
          || (snapshot.id !== undefined && snapshot.id === session.id)
          || session.catalogPlan !== undefined
          || session.catalogRevision !== undefined
          || await stat(path.join(this.root, 'models.json')).then(info => info.isFile(), () => false);
        const planUpgraded = prevNorm !== undefined
          && prevNorm !== nextNorm
          && (planMediaEntitlement(prevNorm) === 'not-included' || planMediaEntitlement(nextNorm) === 'included');
        shouldRefreshCatalog = hasCatalog || planUpgraded;
      }
      if (!isCurrent()) return;
      if (shouldRefreshCatalog) {
        const sync = this.models(true).catch(() => {}).finally(() => {
          if (this.billingModelRefresh === sync) this.billingModelRefresh = undefined;
        });
        this.billingModelRefresh = sync;
      } else if (
        session.id
        && await this.mediaAccess()
        && (this.isMediaCatalogSchemaStale(snapshot, session.id) || this.isMediaCatalogTtlStale(snapshot, session.id))
      ) {
        const sync = this.refreshMediaCatalog(session.id).catch(() => {}).finally(() => {
          if (this.billingModelRefresh === sync) this.billingModelRefresh = undefined;
        });
        this.billingModelRefresh = sync;
      }
    } catch (error) {
      if (!isCurrent()) return;
      const { status, code } = error instanceof AccountRequestError ? error : {};
      // 401 means the control key itself is no longer accepted. Other 4xx responses come after authentication, so they
      // clear that judgement; timeouts, rate limits, 5xx and failures without a response leave it unchanged.
      if (status === 401) this.rejectedKeyId = profile.controlKeyId;
      else if (status && status < 500 && status !== 408 && status !== 429) this.rejectedKeyId = undefined;
      if (this.billing) delete this.billing.resolution;
      this.billingUnavailable = status !== 401;
      this.billingError = status ? { status, ...(code ? { code } : {}) } : undefined;
    } finally {
      const value = await quota;
      if (isCurrent()) this.quota = value ? { value, keyId: profile.controlKeyId } : undefined;
    }
  }
  async login(attribution?: AccountAttribution) {
    const current = await this.summary();
    if (this.signingOut) throw new Error('Wait for sign-out to finish before connecting an account');
    if (this.connecting || current.state === 'signed-in') return this.summary();
    if (this.retryBlockedUntil > Date.now()) {
      this.error = rapidRetryBackoffMessage;
      return this.summary();
    }
    this.connecting = true; this.error = undefined; this.errorCode = undefined; this.connectorProblem = undefined; this.cachedModels = []; this.cachedIdentity = undefined; this.cachedCatalogRevision = undefined; this.catalogPlan = undefined; this.catalogSyncedKeyId = undefined; this.catalogBindNextBilling = false;
    this.billing = undefined; this.quota = undefined; this.billingModelRefresh = undefined; this.mediaCatalogRefresh = undefined; this.mediaCatalogFailedUntil = 0; this.billingUnavailable = false; this.billingError = undefined; this.rejectedKeyId = undefined;
    this.authorizationUrl = undefined; this.userCode = undefined; this.syncing = false;
    const generation = ++this.generation;
    this.attempt = { id: randomUUID(), stages: [], persisted: false };
    const entryFrom = validEntryFrom(attribution?.entryFrom);
    const derivedStudioId = entryFrom === 'agent_game_publish_signed_out'
      ? 'game'
      : entryFrom === 'agent_design_deploy_signed_out'
        ? 'design'
        : undefined;
    this.clock = {
      start: performance.now(),
      entryId: validEntryId(attribution?.entryId) ?? randomUUID(),
      occurredAt: new Date().toISOString(),
      hookId: validHookId(attribution?.hookId),
      studioId: validStudioId(attribution?.studioId) ?? derivedStudioId,
      modality: validModality(attribution?.modality),
      entryFrom,
      gameId: validEntityId(attribution?.gameId),
      templateId: validEntityId(attribution?.templateId),
      hubId: validEntityId(attribution?.hubId),
      skillId: validEntityId(attribution?.skillId),
      subGate: validEntityId(attribution?.subGate),
      placementId: validPlacementId(attribution?.placementId),
      campaignId: validEntityId(attribution?.campaignId),
      hostContext: validHostContext(attribution?.hostContext) ? attribution.hostContext : undefined,
    };
    void this.authorize(generation).catch(error => {
      if (this.generation !== generation) return;
      this.connecting = false; this.syncing = false; this.child = undefined; this.authorizationUrl = undefined; this.userCode = undefined;
      this.errorCode = error instanceof SignInFailure ? error.code : failureCode(this.attempt!, false);
      this.connectorProblem = error instanceof SignInFailure ? error.connector?.problem : undefined;
      // The message offers the manual command only when the summary shows one.
      this.error = !this.connectorProblem
        ? (this.errorCode === 'setup_failed' && this.attempt?.networkReason === 'timeout' && this.attempt?.httpStatus === undefined
          ? networkTimeoutMessage
          : failureMessages[this.errorCode])
        : this.explicitBinary() ? explicitConnectorMessage : (error instanceof SignInFailure && error.connector?.advice) || connectorMessages[this.connectorProblem];
      this.finish(this.attempt!, 'failure', this.errorCode, undefined, error instanceof SignInFailure ? error.connector : undefined);
    });
    return this.summary();
  }
  private async authorize(generation: number) {
    await mkdir(this.home, { recursive: true, mode: 0o700 });
    if (generation !== this.generation) return;
    await this.commit(generation, async () => {
      await writeSettings(path.join(this.root, 'session.json'), {});
      await writeSettings(path.join(this.root, 'models.json'), []);
      await writeSettings(path.join(this.root, 'catalog-snapshot.json'), {});
    });
    const binary = await this.prepare().catch(error => {
      throw new SignInFailure('connector_unavailable', error instanceof ConnectorUnavailable ? error : new ConnectorUnavailable('start_failed', error));
    });
    if (generation !== this.generation) return;
    this.clock!.prepared = performance.now();
    await this.revoking;
    if (generation !== this.generation) return;
    let attempt = this.attempt!;
    let ipv4Proxy: Ipv4ConnectProxy | undefined;
    try {
      let result = await this.connect(binary, generation, attempt);
      if (generation !== this.generation) return;
      const finishDeclined = () => {
        this.finish(attempt, 'cancelled', undefined, undefined, undefined, 'browser');
        this.connecting = false; this.syncing = false; this.authorizationUrl = undefined; this.userCode = undefined;
      };
      if (result.cancelled) return finishDeclined();
      // Retry transient pre-link network or gateway failures with bounded backoff. Keep the
      // user's attempt ID and never reopen a browser or replay an interrupted authorization.
      // When direct connection fails with a network error (no HTTP status) and no explicit
      // HTTPS_PROXY is configured, fall back to a loopback IPv4 CONNECT tunnel on retry.
      const maxCreateRetries = Math.max(0, this.options.createRetryLimit ?? 2);
      const hasExplicitProxy = Boolean((process.env.HTTPS_PROXY ?? process.env.https_proxy ?? '').trim());
      for (let retry = 0; retry < maxCreateRetries; retry++) {
        const retryableCreate = result.exitCode === 1 && !attempt.resumed && !attempt.persisted && this.clock?.link === undefined
          && attempt.stages.every(stage => /^(attempt_started|device_auth_create_result):/.test(stage))
          && attempt.stages.includes('device_auth_create_result:failed:network_error')
          && (attempt.httpStatus === undefined || [408, 429, 502, 503, 504].includes(attempt.httpStatus));
        if (!retryableCreate) break;
        const backoffMs = Math.max(0, this.options.createRetryDelayMs ?? 1000) * (retry + 1);
        if (backoffMs > 0) {
          const retryAbort = new AbortController();
          this.retryAbort = retryAbort;
          try { await delay(backoffMs, undefined, { signal: AbortSignal.any([this.closing.signal, retryAbort.signal]) }); }
          catch { return; }
          finally { if (this.retryAbort === retryAbort) this.retryAbort = undefined; }
          if (generation !== this.generation) return;
        }
        if (!ipv4Proxy && attempt.httpStatus === undefined && this.options.ipv4ProxyFallback !== false && !hasExplicitProxy) {
          ipv4Proxy = await startIpv4ConnectProxy().catch(() => undefined);
          if (generation !== this.generation) return;
        }
        attempt.createRetries = retry + 1;
        attempt.stages = [];
        delete attempt.httpStatus;
        delete attempt.networkReason;
        delete attempt.interruption;
        const proxyEnv = ipv4Proxy ? { HTTPS_PROXY: ipv4Proxy.url, https_proxy: ipv4Proxy.url } : undefined;
        result = await this.connect(binary, generation, attempt, proxyEnv);
        if (generation !== this.generation) return;
        if (result.cancelled) return finishDeclined();
      }
      const rolledBack = result.exitCode !== 0 && attempt.resumed && !(await this.profile())?.pendingLogin;
      if (generation !== this.generation) return;
      if (rolledBack) {
        // The service no longer accepts the interrupted attempt and the connector rolled it back: authorize again.
        this.finish(attempt, 'replaced', failureCode(attempt, result.cancelled));
        attempt = this.attempt = { id: randomUUID(), stages: [], persisted: false };
        result = await this.connect(binary, generation, attempt);
        if (generation !== this.generation) return;
        if (result.cancelled) return finishDeclined();
      }
      // The connector keeps saved credentials unconfirmed only when the service could not be reached (5xx, 408, 429,
      // network). The next sign-in confirms them, so this is reported as a connection failure, not a rejection.
      if (result.exitCode !== 0) throw new SignInFailure((await this.profile())?.pendingLogin ? 'setup_failed' : failureCode(attempt, result.cancelled));
    } finally {
      await ipv4Proxy?.close().catch(() => {});
    }
    const profile = await this.profile();
    if (!signedInProfile(profile)) throw new SignInFailure('credentials_rejected');
    if (generation !== this.generation) return;
    this.syncing = true;
    await this.commit(generation, () => writeSettings(path.join(this.root, 'session.json'), { id: randomUUID() }));
    if (generation !== this.generation) return;
    let syncedAtLogin = false;
    await this.models(true).then(() => { syncedAtLogin = true; }, () => { this.error = 'Signed in, but the model catalogue could not be synced. Retry in Model providers.'; });
    if (generation !== this.generation) return;
    if (syncedAtLogin && this.catalogSyncedKeyId && this.catalogPlan === undefined) this.catalogBindNextBilling = true;
    this.connecting = false; this.syncing = false;
    this.finish(attempt, 'success', undefined, profile?.user?.id);
    await this.summary(true);
  }
  /** Reads persisted credentials with brief backoff to survive Windows rename/AV sharing races. */
  private async readPersistedProfileWithRetry(generation: number): Promise<Profile | undefined> {
    const delays = this.options.profileReadRetryDelaysMs ?? DEFAULT_PROFILE_READ_RETRY_DELAYS_MS;
    let profile: Profile | undefined;
    for (let attemptIndex = 0; attemptIndex <= delays.length; attemptIndex++) {
      if (generation !== this.generation) return undefined;
      try {
        profile = await this.profile();
        if (hasCredentials(profile)) return profile;
      } catch {
        // Retry transient filesystem read errors (e.g. Windows EBUSY/EPERM after atomic rename).
      }
      const waitMs = delays[attemptIndex];
      if (waitMs === undefined) break;
      if (waitMs > 0) {
        try { await delay(waitMs, undefined, { signal: this.closing.signal }); }
        catch { return undefined; }
      }
    }
    return profile;
  }
  /** Runs `vela login` once. Saved but unconfirmed credentials make the connector confirm them again, without an activation link. */
  private async connect(binary: string, generation: number, attempt: AccountAttempt, extraEnv?: Record<string, string>) {
    const resumed = Boolean((await this.profile())?.pendingLogin);
    // A cancel during the read above must not leave a connector running.
    if (generation !== this.generation) return { exitCode: null, cancelled: true };
    if (resumed) attempt.resumed = true;
    const clock = this.clock!;
    clock.link = clock.approved = undefined;
    const product = currentProductId();
    const env = {
      ...this.env(),
      ...extraEnv,
      OPEN_DESIGN_AMR_AUTH_STAGE_FORMAT: 'jsonl-v1',
      OPEN_DESIGN_AMR_AUTH_ATTEMPT_ID: attempt.id,
      OPEN_DESIGN_AMR_ORIGIN: product,
      OPEN_DESIGN_AMR_ENTRY_ID: attributedEntryId(clock.entryId),
      OPEN_DESIGN_AMR_ENTRY_SOURCE: clock.hookId ?? `${product}_editor_login`,
      OPEN_DESIGN_AMR_ENTRY_AT: clock.occurredAt,
      OPEN_DESIGN_AMR_PLACEMENT_ID:
        clock.placementId ??
        buildPlacementId(
          'gui',
          'studio',
          clock.studioId ?? 'unknown',
          clock.modality ?? 'all',
          toPlacementContext({
            gameId: clock.gameId,
            templateId: clock.templateId,
            hubId: clock.hubId,
            skillId: clock.skillId,
            subGate: clock.subGate,
          }),
        ),
      ...(clock.campaignId ? { OPEN_DESIGN_AMR_CAMPAIGN_ID: clock.campaignId } : {}),
    };
    // Isolate the Windows connector from console popups and parent Ctrl-C/console-close broadcasts (exit 130).
    const child = (this.options.spawn ?? spawn)(binary, ['login', '--completion-receipt=stdin-v1'], { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.child = child;
    let output = '', partial = '', protocol = false, cancelled = false;
    const record = (line: string) => {
      if (line.startsWith(stagePrefix)) {
        try {
          const entry = JSON.parse(line.slice(stagePrefix.length));
          if (entry.auth_attempt_id !== attempt.id || !stageNames.includes(entry.stage) || !['started', 'success', 'failed'].includes(entry.result) || attempt.stages.length >= 20) return;
          if (entry.stage === 'device_authorization_result' && Number.isSafeInteger(entry.poll_retry_count) && entry.poll_retry_count > 0) {
            attempt.pollRetries = entry.poll_retry_count;
          }
          attempt.stages.push([entry.stage, entry.result, ...(typeof entry.error_kind === 'string' && /^[a-z_]{1,40}$/.test(entry.error_kind) ? [entry.error_kind] : [])].join(':'));
          if (entry.stage === 'activation_ready' && entry.result === 'success') clock.link = performance.now();
          if (entry.stage === 'device_authorization_result' && entry.result === 'success') clock.approved = performance.now();
        } catch { /* Malformed diagnostics never decide the session. */ }
      } else if (line === completionPrefix + 'stdin-v1') protocol = true;
      else if (line === completionPrefix + 'cancelled') cancelled = true;
      else if (line === completionPrefix + 'credentials_persisted' && protocol && !attempt.persisted) {
        attempt.persisted = true;
        void this.readPersistedProfileWithRetry(generation).then(async profile => {
          if (generation !== this.generation) return;
          if (process.platform !== 'win32') {
            await chmod(path.join(this.home, 'config.json'), 0o600).catch(() => {});
          }
          attempt.receipt = hasCredentials(profile) ? 'accepted' : 'rejected';
          child.stdin?.write(`credentials_${attempt.receipt}\n`);
        }).catch(() => child.kill());
      }
    };
    const capture = (chunk: Buffer) => {
      if (generation !== this.generation) return;
      const text = chunk.toString();
      output = (output + text).slice(-32_768);
      const lines = (partial + text).split(/\r?\n/);
      partial = lines.pop()!.slice(-8192);
      for (const line of lines) record(line);
      const match = /Open this URL to continue:\s*\r?\n\s*(\S+)/i.exec(output);
      if (match) {
        try { const url = new URL(match[1]); if (url.protocol === 'https:' && !url.username && !url.password && (url.hostname === 'open-design.ai' || url.hostname.endsWith('.open-design.ai'))) this.authorizationUrl = url.href; } catch { /* Do not expose malformed or untrusted activation links. */ }
      }
      this.userCode = /^[^\S\r\n]*Code:\s*([A-Z0-9-]{3,40})/im.exec(output)?.[1];
    };
    child.stdout?.on('data', capture);
    // A receipt written while the connector exits fails with EPIPE; the exit itself decides the attempt.
    child.stdin?.on('error', () => {});
    // CLI stderr is private: it can include account details and request bodies.
    let stderrTail = '';
    child.stderr?.on('data', chunk => {
      stderrTail = (stderrTail + chunk.toString()).slice(-4096);
    });
    attempt.exitCode = await new Promise<number | null>((resolve, reject) => {
      // The connector waits until the service's own authorization expiry (15 minutes) and exits; this is only a backstop.
      // A shorter limit here would cancel authorizations the user is still completing in the browser.
      const timer = setTimeout(() => { attempt.interruption = 'client_deadline'; child.kill(); reject(new SignInFailure(attempt.persisted ? 'credentials_rejected' : 'authorization_expired')); }, this.options.authorizationMs ?? 16 * 60_000);
      child.once('error', error => { clearTimeout(timer); reject(child.pid === undefined ? new SignInFailure('connector_unavailable', new ConnectorUnavailable('start_failed', error)) : new SignInFailure(failureCode(attempt, cancelled))); });
      child.once('close', (code, signal) => {
        clearTimeout(timer);
        if (generation === this.generation && !cancelled && !attempt.interruption) {
          if (signal) attempt.interruption = 'process_signal';
          else if (code === 130) attempt.interruption = 'connector_exit_130';
        }
        resolve(code);
      });
    });
    if (generation === this.generation && partial) record(partial);
    if (attempt.exitCode && stderrTail) {
      if (attempt.stages.some(entry => entry.endsWith(':failed:network_error'))) {
        if (/no such host|temporary failure in name resolution|ENOTFOUND|EAI_AGAIN/i.test(stderrTail)) attempt.networkReason = 'dns';
        else if (/connection refused|ECONNREFUSED/i.test(stderrTail)) attempt.networkReason = 'connection_refused';
        else if (/connection reset by peer|unexpected EOF|broken pipe|ECONNRESET/i.test(stderrTail)) attempt.networkReason = 'connection_reset';
        else if (/i\/o timeout|deadline exceeded|client\.timeout|tls handshake timeout|ETIMEDOUT/i.test(stderrTail)) attempt.networkReason = 'timeout';
      }
      const status = /API request failed with status ([45]\d{2})\b/.exec(stderrTail);
      if (status) attempt.httpStatus = Number(status[1]);
    }
    if (generation === this.generation) {
      this.child = undefined; this.authorizationUrl = undefined; this.userCode = undefined;
    }
    return { exitCode: attempt.exitCode, cancelled };
  }
  /** Returns a shareable Agent upgrade link without account intents or browser side effects. */
  upgradeLink(entryId: string, options: MonetizationLinkOptions = {}) {
    return buildDirectMcpBillingLink('p', 'agent_media_upgrade_free', entryId, options);
  }

  /** Returns a shareable Agent recharge/top-up link without account intents or browser side effects. */
  topupLink(entryId: string, options: MonetizationLinkOptions = {}) {
    return buildDirectMcpBillingLink('r', 'agent_media_balance_low', entryId, options);
  }

  /**
   * Opens the subscription page in the system browser, the one the connector used for sign-in, so its OpenDesign session
   * carries over. A one-time account intent makes the page confirm it is the account signed in here before any purchase.
   */
  async openSubscription(launch: (url: string) => Promise<void> = openSystemBrowser, attribution?: AccountAttribution) {
    const entryId = validEntryId(attribution?.entryId) ?? randomUUID();
    const target = '/dashboard?' + new URLSearchParams(consoleAttributionParams(entryId, attribution));
    let url = consoleUrl + target;
    const profile = await this.profile();
    if (signedInProfile(profile) && profile!.apiUrl?.replace(/\/$/, '') === productionApi && await this.identity()) {
      try {
        const response = await (this.options.fetcher ?? fetch)(productionApi + '/api/v1/auth/intents', {
          method: 'POST', headers: { Authorization: 'Bearer ' + profile!.controlKey, 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ target }), redirect: 'error', signal: AbortSignal.timeout(10_000),
        });
        const intentId = response.ok ? (await response.json().catch(() => null))?.intentId : undefined;
        if (typeof intentId === 'string' && /^[\w-]{1,128}$/.test(intentId)) url = consoleUrl + '/login?' + new URLSearchParams({ intentId });
      } catch { /* Without an intent the page still opens and asks the browser to sign in when needed. */ }
    }
    const opened = await launch(url).then(() => true, () => false);
    return { url, opened };
  }
  async cancel() {
    const connecting = this.connecting, attempt = this.attempt, generation = ++this.generation;
    this.retryAbort?.abort(); this.retryAbort = undefined;
    if (connecting && attempt) this.finish(attempt, 'cancelled', undefined, undefined, undefined, 'app');
    const child = this.child; this.child = undefined;
    if (child && child.exitCode === null) {
      await new Promise<void>(resolve => { child.once('close', () => { clearTimeout(timer); resolve(); }); const timer = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 3000); child.kill(); });
    }
    if (connecting) {
      await this.commit(generation, async () => {
        await writeSettings(path.join(this.root, 'session.json'), {});
        await writeSettings(path.join(this.root, 'models.json'), []);
        await writeSettings(path.join(this.root, 'catalog-snapshot.json'), {});
        this.cachedModels = [];
        this.cachedIdentity = undefined;
        this.cachedCatalogRevision = undefined;
        this.catalogPlan = undefined;
        this.catalogSyncedKeyId = undefined;
        this.catalogBindNextBilling = false;
      });
    }
    this.connecting = false; this.syncing = false; this.authorizationUrl = undefined; this.userCode = undefined;
    this.consecutiveRapidFailures = 0; this.retryBlockedUntil = 0;
    return this.summary();
  }
  async logout() {
    if (this.signingOut) throw new Error('Sign-out is already in progress');
    this.signingOut = true;
    try {
      await this.cancel();
      this.billing = undefined; this.quota = undefined; this.billingModelRefresh = undefined; this.mediaCatalogRefresh = undefined; this.mediaCatalogFailedUntil = 0; this.cachedModels = []; this.cachedIdentity = undefined; this.cachedCatalogRevision = undefined; this.catalogPlan = undefined; this.catalogSyncedKeyId = undefined; this.catalogBindNextBilling = false; this.error = undefined; this.errorCode = undefined; this.connectorProblem = undefined; this.attempt = undefined;
      this.billingUnavailable = false; this.billingError = undefined; this.rejectedKeyId = undefined;
      await this.commit(this.generation, async () => {
        await writeSettings(path.join(this.root, 'session.json'), {});
        await writeSettings(path.join(this.root, 'models.json'), []);
        await writeSettings(path.join(this.root, 'catalog-snapshot.json'), {});
      });
      await this.revoking;
      let revocationPending = false;
      try { const result = JSON.parse(await this.run(['logout', '--json'])); revocationPending = result.ok === true && result.revocationPending === true; }
      catch { /* Removing the file below still signs this installation out. */ }
      // Offline, the connector clears this account's keys and keeps only a revocation record; keep the file so the
      // revocation is retried. Otherwise (or if the connector could not run) remove this installation's credentials.
      const profile = await this.profile();
      if (revocationPending && !profile?.controlKey && !profile?.runtimeKey) this.revocationChecked = true;
      else await rm(path.join(this.home, 'config.json'), { force: true });
      return this.summary();
    } finally { this.signingOut = false; }
  }
  async models(refresh = false): Promise<DirectoryModel[]> {
    const generation = this.generation;
    const identity = await this.identity();
    if (!(await this.profile())?.runtimeKey || !identity || generation !== this.generation) return [];
    const access = await this.mediaAccess();
    if (!refresh) {
      // Read the single-file atomic snapshot first so rows and revision always come from the same commit.
      const snapshot = await this.catalogSnapshot();
      if (generation !== this.generation) return [];
      const hasSnapshot = snapshot.id === identity && Array.isArray(snapshot.models);
      const snapshotRevision = hasSnapshot ? snapshot.catalogRevision : undefined;
      const cacheValid = this.cachedModels.length > 0
        && this.cachedIdentity === identity
        && (!hasSnapshot || this.cachedCatalogRevision === snapshotRevision);
      const stored = cacheValid
        ? this.cachedModels
        : hasSnapshot
          ? snapshot.models!
          : await readSettings<DirectoryModel[]>(path.join(this.root, 'models.json'), []);
      if (generation !== this.generation) return [];
      if (!cacheValid) {
        this.cachedModels = stored;
        this.cachedIdentity = identity;
        this.cachedCatalogRevision = snapshotRevision;
        this.catalogPlan = hasSnapshot ? snapshot.catalogPlan : undefined;
      }
      return access ? withBuiltinAudio(stored) : stored.filter(model => model.kind === 'text');
    }
    const requestId = ++this.modelRequestId;
    this.fullModelSyncsInFlight += 1;
    try {
      // Capture billing before the network fetch so a plan change during the fetch cannot mislabel the returned catalog.
      const billingAtStart = access && this.billing?.keyId === access.keyId
        ? { keyId: this.billing.keyId, plan: this.billing.plan.trim().toLowerCase() }
        : undefined;
      const data = JSON.parse(await this.run(['model', 'list', '--all', '--format', 'json']));
      if (data.source !== 'remote' || !Array.isArray(data.data)) throw new Error('OpenDesign model catalogue is unavailable');
      const models: DirectoryModel[] = data.data.filter((row: any) => typeof row.id === 'string' && /^[\w./:-]{1,180}$/.test(row.id)).map((row: any) => ({
        id: 'account:' + row.id, provider: 'account', modelId: row.id, label: String(row.label || row.id), kind: 'text', enabled: row.enabled !== false, source: 'live',
      }));
      // Media discovery shares the exact same production access predicate as 3D (`controlAccess`) and media generation (`mediaAccess`).
      // Non-production/custom connector profiles do not advertise account media models that direct HTTP generation cannot submit.
      if (access) {
        const media = await fetchOpenDesignMediaModels(
          access.baseUrl,
          access.key,
          this.options.fetcher ?? fetch,
          { timeoutMs: 15_000, maxBytes: 16 * 1024 * 1024 },
        );
        if (!Array.isArray(media.models)) throw new Error('OpenDesign media catalogue is unavailable');
        for (const parsed of parseOpenDesignMediaCatalog(media.models, 'account')) {
          const { modality, ...rest } = parsed;
          models.push({ ...rest, kind: modality });
        }
      }
      if (generation !== this.generation) return [];
      const billingUnchanged = Boolean(
        billingAtStart
        && this.billing?.keyId === billingAtStart.keyId
        && this.billing.plan.trim().toLowerCase() === billingAtStart.plan,
      );
      const syncedPlan = billingUnchanged ? billingAtStart!.plan : undefined;
      await this.commit(generation, async () => {
        await withProcessLock(path.join(this.root, 'catalog.lock'), async () => {
          // A sync started before the upgrade must not replace the newly entitled catalogue.
          // Nor may a catalogue read before another workspace signed in again replace the new account's.
          if (requestId !== this.modelRequestId || await this.identity() !== identity) return;
          const latestSession = await this.sessionRecord();
          await this.persistCatalogSnapshot({
            identity,
            models,
            syncedPlan,
            latestSession,
            accessKeyId: access?.keyId,
            clearBindNextBilling: Boolean(access),
          });
        });
      });
      return generation === this.generation ? (access ? withBuiltinAudio(this.cachedModels) : this.cachedModels) : [];
    } finally {
      this.fullModelSyncsInFlight = Math.max(0, this.fullModelSyncsInFlight - 1);
    }
  }
  private async sessionRecord(): Promise<{ id?: string; catalogPlan?: string; confirmedPlan?: string; catalogRevision?: string }> {
    await this.adopt();
    return readSettings<{ id?: string; catalogPlan?: string; confirmedPlan?: string; catalogRevision?: string }>(path.join(this.root, 'session.json'), {});
  }
  private async catalogSnapshot(): Promise<AccountCatalogSnapshot> {
    await this.adopt();
    return readSettings<AccountCatalogSnapshot>(path.join(this.root, 'catalog-snapshot.json'), {});
  }
  private mediaCatalogTtlMs(): number {
    const configured = this.options.mediaCatalogTtlMs;
    return typeof configured === 'number' && Number.isFinite(configured) && configured > 0
      ? configured
      : DEFAULT_ACCOUNT_MEDIA_CATALOG_TTL_MS;
  }
  private isMediaCatalogSchemaStale(snapshot: AccountCatalogSnapshot, identity: string): boolean {
    return snapshot.id === identity
      && Array.isArray(snapshot.models)
      && snapshot.mediaCatalogSchemaVersion !== ACCOUNT_MEDIA_CATALOG_SCHEMA_VERSION;
  }
  private isMediaCatalogTtlStale(snapshot: AccountCatalogSnapshot, identity: string): boolean {
    return snapshot.id === identity
      && Array.isArray(snapshot.models)
      && (typeof snapshot.mediaCatalogFetchedAt !== 'number'
        || !Number.isFinite(snapshot.mediaCatalogFetchedAt)
        || (Date.now() - snapshot.mediaCatalogFetchedAt) >= this.mediaCatalogTtlMs());
  }
  /** Shared writer used inside `catalog.lock` by both full `models(true)` syncs and media-only refreshes. */
  private async persistCatalogSnapshot(input: {
    identity: string;
    models: readonly DirectoryModel[];
    syncedPlan: string | undefined;
    latestSession: { id?: string; catalogPlan?: string; confirmedPlan?: string; catalogRevision?: string };
    accessKeyId?: string;
    clearBindNextBilling?: boolean;
  }): Promise<void> {
    const catalogRevision = randomUUID();
    const deduped = [...new Map(input.models.map(model => [model.id, model])).values()];
    this.cachedModels = deduped;
    this.cachedIdentity = input.identity;
    this.cachedCatalogRevision = catalogRevision;
    if (input.accessKeyId) {
      this.catalogSyncedKeyId = input.accessKeyId;
      this.catalogPlan = input.syncedPlan;
      if (input.clearBindNextBilling) this.catalogBindNextBilling = false;
    }
    // Write models.json for legacy readers, plus an atomic single-file catalog-snapshot.json binding rows and plan together.
    await writeSettings(path.join(this.root, 'models.json'), deduped);
    if (input.accessKeyId) {
      this.mediaCatalogFailedUntil = 0;
      await writeSettings(path.join(this.root, 'catalog-snapshot.json'), {
        id: input.identity,
        ...(input.syncedPlan ? { catalogPlan: input.syncedPlan } : {}),
        catalogRevision,
        mediaCatalogSchemaVersion: ACCOUNT_MEDIA_CATALOG_SCHEMA_VERSION,
        mediaCatalogFetchedAt: Date.now(),
        models: deduped,
      });
      await writeSettings(path.join(this.root, 'session.json'), {
        id: input.identity,
        ...(input.syncedPlan ? { catalogPlan: input.syncedPlan } : {}),
        ...(input.latestSession.confirmedPlan ? { confirmedPlan: input.latestSession.confirmedPlan } : {}),
        catalogRevision,
      });
    }
  }
  /**
   * Lightweight HTTP-only refresh for `/api/v1/media/models` so signed-in accounts automatically pick up
   * newly onboarded AMR models and updated routing metadata (`description` / `recommendedCapabilities`)
   * without spawning `vela model list` or requiring re-login. Never throws, wipes cached models on failure,
   * or cancels an in-flight full `models(true)` sync.
   */
  private refreshMediaCatalog(expectedIdentity: string): Promise<void> {
    if (this.mediaCatalogRefresh) return this.mediaCatalogRefresh;
    if (this.fullModelSyncsInFlight > 0 || this.closing.signal.aborted || this.mediaCatalogFailedUntil > Date.now()) {
      return Promise.resolve();
    }
    const generation = this.generation;
    const task = (async () => {
      try {
        if (this.fullModelSyncsInFlight > 0 || generation !== this.generation || this.closing.signal.aborted) return;
        const access = await this.mediaAccess();
        if (!access || this.fullModelSyncsInFlight > 0 || generation !== this.generation || this.closing.signal.aborted) return;
        // Capture without bumping so an in-flight or newer full `models(true)` sync always wins over a media-only refresh.
        const requestId = this.modelRequestId;
        const billingAtStart = this.billing?.keyId === access.keyId
          ? { keyId: this.billing.keyId, plan: this.billing.plan.trim().toLowerCase() }
          : undefined;
        const media = await fetchOpenDesignMediaModels(
          access.baseUrl,
          access.key,
          this.options.fetcher ?? fetch,
          { signal: this.closing.signal, timeoutMs: 15_000, maxBytes: 16 * 1024 * 1024 },
        );
        if (!Array.isArray(media.models) || generation !== this.generation || this.closing.signal.aborted) return;
        const freshMedia: DirectoryModel[] = parseOpenDesignMediaCatalog(media.models, 'account').map(({ modality, ...rest }) => ({
          ...rest,
          kind: modality,
        }));
        const billingUnchanged = Boolean(
          billingAtStart
          && this.billing?.keyId === billingAtStart.keyId
          && this.billing.plan.trim().toLowerCase() === billingAtStart.plan,
        );
        await this.commit(generation, async () => {
          await withProcessLock(path.join(this.root, 'catalog.lock'), async () => {
            if (this.fullModelSyncsInFlight > 0 || requestId !== this.modelRequestId || await this.identity() !== expectedIdentity) return;
            const latestSnapshot = await this.catalogSnapshot();
            if (latestSnapshot.id !== expectedIdentity || !Array.isArray(latestSnapshot.models)) return;
            const latestSession = await this.sessionRecord();
            const textRows = latestSnapshot.models.filter(model => model.kind === 'text');
            const syncedPlan = billingUnchanged ? billingAtStart!.plan : latestSnapshot.catalogPlan;
            await this.persistCatalogSnapshot({
              identity: expectedIdentity,
              models: [...textRows, ...freshMedia],
              syncedPlan,
              latestSession,
              accessKeyId: access.keyId,
            });
          });
        });
      } catch {
        if (generation === this.generation) {
          this.mediaCatalogFailedUntil = Date.now() + ACCOUNT_MEDIA_CATALOG_FAILURE_COOLDOWN_MS;
        }
      }
    })().finally(() => {
      if (this.mediaCatalogRefresh === task) this.mediaCatalogRefresh = undefined;
    });
    this.mediaCatalogRefresh = task;
    return task;
  }
  async identity() { return (await this.sessionRecord()).id; }
  /**
   * Side-effect-free read of the local session identity and sign-in status.
   * Callers holding `workspace.lock` must run `summary(false)` before acquiring the lock
   * so legacy credential adoption (`adopt.lock`) and pending revocations never run inside `workspace.lock`.
   */
  async readLocalSessionState(): Promise<{ identity?: string; signedIn: boolean }> {
    const [file, session] = await Promise.all([
      readSettings<CredentialsFile>(path.join(this.home, 'config.json'), {}),
      readSettings<{ id?: string }>(path.join(this.root, 'session.json'), {}),
    ]);
    const profile = file.profiles?.prod;
    const identity = session.id;
    const hasSession = signedInProfile(profile) && Boolean(identity);
    const rejected = hasSession && this.rejectedKeyId === profile!.controlKeyId;
    return { identity, signedIn: !this.connecting && !this.signingOut && hasSession && !rejected };
  }
  /** Compare with Cloud /auth/me without disclosing any connector credentials to Cloud. */
  async feedbackAccountId(): Promise<string | null> {
    const profile = await this.profile();
    if (this.connecting || this.signingOut || profile?.pendingLogin) throw new FeedbackAccountUnavailable('Account transition in progress');
    if (!profile?.controlKey && !profile?.runtimeKey && !profile?.user?.id) return null;
    if (!signedInProfile(profile) || !profile?.user?.id || this.rejectedKeyId === profile.controlKeyId || !await this.identity()) {
      throw new FeedbackAccountUnavailable('Account needs verification');
    }
    return profile.user.id;
  }
  private async approvedPublishProfile(expectedIdentity: string): Promise<Profile> {
    const before = await this.readLocalSessionState();
    const profile = await this.profile();
    const after = await this.readLocalSessionState();
    if (!before.signedIn || before.identity !== expectedIdentity || !after.signedIn || after.identity !== expectedIdentity
        || !signedInProfile(profile) || !profile?.controlKey || !profile.runtimeKey) {
      throw Object.assign(new Error('The approved OpenDesign account changed. Request a new approval.'), { code: 'PUBLISH_ACCOUNT_CHANGED', applied: false });
    }
    return profile;
  }
  async catalogVerifiedForPlan(plan?: string): Promise<boolean> {
    const target = plan?.trim().toLowerCase();
    if (!target) return false;
    const session = await this.sessionRecord();
    if (!session.id) return false;
    const snapshot = await this.catalogSnapshot();
    return snapshot.id === session.id && snapshot.catalogPlan === target && Array.isArray(snapshot.models);
  }
  /**
   * Returns live account media model IDs from the single-file atomic catalog snapshot
   * only when the snapshot belongs to the active session and was verified for `plan`.
   */
  async entitledLiveMediaModelIds(plan?: string): Promise<string[]> {
    const target = plan?.trim().toLowerCase();
    if (!target) return [];
    const generation = this.generation;
    const session = await this.sessionRecord();
    if (!session.id) return [];
    const access = await this.mediaAccess();
    if (!access || generation !== this.generation) return [];
    const snapshot = await this.catalogSnapshot();
    if (
      generation !== this.generation
      || snapshot.id !== session.id
      || snapshot.catalogPlan !== target
      || !Array.isArray(snapshot.models)
    ) {
      return [];
    }
    return snapshot.models
      .filter(model => model.provider === 'account' && model.source === 'live' && model.kind !== 'text')
      .map(model => model.id);
  }
  /**
   * Returns the last confirmed non-media-included plan (e.g. 'go' or 'free') for this account so transient
   * billing outages keep the lower-tier gate intact (never leaking stale Pro rows or built-in audio fallbacks).
   */
  async confirmedNotIncludedPlan(): Promise<string | undefined> {
    const access = await this.mediaAccess();
    if (!access) return undefined;
    if (this.billing?.keyId === access.keyId) {
      const confirmed = this.billing.plan.trim().toLowerCase();
      return planMediaEntitlement(confirmed) === 'not-included' ? confirmed : undefined;
    }
    const session = await this.sessionRecord();
    if (!session.id || !session.confirmedPlan) return undefined;
    const confirmed = session.confirmedPlan.trim().toLowerCase();
    return planMediaEntitlement(confirmed) === 'not-included' ? confirmed : undefined;
  }
  private async mediaAccess(): Promise<{ baseUrl: string; key: string; keyId: string } | undefined> {
    const profile = await this.profile();
    if (!signedInProfile(profile) || !profile?.controlKey || !profile.controlKeyId) return undefined;
    if (profile.apiUrl?.trim().replace(/\/$/, '') !== productionApi) return undefined;
    return { baseUrl: productionApi, key: profile.controlKey, keyId: profile.controlKeyId };
  }
  async controlAccess(): Promise<{ baseUrl: string; key: string } | undefined> {
    const access = await this.mediaAccess();
    return access ? { baseUrl: access.baseUrl, key: access.key } : undefined;
  }
  private redactSecret(value: unknown, secret: string): unknown {
    if (!secret) return value;
    if (typeof value === 'string') return value.replaceAll(secret, '[redacted]');
    if (Array.isArray(value)) return value.map(item => this.redactSecret(item, secret));
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k.replaceAll(secret, '[redacted]'), this.redactSecret(v, secret)]));
    }
    return value;
  }
  private async normalizeReferences(
    reference: string | undefined,
    references: NonNullable<ProviderContext['references']>,
  ): Promise<NonNullable<ProviderContext['references']>> {
    if (references.length) return references;
    if (!reference) return [];
    const info = await stat(reference);
    let detectedMime: string | undefined;
    const handle = await open(reference, 'r');
    try {
      const header = Buffer.alloc(16);
      const { bytesRead } = await handle.read(header, 0, header.length, 0);
      detectedMime = detectReferenceImageMime(header.subarray(0, bytesRead));
    } finally {
      await handle.close();
    }
    const ext = path.extname(reference).toLowerCase();
    const mimeType = detectedMime ?? (ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png');
    return [{ file: reference, mimeType, bytes: info.size }];
  }
  private async uploadMediaInputs(
    access: { baseUrl: string; key: string; keyId: string },
    job: GenerationJob,
    parameters: Record<string, unknown>,
    references: NonNullable<ProviderContext['references']>,
    signal: AbortSignal,
    progress: (phase: string) => Promise<void>,
  ): Promise<string[]> {
    if (!references.length) return [];
    const fetcher = this.options.fetcher ?? mediaUploadFetch, api = access.baseUrl + '/api/v1/media';
    const headers = { Authorization: `Bearer ${access.key}`, 'Content-Type': 'application/json' };
    return uploadInputs(
      fetcher,
      api,
      headers,
      job.submitIdempotencyKey ?? job.id,
      { references, progress, signal },
      resolveOpenDesignUploadConstraints(job, parameters),
      {
        verifyBeforeRetry: async () => {
          const latestAccess = await this.mediaAccess();
          if (job.providerOrigin !== await this.identity() || latestAccess?.keyId !== access.keyId) {
            throw new Error(jobMessages.accountChangedBeforeSubmit);
          }
        },
      },
    ).catch(error => {
      if (error instanceof ReferencePreparationError) throw error;
      // Only AMR API rejections (ProviderError) map to account messages; presigned storage PUT failures stay storage errors.
      if (error instanceof ProviderError) {
        const mapped = error.status === 401 || error.status === 403
          ? withErrorMeta(new Error(requestMessages.unauthorized), { status: error.status, upstreamCode: error.upstreamCode, errorSource: 'api' })
          : error.status === 413
            ? withErrorMeta(new Error(requestMessages.asset_too_large), { status: error.status, upstreamCode: error.upstreamCode ?? 'asset_too_large', errorSource: 'api' })
            : error.status === 415
              ? withErrorMeta(new Error(requestMessages.unsupported_media_type), { status: error.status, upstreamCode: error.upstreamCode ?? 'unsupported_media_type', errorSource: 'api' })
              : withErrorMeta(new Error(error.status === 429 ? requestMessages.tier_limit_exceeded : jobMessages.service), { status: error.status, upstreamCode: error.upstreamCode, errorSource: 'api' });
        if (error.retryAfterMs !== undefined) (mapped as Error & { retryAfterMs?: number }).retryAfterMs = error.retryAfterMs;
        throw mapped;
      }
      throw error;
    });
  }
  private async postMedia(
    access: { baseUrl: string; key: string; keyId: string },
    endpoint: string,
    payload: Record<string, unknown>,
    job: GenerationJob,
    signal: AbortSignal,
    progress: (phase: string) => Promise<void>,
  ): Promise<{ task_id?: unknown }> {
    const fetcher = this.options.fetcher ?? mediaUploadFetch, api = access.baseUrl + '/api/v1/media';
    const headers = { Authorization: `Bearer ${access.key}`, 'Content-Type': 'application/json' };
    await progress('submitting');
    signal.throwIfAborted();
    const currentAccess = await this.mediaAccess();
    if (job.providerOrigin !== await this.identity() || currentAccess?.keyId !== access.keyId) {
      throw new Error(jobMessages.accountChangedBeforeSubmit);
    }
    let body: { task_id?: unknown; error?: string | { code?: unknown }; code?: unknown } | undefined;
    try {
      // Safe idempotent submit on official AMR: mediaSubmitHeaders carries Idempotency-Key = job.id,
      // so a pre-response/mid-body drop retries up to 3 times and waits out HTTP 409 `request_in_progress` /
      // `output_recovery_pending` until AMR replays the original 202 `{ task_id }`.
      body = await retryIdempotentSubmit(async attempt => {
        const latestAccess = await this.mediaAccess();
        if (job.providerOrigin !== await this.identity() || latestAccess?.keyId !== access.keyId) {
          throw new Error(attempt > 1 ? jobMessages.accountChangedAfterSubmit : jobMessages.accountChangedBeforeSubmit);
        }
        // Keep submit timeout comfortably above AMR's 30s upstream video creation budget.
        const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
        const response = await fetcher(api + endpoint, {
          method: 'POST', headers: { ...headers, ...mediaSubmitHeaders(access.baseUrl, job.id, job.submitIdempotencyKey ?? job.id) }, redirect: 'error', signal: requestSignal,
          body: JSON.stringify(payload),
        });
        // Read the JSON text inside retryIdempotentSubmit so mid-body stream drops (`terminated` / `UND_ERR_SOCKET`)
        // retry with the same Idempotency-Key; only JSON syntax errors are tolerated.
        const rawText = await readCappedText(response, MAX_JSON_BYTES);
        let parsedBody: { task_id?: unknown; error?: string | { code?: unknown; param?: unknown; message?: unknown }; code?: unknown; issues?: Array<{ path?: unknown; message?: unknown }> } | undefined;
        try {
          const parsed = rawText ? JSON.parse(rawText) : undefined;
          parsedBody = parsed && typeof parsed === 'object' ? parsed : undefined;
        } catch {
          parsedBody = undefined;
        }
        // Only the service error code, allowlisted parameter name, and fixed reason enum are kept; raw text is never surfaced.
        if (!response.ok) {
          const code = typeof parsedBody?.error === 'string' ? parsedBody.error : String(parsedBody?.error?.code ?? parsedBody?.code ?? '');
          const normalizedCode = code.trim().toLowerCase();
          const firstIssue = Array.isArray(parsedBody?.issues) ? parsedBody.issues.find(item => item && typeof item === 'object') : undefined;
          const errorObj = typeof parsedBody?.error === 'object' && parsedBody.error ? parsedBody.error : undefined;
          const invalidParam = boundedInvalidParam(firstIssue?.path) ?? boundedInvalidParam(errorObj?.param);
          const invalidReason = classifyInvalidIssueReason(invalidParam, firstIssue?.message ?? errorObj?.message);
          const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'), 600_000);
          const resolvedMessage = response.status === 400 && normalizedCode === 'invalid_request' && invalidReason === 'model_unavailable'
            ? requestMessages.model_unavailable_request
            : response.status === 400 && normalizedCode === 'invalid_request' && invalidReason === 'model_edits_unsupported'
              ? requestMessages.model_edits_unsupported
              : (Object.hasOwn(requestMessages, normalizedCode) ? requestMessages[normalizedCode] : undefined)
                ?? (response.status === 401 ? requestMessages.unauthorized : response.status === 429 ? requestMessages.tier_limit_exceeded : jobMessages.service);
          const err = withErrorMeta(
            new Error(resolvedMessage),
            {
              status: response.status,
              upstreamCode: code || undefined,
              errorSource: 'api',
              ...(invalidParam ? { invalidParam } : {}),
              ...(invalidReason ? { invalidReason } : {}),
            },
          );
          if (retryAfterMs !== undefined) (err as Error & { retryAfterMs?: number }).retryAfterMs = retryAfterMs;
          throw err;
        }
        return parsedBody;
      }, signal, {
        enabled: access.baseUrl === productionApi,
        onRetry: () => progress('reconnecting'),
        ...this.retryBackoffOption(),
      });
    } catch (error) {
      if (signal.aborted) throw error;
      if (error instanceof Error && (error.message === jobMessages.accountChangedBeforeSubmit || error.message === jobMessages.accountChangedAfterSubmit)) throw error;
      if ((error as { status?: number })?.status !== undefined) throw error;
      throw new Error(jobMessages.connection, { cause: error });
    }
    return body ?? {};
  }
  /** Remove a media model that AMR confirmed unavailable (`400 invalid_request` / `model_unavailable`) for the same account identity. */
  async invalidateMediaModel(modelId: string, expectedIdentity?: string): Promise<boolean> {
    const generation = this.generation;
    const identity = await this.identity();
    if (!identity || (expectedIdentity && identity !== expectedIdentity) || generation !== this.generation) return false;
    const targetId = `account:${modelId}`;
    // Advance modelRequestId so an older in-flight models(true) cannot resurrect the evicted model.
    this.modelRequestId++;
    let removed = false;
    await this.commit(generation, async () => {
      await withProcessLock(path.join(this.root, 'catalog.lock'), async () => {
        if (generation !== this.generation || await this.identity() !== identity) return;
        const snapshot = await this.catalogSnapshot();
        const base = snapshot.id === identity && Array.isArray(snapshot.models)
          ? snapshot.models
          : this.cachedIdentity === identity && this.cachedModels.length > 0
            ? this.cachedModels
            : await readSettings<DirectoryModel[]>(path.join(this.root, 'models.json'), []);
        const filtered = base.filter(model => !(model.id === targetId && ['image', 'video', 'audio'].includes(model.kind)));
        if (filtered.length === base.length) return;
        removed = true;
        const catalogRevision = randomUUID();
        this.cachedModels = filtered;
        this.cachedIdentity = identity;
        this.cachedCatalogRevision = catalogRevision;
        await writeSettings(path.join(this.root, 'models.json'), filtered);
        if (snapshot.id === identity) {
          await writeSettings(path.join(this.root, 'catalog-snapshot.json'), {
            ...snapshot,
            catalogRevision,
            models: filtered,
          });
        }
      });
    });
    return removed;
  }
  async mediaModels(): Promise<Model[]> {
    const identity = await this.identity();
    if (identity && await this.mediaAccess()) {
      const snapshot = await this.catalogSnapshot();
      if (this.isMediaCatalogSchemaStale(snapshot, identity)) {
        await this.refreshMediaCatalog(identity);
      } else if (this.isMediaCatalogTtlStale(snapshot, identity)) {
        void this.refreshMediaCatalog(identity);
      }
    }
    return (await this.models()).filter(model => model.enabled && ['image', 'video', 'audio'].includes(model.kind)).map(model => {
      const nativeVideoMax = model.kind === 'video' && Number.isInteger(model.nativeOptions?.max_input_images) && (model.nativeOptions!.max_input_images as number) > 0
        ? model.nativeOptions!.max_input_images as number
        : undefined;
      const maxInputs = model.kind === 'video' && nativeVideoMax !== undefined
        ? Math.max(model.maxInputImages ?? 0, nativeVideoMax)
        : model.maxInputImages;
      return { ...model, ...(maxInputs !== undefined ? { maxInputImages: maxInputs } : {}), modality: model.kind as Model['modality'], mode: model.mode! };
    });
  }
  /** `reference` is the job's snapshotted input image; it edits an image or sets a video's first frame. `references` holds every
   * snapshotted input image. All account media generation (image, video, speech, music, sound effects) submits, polls, and downloads
   * directly via the OpenDesign media HTTP API using the account control key. */
  async generate(
    job: GenerationJob,
    directory: string,
    signal: AbortSignal,
    progress: (phase: string, id?: string, download?: DownloadProgress) => Promise<void>,
    reference?: string,
    references: NonNullable<ProviderContext['references']> = [],
    onResult?: (data: Record<string, unknown>, remoteTerminal?: boolean) => Promise<void>,
  ) {
    const kind = job.modality;
    const invalidLocalParam = (error: unknown) => withErrorMeta(error instanceof Error ? error : new Error(String(error)), { upstreamCode: 'invalid_request', errorSource: 'local' });
    let params: Record<string, unknown>;
    try {
      params = resolveGenerationParameters(job.model, job.parameters, references.length ? references : reference ? [{}] : []);
    } catch (error) {
      throw invalidLocalParam(error);
    }
    if (job.providerOrigin !== await this.identity() || (await this.summary()).state !== 'signed-in') throw new Error(jobMessages.accountChangedBeforeSubmit);
    if ((reference || references.length) && kind !== 'image' && kind !== 'video') throw invalidLocalParam(new Error('Account reference images are supported for image editing and video first frames only'));
    try {
      assertOpenDesignMediaRequestParameters(job.model, params, job.prompt);
    } catch (error) {
      throw invalidLocalParam(error);
    }
    // Recovery never submits again, even when the draft or reference file has changed.
    let submitted: { task_id?: unknown };
    if (job.remoteId) {
      submitted = { task_id: job.remoteId };
    } else {
      const access = await this.mediaAccess();
      if (!access) throw withErrorMeta(new Error(requestMessages.unauthorized), { errorSource: 'local' });
      if (job.providerOrigin !== await this.identity()) throw new Error(jobMessages.accountChangedBeforeSubmit);
      if (kind === 'image') {
        try { cloudImageParameters(params); } catch (error) { throw invalidLocalParam(error); }
      }
      const inputReferences = kind === 'audio'
        ? []
        : await this.normalizeReferences(reference, references);
      const uploadedIds = await this.uploadMediaInputs(access, job, params, inputReferences, signal, progress);
      const { endpoint, payload } = buildOpenDesignMediaRequest(job, params, uploadedIds, inputReferences.map(item => item.role));
      submitted = await this.postMedia(access, endpoint, payload, job, signal, progress);
    }
    if (typeof submitted.task_id !== 'string' || !/^[\w-]{1,180}$/.test(submitted.task_id)) throw new Error('Account provider did not return a task ID');
    const taskId = submitted.task_id;
    await progress('submitted', taskId);
    if (kind === 'image') return [await this.imageResult(job, taskId, directory, signal, progress, onResult)];
    if (kind === 'video') return [await this.videoTaskResult(job, taskId, signal, progress, onResult)];
    return [await this.audioTaskResult(job, taskId, directory, signal, progress, onResult)];
  }
  private retryBackoffOption(): { baseDelayMs: number } | undefined {
    return this.options.pollMs !== undefined ? { baseDelayMs: Math.min(this.options.pollMs, 2000) } : undefined;
  }
  private async videoTaskResult(
    job: GenerationJob,
    taskId: string,
    signal: AbortSignal,
    progress: (phase: string, id?: string, download?: DownloadProgress) => Promise<void>,
    onResult?: (data: Record<string, unknown>, remoteTerminal?: boolean) => Promise<void>,
  ) {
    const read = async () => {
      if (job.providerOrigin !== await this.identity()) throw new Error(jobMessages.accountChangedAfterSubmit);
      const access = await this.mediaAccess();
      if (!access) throw withErrorMeta(new Error(jobMessages.resultUnauthorized), { errorSource: 'local' });
      try {
        const task = await retryRead(() => apiJson(this.options.fetcher ?? fetch,
          `${access.baseUrl}/api/v1/media/videos/tasks/${encodeURIComponent(taskId)}`,
          { headers: { Authorization: `Bearer ${access.key}` }, signal }, { timeoutMs: 30_000, maxBytes: 1024 * 1024 }), signal, 5, () => progress('reconnecting'), () => progress('generating'), this.retryBackoffOption());
        if (job.providerOrigin !== await this.identity()) throw new Error(jobMessages.accountChangedAfterSubmit);
        if (task.task_id !== taskId || task.model && task.model !== job.model.modelId) throw new Error(jobMessages.resultUnreadable);
        return task;
      } catch (error) {
        if (error instanceof Error && error.message === jobMessages.accountChangedAfterSubmit) throw error;
        const status = (error as { status?: number }).status;
        const upstreamCode = (error as { upstreamCode?: string }).upstreamCode;
        if (status === 404 && upstreamCode === 'video_task_not_found') {
          await progress('remote_failed');
          await onResult?.({ error: { code: upstreamCode } }, true);
          throw withErrorMeta(new Error(accountTerminalTaskMessage(upstreamCode), { cause: error }), { status, upstreamCode, errorSource: 'api', retryable: false });
        }
        if (status === 401) throw withErrorMeta(new Error(jobMessages.resultUnauthorized, { cause: error }), { status, upstreamCode, errorSource: 'api' });
        throw withErrorMeta(new Error(jobMessages.resultUnreadable, { cause: error }), { status, upstreamCode, errorSource: status !== undefined ? 'api' : undefined });
      }
    };
    for (;;) {
      const task = await read();
      if (['failed', 'cancelled', 'canceled', 'expired'].includes(task.status)) {
        const code = resolveRemoteTaskUpstreamCode(task.status, task.error, 'video_content_expired');
        const retryable = typeof task.error?.retryable === 'boolean' ? task.error.retryable : undefined;
        await progress('remote_failed');
        await onResult?.({ error: { ...(code ? { code } : {}), ...(retryable !== undefined ? { retryable } : {}) } }, true);
        throw withErrorMeta(new Error(accountTerminalTaskMessage(code)), { upstreamCode: code, ...(retryable !== undefined ? { retryable } : {}) });
      }
      if (task.status === 'succeeded') break;
      if (!['queued', 'pending', 'running', 'processing', 'submitted'].includes(task.status)) throw new Error(jobMessages.unknownTaskStatus);
      await progress('generating'); await delay(this.options.pollMs ?? 2000, undefined, { signal });
    }
    await progress('downloading');
    try {
      const bytes = await retryRead(async () => {
        if (job.providerOrigin !== await this.identity()) throw new Error(jobMessages.accountChangedAfterSubmit);
        const access = await this.mediaAccess();
        if (!access) throw withErrorMeta(new Error(jobMessages.resultUnauthorized), { status: 401, errorSource: 'local' });
        const contentUrl = `${access.baseUrl}/api/v1/media/videos/tasks/${encodeURIComponent(taskId)}/content`;
        const response = await (this.options.fetcher ?? fetch)(contentUrl, {
          headers: { Authorization: `Bearer ${access.key}` }, redirect: 'manual', signal,
        });
        if ([301, 302, 303, 307, 308].includes(response.status) && response.headers.get('location')) {
          const targetUrl = new URL(response.headers.get('location')!, contentUrl).href;
          await response.body?.cancel().catch(() => {});
          const transport = this.options.download ?? streamMedia;
          const redirected = await transport(targetUrl, { signal });
          if (!redirected.ok) throw new ProviderError('Video download failed', redirected.status, undefined, 'download');
          return readCappedBytes(redirected, MAX_MEDIA_BYTES);
        }
        if (!response.ok) {
          const upstreamCode = await readUpstreamErrorCode(response);
          throw new ProviderError('Video content failed', response.status, upstreamCode, 'api');
        }
        return readCappedBytes(response, MAX_MEDIA_BYTES);
      }, signal, 3, undefined, undefined, this.retryBackoffOption());
      if (job.providerOrigin !== await this.identity()) throw new Error(jobMessages.accountChangedAfterSubmit);
      if (!bytes.length) throw new Error(jobMessages.resultUnreadable);
      return bytes;
    } catch (error) {
      if (error instanceof Error && error.message === jobMessages.accountChangedAfterSubmit) throw error;
      const status = (error as { status?: number }).status;
      const upstreamCode = (error as { upstreamCode?: string }).upstreamCode;
      const errorSource = (error as { errorSource?: 'api' | 'download' | 'local' | 'storage' }).errorSource;
      if (errorSource === 'api' && (upstreamCode === 'video_content_expired' || upstreamCode === 'video_task_not_found' || status === 410)) {
        const code = upstreamCode ?? 'video_content_expired';
        await progress('remote_failed');
        await onResult?.({ error: { code } }, true);
        throw withErrorMeta(new Error(accountTerminalTaskMessage(code), { cause: error }), { status, upstreamCode: code, errorSource: 'api', retryable: false });
      }
      if (status === 401 && errorSource !== 'download') {
        throw withErrorMeta(new Error(jobMessages.resultUnauthorized, { cause: error }), { status, upstreamCode, errorSource: errorSource ?? 'api' });
      }
      throw withErrorMeta(new Error(jobMessages.resultUnreadable, { cause: error }), { status, upstreamCode, errorSource: errorSource ?? (status !== undefined ? 'download' : undefined) });
    }
  }
  private async audioTaskResult(
    job: GenerationJob,
    taskId: string,
    directory: string,
    signal: AbortSignal,
    progress: (phase: string, id?: string, download?: DownloadProgress) => Promise<void>,
    onResult?: (data: Record<string, unknown>, remoteTerminal?: boolean) => Promise<void>,
  ) {
    let lastSecret = '';
    const read = async () => {
      if (job.providerOrigin !== await this.identity()) throw new Error(jobMessages.accountChangedAfterSubmit);
      const access = await this.mediaAccess();
      if (!access) throw withErrorMeta(new Error(jobMessages.resultUnauthorized), { errorSource: 'local' });
      lastSecret = access.key;
      try {
        const task = await retryRead(() => apiJson(this.options.fetcher ?? fetch,
          `${access.baseUrl}/api/v1/media/audio/tasks/${encodeURIComponent(taskId)}`,
          { headers: { Authorization: `Bearer ${access.key}` }, signal }, { timeoutMs: 15_000, maxBytes: 3 * 1024 * 1024 }), signal, 5, () => progress('reconnecting'), () => progress('generating'), this.retryBackoffOption());
        if (job.providerOrigin !== await this.identity()) throw new Error(jobMessages.accountChangedAfterSubmit);
        if (task.task_id !== taskId || task.model && task.model !== job.model.modelId) throw new Error(jobMessages.resultUnreadable);
        return task;
      } catch (error) {
        if (error instanceof Error && error.message === jobMessages.accountChangedAfterSubmit) throw error;
        const status = (error as { status?: number }).status;
        const upstreamCode = (error as { upstreamCode?: string }).upstreamCode;
        if (status === 401) throw withErrorMeta(new Error(jobMessages.resultUnauthorized, { cause: error }), { status, upstreamCode, errorSource: 'api' });
        throw withErrorMeta(new Error(jobMessages.resultUnreadable, { cause: error }), { status, upstreamCode, errorSource: status !== undefined ? 'api' : undefined });
      }
    };
    const assetFrom = (task: any) => {
      if (!Array.isArray(task.assets) || !task.assets.length) throw new Error(jobMessages.resultUnreadable);
      const asset = task.assets[0];
      if (typeof asset.url !== 'string') throw new Error(jobMessages.resultUnreadable);
      const assetId = typeof asset.asset_id === 'string' && /^[\w-]{1,180}$/.test(asset.asset_id) ? asset.asset_id : taskId;
      return { assetId, size: typeof asset.size_bytes === 'number' ? asset.size_bytes : undefined, mime: typeof asset.mime_type === 'string' ? asset.mime_type : 'audio/mpeg', url: asset.url };
    };
    let completedTask: any;
    for (;;) {
      const task = await read();
      if (['failed', 'expired', 'cancelled', 'canceled'].includes(task.status)) {
        const code = resolveRemoteTaskUpstreamCode(task.status, task.error, 'expired');
        const retryable = typeof task.error?.retryable === 'boolean' ? task.error.retryable : undefined;
        await progress('remote_failed');
        await onResult?.({ error: { ...(code ? { code } : {}), ...(retryable !== undefined ? { retryable } : {}) } }, true);
        throw withErrorMeta(new Error(accountTerminalTaskMessage(code)), { upstreamCode: code, ...(retryable !== undefined ? { retryable } : {}) });
      }
      if (task.status === 'succeeded') { completedTask = task; break; }
      if (!['queued', 'pending', 'running', 'processing', 'submitted'].includes(task.status)) throw new Error(jobMessages.unknownTaskStatus);
      await progress('generating'); await delay(this.options.pollMs ?? 2000, undefined, { signal });
    }
    const initialAsset = assetFrom(completedTask);
    await progress('downloading');
    if (completedTask.result && typeof completedTask.result === 'object' && !Array.isArray(completedTask.result) && JSON.stringify(completedTask.result).length <= 2_000_000) {
      await onResult?.(this.redactSecret(completedTask.result, lastSecret) as Record<string, unknown>);
    }
    if (typeof initialAsset.size === 'number' && Number.isSafeInteger(initialAsset.size) && initialAsset.size >= 24) {
      return resumableDownload(directory, async () => {
        const task = await read();
        if (['failed', 'expired', 'cancelled', 'canceled'].includes(task.status)) {
          const code = resolveRemoteTaskUpstreamCode(task.status, task.error, 'expired');
          const retryable = typeof task.error?.retryable === 'boolean' ? task.error.retryable : undefined;
          await progress('remote_failed');
          await onResult?.({ error: { ...(code ? { code } : {}), ...(retryable !== undefined ? { retryable } : {}) } }, true);
          throw withErrorMeta(new Error(accountTerminalTaskMessage(code)), {
            upstreamCode: code,
            ...(retryable !== undefined ? { retryable } : {}),
          });
        }
        if (task.status !== 'succeeded') throw new Error(jobMessages.resultUnreadable);
        const resolved = assetFrom(task);
        if (typeof resolved.size !== 'number') throw new Error(jobMessages.resultUnreadable);
        return { ...resolved, size: resolved.size };
      }, signal, download => progress('downloading', undefined, download), this.options.download, 3, 'audio/');
    }
    const transport = this.options.download ?? streamMedia;
    const response = await retryRead(async () => {
      const res = await transport(initialAsset.url, { signal });
      if (!res.ok) throw new ProviderError('Audio download failed', res.status, undefined, 'download');
      return res;
    }, signal, 3, undefined, undefined, this.retryBackoffOption());
    const bytes = await readCappedBytes(response, MAX_MEDIA_BYTES);
    if (bytes.length < 24) throw new Error(jobMessages.resultUnreadable);
    return bytes;
  }
  private async imageResult(
    job: GenerationJob,
    taskId: string,
    directory: string,
    signal: AbortSignal,
    progress: (phase: string, id?: string, download?: DownloadProgress) => Promise<void>,
    onResult?: (data: Record<string, unknown>, remoteTerminal?: boolean) => Promise<void>,
  ) {
    const read = async () => {
      if (job.providerOrigin !== await this.identity()) throw new Error(jobMessages.accountChangedAfterSubmit);
      const access = await this.mediaAccess();
      if (!access) throw withErrorMeta(new Error(jobMessages.resultUnauthorized), { errorSource: 'local' });
      try {
        const task = await retryRead(() => apiJson(this.options.fetcher ?? fetch,
          `${access.baseUrl}/api/v1/media/images/tasks/${encodeURIComponent(taskId)}`,
          { headers: { Authorization: `Bearer ${access.key}` }, signal }, { timeoutMs: 15_000, maxBytes: 1024 * 1024 }), signal, 5, () => progress('reconnecting'), () => progress('generating'), this.retryBackoffOption());
        if (job.providerOrigin !== await this.identity()) throw new Error(jobMessages.accountChangedAfterSubmit);
        if (task.task_id !== taskId || task.model && task.model !== job.model.modelId) throw new Error(jobMessages.resultUnreadable);
        return task;
      } catch (error) {
        if (error instanceof Error && error.message === jobMessages.accountChangedAfterSubmit) throw error;
        const status = (error as { status?: number }).status;
        const upstreamCode = (error as { upstreamCode?: string }).upstreamCode;
        if (status === 401) throw withErrorMeta(new Error(jobMessages.resultUnauthorized, { cause: error }), { status, upstreamCode, errorSource: 'api' });
        throw withErrorMeta(new Error(jobMessages.resultUnreadable, { cause: error }), { status, upstreamCode, errorSource: status !== undefined ? 'api' : undefined });
      }
    };
    const assetFrom = (task: any) => {
      if (!Array.isArray(task.assets) || task.assets.length !== 1) throw new Error(jobMessages.resultUnreadable);
      const asset = task.assets[0];
      if (asset.status !== 'ready' || typeof asset.asset_id !== 'string' || !/^[\w-]{1,180}$/.test(asset.asset_id)
        || typeof asset.url !== 'string' || typeof asset.mime_type !== 'string') throw new Error(jobMessages.resultUnreadable);
      return { assetId: asset.asset_id, size: asset.size_bytes, mime: asset.mime_type, url: asset.url };
    };
    for (;;) {
      const task = await read();
      if (['failed', 'expired', 'cancelled', 'canceled'].includes(task.status)) {
        const code = resolveRemoteTaskUpstreamCode(task.status, task.error, 'expired');
        const retryable = typeof task.error?.retryable === 'boolean' ? task.error.retryable : undefined;
        await progress('remote_failed');
        await onResult?.({ error: { ...(code ? { code } : {}), ...(retryable !== undefined ? { retryable } : {}) } }, true);
        throw withErrorMeta(new Error(accountTerminalTaskMessage(code)), {
          upstreamCode: code,
          ...(retryable !== undefined ? { retryable } : {}),
        });
      }
      if (task.status === 'succeeded') break;
      if (!['queued', 'pending', 'running', 'processing', 'submitted'].includes(task.status)) throw new Error(jobMessages.unknownTaskStatus);
      await progress('generating'); await delay(this.options.pollMs ?? 2000, undefined, { signal });
    }
    await progress('downloading');
    return resumableDownload(directory, async () => {
      const task = await read();
      if (['failed', 'expired', 'cancelled', 'canceled'].includes(task.status)) {
        const code = resolveRemoteTaskUpstreamCode(task.status, task.error, 'expired');
        const retryable = typeof task.error?.retryable === 'boolean' ? task.error.retryable : undefined;
        await progress('remote_failed');
        await onResult?.({ error: { ...(code ? { code } : {}), ...(retryable !== undefined ? { retryable } : {}) } }, true);
        throw withErrorMeta(new Error(accountTerminalTaskMessage(code)), {
          upstreamCode: code,
          ...(retryable !== undefined ? { retryable } : {}),
        });
      }
      if (task.status !== 'succeeded') throw new Error(jobMessages.resultUnreadable);
      return assetFrom(task);
    }, signal, download => progress('downloading', undefined, download), this.options.download);
  }
  close() {
    const connecting = this.connecting, attempt = this.attempt;
    this.generation++;
    this.retryAbort?.abort(); this.retryAbort = undefined;
    const child = this.child; this.child = undefined;
    if (connecting && attempt) this.finish(attempt, 'cancelled', undefined, undefined, undefined, 'shutdown');
    this.connecting = false; this.syncing = false; this.authorizationUrl = undefined; this.userCode = undefined;
    child?.kill();
    this.closing.abort();
  }
}
