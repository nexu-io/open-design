import {
  forwardRef,
  useCallback,
  useRef,
  type CSSProperties,
  type FormEventHandler,
  type HTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { Input as OduiInput, type InputProps as OduiInputProps } from 'open-design-ui/input';
import { Modal } from 'open-design-ui/modal';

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
  const panelClass = className ? `od-cloud-dialog ${className}` : 'od-cloud-dialog';
  const modalPanelRef = useRef<HTMLElement | null>(null);
  const originalLabelledByRef = useRef<string | null>(null);
  const originalDescribedByRef = useRef<string | null>(null);

  const syncModalSemantics = useCallback(
    (node: HTMLElement | null) => {
      if (node) {
        const panel = node.closest<HTMLElement>('[data-slot="modal-panel"]');
        modalPanelRef.current = panel;
        if (panel) {
          if (originalLabelledByRef.current === null) {
            originalLabelledByRef.current = panel.getAttribute('aria-labelledby');
          }
          if (originalDescribedByRef.current === null) {
            originalDescribedByRef.current = panel.getAttribute('aria-describedby');
          }
          panel.setAttribute('role', role);
          if (ariaLabelledBy) panel.setAttribute('aria-labelledby', ariaLabelledBy);
          else if (originalLabelledByRef.current) panel.setAttribute('aria-labelledby', originalLabelledByRef.current);
          if (ariaDescribedBy) panel.setAttribute('aria-describedby', ariaDescribedBy);
          else if (originalDescribedByRef.current) panel.setAttribute('aria-describedby', originalDescribedByRef.current);
        }
      } else if (modalPanelRef.current) {
        modalPanelRef.current.setAttribute('role', 'dialog');
        if (originalLabelledByRef.current) {
          modalPanelRef.current.setAttribute('aria-labelledby', originalLabelledByRef.current);
        }
        if (originalDescribedByRef.current) {
          modalPanelRef.current.setAttribute('aria-describedby', originalDescribedByRef.current);
        }
        modalPanelRef.current = null;
        originalLabelledByRef.current = null;
        originalDescribedByRef.current = null;
      }
    },
    [role, ariaLabelledBy, ariaDescribedBy],
  );

  const content =
    as === 'form' ? (
      <form
        ref={syncModalSemantics}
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
        ref={syncModalSemantics}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        className={panelClass}
        onClick={event => event.stopPropagation()}
      >
        {children}
      </div>
    );

  return (
    <Modal
      open
      title={role === 'alertdialog' ? 'Alert' : 'Dialog'}
      footer={null}
      className="od-cloud-modal od-cloud-modal-shell"
      onOpenChange={next => {
        if (!next && closeOnEscape) onClose?.();
      }}
    >
      {content}
    </Modal>
  );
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
