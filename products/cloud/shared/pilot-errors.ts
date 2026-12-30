// Pilot's auth_failed describes model service authorization, not the browser login.
export const PILOT_MODEL_AUTH_FAILED_MESSAGE = 'The cloud model could not be authorized. Contact support if the problem persists.';

const LEGACY_PILOT_MODEL_AUTH_FAILED_MESSAGE = 'The cloud model could not verify your account. Sign in again, then try again.';

export function isPilotModelAuthFailedMessage(message: string): boolean {
  const normalized = message.trim().toLowerCase();
  return normalized === PILOT_MODEL_AUTH_FAILED_MESSAGE.toLowerCase()
    || normalized === LEGACY_PILOT_MODEL_AUTH_FAILED_MESSAGE.toLowerCase();
}

export const PILOT_SAVE_UNCONFIRMED_MESSAGE = 'We couldn’t confirm that the changes from this turn were saved. Check the latest version of your project first.';
