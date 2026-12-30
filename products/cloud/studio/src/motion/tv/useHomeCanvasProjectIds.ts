import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { localCanvasProjectIds, subscribeCanvasBindings } from '../../super-agent/canvasSession';
import { getPrivateSwrIdentity, subscribePrivateCacheInvalidation } from '../swrCache';

export function useHomeCanvasProjectIds(workspaceId: string | null | undefined) {
  const identity = useSyncExternalStore(subscribePrivateCacheInvalidation, getPrivateSwrIdentity);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (identity && workspaceId) return subscribeCanvasBindings(() => setVersion(v => v + 1));
  }, [identity, workspaceId]);
  return useMemo(() => identity && workspaceId
    ? localCanvasProjectIds(identity, workspaceId)
    : undefined, [identity, workspaceId, version]);
}
