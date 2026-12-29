export const ENTITLEMENT_HOOK_IDS = [
  'header_signin',
  'explore_grant_float_card',
  'other_hook',
  'settings_signin',
  'model_hub_signin',
  'template_use',
  'private_link_gate',
  'assets_empty',
  'studio_generate',
  'cloud_export',
  'session_expired_401',
  'header_pricing',
  'bf_banner',
  'bf_hero',
  'bf_hub',
  'model_hub_bf_pill',
  'settings_subscription',
  'studio_free_gate',
  'signup_grant_low_warning',
  'signup_grant_exhausted',
  'model_picker_upgrade',
  'studio_res_gate',
  'failure_card_topup',
  'mcp_oauth',
  'mcp_balance_low',
  'mcp_plan_upgrade',
  'template_prep_ai_media',
  'export_done_upsell',
  'sidebar_grant_activate_card',
  'balance_gate_grant_rescue',
  'my_works_deliverable_upgrade',
  'generation_wait_upsell',
  'returning_user_upsell',
  'deliverable_annual_nudge',
  'account_tier_upgrade',
  'user_menu_low_balance_upgrade',
  'user_menu_ultra_topup',
  'community_signin',
  'game_remix_signin',
  'odi_signin',
  // Not a paywall: attributes sign-ins synced in the background from an existing OpenDesign session.
  'silent_sync',
] as const;

export type EntitlementHookId = (typeof ENTITLEMENT_HOOK_IDS)[number];

const ENTITLEMENT_HOOK_ID_SET: ReadonlySet<string> = new Set(ENTITLEMENT_HOOK_IDS);

export function isEntitlementHookId(value: string): value is EntitlementHookId {
  return ENTITLEMENT_HOOK_ID_SET.has(value);
}
