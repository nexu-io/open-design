import { getGameHost } from "../binding.ts";

export const UPGRADE_PLANS_OPENED_EVENT = "motion:upgrade-plans-opened";
export const getMotionSignedIn = () => Boolean(getGameHost().account.owner());
