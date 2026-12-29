import type { ModelAudioKind } from './audio-kind.ts';
import type { ImageResolutionLimits } from './image-resolution-cap.ts';
import type { MediaModelLimits } from './gateway.ts';

/** Settings contracts contain public metadata only. Credentials remain service-owned. */
export const modelKinds = ['text', 'image', 'video', 'audio', 'transcription', 'embedding', 'reranker'] as const;
export type ModelKind = typeof modelKinds[number];
export type ProviderProtocol = 'openai' | 'anthropic' | 'google' | 'media' | 'account' | 'agent';
export type ProviderCategory = 'account' | 'multimodal' | 'language' | 'media' | 'local' | 'custom';
export type ProviderDefinition = {
  id: string; label: string; protocol: ProviderProtocol; baseUrl: string;
  kinds: ModelKind[]; category: ProviderCategory; website?: string; docs?: string;
  setupRequired?: boolean;
  baseUrlEditable?: boolean;
};
export type ProviderConnection = ProviderDefinition & {
  configured: boolean; enabled: boolean; available: boolean; custom: boolean;
  credentialSource: 'stored' | 'environment' | 'local-agent' | 'account' | 'none';
  reason: string;
  verification?: 'unverified' | 'verified' | 'rejected';
};
/** Keep registry internals and saved revisions outside the public connection payload. */
export function publicProviderConnection(provider: ProviderConnection): ProviderConnection {
  const { id, label, protocol, baseUrl, kinds, category, website, docs, setupRequired, baseUrlEditable,
    configured, enabled, available, custom, credentialSource, reason, verification } = provider;
  return { id, label, protocol, baseUrl, kinds, category, website, docs, setupRequired, baseUrlEditable,
    configured, enabled, available, custom, credentialSource, reason, ...(verification ? { verification } : {}) };
}
export const modelCapabilities = ['reasoning', 'tools'] as const;
export const inputModalities = ['vision', 'audio', 'video'] as const;
export type ModelMetadata = {
  group?: string; capabilities?: typeof modelCapabilities[number][]; inputs?: typeof inputModalities[number][];
  contextWindow?: number | null; maxInputTokens?: number | null; maxOutputTokens?: number | null;
  defaults?: Record<string, unknown>;
};
export type DirectoryModel = ModelMetadata & {
  id: string; provider: string; modelId: string; label: string; kind: ModelKind;
  enabled: boolean; source: 'builtin' | 'live' | 'custom'; mode?: string;
  /** Provider-published audio domain (`speech` | `music` | `sfx`) when known from catalog metadata. */
  audioKind?: ModelAudioKind;
  description?: string;
  /** Provider-published routing tags (e.g. `fast`, `budget`, `high_quality`, `multi_reference`, `1080p`). */
  recommendedCapabilities?: string[];
  /** Accepts one input image to edit; set only from the provider's own capability data. */
  supportsImageReference?: boolean;
  /** Most input images the provider accepts: edit references for images, a first frame for video. */
  maxInputImages?: number;
  /** Provider-published native options (durations, resolutions, ratios, quality, sizes, profiles). */
  nativeOptions?: Record<string, unknown>;
  /** Optional model input limits (prompt length, upload byte cap, allowed MIME types). */
  limits?: MediaModelLimits;
};
export type ProviderDirectory = {
  providers: ProviderConnection[]; models: DirectoryModel[];
  defaults: Partial<Record<ModelKind, string>>;
};
/** Why the latest sign-in attempt ended without an account session. */
export type AccountErrorCode = 'connector_unavailable' | 'setup_failed' | 'interrupted' | 'authorization_expired' | 'credentials_rejected';
/** Non-secret progress of one connector sign-in: stages are `stage:result[:errorKind]`. */
export type AccountAttempt = {
  id: string; stages: string[]; persisted: boolean; createRetries?: number; pollRetries?: number; interruption?: 'process_signal' | 'connector_exit_130' | 'client_deadline'; receipt?: 'accepted' | 'rejected'; exitCode?: number | null; httpStatus?: number; networkReason?: 'dns' | 'connection_refused' | 'connection_reset' | 'timeout';
  /** Confirms credentials an interrupted attempt had already saved; the connector shows no activation link for it. */
  resumed?: boolean;
};
export type AccountSummary = {
  state: 'signed-out' | 'authorizing' | 'signed-in' | 'reauth-required' | 'unavailable';
  user?: { name?: string; email?: string; avatarUrl?: string | null }; authorizationUrl?: string; userCode?: string;
  /** Correlates a continued sign-in with its original entry while authorization is pending. */
  signInEntryId?: string;
  /** While authorizing: whether the connector opened the activation page in the default browser, once it has tried. */
  browserOpened?: boolean;
  /** While authorizing: the browser approved the sign-in and the account is being set up locally. */
  syncing?: boolean;
  plan?: string; balance?: string | null; billingUnavailable?: boolean;
  imageResolutionLimits?: ImageResolutionLimits;
  /** Current subscription billing cadence when reported by the account service ('month' or 'year'). */
  billingInterval?: 'month' | 'year';
  /** Design Plan quota left in the tightest window (5-hour or 7-day), from the workspace billing snapshot. Absent when the plan has none or it could not be read. */
  quota?: { kind: '5h' | '7d'; remainingPercent: number; resetsAt: string | null };
  /** Service rejection behind `billingUnavailable`, when the connector reported one. */
  billingError?: { status: number; code?: string };
  error?: string; errorCode?: AccountErrorCode; attempt?: AccountAttempt;
  /** After `connector_unavailable`: the terminal command that installs the sign-in component where this service looks for it. */
  connectorInstall?: { command: string };
  consoleUrl: string;
};
