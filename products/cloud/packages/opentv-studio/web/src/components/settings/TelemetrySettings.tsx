import { useState, useSyncExternalStore } from 'react';
import { Button } from 'open-design-ui/button';
import { useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../store/useI18n';
import { getTrackingRuntimeStatus, subscribeTrackingStatus } from '../../tracking/tracert';

export function TelemetrySettings() {
  const t = useI18n();
  const userSettings = useAppStore(s => s.userSettings);
  const updateUserSettings = useAppStore(s => s.updateUserSettings);
  const [savingConsent, setSavingConsent] = useState(false);
  const trackingStatus = useSyncExternalStore(
    subscribeTrackingStatus,
    getTrackingRuntimeStatus,
    getTrackingRuntimeStatus,
  );

  const { locked, dntBlocked } = trackingStatus;
  const diagnosticsEnabled = userSettings.diagnosticsEnabled ?? Boolean(userSettings.telemetryEnabled);
  const channels = [
    { id: 'telemetry-toggle', label: t.telemetry.usage, hint: dntBlocked ? t.telemetry.dnt : t.telemetry.usageHint,
      disabled: locked || dntBlocked,
      checked: Boolean(userSettings.telemetryEnabled),
      patch: { telemetryEnabled: !userSettings.telemetryEnabled } },
    { id: 'diagnostics-toggle', label: t.telemetry.basic, hint: t.telemetry.basicHint,
      disabled: locked,
      checked: diagnosticsEnabled, patch: { diagnosticsEnabled: !diagnosticsEnabled } },
  ];
  return (
    <div className="otv-sc-card">
      {channels.map(channel => (
        <div key={channel.id} className="otv-sc-row">
          <div className="otv-sc-row-info">
            <div className="otv-sc-row-label">{channel.label}</div>
            <div className="otv-sc-row-desc" id={channel.id + '-hint'}>
              {locked ? t.telemetry.locked : channel.hint}
            </div>
          </div>
          <Button
            type="button"
            variant="plain"
            role="switch"
            aria-checked={!channel.disabled && channel.checked}
            aria-label={channel.label}
            aria-describedby={channel.id + '-hint'}
            disabled={channel.disabled || savingConsent}
            data-testid={channel.id}
            className="otv-sc-switch"
            onClick={async () => {
              setSavingConsent(true);
              try {
                await updateUserSettings(channel.patch);
              } finally {
                setSavingConsent(false);
              }
            }}
          >
            <span className="otv-sc-switch-thumb" />
          </Button>
        </div>
      ))}
    </div>
  );
}
