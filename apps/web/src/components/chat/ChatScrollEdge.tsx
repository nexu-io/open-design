import { useEffect, useState, type RefObject } from 'react';
import styles from './ChatScrollEdge.module.css';

/** The transcript softens at its top and bottom edges when content overflows. */
export function ChatScrollEdge({ scrollRef }: { scrollRef: RefObject<HTMLDivElement | null> }) {
  const [active, setActive] = useState(false);
  const [activeBottom, setActiveBottom] = useState(false);

  useEffect(() => {
    const log = scrollRef.current;
    if (!log) return;
    const update = () => {
      setActive(log.scrollTop > 1);
      setActiveBottom(log.scrollHeight - log.clientHeight - log.scrollTop > 2);
    };
    // Include restored/programmatic scroll positions as well as user scrolling.
    const frame = requestAnimationFrame(update);
    log.addEventListener('scroll', update, { passive: true });
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    resizeObserver?.observe(log);
    return () => {
      cancelAnimationFrame(frame);
      log.removeEventListener('scroll', update);
      resizeObserver?.disconnect();
    };
  }, [scrollRef]);

  return (
    <div
      className={styles.edge}
      data-active={active}
      data-active-bottom={activeBottom}
      aria-hidden="true"
    />
  );
}
