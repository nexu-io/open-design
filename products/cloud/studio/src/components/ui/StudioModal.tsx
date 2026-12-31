import { Dialog } from '@base-ui/react/dialog';
import { Button } from 'open-design-ui/button';
import { Modal, type ModalProps } from 'open-design-ui/modal';
import type { ReactElement, ReactNode } from 'react';
import { useStudioPortalContainer } from './PortalContainer';

const modalSizes = {
  sm: 'w-[360px]',
  md: 'w-[420px]',
  lg: 'w-[560px]',
} as const;

const fade = 'transition-opacity duration-open data-[ending-style]:duration-close motion-reduce:transition-none data-[starting-style]:opacity-0 data-[ending-style]:opacity-0';

export type StudioModalProps = Pick<
  ModalProps,
  'open' | 'defaultOpen' | 'onOpenChange' | 'onCancel' | 'title' | 'children' | 'footer' | 'size' | 'labels' | 'className'
>;

/**
 * Modal that keeps its portal inside StudioPortalProvider when a product
 * (for example the mounted Game shell) isolates its CSS under its own root.
 * Standalone Studio keeps using the shared open-design-ui Modal unchanged.
 */
export function StudioModal({
  open,
  defaultOpen = false,
  onOpenChange,
  onCancel,
  title,
  children,
  footer,
  size = 'md',
  labels,
  className,
}: StudioModalProps): ReactElement {
  const container = useStudioPortalContainer();
  if (!container) {
    return (
      <Modal
        open={open}
        defaultOpen={defaultOpen}
        onOpenChange={onOpenChange}
        onCancel={onCancel}
        title={title}
        footer={footer}
        size={size}
        labels={labels}
        className={className}
      >
        {children}
      </Modal>
    );
  }
  const isOpen = open ?? defaultOpen;
  const closeLabel = labels?.close ?? '关闭';
  const body: ReactNode = children != null && (
    <Dialog.Description render={<div />} className="m-0 mt-2 text-step-13 leading-[22px]">
      {children}
    </Dialog.Description>
  );
  return (
    <Dialog.Root
      open={isOpen}
      onOpenChange={next => {
        if (!next) onCancel?.();
        onOpenChange?.(next);
      }}
    >
      <span data-slot="modal" data-odui-component="modal" className="contents" />
      <Dialog.Portal container={container}>
        <Dialog.Backdrop
          data-slot="modal-backdrop"
          className={`fixed inset-0 z-50 bg-(--od-dialog-scrim) ${fade}`}
        />
        <Dialog.Popup
          data-slot="modal-panel"
          data-size={size}
          data-odui-component="modal"
          aria-modal="true"
          className={[
            'fixed top-1/2 left-1/2 z-50 -translate-x-1/2 -translate-y-1/2',
            modalSizes[size],
            'max-w-[calc(100%-32px)] max-h-[calc(100dvh-32px)] overflow-y-auto overscroll-contain',
            'rounded-(--r4) bg-raised p-4 font-sans text-text-0 wrap-anywhere shadow-popover outline-none',
            fade,
            className,
          ].filter(Boolean).join(' ')}
        >
          <Dialog.Title className="m-0 pe-8 text-step-16 leading-6 font-medium">{title}</Dialog.Title>
          <Dialog.Close
            aria-label={closeLabel}
            data-preview-state="default"
            render={<Button type="button" variant="ghost" />}
            className="absolute end-3 top-3 size-8 rounded-full p-0 text-text-muted"
          >
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
              <path d="M2.5 2.5l11 11m0-11-11 11" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </Dialog.Close>
          {body}
          {footer !== null && (
            <div data-slot="modal-footer" className="mt-3 flex flex-wrap justify-end gap-2">
              {footer}
            </div>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
