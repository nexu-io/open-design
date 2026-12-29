import { useState } from 'react';
import { Button } from 'open-design-ui/button';
import { updateLegacyVoice, type LegacyVoiceService } from '../../api/voice';
import { useI18n } from '../../store/useI18n';

export function LegacyVoiceServices() {
  const t = useI18n().openskydive;
  const [services, setServices] = useState<LegacyVoiceService[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function update(service?: LegacyVoiceService) {
    setBusy(true);
    setError(false);
    try {
      setServices(await updateLegacyVoice(!service ? 'check' : service.enabled ? 'disable' : 'enable', service?.id));
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="otv-sc-card" data-testid="legacy-voice">
      <div className="otv-sc-row">
        <div className="otv-sc-row-info">
          <h2 className="otv-sc-card-title">{t.legacyTitle}</h2>
          <div className="otv-sc-row-desc">{t.legacyHint}</div>
        </div>
        <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void update()}>
          {t.legacyCheck}
        </Button>
      </div>
      {services?.map(s => (
        <div className="otv-sc-row" key={s.id}>
          <div className="otv-sc-row-info">
            <div className="otv-sc-row-label">{s.name}</div>
            <div className="otv-sc-row-desc">{s.url}</div>
            <div className="otv-sc-row-desc" role="status">
              {!s.online ? t.legacyOffline : s.pending ? t.legacyRestart : s.enabled ? t.legacyEnabled : t.legacyConfirm}
            </div>
          </div>
          <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void update(s)}>
            {s.enabled ? t.legacyRemove : t.legacyUse}
          </Button>
        </div>
      ))}
      {(error || services?.length === 0) && (
        <div className="otv-sc-row" role="status">
          <div className="otv-sc-row-desc">{error ? t.legacyError : t.legacyNone}</div>
        </div>
      )}
    </section>
  );
}
