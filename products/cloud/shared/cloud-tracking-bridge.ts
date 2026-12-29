import type {
  V2AttachmentKind,
  V2BillingRoute,
  V2Caller,
  V2CanonicalToolName,
  V2ClientApp,
  V2CreateMode,
  V2ExportFailureCode,
  V2ExportFailureStage,
  V2ExportFormat,
  V2FailureCategory,
  V2FeedbackAction,
  V2FeedbackRating,
  V2FeedbackReasonTag,
  V2FeedbackScene,
  V2GenerationFailureCode,
  V2GenerationFailureStage,
  V2Modality,
  V2Outcome,
  V2Studio,
  V2Surface,
  V2TurnFailureCode,
  V2TurnFailureStage,
  V2UsableVerification,
  V2WorkSubCategory,
  V2WorkType,
  V2WorkspaceType,
} from '../tracking/v2/enums.ts';

export interface CloudTrackingBridgeActor {
  readonly accountId: string;
  readonly externalWorkspaceId: string | null;
  readonly workspaceType: V2WorkspaceType;
  readonly email?: string | null;
  readonly traceId?: string | null;
  readonly caller?: V2Caller;
  readonly clientApp?: V2ClientApp;
  readonly chatId?: string;
  readonly turnId?: string;
  /** Originating public share ID propagated from the active Super Agent chat for `work_created.ref_share_id`. */
  readonly refShareId?: string;
  /** Overrides studio attribution for Super Agent turn events started for Odi/Channels turns. */
  readonly studio?: V2Studio;
  /**
   * When true, the outer Odi/Channels owner emits `turn_finished` on settlement;
   * Super Agent skips its own turn start/finish tracking for this nested turn.
   */
  readonly suppressTurnFinished?: boolean;
  /** Trusted synthetic patrol request marker; excludes Prometheus business-counter mirroring. */
  readonly isSynthetic?: boolean;
}

export interface CloudBridgeWorkCreatedEvent {
  readonly workId: string;
  readonly workType: V2WorkType;
  readonly workSubCategory?: V2WorkSubCategory;
  readonly studio: V2Studio;
  readonly createMode: V2CreateMode;
  readonly templateId?: string;
  readonly sourceWorkId?: string;
  readonly refShareId?: string;
  readonly chatId?: string;
  readonly caller: V2Caller;
  readonly clientApp?: V2ClientApp;
  readonly createdAt?: Date;
}

export interface CloudBridgeWorkUsableEvent {
  readonly workId: string;
  readonly workType: V2WorkType;
  readonly workSubCategory?: V2WorkSubCategory;
  readonly studio: V2Studio;
  readonly dedupKey: string;
  readonly verification: V2UsableVerification;
  readonly hasManualEdit?: boolean;
  readonly chatId?: string;
  readonly turnId?: string;
  readonly workCreatedAt?: Date | null;
}

export interface CloudBridgeTurnStartedEvent {
  /** Internal runtime discriminator only, never a Tracking v2 event property. */
  readonly isPilot?: boolean;
  readonly turnId: string;
  readonly chatId: string;
  readonly workId?: string;
  readonly workType: V2WorkType;
  readonly studio: V2Studio;
  readonly turnIndex: number;
  readonly attachmentCount: number;
  readonly attachmentKinds: readonly V2AttachmentKind[];
  readonly traceId: string;
}

export type PilotDeliveryKind = 'game' | 'motion' | 'prototype' | 'ppt' | 'design' | 'image' | 'audio' | 'video' | '3d';

export interface CloudBridgeTurnFinishedEvent {
  /** Internal ledger only. Never forward to Tracking v2 event properties or the cold archive. */
  readonly isPilot?: boolean;
  readonly declaredKinds?: readonly PilotDeliveryKind[];
  readonly savedDelivery?: {
    savedAt: Date;
    kinds: readonly PilotDeliveryKind[];
    /** Subset matched to the very same declared and successfully saved jobs. */
    confirmedKinds?: readonly PilotDeliveryKind[];
  };
  readonly turnId: string;
  readonly chatId: string;
  readonly workId?: string;
  readonly workType: V2WorkType;
  /** Authoritative work sub-category for cold-archive offline `turn_labeled` enrichment only (never emitted on `turn_finished`). */
  readonly workSubCategory?: V2WorkSubCategory;
  readonly studio: V2Studio;
  readonly turnIndex: number;
  readonly outcome: V2Outcome;
  readonly failureStage?: V2TurnFailureStage;
  readonly failureCode?: V2TurnFailureCode;
  readonly failureCategory?: V2FailureCategory;
  readonly isWorkModified: boolean;
  readonly isUsableAfterTurn: boolean;
  readonly isWorkUsableBeforeTurn: boolean;
  readonly durationMs: number;
  readonly firstOutputMs?: number;
  readonly toolCallCount: number;
  readonly toolFailureCount: number;
  readonly toolSequence: readonly V2CanonicalToolName[];
  readonly attachmentCount: number;
  readonly attachmentKinds: readonly V2AttachmentKind[];
  readonly modelId?: string;
  readonly inputTokens?: number;
  readonly cachedInputTokens?: number;
  readonly outputTokens?: number;
  readonly isContextCompacted?: boolean;
  readonly traceId?: string;
  readonly userText?: string;
  readonly assistantText?: string;
  readonly toolCalls?: ReadonlyArray<{
    readonly toolName: V2CanonicalToolName;
    readonly status: string;
    readonly inputText?: string;
    readonly outputText?: string;
  }>;
  readonly occurredAt?: Date;
}

export interface CloudBridgeFeedbackEvent {
  readonly submissionId: string;
  readonly feedbackId: string;
  readonly feedbackScene: V2FeedbackScene;
  readonly action: V2FeedbackAction;
  readonly rating?: V2FeedbackRating;
  readonly score?: number;
  readonly reasonTags?: readonly V2FeedbackReasonTag[];
  readonly note?: string;
  readonly workId?: string;
  readonly workType: V2WorkType;
  readonly studio: V2Studio;
  readonly chatId?: string;
  readonly turnId?: string;
  readonly exportId?: string;
}

export interface CloudBridgeGenerationFinishedEvent {
  readonly generationId: string;
  readonly attemptNo: number;
  readonly modality: V2Modality;
  readonly modelId: string;
  readonly modelProvider: string;
  readonly capabilityId?: string;
  readonly billingRoute: V2BillingRoute;
  readonly caller: V2Caller;
  readonly clientApp?: V2ClientApp;
  readonly outcome: V2Outcome;
  readonly failureStage?: V2GenerationFailureStage;
  readonly failureCode?: V2GenerationFailureCode;
  readonly failureCategory?: V2FailureCategory;
  readonly upstreamErrorCode?: string;
  readonly durationMs: number;
  readonly queueMs?: number;
  readonly workId?: string;
  readonly workType: V2WorkType;
  readonly studio: V2Studio;
  readonly surface?: V2Surface;
  readonly chatId?: string;
  readonly turnId?: string;
  readonly traceId?: string;
  readonly occurredAt?: Date;
  /** Internal structured-logging diagnostic summary (redacted and truncated; never forwarded to Tracking v2 properties). */
  readonly diagnosticErrorSummary?: string;
}

const DIAGNOSTIC_MAX_INPUT_CHARS = 16_384;
const DIAGNOSTIC_SENSITIVE_JSON_FIELD_RE =
  /("(?:prompt|input_prompt|system_prompt|negative_prompt|text|cookie|cookies|authorization|token|access_token|refresh_token|id_token|api_?key|secret|password)"\s*:\s*)"(?:\\.|[^"\\])*(?:"|$)/gi;
const DIAGNOSTIC_PROMPT_KV_RE = /\b((?:input_|system_|negative_)?prompt)\s*=\s*[^\r\n&;,}"']+/gi;
const DIAGNOSTIC_COOKIE_HEADER_RE = /\b((?:set-)?cookie)\s*:\s*[^\r\n}"']+/gi;
const DIAGNOSTIC_AUTH_HEADER_RE = /\b(authorization)\s*[:=]\s*(?:[A-Za-z0-9._-]+\s+)?[^\r\n,"'}]+/gi;
const DIAGNOSTIC_QUERY_SECRET_RE =
  /([?&](?:x-amz-signature|x-amz-security-token|x-amz-credential|signature|sig|token|access_token|refresh_token|id_token|api_?key|key|ticket|auth|secret)=)[^&#\s"'<>]+/gi;
const DIAGNOSTIC_URL_CRED_RE = /([a-z][a-z0-9+.-]*:\/\/[^/\s:@]*:)([^/\s@]+)(@)/gi;
const DIAGNOSTIC_CREDENTIAL_RE =
  /(?:om_pt_[\w-]+\.[\w-]+|om_pl_[\w-]{43}|om_(?:pat|oat|ort|gpt|dpt|csec)_[\w.-]+|og_pt[tr]_[\w.-]+|sk-amr-[\w.-]+|sk_(?:live|test)_[\w-]+|sk-[A-Za-z0-9_-]{16,}|vela_[\w.-]{8,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9_]{20,}|phc_[A-Za-z0-9_-]{10,}|Bearer\s+[A-Za-z0-9._~+/-]{8,}=*|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{6,}|\both_[\w-]{16,})/gi;
const DIAGNOSTIC_EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;

/**
 * Single-source redactor and truncator for structured media failure log summaries.
 * Strips JSON prompt/audio-text/credential fields (including truncated JSON values), unquoted
 * `prompt=...` pairs, multi-pair Cookie and Authorization headers, signed-URL query tokens,
 * API keys, JWTs, handoff tickets, and emails.
 */
export function sanitizeDiagnosticErrorSummary(raw: string | undefined, maxLen = 240): string | undefined {
  if (!raw || !raw.trim()) return undefined;
  const cleaned = raw
    .slice(0, DIAGNOSTIC_MAX_INPUT_CHARS)
    .replace(DIAGNOSTIC_SENSITIVE_JSON_FIELD_RE, '$1"[REDACTED]"')
    .replace(DIAGNOSTIC_PROMPT_KV_RE, '$1=[REDACTED]')
    .replace(DIAGNOSTIC_COOKIE_HEADER_RE, '$1: [REDACTED]')
    .replace(DIAGNOSTIC_AUTH_HEADER_RE, '$1: [REDACTED]')
    .replace(DIAGNOSTIC_QUERY_SECRET_RE, '$1[REDACTED]')
    .replace(DIAGNOSTIC_URL_CRED_RE, '$1[REDACTED]$3')
    .replace(DIAGNOSTIC_CREDENTIAL_RE, '[REDACTED]')
    .replace(DIAGNOSTIC_EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen)}...` : cleaned;
}

export interface CloudBridgeExportFinishedEvent {
  readonly exportId: string;
  readonly attemptNo: number;
  readonly workId: string;
  readonly workType: V2WorkType;
  readonly studio: V2Studio;
  readonly format: V2ExportFormat;
  readonly hasManualEdit?: boolean;
  readonly chatId?: string;
  readonly caller: V2Caller;
  readonly clientApp?: V2ClientApp;
  readonly outcome: V2Outcome;
  readonly failureStage?: V2ExportFailureStage;
  readonly failureCode?: V2ExportFailureCode;
  readonly failureCategory?: V2FailureCategory;
  readonly durationMs: number;
  readonly occurredAt?: Date;
}

export interface CloudTrackingBridgeHooks {
  onWorkCreated(actor: CloudTrackingBridgeActor, event: CloudBridgeWorkCreatedEvent): Promise<void> | void;
  onWorkUsableReached(actor: CloudTrackingBridgeActor, event: CloudBridgeWorkUsableEvent): Promise<void> | void;
  onTurnStarted(
    actor: CloudTrackingBridgeActor,
    event: CloudBridgeTurnStartedEvent,
  ): Promise<{ isWorkUsableBeforeTurn: boolean }>;
  onTurnFinished(actor: CloudTrackingBridgeActor, event: CloudBridgeTurnFinishedEvent): Promise<void> | void;
  onFeedbackSubmitted(actor: CloudTrackingBridgeActor, event: CloudBridgeFeedbackEvent): Promise<void> | void;
  onGenerationFinished?(
    actor: CloudTrackingBridgeActor,
    event: CloudBridgeGenerationFinishedEvent,
  ): Promise<void> | void;
  onExportFinished?(
    actor: CloudTrackingBridgeActor,
    event: CloudBridgeExportFinishedEvent,
  ): Promise<void> | void;
}

/** Maps a Design Studio export format to its canonical OpenDesign Tracking v2 `format`. */
export function designExportFormatToV2ExportFormat(format: string | null | undefined): V2ExportFormat {
  const normalized = (format ?? '').trim().toLowerCase();
  if (normalized === 'html') return 'html_bundle';
  if (normalized === 'pdf') return 'pdf';
  if (normalized === 'png') return 'png';
  if (normalized === 'pptx') return 'pptx';
  return 'source_zip';
}

/** Maps a Design Studio scenario identifier to its canonical OpenDesign Tracking v2 `work_type`. */
export function designScenarioToV2WorkType(scenario: string | null | undefined): V2WorkType {
  const normalized = (scenario ?? '').trim().toLowerCase();
  if (normalized === 'deck' || normalized === 'slides' || normalized === 'ppt' || normalized === 'presentation') {
    return 'ppt';
  }
  if (normalized === 'web-clone' || normalized === 'website') {
    return 'website';
  }
  if (
    normalized === 'prototype' ||
    normalized === 'mobile-app' ||
    normalized === 'live-artifact' ||
    normalized === 'webgl'
  ) {
    return 'prototype';
  }
  return 'design';
}

/** Maps a Design Studio task/scenario identifier to its canonical OpenDesign Tracking v2 `work_sub_category`. */
export function designScenarioToV2WorkSubCategory(scenario: string | null | undefined): V2WorkSubCategory {
  const normalized = (scenario ?? '').trim().toLowerCase().replace(/_/g, '-');
  switch (normalized) {
    case 'prototype':
      return 'prototype';
    case 'mobile-app':
      return 'mobile_app';
    case 'deck':
    case 'slides':
    case 'ppt':
    case 'presentation':
      return 'deck';
    case 'document':
      return 'document';
    case 'web-clone':
      return 'web_clone';
    case 'website':
      return 'landing_page';
    case 'live-artifact':
      return 'live_artifact';
    case 'webgl':
      return 'webgl';
    case 'image':
    case 'image-design':
      return 'image_design';
    case 'poster':
    case 'banner':
      return 'poster_banner';
    default:
      return 'other';
  }
}
