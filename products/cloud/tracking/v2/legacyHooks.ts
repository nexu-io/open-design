import type { V2HookId } from './enums.ts';

export const creationHooks = {
  assets_empty: 'onboarding_signin',
  template_use: 'onboarding_signin',
  studio_generate: 'onboarding_signin',
  explore_grant_float_card: 'onboarding_signin',
  sidebar_grant_activate_card: 'free_limit_gate',
  balance_gate_grant_rescue: 'insufficient_balance_gate',
  my_works_deliverable_upgrade: 'artifact_upgrade',
  generation_wait_upsell: 'plan_tier_gate',
  returning_user_upsell: 'workspace_upgrade',
  deliverable_annual_nudge: 'artifact_upgrade',
  account_tier_upgrade: 'workspace_upgrade',
  user_menu_low_balance_upgrade: 'insufficient_balance_gate',
  user_menu_ultra_topup: 'insufficient_balance_gate',
  signup_grant_low_warning: 'insufficient_balance_gate',
  signup_grant_exhausted: 'insufficient_balance_gate',
} satisfies Record<string, V2HookId>;
