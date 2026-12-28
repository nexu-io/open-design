import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { getHost, nativePermissions, type NativePermissionSnapshot } from '../../host';
import { getTranslations, type Locale } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';

interface OpenSkydivePermissionCardProps {
  open: boolean;
  isDesktopHost: boolean;
  locale: Locale;
}

export function OpenSkydivePermissionCard({ open, isDesktopHost, locale }: OpenSkydivePermissionCardProps) {
  const [nativePerm, setNativePerm] = useState<NativePermissionSnapshot | null>(null);
  const [micPermGranted, setMicPermGranted] = useState<boolean>(true);
  const [permBusy, setPermBusy] = useState<string | null>(null);
  const t = useMemo(() => getTranslations(locale).openskydive, [locale]);

  const refreshNativePerms = useCallback(async () => {
    const host = getHost();
    if (host.surface === 'desktop' && host.available(nativePermissions)) {
      const res = await host
        .invoke<NativePermissionSnapshot>(nativePermissions, 'getStatus')
        .catch(() => { /* fail-open: desktop permission query is best-effort */ return null; });
      if (res?.ok && res.data) {
        setNativePerm(res.data);
        setMicPermGranted(Boolean(res.data.microphone));
        return;
      }
    }
    try {
      if (navigator.permissions) {
        const st = await navigator.permissions.query({ name: 'microphone' as PermissionName });
        setMicPermGranted(st.state === 'granted');
      }
    } catch {
      // fail-open: browsers without permissions.query keep default state.
    }
  }, []);

  useEffect(() => {
    if (!open || !isDesktopHost) return;
    void refreshNativePerms();
    const timer = window.setInterval(() => {
      if (!document.hidden) void refreshNativePerms();
    }, 1500);
    return () => window.clearInterval(timer);
  }, [open, isDesktopHost, refreshNativePerms]);

  const handleQuickGrantMic = useCallback(async () => {
    setPermBusy('mic');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((tr) => tr.stop());
      setMicPermGranted(true);
      await refreshNativePerms();
    } catch {
      useAppStore.getState().pushToast(t.permMicDenied, 'info');
    } finally {
      setPermBusy(null);
    }
  }, [t.permMicDenied, refreshNativePerms]);

  const handleQuickOpenPermGuide = useCallback(
    async (pane: 'accessibility' | 'screen') => {
      setPermBusy(pane);
      try {
        const host = getHost();
        if (host.available(nativePermissions)) {
          await host.invoke(nativePermissions, 'openGuide', { pane, locale });
        }
        await refreshNativePerms();
      } finally {
        setPermBusy(null);
      }
    },
    [locale, refreshNativePerms],
  );

  const handleQuickRelaunch = useCallback(async () => {
    const host = getHost();
    if (host.available(nativePermissions)) {
      await host.invoke(nativePermissions, 'relaunch');
    }
  }, []);

  const missingNativePerms = useMemo(() => {
    if (!isDesktopHost || !nativePerm?.supported) return [];
    const items: Array<'mic' | 'accessibility' | 'screen'> = [];
    if (!micPermGranted) items.push('mic');
    if (!nativePerm.accessibility) items.push('accessibility');
    if (!nativePerm.screenCapture) items.push('screen');
    return items;
  }, [isDesktopHost, nativePerm, micPermGranted]);

  if (missingNativePerms.length === 0) return null;

  return (
    <div className="otv-sk-perm-card" data-testid="openskydive-perm-card">
      <div className="otv-sk-perm-head">
        <span>{t.permTitle}</span>
        <span className="otv-sk-perm-sub">{t.permAutoHide}</span>
      </div>
      {missingNativePerms.includes('mic') && (
        <div className="otv-sk-perm-row">
          <span className="otv-sk-perm-name">
            <span className="otv-sk-perm-dot" />
            <span>{t.permMic}</span>
          </span>
          <span className="otv-sk-perm-actions">
            <Button type="button" variant="secondary" size="xs" disabled={permBusy === 'mic'} onClick={() => void handleQuickGrantMic()}>
              {t.permAllow}
            </Button>
          </span>
        </div>
      )}
      {missingNativePerms.includes('accessibility') && (
        <div className="otv-sk-perm-row">
          <span className="otv-sk-perm-name">
            <span className="otv-sk-perm-dot" />
            <span>{t.permAccessibility}</span>
          </span>
          <span className="otv-sk-perm-actions">
            <Button type="button" variant="secondary" size="xs" disabled={permBusy === 'accessibility'} onClick={() => void handleQuickOpenPermGuide('accessibility')}>
              {t.permGrant}
            </Button>
          </span>
        </div>
      )}
      {missingNativePerms.includes('screen') && (
        <div className="otv-sk-perm-row">
          <span className="otv-sk-perm-name">
            <span className="otv-sk-perm-dot" />
            <span>{t.permScreen}</span>
          </span>
          <span className="otv-sk-perm-actions">
            <Button type="button" variant="secondary" size="xs" disabled={permBusy === 'screen'} onClick={() => void handleQuickOpenPermGuide('screen')}>
              {t.permGrant}
            </Button>
            <Button type="button" variant="ghost" size="xs" onClick={() => void handleQuickRelaunch()}>
              {t.permRestart}
            </Button>
          </span>
        </div>
      )}
    </div>
  );
}
