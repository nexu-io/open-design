import { useEffect, useState } from 'react';
import { gameFetch } from '../gameHostBoundary/api';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { useIsKnownCloudGuest } from '../utils/cloudRuntime';
import type { MechanicAvailability, MechanicMetadata, MechanicParams, MechanicReport } from '../../../shared/game-mechanic-contract';

const VERIFY_DELAY_MS = 200;

async function readMechanic<T>(url: string, init: RequestInit): Promise<MechanicAvailability<T>> {
  const response = await gameFetch(url, init);
  if (!response.ok) throw new Error('Mechanic request failed');
  return response.json();
}

export function useGameReplayGuard(gameId: string | null, params: MechanicParams) {
  const cloudGuest = useIsKnownCloudGuest();
  const path = gameId && !cloudGuest ? `/motion-api/games/${encodeURIComponent(gameId)}` : null;
  const [loaded, setLoaded] = useState<{ path: string; metadata: MechanicMetadata | null }>();
  const [simulateFor, setSimulateFor] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; report: MechanicReport | null }>();
  const metadata = loaded && loaded.path === path ? loaded.metadata : null;
  const simulated = path !== null && simulateFor === path;
  const body = JSON.stringify({ params, simulateBroken: simulated });
  const key = JSON.stringify([path, body, attempt]);
  const current = result?.key === key ? result : null;

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    void readMechanic<MechanicMetadata>(`${path}/mechanic`, { signal: controller.signal })
      .then(data => {
        if (!controller.signal.aborted) setLoaded({ path, metadata: data.available ? data : null });
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoaded({ path, metadata: null });
      });
    return () => controller.abort();
  }, [path]);

  useEffect(() => {
    if (!path || !metadata) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void readMechanic<MechanicReport>(`${path}/mechanic-verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        signal: controller.signal,
      }).then(data => {
        if (!controller.signal.aborted) setResult({ key, report: data.available ? data : null });
      }).catch(() => {
        if (!controller.signal.aborted) setResult({ key, report: null });
      });
    }, VERIFY_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [path, metadata, body, key]);

  return {
    metadata,
    discovering: Boolean(path && loaded?.path !== path),
    simulated,
    setSimulated: (enabled: boolean) => setSimulateFor(enabled ? path : null),
    report: current?.report ?? null,
    failedRequest: current?.report === null,
    retry: () => setAttempt(value => value + 1),
    blocked: Boolean(metadata && !current?.report?.ok),
  };
}

export function GameReplayGuard({ guard, onRestore }: {
  guard: ReturnType<typeof useGameReplayGuard>;
  onRestore: (params: MechanicParams) => void;
}) {
  const { t, locale } = useI18n();
  const { metadata, report, failedRequest, retry, simulated, setSimulated } = guard;
  if (!metadata) return null;
  const zh = locale.startsWith('zh');
  const failed = report?.checks.filter(check => !check.pass) ?? [];
  return (
    <section className="om-remix-replay" data-testid="remix-replay-guard" aria-label={t('Replay Guard')}>
      <strong>{t('Replay Guard')}</strong>
      {report?.ok ? (
        <>
          <p className="om-remix-replay-status" data-tone="success" role="status">
            {t('Gameplay checks passed · {passed}/{total}', { passed: report.passed, total: report.total })}
          </p>
          <details className="om-remix-replay-details">
            <summary>{t('See replay checks')}</summary>
            <ul>
              {report.checks.map(check => (
                <li key={check.id}>
                  <span aria-hidden="true">✓ </span>{zh ? check.labelZh : check.label}
                  <small>{t('Expected {expected} · Got {actual}', { expected: check.expected, actual: check.actual })}</small>
                </li>
              ))}
            </ul>
          </details>
        </>
      ) : report ? (
        <div role="alert">
          <p className="om-remix-replay-status" data-tone="error">{t('Gameplay check failed')}</p>
          <ul>
            {failed.map(check => (
              <li key={check.id}>
                {zh ? check.labelZh : check.label}
                <small>{zh ? check.detailZh : check.detail}</small>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="om-remix-hint" role="status">
          {failedRequest ? t('Could not verify gameplay.') : t('Checking gameplay…')}
        </p>
      )}
      <div className="om-remix-replay-actions">
        {report && !report.ok && (
          <Button type="button" variant="plain" className="om-remix-replay-restore" onClick={() => {
            setSimulated(false);
            onRestore(report.safeDefaults);
          }}>{t('Restore safe defaults')}</Button>
        )}
        {failedRequest && <Button type="button" variant="plain" className="om-remix-link" onClick={retry}>{t('Retry')}</Button>}
        <Button type="button" variant="plain" className="om-remix-link" aria-pressed={simulated} onClick={() => setSimulated(!simulated)}>
          {t('Simulate broken rule')}
        </Button>
      </div>
    </section>
  );
}
