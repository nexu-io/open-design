import { V2_AUTH_JOURNEY_STAGES, V2_AUTH_JOURNEY_TRANSPORTS } from './auth-journey-enums.ts';
export { V2_CLIENT_EVENT_NAMES, type V2ClientEventName } from './client-enums.ts';

/**
 * OpenDesign Tracking v2 — Single-Source Enum Dictionaries.
 *
 * Strictly erasable TypeScript syntax (compatible with Node `--experimental-strip-types`
 * and Vite browser builds — zero Node-only imports).
 */

import { V2_TURN_FAILURE_CODES, V2_TURN_FAILURE_STAGES } from './turn-failure.ts';

export { V2_TURN_FAILURE_CODES, V2_TURN_FAILURE_STAGES };
export type { V2TurnFailureCode, V2TurnFailureStage } from './turn-failure.ts';

export const TRACKING_V2_SCHEMA_VERSION = 2 as const;
export const TRACKING_V2_PRODUCT = 'opendesign' as const;

export const V2_COOKIE_NAMES = {
  deviceId: 'od_device_id',
  firstTouch: 'od_first_touch',
  lastTouch: 'od_last_touch',
  testRunId: 'od_test_run_id',
} as const;

export const V2_HEADER_NAMES = {
  surface: 'x-od-surface',
  deviceId: 'x-od-device-id',
  studio: 'x-od-studio',
  workType: 'x-od-work-type',
  hookId: 'x-od-hook-id',
  entryId: 'x-od-entry-id',
  attemptId: 'x-od-attempt-id',
  testRunId: 'x-od-test-run-id',
  traceId: 'x-od-trace-id',
} as const;

export const V2_EVENT_NAMES = [
  'page_viewed',
  'element_viewed',
  'element_clicked',
  'signin_finished',
  'auth_journey_stage_reached',
  'search_finished',
  'work_created',
  'work_usable_reached',
  'work_load_finished',
  'turn_finished',
  'tool_call_finished',
  'generation_finished',
  'export_finished',
  'share_created',
  'feedback_submitted',
  'turn_labeled',
  'checkout_finished',
] as const;
export type V2EventName = (typeof V2_EVENT_NAMES)[number];

export const V2_OPENDESIGN_SERVER_EVENT_NAMES = [
  'auth_journey_stage_reached',
  'work_created',
  'work_usable_reached',
  'turn_finished',
  'tool_call_finished',
  'generation_finished',
  'export_finished',
  'share_created',
  'feedback_submitted',
] as const;
export type V2OpenDesignServerEventName = (typeof V2_OPENDESIGN_SERVER_EVENT_NAMES)[number];

export const V2_OFFLINE_EVENT_NAMES = ['turn_labeled'] as const;
export type V2OfflineEventName = (typeof V2_OFFLINE_EVENT_NAMES)[number];

export const V2_AMR_EVENT_NAMES = ['signin_finished', 'checkout_finished'] as const;
export type V2AmrEventName = (typeof V2_AMR_EVENT_NAMES)[number];

// Global common enums
export const V2_EMITTERS = ['client', 'server', 'offline'] as const;
export type V2Emitter = (typeof V2_EMITTERS)[number];

export const V2_SURFACES = ['cloud_web', 'desktop', 'external_mcp', 'cli', 'other'] as const;
export type V2Surface = (typeof V2_SURFACES)[number];

export const V2_ENVS = ['production', 'test', 'development'] as const;
export type V2Env = (typeof V2_ENVS)[number];

export const V2_WORKSPACE_TYPES = ['personal', 'team', 'none'] as const;
export type V2WorkspaceType = (typeof V2_WORKSPACE_TYPES)[number];

export const V2_STUDIOS = ['game', 'motion', 'design', 'super_agent', 'odi', 'none'] as const;
export type V2Studio = (typeof V2_STUDIOS)[number];

/** Platform marker for events outside any work or studio; a missing value is an attribution gap. */
export const V2_ATTRIBUTION_SCOPES = ['platform'] as const;
export type V2AttributionScope = (typeof V2_ATTRIBUTION_SCOPES)[number];

export const V2_WORK_TYPES = ['game', 'motion', 'prototype', 'ppt', 'website', 'design', 'other', 'none'] as const;
export type V2WorkType = (typeof V2_WORK_TYPES)[number];

export const V2_DEVICE_TYPES = ['desktop', 'mobile', 'tablet', 'unknown'] as const;
export type V2DeviceType = (typeof V2_DEVICE_TYPES)[number];

// Shared global private dictionaries
export const V2_OUTCOMES = ['success', 'failure', 'cancelled', 'lost'] as const;
export type V2Outcome = (typeof V2_OUTCOMES)[number];

export const V2_CLIENT_OUTCOMES = ['success', 'failure', 'cancelled'] as const;
export type V2ClientOutcome = (typeof V2_CLIENT_OUTCOMES)[number];

export const V2_FAILURE_CATEGORIES = ['user', 'upstream', 'product', 'infra', 'policy'] as const;
export type V2FailureCategory = (typeof V2_FAILURE_CATEGORIES)[number];

export const V2_CALLERS = ['user', 'own_agent', 'external_client'] as const;
export type V2Caller = (typeof V2_CALLERS)[number];

export const V2_CLIENT_APPS = [
  'claude',
  'codex',
  'cursor',
  'opencode',
  'antigravity',
  'workbuddy',
  'windsurf',
  'other',
] as const;
export type V2ClientApp = (typeof V2_CLIENT_APPS)[number];

export const V2_REFERRER_KINDS = [
  'direct',
  'internal',
  'wechat',
  'x',
  'discord',
  'reddit',
  'search',
  'other',
] as const;
export type V2ReferrerKind = (typeof V2_REFERRER_KINDS)[number];

// Aligned with AMR shared contract
export const V2_HOOK_IDS = [
  'free_limit_gate',
  'insufficient_balance_gate',
  'plan_tier_gate',
  'onetap_prompt',
  'share_remix',
  'pricing_cta',
  'header_signin',
  'cli_login',
  'workspace_upgrade',
  'recharge_prompt',
  'campaign_cta',
  'onboarding_signin',
  'settings_signin',
  'model_switcher_gate',
  'artifact_upgrade',
  'odi_signin',
  'channels_signin',
  'other_hook',
] as const;
export type V2HookId = (typeof V2_HOOK_IDS)[number];

// Page / Element enums
export const V2_PAGES = [
  'home',
  'explore',
  'studio',
  'chat',
  'template_detail',
  'work_detail',
  'share',
  'pricing',
  'account',
  'settings',
  /** @deprecated Retained in V2_PAGES for schema-lock and rolling-deploy compatibility; do not emit in new code. */
  'library',
] as const;
export type V2Page = (typeof V2_PAGES)[number];

export const V2_PAGE_SCENES = [
  'composer',
  'gallery',
  'leaderboard',
  'community',
  'my_works',
  'templates',
  'skills',
  'mcp',
  'video',
  'game',
  'design',
  'agent',
  'overview',
  'search',
  'other',
  'image', 'audio', 'website', 'deck', 'document',
  'prototype', 'mobile_app', 'poster', 'web_clone', 'live_artifact', 'webgl',
  'coding', 'research', 'visualization', 'workflows', 'short_drama', 'model_hub', 'plugins',
  'odi', 'channels',
] as const;
export type V2PageScene = (typeof V2_PAGE_SCENES)[number];

export const V2_AREAS = [
  'onetap_prompt',
  'entitlement_gate',
  'campaign_banner',
  'share_page',
  'header',
  'hero',
  'nav',
  'composer',
  'template_library',
  'game_gallery',
  'studio_toolbar',
  'publish_popover',
  'pricing_table',
  'skills_library',
  'mcp_connect',
  'onboarding',
  'modal',
  'banner',
  'card',
  'sidebar',
  'template_detail',
  'game_handoff',
  'game_remix',
  'game_leaderboard',
  'trend_board',
  'game_news',
  'game_build_wait',
  'game_share_guide',
  'game_detail',
  'game_community',
  'game_publish',
  'asset_create',
  'creative_nav',
  'explore_tabs',
  'explore_spotlight',
  'explore_featured',
  'explore_feed',
  'explore_collection',
  'capability_index',
  'studio_bar',
  'model_overview',
  'hub_hero',
  'hub_videos',
  'hub_header',
  'hub_video_detail',
  'hub_availability',
  'template_guide',
  'template_discovery',
  'template_zero_result_skills',
  'command_palette',
  'settings_nav',
  'provider_list',
  'provider_detail',
  'default_agent',
  'local_agents',
  'account',
  'diagnostics',
  'help_resources',
  'top_nav',
  'user_menu',
  'workspace_rail',
  'home_game_shelf',
  'home_design_shelf',
  'home_model_rail',
  'explore_design',
  'explore_seedance',
  'explore_fable',
  'prompt_starters',
  'motion_media_local_upload', 'motion_media_asset_library', 'motion_media_drop', 'motion_media_paste',
  'motion_media_retry', 'motion_with_media', 'motion_without_media',
  'agent_approval',
  'chat_action_card',
  'free_asset_library',
  'game_share_stats',
  'brand_stories',
  'design_studio',
  'design_editor',
  'workflow_hub',
  'cinema_hero',
  'motion_templates',
  'studio_ideas',
  'assets_library',
  'render_queue',
  'media_generator',
  'feedback_card', 'offer_card', 'plugins_library',
  'side_panel',
  'export_complete',
  'odi_chat', 'odi_drawer', 'channels_setup', 'channels_list',
] as const;
export type V2Area = string;

export const V2_ELEMENTS = [
  'prompt',
  'gate',
  'banner',
  'modal',
  'cta_primary',
  'cta_secondary',
  'sign_in', 'open_sign_in_modal',
  'sign_up',
  'upgrade',
  'recharge',
  'dismiss',
  'make_one_like_this',
  'remix',
  'like',
  'favorite',
  'play',
  'create',
  'share',
  'copy_link',
  'regenerate_link',
  'export',
  'open_template',
  'use_template',
  'filter',
  'sort',
  'copy_instruction',
  'download_resource',
  'copy_config',
  'nav_item',
  'promo_video',
  'start_entry',
  'pricing_entry',
  'manage_subscription',
  'feedback',
  'other',
  'detail',
  'handoff',
  'remix_panel',
  'level_clear',
  'remix_ready',
  'leaderboard',
  'leaderboard_tab',
  'trend_board',
  'game_news',
  'open',
  'open_news_source',
  'surprise_me',
  'continue_in_agent',
  'open_in_codex',
  'edit_in_agent',
  'share_from_guide',
  'dismiss_share_guide',
  'play_while_waiting',
  'enable_notifications',
  'back_to_build',
  'play_built_game',
  'dismiss_build_notice',
  'skin_option',
  'param_slider',
  'reset_params',
  'make_mine',
  'compare_toggle',
  'swap_hero',
  'agent_suggestion',
  'share_copy',
  'remix_again',
  'play_new_version',
  'hero_option',
  'hero_ai_open',
  'hero_ai_generate',
  'hero_ai_keep_current',
  'theme_ai_open',
  'theme_ai_generate',
  'theme_ai_keep_current',
  'choose_platform',
  'download_package',
  'open_platform_link',
  'category_select',
  'motion_scene_tabs', 'motion_media_add',
  'motion_media_source', 'motion_media_preview', 'motion_submit',
  'open_detail',
  'close_detail',
  'open_command',
  'view_source',
  'toggle_options',
  'toggle_instruction',
  'run_super_agent',
  'copy_command',
  'view_plans',
  'guide',
  'filter_clear',
  'search_recovery',
  'skill_fallback',
  'open_skill_fallback',
  'copy_brief',
  'try_prompt',
  'select_result',
  'refresh_billing',
  'reference_source_select',
  'client_tab',
  'palette',
  'open_palette',
  'section_select',
  'open_collection',
  'starter_prompt',
  'random_inspiration', 'instant_starter_send', 'instant_starter_preview', 'instant_starter_customize',
  'use_preset',
  'remix_style',
  // Workspace navigation
  'new_task', 'select_task', 'toggle_sidebar', 'brand_logo',
  'github_link', 'nav_explore', 'nav_mcp', 'nav_studio', 'nav_media',
  'open_account', 'toggle_theme',
  'approve_action',
  'always_allow_action',
  'reject_action',
  'use_in_chat',
  'add_to_game',
  'preview_audio',
  'preview_refresh',
  'share_social',
  'open_external_preview',
  'refresh_status',
  'submit_game',
  'create_trailer',
  'fullscreen_toggle',
  'community_post',
  'community_topic',
  'follow_creator',
  'react_post',
  'load_more',
  'view_all',
  'connect_provider',
  'generate',
  'export_start',
  'download_export',
  'cancel_export',
  'retry_task',
  'cancel_task',
  'upload_asset',
  'use_as_reference',
  'switch_version',
  'export_upsell_cta',
  'feedback_card', 'feedback_dismiss', 'feedback_interview',
  'recreate_template',
  'workflow_card',
  'brand_series',
  'brand_work',
  'viewport_toggle',
  'open_in_editor',
  'toggle_setting',
  'manage_api_tokens',
  'cursor_deeplink',
  'card', 'open_external', 'install_plugin', 'design_module_select', 'design_format_select', 'image_scene_select', 'open_history', 'slide_select', 'detail_previous', 'detail_next',
  'wait_upsell', 'returning_upsell', 'annual_switch_nudge', 'tier_upgrade_bar', 'balance_card', 'low_balance_upgrade', 'low_balance_recharge',
  'invite_teammates', 'manage_members', 'create_workspace',
  'nav_odi', 'nav_channels', 'channel_connect_cta', 'channel_bot_test', 'channel_bot_save', 'channel_pair_confirm', 'channel_unbind', 'odi_approval_confirm', 'odi_approval_reject', 'odi_artifact_download', 'odi_open_channels',
  'scene_select', 'scene_clear', 'send_button', 'send_enter',
  'add_reference', 'inline_text_edit', 'visual_save',
  'nav_local_agents', 'local_agent_panel', 'local_agent_tab', 'local_agent_select',
  'local_agent_rescan', 'local_mcp_connect', 'local_mcp_disconnect', 'local_mcp_connect_result',
  'local_byok_text_test', 'local_byok_text_save', 'local_byok_text_delete',
  'local_byok_media_test', 'local_byok_media_save', 'local_byok_media_delete', 'local_byok_media_routing',
  'local_legacy_import',
  'local_mcp_approval_card', 'local_mcp_approval_decide', 'local_mcp_approval_result',
  'local_agent_turn_send', 'local_agent_turn_completed', 'local_agent_turn_failed', 'local_agent_turn_cancelled',
  'local_switch_cloud_modal', 'local_switch_cloud_confirm',
] as const;
export type V2Element = string;

export const V2_NAV_TARGETS = [
  ...V2_PAGES,
  'external',
  'nano3',
  'happywan',
  'none',
] as const;
export type V2NavTarget = string;

export const V2_OPTION_VALUES = [
  'none', 'local_upload', 'asset_library',
  'all', 'game', 'motion', 'video', 'design', 'ppt', 'prototype', 'website',
  'image', 'html', 'mobile_app', 'deck', 'document', 'poster', 'web_clone', 'live_artifact', 'webgl',
  'text_to_image', 'image_edit', 'remove_background', 'relight', 'image_blend',
  'template', 'skill', 'community', 'latest', 'popular', 'trending', 'recommended', 'likes', 'plays',
  'on',
  'off',
  'like_add',
  'like_remove',
  'favorite_add',
  'favorite_remove',
  'close_button',
  'backdrop',
  'esc',
  'escape_key',
  'manual',
  'other',
  'clipboard_written',
  'manual_fallback_shown',
  'trend_board',
  'primary',
  'reported',
  'estimate',
  'sample',
  'wechat',
  'douyin_minigame',
  'qq',
  'taptap',
  'xiaohongshu',
  'douyin',
  'playgama',
  'crazygames',
  'itch',
  'telegram',
  'openpaas',
  'playable_ad',
  'open_edit',
  'recreate',
  'pointer',
  'keyboard',
  'link',
  'local',
  'description',
  'talking_head', 'product_promos', 'explainers', 'product_ads',
  'brand_covers', 'motion_techniques', 'mcp', 'prev', 'next', 'preview_new_tab', 'use_with_agent', 'expand_marketing_kit', 'product_photo', 'style_template', 'quick_hero', 'short_video', 'social_seed', 'storefront', 'all_channel', 'launch_x', 'auto', 'style_studio', 'style_luxury', 'style_bold', 'style_lifestyle', 'marketing_campaign', '2k', '4k', '8k', '1440p', '2160p',
  'wait_upsell', 'wait_upsell_plus', 'wait_upsell_pro', 'wait_upsell_max', 'returning_upsell', 'returning_upsell_plus', 'annual_switch_nudge', 'annual_switch_go', 'annual_switch_plus', 'annual_switch_pro', 'annual_switch_max', 'annual_switch_ultra', 'tier_upgrade_bar', 'tier_upgrade_pro', 'tier_upgrade_max', 'tier_upgrade_ultra', 'healthy', 'low', 'depleted', 'year_end_promo', 'low_balance_upgrade_plus', 'low_balance_upgrade_pro', 'low_balance_upgrade_max', 'low_balance_upgrade_ultra', 'low_balance_recharge_ultra',
  'invite_teammates', 'invite_teammates_header', 'invite_teammates_presence', 'invite_teammates_publish', 'invite_teammates_publish_copied', 'invite_teammates_export', 'invite_teammates_comments', 'invite_teammates_assets', 'invite_teammates_card', 'manage_members', 'create_workspace',
  'feishu', 'discord', 'slack', 'odi', 'channels', 'source_all', 'source_template', 'source_blank', 'source_import', 'source_duplicate', 'updated_desc', 'created_desc', 'updated_asc', 'title_asc', 'title_desc',
  'explain', 'launch', 'social', 'logo', 'type', 'prompt', 'prompt_edited', 'random_inspiration', 'random_inspiration_edited', 'starter_prompt', 'starter_prompt_edited', 'use_template', 'use_template_edited', 'paste', 'unknown',
  '3d', 'audio', 'png', 'jpg', 'resend_turn', 'preview', 'source', 'files', 'inline_text', 'visual', 'direct', 'agent',
  'asset_image', 'asset_video', 'asset_audio', 'asset_3d', 'motion_export', 'game_zip', 'brand_kit_zip', 'workspace_file', 'kit_zip', 'zip', 'pdf', 'pptx', 'open_design',
  'claude', 'codex', 'pi_byok', 'agents', 'text', 'media', 'legacy',
  'in_client', 'browser', 'success', 'failure',
  'openai', 'anthropic', 'google', 'azure', 'ollama',
  'minimax', 'volcengine', 'openrouter', 'nanobanana', 'custom_image',
  'byok_first', 'cloud_only',
  'scan_success', 'scan_failure', 'paste_success', 'paste_failure', 'dismiss',
  'approve', 'decline', 'confirm', 'cancel',
] as const;
export type V2OptionValue = string;

// Search
export const V2_SEARCH_SCOPES = ['work', 'template', 'community', 'skill', 'asset'] as const;
export type V2SearchScope = (typeof V2_SEARCH_SCOPES)[number];

export const V2_FILTER_CATEGORIES = [
  'all',
  'game',
  'motion',
  'video',
  'design',
  'ppt',
  'prototype',
  'website',
  'arcade',
  'puzzle',
  'action',
  'strategy',
  'casual',
  'marketing',
  'social',
  'product',
  'education',
  'official',
  'community',
  'other',
] as const;
export type V2FilterCategory = (typeof V2_FILTER_CATEGORIES)[number];

// Work lifecycle
export const V2_CREATE_MODES = ['brief', 'template', 'remix', 'blank', 'import'] as const;
export type V2CreateMode = (typeof V2_CREATE_MODES)[number];

export const V2_USABLE_VERIFICATIONS = [
  'playtest_passed',
  'status_set',
  'export_completed',
  'preview_verified',
] as const;
export type V2UsableVerification = (typeof V2_USABLE_VERIFICATIONS)[number];

export const V2_WORK_LOAD_SCENES = [
  'gallery',
  'random_trial',
  'share_page',
  'studio_preview',
] as const;
export type V2WorkLoadScene = (typeof V2_WORK_LOAD_SCENES)[number];

export const V2_WORK_LOAD_FAILURE_CODES = [
  'network_error',
  'not_found',
  'forbidden',
  'bundle_corrupt',
  'runtime_error',
  'webgl_unsupported',
  'timeout',
  'iframe_blocked',
  'unknown_error',
] as const;
export type V2WorkLoadFailureCode = (typeof V2_WORK_LOAD_FAILURE_CODES)[number];

// Turn & Tool
export const V2_ATTACHMENT_KINDS = [
  'file',
  'folder',
  'browser_annotation',
  'runtime_errors',
  'work_project',
  'asset',
] as const;
export type V2AttachmentKind = (typeof V2_ATTACHMENT_KINDS)[number];

export const V2_CANONICAL_TOOL_NAMES = [
  // OpenDesign Kernel v2 & MCP tools
  'opendesign_init',
  'opendesign_read',
  'opendesign_edit',
  'opendesign_verify',
  'opendesign_studio_action',
  'opendesign_media',
  'opendesign_assets',
  'opendesign_templates',
  'opendesign_export',
  'opendesign_publish',
  'opendesign_search',
  'opendesign_inspect',
  // Legacy / domain tool aliases normalized cleanly
  'shell_exec',
  'file_read',
  'file_write',
  'file_edit',
  'file_search',
  'web_fetch',
  'web_search',
  'browser_preview',
  'playtest_verify',
  'media_generate',
  'asset_manage',
  'project_manage',
  'render_export',
  'web_publish',
  'other_tool',
] as const;
export type V2CanonicalToolName = (typeof V2_CANONICAL_TOOL_NAMES)[number];

export const V2_TOOL_FAILURE_CODES = [
  'invalid_arguments',
  'not_found',
  'unauthorized',
  'forbidden',
  'insufficient_balance',
  'rate_limited',
  'upstream_error',
  'policy_blocked',
  'timeout',
  'execution_error',
  'internal_error',
  'unknown_error',
] as const;
export type V2ToolFailureCode = (typeof V2_TOOL_FAILURE_CODES)[number];

// Media Generation
export const V2_MODALITIES = ['image', 'video', 'audio', '3d'] as const;
export type V2Modality = (typeof V2_MODALITIES)[number];

export const V2_BILLING_ROUTES = ['platform', 'byok'] as const;
export type V2BillingRoute = (typeof V2_BILLING_ROUTES)[number];

export const V2_GENERATION_FAILURE_STAGES = [
  'validation',
  'queue',
  'upstream',
  'download',
  'save',
] as const;
export type V2GenerationFailureStage = (typeof V2_GENERATION_FAILURE_STAGES)[number];

export const V2_GENERATION_FAILURE_CODES = [
  'invalid_input',
  'unsupported_modality',
  'insufficient_balance',
  'entitlement_required',
  'byok_auth_failed',
  'policy_blocked', 'input_policy_rejected', 'output_policy_rejected',
  'rate_limited',
  'queue_full',
  'request_state_unknown',
  'server_busy',
  'upstream_error',
  'upstream_timeout',
  'download_failed',
  'storage_failed',
  'timeout',
  'internal_error',
  'unknown_error',
] as const;
export type V2GenerationFailureCode = (typeof V2_GENERATION_FAILURE_CODES)[number];

// Export
export const V2_EXPORT_FORMATS = [
  'mp4',
  'webm',
  'gif',
  'pptx',
  'pdf',
  'png',
  'html_bundle',
  'wechat_package',
  'playable_ad',
  'source_zip',
  'douyin_minigame',
  'taptap',
  'playgama',
  'openpaas',
] as const;
export type V2ExportFormat = (typeof V2_EXPORT_FORMATS)[number];

export const V2_EXPORT_FAILURE_STAGES = ['validation', 'render', 'package', 'upload'] as const;
export type V2ExportFailureStage = (typeof V2_EXPORT_FAILURE_STAGES)[number];

export const V2_EXPORT_FAILURE_CODES = [
  'invalid_project',
  'missing_assets',
  'insufficient_balance',
  'entitlement_required',
  'render_failed',
  'browser_crashed',
  'ffmpeg_failed',
  'package_failed',
  'upload_failed',
  'timeout',
  'internal_error',
  'unknown_error',
] as const;
export type V2ExportFailureCode = (typeof V2_EXPORT_FAILURE_CODES)[number];

// Share
export const V2_SHARE_TARGETS = [
  'cloud_link',
  'wechat_minigame',
  'douyin_minigame',
  'taptap',
  'playable_ad',
  'itch',
  'other',
] as const;
export type V2ShareTarget = (typeof V2_SHARE_TARGETS)[number];

// Feedback
export const V2_FEEDBACK_SCENES = ['turn', 'export', 'work'] as const;
export type V2FeedbackScene = (typeof V2_FEEDBACK_SCENES)[number];

export const V2_FEEDBACK_ACTIONS = ['rate', 'update', 'clear'] as const;
export type V2FeedbackAction = (typeof V2_FEEDBACK_ACTIONS)[number];

export const V2_FEEDBACK_RATINGS = ['positive', 'negative', 'none'] as const;
export type V2FeedbackRating = (typeof V2_FEEDBACK_RATINGS)[number];

export const V2_FEEDBACK_REASON_TAGS = [
  // Common reasons
  'did_not_follow_instructions',
  'incomplete_result',
  'too_slow',
  'technical_error',
  'poor_visual_quality',
  'great_quality',
  'fast_and_accurate',
  // Game-specific
  'game_not_playable',
  'game_controls_broken',
  'game_gameplay_boring',
  'game_assets_mismatch',
  // Motion/Video-specific
  'motion_timing_off',
  'motion_layout_broken',
  'motion_export_quality',
  'motion_audio_sync',
  // Prototype/PPT/Design
  'design_layout_broken',
  'design_style_mismatch',
  'other',
] as const;
export type V2FeedbackReasonTag = (typeof V2_FEEDBACK_REASON_TAGS)[number];

// Offline Turn Labeling
export const V2_INTENT_STAGES = ['new_build', 'revise', 'consult', 'out_of_scope'] as const;
export type V2IntentStage = (typeof V2_INTENT_STAGES)[number];

export const V2_WORK_SUB_CATEGORIES = [
  // Game genres
  'arcade',
  'puzzle',
  'action',
  'platformer',
  'shooter',
  'strategy',
  'rpg',
  'casual',
  'card_board',
  'simulation',
  // Motion / Video styles
  'product_promo',
  'social_short',
  'data_story',
  'explainer',
  'ui_showcase',
  'brand_intro',
  // PPT / Prototype / Website / Design (`pitch_deck` retained for schema-lock compatibility; emit `deck` for slides)
  'prototype', 'mobile_app', 'deck', 'document', 'web_clone', 'live_artifact', 'webgl', 'image_design',
  'pitch_deck', 'landing_page', 'web_app', 'poster_banner', 'other',
] as const;
export type V2WorkSubCategory = (typeof V2_WORK_SUB_CATEGORIES)[number];

export const V2_CORRECTION_KINDS = [
  'not_working',
  'wrong_direction',
  'visual_issue',
  'other',
] as const;
export type V2CorrectionKind = (typeof V2_CORRECTION_KINDS)[number];

export const V2_LABEL_FAILURE_TYPES = [
  'none',
  'misunderstanding',
  'incomplete',
  'tool_error',
  'quality',
] as const;
export type V2LabelFailureType = (typeof V2_LABEL_FAILURE_TYPES)[number];

export const V2_SAMPLE_REASONS = [
  'error_forced',
  'feedback_forced',
  'abandoned_forced',
  'random_sample',
] as const;
export type V2SampleReason = (typeof V2_SAMPLE_REASONS)[number];

// AMR-owned enums (declared here for single-source contract parity & CI checks)
export const V2_SIGNIN_METHODS = [
  'google_onetap',
  'google_oauth',
  'github',
  'email',
  'device_code',
] as const;
export type V2SigninMethod = (typeof V2_SIGNIN_METHODS)[number];

export const V2_SIGNIN_FAILURE_STAGES = [
  'challenge',
  'oauth_callback',
  'account_provision',
  'session_issue',
] as const;
export type V2SigninFailureStage = (typeof V2_SIGNIN_FAILURE_STAGES)[number];

export const V2_SIGNIN_FAILURE_CODES = [
  'invalid_credentials',
  'invalid_token',
  'invalid_request',
  'invalid_email',
  'email_not_verified',
  'email_domain_blocked',
  'account_banned',
  'account_deleted',
  'account_conflict',
  'user_cancelled',
  'oauth_access_denied',
  'oauth_state_mismatch',
  'oauth_callback_failed',
  'oauth_upstream_error',
  'challenge_expired',
  'challenge_invalid',
  'rate_limited',
  'too_many_attempts',
  'flow_expired',
  'device_code_expired',
  'device_code_not_found',
  'signed_out',
  'session_issue_failed',
  'account_provision_failed',
  'service_unavailable',
  'internal_error',
  'unknown_error',
] as const;
export type V2SigninFailureCode = (typeof V2_SIGNIN_FAILURE_CODES)[number];

export const V2_CHECKOUT_KINDS = ['subscription', 'recharge', 'team_seat'] as const;
export type V2CheckoutKind = (typeof V2_CHECKOUT_KINDS)[number];

export const V2_PLAN_TIER_TARGETS = ['go', 'plus', 'pro', 'max', 'team'] as const;
export type V2PlanTierTarget = (typeof V2_PLAN_TIER_TARGETS)[number];

export const V2_BILLING_CYCLES = ['monthly', 'yearly', 'one_time'] as const;
export type V2BillingCycle = (typeof V2_BILLING_CYCLES)[number];

export const V2_CHECKOUT_FAILURE_CODES = [
  'session_expired',
  'user_cancelled',
  'card_declined',
  'insufficient_funds',
  'expired_card',
  'incorrect_cvc',
  'authentication_required',
  'payment_method_failed',
  'async_payment_failed',
  'invoice_payment_failed',
  'payment_failed',
  'provider_error',
  'policy_blocked',
  'unknown_error',
] as const;
export type V2CheckoutFailureCode = (typeof V2_CHECKOUT_FAILURE_CODES)[number];

export interface V2ContractEnumRow {
  enum_group: string;
  scope: 'global' | 'scoped';
  enum_value: string;
  label_zh: string;
  owner: 'opendesign' | 'amr' | 'shared';
  status: 'active' | 'deprecated';
}

interface EnumGroupSpec {
  group: string;
  scope: 'global' | 'scoped';
  owner: 'opendesign' | 'amr' | 'shared';
  values: readonly string[];
  labels?: Partial<Record<string, string>>;
}

const ENUM_GROUP_SPECS: readonly EnumGroupSpec[] = [
  { group: 'emitter', scope: 'global', owner: 'shared', values: V2_EMITTERS, labels: { client: '客户端', server: '服务端', offline: '离线任务' } },
  { group: 'surface', scope: 'global', owner: 'shared', values: V2_SURFACES, labels: { cloud_web: '云端网页', desktop: '桌面端', external_mcp: '外部 MCP', cli: '命令行', other: '其他' } },
  { group: 'env', scope: 'global', owner: 'shared', values: V2_ENVS, labels: { production: '生产环境', test: '测试环境', development: '开发环境' } },
  { group: 'workspace_type', scope: 'global', owner: 'shared', values: V2_WORKSPACE_TYPES, labels: { personal: '个人空间', team: '团队空间', none: '无空间/访客' } },
  { group: 'studio', scope: 'global', owner: 'opendesign', values: V2_STUDIOS, labels: { game: '游戏工作台', motion: '视频工作台', design: '设计工作台', super_agent: '综合助手', odi: 'Odi', none: '非工作台' } },
  { group: 'attribution_scope', scope: 'global', owner: 'opendesign', values: V2_ATTRIBUTION_SCOPES },
  { group: 'work_type', scope: 'global', owner: 'opendesign', values: V2_WORK_TYPES, labels: { game: '游戏', motion: '视频/动效', prototype: '原型', ppt: '演示文稿', website: '网页', design: '平面设计', other: '其他', none: '无作品' } },
  { group: 'device_type', scope: 'global', owner: 'shared', values: V2_DEVICE_TYPES, labels: { desktop: '桌面端', mobile: '手机', tablet: '平板', unknown: '未知' } },
  { group: 'outcome', scope: 'global', owner: 'shared', values: V2_OUTCOMES, labels: { success: '成功', failure: '失败', cancelled: '取消', lost: '超时丢失' } },
  { group: 'failure_category', scope: 'global', owner: 'shared', values: V2_FAILURE_CATEGORIES, labels: { user: '用户侧', upstream: '上游服务', product: '产品缺陷', infra: '基础设施', policy: '合规拦截' } },
  { group: 'caller', scope: 'global', owner: 'opendesign', values: V2_CALLERS, labels: { user: '用户界面', own_agent: '自家 AI', external_client: '外部客户端' } },
  { group: 'client_app', scope: 'global', owner: 'opendesign', values: V2_CLIENT_APPS },
  { group: 'referrer_kind', scope: 'global', owner: 'shared', values: V2_REFERRER_KINDS, labels: { direct: '直接访问', internal: '站内跳转', wechat: '微信', x: 'X/Twitter', discord: 'Discord', reddit: 'Reddit', search: '搜索引擎', other: '其他外站' } },
  { group: 'hook_id', scope: 'global', owner: 'shared', values: V2_HOOK_IDS },
  { group: 'page', scope: 'scoped', owner: 'opendesign', values: V2_PAGES },
  { group: 'scene', scope: 'scoped', owner: 'opendesign', values: V2_PAGE_SCENES },
  { group: 'area', scope: 'scoped', owner: 'opendesign', values: V2_AREAS },
  { group: 'element', scope: 'scoped', owner: 'opendesign', values: V2_ELEMENTS },
  { group: 'nav_target', scope: 'scoped', owner: 'opendesign', values: V2_NAV_TARGETS },
  { group: 'option_value', scope: 'scoped', owner: 'opendesign', values: V2_OPTION_VALUES },
  { group: 'search_scope', scope: 'scoped', owner: 'opendesign', values: V2_SEARCH_SCOPES },
  { group: 'filter_category', scope: 'scoped', owner: 'opendesign', values: V2_FILTER_CATEGORIES },
  { group: 'create_mode', scope: 'scoped', owner: 'opendesign', values: V2_CREATE_MODES },
  { group: 'verification', scope: 'scoped', owner: 'opendesign', values: V2_USABLE_VERIFICATIONS },
  { group: 'load_scene', scope: 'scoped', owner: 'opendesign', values: V2_WORK_LOAD_SCENES },
  { group: 'work_load_failure_code', scope: 'scoped', owner: 'opendesign', values: V2_WORK_LOAD_FAILURE_CODES },
  { group: 'turn_failure_stage', scope: 'scoped', owner: 'opendesign', values: V2_TURN_FAILURE_STAGES },
  { group: 'turn_failure_code', scope: 'scoped', owner: 'opendesign', values: V2_TURN_FAILURE_CODES },
  { group: 'attachment_kind', scope: 'scoped', owner: 'opendesign', values: V2_ATTACHMENT_KINDS },
  { group: 'tool_name', scope: 'scoped', owner: 'opendesign', values: V2_CANONICAL_TOOL_NAMES },
  { group: 'tool_failure_code', scope: 'scoped', owner: 'opendesign', values: V2_TOOL_FAILURE_CODES },
  { group: 'modality', scope: 'scoped', owner: 'opendesign', values: V2_MODALITIES },
  { group: 'billing_route', scope: 'scoped', owner: 'opendesign', values: V2_BILLING_ROUTES },
  { group: 'generation_failure_stage', scope: 'scoped', owner: 'opendesign', values: V2_GENERATION_FAILURE_STAGES },
  { group: 'generation_failure_code', scope: 'scoped', owner: 'opendesign', values: V2_GENERATION_FAILURE_CODES },
  { group: 'export_format', scope: 'scoped', owner: 'opendesign', values: V2_EXPORT_FORMATS },
  { group: 'export_failure_stage', scope: 'scoped', owner: 'opendesign', values: V2_EXPORT_FAILURE_STAGES },
  { group: 'export_failure_code', scope: 'scoped', owner: 'opendesign', values: V2_EXPORT_FAILURE_CODES },
  { group: 'share_target', scope: 'scoped', owner: 'opendesign', values: V2_SHARE_TARGETS },
  { group: 'feedback_scene', scope: 'scoped', owner: 'opendesign', values: V2_FEEDBACK_SCENES },
  { group: 'feedback_action', scope: 'scoped', owner: 'opendesign', values: V2_FEEDBACK_ACTIONS },
  { group: 'feedback_rating', scope: 'scoped', owner: 'opendesign', values: V2_FEEDBACK_RATINGS },
  { group: 'feedback_reason_tag', scope: 'scoped', owner: 'opendesign', values: V2_FEEDBACK_REASON_TAGS },
  { group: 'intent_stage', scope: 'scoped', owner: 'opendesign', values: V2_INTENT_STAGES },
  { group: 'work_sub_category', scope: 'scoped', owner: 'opendesign', values: V2_WORK_SUB_CATEGORIES },
  { group: 'correction_kind', scope: 'scoped', owner: 'opendesign', values: V2_CORRECTION_KINDS },
  { group: 'label_failure_type', scope: 'scoped', owner: 'opendesign', values: V2_LABEL_FAILURE_TYPES },
  { group: 'sample_reason', scope: 'scoped', owner: 'opendesign', values: V2_SAMPLE_REASONS },
  { group: 'signin_method', scope: 'scoped', owner: 'amr', values: V2_SIGNIN_METHODS },
  { group: 'auth_journey_stage_reached', scope: 'scoped', owner: 'opendesign', values: V2_AUTH_JOURNEY_STAGES },
  { group: 'auth_journey_transport', scope: 'scoped', owner: 'opendesign', values: V2_AUTH_JOURNEY_TRANSPORTS },
  { group: 'signin_failure_stage', scope: 'scoped', owner: 'amr', values: V2_SIGNIN_FAILURE_STAGES },
  { group: 'signin_failure_code', scope: 'scoped', owner: 'amr', values: V2_SIGNIN_FAILURE_CODES },
  { group: 'checkout_kind', scope: 'scoped', owner: 'amr', values: V2_CHECKOUT_KINDS },
  { group: 'plan_tier_target', scope: 'scoped', owner: 'amr', values: V2_PLAN_TIER_TARGETS },
  { group: 'billing_cycle', scope: 'scoped', owner: 'amr', values: V2_BILLING_CYCLES },
  { group: 'checkout_failure_code', scope: 'scoped', owner: 'amr', values: V2_CHECKOUT_FAILURE_CODES },
];

export const V2_CONTRACT_ENUM_ROWS: readonly V2ContractEnumRow[] = ENUM_GROUP_SPECS.flatMap((spec) =>
  spec.values.map((value) => ({
    enum_group: spec.group,
    scope: spec.scope,
    enum_value: value,
    label_zh: spec.labels?.[value] ?? value,
    owner: spec.owner,
    status: 'active' as const,
  })),
);
