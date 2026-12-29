import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import styles from './CloudEditor.module.css';

/**
 * Portal-based 150ms hover/focus tooltip for Cloud Design Editor toolbar controls.
 * Renders into `document.body` with `position: fixed` so it is never clipped by
 * `overflow: hidden` headers and never shifts flex toolbar items on hover.
 */
export function CloudTooltip({
  label,
  delay = 150,
  children,
}: {
  label?: string;
  delay?: number;
  children: ReactNode;
}) {
  const [coords, setCoords] = useState<{ left: number; top: number; placement: 'bottom' | 'top' } | null>(null);
  const anchorRef = useRef<HTMLSpanElement>(null);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const hide = useCallback(() => {
    clearTimer();
    setCoords(null);
  }, [clearTimer]);

  useEffect(() => {
    if (!coords) return;
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [coords, hide]);

  useEffect(() => clearTimer, [clearTimer]);

  const show = useCallback(() => {
    if (!label) return;
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      const el = anchorRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;
      const centerX = rect.left + rect.width / 2;
      const clampedLeft = Math.max(12, Math.min(window.innerWidth - 12, centerX));
      const fitsBelow = rect.bottom + 36 <= window.innerHeight;
      setCoords({
        left: clampedLeft,
        top: fitsBelow ? rect.bottom + 6 : rect.top - 6,
        placement: fitsBelow ? 'bottom' : 'top',
      });
    }, delay);
  }, [clearTimer, delay, label]);

  if (!label) return <>{children}</>;

  return (
    <span
      ref={anchorRef}
      className={styles.tooltipWrap}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onMouseDown={hide}
    >
      {children}
      {coords && typeof document !== 'undefined' && createPortal(
        <span
          role="tooltip"
          className={styles.tooltipBubble}
          data-placement={coords.placement}
          style={{ left: coords.left, top: coords.top }}
        >
          {label}
        </span>,
        document.body,
      )}
    </span>
  );
}
