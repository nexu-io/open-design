/**
 * Global Studio sign-in context attached to `page_view`, `ui_click`, and `surface_view` events
 * when known. Kept separate from `./tracking` so unit tests that mock `./tracking` remain isolated.
 */
let currentSignedIn: boolean | undefined;

export function setMotionSignedIn(value: boolean | undefined) {
  currentSignedIn = value;
}

export function getMotionSignedIn(): boolean | undefined {
  return currentSignedIn;
}

/**
 * Fired when the console plans dialog opens after a guest's upgrade click finished signing in, so the entry's
 * checkout-return refresh is armed for the checkout that follows. `claimed` lets one entry take it when several
 * share a hook.
 */
export const UPGRADE_PLANS_OPENED_EVENT = 'motion:upgrade-plans-opened';
export type UpgradePlansOpenedDetail = { hookId: string; entryId: string; studioId?: string; claimed?: boolean };
