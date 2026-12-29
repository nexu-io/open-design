import * as React from 'react';
import {
  Button as OduiButton,
  type ButtonSize as OduiButtonSize,
  type ButtonVariant as OduiButtonVariant,
} from 'open-design-ui/button';
import { cn } from 'open-design-ui/cn';

type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'ghost'
  | 'outline'
  | 'danger'
  | 'dark-pill'
  | 'text-link';
type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

const customVariantClasses: Record<'dark-pill' | 'text-link', string> = {
  'dark-pill':
    'inline-flex shrink-0 cursor-pointer items-center justify-center whitespace-nowrap font-medium transition disabled:pointer-events-none disabled:opacity-50 bg-(--share-color-pill-bg) text-(--share-color-pill-fg) shadow-none',
  'text-link':
    'inline-flex shrink-0 cursor-pointer items-center justify-center whitespace-nowrap font-medium transition disabled:pointer-events-none disabled:opacity-50 bg-transparent shadow-none hover:bg-transparent',
};

const customSizeClasses: Record<ButtonSize, string> = {
  sm: 'h-8 gap-1.5 rounded-full px-3 text-xs',
  md: 'h-9 gap-2 rounded-full px-4 text-sm',
  lg: 'h-10 gap-2 rounded-full px-4 text-sm',
  icon: 'size-9 rounded-full p-0',
};

function isCustomVariant(variant: ButtonVariant): variant is 'dark-pill' | 'text-link' {
  return variant === 'dark-pill' || variant === 'text-link';
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'md', loading, disabled, children, ...props }, ref) => {
    const oduiVariant: OduiButtonVariant = isCustomVariant(variant) ? 'plain' : variant;
    const oduiSize: OduiButtonSize = size === 'icon' ? 'md' : size;

    return (
      <OduiButton
        ref={ref}
        variant={oduiVariant}
        size={oduiSize}
        loading={loading}
        disabled={disabled}
        data-variant={variant}
        className={cn(
          isCustomVariant(variant)
            ? [customVariantClasses[variant], customSizeClasses[size]]
            : size === 'icon'
              ? 'size-9 p-0'
              : undefined,
          className,
        )}
        {...props}
      >
        {children}
      </OduiButton>
    );
  },
);

Button.displayName = 'Button';
