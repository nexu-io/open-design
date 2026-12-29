import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../../store/useI18n';

export function PillRail({ children }: { children: ReactNode }) {
  const t = useI18n();
  const track = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ left: false, right: false });

  useEffect(() => {
    const el = track.current;
    const row = content.current;
    if (!el || !row) return;
    const update = () => {
      const left = el.scrollLeft > 2;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
      setScroll(prev => prev.left === left && prev.right === right ? prev : { left, right });
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    if (!observer) update();
    observer?.observe(el);
    observer?.observe(row);
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      const canMove = e.deltaY > 0
        ? el.scrollLeft + el.clientWidth < el.scrollWidth - 2
        : el.scrollLeft > 2;
      if (canMove && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        el.scrollBy({ left: e.deltaY, behavior: 'instant' });
      }
    };
    el.addEventListener('scroll', update, { passive: true });
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      observer?.disconnect();
      el.removeEventListener('scroll', update);
      el.removeEventListener('wheel', onWheel);
    };
  }, []);

  return (
    <div
      ref={track}
      className="otv-composer-rail-track"
      role="group"
      aria-label={t.home.examples}
      data-fade-left={scroll.left || undefined}
      data-fade-right={scroll.right || undefined}
    >
      <div ref={content} className="otv-composer-rail-items">
        {children}
      </div>
    </div>
  );
}
