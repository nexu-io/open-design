import { cn } from './cn';

// Keep source catalog values intact. "Top" has no ranking data behind it.
const labels = {
  New: 'NEW',
  Hot: 'HOT',
  Popular: 'HOT',
  Beta: 'BETA',
  Soon: 'SOON',
  'Coming soon': 'SOON',
  Top: null,
} as const;

type NavBadgeProps = {
  size?: 'xs' | 'sm';
  className?: string;
  testId?: string;
  sweep?: boolean;
} & (
  | { label: keyof typeof labels; children?: never }
  | { label: 'Free'; children: string }
);

export function NavBadge({ label, children, size = 'sm', className, testId, sweep }: NavBadgeProps) {
  const text = label === 'Free' ? children : labels[label];

  if (!text) return null;
  return (
    <span
      data-entrance={sweep ? 'sweep' : undefined}
      className={cn('om-nav-badge', className)}
      data-nav-badge={label === 'Free' ? 'FREE' : text}
      data-size={size}
      data-testid={testId}
      lang={label === 'Free' ? undefined : 'en'}
    >
      {text}
    </span>
  );
}
