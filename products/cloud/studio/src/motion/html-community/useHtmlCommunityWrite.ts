import { useI18n } from '../../i18n/I18n';
import { currentReturnToPath } from '../authRecoveryStore';
import { openEntitlementModal } from '../entitlementModalBus';
import { useOptionalWorkspaceChrome } from '../WorkspaceChromeContext';
import { HtmlCommunityApiError } from './htmlCommunityClient';

export function useHtmlCommunityWrite(guest: boolean, notify?: (message: string, variant: 'error') => void) {
  const chrome = useOptionalWorkspaceChrome();
  const { t } = useI18n();
  const signIn = () => openEntitlementModal({ mode: 'guest', hookId: 'community_signin', preferPopup: true, returnTo: currentReturnToPath() });
  return async <T>(write: () => Promise<T>, failure?: string): Promise<T | null> => {
    if (guest || chrome?.guestMode) {
      signIn();
      return null;
    }
    try {
      return await write();
    } catch (error) {
      if (error instanceof HtmlCommunityApiError && error.status === 401) signIn();
      else notify?.(failure ?? t('Something went wrong. Please try again.'), 'error');
      return null;
    }
  };
}
