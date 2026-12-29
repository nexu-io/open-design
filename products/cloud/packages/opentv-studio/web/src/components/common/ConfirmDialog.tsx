import { ConfirmDialogStyles } from './ConfirmDialogStyles';
import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Alert } from 'open-design-ui/alert';
import { Button, type ButtonVariant } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: ReactNode;
  details?: ReactNode;
  error?: string | null;
  confirmLabel: string;
  loadingLabel?: string;
  cancelLabel: string;
  closeLabel: string;
  confirmVariant?: ButtonVariant;
  loading?: boolean;
  disablePointerDismissal?: boolean;
  testId?: string;
  popupAttrs?: Record<string, string | undefined>;
  finalFocusRef?: RefObject<HTMLElement | null>;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  details,
  error,
  confirmLabel,
  loadingLabel,
  cancelLabel,
  closeLabel,
  confirmVariant = 'danger',
  loading = false,
  disablePointerDismissal = false,
  testId = 'confirm-dialog',
  popupAttrs,
  finalFocusRef,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const outsideDismissBlockedRef = useRef(false);
  const finalFocusTargetRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  finalFocusTargetRef.current = finalFocusRef?.current ?? null;

  // Restore caller-specified focus both when `open` flips false and when the
  // dialog unmounts directly after an imperative confirmation resolves.
  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      return;
    }
    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      const target = finalFocusTargetRef.current;
      if (target) window.requestAnimationFrame(() => target.focus());
    }
  }, [open]);

  useEffect(() => () => {
    if (!wasOpenRef.current) return;
    wasOpenRef.current = false;
    const target = finalFocusTargetRef.current;
    if (target) window.requestAnimationFrame(() => target.focus());
  }, []);

  // Ensure the safe Cancel button reliably receives focus even when opened from
  // a closing Popover whose own focus-return runs on the same frame.
  useEffect(() => {
    if (!open) return;
    let frame2 = 0;
    const frame1 = window.requestAnimationFrame(() => {
      if (popupRef.current && !popupRef.current.contains(document.activeElement)) {
        cancelBtnRef.current?.focus();
      }
      frame2 = window.requestAnimationFrame(() => {
        if (popupRef.current && !popupRef.current.contains(document.activeElement)) {
          cancelBtnRef.current?.focus();
        }
      });
    });
    return () => {
      window.cancelAnimationFrame(frame1);
      if (frame2) window.cancelAnimationFrame(frame2);
    };
  }, [open]);

  // Honor disablePointerDismissal while keeping Escape and explicit buttons working.
  // Base UI Dialog with a Backdrop dismisses on intentional `click`, so intercept
  // all pointer/mouse/click/touch events on the backdrop in window capture phase
  // before Base UI's document listener runs.
  useEffect(() => {
    if (!open || (!loading && !disablePointerDismissal)) return;
    let resetTimer = 0;
    const blockBackdropDismiss = (e: Event) => {
      const target = e.target;
      if (target instanceof Element && target.matches('[data-slot="modal-backdrop"]')) {
        outsideDismissBlockedRef.current = true;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        window.clearTimeout(resetTimer);
        resetTimer = window.setTimeout(() => {
          outsideDismissBlockedRef.current = false;
        }, 0);
      }
    };
    const events = ['pointerdown', 'mousedown', 'click', 'touchend'] as const;
    for (const evt of events) {
      window.addEventListener(evt, blockBackdropDismiss, true);
    }
    return () => {
      window.clearTimeout(resetTimer);
      outsideDismissBlockedRef.current = false;
      for (const evt of events) {
        window.removeEventListener(evt, blockBackdropDismiss, true);
      }
    };
  }, [open, loading, disablePointerDismissal]);

  // Guard against dismissing or mutating the canvas behind the modal when
  // disabling the focused control moves focus back to document.body.
  useEffect(() => {
    if (!open || !loading) return;
    const guard = (e: KeyboardEvent) => {
      // A pending action can open a second confirmation (e.g. discard a failed save).
      const dialog = e.target instanceof Element && e.target.closest('[role="alertdialog"]');
      if (dialog && dialog !== popupRef.current) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const target = e.target as Node | null;
      if (!popupRef.current || !target || !popupRef.current.contains(target)) {
        if (e.key !== 'Tab') {
          e.preventDefault();
          e.stopPropagation();
        }
      }
    };
    window.addEventListener('keydown', guard, true);
    return () => window.removeEventListener('keydown', guard, true);
  }, [open, loading]);

  function handlePopupKey(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape' && !loading) return;
    if (e.key === 'Escape') e.preventDefault();
    // Keep canvas shortcuts behind the modal, including during the portal's first frame.
    e.stopPropagation();
  }

  return (
    <>
      <ConfirmDialogStyles />
      <Modal
        open={open}
        size="sm"
        title={title}
        confirmLoading={loading}
        labels={{ close: closeLabel, cancel: cancelLabel, confirm: confirmLabel }}
        footer={null}
        className="otv-confirm-dialog"
        onOpenChange={(nextOpen) => {
          if (!nextOpen && !loading && !outsideDismissBlockedRef.current) {
            onCancel();
          }
        }}
      >
        <div
          ref={popupRef}
          onKeyDown={handlePopupKey}
          className="otv-confirm-content"
          role="alertdialog"
          aria-label={title}
          data-testid={testId}
          {...popupAttrs}
        >
          <div className="otv-confirm-body">
            {details}
            <p className="otv-confirm-description">
              {description}
            </p>
            {error && (
              <Alert
                variant="error"
                className="otv-confirm-error"
                description={error}
                data-testid={`${testId}-error`}
              />
            )}
          </div>

          <div className="otv-confirm-footer">
            <Button
              ref={cancelBtnRef}
              type="button"
              variant="secondary"
              size="sm"
              disabled={loading}
              onClick={onCancel}
              data-testid={`${testId}-cancel`}
            >
              {cancelLabel}
            </Button>
            <Button
              type="button"
              variant={confirmVariant}
              size="sm"
              loading={loading}
              disabled={loading}
              onClick={onConfirm}
              data-testid={`${testId}-confirm`}
            >
              {loading && loadingLabel ? loadingLabel : confirmLabel}
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}
