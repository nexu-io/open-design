import { Button } from 'open-design-ui/button';
import { useCallback, useEffect, useRef, useState, type HTMLAttributes, type MutableRefObject } from 'react';
import { useI18n } from '../../i18n/I18n';
import './chipRail.css';
import { RiArrowLeftSLine, RiArrowRightSLine } from 'open-design-ui/icons';

type ChipRailProps = HTMLAttributes<HTMLDivElement> & {
  /** Class of the chip row itself; the rail adds the one-line scrolling track behaviour. */
  className: string;
  /** Optional ref to the scrolling row, for callers that already measure it. */
  trackRef?: MutableRefObject<HTMLDivElement | null>;
};

/**
 * One line of boxed filter chips that scrolls sideways, with previous/next arrows at the end of the
 * row while it overflows (store-style category rail). Used by every Game Studio showcase tab.
 */
export function ChipRail({ className, trackRef, children, ...rest }: ChipRailProps) {
  const { t } = useI18n();
  const ownRef = useRef<HTMLDivElement | null>(null);
  const [overflow, setOverflow] = useState({ start: false, end: false });

  const setTrack = useCallback((node: HTMLDivElement | null) => {
    ownRef.current = node;
    if (trackRef) trackRef.current = node;
  }, [trackRef]);

  useEffect(() => {
    const el = ownRef.current;
    if (!el) return;
    const sync = () => {
      const max = el.scrollWidth - el.clientWidth;
      const start = el.scrollLeft > 4;
      const end = max - el.scrollLeft > 4;
      setOverflow(prev => (prev.start === start && prev.end === end ? prev : { start, end }));
    };
    sync();
    el.addEventListener('scroll', sync, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(sync) : null;
    observer?.observe(el);
    for (const child of Array.from(el.children)) observer?.observe(child);
    return () => {
      el.removeEventListener('scroll', sync);
      observer?.disconnect();
    };
  }, [children]);

  const page = (direction: 1 | -1) => {
    const el = ownRef.current;
    if (!el || typeof el.scrollBy !== 'function') return;
    el.scrollBy({ left: direction * Math.max(160, el.clientWidth * 0.7) });
  };

  return (
    <div className="om-chip-rail" data-overflow-start={overflow.start || undefined} data-overflow-end={overflow.end || undefined}>
      {overflow.start && (
        <Button
          variant="plain"
          className="om-chip-rail-arrow"
          data-edge="start"
          aria-label={t('Scroll left')}
          onClick={() => page(-1)}
        >
          <RiArrowLeftSLine size={18} />
        </Button>
      )}
      <div ref={setTrack} className={`${className} om-chip-rail-track`} {...rest}>{children}</div>
      {overflow.end && (
        <Button
          variant="plain"
          className="om-chip-rail-arrow"
          data-edge="end"
          aria-label={t('Scroll right')}
          onClick={() => page(1)}
        >
          <RiArrowRightSLine size={18} />
        </Button>
      )}
    </div>
  );
}
