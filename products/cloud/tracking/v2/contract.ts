import { creationHooks } from './legacyHooks.ts';
/**
 * OpenDesign Tracking v2 — Single-Source Event Contract, Validation, & Normalization.
 *
 * Browser-safe and Node `--experimental-strip-types` compatible (zero Node-only imports).
 */

import { sha256Bytes } from './sha256.ts';
import { isV2PlatformScopeConflict } from './attribution.ts';
import { AUTH_JOURNEY_STAGE_EVENT_SPEC, type V2AuthJourneyStageProps } from './auth-journey.ts';
import { type V2PageViewedProps } from './page-event.ts';
export { type V2PageViewedProps } from './page-event.ts';
export { normalizeWorkspaceType } from './attribution.ts';
import {
  TRACKING_V2_PRODUCT,
  TRACKING_V2_SCHEMA_VERSION,
  V2_AREAS,
  V2_ATTACHMENT_KINDS,
  V2_ATTRIBUTION_SCOPES,
  V2_BILLING_CYCLES,
  V2_BILLING_ROUTES,
  V2_CALLERS,
  V2_CANONICAL_TOOL_NAMES,
  V2_CHANNEL_PLATFORMS,
  V2_CHECKOUT_FAILURE_CODES,
  V2_CHECKOUT_KINDS,
  V2_CLIENT_APPS,
  V2_CLIENT_OUTCOMES,
  V2_CORRECTION_KINDS,
  V2_CREATE_MODES,
  V2_DEVICE_TYPES,
  V2_ELEMENTS,
  V2_EMITTERS,
  V2_ENVS,
  V2_EVENT_NAMES,
  V2_EXPORT_FAILURE_CODES,
  V2_EXPORT_FAILURE_STAGES,
  V2_EXPORT_FORMATS,
  V2_FAILURE_CATEGORIES,
  V2_FEEDBACK_ACTIONS,
  V2_FEEDBACK_RATINGS,
  V2_FEEDBACK_REASON_TAGS,
  V2_FEEDBACK_SCENES,
  V2_FILTER_CATEGORIES,
  V2_GENERATION_FAILURE_CODES,
  V2_GENERATION_FAILURE_STAGES,
  V2_HOOK_IDS,
  V2_INTENT_STAGES,
  V2_LABEL_FAILURE_TYPES,
  V2_MODALITIES,
  V2_NAV_TARGETS,
  V2_OPTION_VALUES,
  V2_OUTCOMES,
  V2_PAGES,
  V2_PAGE_SCENES,
  V2_PLAN_TIER_TARGETS,
  V2_REFERRER_KINDS,
  V2_SAMPLE_REASONS,
  V2_SEARCH_SCOPES,
  V2_SHARE_TARGETS,
  V2_SIGNIN_FAILURE_CODES,
  V2_SIGNIN_FAILURE_STAGES,
  V2_SIGNIN_METHODS,
  V2_STUDIOS,
  V2_SURFACES,
  V2_TOOL_FAILURE_CODES,
  V2_TURN_FAILURE_CODES,
  V2_TURN_FAILURE_STAGES,
  V2_USABLE_VERIFICATIONS,
  V2_WORK_LOAD_FAILURE_CODES,
  V2_WORK_LOAD_SCENES,
  V2_WORK_SUB_CATEGORIES,
  V2_WORK_TYPES,
  V2_WORKSPACE_TYPES,
} from './enums.ts';
import type {
  V2Area,
  V2AttachmentKind,
  V2AttributionScope,
  V2BillingCycle,
  V2BillingRoute,
  V2Caller,
  V2CanonicalToolName,
  V2ChannelPlatform,
  V2CheckoutFailureCode,
  V2CheckoutKind,
  V2ClientApp,
  V2ClientOutcome,
  V2CorrectionKind,
  V2CreateMode,
  V2DeviceType,
  V2Element,
  V2Emitter,
  V2Env,
  V2EventName,
  V2ExportFailureCode,
  V2ExportFailureStage,
  V2ExportFormat,
  V2FailureCategory,
  V2FeedbackAction,
  V2FeedbackRating,
  V2FeedbackReasonTag,
  V2FeedbackScene,
  V2FilterCategory,
  V2GenerationFailureCode,
  V2GenerationFailureStage,
  V2HookId,
  V2IntentStage,
  V2LabelFailureType,
  V2Modality,
  V2NavTarget,
  V2OptionValue,
  V2Outcome,
  V2Page,
  V2PageScene,
  V2PlanTierTarget,
  V2ReferrerKind,
  V2SampleReason,
  V2SearchScope,
  V2ShareTarget,
  V2SigninFailureCode,
  V2SigninFailureStage,
  V2SigninMethod,
  V2Studio,
  V2Surface,
  V2ToolFailureCode,
  V2TurnFailureCode,
  V2TurnFailureStage,
  V2UsableVerification,
  V2WorkLoadFailureCode,
  V2WorkLoadScene,
  V2WorkSubCategory,
  V2WorkType,
  V2WorkspaceType,
} from './enums.ts';

export type V2EventOwner = 'opendesign_client' | 'opendesign_server' | 'opendesign_offline' | 'amr_server';

export interface V2CommonEnvelope {
  // Meta
  event_id: string;
  event_name: V2EventName;
  schema_version: typeof TRACKING_V2_SCHEMA_VERSION;
  occurred_at: string;
  received_at: string;
  emitter: V2Emitter;
  product: typeof TRACKING_V2_PRODUCT;
  surface: V2Surface;
  app_version: string;
  app_commit: string;
  env: V2Env;
  test_run_id?: string;
  trace_id?: string;
  // Identity
  account_id: string | null;
  workspace_id: string | null;
  workspace_type: V2WorkspaceType;
  distinct_id: string;
  is_internal: boolean;
  is_bot: boolean;
  // Context
  studio: V2Studio;
  work_type: V2WorkType;
  attribution_scope?: V2AttributionScope; // platform marker, see `tracking/v2/attribution.ts`
  // Client context (nullable; non-client MUST set visit_id..browser to null)
  device_id: string | null;
  visit_id: string | null;
  locale: string | null;
  timezone: string | null;
  utc_offset_minutes: number | null;
  country: string | null;
  region: string | null;
  device_type: V2DeviceType | null;
  os: string | null;
  browser: string | null;
}

export interface V2ElementViewedProps {
  page: V2Page;
  scene?: V2PageScene;
  area: V2Area;
  element: V2Element;
  position?: number;
  work_id?: string;
  template_id?: string;
  share_id?: string;
  hook_id?: V2HookId;
  entry_id?: string;
}

export interface V2ElementClickedProps {
  page: V2Page;
  scene?: V2PageScene;
  area: V2Area;
  element: V2Element;
  position?: number;
  nav_target?: V2NavTarget;
  option_value?: V2OptionValue;
  work_id?: string;
  template_id?: string;
  share_id?: string;
  hook_id?: V2HookId;
  entry_id?: string;
}

export interface V2SigninFinishedProps {
  attempt_id: string;
  method: V2SigninMethod;
  outcome: V2ClientOutcome;
  failure_stage?: V2SigninFailureStage;
  failure_code?: V2SigninFailureCode;
  failure_category?: V2FailureCategory;
  is_new_account?: boolean;
  hook_id?: V2HookId;
  entry_id?: string;
  first_touch_utm_source?: string;
  first_touch_utm_medium?: string;
  first_touch_utm_campaign?: string;
  first_touch_utm_content?: string;
  first_touch_utm_term?: string;
  first_touch_ref_share_id?: string;
  first_touch_ref_work_id?: string;
  first_touch_referral_code?: string;
  first_touch_referrer_kind?: V2ReferrerKind;
  first_touch_at?: string;
  last_touch_ref_share_id?: string;
  last_touch_ref_work_id?: string;
  duration_ms: number;
}

export interface V2SearchFinishedProps {
  search_id: string;
  search_scope: V2SearchScope;
  query_text: string;
  result_count: number;
  filter_category?: V2FilterCategory;
  duration_ms: number;
}

export interface V2WorkCreatedProps {
  work_id: string;
  create_mode: V2CreateMode;
  template_id?: string;
  source_work_id?: string;
  ref_share_id?: string;
  chat_id?: string;
  caller: V2Caller;
  client_app?: V2ClientApp;
}

export interface V2WorkUsableReachedProps {
  work_id: string;
  usable_seq: number;
  verification: V2UsableVerification;
  has_manual_edit?: boolean;
  chat_id?: string;
  turn_id?: string;
  since_created_ms: number;
}

export interface V2WorkLoadFinishedProps {
  load_id: string;
  work_id: string;
  load_scene: V2WorkLoadScene;
  share_id?: string;
  is_owner_view?: boolean;
  outcome: V2ClientOutcome;
  failure_code?: V2WorkLoadFailureCode;
  failure_category?: V2FailureCategory;
  duration_ms: number;
}

export interface V2TurnFinishedProps {
  turn_id: string;
  chat_id: string;
  work_id?: string;
  turn_index: number;
  outcome: V2Outcome;
  failure_stage?: V2TurnFailureStage;
  failure_code?: V2TurnFailureCode;
  failure_category?: V2FailureCategory;
  is_work_modified: boolean;
  is_usable_after_turn: boolean;
  is_work_usable_before_turn: boolean;
  duration_ms: number;
  first_output_ms?: number;
  tool_call_count: number;
  tool_failure_count: number;
  tool_sequence?: V2CanonicalToolName[];
  attachment_count: number;
  attachment_kinds?: V2AttachmentKind[];
  model_id?: string;
  input_tokens?: number;
  cached_input_tokens?: number;
  output_tokens?: number;
  is_context_compacted?: boolean;
  channel_platform?: V2ChannelPlatform;
}

export interface V2ToolCallFinishedProps {
  tool_call_id: string;
  turn_id?: string;
  chat_id?: string;
  work_id?: string;
  tool_name: V2CanonicalToolName;
  caller: V2Caller;
  client_app?: V2ClientApp;
  client_app_raw?: string;
  is_internal_probe: boolean;
  outcome: V2Outcome;
  failure_code?: V2ToolFailureCode;
  failure_category?: V2FailureCategory;
  duration_ms: number;
}

export interface V2GenerationFinishedProps {
  generation_id: string;
  attempt_no: number;
  modality: V2Modality;
  model_id: string;
  model_provider: string;
  capability_id?: string;
  billing_route: V2BillingRoute;
  caller: V2Caller;
  client_app?: V2ClientApp;
  outcome: V2Outcome;
  failure_stage?: V2GenerationFailureStage;
  failure_code?: V2GenerationFailureCode;
  failure_category?: V2FailureCategory;
  upstream_error_code?: string; error_code?: string; invalid_field?: string; error_reason?: string;
  duration_ms: number;
  queue_ms?: number;
  work_id?: string;
  chat_id?: string;
  turn_id?: string;
}

export interface V2ExportFinishedProps {
  export_id: string;
  attempt_no: number;
  work_id: string;
  format: V2ExportFormat;
  has_manual_edit?: boolean;
  chat_id?: string;
  caller: V2Caller;
  client_app?: V2ClientApp;
  outcome: V2Outcome;
  failure_stage?: V2ExportFailureStage;
  failure_code?: V2ExportFailureCode;
  failure_category?: V2FailureCategory;
  duration_ms: number;
}

export interface V2ShareCreatedProps {
  share_id: string;
  work_id: string;
  share_target: V2ShareTarget;
  is_regenerated: boolean;
  caller: V2Caller;
  client_app?: V2ClientApp;
}

export interface V2FeedbackSubmittedProps {
  submission_id: string;
  feedback_id: string;
  feedback_scene: V2FeedbackScene;
  action: V2FeedbackAction;
  rating?: V2FeedbackRating;
  score?: number;
  reason_tags?: V2FeedbackReasonTag[];
  has_note: boolean;
  work_id?: string;
  chat_id?: string;
  turn_id?: string;
  export_id?: string;
}

export interface V2TurnLabeledProps {
  turn_id: string;
  chat_id: string;
  work_id?: string;
  intent_stage: V2IntentStage;
  work_sub_category?: V2WorkSubCategory;
  is_correction: boolean;
  correction_kind?: V2CorrectionKind;
  failure_type: V2LabelFailureType;
  has_unmet_template_need: boolean;
  label_version: string;
  label_model_id: string;
  label_confidence?: number;
  sample_reason: V2SampleReason;
  sample_weight: number;
}

export interface V2CheckoutFinishedProps {
  checkout_id: string;
  checkout_kind: V2CheckoutKind;
  plan_tier_target?: V2PlanTierTarget;
  billing_cycle: V2BillingCycle;
  amount_usd: number;
  hook_id?: V2HookId;
  entry_id?: string;
  outcome: V2ClientOutcome;
  failure_code?: V2CheckoutFailureCode;
  failure_category?: V2FailureCategory;
  duration_ms: number;
}

export interface V2EventPropertiesMap {
  page_viewed: V2PageViewedProps;
  element_viewed: V2ElementViewedProps;
  element_clicked: V2ElementClickedProps;
  signin_finished: V2SigninFinishedProps;
  auth_journey_stage_reached: V2AuthJourneyStageProps;
  search_finished: V2SearchFinishedProps;
  work_created: V2WorkCreatedProps;
  work_usable_reached: V2WorkUsableReachedProps;
  work_load_finished: V2WorkLoadFinishedProps;
  turn_finished: V2TurnFinishedProps;
  tool_call_finished: V2ToolCallFinishedProps;
  generation_finished: V2GenerationFinishedProps;
  export_finished: V2ExportFinishedProps;
  share_created: V2ShareCreatedProps;
  feedback_submitted: V2FeedbackSubmittedProps;
  turn_labeled: V2TurnLabeledProps;
  checkout_finished: V2CheckoutFinishedProps;
}

export type V2EventRecord<K extends V2EventName = V2EventName> = Omit<
  V2CommonEnvelope,
  'event_name'
> & {
  event_name: K;
} & V2EventPropertiesMap[K];

export type V2FieldType =
  | 'uuid'
  | 'string'
  | 'integer'
  | 'number'
  | 'boolean'
  | 'timestamp'
  | 'enum'
  | 'array<enum>';

export interface V2FieldSpec {
  type: V2FieldType;
  required?: boolean;
  nullable?: boolean;
  enumValues?: readonly string[];
  enumGroup?: string;
  open_enum?: boolean;
  min?: number;
  max?: number;
  maxLength?: number;
  maxItems?: number;
  pattern?: RegExp;
  allowFreeText?: boolean;
}

export interface V2EventSpec {
  name: V2EventName;
  priority: 'P0' | 'P1';
  emitter: V2Emitter;
  owner: V2EventOwner;
  requireTraceId: boolean;
  fields: Record<string, V2FieldSpec>;
}

export const V2_FORBIDDEN_PROPERTY_KEYS: ReadonlySet<string> = new Set([
  'plan_tier',
  'app',
  'cost_usd',
  'provider_cost_usd',
  'charged_usd',
  'email',
  'user_email',
  'app_user_email',
  'raw_error',
  'error_message',
  'error_stack',
  'stack',
  'raw_url',
  'url',
  'href',
  'referrer_url',
  'ip',
  'client_ip',
  'remote_ip',
  'user_agent',
  'prompt',
  'prompt_text',
  'user_prompt',
  'message',
  'message_text',
  'note',
  'feedback_note',
  'password',
  'secret',
  'token',
  'access_token',
  'refresh_token',
  'authorization',
  'cookie',
  'installation_id',
]);

export const V2_SERVER_FORBIDDEN_CLIENT_FIELDS = [
  'visit_id',
  'locale',
  'timezone',
  'utc_offset_minutes',
  'country',
  'region',
  'device_type',
  'os',
  'browser',
] as const;

export const V2_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const V2_APP_COMMIT_RE = /^[0-9a-f]{7}$/;
export const V2_ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
export const V2_COUNTRY_RE = /^[A-Z]{2}$/;
export const V2_EVENT_NAME_RE = /^[a-z]+(?:_[a-z]+)+$/;
export const V2_ENTITY_ID_RE = /^[A-Za-z0-9._:@/-]+$/;

export const V2_COMMON_FIELD_SPECS: Readonly<Record<keyof V2CommonEnvelope, V2FieldSpec>> = {
  event_id: { type: 'uuid', required: true },
  event_name: { type: 'enum', required: true, enumValues: V2_EVENT_NAMES, enumGroup: 'event_name' },
  schema_version: { type: 'integer', required: true, min: 2, max: 2 },
  occurred_at: { type: 'timestamp', required: true },
  received_at: { type: 'timestamp', required: true },
  emitter: { type: 'enum', required: true, enumValues: V2_EMITTERS, enumGroup: 'emitter' },
  product: { type: 'enum', required: true, enumValues: [TRACKING_V2_PRODUCT], enumGroup: 'product' },
  surface: { type: 'enum', required: true, enumValues: V2_SURFACES, enumGroup: 'surface' },
  app_version: { type: 'string', required: true, maxLength: 128 },
  app_commit: { type: 'string', required: true, maxLength: 7, pattern: V2_APP_COMMIT_RE },
  env: { type: 'enum', required: true, enumValues: V2_ENVS, enumGroup: 'env' },
  test_run_id: { type: 'uuid', required: false },
  trace_id: { type: 'string', required: false, maxLength: 128, pattern: V2_ENTITY_ID_RE },
  account_id: { type: 'string', required: false, nullable: true, maxLength: 128, pattern: V2_ENTITY_ID_RE },
  workspace_id: { type: 'string', required: false, nullable: true, maxLength: 128, pattern: V2_ENTITY_ID_RE },
  workspace_type: { type: 'enum', required: true, enumValues: V2_WORKSPACE_TYPES, enumGroup: 'workspace_type' },
  distinct_id: { type: 'string', required: true, maxLength: 128, pattern: V2_ENTITY_ID_RE },
  is_internal: { type: 'boolean', required: true },
  is_bot: { type: 'boolean', required: true },
  studio: { type: 'enum', required: true, enumValues: V2_STUDIOS, enumGroup: 'studio' },
  work_type: { type: 'enum', required: true, enumValues: V2_WORK_TYPES, enumGroup: 'work_type' },
  attribution_scope: { type: 'enum', required: false, enumValues: V2_ATTRIBUTION_SCOPES, enumGroup: 'attribution_scope' },
  device_id: { type: 'uuid', required: false, nullable: true },
  visit_id: { type: 'uuid', required: false, nullable: true },
  locale: { type: 'string', required: false, nullable: true, maxLength: 32 },
  timezone: { type: 'string', required: false, nullable: true, maxLength: 64 },
  utc_offset_minutes: { type: 'integer', required: false, nullable: true, min: -720, max: 840 },
  country: { type: 'string', required: false, nullable: true, maxLength: 2, pattern: V2_COUNTRY_RE },
  region: { type: 'string', required: false, nullable: true, maxLength: 64 },
  device_type: { type: 'enum', required: false, nullable: true, enumValues: V2_DEVICE_TYPES, enumGroup: 'device_type' },
  os: { type: 'string', required: false, nullable: true, maxLength: 32 },
  browser: { type: 'string', required: false, nullable: true, maxLength: 32 },
};

const ID_FIELD: V2FieldSpec = { type: 'string', maxLength: 128, pattern: V2_ENTITY_ID_RE };
const REQ_ID_FIELD: V2FieldSpec = { type: 'string', required: true, maxLength: 128, pattern: V2_ENTITY_ID_RE };
const SHORT_TEXT_FIELD: V2FieldSpec = { type: 'string', maxLength: 128 };
const NONNEG_INT: V2FieldSpec = { type: 'integer', min: 0 };
const REQ_NONNEG_INT: V2FieldSpec = { type: 'integer', required: true, min: 0 };

const V2_SNAKE_ENUM_RE = /^[a-z0-9]+(_[a-z0-9]+)*$/;

export const V2_EVENT_SPECS: Readonly<Record<V2EventName, V2EventSpec>> = {
  page_viewed: {
    name: 'page_viewed',
    priority: 'P0',
    emitter: 'client',
    owner: 'opendesign_client',
    requireTraceId: false,
    fields: {
      page: { type: 'enum', required: true, enumValues: V2_PAGES, enumGroup: 'page' },
      scene: { type: 'enum', enumValues: V2_PAGE_SCENES, enumGroup: 'scene' },
      work_id: ID_FIELD,
      template_id: ID_FIELD,
      share_id: ID_FIELD,
      is_owner_view: { type: 'boolean' },
      referrer_kind: { type: 'enum', enumValues: V2_REFERRER_KINDS, enumGroup: 'referrer_kind' },
      utm_source: SHORT_TEXT_FIELD,
      utm_medium: SHORT_TEXT_FIELD,
      utm_campaign: SHORT_TEXT_FIELD,
      utm_content: SHORT_TEXT_FIELD,
      utm_term: SHORT_TEXT_FIELD,
      ref_share_id: ID_FIELD,
      ref_work_id: ID_FIELD,
      referral_code: ID_FIELD,
      load_ms: NONNEG_INT,
    },
  },
  element_viewed: {
    name: 'element_viewed',
    priority: 'P1',
    emitter: 'client',
    owner: 'opendesign_client',
    requireTraceId: false,
    fields: {
      page: { type: 'enum', required: true, enumValues: V2_PAGES, enumGroup: 'page' },
      scene: { type: 'enum', enumValues: V2_PAGE_SCENES, enumGroup: 'scene' },
      area: { type: 'enum', required: true, enumValues: V2_AREAS, enumGroup: 'area', open_enum: true, pattern: V2_SNAKE_ENUM_RE, maxLength: 128 },
      element: { type: 'enum', required: true, enumValues: V2_ELEMENTS, enumGroup: 'element', open_enum: true, pattern: V2_SNAKE_ENUM_RE, maxLength: 128 },
      position: { type: 'integer', min: 1 },
      work_id: ID_FIELD,
      template_id: ID_FIELD,
      share_id: ID_FIELD,
      hook_id: { type: 'enum', enumValues: V2_HOOK_IDS, enumGroup: 'hook_id' },
      entry_id: ID_FIELD,
    },
  },
  element_clicked: {
    name: 'element_clicked',
    priority: 'P0',
    emitter: 'client',
    owner: 'opendesign_client',
    requireTraceId: false,
    fields: {
      page: { type: 'enum', required: true, enumValues: V2_PAGES, enumGroup: 'page' },
      scene: { type: 'enum', enumValues: V2_PAGE_SCENES, enumGroup: 'scene' },
      area: { type: 'enum', required: true, enumValues: V2_AREAS, enumGroup: 'area', open_enum: true, pattern: V2_SNAKE_ENUM_RE, maxLength: 128 },
      element: { type: 'enum', required: true, enumValues: V2_ELEMENTS, enumGroup: 'element', open_enum: true, pattern: V2_SNAKE_ENUM_RE, maxLength: 128 },
      position: { type: 'integer', min: 1 },
      nav_target: { type: 'enum', enumValues: V2_NAV_TARGETS, enumGroup: 'nav_target', open_enum: true, pattern: V2_SNAKE_ENUM_RE, maxLength: 128 },
      option_value: { type: 'enum', enumValues: V2_OPTION_VALUES, enumGroup: 'option_value', open_enum: true, pattern: V2_SNAKE_ENUM_RE, maxLength: 128 },
      work_id: ID_FIELD,
      template_id: ID_FIELD,
      share_id: ID_FIELD,
      hook_id: { type: 'enum', enumValues: V2_HOOK_IDS, enumGroup: 'hook_id' },
      entry_id: ID_FIELD,
    },
  },
  signin_finished: {
    name: 'signin_finished',
    priority: 'P0',
    emitter: 'server',
    owner: 'amr_server',
    requireTraceId: true,
    fields: {
      attempt_id: REQ_ID_FIELD,
      method: { type: 'enum', required: true, enumValues: V2_SIGNIN_METHODS, enumGroup: 'signin_method' },
      outcome: { type: 'enum', required: true, enumValues: V2_CLIENT_OUTCOMES, enumGroup: 'outcome' },
      failure_stage: { type: 'enum', enumValues: V2_SIGNIN_FAILURE_STAGES, enumGroup: 'signin_failure_stage' },
      failure_code: { type: 'enum', enumValues: V2_SIGNIN_FAILURE_CODES, enumGroup: 'signin_failure_code' },
      failure_category: { type: 'enum', enumValues: V2_FAILURE_CATEGORIES, enumGroup: 'failure_category' },
      is_new_account: { type: 'boolean' },
      hook_id: { type: 'enum', enumValues: V2_HOOK_IDS, enumGroup: 'hook_id' },
      entry_id: ID_FIELD,
      first_touch_utm_source: SHORT_TEXT_FIELD,
      first_touch_utm_medium: SHORT_TEXT_FIELD,
      first_touch_utm_campaign: SHORT_TEXT_FIELD,
      first_touch_utm_content: SHORT_TEXT_FIELD,
      first_touch_utm_term: SHORT_TEXT_FIELD,
      first_touch_ref_share_id: ID_FIELD,
      first_touch_ref_work_id: ID_FIELD,
      first_touch_referral_code: ID_FIELD,
      first_touch_referrer_kind: { type: 'enum', enumValues: V2_REFERRER_KINDS, enumGroup: 'referrer_kind' },
      first_touch_at: { type: 'timestamp' },
      last_touch_ref_share_id: ID_FIELD,
      last_touch_ref_work_id: ID_FIELD,
      duration_ms: REQ_NONNEG_INT,
    },
  },
  auth_journey_stage_reached: AUTH_JOURNEY_STAGE_EVENT_SPEC,
  search_finished: {
    name: 'search_finished',
    priority: 'P1',
    emitter: 'client',
    owner: 'opendesign_client',
    requireTraceId: false,
    fields: {
      search_id: REQ_ID_FIELD,
      search_scope: { type: 'enum', required: true, enumValues: V2_SEARCH_SCOPES, enumGroup: 'search_scope' },
      query_text: { type: 'string', required: true, maxLength: 100, allowFreeText: true },
      result_count: REQ_NONNEG_INT,
      filter_category: { type: 'enum', enumValues: V2_FILTER_CATEGORIES, enumGroup: 'filter_category' },
      duration_ms: REQ_NONNEG_INT,
    },
  },
  work_created: {
    name: 'work_created',
    priority: 'P0',
    emitter: 'server',
    owner: 'opendesign_server',
    requireTraceId: false,
    fields: {
      work_id: REQ_ID_FIELD,
      create_mode: { type: 'enum', required: true, enumValues: V2_CREATE_MODES, enumGroup: 'create_mode' },
      template_id: ID_FIELD,
      source_work_id: ID_FIELD,
      ref_share_id: ID_FIELD,
      chat_id: ID_FIELD,
      caller: { type: 'enum', required: true, enumValues: V2_CALLERS, enumGroup: 'caller' },
      client_app: { type: 'enum', enumValues: V2_CLIENT_APPS, enumGroup: 'client_app' },
    },
  },
  work_usable_reached: {
    name: 'work_usable_reached',
    priority: 'P0',
    emitter: 'server',
    owner: 'opendesign_server',
    requireTraceId: false,
    fields: {
      work_id: REQ_ID_FIELD,
      usable_seq: { type: 'integer', required: true, min: 1 },
      verification: { type: 'enum', required: true, enumValues: V2_USABLE_VERIFICATIONS, enumGroup: 'verification' },
      has_manual_edit: { type: 'boolean' },
      chat_id: ID_FIELD,
      turn_id: ID_FIELD,
      since_created_ms: REQ_NONNEG_INT,
    },
  },
  work_load_finished: {
    name: 'work_load_finished',
    priority: 'P1',
    emitter: 'client',
    owner: 'opendesign_client',
    requireTraceId: true,
    fields: {
      load_id: REQ_ID_FIELD,
      work_id: REQ_ID_FIELD,
      load_scene: { type: 'enum', required: true, enumValues: V2_WORK_LOAD_SCENES, enumGroup: 'load_scene' },
      share_id: ID_FIELD,
      is_owner_view: { type: 'boolean' },
      outcome: { type: 'enum', required: true, enumValues: V2_CLIENT_OUTCOMES, enumGroup: 'outcome' },
      failure_code: { type: 'enum', enumValues: V2_WORK_LOAD_FAILURE_CODES, enumGroup: 'work_load_failure_code' },
      failure_category: { type: 'enum', enumValues: V2_FAILURE_CATEGORIES, enumGroup: 'failure_category' },
      duration_ms: REQ_NONNEG_INT,
    },
  },
  turn_finished: {
    name: 'turn_finished',
    priority: 'P0',
    emitter: 'server',
    owner: 'opendesign_server',
    requireTraceId: true,
    fields: {
      turn_id: REQ_ID_FIELD,
      chat_id: REQ_ID_FIELD,
      work_id: ID_FIELD,
      turn_index: { type: 'integer', required: true, min: 1 },
      outcome: { type: 'enum', required: true, enumValues: V2_OUTCOMES, enumGroup: 'outcome' },
      failure_stage: { type: 'enum', enumValues: V2_TURN_FAILURE_STAGES, enumGroup: 'turn_failure_stage' },
      failure_code: { type: 'enum', enumValues: V2_TURN_FAILURE_CODES, enumGroup: 'turn_failure_code' },
      failure_category: { type: 'enum', enumValues: V2_FAILURE_CATEGORIES, enumGroup: 'failure_category' },
      is_work_modified: { type: 'boolean', required: true },
      is_usable_after_turn: { type: 'boolean', required: true },
      is_work_usable_before_turn: { type: 'boolean', required: true },
      duration_ms: REQ_NONNEG_INT,
      first_output_ms: NONNEG_INT,
      tool_call_count: REQ_NONNEG_INT,
      tool_failure_count: REQ_NONNEG_INT,
      tool_sequence: { type: 'array<enum>', enumValues: V2_CANONICAL_TOOL_NAMES, enumGroup: 'tool_name', maxItems: 20 },
      attachment_count: REQ_NONNEG_INT,
      attachment_kinds: { type: 'array<enum>', enumValues: V2_ATTACHMENT_KINDS, enumGroup: 'attachment_kind', maxItems: 6 },
      model_id: SHORT_TEXT_FIELD,
      input_tokens: NONNEG_INT,
      cached_input_tokens: NONNEG_INT,
      output_tokens: NONNEG_INT,
      is_context_compacted: { type: 'boolean' },
      channel_platform: { type: 'enum', enumValues: V2_CHANNEL_PLATFORMS, enumGroup: 'channel_platform' },
    },
  },
  tool_call_finished: {
    name: 'tool_call_finished',
    priority: 'P1',
    emitter: 'server',
    owner: 'opendesign_server',
    requireTraceId: true,
    fields: {
      tool_call_id: REQ_ID_FIELD,
      turn_id: ID_FIELD,
      chat_id: ID_FIELD,
      work_id: ID_FIELD,
      tool_name: { type: 'enum', required: true, enumValues: V2_CANONICAL_TOOL_NAMES, enumGroup: 'tool_name' },
      caller: { type: 'enum', required: true, enumValues: V2_CALLERS, enumGroup: 'caller' },
      client_app: { type: 'enum', enumValues: V2_CLIENT_APPS, enumGroup: 'client_app' },
      client_app_raw: { type: 'string', maxLength: 32 },
      is_internal_probe: { type: 'boolean', required: true },
      outcome: { type: 'enum', required: true, enumValues: V2_OUTCOMES, enumGroup: 'outcome' },
      failure_code: { type: 'enum', enumValues: V2_TOOL_FAILURE_CODES, enumGroup: 'tool_failure_code' },
      failure_category: { type: 'enum', enumValues: V2_FAILURE_CATEGORIES, enumGroup: 'failure_category' },
      duration_ms: REQ_NONNEG_INT,
    },
  },
  generation_finished: {
    name: 'generation_finished',
    priority: 'P0',
    emitter: 'server',
    owner: 'opendesign_server',
    requireTraceId: true,
    fields: {
      generation_id: REQ_ID_FIELD,
      attempt_no: { type: 'integer', required: true, min: 1 },
      modality: { type: 'enum', required: true, enumValues: V2_MODALITIES, enumGroup: 'modality' },
      model_id: { type: 'string', required: true, maxLength: 128 },
      model_provider: { type: 'string', required: true, maxLength: 64 },
      capability_id: { type: 'string', maxLength: 64 },
      billing_route: { type: 'enum', required: true, enumValues: V2_BILLING_ROUTES, enumGroup: 'billing_route' },
      caller: { type: 'enum', required: true, enumValues: V2_CALLERS, enumGroup: 'caller' },
      client_app: { type: 'enum', enumValues: V2_CLIENT_APPS, enumGroup: 'client_app' },
      outcome: { type: 'enum', required: true, enumValues: V2_OUTCOMES, enumGroup: 'outcome' },
      failure_stage: { type: 'enum', enumValues: V2_GENERATION_FAILURE_STAGES, enumGroup: 'generation_failure_stage' },
      failure_code: { type: 'enum', enumValues: V2_GENERATION_FAILURE_CODES, enumGroup: 'generation_failure_code' },
      failure_category: { type: 'enum', enumValues: V2_FAILURE_CATEGORIES, enumGroup: 'failure_category' },
      upstream_error_code: { type: 'string', maxLength: 64, pattern: V2_SNAKE_ENUM_RE },
      error_code: { type: 'string', maxLength: 64, pattern: V2_SNAKE_ENUM_RE }, invalid_field: { type: 'string', maxLength: 64, pattern: V2_SNAKE_ENUM_RE }, error_reason: { type: 'string', maxLength: 64, pattern: V2_SNAKE_ENUM_RE },
      duration_ms: REQ_NONNEG_INT,
      queue_ms: NONNEG_INT,
      work_id: ID_FIELD,
      chat_id: ID_FIELD,
      turn_id: ID_FIELD,
    },
  },
  export_finished: {
    name: 'export_finished',
    priority: 'P1',
    emitter: 'server',
    owner: 'opendesign_server',
    requireTraceId: true,
    fields: {
      export_id: REQ_ID_FIELD,
      attempt_no: { type: 'integer', required: true, min: 1 },
      work_id: REQ_ID_FIELD,
      format: { type: 'enum', required: true, enumValues: V2_EXPORT_FORMATS, enumGroup: 'export_format' },
      has_manual_edit: { type: 'boolean' },
      chat_id: ID_FIELD,
      caller: { type: 'enum', required: true, enumValues: V2_CALLERS, enumGroup: 'caller' },
      client_app: { type: 'enum', enumValues: V2_CLIENT_APPS, enumGroup: 'client_app' },
      outcome: { type: 'enum', required: true, enumValues: V2_OUTCOMES, enumGroup: 'outcome' },
      failure_stage: { type: 'enum', enumValues: V2_EXPORT_FAILURE_STAGES, enumGroup: 'export_failure_stage' },
      failure_code: { type: 'enum', enumValues: V2_EXPORT_FAILURE_CODES, enumGroup: 'export_failure_code' },
      failure_category: { type: 'enum', enumValues: V2_FAILURE_CATEGORIES, enumGroup: 'failure_category' },
      duration_ms: REQ_NONNEG_INT,
    },
  },
  share_created: {
    name: 'share_created',
    priority: 'P1',
    emitter: 'server',
    owner: 'opendesign_server',
    requireTraceId: false,
    fields: {
      share_id: REQ_ID_FIELD,
      work_id: REQ_ID_FIELD,
      share_target: { type: 'enum', required: true, enumValues: V2_SHARE_TARGETS, enumGroup: 'share_target' },
      is_regenerated: { type: 'boolean', required: true },
      caller: { type: 'enum', required: true, enumValues: V2_CALLERS, enumGroup: 'caller' },
      client_app: { type: 'enum', enumValues: V2_CLIENT_APPS, enumGroup: 'client_app' },
    },
  },
  feedback_submitted: {
    name: 'feedback_submitted',
    priority: 'P1',
    emitter: 'server',
    owner: 'opendesign_server',
    requireTraceId: false,
    fields: {
      submission_id: REQ_ID_FIELD,
      feedback_id: REQ_ID_FIELD,
      feedback_scene: { type: 'enum', required: true, enumValues: V2_FEEDBACK_SCENES, enumGroup: 'feedback_scene' },
      action: { type: 'enum', required: true, enumValues: V2_FEEDBACK_ACTIONS, enumGroup: 'feedback_action' },
      rating: { type: 'enum', enumValues: V2_FEEDBACK_RATINGS, enumGroup: 'feedback_rating' },
      score: { type: 'integer', min: 0, max: 10 },
      reason_tags: { type: 'array<enum>', enumValues: V2_FEEDBACK_REASON_TAGS, enumGroup: 'feedback_reason_tag', maxItems: 10 },
      has_note: { type: 'boolean', required: true },
      work_id: ID_FIELD,
      chat_id: ID_FIELD,
      turn_id: ID_FIELD,
      export_id: ID_FIELD,
    },
  },
  turn_labeled: {
    name: 'turn_labeled',
    priority: 'P1',
    emitter: 'offline',
    owner: 'opendesign_offline',
    requireTraceId: false,
    fields: {
      turn_id: REQ_ID_FIELD,
      chat_id: REQ_ID_FIELD,
      work_id: ID_FIELD,
      intent_stage: { type: 'enum', required: true, enumValues: V2_INTENT_STAGES, enumGroup: 'intent_stage' },
      work_sub_category: { type: 'enum', enumValues: V2_WORK_SUB_CATEGORIES, enumGroup: 'work_sub_category' },
      is_correction: { type: 'boolean', required: true },
      correction_kind: { type: 'enum', enumValues: V2_CORRECTION_KINDS, enumGroup: 'correction_kind' },
      failure_type: { type: 'enum', required: true, enumValues: V2_LABEL_FAILURE_TYPES, enumGroup: 'label_failure_type' },
      has_unmet_template_need: { type: 'boolean', required: true },
      label_version: { type: 'string', required: true, maxLength: 32 },
      label_model_id: { type: 'string', required: true, maxLength: 128 },
      label_confidence: { type: 'number', min: 0, max: 1 },
      sample_reason: { type: 'enum', required: true, enumValues: V2_SAMPLE_REASONS, enumGroup: 'sample_reason' },
      sample_weight: { type: 'number', required: true, min: 1 },
    },
  },
  checkout_finished: {
    name: 'checkout_finished',
    priority: 'P1',
    emitter: 'server',
    owner: 'amr_server',
    requireTraceId: true,
    fields: {
      checkout_id: REQ_ID_FIELD,
      checkout_kind: { type: 'enum', required: true, enumValues: V2_CHECKOUT_KINDS, enumGroup: 'checkout_kind' },
      plan_tier_target: { type: 'enum', enumValues: V2_PLAN_TIER_TARGETS, enumGroup: 'plan_tier_target' },
      billing_cycle: { type: 'enum', required: true, enumValues: V2_BILLING_CYCLES, enumGroup: 'billing_cycle' },
      amount_usd: { type: 'number', required: true, min: 0 },
      hook_id: { type: 'enum', enumValues: V2_HOOK_IDS, enumGroup: 'hook_id' },
      entry_id: ID_FIELD,
      outcome: { type: 'enum', required: true, enumValues: V2_CLIENT_OUTCOMES, enumGroup: 'outcome' },
      failure_code: { type: 'enum', enumValues: V2_CHECKOUT_FAILURE_CODES, enumGroup: 'checkout_failure_code' },
      failure_category: { type: 'enum', enumValues: V2_FAILURE_CATEGORIES, enumGroup: 'failure_category' },
      duration_ms: REQ_NONNEG_INT,
    },
  },
};

/**
 * Generates a deterministic RFC-4122-shaped v5 UUID from an event name and business keys.
 * Stable across retries, restarts, and environments (Node & Browser).
 */
export function deterministicV2EventId(
  eventName: V2EventName,
  ...businessKeys: ReadonlyArray<string | number>
): string {
  const material = `opendesign:v2:${eventName}:${businessKeys.map((k) => String(k)).join(':')}`;
  const hash = sha256Bytes(material);
  const b = hash.slice(0, 16);
  b[6] = (b[6] & 0x0f) | 0x50; // version 5
  b[8] = (b[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = Array.from(b, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function generateRandomUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function sanitizeAppCommit(raw: string | null | undefined): string {
  if (raw) {
    const match = raw.trim().toLowerCase().match(/[0-9a-f]{7}/);
    if (match) return match[0];
  }
  return '0000000';
}

const CREDENTIAL_TOKEN_BODY_SOURCE =
  '(?:om_hu_[A-Za-z0-9_-]{43}|om_pat_[A-Za-z0-9_-]{8,}|(?:sk|pk|rk|SK|PK|RK|pat|PAT)[_-][A-Za-z0-9_-]{6,}|(?:ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{6,}|github_pat_[A-Za-z0-9_]{6,}|ph[cx]_[A-Za-z0-9]{12,}|xox[baprs]-[A-Za-z0-9-]{6,}|AIza[0-9A-Za-z_-]{16,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{4,}\\.[A-Za-z0-9_-]{4,}(?:\\.[A-Za-z0-9_-]+)?)';
const CREDENTIAL_TOKEN_RE = new RegExp(`(?<![A-Za-z0-9_])${CREDENTIAL_TOKEN_BODY_SOURCE}`);
const CREDENTIAL_TOKEN_REPLACE_RE = new RegExp(`(?<![A-Za-z0-9_])${CREDENTIAL_TOKEN_BODY_SOURCE}`, 'g');
const BEARER_TOKEN_RE = /(?<![A-Za-z0-9_])bearer\s+\S+/i;
const BEARER_TOKEN_REPLACE_RE = /(?<![A-Za-z0-9_])bearer\s+\S+/gi;
const LUHN_CANDIDATE_RE = /(?<![A-Za-z0-9-])\d(?:[ -]?\d){12,18}(?![A-Za-z0-9-])/g;

function passesLuhnCheck(digits: string): boolean {
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = digits.charCodeAt(i) - 48;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

function containsLuhnCreditCard(value: string): boolean {
  if (V2_UUID_RE.test(value.trim())) return false;
  const matches = value.match(LUHN_CANDIDATE_RE);
  if (!matches) return false;
  for (const candidate of matches) {
    const digits = candidate.replace(/\D/g, '');
    if (digits.length >= 13 && digits.length <= 19 && passesLuhnCheck(digits)) {
      return true;
    }
  }
  return false;
}

function containsSensitiveCredentialOrCard(value: string): boolean {
  return CREDENTIAL_TOKEN_RE.test(value) || BEARER_TOKEN_RE.test(value) || containsLuhnCreditCard(value);
}

export function sanitizeV2EntityId(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 128) return undefined;
  if (!V2_ENTITY_ID_RE.test(trimmed)) return undefined;
  if (/https?:\/\//i.test(trimmed)) return undefined;
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(trimmed)) return undefined;
  if (containsSensitiveCredentialOrCard(trimmed)) return undefined;
  return trimmed;
}

/** Converts bounded catalog keys to open-enum values without accepting free text. */
export function sanitizeSnakeEnum(raw: string | null | undefined): string | undefined {
  const id = sanitizeV2EntityId(raw);
  if (!id || /^www\./i.test(id) || !/^[A-Za-z0-9_.-]+$/.test(id)) return undefined;
  const normalized = id.toLowerCase().replace(/[_.-]+/g, '_').replace(/^_+|_+$/g, '');
  return V2_SNAKE_ENUM_RE.test(normalized) && !containsSensitiveCredentialOrCard(normalized)
    ? normalized
    : undefined;
}

/** Normalizes bounded upstream error codes (or `http_<status>` fallbacks) to <=64-char snake_case. */
export function sanitizeV2UpstreamErrorCode(raw: string | null | undefined): string | undefined {
  const normalized = sanitizeSnakeEnum(raw);
  if (!normalized || normalized.length > 64) return undefined;
  return normalized;
}

/** Normalizes bounded capability IDs (such as kebab-case catalog slugs) to <=64-char snake_case. */
export function sanitizeV2CapabilityId(raw: string | null | undefined): string | undefined {
  const normalized = sanitizeSnakeEnum(raw);
  if (!normalized || normalized.length > 64) return undefined;
  return normalized;
}

export function canonicalV2TurnId(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const direct = sanitizeV2EntityId(trimmed);
  if (direct) return direct;
  if (trimmed.length > 128 && V2_ENTITY_ID_RE.test(trimmed) && !/https?:\/\//i.test(trimmed)) {
    return `turn_${deterministicV2EventId('turn_finished', 'turn_id', trimmed)}`;
  }
  return undefined;
}

/**
 * Resolves a UI turn identifier (typically a user message UUID) to the canonical Tracking v2
 * `turn_id` recorded in `tracking_turn_runs` and `TurnColdArchiveRecord` (for example
 * `og-turn:<chatId>:<requestId>` on Pilot turns).
 */
export function resolveCanonicalFeedbackTurnId(input: {
  readonly rawTurnId: string;
  readonly messages?: ReadonlyArray<{
    readonly id: string;
    readonly role: string;
    readonly trackingTurnId?: string;
  }>;
  readonly activeTurnUserMessageId?: string;
  readonly activeV2TurnId?: string;
  readonly activePilotRequestId?: string;
}): string {
  const trimmed = input.rawTurnId.trim();
  const matchedUserMessage = input.messages?.find(
    (message) => message.role === 'user' && message.id === trimmed,
  );
  const fromMessage = canonicalV2TurnId(matchedUserMessage?.trackingTurnId);
  if (fromMessage) return fromMessage;
  if (input.activeTurnUserMessageId === trimmed) {
    const fromActive = canonicalV2TurnId(input.activeV2TurnId);
    if (fromActive) return fromActive;
  }
  if (input.activePilotRequestId && input.messages) {
    const latestUserMessage = [...input.messages].reverse().find((message) => message.role === 'user');
    if (latestUserMessage?.id === trimmed) {
      const fromPilot = canonicalV2TurnId(input.activePilotRequestId);
      if (fromPilot) return fromPilot;
    }
  }
  return canonicalV2TurnId(trimmed) ?? trimmed;
}

/**
 * Evaluates whether all playtest client reports passed assertions and had zero console errors.
 * `assertions` is an array of per-check objects (`{ name, passed, ... }`), so every element must pass.
 */
export function didPlaytestClientsPass(
  clients: ReadonlyArray<{ assertions?: unknown; consoleErrors?: readonly unknown[] }>,
): boolean {
  if (!Array.isArray(clients) || clients.length === 0) return false;
  return clients.every((client) => {
    const assertions = client.assertions;
    const assertionsPassed = Array.isArray(assertions)
      ? assertions.every((a) => (a as { passed?: boolean } | null | undefined)?.passed !== false)
      : true;
    const consoleErrors = Array.isArray(client.consoleErrors) ? client.consoleErrors : [];
    return assertionsPassed && consoleErrors.length === 0;
  });
}

export function sanitizeV2Uuid(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toLowerCase();
  return V2_UUID_RE.test(trimmed) ? trimmed : undefined;
}

export function sanitizeV2ShortText(raw: string | null | undefined, maxLength = 128): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLength) return undefined;
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return undefined;
  }
  if (trimmed.includes('@') || /https?:\/\//i.test(trimmed)) return undefined;
  if (containsSensitiveCredentialOrCard(trimmed)) return undefined;
  return trimmed;
}

/**
 * Sanitizes `search_finished.query_text` (the ONLY allowed free-text field in v2):
 * strips emails, URLs, secret-like tokens, long digit runs (phones/cards), and control chars,
 * collapses whitespace, and caps length at 100 chars.
 */
export function sanitizeSearchQuery(raw: string | null | undefined): string {
  if (!raw) return '';
  let text = raw
    // Strip control characters
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    // Strip URLs
    .replace(/https?:\/\/\S+/gi, '[url]')
    // Strip emails
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    // Strip Bearer tokens
    .replace(BEARER_TOKEN_REPLACE_RE, '[redacted]')
    // Strip all primary credential, PAT, API key, and JWT patterns (including adjacent to non-ASCII text)
    .replace(CREDENTIAL_TOKEN_REPLACE_RE, '[redacted]')
    // Strip Luhn credit card numbers explicitly before generic long-digit redaction
    .replace(LUHN_CANDIDATE_RE, (candidate) => {
      const digits = candidate.replace(/\D/g, '');
      return digits.length >= 13 && digits.length <= 19 && passesLuhnCheck(digits) ? '[redacted]' : candidate;
    })
    // Strip remaining long digit sequences (phone / ID numbers >= 7 digits)
    .replace(/(?:\+?\d[\d\s-]{6,}\d)/g, '[num]')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > 100) {
    text = text.slice(0, 100).trimEnd();
  }
  return text;
}

export function classifyReferrerKind(
  referrer: string | null | undefined,
  internalHosts: readonly string[] = ['open-design.ai', 'open-design.app', 'opendesign.ai', 'localhost', '127.0.0.1'],
): V2ReferrerKind {
  if (!referrer) return 'direct';
  const trimmed = referrer.trim();
  if (!trimmed) return 'direct';
  let host: string;
  try {
    host = new URL(trimmed).hostname.toLowerCase();
  } catch {
    return 'other';
  }
  if (!host) return 'direct';
  for (const internal of internalHosts) {
    const clean = internal.toLowerCase().replace(/^\./, '');
    if (host === clean || host.endsWith(`.${clean}`)) return 'internal';
  }
  if (
    host === 'weixin.qq.com' ||
    host.endsWith('.weixin.qq.com') ||
    host === 'mp.weixin.qq.com' ||
    host === 'wechat.com' ||
    host.endsWith('.wechat.com')
  ) {
    return 'wechat';
  }
  if (
    host === 'x.com' ||
    host.endsWith('.x.com') ||
    host === 'twitter.com' ||
    host.endsWith('.twitter.com') ||
    host === 't.co'
  ) {
    return 'x';
  }
  if (host === 'discord.com' || host.endsWith('.discord.com') || host === 'discord.gg') {
    return 'discord';
  }
  if (host === 'reddit.com' || host.endsWith('.reddit.com') || host === 'redd.it') {
    return 'reddit';
  }
  if (/(^|\.)(google|bing|baidu|duckduckgo|yahoo|yandex|sogou|so)\.[a-z.]+$/.test(host)) {
    return 'search';
  }
  return 'other';
}

const LEGACY_HOOK_MAP: Readonly<Record<string, V2HookId>> = {
  // OpenDesign entitlement-hooks.ts & AMR attribution sources
  free_limit_gate: 'free_limit_gate',
  studio_free_gate: 'free_limit_gate',
  studio_free_gate_modal: 'free_limit_gate',
  studio_free_gate_inline: 'free_limit_gate',
  chat_preflight_amr_hint: 'free_limit_gate',
  chat_preflight_amr_continue: 'free_limit_gate',
  insufficient_balance_gate: 'insufficient_balance_gate',
  credits_gate: 'insufficient_balance_gate',
  low_credits_banner: 'insufficient_balance_gate',
  chat_balance_gate_upgrade: 'insufficient_balance_gate',
  home_balance_gate_upgrade: 'insufficient_balance_gate',
  chat_balance_gate_sign_in: 'insufficient_balance_gate',
  home_balance_gate_sign_in: 'insufficient_balance_gate',
  chat_low_balance_warn_recharge: 'insufficient_balance_gate',
  home_low_balance_warn_recharge: 'insufficient_balance_gate',
  chat_error_recharge: 'insufficient_balance_gate',
  generation_preview_recharge: 'insufficient_balance_gate',
  plan_tier_gate: 'plan_tier_gate',
  plus_upgrade_gate: 'plan_tier_gate',
  plus_upgrade_banner: 'plan_tier_gate',
  studio_plus_gate: 'plan_tier_gate',
  chat_error_upgrade: 'plan_tier_gate',
  settings_amr_upgrade: 'plan_tier_gate',
  inline_amr_upgrade: 'plan_tier_gate',
  avatar_amr_upgrade: 'plan_tier_gate',
  artifact_success_upgrade: 'artifact_upgrade',
  home_artifact_upgrade: 'artifact_upgrade',
  deepseek_unpaid_modal: 'model_switcher_gate',
  deepseek_workbench_badge: 'model_switcher_gate',
  deepseek_model_switcher_upgrade: 'model_switcher_gate',
  inline_model_switcher_amr_row: 'model_switcher_gate',
  landing_pricing_personal_plan: 'pricing_cta',
  landing_pricing_team_plan: 'pricing_cta',
  vela_pricing_personal_plan: 'pricing_cta',
  landing_pricing_recharge: 'recharge_prompt',
  landing_header_account: 'header_signin',
  header_sign_in: 'header_signin',
  onboarding_amr_card: 'onboarding_signin',
  onboarding_amr_sign_in_continue: 'onboarding_signin',
  settings_amr_authorize: 'settings_signin',
  settings_amr_console: 'settings_signin',
  settings_amr_agent_card: 'settings_signin',
  settings_amr_install: 'settings_signin',
  avatar_amr_console: 'settings_signin',
  avatar_amr_agent_card: 'settings_signin',
  cms_campaign_primary_cta: 'campaign_cta',
  landing_home_banner: 'campaign_cta',
  landing_home_modal: 'campaign_cta',
  vela_magi2_modal: 'campaign_cta',
  vela_magi2_banner: 'campaign_cta',
  black_friday_hero: 'campaign_cta',
  entitlement_promo_modal: 'campaign_cta',
  magi2_launch_modal: 'campaign_cta',
  bf_banner: 'campaign_cta',
  bf_hero: 'campaign_cta',
  bf_hub: 'campaign_cta',
  bf_modal_image: 'campaign_cta',
  bf_modal_discount: 'campaign_cta',
  yearend_modal: 'campaign_cta',
  explore_bf_hero: 'campaign_cta',
  explore_bf_grid: 'campaign_cta',
  model_hub_bf_pill: 'campaign_cta',
  model_hub_upgrade: 'plan_tier_gate',
  model_hub_signin: 'onboarding_signin',
  model_picker_upgrade: 'model_switcher_gate',
  header_pricing: 'pricing_cta',
  balance_gate_topup: 'insufficient_balance_gate',
  failure_card_topup: 'insufficient_balance_gate',
  failure_card_billing_attention: 'insufficient_balance_gate',
  failure_card_concurrency: 'plan_tier_gate',
  concurrency_gate_upgrade: 'plan_tier_gate',
  studio_res_gate: 'plan_tier_gate',
  failure_card_tier_upgrade: 'plan_tier_gate',
  game_publish_unlisted_upgrade: 'plan_tier_gate',
  agent_media_gate: 'free_limit_gate',
  private_link_gate: 'free_limit_gate',
  cloud_export: 'free_limit_gate',
  template_prep_ai_media: 'free_limit_gate',
  export_done_upsell: 'artifact_upgrade',
  ...creationHooks,
  community_signin: 'onboarding_signin',
  game_remix_signin: 'share_remix',
  settings_subscription: 'workspace_upgrade',
  mcp_oauth: 'cli_login', mcp_balance_low: 'insufficient_balance_gate', mcp_plan_upgrade: 'plan_tier_gate',
  session_expired_401: 'other_hook',
  silent_sync: 'other_hook',
  game_publish_signin: 'other_hook',
  game_publish_panel_signin: 'other_hook',
  game_publish_failed_signin: 'other_hook',
  game_publish_post_signin: 'other_hook',
  game_publish_telegram_signin: 'other_hook',
  cloud_share_signin: 'other_hook',
  openmotion_manage_subscription: 'workspace_upgrade',
  onetap: 'onetap_prompt',
  onetap_prompt: 'onetap_prompt',
  google_onetap: 'onetap_prompt',
  share_remix: 'share_remix',
  share_make_one_like_this: 'share_remix',
};

const HOOK_ID_SET: ReadonlySet<string> = new Set(V2_HOOK_IDS);
export function normalizeHookId(raw: string | null | undefined): V2HookId | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (HOOK_ID_SET.has(normalized)) return normalized as V2HookId;
  return Object.hasOwn(LEGACY_HOOK_MAP, normalized) ? LEGACY_HOOK_MAP[normalized] : undefined;
}

export function normalizeWorkType(raw: string | null | undefined): V2WorkType {
  if (!raw) return 'none';
  const norm = raw.trim().toLowerCase();
  if ((V2_WORK_TYPES as readonly string[]).includes(norm)) return norm as V2WorkType;
  if (norm === 'video' || norm === 'openmotion' || norm === 'animation') return 'motion';
  if (norm === 'opengame' || norm === 'playable') return 'game';
  if (norm === 'slides' || norm === 'deck' || norm === 'presentation') return 'ppt';
  if (norm === 'web' || norm === 'landing') return 'website';
  if (norm === 'graphic' || norm === 'poster') return 'design';
  return 'other';
}

export function normalizeStudio(raw: string | null | undefined): V2Studio {
  if (!raw) return 'none';
  const norm = raw.trim().toLowerCase();
  if ((V2_STUDIOS as readonly string[]).includes(norm)) return norm as V2Studio;
  if (norm === 'opengame' || norm === 'games') return 'game';
  if (norm === 'openmotion' || norm === 'video' || norm === 'cinema' || norm === 'sound' || norm === 'audio' || norm === 'ads' || norm === 'openads' || norm === 'open_ads' || norm === 'marketing' || norm === 'ad_studio' || norm === 'short-drama' || norm === 'shortdrama' || norm === 'short_drama' || norm === 'drama' || norm === 'tv' || norm === 'opentv') return 'motion';
  if (norm === 'opendesign' || norm === 'open_design' || norm === 'image') return 'design';
  if (norm === 'agent' || norm === 'chat' || norm === 'super-agent' || norm === 'pilot') return 'super_agent';
  if (norm === 'personal-agent' || norm === 'personal_agent') return 'odi';
  return 'none';
}

export function normalizeClientApp(raw: string | null | undefined): {
  clientApp: V2ClientApp;
  clientAppRaw?: string;
} {
  if (!raw) return { clientApp: 'other' };
  const lower = raw.trim().toLowerCase();
  if (!lower) return { clientApp: 'other' };
  if (lower.includes('claude')) return { clientApp: 'claude' };
  if (lower.includes('codex')) return { clientApp: 'codex' };
  if (lower.includes('cursor')) return { clientApp: 'cursor' };
  if (lower.includes('opencode') || lower.includes('open-code')) return { clientApp: 'opencode' };
  if (lower.includes('antigravity')) return { clientApp: 'antigravity' };
  if (lower.includes('workbuddy')) return { clientApp: 'workbuddy' };
  if (lower.includes('windsurf') || lower.includes('codeium')) return { clientApp: 'windsurf' };
  const cleaned = lower.replace(/[^a-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 32);
  return cleaned ? { clientApp: 'other', clientAppRaw: cleaned } : { clientApp: 'other' };
}

export const LOCAL_AGENT_UTM_SOURCE = 'local_agent' as const;

export type LocalAgentUtmMedium = 'mcp' | 'connect_guide';

export type LocalAgentUtmContent =
  | 'game_studio'
  | 'design_studio'
  | 'tv_studio'
  | 'motion_editor'
  | 'templates'
  | 'providers'
  | 'explore'
  | 'connect_guide';

export interface LocalAgentUtmOptions {
  readonly clientName?: string | null;
  readonly medium: LocalAgentUtmMedium;
  readonly content?: LocalAgentUtmContent;
}

/**
 * Resolves a safe, low-cardinality `utm_campaign` token identifying the external
 * local agent that generated or opened a Cloud URL:
 * - Mainstream agents map to their canonical `V2ClientApp` bucket (`claude`, `codex`, `workbuddy`, ...).
 * - Emerging/unlisted agents retain their cleaned lowercase raw token (max 32 chars) so they remain segmentable.
 * - Empty, malformed, or PII/credential-like values fall back to `'other'`.
 */
export function resolveLocalAgentUtmCampaign(rawClient: string | null | undefined): string {
  if (!rawClient) return 'other';
  const trimmed = rawClient.trim();
  if (!trimmed || containsDisallowedPiiOrUrl(trimmed)) return 'other';
  const normalized = normalizeClientApp(trimmed);
  if (normalized.clientApp !== 'other') return normalized.clientApp;
  return normalized.clientAppRaw ?? 'other';
}

const RELATIVE_URL_SENTINEL_ORIGIN = 'https://utm.local';

/**
 * Appends standardized `utm_source=local_agent` attribution query parameters to
 * a Cloud Web URL (absolute or root-relative) without overwriting any existing
 * `utm_*` parameters and while preserving existing query parameters and `#hash` fragments.
 */
export function appendLocalAgentUtm(rawUrl: string, options: LocalAgentUtmOptions): string {
  if (!rawUrl) return rawUrl;
  const isRootRelative = rawUrl.startsWith('/') && !rawUrl.startsWith('//');
  let parsed: URL;
  try {
    parsed = isRootRelative ? new URL(rawUrl, RELATIVE_URL_SENTINEL_ORIGIN) : new URL(rawUrl);
  } catch {
    return rawUrl;
  }

  // Treat an existing `utm_source` as an atomic caller-owned attribution tuple
  // so foreign campaigns (e.g. `utm_source=twitter`) are never mixed with local-agent tags.
  if (parsed.searchParams.has('utm_source')) {
    return isRootRelative ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.href;
  }

  const campaign = resolveLocalAgentUtmCampaign(options.clientName);
  parsed.searchParams.set('utm_source', LOCAL_AGENT_UTM_SOURCE);
  if (!parsed.searchParams.has('utm_medium')) {
    parsed.searchParams.set('utm_medium', options.medium);
  }
  if (!parsed.searchParams.has('utm_campaign')) {
    parsed.searchParams.set('utm_campaign', campaign);
  }
  if (options.content && !parsed.searchParams.has('utm_content')) {
    parsed.searchParams.set('utm_content', options.content);
  }

  return isRootRelative ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.href;
}

const TOOL_NAME_SET: ReadonlySet<string> = new Set(V2_CANONICAL_TOOL_NAMES);
export function normalizeToolName(raw: string | null | undefined): V2CanonicalToolName {
  if (!raw) return 'other_tool';
  const lower = raw.trim().toLowerCase().replace(/^mcp__[^_]+__/, '');
  if (TOOL_NAME_SET.has(lower)) return lower as V2CanonicalToolName;
  if (lower.startsWith('opendesign_init') || lower.includes('project_init') || lower.includes('create_game')) return 'opendesign_init';
  if (lower.startsWith('opendesign_read') || lower === 'opendesign_file_read' || lower === 'read' || lower === 'read_file' || lower === 'cat') return 'file_read';
  if (lower.startsWith('opendesign_edit') || lower === 'edit' || lower === 'edit_file' || lower === 'patch_file') return 'file_edit';
  if (lower === 'opendesign_file_write' || lower === 'write' || lower === 'write_file' || lower === 'create_file') return 'file_write';
  if (lower === 'bash' || lower === 'shell' || lower === 'exec' || lower === 'run_command' || lower === 'terminal') return 'shell_exec';
  if (lower === 'grep' || lower === 'glob' || lower === 'find' || lower === 'search_files' || lower === 'ls') return 'file_search';
  if (lower.includes('playtest')) return 'playtest_verify';
  if (lower.startsWith('opendesign_verify') || lower.includes('verify')) return 'opendesign_verify';
  if (lower.startsWith('opendesign_studio_action') || lower === 'openmotion_game_customize') return 'opendesign_studio_action';
  if (lower.startsWith('opendesign_media') || lower.startsWith('openmotion_media') || lower.includes('generate_media') || lower.includes('generate_image') || lower.includes('generate_video') || lower.includes('generate_audio') || lower.includes('generate_3d') || lower.includes('media_gen')) return 'media_generate';
  if (lower === 'opendesign_image_import' || lower.startsWith('opendesign_assets') || lower.includes('asset')) return 'asset_manage';
  if (lower.startsWith('opendesign_templates') || lower.includes('template') || lower.includes('_skill') || lower === 'openmotion_design_catalog') return 'opendesign_templates';
  if (lower.startsWith('opendesign_export') || lower.includes('render') || lower.includes('export')) return 'render_export';
  if (lower.startsWith('opendesign_publish') || lower === 'openmotion_game_wechat' || lower.includes('publish') || lower.includes('share')) return 'web_publish';
  if (lower === 'opendesign_present' || lower.includes('preview') || lower.includes('browser') || lower.includes('screenshot')) return 'browser_preview';
  if (lower === 'opendesign_image_search' || lower === 'openmotion_game_community') return 'opendesign_search';
  if (lower.includes('web_search') || lower.includes('search_web')) return 'web_search';
  if (lower.includes('web_fetch') || lower.includes('fetch_url')) return 'web_fetch';
  if (lower.includes('project')) return 'project_manage';
  return 'other_tool';
}

export interface V2ValidationResult {
  ok: boolean;
  errors: string[];
}

function containsDisallowedPiiOrUrl(value: string): boolean {
  if (/https?:\/\//i.test(value)) return true;
  if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(value)) return true;
  if (containsSensitiveCredentialOrCard(value)) return true;
  return false;
}

function validateFieldValue(
  key: string,
  value: unknown,
  spec: V2FieldSpec,
  errors: string[],
): void {
  if (value === undefined) {
    if (spec.required) errors.push(`missing required field: ${key}`);
    return;
  }
  if (value === null) {
    if (!spec.nullable) errors.push(`field ${key} must not be null`);
    return;
  }
  switch (spec.type) {
    case 'boolean':
      if (typeof value !== 'boolean') errors.push(`field ${key} must be boolean`);
      return;
    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        errors.push(`field ${key} must be integer`);
        return;
      }
      if (spec.min !== undefined && value < spec.min) errors.push(`field ${key} must be >= ${spec.min}`);
      if (spec.max !== undefined && value > spec.max) errors.push(`field ${key} must be <= ${spec.max}`);
      return;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        errors.push(`field ${key} must be finite number`);
        return;
      }
      if (spec.min !== undefined && value < spec.min) errors.push(`field ${key} must be >= ${spec.min}`);
      if (spec.max !== undefined && value > spec.max) errors.push(`field ${key} must be <= ${spec.max}`);
      return;
    case 'uuid':
      if (typeof value !== 'string' || !V2_UUID_RE.test(value)) {
        errors.push(`field ${key} must be a valid UUID`);
      }
      return;
    case 'timestamp':
      if (typeof value !== 'string' || !V2_ISO_UTC_RE.test(value) || Number.isNaN(Date.parse(value))) {
        errors.push(`field ${key} must be a valid ISO-8601 timestamp`);
      }
      return;
    case 'enum':
      if (typeof value !== 'string' || (spec.open_enum
        ? sanitizeSnakeEnum(value) !== value
        : !spec.enumValues?.includes(value))) {
        errors.push(`field ${key} has invalid enum value: ${String(value)}`);
      }
      return;
    case 'array<enum>':
      if (!Array.isArray(value)) {
        errors.push(`field ${key} must be an array`);
        return;
      }
      if (spec.maxItems !== undefined && value.length > spec.maxItems) {
        errors.push(`field ${key} exceeds maxItems (${spec.maxItems})`);
      }
      for (let i = 0; i < value.length; i += 1) {
        if (typeof value[i] !== 'string' || !spec.enumValues?.includes(value[i])) {
          errors.push(`field ${key}[${i}] has invalid enum value: ${String(value[i])}`);
        }
      }
      return;
    case 'string':
      if (typeof value !== 'string') {
        errors.push(`field ${key} must be string`);
        return;
      }
      if (!spec.allowFreeText && value.trim().length === 0) {
        errors.push(`field ${key} must be non-empty string`);
        return;
      }
      if (spec.maxLength !== undefined && value.length > spec.maxLength) {
        errors.push(`field ${key} exceeds maxLength (${spec.maxLength})`);
      }
      if (spec.pattern && !spec.pattern.test(value)) {
        errors.push(`field ${key} fails pattern validation`);
      }
      if (!spec.allowFreeText && containsDisallowedPiiOrUrl(value)) {
        errors.push(`field ${key} contains disallowed email or raw URL`);
      }
      return;
  }
}

export function validateV2Event(record: Record<string, unknown>): V2ValidationResult {
  const errors: string[] = [];

  for (const key of Object.keys(record)) {
    if (V2_FORBIDDEN_PROPERTY_KEYS.has(key)) {
      errors.push(`forbidden property key: ${key}`);
    }
  }

  const eventName = record.event_name;
  if (typeof eventName !== 'string' || !(eventName in V2_EVENT_SPECS)) {
    errors.push(`unknown event_name: ${String(eventName)}`);
    return { ok: false, errors };
  }

  const spec = V2_EVENT_SPECS[eventName as V2EventName];

  // Validate common fields
  for (const [key, fieldSpec] of Object.entries(V2_COMMON_FIELD_SPECS)) {
    validateFieldValue(key, record[key], fieldSpec, errors);
  }

  // Validate unknown keys
  const allowedKeys = new Set([...Object.keys(V2_COMMON_FIELD_SPECS), ...Object.keys(spec.fields)]);
  for (const key of Object.keys(record)) {
    if (!allowedKeys.has(key)) {
      errors.push(`unknown property key for ${spec.name}: ${key}`);
    }
  }

  // Validate private fields
  for (const [key, fieldSpec] of Object.entries(spec.fields)) {
    validateFieldValue(key, record[key], fieldSpec, errors);
  }

  // Common invariants
  if (record.emitter !== spec.emitter) {
    errors.push(`${spec.name} requires emitter=${spec.emitter}, got ${String(record.emitter)}`);
  }
  if (isV2PlatformScopeConflict(record)) errors.push('attribution_scope=platform requires studio=none and work_type=none');
  if (record.test_run_id !== undefined && record.env !== 'test') {
    errors.push('test_run_id is only allowed when env=test');
  }
  if (spec.requireTraceId && (typeof record.trace_id !== 'string' || !record.trace_id)) {
    errors.push(`${spec.name} requires trace_id`);
  }
  if (typeof record.account_id === 'string' && record.account_id && record.distinct_id !== record.account_id) {
    errors.push('distinct_id must equal account_id when account_id is present');
  }

  // Cross-emitter isolation
  if (record.emitter === 'client') {
    if (typeof record.device_id !== 'string' || !V2_UUID_RE.test(record.device_id)) {
      errors.push('client events require UUID device_id');
    }
    if (typeof record.visit_id !== 'string' || !V2_UUID_RE.test(record.visit_id)) {
      errors.push('client events require UUID visit_id');
    }
    if (record.account_id === null && typeof record.device_id === 'string' && record.distinct_id !== record.device_id) {
      errors.push('guest client events must set distinct_id = device_id');
    }
  } else if (record.emitter === 'server' || record.emitter === 'offline') {
    if (record.is_bot !== false) {
      errors.push('server/offline events must set is_bot=false');
    }
    for (const field of V2_SERVER_FORBIDDEN_CLIENT_FIELDS) {
      if (record[field] !== null && record[field] !== undefined) {
        errors.push(`server/offline events must set ${field}=null`);
      }
    }
  }

  // Conditional rules per event
  switch (spec.name) {
    case 'page_viewed':
      if ((record.page === 'share' || record.page === 'work_detail') && !record.work_id) {
        errors.push('page_viewed requires work_id when page is share or work_detail');
      }
      if (record.page === 'template_detail' && !record.template_id) {
        errors.push('page_viewed requires template_id when page is template_detail');
      }
      if (record.page === 'share') {
        if (!record.share_id) errors.push('page_viewed requires share_id when page is share');
        if (typeof record.is_owner_view !== 'boolean') {
          errors.push('page_viewed requires is_owner_view when page is share');
        }
      }
      break;
    case 'element_viewed':
    case 'element_clicked':
      if (record.hook_id && !record.entry_id) {
        errors.push(`${spec.name} requires entry_id when hook_id is set`);
      }
      break;
    case 'signin_finished':
      if (record.hook_id && !record.entry_id) errors.push('signin_finished requires entry_id when hook_id is set');
      if (record.outcome === 'success' && typeof record.is_new_account !== 'boolean') {
        errors.push('signin_finished requires is_new_account on success');
      }
      if (record.outcome === 'failure') {
        if (!record.failure_stage) errors.push('signin_finished requires failure_stage on failure');
        if (!record.failure_code) errors.push('signin_finished requires failure_code on failure');
        if (!record.failure_category) errors.push('signin_finished requires failure_category on failure');
      }
      break;
    case 'work_created':
      if (record.create_mode === 'template' && !record.template_id) {
        errors.push('work_created requires template_id when create_mode=template');
      }
      if (record.create_mode === 'remix' && !record.source_work_id) {
        errors.push('work_created requires source_work_id when create_mode=remix');
      }
      if (record.caller === 'external_client' && !record.client_app) {
        errors.push('work_created requires client_app when caller=external_client');
      }
      break;
    case 'work_usable_reached':
      if (record.work_type === 'motion' && typeof record.has_manual_edit !== 'boolean') {
        errors.push('work_usable_reached requires has_manual_edit when work_type=motion');
      }
      break;
    case 'work_load_finished':
      if (record.load_scene === 'share_page' && !record.share_id) {
        errors.push('work_load_finished requires share_id when load_scene=share_page');
      }
      if ((record.load_scene === 'share_page' || record.load_scene === 'gallery') && typeof record.is_owner_view !== 'boolean') {
        errors.push('work_load_finished requires is_owner_view for share_page and gallery');
      }
      if (record.outcome === 'failure') {
        if (!record.failure_code) errors.push('work_load_finished requires failure_code on failure');
        if (!record.failure_category) errors.push('work_load_finished requires failure_category on failure');
      }
      break;
    case 'turn_finished':
      if (record.outcome === 'failure') {
        if (!record.failure_stage) errors.push('turn_finished requires failure_stage on failure');
        if (!record.failure_code) errors.push('turn_finished requires failure_code on failure');
        if (!record.failure_category) errors.push('turn_finished requires failure_category on failure');
      }
      if (typeof record.tool_call_count === 'number' && record.tool_call_count > 0) {
        if (!Array.isArray(record.tool_sequence) || record.tool_sequence.length === 0) {
          errors.push('turn_finished requires non-empty tool_sequence when tool_call_count > 0');
        }
      }
      if (typeof record.attachment_count === 'number' && record.attachment_count > 0) {
        if (!Array.isArray(record.attachment_kinds) || record.attachment_kinds.length === 0) {
          errors.push('turn_finished requires non-empty attachment_kinds when attachment_count > 0');
        }
      }
      if (record.outcome !== 'lost' && record.failure_stage !== 'runtime_start' && !record.model_id) {
        errors.push('turn_finished requires model_id when failure_stage != runtime_start and outcome != lost');
      }
      break;
    case 'tool_call_finished':
      if (record.caller === 'own_agent') {
        if (!record.turn_id) errors.push('tool_call_finished requires turn_id when caller=own_agent');
        if (!record.chat_id) errors.push('tool_call_finished requires chat_id when caller=own_agent');
      }
      if (record.caller === 'external_client' && !record.client_app) {
        errors.push('tool_call_finished requires client_app when caller=external_client');
      }
      if (record.client_app_raw !== undefined && record.client_app !== 'other') {
        errors.push('tool_call_finished client_app_raw is only allowed when client_app=other');
      }
      if (record.outcome === 'failure') {
        if (!record.failure_code) errors.push('tool_call_finished requires failure_code on failure');
        if (!record.failure_category) errors.push('tool_call_finished requires failure_category on failure');
      }
      break;
    case 'generation_finished':
      if (record.caller === 'external_client' && !record.client_app) {
        errors.push('generation_finished requires client_app when caller=external_client');
      }
      if (record.outcome === 'failure') {
        if (!record.failure_stage) errors.push('generation_finished requires failure_stage on failure');
        if (!record.failure_code) errors.push('generation_finished requires failure_code on failure');
        if (!record.failure_category) errors.push('generation_finished requires failure_category on failure');
      }
      break;
    case 'export_finished':
      if (record.work_type === 'motion' && typeof record.has_manual_edit !== 'boolean') {
        errors.push('export_finished requires has_manual_edit when work_type=motion');
      }
      if (record.caller === 'external_client' && !record.client_app) {
        errors.push('export_finished requires client_app when caller=external_client');
      }
      if (record.outcome === 'failure') {
        if (!record.failure_stage) errors.push('export_finished requires failure_stage on failure');
        if (!record.failure_code) errors.push('export_finished requires failure_code on failure');
        if (!record.failure_category) errors.push('export_finished requires failure_category on failure');
      }
      break;
    case 'share_created':
      if (record.caller === 'external_client' && !record.client_app) {
        errors.push('share_created requires client_app when caller=external_client');
      }
      break;
    case 'feedback_submitted':
      if (record.action === 'clear') {
        if (record.rating !== undefined && record.rating !== 'none') {
          errors.push('feedback_submitted rating must be none when action=clear');
        }
        if (record.score !== undefined) {
          errors.push('feedback_submitted score must be omitted when action=clear');
        }
        if (record.reason_tags !== undefined) {
          errors.push('feedback_submitted reason_tags must be omitted when action=clear');
        }
      } else {
        if ((record.feedback_scene === 'turn' || record.feedback_scene === 'work') && !record.rating) {
          errors.push('feedback_submitted requires rating for turn/work scenes');
        }
        if (record.feedback_scene === 'export' && typeof record.score !== 'number') {
          errors.push('feedback_submitted requires score for export scene');
        }
      }
      if (record.feedback_scene === 'turn') {
        if (!record.chat_id) errors.push('feedback_submitted requires chat_id when feedback_scene=turn');
        if (!record.turn_id) errors.push('feedback_submitted requires turn_id when feedback_scene=turn');
      }
      if (record.feedback_scene === 'export' && !record.export_id) {
        errors.push('feedback_submitted requires export_id when feedback_scene=export');
      }
      break;
    case 'turn_labeled':
      if (record.is_correction === true && !record.correction_kind) {
        errors.push('turn_labeled requires correction_kind when is_correction=true');
      }
      break;
    case 'checkout_finished':
      if ((record.checkout_kind === 'subscription' || record.checkout_kind === 'team_seat') && !record.plan_tier_target) {
        errors.push('checkout_finished requires plan_tier_target for subscription/team_seat');
      }
      if (record.outcome !== 'success' && !record.failure_code) {
        errors.push('checkout_finished requires failure_code when outcome != success');
      }
      if (record.outcome === 'failure' && !record.failure_category) {
        errors.push('checkout_finished requires failure_category on failure');
      }
      break;
  }

  return { ok: errors.length === 0, errors };
}

export interface V2SchemaSnapshotField {
  type: V2FieldType;
  required: boolean;
  nullable: boolean;
  enumValues?: readonly string[];
  min?: number;
  max?: number;
  maxLength?: number;
  maxItems?: number;
  pattern?: string;
  allowFreeText?: boolean;
  open_enum?: boolean;
  max_length?: number;
}

export interface V2SchemaSnapshot {
  schemaVersion: number;
  product: string;
  common: Record<string, V2SchemaSnapshotField>;
  events: Record<
    string,
    {
      priority: 'P0' | 'P1';
      emitter: V2Emitter;
      owner: V2EventOwner;
      requireTraceId: boolean;
      fields: Record<string, V2SchemaSnapshotField>;
    }
  >;
}

export function exportV2SchemaSnapshot(): V2SchemaSnapshot {
  const serializeField = (spec: V2FieldSpec): V2SchemaSnapshotField => ({
    type: spec.type,
    required: Boolean(spec.required),
    nullable: Boolean(spec.nullable),
    ...(spec.enumValues ? { enumValues: [...spec.enumValues] } : {}),
    ...(spec.min !== undefined ? { min: spec.min } : {}),
    ...(spec.max !== undefined ? { max: spec.max } : {}),
    ...(spec.maxLength !== undefined ? { maxLength: spec.maxLength } : {}),
    ...(spec.maxItems !== undefined ? { maxItems: spec.maxItems } : {}),
    ...(spec.pattern !== undefined ? { pattern: spec.pattern.source } : {}),
    ...(spec.allowFreeText !== undefined ? { allowFreeText: Boolean(spec.allowFreeText) } : {}),
    ...(spec.open_enum ? { open_enum: true } : {}),
    ...(spec.allowFreeText && spec.maxLength !== undefined ? { max_length: spec.maxLength } : {}),
  });

  const common: Record<string, V2SchemaSnapshotField> = {};
  for (const key of Object.keys(V2_COMMON_FIELD_SPECS).sort()) {
    common[key] = serializeField(V2_COMMON_FIELD_SPECS[key as keyof V2CommonEnvelope]);
  }

  const events: V2SchemaSnapshot['events'] = {};
  for (const name of [...V2_EVENT_NAMES].sort()) {
    const spec = V2_EVENT_SPECS[name];
    const fields: Record<string, V2SchemaSnapshotField> = {};
    for (const fieldKey of Object.keys(spec.fields).sort()) {
      fields[fieldKey] = serializeField(spec.fields[fieldKey]);
    }
    events[name] = {
      priority: spec.priority,
      emitter: spec.emitter,
      owner: spec.owner,
      requireTraceId: spec.requireTraceId,
      fields,
    };
  }

  return {
    schemaVersion: TRACKING_V2_SCHEMA_VERSION,
    product: TRACKING_V2_PRODUCT,
    common,
    events,
  };
}
