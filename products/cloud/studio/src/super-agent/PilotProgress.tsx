import { useLayoutEffect, useRef, type UIEvent } from 'react';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { formatElapsedDuration } from './timelineDuration';

// The live step and the whole log follow independently. Scrolling back to the
// bottom resumes following, and reopening a running log starts at its latest step.
export function usePilotFollow(active: boolean, content: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!active || !el) {
      follow.current = true;
    } else if (follow.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [active, content]);
  function onScroll({ currentTarget: el }: UIEvent<HTMLDivElement>) {
    follow.current = el.scrollHeight - el.clientHeight - el.scrollTop <= 12;
  }
  return { ref, onScroll: active ? onScroll : undefined };
}

export function PilotSummary({ running, waiting, failed, stopped, finished, duration }: {
  running: boolean;
  waiting: boolean;
  failed: boolean;
  stopped: boolean;
  finished: boolean;
  duration?: number;
}) {
  const { t, formatNumber } = useI18n();
  const active = running && !waiting;
  const title = waiting ? t('Waiting for approval…')
    : active ? t('Executing')
      : failed ? t('Failed')
        : stopped ? t('Stopped')
          : finished ? t('Completed') : t('Process details');
  const icon = active ? 'loader-4-line' : failed ? 'error-warning-line'
    : stopped || waiting ? 'pause-fill' : finished ? 'checkbox-circle-line' : 'time-line';
  const seconds = (active ? Math.floor : Math.round)(Math.max(0, duration ?? 0) / 1000);
  const unit = (value: number, unit: string) => formatNumber(value, { style: 'unit', unit, unitDisplay: 'short' });
  const time = seconds < 60 ? unit(seconds, 'second')
    : [unit(Math.floor(seconds / 60), 'minute'), unit(seconds % 60, 'second')].join(' ');
  return (
    <>
      <span className={active ? 'om-sa-work-summary-spinner' : 'om-sa-pilot-result'} aria-hidden="true">
        <RemixIcon name={icon} size={16} />
      </span>
      <span className="om-sa-work-summary-label">{title}</span>
      {duration !== undefined && (
        <span className="om-sa-work-summary-timer">· {active ? time : t('Worked for {duration}', {
          duration: duration < 1000 ? formatElapsedDuration(duration) : time,
        })}</span>
      )}
    </>
  );
}
