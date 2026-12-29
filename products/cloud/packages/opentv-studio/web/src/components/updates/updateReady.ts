import { useEffect, useState } from 'react';
import { appUpdates, getHost, parseUpdateReady, type UpdateReadyAction, type UpdateReadyState } from '../../host';
export { updateReadyText } from '../../i18n/update-ready';

// The desktop main process owns staging, dismissal and telemetry. The renderer
// only displays its state and forwards the user's choice.
export function useUpdateReady(): UpdateReadyState | null {
  const host = getHost();
  const [state, setState] = useState<UpdateReadyState | null>(null);
  const supported = host.surface === 'desktop' && host.available(appUpdates);
  useEffect(() => {
    if (!supported) return;
    const stop = host.subscribe(appUpdates, 'ready', value => setState(parseUpdateReady(value)));
    return () => {
      stop();
      setState(null);
    };
  }, [host, supported]);
  return supported ? state : null;
}

export function sendUpdateReadyAction(action: UpdateReadyAction, version: string, source: 'banner' | 'settings' = 'banner') {
  return getHost().invoke(appUpdates, 'readyAction', { action, version, source }).catch(() => ({ ok: false }));
}
