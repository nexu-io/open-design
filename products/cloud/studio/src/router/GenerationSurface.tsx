import { useState, type ComponentProps } from 'react';
import { ErrorNotice } from '../components/ui/ErrorNotice';
import { useAccountRetryVisible } from '../motion/WorkspaceChromeContext';
import { useAccountSummary } from '../motion/AccountSettings';
import { hostedPopupApi } from '../utils/hostedPopup';
import { isDesktopApp } from '../utils/platformHost';
import { needsStudioDraftAccount } from '../motion/studioDraftSession';
import { getPrivateSwrIdentity } from '../motion/swrCache';
import { getCachedCloudDisklessMode, isKnownCloudGuest } from '../utils/cloudRuntime';
import { RouteLoadingFallback, RouteSurface } from './RouteViewportSettings';

// A composer mounted before the summary can retain rejected guest text in React
// state and persist it again after the storage owner changes. Only gate cold returns.
export function GenerationSurface({ children, surface = 'creative_studio', ...route }: Omit<ComponentProps<typeof RouteSurface>, 'surface'> & { surface?: string }) {
  const [returning] = useState(() => hostedPopupApi && !isDesktopApp() && getCachedCloudDisklessMode() && needsStudioDraftAccount() &&
    (!isKnownCloudGuest() || Boolean(getPrivateSwrIdentity())));
  return <RouteSurface surface={surface} {...route}>{returning ? <GenerationReturn>{children}</GenerationReturn> : children}</RouteSurface>;
}

function GenerationReturn({ children, surface = 'creative_studio', ...route }: Omit<ComponentProps<typeof RouteSurface>, 'surface'> & { surface?: string }) {
  const [waiting, setWaiting] = useState(true);
  const { account, error, refresh } = useAccountSummary({ enabled: waiting });
  // Later account refreshes must not unmount an editor that has already opened.
  // The document guest hint can precede cleanup of the previous private scope.
  const ready = account?.state === 'signed-in' || (account?.state === 'signed-out' && !getPrivateSwrIdentity());
  useAccountRetryVisible(waiting && !ready && error);
  if (waiting && ready) setWaiting(false);
  if (waiting && !ready) {
    return error
      ? <div className="flex w-full min-w-0 items-center justify-center">
          <ErrorNotice message="Could not update account" action={{ label: 'Try again', run: () => void refresh() }} />
        </div>
      : <RouteLoadingFallback />;
  }
  return children;
}
