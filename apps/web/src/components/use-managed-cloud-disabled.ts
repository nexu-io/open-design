import { useSyncExternalStore } from 'react';

import {
  getManagedCloudDisabledSnapshot,
  subscribeManagedCloudDisabled,
} from '../providers/daemon';

/**
 * True once a status read showed the operator turned managed cloud agents off
 * (`OD_DISABLE_MANAGED_CLOUD`, #9729). Surfaces that offer the managed sign-in
 * hide it instead of showing a button that can only fail.
 */
export function useManagedCloudDisabled(): boolean {
  return useSyncExternalStore(
    subscribeManagedCloudDisabled,
    getManagedCloudDisabledSnapshot,
    () => false,
  );
}
