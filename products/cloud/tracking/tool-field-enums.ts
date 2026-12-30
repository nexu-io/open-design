import { CONCURRENCY_GATE_CODE_LIST } from '../shared/monetization-gate.ts';
import { templateEntries } from '../shared/template-attribution.ts';

const legacyAssetActions = ['list', 'get', 'import', 'update', 'generate', 'jobs', 'status', 'cancel', 'retry_save', 'resume', 'import_to_project'] as const;
export const assetActions = [...legacyAssetActions, 'read', 'wait_all', 'brand_kit', 'transcript', 'scenario', 'batch', 'trigger', 'web_publish'] as const;
export const actionSets = {
  openmotion_capability_discover: ['list', 'describe', 'quote', 'providers', 'models'],
  openmotion_capability_run: ['run'],
  openmotion_job_manage: ['list', 'status', 'wait_all', 'cancel', 'retry_save', 'resume'],
  openmotion_asset_manage: ['list', 'get', 'read', 'import', 'update', 'import_to_project', 'brand_kit', 'present_asset', 'browse_models', 'search_models', 'acquire_model'],
  openmotion_game_create: ['remix'],
  openmotion_game_customize: ['get', 'save'],
  openmotion_game_trailer: ['start', 'status'],
  openmotion_game_tune: ['get', 'apply_draft', 'propose_presets', 'commit', 'reset', 'mechanic', 'mechanic_verify'],
  openmotion_game_wechat: ['status', 'set_appid', 'confirm', 'confirm_upload', 'ip_check', 'preview', 'upload'],
  openmotion_assets_use: assetActions,
  openmotion_assets: legacyAssetActions,
  openmotion_media_use: ['inspect', 'reference', 'models', 'generate', 'status', 'cancel', 'retry_save', 'resume'],
  openmotion_open_preview: ['open', 'record_review', 'record_display', 'begin', 'complete_generation'],
  openmotion_export_request: ['request', 'record_review'],
  openmotion_project_archive: ['export', 'import'],
  openmotion_manage_project: ['comments', 'info', 'rename', 'duplicate', 'reveal', 'trash', 'restore', 'delete'],
  openmotion_design_catalog: ['list_scenarios', 'list_templates', 'get_template', 'list_skills', 'get_skill', 'list_design_systems', 'get_design_system', 'get_craft'],
  openmotion_design_project: ['create', 'list', 'get', 'apply_design_system', 'rename', 'duplicate', 'trash', 'restore', 'delete', 'open', 'open_in', 'export', 'import', 'deploy', 'deploy_status', 'unpublish'],
  openmotion_design_edit: ['read_file', 'write', 'list_versions', 'restore_version', 'import_asset'],
  openmotion_design_comments: ['list', 'create', 'update', 'delete'],
  // OpenDesign Kernel v2 tools
  opendesign_discover: ['list', 'describe', 'quote'],
  opendesign_catalog: ['list', 'search', 'get'],
  opendesign_project_read: ['list', 'get', 'versions'],
  opendesign_asset_read: ['list', 'get', 'read', 'brand_kit_list', 'brand_kit_get'],
  opendesign_verify: ['validate', 'playtest', 'simulate', 'compliance', 'lint', 'info', 'check', 'verify'],
  opendesign_project_write: ['create', 'update_meta', 'set_status', 'duplicate', 'archive', 'restore', 'restore_version'],
  opendesign_file_read: ['list', 'read'],
  opendesign_file_write: ['write', 'import_asset'],
  opendesign_asset_write: ['import', 'update', 'acquire_catalog', 'brand_kit_write'],
  opendesign_studio_action: ['customize', 'capture_cover', 'trailer', 'tune', 'comments', 'export', 'import', 'open_in', 'canvas', 'captions', 'work_round', 'archive'],
  opendesign_capability_run: ['run'],
  opendesign_job_read: ['list', 'status', 'wait_all'],
  opendesign_job_write: ['cancel', 'retry_save', 'resume'],
  opendesign_publish: ['publish', 'deploy', 'deploy_status', 'unpublish', 'list', 'status', 'set_appid', 'confirm', 'confirm_upload', 'ip_check', 'preview', 'upload'],
  opendesign_present: ['publish', 'status', 'stop', 'resume'],
} as const;
export const targets = [
  'project', 'templates', 'providers',
  'studios', 'capabilities', 'models', 'automation', 'workspace',
  'cloud_web', 'local_market', 'wechat_minigame',
  'artifact', 'workspace_surface', 'share',
] as const;

export const mcpKernelVersions = ['v1', 'v2'] as const;
export type McpKernelVersion = typeof mcpKernelVersions[number];
export const kernelStudioIds = ['game', 'design', 'motion', 'media'] as const;
export type KernelStudioId = typeof kernelStudioIds[number];
export const designScenarioIds = [
  'prototype', 'mobile-app', 'deck', 'document', 'poster', 'web-clone', 'live-artifact', 'webgl', 'image',
] as const;
export type DesignScenarioTelemetry = typeof designScenarioIds[number];
export const mcpCallerSurfaces = ['external_mcp', 'studio_super_agent', 'studio_asset_chat'] as const;
export type McpCallerSurface = typeof mcpCallerSurfaces[number];

export const capabilityExecutorKinds = ['model', 'prompt-preset', 'dedicated-model', 'service', 'script'] as const;
export const mediaModalities = ['image', 'video', 'audio', '3d'] as const;
export type MediaTelemetryModality = typeof mediaModalities[number];
export const mediaGenerationExecutorKinds = ['gateway', 'script'] as const;
export type MediaGenerationExecutorKind = typeof mediaGenerationExecutorKinds[number];
export const mediaGenerationSpatialKinds = ['asset', 'world'] as const;
export type MediaGenerationSpatialKind = typeof mediaGenerationSpatialKinds[number];
export const mediaGenerationPipelineSteps = ['base', 'rig', 'retarget', 'postprocess', 'world'] as const;
export type MediaGenerationPipelineStep = typeof mediaGenerationPipelineSteps[number];
export const mediaGenerationRouteChannels = ['amr_account', 'amr_opendesign', 'byok_builtin', 'byok_agent', 'byok_custom'] as const;
export type MediaGenerationRouteChannel = typeof mediaGenerationRouteChannels[number];
export const mediaGenerationEntrySurfaces = ['studio', 'mcp_media_use', 'mcp_assets_use', 'mcp_capability_run', 'scenario', 'unknown'] as const;
export type MediaGenerationEntrySurface = typeof mediaGenerationEntrySurfaces[number];
export const mediaGenerationDestinations = ['library', 'project'] as const;
export type MediaGenerationDestination = typeof mediaGenerationDestinations[number];
export const mediaGenerationModes = [
  'text-to-image', 'text-to-video', 'image-to-video', 'text-to-audio', 'text-to-speech',
  'text-to-3d', 'image-to-3d', 'rig-3d', 'retarget-3d', 'edit-3d',
  'text-to-world', 'image-to-world', 'edit-world',
] as const;
export type MediaGenerationMode = typeof mediaGenerationModes[number];
export const mediaGenerationAudioKinds = ['speech', 'music', 'sfx', 'other'] as const;
export type MediaGenerationAudioKind = typeof mediaGenerationAudioKinds[number];
export const mediaGenerationAccountPlans = ['free', 'go', 'plus', 'pro', 'team', 'enterprise', 'unknown'] as const;
export type MediaGenerationAccountPlan = typeof mediaGenerationAccountPlans[number];
export const mediaGenerationRejectionCategories = [
  'commercial_gate', 'auth_credential', 'client_validation', 'provider_unavailable',
  'runtime_unavailable', 'reference_invalid', 'project_missing', 'config_changed',
  'queue_full', 'local_storage', 'other',
] as const;
export type MediaGenerationRejectionCategory = typeof mediaGenerationRejectionCategories[number];
export const mediaGenerationRejectionReasons = [
  'INVALID_PROMPT', 'INVALID_PARAMETERS', 'INVALID_MODE', 'INVALID_DESTINATION', 'INVALID_USAGE',
  'INVALID_IDEMPOTENCY_KEY', 'IDEMPOTENCY_CONFLICT', 'REQUEST_IN_PROGRESS', 'PROJECT_NOT_FOUND', 'PROJECT_NOT_OPEN',
  'STUDIO_NOT_OPEN', 'NATIVE_RUNTIME_MISSING', 'WORKSPACE_LOCK_TIMEOUT',
  'CAPABILITY_NOT_FOUND', 'CAPABILITY_COMING_SOON', 'CAPABILITY_DEPRECATED', 'CAPABILITY_CHANNEL_DISABLED',
  'CAPABILITY_UNAVAILABLE', 'CAPABILITY_MODEL_INCOMPATIBLE',
  'ACCOUNT_SIGNED_OUT', 'ACCOUNT_NOT_ENTITLED', 'PAID_GENERATION_FORBIDDEN', 'KEY_REJECTED', 'PROVIDER_NOT_CONFIGURED', 'MODEL_UNAVAILABLE',
  'CODEX_CIRCUIT_OPEN',
  'CONFIG_CHANGED', 'OPTIONS_INVALID', 'REFERENCE_UNSUPPORTED', 'REFERENCE_LIMIT_EXCEEDED',
  'REFERENCE_TOO_LARGE', 'REFERENCE_INVALID_FORMAT', 'REFERENCE_UNREADABLE', 'REFERENCE_CONFLICT',
  'LIBRARY_INVALID', 'QUEUE_FULL', 'NOT_RESUMABLE', 'SAVE_UNAVAILABLE', 'PREFLIGHT_FAILED',
] as const;
export type MediaGenerationRejectionReason = typeof mediaGenerationRejectionReasons[number];
export const mediaGenerationFailurePhases = [
  'precheck', 'uploading', 'submitting', 'generating', 'polling', 'remote_task',
  'downloading', 'decoding', 'saving', 'save_unavailable', 'interrupted', 'cancelled',
] as const;
export type MediaGenerationFailurePhase = typeof mediaGenerationFailurePhases[number];
export const mediaGenerationCancelPhases = [
  'queued', 'starting', 'uploading', 'submitting', 'submitted', 'provider_queue',
  'generating', 'reconnecting', 'downloading', 'saving', 'resuming', 'unknown',
] as const;
export type MediaGenerationCancelPhase = typeof mediaGenerationCancelPhases[number];
export const mediaGenerationCancelSources = ['studio', 'mcp', 'unknown'] as const;
export type MediaGenerationCancelSource = typeof mediaGenerationCancelSources[number];
export const mediaGenerationUpstreamErrorCodes = [
  'unauthorized', 'invalid_request', 'tier_model_not_entitled', 'signup_grant_restricted', 'tier_request_kind_not_entitled',
  'model_access_denied', 'insufficient_balance', ...CONCURRENCY_GATE_CODE_LIST, 'provider_error',
  'provider_concurrency_exceeded', 'upstream_rate_limited', 'upstream_capacity_unavailable', 'server_busy',
  'upstream_request_failed', 'upstream_error',
  'upstream_provider_forbidden', 'audio_outcome_unknown', 'audio_upstream_unavailable', 'audio_metering_unavailable',
  'request_state_unknown', 'media_execution_unknown', 'execution_interrupted',
  'media_persistence_failed', 'image_task_expired', 'video_content_expired', 'video_task_not_found', 'content_expired', 'expired',
  'asset_too_large', 'unsupported_media_type',
  'content_policy_violation', 'safety_blocked', 'rate_limit_exceeded',
  'timeout', 'provider_deadline_exceeded', 'media_link_timeout', 'media_operation_timeout', 'upstream_timeout',
  'codex_proxy_auth_required', 'codex_auth_required', 'codex_forbidden', 'codex_tool_unsupported',
  'codex_network_error', 'codex_sandbox_error', 'codex_circuit_open',
  'codex_empty_output', 'codex_multiple_images', 'codex_invalid_output', 'codex_exit_nonzero',
  'cancelled', 'internal_error', 'service_unavailable', 'other',
] as const;
export type MediaGenerationUpstreamErrorCode = typeof mediaGenerationUpstreamErrorCodes[number];
export const mediaGenerationInvalidParams = [
  'model', 'prompt', 'images', 'ratio', 'aspect_ratio', 'duration',
  'resolution', 'generate_audio', 'size', 'output', 'quality',
  'background', 'voice', 'music_length_ms', 'duration_seconds',
  'loop', 'prompt_influence', 'text',
] as const;
export type MediaGenerationInvalidParam = typeof mediaGenerationInvalidParams[number];
export const mediaGenerationInvalidReasons = [
  'model_unavailable', 'model_edits_unsupported',
] as const;
export type MediaGenerationInvalidReason = typeof mediaGenerationInvalidReasons[number];
export const mediaGenerationErrorCodes = [
  'AUTH_REJECTED', 'PLAN_NOT_ENTITLED', 'BALANCE_LOW', 'RATE_LIMITED', 'INVALID_REQUEST',
  'CONTENT_BLOCKED', 'UPSTREAM_5XX', 'NETWORK_ERROR', 'UPLOAD_FAILED', 'EMPTY_OUTPUT',
  'PROVIDER_UNAVAILABLE', 'CONFIG_CHANGED', 'NATIVE_RUNTIME_MISSING',
  'TIMEOUT', 'WORKER_INTERRUPTED', 'DOWNLOAD_FAILED', 'INVALID_MEDIA', 'SAVE_FAILED',
  'SAVE_UNAVAILABLE', 'REMOTE_FAILED', 'CANCELLED', 'PROVIDER_ERROR',
] as const;
export type MediaGenerationErrorCode = typeof mediaGenerationErrorCodes[number];
export const mediaGenerationErrorCategories = [
  'commercial_gate', 'byok_billing', 'auth_credential', 'rate_limit', 'client_validation',
  'content_policy', 'timeout', 'provider_unavailable', 'runtime_unavailable', 'upstream_error', 'network_download',
  'media_invalid', 'local_storage', 'client_interrupted', 'user_cancelled',
] as const;
export type MediaGenerationErrorCategory = typeof mediaGenerationErrorCategories[number];
export const nativeRuntimeStages = [
  'idle', 'waiting', 'downloading', 'verifying', 'extracting', 'checking', 'ready', 'failed', 'missing', 'unknown',
] as const;
export type NativeRuntimeStageTelemetry = typeof nativeRuntimeStages[number];
export const nativeRuntimeErrorCodes = [
  'download', 'timeout', 'integrity', 'disk_space', 'permission', 'platform', 'checking', 'execution', 'missing', 'unknown',
] as const;
export type NativeRuntimeErrorCodeTelemetry = typeof nativeRuntimeErrorCodes[number];
export const nativeRuntimeSources = [
  'override', 'managed', 'system', 'none', 'unknown',
] as const;
export type NativeRuntimeSourceTelemetry = typeof nativeRuntimeSources[number];
export const mediaGenerationAspectRatios = [
  '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9', '4:5', '5:4', 'auto', 'other',
] as const;
export type MediaGenerationAspectRatio = typeof mediaGenerationAspectRatios[number];
export const mediaGenerationResolutions = [
  '480p', '540p', '720p', '1080p', '1k', '2k', '4k', 'auto', 'other',
] as const;
export type MediaGenerationResolution = typeof mediaGenerationResolutions[number];
export const superAgentErrorCodes = [
  'ABORTED', 'INTERRUPTED', 'TIMEOUT', 'AUTH_ERROR', 'RATE_LIMITED', 'RUNTIME_UNAVAILABLE',
  'SPAWN_FAILED', 'PROCESS_EXITED', 'NETWORK_ERROR', 'MODEL_ERROR', 'PROTOCOL_ERROR',
  'TURN_FAILED',
] as const;
export type SuperAgentErrorCode = typeof superAgentErrorCodes[number];
export const superAgentFailedStages = [
  'resolve', 'spawn', 'initialize', 'session', 'turn', 'finalize',
] as const;
export type SuperAgentFailedStage = typeof superAgentFailedStages[number];
export const superAgentErrorDomains = [
  'client', 'user_env', 'external_upstream', 'user_cancelled', 'unknown',
] as const;
export type SuperAgentErrorDomain = typeof superAgentErrorDomains[number];
export const superAgentErrorDetails = [
  'user_aborted',
  'process_interrupted',
  'turn_timeout',
  'workspace_routing',
  'auth_rejected',
  'malformed_model_response',
  'model_account_unsupported',
  'model_stream_closed',
  'low_memory',
  'cli_incompatible',
  'rate_limited',
  'upstream_overloaded',
  'upstream_proxy_error',
  'network_transport',
  'local_env_broken',
  'cli_launch_failed',
  'thread_lock_conflict',
  'runtime_unavailable',
  'quota_exhausted',
  'upstream_server_error',
  'model_context_limit',
  'unknown',
] as const;
export type SuperAgentErrorDetail = typeof superAgentErrorDetails[number];

// Mirror of `defaultCapabilities.map(c => c.id)` in `shared/capability-registry.ts` (kept local for Studio/WebMCP bundle isolation; pinned by tests).
export const approvedCapabilityIds = [
  'text-to-image', 'image-edit', 'remove-background', 'image-blend', 'relight',
  'character', 'shot-image', 'inpainting', 'expand-image', 'upscale-4k',
  'batch-set', 'image-layers', 'text-to-video', 'image-to-video', 'camera-control',
  'multi-shot', 'native-audio', 'start-end-frames', 'omni-reference', 'video-edit',
  'video-extend', 'video-upscale-4k', 'motion-control', 'lipsync', 'music',
  'sound-effects', 'speech', 'asr-transcribe', 'voice-clone', 'voice-changer',
  'dubbing', 'stems', 'digital-human', '3d-asset', '3d-world',
] as const;

export const toolDimensions = {
  template_id: 'code', copy_attempt_id: 'uuid', template_entry: templateEntries,
  action: [...new Set(Object.values(actionSets).flat())],
  target: targets,
  modality: mediaModalities,
  design_scenario: designScenarioIds,
  capability_id: 'code',
  dry_run: 'boolean',
  executor_kind: capabilityExecutorKinds,
  fallback_raw_model: 'boolean',
} as const;

export const validationRules = ['missing', 'invalid_type', 'invalid_enum', 'invalid_format', 'out_of_range', 'unknown_field', 'invalid_combination'] as const;
// Keep the ingress allowlist independent of the app and its schema implementation.
export const invalidFields = [
  'operation', 'commentId', 'expectedCommentRevision', 'text', 'status', 'anchor', 'anchor.scope',
  'anchor.compositionPath', 'anchor.time', 'anchor.element', 'anchor.element.handle', 'anchor.element.sourceFile',
  'anchor.element.label', 'anchor.element.tagName', 'anchor.element.hfId', 'anchor.element.domId',
  'anchor.element.selector', 'anchor.element.selectorIndex', 'anchor.element.text', 'anchor.element.box',
  'anchor.element.box.x', 'anchor.element.box.y', 'anchor.element.box.width', 'anchor.element.box.height',
  'anchor.annotation', 'anchor.annotation.version', 'anchor.annotation.coordinateSpace', 'anchor.annotation.width',
  'anchor.annotation.height', 'anchor.annotation.marks', 'anchor.annotation.marks[]', 'anchor.annotation.marks[].kind',
  'anchor.annotation.marks[].text', 'anchor.annotation.marks[].points', 'anchor.annotation.marks[].points[]',
  'anchor.annotation.marks[].points[].x', 'anchor.annotation.marks[].points[].y',
  'copyAttemptId', 'templateEntry', 'action', 'all', 'animation', 'arguments', 'assetId', 'assetNames', 'assetNames[]', 'assetNames[].name',
  'assetNames[].path', 'audio', 'brandKit', 'brandKit.catalogId', 'brandKit.expectedUpdatedAt', 'brandKit.file',
  'brandKit.file.data', 'brandKit.file.name', 'brandKit.kitId', 'brandKit.name', 'brandKit.operation',
  'brandKit.query', 'brandKit.remove', 'brandKit.requestId', 'brandKit.rules', 'brandKit.rules[]', 'brandKit.style',
  'brandKit.style.background', 'brandKit.style.bodyFont', 'brandKit.style.foreground', 'brandKit.style.gradient',
  'brandKit.style.headingFont', 'brandKit.style.onPrimary', 'brandKit.style.primary', 'brandKit.style.radius',
  'brandKit.style.surface', 'brandKit.url', 'changes', 'changes.currentVersionId', 'changes.name',
  'changes.trashed', 'cleanScaffold', 'compositionPath', 'conversationId', 'cursor', 'customization',
  'customization.skinId', 'customization.params', 'customization.images', 'customization.themeId',
  'customization.hero', 'customization.agentHero', 'display', 'display.contentVerified',
  'display.evidence', 'display.hostStatus', 'display.hostTabId', 'display.previewUrl', 'display.revision',
  'display.versionId', 'display.visibility', 'duration', 'embedded', 'entry', 'expectedRevision',
  'expectedRevisions', 'expectedTitle', 'expectedVersionId', 'exportJobId', 'file', 'file.length',
  'file.offset', 'file.path', 'files', 'files[]', 'files[].content', 'files[].path', 'generation',
  'includeVideo', 'items', 'items[]', 'items[].itemId', 'items[].licensePath', 'items[].name',
  'items[].sourcePath', 'jobId', 'jobIds', 'jobIds[]', 'waitMs', 'language', 'limit', 'modality', 'mode', 'model', 'name', 'namingLanguage',
  'offset', 'onboarding', 'parameters', 'parentVersionId', 'presentation', 'projectId', 'projectIds',
  'projectIds[]', 'projectType', 'prompt', 'provider', 'query', 'referenceAsset', 'referenceUrl',
  'referenceVideoId', 'references', 'references[]', 'references[].assetId', 'references[].versionId', 'refresh',
  'requestId', 'requirements', 'review', 'review.conclusion', 'review.evidence', 'review.objectId',
  'review.range', 'review.range.end', 'review.range.start', 'review.source', 'review.versionId', 'sessionId',
  'sort', 'source', 'sourcePath', 'start', 'summary', 'target', 'templateId', 'templateIds', 'templateIds[]', 'templatePublicationId', 'simulateBroken',
  'timestamps', 'timestamps[]', 'title', 'transcript', 'transcript.captionSettings',
  'transcript.captionSettings.pacing', 'transcript.captionSettings.position',
  'transcript.captionSettings.preset', 'transcript.captionSettings.scale', 'transcript.captionSettings.visible',
  'transcript.command', 'transcript.compositionPath', 'transcript.expectedRevision',
  'transcript.expectedTranscriptRevision', 'transcript.expectedVersionId', 'transcript.format',
  'transcript.jobId', 'transcript.language', 'transcript.model', 'transcript.parameters',
  'transcript.playbackRate', 'transcript.projectId', 'transcript.remove', 'transcript.requestId',
  'transcript.segments', 'transcript.segments[]', 'transcript.segments[].end', 'transcript.segments[].id',
  'transcript.segments[].speaker', 'transcript.segments[].start', 'transcript.segments[].text',
  'transcript.segments[].words', 'transcript.segments[].words[]', 'transcript.segments[].words[].end',
  'transcript.segments[].words[].start', 'transcript.segments[].words[].text', 'transcript.sourceEnd',
  'transcript.sourcePath', 'transcript.sourceStart', 'transcript.subtitles', 'transcript.textKind',
  'transcript.timelineStart', 'transcript.transcriptId', 'trash', 'trashed', 'unknown_field', 'versionId',
  'workId',
  'id', 'scenario', 'category', 'q', 'referencePath', 'designSystemId', 'editorId', 'format', 'filePath',
  'outputPath', 'path', 'deletes', 'deletes[]', 'anchor.filePath', 'anchor.viewport', 'anchor.viewport.id',
  'anchor.viewport.width', 'anchor.viewport.height', 'anchor.slideIndex', 'anchor.element.elementId',
  'anchor.element.htmlHint', 'anchor.region', 'anchor.region.x', 'anchor.region.y', 'anchor.region.width',
  'anchor.region.height', 'capabilityId', 'capabilityOptions', 'dryRun', 'includeComingSoon', 'options', 'referenceCount',
  'scenario.command', 'scenario.runId', 'scenario.expectedRevision', 'scenario.requestId', 'scenario.scenarioId',
  'scenario.includeArchived', 'scenario.offset', 'scenario.limit', 'scenario.title', 'scenario.locale',
  'scenario.brief', 'scenario.changes', 'scenario.changes.title', 'scenario.changes.archived',
  'scenario.changes.activeStepId', 'scenario.changes.label', 'scenario.changes.tags', 'scenario.changes.tags[]',
  'scenario.changes.pinned', 'scenario.stepId', 'scenario.status', 'scenario.draft', 'scenario.bindings',
  'scenario.activeIterationId', 'scenario.iterationNote', 'scenario.iterationNote.iterationId',
  'scenario.iterationNote.note', 'scenario.items', 'scenario.items[]', 'scenario.items[].ref',
  'scenario.items[].ref.type', 'scenario.items[].ref.assetId', 'scenario.items[].ref.versionId',
  'scenario.items[].ref.projectId', 'scenario.items[].ref.revision', 'scenario.items[].ref.sessionId',
  'scenario.items[].ref.stepId', 'scenario.items[].ref.iterationId',
  'scenario.items[].label', 'scenario.items[].tags', 'scenario.items[].tags[]', 'scenario.items[].stepId',
  'scenario.items[].source', 'scenario.poolItemId', 'scenario.iteration', 'scenario.iteration.source',
  'scenario.iteration.prompt', 'scenario.iteration.settings', 'scenario.iteration.inputs',
  'scenario.iteration.inputs[]', 'scenario.iteration.outputs', 'scenario.iteration.outputs[]',
  'scenario.iteration.outputs[].type', 'scenario.iteration.outputs[].poolItemId',
  'scenario.iteration.outputs[].values', 'scenario.iteration.outputs[].text',
  'scenario.iteration.outputs[].posts', 'scenario.iteration.outputs[].posts[]',
  'scenario.iteration.outputs[].posts[].id', 'scenario.iteration.outputs[].posts[].platform',
  'scenario.iteration.outputs[].posts[].title', 'scenario.iteration.outputs[].posts[].text',
  'scenario.iteration.outputs[].posts[].hashtags', 'scenario.iteration.outputs[].posts[].hashtags[]',
  'scenario.iteration.outputs[].posts[].mediaPoolItemIds', 'scenario.iteration.outputs[].posts[].mediaPoolItemIds[]',
  'scenario.iteration.outputs[].posts[].link', 'scenario.iteration.outputs[].posts[].aspect',
  'scenario.iteration.note', 'scenario.iterationId', 'scenario.modality', 'scenario.model', 'scenario.mode',
  'scenario.prompt', 'scenario.parameters', 'scenario.referencePoolItemIds', 'scenario.referencePoolItemIds[]',
  'scenario.scene', 'scenario.templateId', 'scenario.designProjectId', 'scenario.expectedDesignRevision',
  'scenario.target', 'scenario.alt', 'scenario.projectType', 'scenario.requirements', 'scenario.poolItemIds',
  'scenario.poolItemIds[]', 'scenario.projectId', 'scenario.stepIds', 'scenario.stepIds[]',
  'scenario.activeOnly', 'scenario.includeStandaloneHtml', 'scenario.includeMotionSource',
  // Game tool input fields (kept in sync with shared/game-tools.ts via unit test)
  'multiplayer', 'genre', 'style', 'setting', 'orientation', 'playableAd', 'runtimeKits', 'runtimeKits[]', 'subAction', 'shelfRevision',
  'deletePaths', 'deletePaths[]', 'replaceAll',
  'description', 'controls', 'cover', 'gameplayScreenshots', 'gameplayScreenshots[]', 'i18n', 'room', 'delayMs', 'waitForReadyMs',
  'selfTestReport', 'selfTestReport.outcome', 'selfTestReport.checks', 'selfTestReport.checks[]',
  'selfTestReport.checks[].name', 'selfTestReport.checks[].pass', 'selfTestReport.checks[].detail',
  'selfTestReport.screenshotPaths', 'selfTestReport.screenshotPaths[]', 'selfTestReport.screenshotPath', 'selfTestReport.reason',
  'ads', 'ads.placements', 'ads.placements[]', 'ads.placements[].id', 'ads.placements[].kind',
  'ads.placements[].label', 'ads.placements[].minIntervalSec',
  'actions', 'actions[]', 'actions[].type', 'actions[].key', 'actions[].event', 'actions[].x', 'actions[].y',
  'actions[].selector', 'actions[].button', 'actions[].ms', 'actions[].label', 'actions[].count',
  'actions[].intervalMs', 'actions[].repeat', 'actions[].action',
  'clients', 'durationMs', 'movementThreshold', 'expectedPhase', 'requireSelfTests',
  'scripts', 'scripts[]', 'scripts[][]',
  'scripts[][].type', 'scripts[][].key', 'scripts[][].event', 'scripts[][].x', 'scripts[][].y',
  'scripts[][].selector', 'scripts[][].button', 'scripts[][].ms', 'scripts[][].label', 'scripts[][].count',
  'scripts[][].intervalMs', 'scripts[][].repeat', 'scripts[][].action',
  'scripts[][].fromTick', 'scripts[][].toTick',
  'players', 'maxTicks', 'appid', 'step', 'version', 'desc', 'confirmMissing', 'present',
  'rewardedUnitId', 'interstitialUnitId', 'bannerUnitId', 'adUnits',
  'view', 'type', 'gamePlatform', 'region', 'topicId', 'tags', 'tags[]', 'since', 'until', 'days',
  'filters', 'filters.view', 'filters.type', 'filters.gamePlatform', 'filters.region', 'filters.topicId',
  'filters.tags', 'filters.tags[]', 'filters.since', 'filters.until', 'filters.days',
  'patch', 'focusIds', 'focusIds[]', 'presets', 'presetId', 'note',
  'containerAudit', 'audioAudit', 'personaAudit',
  'chinaStore', 'triage', 'includeTemplates', 'sourceGameId', 'includeMarkdown', 'includeAssetManifest',
  'skillId',
  // OpenDesign Kernel v2 input fields (kept in sync with shared/opendesign-kernel-tools.ts via unit test)
  'studio', 'kind', 'verifier', 'surface', 'kitId', 'catalogId', 'dimension', 'command', 'length',
  'canvasId', 'storyId', 'nodeId', 'aspectRatio',
  'params', 'params.subAction', 'params.delayMs', 'params.waitForReadyMs', 'params.requireSelfTests', 'params.expectedRevision',
  'params.expectedVersionId', 'params.versionId', 'params.commentId', 'params.expectedCommentRevision',
  'params.text', 'params.status', 'params.anchor', 'params.format', 'params.outputPath', 'params.actions',
  'params.actions[]', 'params.actions[].type', 'params.actions[].key', 'params.actions[].event',
  'params.actions[].x', 'params.actions[].y', 'params.actions[].selector', 'params.actions[].button',
  'params.actions[].ms', 'params.actions[].label', 'params.actions[].count', 'params.actions[].intervalMs',
  'params.actions[].repeat', 'params.actions[].action',
  // Design verify input fields (kept in sync with shared/design-tools.ts and shared/opendesign-kernel-tools.ts)
  'viewports', 'viewports[]', 'viewports[].width', 'viewports[].height', 'viewports[].label',
  'steps', 'steps[]', 'steps[].type', 'steps[].selector', 'steps[].value', 'steps[].ms',
  'steps[].textContains', 'steps[].visible', 'steps[].minCount', 'steps[].viewport', 'steps[].label',
  'checkExportedPptx', 'exportId',
] as const;

export const toolErrorCodes = [
  'CAPABILITY_NOT_FOUND', 'CAPABILITY_COMING_SOON', 'CAPABILITY_DEPRECATED', 'CAPABILITY_CHANNEL_DISABLED',
  'CAPABILITY_UNAVAILABLE', 'CAPABILITY_MODEL_INCOMPATIBLE', 'ACCOUNT_NOT_ENTITLED', 'ACCOUNT_SIGNED_OUT',
  'GAME_NOT_FOUND', 'GAME_BROWSER_UNAVAILABLE', 'GAME_BROWSER_LAUNCH_FAILED', 'GAME_BROWSER_BUSY',
  'GAME_BROWSER_EXECUTION_FAILED', 'GAME_SELF_TEST_FAILED', 'GAME_SAVE_CONFLICT',
  'GAME_ROOT_NOT_FOUND', 'GAME_START_TIMEOUT', 'GAME_BLANK_SCREEN', 'GAME_ASSET_LOAD_FAILED',
  'GAME_NO_VISUAL_RESPONSE', 'GAME_NO_LOGIC_MODULE', 'GAME_LOGIC_RUNTIME_ERROR',
  'GAME_SCRIPT_INVALID', 'GAME_VALIDATION_FAILED', 'COMMUNITY_FEED_UNAVAILABLE', 'GAME_EXPORT_INVALID',
  'COMMENT_TARGET_NOT_FOUND', 'COMMENT_NOT_FOUND', 'COMMENT_CONFLICT', 'COMMENT_LIMIT', 'NOT_FOUND', 'UNSUPPORTED',
  'INVALID_ARGUMENT', 'VERSION_CONFLICT', 'PROJECT_NOT_BOUND', 'PROJECT_NOT_FOUND', 'PROJECT_SESSION_MISMATCH',
  'REQUEST_ID_CONFLICT', 'REQUEST_IN_PROGRESS', 'OPTIONS_INVALID', 'REQUEST_STATE_UNKNOWN', 'MCP_TOOL_NOT_EXPOSED', 'EXPORT_BUSY', 'EXPORT_NOT_FOUND',
  'EXPORT_NOT_COMPLETED', 'TEMPLATE_NOT_FOUND', 'TEMPLATE_NOT_EDITABLE', 'SKILL_NOT_FOUND', 'SOURCE_BATCH_TOO_LARGE',
  'INVALID_FILE_TYPE_OR_RESERVED_PATH', 'PROJECT_VALIDATION_FAILED', 'VERSION_NOT_FOUND',
  'WORK_CLOSED', 'WORK_NOT_FOUND', 'WORK_VERSION_MISMATCH', 'WORK_GENERATION_UNTRACKED', 'GENERATION_CONTENT_UNCHANGED',
  'GENERATION_ARTIFACT_INVALID', 'VERSION_NOT_RESTORABLE', 'REVIEW_VERSION_MISMATCH', 'REVIEW_OBJECT_MISMATCH',
  'PREVIEW_TARGET_MISMATCH', 'NATIVE_RUNTIME_NOT_READY', 'ASSET_MEDIA_RUNTIME_NOT_READY', 'EDITOR_RUNTIME_INCOMPATIBLE', 'RUNTIME_NOT_READY',
  'SESSION_NOT_FOUND', 'PROJECT_TRASHED', 'INVALID_CURSOR', 'INVALID_PROJECT_ARCHIVE', 'PROJECT_ARCHIVE_TOO_LARGE',
  'TEMPLATE_NOT_COPYABLE', 'INVALID_REFERENCE_URL', 'INVALID_REVIEW_RANGE', 'UNSUPPORTED_TEXT_TYPE',
  'INVALID_FILE_OFFSET', 'INVALID_UTF8_OFFSET', 'READ_WINDOW_TOO_SMALL', 'TRANSCRIPT_CONFLICT',
  'PROJECT_ARCHIVE_VALIDATION_UNAVAILABLE', 'PROJECT_NOT_READY', 'REVEAL_UNAVAILABLE', 'GENERATION_NOT_FOUND',
  'ASSET_JOB_NOT_FOUND', 'ASSET_NOT_FOUND', 'ASSET_VERSION_NOT_FOUND', 'ASSET_IMPORT_FAILED', 'DUPLICATE_ITEM_ID',
  'FINAL_VIDEO_NOT_READY', 'TEMPLATE_PRESENTATION_INVALID', 'WEBMCP_TRANSPORT_ERROR', 'WEBMCP_CALL_FAILED',
  'STUDIO_TOOL_BLOCKED', 'STUDIO_TOOL_INTERNAL', 'OPENDESIGN_SIGN_IN_REQUIRED',
  // OpenDesign Kernel v2 structured recovery & dispatch error codes
  'INVALID_VERIFIER', 'INVALID_CREATE_PARAMS', 'INVALID_COMMENT_PARAMS', 'DESTRUCTIVE_DELETE_NOT_ALLOWED',
  'UNKNOWN_STUDIO_ACTION', 'VERSIONING_NOT_SUPPORTED', 'UNSUPPORTED_OPERATION', 'UNSUPPORTED_FIELD',
  'INVALID_STEP', 'INVALID_APPID', 'INVALID_VERSION', 'INVALID_DESC', 'INVALID_REQUEST',
  'GENERATION_TIMED_OUT', 'PAID_GENERATION_FORBIDDEN', 'APPROVAL_TIMED_OUT',
  'ABORTED', 'TOOL_FAILED',
] as const;

export const toolFailureDimensions = { error_code: toolErrorCodes, invalid_field: invalidFields, validation_rule: validationRules } as const;

export const assetImportErrorCodes = ['ATTACHMENT_NOT_READABLE', 'ASSET_TOO_LARGE_OR_NOT_FILE', 'INVALID_MEDIA',
  'ITEM_ID_CONFLICT', 'ASSET_NOT_IN_CURRENT_VERSION', 'ASSET_CONTENT_CHANGED', 'FONT_LICENSE_REQUIRES_FONT'] as const;

export const connectorCauseCodes: readonly string[] = ['ENOENT', 'MODULE_NOT_FOUND', 'EACCES', 'EPERM', 'ENOEXEC', 'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENOSPC', 'EINTEGRITY', 'VERSION_MISMATCH', 'UNSUPPORTED_PLATFORM', 'NONZERO_EXIT', 'PROCESS_KILLED'];
export const exportSystemErrorCodes: readonly string[] = ['ENOENT', 'EACCES', 'EPERM', 'ENOEXEC', 'ETIMEDOUT', 'ENOSPC', 'ENOMEM', 'EBUSY', 'EMFILE', 'EIO'];
export const renderFailureReasons = ['browser_start', 'local_port_denied', 'encoder', 'screenshot_timeout', 'socket_buffer_exhausted', 'memory_exhausted', 'browser_protocol_timeout', 'transient_browser_error', 'page_error', 'zero_duration', 'composition_error', 'asset_missing', 'permission_denied', 'command_timeout', 'disk_full', 'file_limit', 'process_signalled', 'unclassified'] as const;
export const verifyFailureReasons = ['timeout', 'tool_unavailable', 'process_error', 'decoder_error', 'no_frames', 'expectation_mismatch', 'missing_audio', 'unexpected_audio', 'audio_codec', 'io_error'] as const;
export type VerifyFailureReason = typeof verifyFailureReasons[number];
export const exportInterruptionReasons = ['queued_blocked_by_active_export', 'queued_never_claimed', 'worker_process_vanished', 'running_deadline_exceeded'] as const;
export type ExportInterruptionReason = typeof exportInterruptionReasons[number];
export const exportFailureStages = ['queued', 'lint', 'render', 'output', 'verification', 'finalize', 'unknown'] as const;
export const webLoginStages = [
  'authorization_start',
  'provider_discovery',
  'token_exchange',
  'identity_verification',
  'workspace_access',
  'session_creation',
] as const;
export type WebLoginStage = (typeof webLoginStages)[number];
export const exportFailureCodes = ['EXPORT_LINT_FAILED', 'EXPORT_RENDER_FAILED', 'EXPORT_RENDER_TIMEOUT',
  'EXPORT_OUTPUT_MISSING', 'EXPORT_OUTPUT_INVALID', 'EXPORT_VERIFICATION_FAILED', 'EXPORT_VERIFICATION_BLOCKED',
  'EXPORT_FINALIZE_FAILED', 'EXPORT_DEADLINE_EXCEEDED', 'EXPORT_WORKER_INTERRUPTED', 'EXPORT_FAILED'] as const;

export type ExportFailure = { systemError?: string; terminalSignal?: 'SIGKILL' | 'SIGTERM' | 'SIGINT' | 'SIGABRT' | 'SIGSEGV' | 'other'; verificationReason?: VerifyFailureReason; verificationExitCode?: number; interruptionReason?: ExportInterruptionReason; checkCode?: string; ruleCount?: number; renderReason?: typeof renderFailureReasons[number]; rendererExitCode?: number; failureStage: typeof exportFailureStages[number]; failureCode: typeof exportFailureCodes[number] };
