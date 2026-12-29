import {
  assetImportErrorCodes, connectorCauseCodes, designScenarioIds, exportInterruptionReasons, exportSystemErrorCodes, renderFailureReasons, verifyFailureReasons,
  exportFailureCodes,
  exportFailureStages,
  mediaGenerationAccountPlans,
  mediaGenerationAspectRatios,
  mediaGenerationAudioKinds,
  mediaGenerationCancelPhases,
  mediaGenerationCancelSources,
  mediaGenerationDestinations,
  mediaGenerationEntrySurfaces,
  mediaGenerationErrorCategories,
  mediaGenerationErrorCodes,
  mediaGenerationExecutorKinds,
  mediaGenerationFailurePhases,
  mediaGenerationInvalidParams,
  mediaGenerationInvalidReasons,
  mediaGenerationModes,
  mediaGenerationPipelineSteps,
  mediaGenerationRejectionCategories,
  mediaGenerationRejectionReasons,
  mediaGenerationResolutions,
  mediaGenerationRouteChannels,
  mediaGenerationSpatialKinds,
  mediaGenerationUpstreamErrorCodes,
  mediaModalities,
  mcpCallerSurfaces,
  kernelStudioIds,
  mcpKernelVersions,
  nativeRuntimeErrorCodes,
  nativeRuntimeSources,
  nativeRuntimeStages,
  superAgentErrorCodes,
  superAgentErrorDetails,
  superAgentErrorDomains,
  superAgentFailedStages,
  toolDimensions,
  toolFailureDimensions,
  webLoginStages,
} from './tool-field-enums.ts';
import type { Entry, Registry } from './core.ts';
import { studioUsageEvents } from './studio-events.ts';
import { observabilityEvents } from './observability-events.ts';
import { templateEntries } from '../shared/template-attribution.ts';
import { OPENDESIGN_KERNEL_ALL_TOOL_NAMES } from '../shared/opendesign-kernel-tool-names.ts';
import { providerSetupEntries, type ProviderSetupEntry } from '../shared/workspace-url.ts';
import { ENTITLEMENT_HOOK_IDS } from '../shared/entitlement-hooks.ts';
export { providerSetupEntries, type ProviderSetupEntry };

export const toolNames = ['motion_capability_discover', 'motion_capability_run', 'motion_job_manage', 'motion_asset_manage',
  'motion_assets', 'motion_media_use', 'motion_list_templates', 'motion_get_template', 'motion_list_skills', 'motion_get_skill', 'motion_create_project', 'motion_open_preview',
  'motion_import_assets', 'motion_get_project', 'motion_edit_project', 'motion_export_request', 'motion_list_versions',
  'motion_restore_version', 'motion_export_cancel', 'motion_project_archive', 'motion_manage_project',
  'motion_design_catalog', 'motion_design_project', 'motion_design_edit', 'motion_design_comments', 'motion_design_verify',
  'motion_game_create', 'motion_game_customize', 'motion_game_get', 'motion_game_read_file', 'motion_game_write_files', 'motion_game_update_meta', 'motion_game_capture_cover', 'motion_game_playtest', 'motion_game_simulate', 'motion_game_trailer', 'motion_game_tune', 'motion_game_validate', 'motion_game_compliance_audit', 'motion_game_set_status', 'motion_game_publish', 'motion_game_wechat', 'motion_game_community'] as const;
const outcome = ['success', 'failure', 'partial', 'cancelled', 'unknown'] as const;
export const kernelV2ToolNames = OPENDESIGN_KERNEL_ALL_TOOL_NAMES;
export const mcpToolNames = [...toolNames, 'motion_show_video', 'motion_show_template_recommendations', ...kernelV2ToolNames] as const;
export const mcpRawToolNames: readonly string[] = [
  ...new Set([
    ...toolNames.map(name => (name.startsWith('motion_') ? `openmotion_${name.slice(7)}` : name)),
    'openmotion_assets_use',
    'motion_assets_use',
    'openmotion_show_video',
    'openmotion_show_template_recommendations',
    ...toolNames,
    'motion_show_video',
    'motion_show_template_recommendations',
    ...kernelV2ToolNames,
  ]),
];
const tool = {
  tool_name: mcpToolNames,
  raw_tool_name: mcpRawToolNames,
  kernel_version: mcpKernelVersions,
  studio_id: kernelStudioIds,
  ...toolDimensions,
  call_id: 'uuid',
  operation_id: 'uuid',
  accepted: 'boolean',
  caller_surface: mcpCallerSurfaces,
} as const;
export const webMcpToolNames = ['openmotion_capability_discover', 'openmotion_capability_run', 'openmotion_job_manage', 'openmotion_asset_manage',
  'openmotion_assets_use', 'openmotion_assets', 'openmotion_media_use', 'openmotion_list_templates', 'openmotion_get_template', 'openmotion_list_skills', 'openmotion_get_skill',
  'openmotion_create_project', 'openmotion_open_preview', 'openmotion_import_assets', 'openmotion_get_project',
  'openmotion_edit_project', 'openmotion_export_request', 'openmotion_list_versions', 'openmotion_restore_version',
  'openmotion_export_cancel', 'openmotion_project_archive', 'openmotion_manage_project',
  'openmotion_design_catalog', 'openmotion_design_project', 'openmotion_design_edit', 'openmotion_design_comments', 'openmotion_design_verify',
  'openmotion_studio_look', 'openmotion_studio_select', 'openmotion_studio_seek',
  'openmotion_studio_frame', 'openmotion_studio_inspect'] as const;
const webMcp = { tool_name: webMcpToolNames, transport: ['webmcp'] } as const;
const generation = { modality: mediaModalities } as const;
const mediaGenerationDimensions = {
  executor_kind: mediaGenerationExecutorKinds,
  provider_kind: ['builtin', 'custom', 'account', 'agent'],
  route_channel: mediaGenerationRouteChannels,
  model_provider: 'slug',
  model_id: 'model_id',
  capability_id: 'code',
  entry_surface: mediaGenerationEntrySurfaces,
  destination: mediaGenerationDestinations,
  generation_mode: mediaGenerationModes,
  audio_kind: mediaGenerationAudioKinds,
  spatial_kind: mediaGenerationSpatialKinds,
  pipeline_step: mediaGenerationPipelineSteps,
  reference_count: 'integer',
  is_edit: 'boolean',
  account_plan: mediaGenerationAccountPlans,
  requested_duration_sec: { min: 0, max: 600, integer: true },
  requested_aspect_ratio: mediaGenerationAspectRatios,
  requested_resolution: mediaGenerationResolutions,
  requested_audio: 'boolean',
} as const;
const superAgentRuntimeKinds = ['local-direct', 'local-bridge', 'remote-service'] as const;
const superAgentIntents = ['chat', 'coding', 'design', 'research', 'visualization', 'image', 'video', 'audio', 'game', 'website', 'slides', 'brand', 'other'] as const;
const superAgentApprovalKinds = ['generation', 'command', 'file', 'tool', 'other'] as const;
export const superAgentFeedbackReasons = [
  'game_fun',
  'game_great_visuals',
  'game_smooth_controls',
  'game_matches_request',
  'game_not_fun',
  'game_weak_visuals',
  'game_clunky_controls',
  'game_buggy_or_broken',
  'game_missed_request',
  'great_result',
  'matches_request',
  'fast_delivery',
  'clear_and_helpful',
  'missed_request',
  'low_quality',
  'broken_or_error',
  'too_slow_or_off_track',
] as const;
const superAgentFeedbackArtifactKinds = [
  'game-project', 'design-project', 'motion-project', 'motion-export',
  'asset-image', 'asset-video', 'asset-audio', 'brand-kit', 'web', 'file', 'model-catalog', 'other',
] as const;
const scenarioStepStatuses = ['todo', 'in-progress', 'done', 'skipped'] as const;
// Studio project ids are UUIDs except the built-in local project, whose id is the literal `project`.
const project = { project_id: 'project_id', project_scope: ['default', 'managed', 'other'] } as const;
const exportSettings = { origin: ['header', 'export_panel', 'composition_card'], format: ['mp4', 'webm', 'mov', 'gif'],
  quality: ['draft', 'standard', 'high'], resolution: ['auto', '1080p', '4k'], fps: ['24', '30', '60', 'other'] } as const;
const countBucket = ['0', '1_5', '6_20', '21_50', 'gt_50', 'unknown'] as const;
const projectScale = { clip_count_bucket: countBucket, asset_count_bucket: countBucket,
  composition_count_bucket: ['1', '2_5', '6_20', 'gt_20', 'unknown'] } as const;
const videoDuration = { video_duration_bucket: ['lt_15s', '15_60s', '1_3min', '3_10min', 'gt_10min', 'unknown'] } as const;
const business = { outcome, project_id: 'uuid', operation_id: 'uuid', replayed: 'boolean', ...toolFailureDimensions } as const;
// A template is identified by its catalogue id only; titles, authors and URLs are never fields.
const template = { template_id: 'slug' } as const;
// Template library browsing. Names follow the shared OpenMotion tracking sheet so website and editor funnels line up.
const hosts = ['codex', 'claude', 'deepseek', 'chatgpt', 'mcp'] as const;
const sortOrder = ['recommended', 'name', 'reverse', 'duration'] as const;
// Where a card or detail came from: the gallery, the related strip, random discovery or previous/next in the detail.
const placement = ['popular', 'catalog', 'related', 'random', 'navigation', 'black_friday'] as const;
// Curated template brand series, distinct from the Brand Kit catalogue. No brand names, copy or URLs.
const templateSeries = { search_id: 'uuid', sort: sortOrder, applied_filter_count: 'integer', series_id: 'slug', series_list_id: 'uuid', series_view_id: 'uuid',
  series_placement: ['top100', 'discovery'], series_surface: ['timeline', 'template_detail'],
  series_position: 'integer', series_rank: 'integer', series_work_count: 'integer', series_work_position: 'integer',
  ranking_policy: ['works59-ctr41-v1', 'catalog-v1'], ranking_snapshot: ['ctr-20261118-v2'] } as const;
const templateDetail = { detail_view_id: 'uuid', detail_mode: ['modal'], resource_kind: ['reference', 'editable_project', 'motion_guide'],
  instruction_kind: ['template_use', 'reference_recreate', 'recreate_submit'] } as const;
const templateSearchContext = { library_view_id: 'uuid', discovery_id: 'uuid', result_set_id: 'uuid' } as const;
const templateList = { ...templateSearchContext, result_count: 'integer', search_id: 'uuid', sort: sortOrder, applied_filter_count: 'integer' } as const;
// Application pages that report their own views and clicks. The template library keeps page_name=studio.
const pages = ['home', 'studio', 'skills', 'brand_kit', 'mcp', 'assets', 'settings', 'projects', 'explore', 'creative_studio', 'api', 'model_overview', 'model_hub'] as const;
// Explore, the top navigation and the creative Studios. Destinations are catalogue ids only: Studio, scene, community, carousel slide or model.
// A model id that is not a bounded slug is left out. Prompts, example text and model labels never become fields.
// A catalogue model key `provider:modelId` is sent as model_provider + model_id; custom providers send neither.
const creative = { studio_id: 'slug', scene_id: 'slug', model_provider: 'slug', model_id: 'model_id', explore_community: 'slug', medium: ['all', 'image', 'video', 'audio'],
  nav_target: 'slug', slide_id: 'slug', collection_id: 'slug', in_overflow: 'boolean', landing: 'boolean',
  // Which primary navigation the build renders: the top tab bar or the app sidebar. Lets one dashboard compare the two layouts.
  nav_layout: ['top', 'sidebar'] } as const;
// A model hub (page=model-hub) and one of its community videos, by catalogue id; whether the viewer is signed in to OpenDesign.
const remixSource = ['card', 'detail', 'campaign_link'] as const;
const modelHub = { hub_id: 'slug', hub_video_id: 'slug', signed_in: 'boolean' } as const;
// One game in Game Studio. Built-in and community games have catalogue ids; games made here have UUIDs. Titles, briefs and URLs never leave the browser.
const game = { game_id: 'code', game_source: ['template', 'community', 'mine'], game_genre: 'slug', game_status: ['draft', 'building', 'ready', 'published', 'failed'],
  game_orientation: ['landscape', 'portrait'], multiplayer: 'boolean' } as const;
// The earnings news block in game info: how many sourced items it showed and which source a user opened. Never titles, names or URLs.
const gameNews = { news_item_count: 'integer', news_item_id: 'slug', news_source_type: ['primary', 'official', 'reported', 'estimate', 'sample'], news_sample: 'boolean',
  // The Community tab feed: which kind of item was used. Never titles, summaries or URLs.
  news_type: ['earnings', 'platform', 'howto', 'trend'], news_new_count: 'integer' } as const;
// One view or board of the game market leaderboards; `curated` is a hand-picked list, `mock` marks boards still showing sample values.
const gameLeaderboard = { leaderboard_id: ['h5_playable', 'market_trends', 'trend_board', 'opportunities', 'monetize', 'new', 'social', 'origin_earn', 'hot', 'remix'], leaderboard_data: ['live', 'curated', 'mock'] } as const;
const webPublishTargets = ['design', 'game', 'motion', 'html'] as const;
/** Game publish wizard targets (studio/src/super-agent/gamePublish/platforms.ts GamePublishPlatformId). */
export const gamePublishPlatforms = ['wechat', 'douyin-minigame', 'qq', 'taptap', 'xiaohongshu', 'douyin', 'playgama', 'crazygames', 'itch', 'telegram', 'openpaas', 'playable-ad'] as const;
const generationOffer = { offer_kind: ['sign_in', 'upgrade'], offer_visit_id: 'uuid' } as const;
// A site campaign or login/upgrade touchpoint shown in the application chrome or studio surfaces.
// hook_id identifies which product touchpoint triggered the flow; entry_id joins the click to sign-in, Pricing visit and payment.
export const entitlementHookIds = [
  ...ENTITLEMENT_HOOK_IDS,
  'onetap', 'failure_card_concurrency', 'failure_card_tier_upgrade', 'failure_card_billing_attention',
  'model_hub_upgrade', 'explore_bf_hero', 'explore_bf_grid',
  'game_publish_signin', 'cloud_share_signin',
  'balance_gate_topup', 'concurrency_gate_upgrade',
  'game_publish_panel_signin', 'game_publish_unlisted_upgrade',
  'game_publish_failed_signin', 'game_publish_post_signin', 'game_publish_telegram_signin',
  // An Agent asked for media while signed out and opened Model providers (entry_from=agent_media_signed_out).
  'agent_media_gate',
  // OpenGame Black Friday / Year-End modal hooks (studio/src/motion/magi2LaunchModalConfig.ts).
  'bf_modal_image', 'bf_modal_discount', 'yearend_modal',
] as const;
export type EntitlementHookId = (typeof entitlementHookIds)[number];
// `destination`: whether an upgrade click opened the console plans dialog or the website Pricing page.
const campaign = { campaign_id: ['black_friday_2026', 'year_end_2026'], entry_id: 'uuid', hook_id: entitlementHookIds, destination: ['amr_plans', 'landing_pricing', 'sign_in'] } as const;
// Year-End commercialization touchpoints (PR #740 02–12; 01 = the Explore hero in #747). Splits one campaign funnel by
// touchpoint, the viewer's current plan and cadence, and the plan the touchpoint recommends. Names and values mirror
// Tracking v2: `plan_tier` / `plan_billing_cycle` as in the AMR `plan_history` table, `plan_tier_target` / `billing_cycle`
// as on AMR `checkout_finished`; `unknown` when the account has not been read yet.
export const yearEndTouchpointIds = ['ye_01', 'ye_02', 'ye_03', 'ye_04', 'ye_05', 'ye_06', 'ye_07', 'ye_08', 'ye_09', 'ye_10', 'ye_11', 'ye_12'] as const;
export const yearEndAccountTiers = ['guest', 'free', 'go', 'plus', 'pro', 'max', 'ultra', 'other', 'unknown'] as const;
const yearEnd = { touchpoint_id: yearEndTouchpointIds, plan_tier: yearEndAccountTiers, plan_billing_cycle: ['monthly', 'yearly', 'unknown'],
  plan_tier_target: ['plus', 'pro', 'max', 'ultra'], billing_cycle: ['monthly', 'yearly'],
  // Which copy variant the touchpoint showed: the account-menu low-quota nudge, or the sidebar card's annual-first strategy.
  offer_variant: ['promo', 'low_quota', 'non_annual_free', 'non_annual_paid', 'annual_low', 'annual_pro', 'annual_max'] } as const;
const entitlementAttribution = {
  gate_reason: ['guest_signin', 'plan_locked', 'insufficient_credits', 'quota_exhausted', 'resolution_locked', 'session_expired', 'other'],
  user_plan: 'code',
} as const;
// Workspace assets: which shelf the library shows and what kind of media an action is about.
const assetKind = ['all', 'image', 'video', 'audio', 'trash'] as const;
const modality = ['image', 'video', 'audio'] as const;
const attributionModality = ['image', 'video', 'audio', 'all'] as const;
// Settings sections as routed in the workspace; providers and Agents are named by their built-in ids only.
const settingsSection = ['account', 'subscription', 'providers', 'models', 'local', 'general', 'appearance', 'privacy', 'about', 'help', 'mcp', 'brand-kit'] as const;
const provider = { provider_id: 'slug', provider_kind: ['builtin', 'custom', 'account', 'agent'] } as const;
const workspacePages = { asset_kind: assetKind, modality, task_mode: ['direct', 'agent'], settings_section: settingsSection, ...provider, agent_id: 'slug',
  manager_tab: ['projects', 'trash'], selection_count: 'integer' } as const;
// MCP connection page: which Agent client tab is shown, how the user reached the page and how they set it up.
const mcpClient = ['codex', 'claude', 'cursor', 'deepseek', 'desktop', 'chatgpt', 'mcp'] as const;
const mcpEntry = ['app_header', 'app_rail', 'settings_general', 'settings_resources', 'home_composer', 'project_composer', 'project_agent', 'platform_export', 'asset_chat', 'direct_link'] as const;
const entryFrom = [...mcpEntry, ...providerSetupEntries] as const;
const referenceEntry = { reference_entry: ['library_home'] } as const;
const referenceSource = { source_kind: ['link', 'local', 'description'] } as const;
const copyMethod = ['clipboard_api', 'exec_command'] as const;
const paletteScope = ['all', 'actions', 'chats', 'templates', 'studios', 'files', 'tools'] as const;
const paletteItemKind = ['action', 'chat', 'motion_template', 'design_template', 'motion_project', 'design_project', 'game_project', 'asset', 'brand_kit', 'workflow', 'studio', 'scene', 'skill', 'design_skill', 'model', 'community'] as const;
const paletteAction = ['open', 'edit_template', 'copy_prompt', 'create_design', 'use_in_super_agent'] as const;
const mcp = { mcp_client: mcpClient, setup_method: ['agent', 'manual'], capability_id: 'slug' } as const;
// A Skill is identified by its catalogue id and group only; the brief text never leaves the browser.
const skill = { skill_id: 'slug', skill_category: ['talking_head', 'product_promos', 'explainers', 'product_ads', 'brand_covers', 'motion_techniques'] } as const;
const skillBrief = { duration_seconds: 'integer', aspect_ratio: ['16:9', '9:16', '1:1'], has_subject: 'boolean', has_style: 'boolean', media_required: 'boolean' } as const;
// A Brand Kit is identified only by its official catalogue id; a user's own kit, website, name and context never become fields.
const brand = { brand_source: ['official', 'mine'], catalog_id: 'slug' } as const;
const brandCollection = ['official', 'mine'] as const;
const brandState = ['queued', 'scanning', 'extracting', 'packaging', 'rendering', 'ready', 'failed', 'cancelled'] as const;
/** Stage names and error kinds of the OpenDesign account connector's `jsonl-v1` sign-in progress lines. */
export const accountStages = ['attempt_started', 'device_auth_create_result', 'activation_ready', 'browser_open_result', 'device_authorization_result', 'token_exchange_result', 'credential_persist_result'] as const;
export const accountErrorKinds = ['network_error', 'browser_open_error', 'oauth_timeout', 'oauth_denied', 'invalid_state', 'credential_persist_error', 'internal_error', 'unknown'] as const;
export const sourceUpdateTriggers = [
  'mcp_auto', 'mcp_background', 'mcp_init', 'studio_notice', 'server_startup', 'server_idle', 'super_agent',
  'cli_check', 'cli_apply', 'cli_auto', 'manual',
] as const;
export type SourceUpdateTrigger = (typeof sourceUpdateTriggers)[number];
export const sourceUpdateCheckStatuses = [
  'disabled', 'unsupported', 'non_target_branch', 'skipped_ttl', 'up_to_date', 'update_available', 'check_failed',
] as const;
export const sourceUpdateApplyStatuses = [
  'disabled', 'unsupported', 'non_target_branch', 'dirty_worktree', 'non_fast_forward',
  'deferred_busy', 'up_to_date', 'updated', 'failed_rolled_back', 'failed',
] as const;
export const sourceUpdateCheckReasons = [
  'none', 'disabled_by_env', 'cloud_deployment', 'test_or_ci_runtime', 'npm_managed_installation',
  'not_git_checkout', 'non_target_branch', 'detached_head', 'timeout', 'network', 'remote_missing',
  'git_error', 'unknown',
] as const;
export type SourceUpdateCheckReason = (typeof sourceUpdateCheckReasons)[number];
export const sourceUpdateFailureStages = [
  'none', 'eligibility', 'dirty_worktree', 'non_fast_forward', 'busy', 'fetch', 'ancestry',
  'reset', 'deps', 'build', 'rollback', 'lock', 'unknown',
] as const;
export type SourceUpdateFailureStage = (typeof sourceUpdateFailureStages)[number];
export const sourceUpdateErrorKinds = [
  'none', 'timeout', 'network', 'file_locked', 'oom', 'build_error', 'npm_error', 'git_error',
  'lock_timeout', 'unknown',
] as const;
export type SourceUpdateErrorKind = (typeof sourceUpdateErrorKinds)[number];
export const sourceUpdateRegistryKinds = ['custom', 'npmjs', 'npmmirror', 'unknown'] as const;
export type SourceUpdateRegistryKind = (typeof sourceUpdateRegistryKinds)[number];
export const sourceUpdateCheckSources = ['cdn_manifest', 'git_ls_remote', 'cache', 'none'] as const;
export type SourceUpdateCheckSource = (typeof sourceUpdateCheckSources)[number];
export const sourceUpdateFetchSources = ['origin', 'origin_retry', 'cdn_bundle', 'mirror', 'none'] as const;
export type SourceUpdateFetchSource = (typeof sourceUpdateFetchSources)[number];
export const sourceUpdateBuildSources = ['prebuilt_cdn', 'local_build', 'none'] as const;
export type SourceUpdateBuildSource = (typeof sourceUpdateBuildSources)[number];

const task = { task_id: 'uuid', task_type: ['asset_import', 'edit', 'export'], project_id: 'code', run_id: 'uuid', operation_id: 'uuid' } as const;
const check = { check_id: 'uuid', check_type: ['technical_export', 'preview_observed', 'content_review', 'local_modification_preservation', 'preview_export_consistency', 'required_content'],
  project_id: 'code', version_id: 'code', subject_id: 'code', checklist_version: 'code', checker_type: ['automated', 'agent', 'user', 'host'] } as const;

const referrerKind = ['direct', 'internal', 'wechat', 'x', 'discord', 'reddit', 'search', 'other'] as const;
const landingAttribution = {
  utm_source: 'code',
  utm_medium: 'code',
  utm_campaign: 'code',
  utm_content: 'code',
  utm_term: 'code',
  referring_domain: 'code',
  referrer_kind: referrerKind,
} as const;
const pageViewFields = { page_name: pages, view_id: 'uuid', embedded: 'boolean', has_project: 'boolean', brand_collection: brandCollection, entry_from: entryFrom, mcp_client: mcpClient, settings_section: settingsSection,
    studio_id: creative.studio_id, scene_id: creative.scene_id, model_provider: creative.model_provider, model_id: creative.model_id, explore_community: creative.explore_community, medium: creative.medium, landing: creative.landing, nav_layout: creative.nav_layout, hub_id: modelHub.hub_id, signed_in: modelHub.signed_in, ...landingAttribution } as const;

export const omEvents = {
  installation_started: { producers: ['installer'], fields: { host_product: ['codex', 'claude', 'deepseek', 'workbuddy', 'other'] }, required: ['host_product'] },
  installation_result: { producers: ['installer'], fields: { outcome: ['success'], host_product: ['codex', 'claude', 'deepseek', 'workbuddy', 'other'] }, required: ['outcome', 'host_product'] },
  ...studioUsageEvents,
  webmcp_tool_started: { producers: ['studio'], fields: { ...webMcp, ...toolDimensions, call_id: 'uuid' },
    required: ['tool_name', 'transport', 'call_id'] },
  webmcp_tool_finished: { producers: ['studio'], fields: { ...webMcp, ...toolDimensions, call_id: 'uuid', outcome, duration_ms: 'integer', ...toolFailureDimensions },
    required: ['tool_name', 'transport', 'call_id', 'outcome', 'duration_ms'] },
  webmcp_registration_result: { producers: ['studio'], fields: { ...webMcp, outcome: ['success', 'failure', 'cancelled'], duration_ms: 'integer' },
    required: ['tool_name', 'transport', 'outcome', 'duration_ms'] },
  mcp_tool_started: { producers: ['mcp', 'worker'], fields: { ...tool, game_id: game.game_id }, required: ['tool_name', 'call_id', 'accepted'] },
  mcp_tool_finished: { producers: ['mcp', 'worker'], fields: { ...tool, game_id: game.game_id, game_status: game.game_status, outcome, duration_ms: 'integer', ...toolFailureDimensions, replayed: 'boolean' },
    required: ['tool_name', 'call_id', 'accepted', 'outcome', 'duration_ms'] },
  project_create_result: { producers: ['mcp'], fields: { ...business, creation_route: ['natural_language', 'template', 'reference_video', 'existing_project'], effect_status: ['applied', 'not_applied', 'unknown'], template_id: 'slug', reference_video_id: 'slug' }, required: ['outcome'] },
  project_open_result: { producers: ['mcp'], fields: { ...business, opened_by_host_status: ['unknown', 'opened', 'not_opened'] }, required: ['outcome'] },
  project_edit_result: { producers: ['mcp'], fields: { ...business, changed_file_count: 'integer' }, required: ['outcome'] },
  version_restore_result: { producers: ['mcp'], fields: business, required: ['outcome'] },
  asset_import_result: { producers: ['mcp'], fields: { ...business, requested_count: 'integer', added_count: 'integer', reused_count: 'integer', failed_count: 'integer' }, required: ['outcome'] },
  asset_import_item_failure: { producers: ['mcp'], fields: { project_id: 'uuid', operation_id: 'uuid', failed_count: 'integer',
    error_code: [...toolFailureDimensions.error_code, ...assetImportErrorCodes] }, required: ['failed_count', 'error_code'] },
  export_request_result: { producers: ['mcp'], fields: { ...business, diagnostics_version: 'integer', blocking_job_id: 'uuid', blocking_state: ['pending', 'running', 'cancelling'], blocking_age_ms: 'integer', job_id: 'uuid', queue_state: ['pending', 'running', 'cancelling', 'cancelled', 'completed', 'failed'] }, required: ['outcome'] },
  export_cancel_result: { producers: ['mcp'], fields: { ...business, job_id: 'uuid', state_after: ['pending', 'running', 'cancelling', 'cancelled', 'completed', 'failed'] }, required: ['outcome'] },
  media_generation_requested: { producers: ['worker'], fields: {
    ...generation, request_id: 'uuid', capability_id: 'code',
    executor_kind: mediaGenerationExecutorKinds,
    spatial_kind: mediaGenerationSpatialKinds,
    entry_surface: mediaGenerationEntrySurfaces, destination: mediaGenerationDestinations,
    generation_mode: mediaGenerationModes, reference_count: 'integer', is_edit: 'boolean',
    has_idempotency_key: 'boolean',
  }, required: ['modality'] },
  media_generation_rejected: { producers: ['worker'], fields: {
    ...generation, ...mediaGenerationDimensions, request_id: 'uuid',
    has_idempotency_key: 'boolean',
    rejection_reason: mediaGenerationRejectionReasons,
    rejection_category: mediaGenerationRejectionCategories,
    runtime_managed: 'boolean',
    runtime_stage: nativeRuntimeStages,
    runtime_error_code: nativeRuntimeErrorCodes,
    runtime_source: nativeRuntimeSources,
  }, required: ['modality', 'request_id', 'rejection_reason', 'rejection_category'] },
  media_generation_replayed: { producers: ['worker'], fields: {
    ...generation, ...mediaGenerationDimensions, request_id: 'uuid', job_id: 'uuid',
    existing_job_state: ['queued', 'running', 'completed', 'failed', 'cancelled'],
  }, required: ['modality', 'request_id', 'job_id', 'existing_job_state'] },
  media_generation_submitted: { producers: ['worker'], fields: {
    ...generation, ...mediaGenerationDimensions, job_id: 'uuid',
    request_id: 'uuid', attempt_id: 'uuid', attempt_number: 'integer',
    attempt_kind: ['initial', 'resume', 'retry_save'],
    has_idempotency_key: 'boolean', queue_depth: 'integer',
  }, required: ['modality', 'job_id'] },
  media_generation_retry_started: { producers: ['worker'], fields: {
    ...generation, ...mediaGenerationDimensions, job_id: 'uuid',
    request_id: 'uuid', attempt_id: 'uuid', attempt_number: 'integer',
    attempt_kind: ['resume', 'retry_save'],
    previous_error_code: mediaGenerationErrorCodes,
    previous_failure_phase: mediaGenerationFailurePhases,
  }, required: ['modality', 'job_id', 'attempt_id', 'attempt_number', 'attempt_kind'] },
  media_generation_retry_rejected: { producers: ['worker'], fields: {
    ...generation, ...mediaGenerationDimensions, job_id: 'uuid',
    request_id: 'uuid',
    attempt_kind: ['resume', 'retry_save'],
    rejection_reason: mediaGenerationRejectionReasons,
    rejection_category: mediaGenerationRejectionCategories,
  }, required: ['modality', 'job_id', 'attempt_kind', 'rejection_reason', 'rejection_category'] },
  media_generation_result: { producers: ['worker'], fields: {
    ...generation, ...mediaGenerationDimensions, job_id: 'uuid',
    request_id: 'uuid', attempt_id: 'uuid', attempt_number: 'integer',
    job_state: ['completed', 'failed', 'cancelled'], asset_count: 'integer',
    duration_ms: 'integer', queue_wait_ms: 'integer', end_to_end_ms: 'integer',
    upload_ms: 'integer', remote_ms: 'integer', download_ms: 'integer', save_ms: 'integer',
    cancel_wait_ms: 'integer',
    attempt_kind: ['initial', 'resume', 'retry_save'], remote_terminal: 'boolean',
    has_remote_id: 'boolean', remote_task_id: 'code', is_resumable: 'boolean', save_pending: 'boolean',
    reconnected_count: 'integer', total_output_bytes: { min: 0, max: 536_870_912, integer: true },
    failure_phase: mediaGenerationFailurePhases,
    phase_before_cancel: mediaGenerationCancelPhases,
    last_active_phase: mediaGenerationCancelPhases,
    cancel_source: mediaGenerationCancelSources,
    http_status: { min: 100, max: 599, integer: true },
    codex_exit_code: { min: -2_147_483_648, max: 4_294_967_295, integer: true },
    upstream_error_code: mediaGenerationUpstreamErrorCodes,
    invalid_param: mediaGenerationInvalidParams,
    invalid_reason: mediaGenerationInvalidReasons,
    error_code: mediaGenerationErrorCodes,
    error_category: mediaGenerationErrorCategories,
    previous_error_code: mediaGenerationErrorCodes,
    previous_failure_phase: mediaGenerationFailurePhases,
    runtime_managed: 'boolean',
    runtime_stage: nativeRuntimeStages,
    runtime_error_code: nativeRuntimeErrorCodes,
    runtime_source: nativeRuntimeSources,
  }, required: ['modality', 'job_id', 'job_state', 'asset_count'] },
  export_result: { producers: ['worker'], fields: { job_id: 'uuid', job_state: ['completed', 'failed', 'cancelled'], duration_ms: 'integer', technical_check: ['passed', 'failed', 'unknown'], diagnostics_version: 'integer', check_code: 'code', rule_count: 'integer', verification_reason: verifyFailureReasons, verification_exit_code: 'integer', interruption_reason: exportInterruptionReasons, system_error: exportSystemErrorCodes, terminal_signal: ['SIGKILL', 'SIGTERM', 'SIGINT', 'SIGABRT', 'SIGSEGV', 'other'], render_reason: renderFailureReasons, renderer_exit_code: 'integer', stage_duration_ms: 'integer', queue_duration_ms: 'integer', failure_stage: exportFailureStages, error_code: exportFailureCodes }, required: ['job_id', 'job_state', 'duration_ms', 'technical_check'] },
  // One per finished OpenDesign sign-in attempt. `replaced` is an interrupted attempt the service refused; the same
  // sign-in continues with a new attempt. Times are milliseconds since the click. Stage values come from the connector
  // protocol; only confirmed account IDs are allowed, never links, authorization codes or credentials.
  account_sign_in_result: { producers: ['mcp', 'api'], fields: { attempt_id: 'uuid', outcome: ['success', 'failure', 'cancelled', 'replaced'],
    is_new_user: 'boolean',
    source_product: ['openmotion', 'opengame'], source_detail: ['openmotion_editor_login', 'opengame_editor_login', ...entitlementHookIds], hook_id: entitlementHookIds, entry_id: 'uuid', entry_occurred_at: 'timestamp',
    entry_from: providerSetupEntries, studio_id: 'studio_slug', modality: attributionModality, amr_user_id: 'code',
    error_code: ['connector_unavailable', 'setup_failed', 'interrupted', 'authorization_expired', 'credentials_rejected'],
    diagnostics_version: 'integer', create_retry_count: 'integer', poll_retry_count: 'integer', interruption: ['process_signal', 'connector_exit_130', 'client_deadline'], cancel_source: ['app', 'browser', 'shutdown', 'silent_sync'], failed_stage: accountStages, web_failed_stage: webLoginStages, network_reason: ['dns', 'connection_refused', 'connection_reset', 'timeout'], connector_cause: connectorCauseCodes, http_status: { min: 100, max: 599, integer: true }, connector_problem: ['npm_missing', 'install_timeout', 'install_failed', 'start_failed'], connector_version: 'code', resumed: 'boolean',
    last_stage: accountStages, last_result: ['started', 'success', 'failed'], error_kind: accountErrorKinds, browser_opened: 'boolean',
    receipt: ['accepted', 'rejected'], exit_code: 'integer', duration_ms: 'integer', prepare_ms: 'integer', link_ms: 'integer', approved_ms: 'integer' },
    required: ['attempt_id', 'outcome', 'connector_version', 'resumed', 'duration_ms'] },
  work_generation_stage: { producers: ['mcp', 'worker'], fields: {
    work_id: 'uuid', project_id: 'code', stage: ['started', 'generated', 'edited', 'exported'],
    task_type: ['create', 'modify'], version_id: 'code', revision: 'code',
    export_route: ['mcp', 'studio'], template_id: 'slug',
    creation_route: ['natural_language', 'template', 'reference_video', 'existing_project'],
    attribution_source: ['project_catalog', 'none'],
  }, required: ['work_id', 'project_id', 'stage', 'task_type'] },
  // Terminal Super Agent turn and approval outcomes. No prompts, replies, titles or raw error text.
  super_agent_turn_result: { producers: ['worker'], fields: {
    runtime_kind: superAgentRuntimeKinds, engine: 'slug', model_id: 'model_id',
    permission_mode: ['on-request', 'auto'], intent: superAgentIntents,
    design_scenario: designScenarioIds,
    outcome: ['completed', 'failed', 'cancelled'], duration_ms: 'integer',
    tool_call_count: 'integer', approval_count: 'integer', artifact_count: 'integer', changed_file_count: 'integer',
    turn_artifact_count: 'integer', game_ready_after_turn: 'boolean',
    turn_index: 'integer', is_resume: 'boolean', resumed_from_stale: 'boolean',
    input_tokens: { min: 0, max: 10_000_000_000, integer: true },
    cached_input_tokens: { min: 0, max: 10_000_000_000, integer: true },
    cache_write_input_tokens: { min: 0, max: 10_000_000_000, integer: true },
    output_tokens: { min: 0, max: 10_000_000_000, integer: true },
    reasoning_output_tokens: { min: 0, max: 10_000_000_000, integer: true },
    context_compacted_count: 'integer',
    error_code: superAgentErrorCodes,
    error_domain: superAgentErrorDomains,
    error_detail: superAgentErrorDetails,
    // Structured failure fingerprint only (rpc_/http_/errno_/exit_/signal_ + code); never message text.
    error_signature: 'code',
    failed_stage: superAgentFailedStages,
    thread_lock_recovered: 'boolean',
  }, required: ['runtime_kind', 'engine', 'permission_mode', 'outcome', 'duration_ms', 'tool_call_count', 'approval_count', 'artifact_count'] },
  super_agent_approval_result: { producers: ['worker'], fields: {
    runtime_kind: superAgentRuntimeKinds, approval_kind: superAgentApprovalKinds,
    decision: ['approved', 'rejected'], always_allow: 'boolean', wait_ms: 'integer',
  }, required: ['runtime_kind', 'approval_kind', 'decision', 'always_allow', 'wait_ms'] },
  // Committed per-turn thumbs up/down feedback. Closed reason tags only; raw notes never leave the machine.
  super_agent_turn_feedback: { producers: ['worker'], fields: {
    runtime_kind: superAgentRuntimeKinds, engine: 'slug', model_id: 'model_id',
    intent: superAgentIntents, design_scenario: designScenarioIds, feedback_scene: ['game', 'general'],
    action: ['rate', 'update_reason', 'clear'],
    rating: ['positive', 'negative', 'none'],
    previous_rating: ['positive', 'negative', 'none'],
    primary_reason: superAgentFeedbackReasons,
    reason_tags: 'code',
    reason_count: 'integer',
    has_note: 'boolean',
    note_length: 'integer',
    has_artifact: 'boolean',
    artifact_kind: superAgentFeedbackArtifactKinds,
  }, required: ['runtime_kind', 'engine', 'intent', 'feedback_scene', 'action', 'rating', 'previous_rating', 'reason_count', 'has_note', 'has_artifact'] },
  // Terminal Scenario Workflow run and step milestones. No briefs, titles or prompt text.
  scenario_run_result: { producers: ['worker'], fields: {
    scenario_id: 'slug', action: ['create', 'archive', 'unarchive', 'export'],
    outcome: ['success', 'failure'], completed_step_count: 'integer', total_step_count: 'integer',
    pool_item_count: 'integer', duration_ms: 'integer',
  }, required: ['scenario_id', 'action', 'outcome', 'completed_step_count', 'total_step_count', 'pool_item_count'] },
  scenario_step_result: { producers: ['worker'], fields: {
    scenario_id: 'slug', step_id: 'slug',
    action: ['status_change', 'generate', 'create_page', 'create_motion', 'link_design', 'link_motion', 'add_iteration'],
    step_status: scenarioStepStatuses, outcome: ['success', 'failure'],
  }, required: ['scenario_id', 'step_id', 'action', 'outcome'] },
  host_run_started: { producers: ['mcp'], fields: { run_id: 'uuid', entry_type: ['mcp'], task_type: ['create', 'modify'], delivery_mode: ['preview', 'technical_export'] }, required: ['run_id', 'entry_type', 'task_type'] },
  host_run_delivered: { producers: ['mcp', 'worker'], fields: { run_id: 'uuid', delivery_mode: ['preview', 'technical_export'], project_id: 'code', revision: 'code', delivery_evidence_ref: 'code' }, required: ['run_id', 'delivery_mode', 'project_id', 'revision'] },
  host_run_failed: { producers: ['mcp', 'worker'], fields: { run_id: 'uuid', task_type: ['create', 'modify'], error_code: 'code', stage: 'code' }, required: ['run_id', 'task_type', 'error_code'] },
  host_run_cancelled: { producers: ['mcp', 'worker'], fields: { run_id: 'uuid', task_type: ['create', 'modify'], reason_code: 'code' }, required: ['run_id', 'task_type', 'reason_code'] },
  host_state_changed: { producers: ['mcp', 'worker'], fields: { run_id: 'uuid', sequence: 'integer', state: ['active', 'waiting_tools', 'waiting_user', 'delivered', 'failed', 'cancelled', 'unknown'], phase: 'code', state_reason: 'code' }, required: ['run_id', 'sequence', 'state', 'phase'] },
  host_preview_observed: { producers: ['mcp'], fields: { run_id: 'uuid', project_id: 'code', revision: 'code', version_id: 'code', visibility: ['visible', 'queued', 'hidden', 'unavailable'], content_verified: 'boolean', observation_source: ['host_reported'] }, required: ['run_id', 'project_id', 'revision', 'version_id', 'visibility', 'content_verified', 'observation_source'] },
  task_accepted: { producers: ['mcp', 'worker'], fields: { ...task, accepted_at: 'timestamp', deadline_at: 'timestamp' }, required: ['task_id', 'task_type', 'accepted_at', 'deadline_at'] },
  task_terminal: { producers: ['mcp', 'worker'], fields: { ...task, outcome: ['success', 'failure', 'unknown', 'cancelled'], applied: ['true', 'false', 'unknown'], terminal_at: 'timestamp', error_code: 'code' }, required: ['task_id', 'task_type', 'outcome', 'applied', 'terminal_at'] },
  task_status_reconciled: { producers: ['mcp', 'worker'], fields: { ...task, previous_outcome: ['success', 'failure', 'unknown', 'cancelled'], new_outcome: ['success', 'failure', 'unknown', 'cancelled'], reason_code: 'code', reconciled_at: 'timestamp' }, required: ['task_id', 'task_type', 'previous_outcome', 'new_outcome', 'reason_code', 'reconciled_at'] },
  check_required: { producers: ['mcp', 'worker'], fields: { ...check, required: 'boolean' }, required: ['check_id', 'check_type', 'project_id', 'version_id', 'subject_id', 'checklist_version', 'checker_type', 'required'] },
  check_completed: { producers: ['mcp', 'worker'], fields: { ...check, result: ['pass', 'fail', 'unreviewed', 'error'], evidence_ref: 'code', duration_ms: 'integer' }, required: ['check_id', 'check_type', 'project_id', 'version_id', 'subject_id', 'checklist_version', 'checker_type', 'result'] },
  queue_snapshot: { producers: ['worker'], fields: { instance_id: 'uuid', task_type: ['asset_import', 'export', 'all'], queued_count: 'integer', running_count: 'integer', available_slots: 'integer', counts_complete: 'boolean' }, required: ['instance_id', 'task_type', 'queued_count', 'running_count', 'available_slots', 'counts_complete'] },
  worker_heartbeat: { producers: ['worker'], fields: { collector_id: 'uuid', instance_id: 'uuid', active: 'boolean', queue_count: 'integer' }, required: ['collector_id', 'instance_id', 'active', 'queue_count'] },
  incident_confirmed: { producers: ['mcp', 'worker'], fields: { incident_id: 'uuid', incident_type: ['false_success', 'duplicate_charge', 'content_loss', 'cross_project_write', 'wrong_version_delivery', 'other'], severity: ['sev1', 'sev2', 'sev3'], subject_id: 'code', persist_reason: ['ownership_changed', 'permission_denied', 'out_of_space', 'missing_file', 'unknown'], evidence_ref: 'code' }, required: ['incident_id', 'incident_type', 'severity', 'subject_id'] },
  recovery_recorded: { producers: ['mcp', 'worker'], fields: { incident_id: 'uuid', test_case_id: 'code', fault_type: 'code', data_integrity: ['preserved', 'lost', 'unknown'], duplicate_charge_check: ['clear', 'found', 'unknown'], recovery_result: ['success', 'failure', 'unknown'] }, required: ['incident_id', 'test_case_id', 'fault_type', 'data_integrity', 'duplicate_charge_check', 'recovery_result'] },
  page_view: { producers: ['studio'], fields: pageViewFields, required: ['page_name', 'view_id', 'embedded', 'has_project'] },
  provider_setup_opened: { producers: ['mcp', 'worker'], fields: { entry_from: providerSetupEntries, presentation: ['foreground', 'background', 'now'], embedded: 'boolean', studio_id: 'slug', modality: attributionModality },
    required: ['entry_from', 'presentation', 'embedded'] },
  upgrade_link_result: { producers: ['mcp'], fields: { entry_from: ['agent_media_upgrade_free', 'agent_media_upgrade_go', 'agent_media_balance_low'], entry_id: 'uuid', outcome: ['success', 'failure'], channel: ['mcp_stdio', 'mcp_http'], studio_id: 'studio_slug', modality: attributionModality },
    required: ['entry_from', 'outcome'] },
  studio_load_result: { producers: ['studio'], fields: { load_id: 'uuid', outcome, duration_ms: 'integer', embedded: 'boolean', ...project, ...projectScale, ...template }, required: ['load_id', 'outcome', 'duration_ms', 'embedded'] },
  ui_click: { producers: ['studio'], fields: { page_name: pages,
    area: ['workspace', 'templates', 'template_card', 'template_detail', 'template_instruction', 'template_discovery', 'template_series_card', 'template_series_detail',
      'skill_intro', 'skill_discovery', 'skill_card', 'skill_detail', 'skill_command',
      'brand_collection', 'brand_library', 'brand_card', 'brand_detail',
      'header', 'project_drawer', 'left_panel', 'right_panel', 'clips', 'assets', 'catalog',
      'preview', 'properties', 'layers', 'timeline', 'export_panel', 'settings',
      'mcp_client', 'mcp_setup', 'mcp_start', 'mcp_templates', 'mcp_capabilities', 'mcp_resources', 'mcp_faq', 'mcp_footer',
      'assets_library', 'asset_detail', 'asset_create', 'asset_tasks',
      'settings_nav', 'provider_list', 'provider_detail', 'default_agent', 'local_agents', 'account', 'diagnostics', 'help_resources',
      'project_manager', 'version_history',
      'creative_nav', 'explore_tabs', 'explore_spotlight', 'explore_featured', 'explore_feed', 'explore_collection', 'capability_index', 'studio_bar', 'model_overview',
      'hub_header', 'hub_hero', 'hub_videos', 'hub_video_detail', 'hub_availability', 'campaign_banner', 'campaign_modal',
      'game_composer', 'game_market', 'game_leaderboard', 'game_community', 'game_detail', 'game_news', 'game_handoff', 'game_sidebar', 'game_build_wait', 'game_remix', 'web_publish', 'game_publish',
      'command_palette', 'template_zero_result_skills', 'entitlement_modal', 'entitlement_gate',
      'sidebar', 'account_menu', 'model_picker', 'generation_params',
      'game_share_guide', 'ads_hero', 'ads_kits', 'ads_templates', 'ads_recreate', 'ads_workbench'],
    element: ['new_creation', 'recent_session', 'open_project', 'select_template', 'copy_template',
      'select_work', 'select_chapter', 'browse_timeline', 'expand_learning', 'compare_brands',
      'open_detail', 'start_use', 'expand_instruction', 'open_collection', 'category_select', 'filter_open', 'filter_clear',
      'search_focus', 'clear_search', 'reference', 'describe', 'reference_source_select', 'choose_local_video', 'copy_brief', 'filter_option', 'sort_option', 'surprise_me', 'submit_video', 'detail_previous', 'detail_next',
      'download_guide', 'download_project', 'view_full_page', 'view_repository', 'view_source',
      'view_guide', 'back_to_template', 'handoff_help', 'copy_color', 'back_to_project', 'retry_template_project', 'check_template_project', 'open_prepared_project',
      'submit_skill', 'copy_instruction', 'open_command', 'copy_command', 'close_detail',
      'collection_tab', 'new_brand_kit', 'download_package',
      'export', 'template_library', 'open_project_drawer', 'new_project', 'switch_project', 'project_search', 'theme_toggle',
      'language_change', 'privacy_settings', 'usage_data_toggle',
      'tab_clips', 'tab_assets', 'tab_catalog', 'tab_properties', 'tab_layers', 'tab_export',
      'select_clip', 'asset_search', 'asset_filter', 'catalog_search', 'catalog_filter',
      'select_element', 'play', 'pause', 'seek', 'speed_change', 'loop_toggle', 'expand_preview', 'restore_preview', 'locate_layer',
      'tool_select', 'tool_split', 'copy', 'snap_toggle', 'zoom_in', 'zoom_out', 'zoom_fit', 'zoom_selection', 'ruler_seek', 'fx_badge',
      'start_export', 'cancel_render', 'download_render', 'delete_render', 'ffmpeg_recheck', 'copy_install_command',
      'ask_agent_element', 'ask_agent_clip', 'ask_agent_time_range', 'ask_agent_playhead', 'ask_agent_catalog_item',
      'preview_template', 'use_template', 'template_category', 'template_search',
      'client_tab', 'setup_method', 'connection_guide', 'download_config', 'use_local_agent', 'open_library', 'manage_providers',
      'view_documentation', 'community', 'report_issue', 'faq_open', 'tool_list_open', 'scroll_to_section',
      'kind_filter', 'trash_view', 'upload', 'open_asset', 'create_asset', 'mode_switch', 'add_reference', 'edit_version', 'use_as_reference',
      'download_asset', 'switch_version', 'select_task', 'cancel_task', 'retry_save', 'resume_task',
      'section_select', 'select_provider', 'add_provider', 'provider_filter', 'select_agent', 'rescan_agents', 'open_terminal',
      'sign_in', 'sign_out', 'cancel_sign_in', 'refresh_billing', 'manage_subscription', 'open_console', 'recharge', 'export_diagnostics', 'open_resource',
      'import_projects', 'export_projects', 'manager_tab', 'rename_project', 'duplicate_project', 'trash_project', 'restore_project',
      'delete_project', 'copy_path', 'reveal_project', 'open_history', 'history_filter', 'select_version', 'keep_current', 'pin_version', 'restore_version',
      'nav_explore', 'nav_media', 'nav_mcp', 'nav_api', 'nav_studio', 'nav_more', 'nav_menu', 'select_scene', 'select_model', 'select_skill', 'select_client', 'filter_scene_models',
      'community_tab', 'creators', 'media_filter', 'open_scene', 'open_skill', 'open_template', 'try_prompt', 'open_studio', 'slide_select', 'slide_toggle', 'slide_action',
      'load_more', 'view_all_templates', 'models_toggle', 'skill_category', 'open_brand_kit', 'open_assets', 'open_providers', 'open_mcp', 'open_skills',
      'back_to_explore', 'open_editor', 'scene_tab', 'open_in_studio', 'connect_key', 'manage_connection', 'view_plans',
      'claim_offer', 'close_banner', 'open_pricing', 'start_sign_in', 'open_balance', 'view_running_tasks', 'view_billing',
      'copy_prompt', 'submit_game', 'game_option', 'open_game', 'remix_game', 'favorite_game', 'like_game', 'dislike_game', 'copy_game_link', 'edit_in_agent', 'continue_in_agent', 'copy_host_prompt',
      'open_in_codex', 'open_external', 'reload_game', 'fullscreen_game', 'game_tab', 'open_publish', 'toggle_link_access', 'publish_link', 'new_link', 'copy_publish_link',
      'play_while_waiting', 'enable_notifications', 'back_to_build', 'play_built_game', 'dismiss_build_notice',
      'skin_option', 'param_slider', 'reset_params', 'make_mine', 'compare_toggle', 'swap_hero', 'agent_suggestion', 'share_copy', 'remix_again', 'play_new_version',
      'hero_option', 'hero_ai_open', 'hero_ai_generate', 'hero_ai_keep_current', 'theme_ai_open', 'theme_ai_generate', 'theme_ai_keep_current',
      'create_trailer', 'regenerate_trailer', 'open_trailer_project', 'open_game_studio', 'view_all_games', 'open_news_source', 'open_news_topic', 'follow_community', 'like_post', 'react_post', 'open_post', 'choose_platform', 'open_platform_link',
      'open_palette', 'select_result', 'scope_tab', 'popular_topic', 'ask_super_agent',
      'share_from_guide', 'dismiss_share_guide',
      'open_skill_fallback', 'toggle_options', 'toggle_instruction', 'run_super_agent',
      'close_modal', 'check_balance',
      'open_account', 'open_subscription', 'open_upgrade', 'open_browser_signin', 'get_api_key', 'open_account_settings', 'connect_provider'],
    // The chosen value of a control with a small fixed set of choices; never free text.
    option: ['on', 'off', 'light', 'dark', 'en', 'zh-CN', 'ja', 'ko', 'de', 'fr', 'ru', 'es', 'pt-BR', 'it', 'tr',
      'all', 'images', 'video', 'audio', 'fonts',
      'captions', 'code-animation', 'vfx', 'transitions', 'effects', 'text-effects', 'social', 'data', 'scenes',
      '0.25', '0.5', '1', '1.5', '2', 'featured', 'ads', 'clone', 'motion', 'script', 'pinned', 'other'],
    interaction_method: ['pointer', 'keyboard'], ...project, ...template, ...templateSeries,
    chapter_index: 'integer', browse_method: ['arrow', 'drag'], direction: ['previous', 'next'],
    placement, position: 'integer', template_action: ['recreate', 'recreate_submit', 'open_edit'], target_agent: hosts,
    copy_attempt_id: 'uuid', copy_status: ['clipboard_written', 'failed'], prompt_edited: 'boolean', download_attempt_id: 'uuid', source_template_id: 'slug', operation_id: 'uuid',
    filter_group: ['brand', 'uses', 'styles', 'industries', 'creationModels', 'colors', 'ratio', 'duration', 'editable'], filter_value: 'slug',
    selected: 'boolean', expanded: 'boolean', previous_sort: sortOrder, changed: 'boolean', ...templateDetail, ...templateList,
    ...skill, ...brand, brand_collection: brandCollection, ...mcp, entry_from: entryFrom, ...referenceEntry, ...referenceSource,
    doc_id: ['mcp_tools', 'skills', 'agent_adapters', 'docs_home', 'repository'], section_id: 'slug', faq_index: 'integer',
    search_scope: paletteScope, palette_item_kind: paletteItemKind, palette_action: paletteAction, resource_id: 'slug',
    ...workspacePages, modality: attributionModality, ...creative, studio_id: 'studio_slug', ...modelHub, remix_source: remixSource, ...campaign, ...yearEnd, ...generationOffer,
    ...entitlementAttribution, ...game, ...gameLeaderboard, game_option_kind: ['genre', 'style', 'setting', 'orientation', 'playable_ad', 'multiplayer'], game_view: ['preview', 'code', 'trailer'], ...gameNews, publish_target: webPublishTargets, publish_platform: gamePublishPlatforms, ...landingAttribution },
    required: ['page_name', 'area', 'element'] },
  // Studio UI exports run in the editor's own render pipeline, not the worker that owns export_result.
  studio_export_request_result: { producers: ['studio'], fields: { export_id: 'uuid', diagnostics_version: 'integer', outcome: ['accepted', 'rejected', 'unknown'], ...exportSettings,
    error_code: ['FFMPEG_MISSING', 'SERVER_UNREACHABLE', 'SERVICE_UNAVAILABLE', 'REQUEST_REJECTED', 'SERVER_ERROR', 'INVALID_RESPONSE', 'RUNTIME_NOT_READY'], ...videoDuration, ...projectScale, ...project, ...template },
    required: ['export_id', 'outcome', 'origin', 'format', 'quality', 'resolution', 'fps'] },
  studio_export_result: { producers: ['studio'], fields: { export_id: 'uuid', diagnostics_version: 'integer', render_reason: renderFailureReasons, job_state: ['completed', 'failed', 'cancelled'], duration_ms: 'integer',
    ...exportSettings, error_code: ['RENDER_FAILED', 'CONNECTION_LOST'], ...videoDuration, ...project, ...template },
    required: ['export_id', 'job_state', 'duration_ms', 'origin', 'format', 'quality', 'resolution', 'fps'] },
  studio_notice_shown: { producers: ['studio'], fields: { notice: ['ffmpeg_missing', 'external_file_conflict', 'project_unreachable', 'host_app_handoff'], ...project }, required: ['notice'] },
  // One per committed manual change; failures come from Studio's save-failure reporter.
  studio_edit_result: { producers: ['studio'], fields: { outcome: ['success', 'failure'],
    edit_kind: ['move', 'resize', 'rotate', 'crop', 'text', 'font_family', 'font_size', 'text_color', 'text_align', 'fill', 'opacity', 'style',
      'timing', 'layer_order', 'visibility', 'group', 'delete', 'duplicate', 'paste',
      'timeline_move', 'timeline_trim', 'timeline_split', 'add_asset', 'add_catalog_item', 'add_composition', 'keyframe', 'animation',
      'project_rename', 'asset_rename', 'asset_delete', 'other'],
    surface: ['header', 'canvas', 'properties', 'layers', 'timeline', 'assets', 'catalog', 'other'],
    error_code: ['CONFLICT', 'REQUEST_REJECTED', 'SERVER_ERROR', 'UNKNOWN'], ...project },
    required: ['outcome', 'edit_kind', 'surface'] },
  studio_history_step_result: { producers: ['studio'], fields: { action: ['undo', 'redo'], outcome: ['success', 'unavailable', 'failure'],
    interaction_method: ['pointer', 'keyboard'], ...project }, required: ['action', 'outcome'] },
  studio_asset_import_result: { producers: ['studio'], fields: { outcome: ['success', 'partial', 'failure', 'unknown'],
    entry_point: ['assets_button', 'assets_drop', 'timeline_button', 'timeline_drop', 'properties', 'library_button', 'library_drop', 'library_new_version', 'template_reference', 'other'],
    requested_count: 'integer', added_count: 'integer', failed_count: 'integer', unknown_count: 'integer', pending_count: 'integer',
    error_category: ['too_large', 'unsupported_format', 'unreadable', 'runtime_not_ready', 'other'], ...project, ...templateList, ...referenceEntry },
    required: ['outcome', 'entry_point', 'requested_count', 'added_count', 'failed_count'] },
  // A surface that became visible: the library, a template card, one template's detail, or the instruction to copy.
  // A card counts once it is at least half visible for a second, once per result set.
  surface_view: { producers: ['studio'], fields: { page_name: pages, area: ['template_library', 'template_card', 'template_detail', 'template_instruction', 'template_discovery', 'template_related', 'template_guide', 'skill_detail', 'brand_detail', 'template_series_card', 'template_series_detail', 'template_series_work', 'campaign_banner', 'campaign_modal', 'command_palette', 'template_zero_result_skills', 'asset_create', 'account', 'entitlement_modal', 'entitlement_gate', 'explore_featured', 'explore_collection', 'game_market', 'game_community', 'game_detail', 'game_news', 'game_handoff', 'game_leaderboard', 'game_remix', 'hub_header', 'hub_videos', 'provider_detail', 'ads_recreate', 'ads_workbench',
      'header', 'sidebar', 'account_menu', 'model_picker', 'generation_params', 'game_build_wait'],
    element: ['library', 'card', 'detail', 'instruction', 'search_recovery', 'reference', 'related', 'guide', 'banner', 'palette', 'skill_fallback', 'modal', 'gate_card', 'handoff', 'news', 'leaderboard', 'pricing_entry', 'upgrade', 'tier_badge'], ...generationOffer, settings_section: settingsSection, scene_id: creative.scene_id, collection_id: creative.collection_id, ...campaign, ...yearEnd, filter_value: 'slug', placement, position: 'integer', source_template_id: 'slug', ...templateList, ...templateDetail, ...template, ...templateSeries,
    ...skill, ...brand, ...referenceEntry, brand_state: brandState, recovery_reason: ['no_results', 'unsuitable', 'catalog_empty'],
    studio_id: 'studio_slug', modality: attributionModality, model_id: creative.model_id, model_provider: creative.model_provider, ...entitlementAttribution,
    ...game, ...gameLeaderboard, ...gameNews, publish_target: webPublishTargets, ...modelHub, ...landingAttribution },
    required: ['page_name', 'area', 'element'] },
  // Global Cmd+K command palette settled search; one per settled query, never per keystroke.
  command_palette_search_result: { producers: ['studio'], fields: { page_name: pages, area: ['command_palette'],
    search_id: 'uuid', search_keyword: 'text', query_length: 'integer', result_count: 'integer',
    search_scope: paletteScope, outcome: ['success'] },
    required: ['search_id', 'query_length', 'result_count', 'search_scope', 'outcome'] },
  // One per settled query, never per keystroke. `search_keyword` is the only free-text field in this registry.
  template_search_result: { producers: ['studio'], fields: { page_name: ['home', 'studio'], area: ['template_discovery'],
    search_keyword: 'text', query_length: 'integer', outcome: ['success', 'failure'], ...templateList },
    required: ['search_id', 'query_length', 'result_count', 'outcome'] },
  template_search_handoff_result: { producers: ['studio'], fields: { page_name: ['studio'], area: ['template_discovery'],
    handoff_attempt_id: 'uuid', ...referenceSource, handoff_status: ['clipboard_written', 'manual_fallback', 'draft_added', 'failure'], copy_method: copyMethod, ...templateList, ...referenceEntry },
    required: ['handoff_attempt_id', 'source_kind', 'handoff_status'] },
  template_filter_result: { producers: ['studio'], fields: { page_name: ['home', 'studio'], area: ['template_discovery'],
    action: ['category_select', 'filter_apply', 'filter_clear', 'sort_change'], outcome: ['success', 'failure'], ...templateList },
    required: ['action', 'result_count', 'outcome'] },
  // `browser_save_requested` means the save was handed to the browser; nothing confirms the file reached disk.
  resource_download_result: { producers: ['studio'], fields: { page_name: pages, resource_kind: ['motion_guide', 'brand_kit_package'], download_attempt_id: 'uuid',
    delivery_status: ['browser_save_requested', 'fetch_failed', 'unknown'], error_code: 'code', ...templateList, detail_view_id: 'uuid', detail_mode: ['modal'], ...template, ...brand, ...templateSeries },
    required: ['resource_kind', 'download_attempt_id', 'delivery_status'] },
  template_guide_interaction: { producers: ['studio'], fields: { page_name: ['studio'], template_id: 'code', view_id: 'uuid', project_id: 'uuid',
    action: ['shown', 'edit', 'chapter', 'reference', 'reset', 'copy', 'open_editor', 'download', 'document', 'source'],
    expanded: 'boolean', delivery_status: ['browser_save_requested', 'fetch_failed'],
    field: ['title', 'accent'], outcome: ['success', 'failure', 'manual_fallback'],
    error_code: ['not_editable', 'create_failed', 'invalid_preview', 'other'] }, required: ['page_name', 'template_id', 'view_id', 'action'] },
  template_instruction_copy_result: { producers: ['studio'], fields: { host_product: hosts, copy_status: ['clipboard_written', 'manual_fallback_shown', 'failed'], copy_method: copyMethod,
    page_name: ['home', 'studio'], template_entry: templateEntries, copy_attempt_id: 'uuid', ...templateList, ...templateDetail, ...project, ...template, ...templateSeries }, required: ['host_product', 'copy_status'] },
  // One observed Studio handoff operation result, not an Agent receipt or a completed film.
  template_project_result: { producers: ['studio'], fields: { page_name: ['studio'], ...template, ...project, ...templateDetail, ...templateList, ...templateSeries,
    operation_id: 'uuid', handoff_attempt_id: 'uuid', stage: ['create', 'reconcile', 'open'], outcome: ['success', 'failure', 'unknown', 'not_found'] },
    required: ['template_id', 'operation_id', 'handoff_attempt_id', 'stage', 'outcome'] },
  // Skills page. One search result per settled query; the brief itself is reduced to its choices and two yes/no flags.
  skill_search_result: { producers: ['studio'], fields: { page_name: ['skills'], area: ['skill_discovery'], search_id: 'uuid', search_keyword: 'text',
    query_length: 'integer', result_count: 'integer', outcome: ['success'], skill_category: skill.skill_category },
    required: ['search_id', 'query_length', 'result_count', 'outcome'] },
  // `instruction` is the full Agent instruction; `command` is the short command in the Connect Agent popover.
  skill_instruction_copy_result: { producers: ['studio'], fields: { page_name: ['skills'], ...skill, ...skillBrief, copy_surface: ['instruction', 'command'],
    copy_status: ['clipboard_written', 'manual_fallback_shown'], copy_method: copyMethod, copy_attempt_id: 'uuid', detail_view_id: 'uuid' },
    required: ['skill_id', 'copy_surface', 'copy_status', 'copy_attempt_id'] },
  // MCP connection page. One result per copy attempt; `includes_setup` says whether the connection instruction was prepended.
  mcp_copy_result: { producers: ['studio'], fields: { page_name: ['mcp'], ...mcp, ...template, copy_kind: ['connection_instruction', 'manual_config', 'starter', 'capability_example', 'template'],
    copy_status: ['clipboard_written', 'failed'], includes_setup: 'boolean' }, required: ['copy_kind', 'copy_status', 'mcp_client'] },
  // Workspace assets. A submitted generation is accepted work, not a finished asset; the worker reports the media result.
  asset_generation_submit_result: { producers: ['studio'], fields: { page_name: ['assets', 'creative_studio'], modality, outcome: ['success', 'failure'],
    reference_count: 'integer', new_version: 'boolean', studio_id: creative.studio_id, scene_id: creative.scene_id, model_provider: creative.model_provider, model_id: creative.model_id, capability_id: 'code',
    hub_id: modelHub.hub_id, template_id: template.template_id, prompt_edited: 'boolean', remix_source: remixSource }, required: ['modality', 'outcome', 'reference_count', 'new_version'] },
  asset_update_result: { producers: ['studio'], fields: { page_name: ['assets'], modality, action: ['rename', 'trash', 'restore', 'switch_version', 'other'],
    outcome: ['success', 'failure'] }, required: ['action', 'outcome'] },
  // Settings. One result per saved change; credentials, names, URLs and model ids never become fields.
  provider_setting_result: { producers: ['studio'], fields: { page_name: ['settings'], ...provider, action: ['save_provider', 'remove_key', 'toggle_provider',
    'sync_models', 'refresh_agent', 'delete_provider', 'add_provider', 'add_model', 'update_model', 'remove_model', 'set_default_model'],
    outcome: ['success', 'failure'] }, required: ['provider_kind', 'action', 'outcome'] },
  agent_setting_result: { producers: ['studio'], fields: { page_name: ['settings'], agent_id: 'slug', action: ['inspect', 'refresh_status', 'refresh_models',
    'add_model', 'set_default_agent', 'open_terminal'], outcome: ['success', 'failure'] }, required: ['action', 'outcome'] },
  diagnostic_export_result: { producers: ['studio'], fields: { page_name: ['settings'], outcome: ['success', 'rate_limited', 'failure'], duration_ms: 'integer' },
    required: ['outcome', 'duration_ms'] },
  // Project manager and version history. Project names and paths are never fields.
  project_manage_result: { producers: ['studio'], fields: { page_name: ['projects'], action: ['import', 'export', 'rename', 'duplicate', 'trash', 'restore',
    'delete', 'copy_path', 'reveal'], outcome: ['success', 'partial', 'failure'], project_count: 'integer', failed_count: 'integer' },
    required: ['action', 'outcome', 'project_count'] },
  version_history_result: { producers: ['studio'], fields: { page_name: ['studio'], action: ['keep_current', 'pin', 'unpin', 'restore'],
    outcome: ['success', 'failure'], ...project }, required: ['action', 'outcome'] },
  // Brand Kit page. `success` on create means the extraction was accepted and started, not that the kit is ready.
  // One per Start building or Remix in Game Studio, after the local game service answered. Success means a draft exists, not a finished game.
  game_create_result: { producers: ['studio'], fields: { page_name: ['creative_studio'], studio_id: creative.studio_id, create_attempt_id: 'uuid', create_route: ['brief', 'remix'],
    outcome: ['success', 'failure'], error_kind: ['service_unavailable', 'rejected'], handoff: ['super_agent', 'detail'], has_prompt: 'boolean', playable_ad: 'boolean',
    game_style: 'slug', game_setting: 'slug', source_game_id: 'code', source_game_source: ['template', 'community', 'mine'], ...game },
    required: ['page_name', 'create_attempt_id', 'create_route', 'outcome'] },
  // An observed result in a game's detail page: the game loaded for play, a reaction saved, a trailer started/opened, or a link/instruction copied.
  game_action_result: { producers: ['studio'], fields: { page_name: ['creative_studio'], studio_id: creative.studio_id,
    action: ['play', 'favorite', 'unfavorite', 'like', 'dislike', 'clear_reaction', 'copy_link', 'copy_instruction', 'start_trailer', 'regenerate_trailer', 'open_trailer_project', 'remix_ready', 'level_clear', 'hero_ai_generate', 'hero_ai_sign_in', 'theme_ai_generate', 'theme_ai_sign_in', 'preview_auto_refresh', 'preview_manual_refresh'],
    outcome: ['success', 'failure', 'unavailable'], duration_ms: 'integer', model_id: 'model_id', ...game, ...landingAttribution }, required: ['page_name', 'action', 'outcome'] },
  // Game Studio market search. One per settled query, never per keystroke.
  game_search_result: { producers: ['studio'], fields: { page_name: ['creative_studio'], studio_id: creative.studio_id, area: ['game_market'],
    search_id: 'uuid', search_keyword: 'text', query_length: 'integer', result_count: 'integer', outcome: ['success'],
    filter_value: 'slug' },
    required: ['page_name', 'search_id', 'query_length', 'result_count', 'outcome'] },
  // One per cloud-share operation in the shared publish popover (Design, Game, Super Agent artifacts). Success means the service answered.
  web_publish_result: { producers: ['studio'], fields: { publish_target: webPublishTargets, action: ['publish', 'resume', 'new_link', 'stop', 'copy_link', 'sign_in'],
    outcome: ['success', 'failure', 'cancelled'], copied: 'boolean', error_kind: ['auth_required', 'conflict', 'other'], publish_attempt_id: 'uuid',
    account_state: ['signed_in', 'signed_out', 'authorizing', 'reauth_required', 'unknown'], is_guest: 'boolean',
    hook_id: entitlementHookIds, entry_id: 'uuid', ...landingAttribution },
    required: ['publish_target', 'action', 'outcome', 'publish_attempt_id'] },
  // The upgrade step continued after a sign-in that did not open the plans dialog by itself: the visitor signed in from
  // a Super Agent account card (`agent_card_sign_in`), on Model providers after an Agent media request
  // (`agent_media_sign_in`), or retried a failed upgrade sign-in with
  // Get started / Settings (`upgrade_sign_in_retry`), and came back on Free or Go. hook_id / entry_id are the original
  // upgrade's, so sign-in -> plans dialog -> checkout joins one entry. Same event name as OpenMotion.
  upgrade_resume_open: { producers: ['studio'], fields: { page_name: pages, hook_id: entitlementHookIds, entry_id: 'uuid',
    destination: ['plans_dialog'], resume_reason: ['agent_card_sign_in', 'agent_media_sign_in', 'upgrade_sign_in_retry'], studio_id: 'studio_slug', modality: attributionModality },
    required: ['hook_id', 'destination', 'resume_reason'] },
  // Reported when the user returns from an external Pricing / subscription checkout and Studio refreshes their billing entitlement.
  entitlement_refresh_result: { producers: ['studio'], fields: { page_name: pages, hook_id: entitlementHookIds, entry_id: 'uuid',
    entry_from: providerSetupEntries, studio_id: 'studio_slug', modality: attributionModality,
    outcome: ['success', 'failure'], plan_changed: 'boolean', ...landingAttribution },
    required: ['page_name', 'outcome', 'plan_changed'] },
  brand_kit_create_result: { producers: ['studio'], fields: { page_name: ['brand_kit'], outcome: ['success', 'failure'], create_attempt_id: 'uuid' },
    required: ['outcome', 'create_attempt_id'] },
  brand_kit_import_result: { producers: ['studio'], fields: { page_name: ['brand_kit'], catalog_id: 'slug', outcome: ['success', 'failure'], already_in_library: 'boolean',
    position: 'integer' }, required: ['catalog_id', 'outcome', 'already_in_library'] },
  brand_kit_instruction_copy_result: { producers: ['studio'], fields: { page_name: ['brand_kit'], ...brand, copy_status: ['clipboard_written', 'failed'], copy_method: copyMethod,
    copy_attempt_id: 'uuid', detail_view_id: 'uuid' }, required: ['brand_source', 'copy_status', 'copy_attempt_id'] },
  // Source checkout auto-update check and apply outcomes. Closed enums and 7-char SHAs only; no file paths, branch names, URLs, or raw stderr.
  source_update_check_result: { producers: ['mcp', 'worker'], fields: {
    trigger: sourceUpdateTriggers,
    status: sourceUpdateCheckStatuses,
    automatic: 'boolean',
    update_available: 'boolean',
    pending_apply: 'boolean',
    reason: sourceUpdateCheckReasons,
    check_source: sourceUpdateCheckSources,
    duration_ms: 'integer',
    from_commit: 'code',
    remote_commit: 'code',
  }, required: ['trigger', 'status', 'automatic', 'update_available', 'duration_ms'] },
  source_update_apply_result: { producers: ['mcp', 'worker'], fields: {
    trigger: sourceUpdateTriggers,
    status: sourceUpdateApplyStatuses,
    automatic: 'boolean',
    updated: 'boolean',
    rolled_back: 'boolean',
    duration_ms: 'integer',
    fetch_ms: 'integer',
    deps_ms: 'integer',
    build_ms: 'integer',
    from_commit: 'code',
    to_commit: 'code',
    changed_file_count: 'integer',
    dirty_file_count: 'integer',
    skill_changed: 'boolean',
    mcp_schema_changed: 'boolean',
    deps_installed: 'boolean',
    studio_rebuilt: 'boolean',
    restarted: 'boolean',
    restart_deferred: 'boolean',
    failure_stage: sourceUpdateFailureStages,
    error_kind: sourceUpdateErrorKinds,
    npm_registry_kind: sourceUpdateRegistryKinds,
    fetch_source: sourceUpdateFetchSources,
    studio_build_source: sourceUpdateBuildSources,
  }, required: ['trigger', 'status', 'automatic', 'updated', 'duration_ms'] },
  brand_kit_action_result: { producers: ['studio'], fields: { page_name: ['brand_kit'], ...brand,
    action: ['edit', 'context', 'rescan', 'retry', 'cancel', 'delete'], outcome: ['success', 'failure'], detail_view_id: 'uuid' },
    required: ['brand_source', 'action', 'outcome'] },
  // Google One Tap (FedCM-compatible cross-repo telemetry contract).
  onetap_prompt_attempt: { producers: ['studio'], fields: {
    surface: ['login_page', 'landing', 'motion_web'],
    attempt_id: 'code',
    device_type: ['desktop', 'mobile'],
    suppressed: 'boolean',
  }, required: ['surface', 'attempt_id', 'device_type', 'suppressed'] },
  onetap_prompt_observed: { producers: ['studio'], fields: {
    surface: ['login_page', 'landing', 'motion_web'],
    attempt_id: 'code',
    outcome: ['displayed', 'dismissed', 'skipped', 'script_load_failed', 'suppressed_after_logout', 'challenge_failed'],
    reason: 'code',
  }, required: ['surface', 'attempt_id', 'outcome', 'reason'] },
  onetap_credential_received: { producers: ['studio'], fields: {
    surface: ['login_page', 'landing', 'motion_web'],
    attempt_id: 'code',
    select_by: 'code',
  }, required: ['surface', 'attempt_id', 'select_by'] },
  onetap_login_success: { producers: ['studio'], fields: {
    surface: ['login_page', 'landing', 'motion_web'],
    attempt_id: 'code',
    is_new_user: 'boolean',
    plan_tier: ['free', 'go', 'plus', 'pro', 'max', 'unknown'],
    post_login_action: ['in_place', 'redirect_pricing', 'return_to', 'desktop_handoff_pricing', 'device_complete_pricing', 'client_return_hint'],
    ref: 'code',
    utm_source: 'code',
    utm_medium: 'code',
    utm_campaign: 'code',
    utm_content: 'code',
    utm_term: 'code',
  }, required: ['surface', 'attempt_id', 'is_new_user', 'plan_tier', 'post_login_action'] },
  onetap_login_failed: { producers: ['studio'], fields: {
    surface: ['login_page', 'landing', 'motion_web'],
    attempt_id: 'code',
    error_code: ['INVALID_ID_TOKEN', 'CHALLENGE_INVALID', 'ORIGIN_NOT_ALLOWED', 'ACCOUNT_BANNED', 'ACCOUNT_FROZEN', 'EMAIL_DOMAIN_BLOCKED', 'LINK_CONFIRM_REQUIRED', 'NETWORK_TIMEOUT', 'AUTH_UNAVAILABLE', 'ONE_TAP_UNAVAILABLE', 'UNKNOWN'],
  }, required: ['surface', 'attempt_id', 'error_code'] },
  ...observabilityEvents,
} as const satisfies Registry & Record<string, { producers: readonly Entry[] }>;

export type StudioEvent = { [E in keyof typeof omEvents]:
  'studio' extends typeof omEvents[E]['producers'][number] ? E : never
}[keyof typeof omEvents];
export const studioEvents = Object.fromEntries(Object.entries(omEvents)
  .filter(([, spec]) => (spec.producers as readonly Entry[]).includes('studio'))) as Pick<typeof omEvents, StudioEvent>;

/** Cloud browsers can report checkout results with plan identifiers instead of the local page and change flag. */
export const cloudStudioEvents = {
  ...studioEvents,
  entitlement_refresh_result: {
    ...studioEvents.entitlement_refresh_result,
    fields: { ...studioEvents.entitlement_refresh_result.fields, ...entitlementAttribution, plan_before: 'code', plan_after: 'code',
      scene_id: creative.scene_id, model_id: creative.model_id, model_provider: creative.model_provider },
    required: ['outcome'],
  },
} as const;
