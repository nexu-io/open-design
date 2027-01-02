import { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { OpenDesignLoadingMark } from '../components/ui/OpenDesignLoadingMark';
import { readPrivateView, subscribePrivateView } from './privateSession';

export function SessionLoading() {
  const { masked } = useSyncExternalStore(subscribePrivateView, readPrivateView);
  return masked ? createPortal(
    <div className="motion-loading" data-full-page data-session-check role="status">
      <OpenDesignLoadingMark className="motion-loading-mark" />
    </div>, document.body,
  ) : null;
}
