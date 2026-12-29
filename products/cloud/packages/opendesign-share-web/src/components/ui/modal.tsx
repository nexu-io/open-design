import * as React from 'react';
import { Modal as OduiModal } from 'open-design-ui/modal';

export interface ModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
  closeLabel?: string;
}

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  className,
  closeLabel = 'Close',
}: ModalProps) {
  React.useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>(
        '[data-odui-component="modal"] [data-modal-autofocus]',
      );
      target?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  return (
    <OduiModal
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      footer={footer ?? null}
      labels={{ close: closeLabel }}
      className={className}
    >
      {description ? (
        <p className="mt-1.5 text-sm text-text-2">{description}</p>
      ) : null}
      <div className="mt-4">{children}</div>
    </OduiModal>
  );
}
