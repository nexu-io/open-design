// @vitest-environment happy-dom

import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanupMounted, mountHost } from './mountHost.testHelpers';
import { StudioPortalProvider } from './PortalContainer';
import { StudioModal } from './StudioModal';

afterEach(cleanupMounted);

it('portals into StudioPortalProvider and supports uncontrolled defaultOpen dismissal', async () => {
  const portalRoot = document.createElement('div');
  document.body.append(portalRoot);
  const onCancel = vi.fn();
  const onOpenChange = vi.fn();

  try {
    mountHost(
      <StudioPortalProvider value={portalRoot}>
        <StudioModal
          defaultOpen
          title="Embedded modal"
          labels={{ close: 'Close embedded modal' }}
          onCancel={onCancel}
          onOpenChange={onOpenChange}
          footer={null}
        >
          <p>Portal body</p>
        </StudioModal>
      </StudioPortalProvider>,
    );

    const panel = portalRoot.querySelector<HTMLElement>('[data-slot="modal-panel"]');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain('Portal body');

    const closeButton = portalRoot.querySelector<HTMLButtonElement>('button[aria-label="Close embedded modal"]');
    expect(closeButton).not.toBeNull();
    act(() => closeButton!.click());
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 0));
    });

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(portalRoot.querySelector('[data-slot="modal-panel"]')).toBeNull();
  } finally {
    portalRoot.remove();
  }
});
