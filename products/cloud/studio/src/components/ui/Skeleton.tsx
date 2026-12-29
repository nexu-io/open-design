import { SkeletonBlock } from 'open-design-ui/skeleton';
import type { CSSProperties } from 'react';
import { cn } from './cn';
import styles from './Skeleton.module.css';

/**
 * Decorative loading geometry backed by `open-design-ui/skeleton`; the containing
 * region owns its accessible status. Keeps the outer `<span>` wrapper so existing
 * Studio layout selectors (`> span`, `span[aria-hidden="true"]`) and inline hosts
 * preserve identical sizing and geometry without layout shift.
 */
export function Skeleton({ className = '', style, animated = true }: { className?: string; style?: CSSProperties; animated?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn('relative block overflow-hidden rounded-md', className)}
      data-animated={animated || undefined}
      style={style}
    >
      <SkeletonBlock
        animation={animated}
        className={cn('absolute inset-0 size-full rounded-[inherit]', styles.skeleton)}
      />
    </span>
  );
}
