import { useEffect, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { useAppStore } from '../../store/useAppStore';
import type { UpdateReadyState } from '../../host';
import { sendUpdateReadyAction, updateReadyText } from './updateReady';

// A passive card. It never blocks the canvas and Later hides it for a day.
export function UpdateReadyNotice({ update }: { update: UpdateReadyState }) {
  const locale = useAppStore(s => s.locale);
  const t = updateReadyText(locale);
  const { version } = update;
  const [expanded, setExpanded] = useState(false);
  const [restarting, setRestarting] = useState(false);
  useEffect(() => {
    if (update.exhausted) return;
    setRestarting(false);
    // Count an exposure only once the window is actually visible. Each
    // version has a limited number of reminders.
    const report = () => {
      if (document.visibilityState !== 'visible') return false;
      void sendUpdateReadyAction('shown', version);
      return true;
    };
    if (report()) return;
    const onVisible = () => {
      if (report()) document.removeEventListener('visibilitychange', onVisible);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [version, update.exhausted]);
  if (update.exhausted && !expanded) {
    return (
      <Button type="button" size="sm" variant="secondary" className="otv-login-notice otv-update-notice otv-update-badge" data-testid="update-badge"
        aria-label={t.status(version)} title={t.status(version)} onClick={() => setExpanded(true)}>
        <span aria-hidden="true">↑</span> {version}
      </Button>
    );
  }
  return (
    <section className="otv-login-notice otv-update-notice" data-testid="update-ready-notice"
      role="region" aria-label={t.region} aria-live="polite">
      <strong>{t.title(version)}</strong>
      <div>{t.body}</div>
      <div className="otv-login-actions">
        <Button size="sm" variant="ghost" data-testid="update-ready-later"
          onClick={() => {
            setExpanded(false);
            void sendUpdateReadyAction('later', version);
          }}>
          {t.later}
        </Button>
        <Button size="sm" variant="primary" data-testid="update-ready-restart" disabled={restarting}
          onClick={() => {
            // The main process may refuse while jobs run. Re-enable for a retry.
            setRestarting(true);
            void sendUpdateReadyAction('restart', version).finally(() => setTimeout(() => setRestarting(false), 1500));
          }}>
          {t.restart}
        </Button>
      </div>
    </section>
  );
}

export default UpdateReadyNotice;
