import type { ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { RemixIcon } from '../../icons/RemixIcons';
import { cn } from './cn';

export interface EmptyStateAction {
  label: ReactNode;
  onClick: () => void;
  icon?: string | ReactNode;
  emphasis?: 'primary' | 'tonal' | 'quiet';
  disabled?: boolean;
  loading?: boolean;
}

export interface EmptyStateProps {
  /** RemixIcon name or custom icon element rendered inside the soft tonal badge. */
  icon?: string | ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** Structured primary/secondary actions rendered as borderless pill buttons. */
  actions?: EmptyStateAction[];
  /** Custom trailing content when structured actions[] does not fit. */
  children?: ReactNode;
  /** Semantic element for the title; defaults to paragraph for inline/panel empty states. */
  titleAs?: 'p' | 'h2' | 'h3';
  size?: 'sm' | 'md';
  tone?: 'neutral' | 'error';
  role?: 'status' | 'alert';
  className?: string;
}

/**
 * Shared Studio empty/error state following OpenDesign's borderless tonal language:
 * soft icon badge, clear title/description hierarchy, and pill actions with zero hard borders.
 */
export function EmptyState({
  icon,
  title,
  description,
  actions,
  children,
  titleAs = 'p',
  size = 'md',
  tone = 'neutral',
  role,
  className,
}: EmptyStateProps) {
  const TitleTag = titleAs;
  const iconSize = size === 'sm' ? 16 : 20;
  const resolvedIcon = typeof icon === 'string'
    ? <RemixIcon name={icon} size={iconSize} />
    : icon;
  const hasFooter = Boolean((actions && actions.length > 0) || children);

  return (
    <div
      className={cn('om-empty om-empty-state', className)}
      data-size={size}
      data-tone={tone}
      role={role ?? (tone === 'error' ? 'alert' : undefined)}
    >
      {resolvedIcon && (
        <span className="om-empty-state-icon" aria-hidden="true">
          {resolvedIcon}
        </span>
      )}
      <TitleTag className="om-empty-state-title">{title}</TitleTag>
      {description && <p className="om-empty-state-desc">{description}</p>}
      {hasFooter && (
        <div className="om-empty-state-actions">
          {actions?.map((action, index) => {
            const emphasis = action.emphasis ?? 'tonal';
            const actionIcon = typeof action.icon === 'string'
              ? <RemixIcon name={action.icon} size={size === 'sm' ? 13 : 14} />
              : action.icon;
            return (
              <Button
                key={index}
                type="button"
                variant={emphasis === 'primary' ? 'primary' : emphasis === 'quiet' ? 'plain' : 'ghost'}
                className="om-empty-state-btn"
                data-emphasis={emphasis}
                data-size={size}
                loading={action.loading}
                disabled={action.disabled}
                onClick={action.onClick}
              >
                {!action.loading && actionIcon}
                {action.label}
              </Button>
            );
          })}
          {children}
        </div>
      )}
    </div>
  );
}
