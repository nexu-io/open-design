import { useEffect, useState } from 'react';

export function formatElapsedDuration(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1) return '<1ms';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function formatWorkingDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '1s';
  const totalSecs = Math.max(1, Math.floor(ms / 1000));
  if (totalSecs < 60) return `${totalSecs}s`;
  const mins = Math.floor(totalSecs / 60);
  const remSecs = totalSecs % 60;
  return `${mins}m ${remSecs}s`;
}

export function useLiveElapsedMs(startedAt: number | undefined, active: boolean, intervalMs = 500): number {
  const [elapsedMs, setElapsedMs] = useState(() =>
    active && typeof startedAt === 'number' ? Math.max(0, Date.now() - startedAt) : 0,
  );
  useEffect(() => {
    if (!active || typeof startedAt !== 'number') {
      setElapsedMs(0);
      return;
    }
    const tick = () => setElapsedMs(Math.max(0, Date.now() - startedAt));
    tick();
    const timer = window.setInterval(tick, intervalMs);
    return () => window.clearInterval(timer);
  }, [active, startedAt, intervalMs]);
  return elapsedMs;
}
