/**
 * Compile-time single source of truth (SSOT) for all OpenTV UI tracking events
 * (`element_viewed` and `element_clicked`).
 *
 * Design principles:
 * - Never create per-button or per-page event names; all UI telemetry converges into
 *   `page_view` (SDK auto + `page`/`scene`/`work_id` enrichment), `element_viewed`, and `element_clicked`.
 * - Every `(area, element)` pair MUST be declared here so typos, synonym drift, and
 *   undocumented ad-hoc events fail `npm run typecheck`.
 * - `ui_tier` (`core | navigation | utility`) is auto-stamped from this registry so
 *   dashboards can filter North-Star penetration (`core`), IA routing (`navigation`),
 *   and UX micro-interactions (`utility`) with zero caller boilerplate.
 * - Group sibling controls under one `element` + bounded `option_value` rather than
 *   exploding element names (e.g. `sidebar.nav_item`, `canvas_left_rail.toggle_drawer`).
 *
 * Strictly `erasableSyntaxOnly`-compatible with zero Node-only imports.
 */

import type { OpenTvTrackingPage } from './tracking-config.ts';

export const TRACKING_UI_TIERS = ['core', 'navigation', 'utility'] as const;
export type TrackingUiTier = (typeof TRACKING_UI_TIERS)[number];

export type TrackingNavTarget =
  | OpenTvTrackingPage
  | 'modal'
  | 'drawer'
  | 'popover'
  | 'external'
  | 'none';

export interface UiViewSpecEntry {
  readonly tier: TrackingUiTier;
}

export interface UiClickSpecEntry {
  readonly tier: TrackingUiTier;
  readonly navTarget?: TrackingNavTarget;
}

// The desktop updater only needs this spec. Keep the web registries tree-shakeable.
export const DESKTOP_UPDATE_PROMPT = { tier: 'utility' } as const;

/**
 * Exposure registry (`element_viewed`).
 * Rule: only register non-default containers (modals, drawers, popovers, banners, empty/error states),
 * conversion hooks (`hook_id` + `entry_id`), or collapsible core surfaces.
 * Never emit per-button `element_viewed` for controls that are always visible on a page
 * (use `page_view` filtered by `page` as their denominator).
 */
export const UI_VIEW_REGISTRY = {
  desktop_update: { prompt: DESKTOP_UPDATE_PROMPT },
  home_campaign: { modal: { tier: 'core' } },
  home_banner: {
    promo_banner: { tier: 'core' },
    seedance_banner: { tier: 'core' },
  },
  home_composer: {
    agent_picker: { tier: 'core' },
    settings_popover: { tier: 'core' },
  },
  provider_setup: {
    modal: { tier: 'core' },
  },
  pricing: {
    membership: { tier: 'core' },
    membership_campaign: { tier: 'core' },
    wallet: { tier: 'core' },
    model_info: { tier: 'core' },
    recharge_blocked: { tier: 'core' },
  },
  pricing_modal: {
    modal: { tier: 'core' },
  },
  export_modal: {
    modal: { tier: 'core' },
    upgrade_banner: { tier: 'core' },
  },
  template_detail: {
    modal: { tier: 'core' },
  },
  canvas_empty_state: {
    guide_cards: { tier: 'core' },
  },
  canvas_left_rail: {
    drawer: { tier: 'navigation' },
  },
  canvas_header: {
    jobs_popover: { tier: 'navigation' },
    billing_popover: { tier: 'core' },
    save_template_popover: { tier: 'core' },
  },
  canvas_node_error: {
    paywall_cta: { tier: 'core' },
    signin_cta: { tier: 'core' },
  },
  model_picker: {
    upgrade_cta: { tier: 'core' },
  },
  agent_panel: {
    panel: { tier: 'core' },
    empty_state: { tier: 'core' },
    session_drawer: { tier: 'navigation' },
    agent_picker: { tier: 'core' },
    settings_popover: { tier: 'core' },
  },
  agent_card: {
    choice_card: { tier: 'core' },
    approval_card: { tier: 'core' },
  },
  agent_error: {
    paywall_cta: { tier: 'core' },
    signin_cta: { tier: 'core' },
  },
  billing_toast: {
    paywall_cta: { tier: 'core' },
  },
  session_expired_bar: {
    banner: { tier: 'core' },
  },
} as const satisfies Record<string, Record<string, UiViewSpecEntry>>;

export type UiViewArea = keyof typeof UI_VIEW_REGISTRY;
export type UiViewElement<A extends UiViewArea> = keyof (typeof UI_VIEW_REGISTRY)[A] & string;

/**
 * Click registry (`element_clicked`).
 * Organized by spatial UI zone (`area`) and concise `snake_case` action (`element`).
 */
export const UI_CLICK_REGISTRY = {
  desktop_update: { prompt: DESKTOP_UPDATE_PROMPT },
  skill_marketplace: {
    filter_category: { tier: 'core', navTarget: 'none' },
    view_detail: { tier: 'core', navTarget: 'modal' },
    install_skill: { tier: 'core', navTarget: 'none' },
    toggle_skill: { tier: 'core', navTarget: 'none' },
    import_custom_skill: { tier: 'core', navTarget: 'none' },
    mount_skill: { tier: 'core', navTarget: 'none' },
  },
  sidebar: {
    brand_logo: { tier: 'navigation', navTarget: 'home' },
    nav_item: { tier: 'navigation' },
    open_pricing: { tier: 'core', navTarget: 'modal' },
    open_account_menu: { tier: 'navigation', navTarget: 'popover' },
    switch_theme: { tier: 'utility', navTarget: 'none' },
    switch_locale: { tier: 'utility', navTarget: 'none' },
    open_settings: { tier: 'navigation', navTarget: 'settings' },
    open_shortcuts: { tier: 'utility', navTarget: 'modal' },
    open_feedback: { tier: 'core', navTarget: 'settings' },
    open_help: { tier: 'utility', navTarget: 'modal' },
  },
  home_campaign: {
    open_pricing: { tier: 'core', navTarget: 'pricing' },
    dismiss: { tier: 'utility', navTarget: 'none' },
  },
  home_banner: {
    open_pricing: { tier: 'core', navTarget: 'modal' },
    dismiss: { tier: 'utility', navTarget: 'none' },
    launch_seedance_banner: { tier: 'core', navTarget: 'canvas' },
    toggle_seedance_preview: { tier: 'utility', navTarget: 'none' },
  },
  project_tab_bar: {
    back_home: { tier: 'navigation', navTarget: 'home' },
    switch_project_tab: { tier: 'navigation', navTarget: 'canvas' },
    close_project_tab: { tier: 'utility', navTarget: 'none' },
    open_project_switcher: { tier: 'navigation', navTarget: 'popover' },
    open_feedback: { tier: 'core', navTarget: 'settings' },
    open_github: { tier: 'navigation', navTarget: 'external' },
  },
  home_composer: {
    open_import_menu: { tier: 'core', navTarget: 'popover' },
    attach_files: { tier: 'core', navTarget: 'none' },
    attach_folder: { tier: 'core', navTarget: 'none' },
    import_files_to_canvas: { tier: 'core', navTarget: 'canvas' },
    link_folder: { tier: 'core', navTarget: 'modal' },
    import_zip: { tier: 'core', navTarget: 'none' },
    open_mention: { tier: 'core', navTarget: 'popover' },
    select_mention: { tier: 'core', navTarget: 'none' },
    open_slash: { tier: 'core', navTarget: 'popover' },
    select_slash: { tier: 'core', navTarget: 'none' },
    open_agent_picker: { tier: 'core', navTarget: 'popover' },
    select_agent: { tier: 'core', navTarget: 'none' },
    select_model: { tier: 'core', navTarget: 'none' },
    open_settings: { tier: 'core', navTarget: 'popover' },
    switch_agent_mode: { tier: 'core', navTarget: 'none' },
    toggle_permission: { tier: 'core', navTarget: 'none' },
    select_aspect_ratio: { tier: 'core', navTarget: 'none' },
    starter_pill: { tier: 'core', navTarget: 'none' },
    launch_prompt: { tier: 'core', navTarget: 'canvas' },
  },
  featured_wall: {
    view_all_templates: { tier: 'navigation', navTarget: 'featured' },
    filter_category: { tier: 'core', navTarget: 'none' },
    filter_mode: { tier: 'core', navTarget: 'none' },
    open_template_detail: { tier: 'core', navTarget: 'modal' },
    use_template: { tier: 'core', navTarget: 'canvas' },
  },
  template_detail: {
    use_template: { tier: 'core', navTarget: 'canvas' },
    preview_template_canvas: { tier: 'core', navTarget: 'canvas' },
    dismiss: { tier: 'core', navTarget: 'none' },
  },
  project_create: {
    create_blank: { tier: 'core', navTarget: 'canvas' },
  },
  project_import: {
    link_folder: { tier: 'core', navTarget: 'modal' },
    import_zip: { tier: 'core', navTarget: 'canvas' },
  },
  projects: {
    download_bundle: { tier: 'core', navTarget: 'none' },
  },
  usage: {
    open_pricing: { tier: 'core', navTarget: 'modal' },
  },
  canvas_header: {
    rename_project: { tier: 'utility', navTarget: 'none' },
    switch_canvas: { tier: 'navigation', navTarget: 'canvas' },
    create_canvas: { tier: 'core', navTarget: 'canvas' },
    open_canvas_switcher: { tier: 'navigation', navTarget: 'popover' },
    delete_canvas: { tier: 'utility', navTarget: 'none' },
    undo: { tier: 'utility', navTarget: 'none' },
    redo: { tier: 'utility', navTarget: 'none' },
    retry_sync: { tier: 'utility', navTarget: 'none' },
    open_jobs: { tier: 'navigation', navTarget: 'popover' },
    open_budget_models: { tier: 'core', navTarget: 'settings' },
    open_pricing: { tier: 'core', navTarget: 'modal' },
    open_billing: { tier: 'core', navTarget: 'popover' },
    refresh_balance: { tier: 'utility', navTarget: 'none' },
    switch_workspace: { tier: 'core', navTarget: 'none' },
    open_usage_settings: { tier: 'navigation', navTarget: 'settings' },
    open_account_settings: { tier: 'navigation', navTarget: 'settings' },
    reopen_agent: { tier: 'core', navTarget: 'none' },
    open_save_template: { tier: 'core', navTarget: 'popover' },
    save_template: { tier: 'core', navTarget: 'none' },
    open_more_menu: { tier: 'utility', navTarget: 'popover' },
    open_export: { tier: 'core', navTarget: 'modal' },
  },
  canvas_left_rail: {
    toggle_drawer: { tier: 'navigation', navTarget: 'drawer' },
    open_settings: { tier: 'navigation', navTarget: 'settings' },
    open_shortcuts: { tier: 'utility', navTarget: 'modal' },
    open_help: { tier: 'utility', navTarget: 'modal' },
  },
  canvas_bottom_bar: {
    open_tool_menu: { tier: 'utility', navTarget: 'popover' },
    switch_tool_mode: { tier: 'utility', navTarget: 'none' },
    switch_input_mode: { tier: 'utility', navTarget: 'none' },
    open_view_menu: { tier: 'navigation', navTarget: 'popover' },
    auto_layout: { tier: 'utility', navTarget: 'none' },
    open_zoom_menu: { tier: 'utility', navTarget: 'popover' },
    set_zoom: { tier: 'utility', navTarget: 'none' },
    fit_view: { tier: 'utility', navTarget: 'none' },
    toggle_minimap: { tier: 'utility', navTarget: 'none' },
  },
  canvas_create: {
    add_node: { tier: 'core', navTarget: 'none' },
    add_preset_chain: { tier: 'core', navTarget: 'none' },
    connect_nodes: { tier: 'core', navTarget: 'none' },
  },
  canvas_run: {
    run_node: { tier: 'core', navTarget: 'none' },
    run_selected: { tier: 'core', navTarget: 'none' },
    run_stale: { tier: 'core', navTarget: 'none' },
    run_all: { tier: 'core', navTarget: 'none' },
    cancel_job: { tier: 'core', navTarget: 'none' },
    run_blocked: { tier: 'core', navTarget: 'none' },
  },
  node_dock: {
    select_model: { tier: 'core', navTarget: 'none' },
    switch_model_tab: { tier: 'utility', navTarget: 'none' },
    select_take: { tier: 'core', navTarget: 'none' },
  },
  canvas_node_error: {
    node_402_topup: { tier: 'core', navTarget: 'external' },
    node_403_upgrade: { tier: 'core', navTarget: 'external' },
    open_byok: { tier: 'core', navTarget: 'settings' },
  },
  template_quick_edit: {
    select_step: { tier: 'core', navTarget: 'none' },
    dismiss: { tier: 'utility', navTarget: 'none' },
  },
  stage3d: {
    add_stage3d: { tier: 'core', navTarget: 'none' },
    open_sculta: { tier: 'core', navTarget: 'modal' },
    open_director_3d: { tier: 'core', navTarget: 'modal' },
    sync_cameras: { tier: 'core', navTarget: 'none' },
    build_scene: { tier: 'core', navTarget: 'none' },
  },
  director_3d: {
    capture_view: { tier: 'core', navTarget: 'none' },
    sync_all_cameras: { tier: 'core', navTarget: 'none' },
    open_sculta: { tier: 'core', navTarget: 'modal' },
  },
  video_editor: {
    render_export: { tier: 'core', navTarget: 'none' },
  },
  asset_drawer: {
    switch_tab: { tier: 'navigation', navTarget: 'none' },
    switch_scope: { tier: 'utility', navTarget: 'none' },
    switch_studio_source: { tier: 'utility', navTarget: 'none' },
    upload_asset: { tier: 'core', navTarget: 'none' },
    insert_asset: { tier: 'core', navTarget: 'none' },
    export_workspace_asset: { tier: 'core', navTarget: 'none' },
  },
  remake: {
    analyze_reference: { tier: 'core', navTarget: 'none' },
    draft_script: { tier: 'core', navTarget: 'none' },
    build_workflow: { tier: 'core', navTarget: 'canvas' },
  },
  storyboard: {
    stitch_all: { tier: 'core', navTarget: 'none' },
  },
  interactive: {
    create_story: { tier: 'core', navTarget: 'interactive' },
    import_canvas: { tier: 'core', navTarget: 'interactive' },
    switch_mode: { tier: 'navigation', navTarget: 'none' },
    play_story: { tier: 'core', navTarget: 'none' },
    swap_media: { tier: 'core', navTarget: 'none' },
    generate_media: { tier: 'core', navTarget: 'none' },
    canvas_sync: { tier: 'core', navTarget: 'canvas' },
    run_simulation: { tier: 'core', navTarget: 'none' },
    export_story: { tier: 'core', navTarget: 'none' },
    share_story: { tier: 'core', navTarget: 'none' },
  },
  workspace_chrome: {
    switch_view_mode: { tier: 'navigation' },
  },
  overlay: {
    open_modal: { tier: 'core', navTarget: 'modal' },
  },
  agent_panel: {
    open_session_drawer: { tier: 'navigation', navTarget: 'drawer' },
    create_session: { tier: 'core', navTarget: 'none' },
    compact_session: { tier: 'utility', navTarget: 'none' },
    export_session_md: { tier: 'utility', navTarget: 'none' },
    toggle_dock: { tier: 'utility', navTarget: 'none' },
    starter_prompt: { tier: 'core', navTarget: 'none' },
    open_attach_menu: { tier: 'core', navTarget: 'popover' },
    open_mention: { tier: 'core', navTarget: 'popover' },
    open_slash: { tier: 'core', navTarget: 'popover' },
    open_agent_picker: { tier: 'core', navTarget: 'popover' },
    select_agent: { tier: 'core', navTarget: 'none' },
    select_model: { tier: 'core', navTarget: 'none' },
    open_settings: { tier: 'core', navTarget: 'popover' },
    switch_agent_mode: { tier: 'core', navTarget: 'none' },
    toggle_permission: { tier: 'core', navTarget: 'none' },
    switch_followup_mode: { tier: 'utility', navTarget: 'none' },
    send_message: { tier: 'core', navTarget: 'none' },
    stop_turn: { tier: 'core', navTarget: 'none' },
  },
  agent_card: {
    confirm_choice: { tier: 'core', navTarget: 'none' },
    approve_tool: { tier: 'core', navTarget: 'none' },
    reject_tool: { tier: 'core', navTarget: 'none' },
  },
  agent_error: {
    signin_cta: { tier: 'core', navTarget: 'external' },
    agent_topup: { tier: 'core', navTarget: 'external' },
    agent_upgrade: { tier: 'core', navTarget: 'external' },
  },
  billing_toast: {
    toast_billing_topup: { tier: 'core', navTarget: 'external' },
    toast_billing_upgrade: { tier: 'core', navTarget: 'external' },
  },
  session_expired_bar: {
    dismiss: { tier: 'core', navTarget: 'none' },
  },
  model_picker: {
    model_picker_upgrade: { tier: 'core', navTarget: 'external' },
  },
  provider_setup: {
    open_byok: { tier: 'core', navTarget: 'settings' },
    open_local_h3: { tier: 'core', navTarget: 'settings' },
    continue_after_ready: { tier: 'core', navTarget: 'none' },
    dismiss: { tier: 'core', navTarget: 'none' },
  },
  pricing: {
    switch_tab: { tier: 'navigation', navTarget: 'none' },
    switch_period: { tier: 'navigation', navTarget: 'none' },
    subscribe: { tier: 'core', navTarget: 'external' },
    manage_subscription: { tier: 'core', navTarget: 'external' },
    top_up: { tier: 'core', navTarget: 'external' },
    custom_amount: { tier: 'core', navTarget: 'none' },
    contact_sales: { tier: 'core', navTarget: 'external' },
    model_category: { tier: 'navigation', navTarget: 'none' },
    refresh_balance: { tier: 'utility', navTarget: 'none' },
  },
  pricing_modal: {
    open_pricing: { tier: 'core', navTarget: 'external' },
    open_upgrade: { tier: 'core', navTarget: 'external' },
    open_recharge: { tier: 'core', navTarget: 'external' },
    open_byok: { tier: 'core', navTarget: 'settings' },
    dismiss: { tier: 'core', navTarget: 'none' },
  },
  export_modal: {
    start_stitch: { tier: 'core', navTarget: 'none' },
    download_bundle: { tier: 'core', navTarget: 'none' },
    export_first_upgrade: { tier: 'core', navTarget: 'external' },
    dismiss_upgrade: { tier: 'core', navTarget: 'none' },
    dismiss: { tier: 'core', navTarget: 'none' },
  },
  mcp_hub: {
    copy_config: { tier: 'core', navTarget: 'none' },
    run_self_check: { tier: 'core', navTarget: 'none' },
    install_host: { tier: 'core', navTarget: 'none' },
    uninstall_host: { tier: 'core', navTarget: 'none' },
    sync_all: { tier: 'core', navTarget: 'none' },
  },
  settings_local_h3: {
    connect_local_h3: { tier: 'core', navTarget: 'none' },
    start_local_h3: { tier: 'core', navTarget: 'none' },
  },
  settings_providers: {
    save_provider: { tier: 'core', navTarget: 'none' },
    test_provider: { tier: 'core', navTarget: 'none' },
    delete_provider: { tier: 'utility', navTarget: 'none' },
  },
  settings_models: {
    set_default_model: { tier: 'core', navTarget: 'none' },
    set_default_agent: { tier: 'core', navTarget: 'none' },
  },
  settings_account: {
    open_go: { tier: 'core', navTarget: 'external' },
    open_console: { tier: 'core', navTarget: 'external' },
  },
  settings_usage: {
    manage_subscription: { tier: 'core', navTarget: 'external' },
    open_recharge: { tier: 'core', navTarget: 'external' },
  },
  account: {
    signin_click: { tier: 'core', navTarget: 'external' },
    signout_click: { tier: 'core', navTarget: 'none' },
  },
} as const satisfies Record<string, Record<string, UiClickSpecEntry>>;

export type UiClickArea = keyof typeof UI_CLICK_REGISTRY;
export type UiClickElement<A extends UiClickArea> = keyof (typeof UI_CLICK_REGISTRY)[A] & string;

export function getUiViewSpec<A extends UiViewArea>(
  area: A,
  element: UiViewElement<A>,
): UiViewSpecEntry {
  const areaSpec = UI_VIEW_REGISTRY[area] as Record<string, UiViewSpecEntry>;
  return areaSpec[element];
}

export function getUiClickSpec<A extends UiClickArea>(
  area: A,
  element: UiClickElement<A>,
): UiClickSpecEntry {
  const areaSpec = UI_CLICK_REGISTRY[area] as Record<string, UiClickSpecEntry>;
  return areaSpec[element];
}
