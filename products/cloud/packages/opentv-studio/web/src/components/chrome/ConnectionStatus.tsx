import { create } from 'zustand';
import { useEffect, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { getHost } from '../../host';
import { connectionLabels } from '../../i18n/connection';
import { useAppStore } from '../../store/useAppStore';
import './connection-status.css';

type Network = EventTarget & { effectiveType?: string };

export const useServiceOffline = create<boolean>(() => false);

export function ConnectionStatus() {
  const t = useAppStore(state => connectionLabels[state.locale]);
  const network = (navigator as Navigator & { connection?: Network }).connection;
  const [slow, setSlow] = useState(false);
  const [offline, setOffline] = useState(false);
  const service = useServiceOffline();
  useEffect(() => {
    let offlineTimer: number | undefined;
    let slowTimer: number | undefined;
    const disconnected = () => {
      offlineTimer ??= window.setTimeout(() => setOffline(true), 1500);
    };
    const connected = () => {
      clearTimeout(offlineTimer);
      offlineTimer = undefined;
      setOffline(false);
    };
    const update = () => {
      // Effective speed is an estimate. Show one short hint per sustained
      // slowdown, even if Chromium keeps reporting changes in RTT.
      if (network?.effectiveType === 'slow-2g' || network?.effectiveType === '2g') {
        slowTimer ??= window.setTimeout(() => setSlow(true), 1800);
      } else {
        clearTimeout(slowTimer);
        slowTimer = undefined;
        setSlow(false);
      }
    };
    const controller = new AbortController();
    const options = { signal: controller.signal };
    window.addEventListener('offline', disconnected, options);
    window.addEventListener('online', connected, options);
    network?.addEventListener('change', update, options);
    if (!navigator.onLine) disconnected();
    update();
    return () => {
      controller.abort();
      clearTimeout(offlineTimer);
      clearTimeout(slowTimer);
    };
  }, [network]);

  const state = service ? 'service' : offline ? 'offline' : slow ? 'slow' : null;
  useEffect(() => {
    if (state !== 'slow') return;
    const expiry = window.setTimeout(() => setSlow(false), 10000);
    return () => clearTimeout(expiry);
  }, [state]);
  const shortcut = getHost().platform === 'darwin' ? '⌘R' : 'Ctrl+R';
  return (
    <div role="status" aria-atomic="true" className="otv-connection" data-connection={state}>
      {state && t[state].replace('{shortcut}', shortcut)}
      {state === 'slow' && (
        <Button type="button" variant="ghost" size="xs" aria-label={t.close}
          icon={<span aria-hidden="true">×</span>} onClick={() => setSlow(false)} />
      )}
    </div>
  );
}
