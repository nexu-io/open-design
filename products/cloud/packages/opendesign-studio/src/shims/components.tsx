import {
  forwardRef,
  useEffect,
  type CSSProperties,
  type FormEventHandler,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { Input as OduiInput, type InputProps as OduiInputProps } from 'open-design-ui/input';
import { workbenchHost } from '../platform/hosted-runtime';

const CONTROL_STYLE: CSSProperties = {
  display: 'block',
  width: '100%',
  boxSizing: 'border-box',
  padding: '9px 12px',
  borderRadius: 10,
  border: '1px solid var(--border, #26282b)',
  background: 'var(--bg-subtle, #18191b)',
  color: 'var(--text, #f5f5f7)',
  fontFamily: 'inherit',
  fontSize: 13,
  lineHeight: 1.45,
};

export type ShimInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'size' | 'prefix' | 'children'>
  & Pick<OduiInputProps, 'size' | 'prefix' | 'suffix' | 'status' | 'inputClassName' | 'onValueChange'>;

export const Input = forwardRef<HTMLInputElement, ShimInputProps>(
  function Input({ className, style, ...props }, ref) {
    return (
      <OduiInput
        ref={ref}
        className={className ? `od-cloud-input ${className}` : 'od-cloud-input'}
        style={style}
        {...props}
      />
    );
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, style, ...props }, ref) {
    return (
      <textarea
        ref={ref}
        className={className ? `od-cloud-textarea ${className}` : 'od-cloud-textarea'}
        style={{ ...CONTROL_STYLE, minHeight: 76, resize: 'vertical', ...style }}
        {...props}
      />
    );
  },
);

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className, style, ...props }, ref) {
    return (
      <select
        ref={ref}
        className={className ? `od-cloud-select ${className}` : 'od-cloud-select'}
        style={{ ...CONTROL_STYLE, ...style }}
        {...props}
      />
    );
  },
);

export interface DialogProps {
  as?: 'div' | 'form';
  role?: 'dialog' | 'alertdialog';
  className?: string;
  ariaLabelledBy?: string;
  ariaDescribedBy?: string;
  inertBackground?: boolean;
  closeOnEscape?: boolean;
  onClose?: () => void;
  onSubmit?: FormEventHandler<HTMLFormElement>;
  children?: ReactNode;
}

export function Dialog({
  as = 'div',
  role = 'dialog',
  className,
  ariaLabelledBy,
  ariaDescribedBy,
  closeOnEscape = true,
  onClose,
  onSubmit,
  children,
}: DialogProps) {
  useEffect(() => {
    if (!closeOnEscape || !onClose) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeOnEscape, onClose]);

  const panelClass = className ? `od-cloud-dialog ${className}` : 'od-cloud-dialog';

  const content =
    as === 'form' ? (
      <form
        role={role}
        aria-modal="true"
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        className={panelClass}
        onSubmit={onSubmit}
        onClick={event => event.stopPropagation()}
      >
        {children}
      </form>
    ) : (
      <div
        role={role}
        aria-modal="true"
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        className={panelClass}
        onClick={event => event.stopPropagation()}
      >
        {children}
      </div>
    );

  const dialogTheme = workbenchHost()?.theme ?? 'dark';
  const backdrop = (
    <div
      data-theme={dialogTheme}
      className="od-cloud-surface od-cloud-dialog-backdrop"
      onClick={() => onClose?.()}
    >
      {content}
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(backdrop, document.body);
  }
  return backdrop;
}

export function DialogTitle({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h2 className={className ? `od-cloud-dialog-title ${className}` : 'od-cloud-dialog-title'} {...props} />;
}

export function DialogDescription({ className, ...props }: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p className={className ? `od-cloud-dialog-desc ${className}` : 'od-cloud-dialog-desc'} {...props} />
  );
}

export function DialogFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={className ? `od-cloud-dialog-footer ${className}` : 'od-cloud-dialog-footer'} {...props} />;
}
