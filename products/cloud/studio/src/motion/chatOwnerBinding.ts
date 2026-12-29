import { createChatOwners } from '../../../shared/chat-submission';
import { getCachedCloudDisklessMode, hasDocumentCloudAuthMeta, isKnownCloudGuest } from '../utils/cloudRuntime';
import { isDesktopApp } from '../utils/platformHost';

export const owners = createChatOwners();

// The low-level upload client can use a verified binding without loading the account settings UI.
export function captureChatSubmission(observeOnly = false, resolve?: Parameters<typeof owners.capture>[1]) {
  if (isDesktopApp() || !(getCachedCloudDisklessMode() || hasDocumentCloudAuthMeta())) return;
  return owners.capture(observeOnly || isKnownCloudGuest(), resolve);
}
