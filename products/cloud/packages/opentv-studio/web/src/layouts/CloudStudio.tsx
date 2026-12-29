import { useEffect, useSyncExternalStore } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import type { AppEvent } from '@shared/types';
import { cloudEnabled, isCloudGuest, requestHostAuth, subscribeWorkspace } from '../api/cloud';
import { subscribeEvents } from '../api/sse';
import { parseWorkspacePath } from '../router/paths';
import { useAppStore } from '../store/useAppStore';
import { isStudioEmbed } from '../utils/studioEmbed';

export function CloudStudio() {
  const { pathname, search } = useLocation();
  const target = parseWorkspacePath(pathname);
  const handleAppEvent = useAppStore(s => s.handleAppEvent);
  const guest = useSyncExternalStore(subscribeWorkspace, isCloudGuest);

  useEffect(() => (
    guest
      ? undefined
      : subscribeEvents((event: AppEvent) => {
          handleAppEvent(event);
        }, null, { pauseWhenHidden: true })
  ), [guest, handleAppEvent]);

  const privateGuestRoute =
    guest &&
    isStudioEmbed() &&
    (pathname === '/projects' || pathname.startsWith('/projects/') || pathname === '/assets' || pathname === '/remake');

  useEffect(() => {
    if (!privateGuestRoute) return;
    requestHostAuth(pathname + search, 'studio_entry');
  }, [pathname, privateGuestRoute, search]);

  if (privateGuestRoute) {
    return <Navigate replace to="/" />;
  }

  const disabled = /^\/(settings|plugins|pricing|usage|skills|academy|challenge)(\/|$)/.test(pathname) ||
    (pathname === '/remake' && !cloudEnabled('AdaptStudio')) ||
    (pathname === '/mcp-hub' && !cloudEnabled('RemoteMcp')) ||
    ((pathname === '/interactive' || target?.viewMode === 'interactive') && !cloudEnabled('InteractiveStudio'));

  return disabled ? <Navigate replace to="/" /> : <Outlet />;
}
