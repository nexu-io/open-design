/** Cross-tab account changes shared by background sync and explicit sign-in. */
export const OD_SILENT_SIGNIN_OPT_OUT_KEY = 'om_od_silent_signin_opt_out';
export const LOGOUT_PENDING = 'ogsd.logoutPending.v1';

export function interruptsSignIn({ key, newValue }: StorageEvent): boolean {
  if (!newValue) return false;
  switch (key) {
    case OD_SILENT_SIGNIN_OPT_OUT_KEY:
    case LOGOUT_PENDING:
      return true;
    case 'om:account-switch-pending':
      try {
        return JSON.parse(newValue)?.via === 'switch';
      } catch {
        // fail-open: Ignore unreadable storage data without reporting account details. Retire the old attempt.
        return true;
      }
    default:
      return false;
  }
}
