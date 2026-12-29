import { act, createElement, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from '../../web/src/components/common/ConfirmDialog';
import { HomeCampaignDialog } from '../../web/src/components/chrome/HomeCampaignDialog';
import { ExportIssuesDialog } from '../../web/src/components/interactive/InteractiveShareModal';
import { ScriptImportDialog } from '../../web/src/components/interactive/ScriptImportDialog';
import { ModalDialog, ModalTitle } from '../../web/src/components/modals/ModalDialog';
import { initializeStore } from '../../web/src/store/useAppStore';

let container: HTMLElement;
let root: Root;
let app: ReturnType<typeof initializeStore>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  app = initializeStore({ get: () => null, set() {} });
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  app.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('OpenTV Studio open-design-ui/modal migration', () => {
  it('ModalDialog renders via open-design-ui/modal, syncs ModalTitle, enforces busy lock, and handles settings shortcut', () => {
    const onDismiss = vi.fn();
    const onSettingsShortcut = vi.fn();

    act(() => {
      root.render(
        createElement(
          ModalDialog,
          {
            onDismiss,
            onSettingsShortcut,
            testId: 'sample-modal',
            busy: true,
          },
          createElement(ModalTitle, { className: 'otv-modal-title' }, 'Sample Settings'),
          createElement('button', { type: 'button', 'data-testid': 'inner-btn' }, 'Action'),
        ),
      );
    });

    const panel = document.querySelector('[data-slot="modal-panel"][data-odui-component="modal"]');
    expect(panel).not.toBeNull();
    expect(document.querySelector('[data-testid="sample-modal"]')).not.toBeNull();
    // ModalTitle text is mirrored into open-design-ui/modal's Dialog.Title for aria-labelledby.
    const modalHeading = panel?.querySelector(':scope > h2');
    expect(modalHeading?.textContent).toBe('Sample Settings');

    // Busy lock prevents Escape dismissal and suppresses Ctrl+, shortcut.
    act(() => {
      panel!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onDismiss).not.toHaveBeenCalled();

    const innerBtn = document.querySelector<HTMLButtonElement>('[data-testid="inner-btn"]')!;
    act(() => {
      innerBtn.dispatchEvent(new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true }));
    });
    expect(onSettingsShortcut).not.toHaveBeenCalled();

    // Once not busy, Ctrl+, triggers shortcut and Escape dismisses.
    act(() => {
      root.render(
        createElement(
          ModalDialog,
          {
            onDismiss,
            onSettingsShortcut,
            testId: 'sample-modal',
            busy: false,
          },
          createElement(ModalTitle, { className: 'otv-modal-title' }, 'Sample Settings'),
          createElement('button', { type: 'button', 'data-testid': 'inner-btn' }, 'Action'),
        ),
      );
    });

    act(() => {
      document.querySelector<HTMLButtonElement>('[data-testid="inner-btn"]')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: ',', ctrlKey: true, bubbles: true }),
      );
    });
    expect(onSettingsShortcut).toHaveBeenCalledTimes(1);

    act(() => {
      panel!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('ConfirmDialog renders alertdialog on open-design-ui/modal, locks while loading, and honors disablePointerDismissal', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const triggerRef = createRef<HTMLButtonElement>();
    const trigger = document.createElement('button');
    document.body.append(trigger);
    triggerRef.current = trigger;

    act(() => {
      root.render(
        createElement(ConfirmDialog, {
          open: true,
          title: 'Delete canvas?',
          description: 'This removes the canvas.',
          confirmLabel: 'Delete',
          loadingLabel: 'Deleting...',
          cancelLabel: 'Cancel',
          closeLabel: 'Close',
          disablePointerDismissal: true,
          testId: 'delete-canvas-confirm',
          popupAttrs: { 'data-canvas-id': 'canvas-1' },
          finalFocusRef: triggerRef,
          onConfirm,
          onCancel,
        }),
      );
    });

    expect(document.querySelector('[data-slot="modal-panel"][data-odui-component="modal"]')).not.toBeNull();
    const alertDialog = document.querySelector('[data-testid="delete-canvas-confirm"]');
    expect(alertDialog?.getAttribute('role')).toBe('alertdialog');
    expect(alertDialog?.getAttribute('data-canvas-id')).toBe('canvas-1');

    // Backdrop press AND subsequent click (after a macrotask) are both blocked when disablePointerDismissal is enabled.
    const backdrop = document.querySelector('[data-slot="modal-backdrop"]');
    expect(backdrop).not.toBeNull();
    act(() => {
      backdrop!.dispatchEvent(new Event('pointerdown', { bubbles: true, cancelable: true }));
      backdrop!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    });
    await new Promise(resolve => window.setTimeout(resolve, 0));
    act(() => {
      backdrop!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    expect(onCancel).not.toHaveBeenCalled();

    // Loading state shows loadingLabel and blocks Escape dismissal.
    act(() => {
      root.render(
        createElement(ConfirmDialog, {
          open: true,
          title: 'Delete canvas?',
          description: 'This removes the canvas.',
          confirmLabel: 'Delete',
          loadingLabel: 'Deleting...',
          cancelLabel: 'Cancel',
          closeLabel: 'Close',
          loading: true,
          testId: 'delete-canvas-confirm',
          onConfirm,
          onCancel,
        }),
      );
    });
    expect(document.querySelector('[data-testid="delete-canvas-confirm-confirm"]')?.textContent).toBe('Deleting...');
    const panel = document.querySelector('[data-slot="modal-panel"][data-odui-component="modal"]')!;
    act(() => {
      panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onCancel).not.toHaveBeenCalled();

    // Non-loading Escape and Confirm button both work.
    act(() => {
      root.render(
        createElement(ConfirmDialog, {
          open: true,
          title: 'Delete canvas?',
          description: 'This removes the canvas.',
          confirmLabel: 'Delete',
          cancelLabel: 'Cancel',
          closeLabel: 'Close',
          testId: 'delete-canvas-confirm',
          onConfirm,
          onCancel,
        }),
      );
    });
    act(() => {
      document.querySelector<HTMLButtonElement>('[data-testid="delete-canvas-confirm-confirm"]')!.click();
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);

    act(() => {
      panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onCancel).toHaveBeenCalledTimes(1);

    trigger.remove();
  });

  it('ExportIssuesDialog renders on open-design-ui/modal without native <dialog> and toggles retry', () => {
    const onFocus = vi.fn();
    const onRetry = vi.fn();
    const onClose = vi.fn();

    act(() => {
      root.render(
        createElement(ExportIssuesDialog, {
          zh: false,
          report: {
            publishable: false,
            budgetExceeded: false,
            estimatedSizeBytes: 0,
            issues: [
              {
                id: 'issue-1',
                code: 'unconfirmed_placeholder',
                severity: 'error',
                nodeId: 'node-1',
                message: 'Missing clip media',
                fixHint: 'Generate or upload media for this node.',
              },
            ],
          },
          onFocus,
          onRetry,
          onClose,
        }),
      );
    });

    expect(document.querySelector('dialog')).toBeNull();
    expect(document.querySelector('[data-slot="modal-panel"][data-odui-component="modal"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="interactive-export-blocked"]')).not.toBeNull();

    const checkbox = document.querySelector<HTMLInputElement>('[data-testid="interactive-allow-placeholders"]')!;
    expect(checkbox.checked).toBe(false);
    act(() => {
      checkbox.click();
    });
    expect(checkbox.checked).toBe(true);

    act(() => {
      document.querySelector('[data-slot="modal-panel"]')!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('ScriptImportDialog renders via open-design-ui/modal and locks dismissal while busy', () => {
    const onClose = vi.fn();
    const onImport = vi.fn();

    act(() => {
      root.render(
        createElement(ScriptImportDialog, {
          zh: false,
          busy: true,
          onClose,
          onImport,
        }),
      );
    });

    const panel = document.querySelector('[data-slot="modal-panel"][data-odui-component="modal"]');
    expect(panel).not.toBeNull();
    expect(document.querySelector('[data-testid="interactive-script-text"]')).not.toBeNull();

    act(() => {
      panel!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      root.render(
        createElement(ScriptImportDialog, {
          zh: false,
          busy: false,
          onClose,
          onImport,
        }),
      );
    });
    act(() => {
      panel!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('HomeCampaignDialog renders campaign card via open-design-ui/modal and wires CTA and dismiss', () => {
    const onClose = vi.fn();
    const onPricing = vi.fn();

    act(() => {
      root.render(
        createElement(HomeCampaignDialog, {
          locale: 'en-US',
          item: {
            id: 'seedance-26-launch-modal-tv',
            label: 'Launch offer',
            cta: 'View plans',
            lines: ['Save on generation credits'],
            card: {
              title: 'New Model',
              heading: 'Launch Offer',
              details: [{ value: 'Generate faster with credits', strong: true }],
            },
            tracking: { campaign_id: 'test' },
          },
          onClose,
          onPricing,
        }),
      );
    });

    expect(document.querySelector('[data-slot="modal-panel"][data-odui-component="modal"]')).not.toBeNull();
    const card = document.querySelector('[data-testid="home-campaign"]');
    expect(card?.getAttribute('data-media')).toBe('true');

    act(() => {
      document.querySelector<HTMLButtonElement>('.otv-campaign-cta')!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onPricing).toHaveBeenCalledTimes(1);
  });

  it('ModalDialog supports data-testid fallback prop for callers passing data-testid directly', () => {
    act(() => {
      root.render(
        createElement(
          ModalDialog,
          {
            onDismiss: vi.fn(),
            'data-testid': 'rename-project-modal',
          },
          createElement(ModalTitle, { className: 'otv-modal-title' }, 'Rename Project'),
        ),
      );
    });

    expect(document.querySelector('[data-testid="rename-project-modal"]')).not.toBeNull();
    const panel = document.querySelector('[data-slot="modal-panel"][data-odui-component="modal"]');
    expect(panel?.querySelector(':scope > h2')?.textContent).toBe('Rename Project');
  });
});
