// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18n";
import { mountFeedbackLayer } from "../../../web/feedback-layer";
import { ProjectDeleteDialog } from "./ProjectCardPrimitives";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let host: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  document.body.innerHTML = "";
});

function mountDialog(props: Partial<Parameters<typeof ProjectDeleteDialog>[0]> = {}) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const onClose = props.onClose ?? vi.fn();
  const onConfirm = props.onConfirm ?? vi.fn();
  act(() => {
    root!.render(
      <I18nProvider initialLocale="en">
        <ProjectDeleteDialog
          title="Delete project"
          description='Delete "Demo"? This cannot be undone.'
          confirmLabel="Delete"
          onClose={onClose}
          onConfirm={onConfirm}
          {...props}
        />
      </I18nProvider>,
    );
  });
  return { onClose, onConfirm };
}

describe("ProjectDeleteDialog (open-design-ui/modal)", () => {
  it("renders on open-design-ui/modal with localized labels and alert error copy", () => {
    mountDialog({ error: "Network error" });

    const panel = document.body.querySelector<HTMLElement>('[data-slot="modal-panel"]')!;
    expect(panel).not.toBeNull();
    expect(panel.getAttribute("data-odui-component")).toBe("modal");
    expect(panel.getAttribute("role")).toBe("dialog");
    expect(panel.getAttribute("aria-modal")).toBe("true");
    expect(panel.textContent).toContain("Delete project");
    expect(panel.textContent).toContain('Delete "Demo"? This cannot be undone.');
    expect(panel.querySelector('[role="alert"]')?.textContent).toBe("Network error");
    expect(panel.querySelector('button[aria-label="Close"]')).not.toBeNull();
    const footerButtons = Array.from(
      panel.querySelectorAll<HTMLButtonElement>('[data-slot="modal-footer"] button'),
    );
    expect(footerButtons.map((button) => button.textContent?.trim())).toEqual([
      "Cancel",
      "Delete",
    ]);
  });

  it("invokes onConfirm without auto-closing while caller controls async completion", () => {
    const { onClose, onConfirm } = mountDialog();
    const confirmBtn = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('[data-slot="modal-footer"] button'),
    ).find((button) => button.textContent?.trim() === "Delete")!;

    act(() => confirmBtn.click());
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("calls onClose exactly once on Cancel and blocks dismissal while busy", () => {
    const { onClose } = mountDialog({ busy: true });
    const cancelBtn = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('[data-slot="modal-footer"] button'),
    ).find((button) => button.textContent?.trim() === "Cancel")!;
    expect(cancelBtn.disabled).toBe(true);
    act(() => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();

    act(() => root?.unmount());
    root = null;
    host?.remove();

    const idle = mountDialog({ busy: false });
    const idleCancel = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>('[data-slot="modal-footer"] button'),
    ).find((button) => button.textContent?.trim() === "Cancel")!;
    act(() => idleCancel.click());
    expect(idle.onClose).toHaveBeenCalledOnce();
  });

  it("reparents the toast feedback layer into an open open-design-ui/modal so toasts stay interactive", () => {
    const feedback = document.createElement("div");
    document.body.append(feedback);
    const cleanup = mountFeedbackLayer(feedback);
    try {
      mountDialog();
      const panel = document.body.querySelector<HTMLElement>(
        '[data-slot="modal-panel"][data-odui-component="modal"]',
      )!;
      expect(panel).not.toBeNull();
      // Base UI sets data-open on the open popup; re-mounting feedback layer must parent inside it.
      const recheckCleanup = mountFeedbackLayer(feedback);
      try {
        expect(feedback.parentElement).toBe(panel);
        expect(feedback.hasAttribute("aria-hidden")).toBe(false);
        expect(feedback.hasAttribute("data-base-ui-inert")).toBe(false);
      } finally {
        recheckCleanup();
      }
    } finally {
      cleanup();
      feedback.remove();
    }
  });
});
