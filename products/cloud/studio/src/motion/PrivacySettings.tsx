import { Modal } from 'open-design-ui/modal';
import { useEffect, useState } from 'react';
import { trackStudioClick } from './editorTracking';
import { useI18n } from '../i18n/I18n';
import { motionApi } from './useWorkspace';
import { setMotionTrackingEnabled } from './tracking';
import { DiagnosticExport, useDiagnosticExportAvailable } from './DiagnosticExport';
import { useToast } from '../hooks/useToast';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { Toggle } from './settingsPrimitives';
import { syncDesktopTelemetryEnabled } from '../utils/platformHost';
import { useIsKnownCloudGuest } from '../utils/cloudRuntime';

type Status = { enabled: boolean; preference: boolean; locked: boolean; reason?: 'test_build' | 'environment' | 'deployment' | null };
export function PrivacySettings({ onClose, embedded = false }: { onClose: () => void; embedded?: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const cloudGuest = useIsKnownCloudGuest();
  const showDiagnostics = useDiagnosticExportAvailable();
  const [status, setStatus] = useState<Status | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    if (cloudGuest) {
      setError('');
      setStatus({ enabled: false, preference: false, locked: true, reason: 'deployment' });
      return;
    }
    const controller = new AbortController();
    void motionApi<Status>('/tracking/preferences', { signal: controller.signal }).then(next => {
      setStatus(next);
      syncDesktopTelemetryEnabled(next.enabled);
    })
      .catch(() => { if (!controller.signal.aborted) setError('Could not load privacy settings.'); });
    return () => controller.abort();
  }, [cloudGuest]);
  async function change(enabled: boolean) {
    if (!enabled) {
      setMotionTrackingEnabled(false);
      syncDesktopTelemetryEnabled(false);
    }
    setBusy(true); setError('');
    try {
      const next = await motionApi<Status>('/tracking/preferences', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ enabled }) });
      setStatus(next); setMotionTrackingEnabled(next.enabled);
      syncDesktopTelemetryEnabled(next.enabled);
      toast.showToast(t('Privacy settings saved'), 'info');
      // Reported after the saved preference applies, so turning sharing off sends nothing.
      trackStudioClick('project_drawer', 'usage_data_toggle', undefined, undefined, next.enabled ? 'on' : 'off');
    } catch { toast.showToast(t('Could not save privacy settings.'), 'error'); }
    finally { setBusy(false); }
  }
  const content = <><section className={embedded ? 'om-card om-card-stack' : undefined}><div className="om-settings-row"><label className="om-subtitle">{t('Help us improve')}</label><Toggle label={t('Help us improve')} checked={status?.enabled ?? false} disabled={!status || busy || status.locked} onChange={enabled => void change(enabled)} /></div>
      <p className="om-muted">{t('Collect redacted information needed to improve the product and deliver better service and generation quality.')}</p>
      {status?.locked && <p className="om-muted" role="status">{t(status.reason === 'test_build' ? 'Usage data collection is disabled in test builds.' : status.reason === 'deployment' ? 'Managed by your deployment settings.' : 'Disabled by your environment settings.')}</p>}
      {error && <p role="alert">{t(error)}</p>}
    </section>
    {showDiagnostics && <section className={embedded ? 'om-card om-card-stack' : undefined}><DiagnosticExport /></section>}
    <StudioToastViewport {...toast} /></>;
  if (embedded) return content;
  return (
    <Modal
      open
      size="lg"
      className="motion-privacy-dialog"
      title={t('Privacy settings')}
      labels={{ close: t('Close') }}
      footer={null}
      onOpenChange={open => { if (!open) onClose(); }}
    >
      {content}
    </Modal>
  );
}
