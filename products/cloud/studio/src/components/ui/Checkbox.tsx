import { Checkbox as OduiCheckbox } from 'open-design-ui/checkbox';
import { useEffect, useRef } from 'react';
import { cn } from './cn';

type Props = {
  'aria-label'?: string;
  checked?: boolean;
  disabled?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  mixed?: boolean;
  className?: string;
};

export function Checkbox({
  mixed,
  checked,
  disabled,
  onCheckedChange,
  className,
  'aria-label': ariaLabel,
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = Boolean(mixed);
    }
  }, [mixed]);

  return (
    <OduiCheckbox
      ref={inputRef}
      role="checkbox"
      aria-label={ariaLabel}
      aria-checked={mixed ? 'mixed' : Boolean(checked)}
      checked={Boolean(checked)}
      disabled={disabled}
      onChange={event => onCheckedChange?.(event.target.checked)}
      className={cn(
        'shrink-0',
        mixed && '[&>span]:border-(--od-brand) [&>span]:bg-(--od-brand) [&>span]:text-(--od-on-brand)',
        className,
      )}
    />
  );
}
