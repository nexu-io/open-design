import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { useGameHost } from "../context";

export function WorkingIndicator() {
  return <span className="om-creation-wave" aria-hidden="true"><i /><i /><i /><i /><i /></span>;
}

// The stack belongs to this mount's portal root and leaves with it.
export function getGameToastStack(portalRoot: HTMLElement): HTMLElement {
  const existing = portalRoot.querySelector<HTMLElement>("[data-game-toasts]");
  if (existing) return existing;
  const stack = portalRoot.ownerDocument.createElement("div");
  stack.className = "hf-toast-viewport";
  stack.dataset.gameToasts = "";
  return portalRoot.appendChild(stack);
}

export function StudioToastLayer({ children }: { children: ReactNode }) {
  const { root, portalRoot } = useGameHost();
  // A native modal makes sibling portals inert, regardless of their z-index.
  const dialog = root.querySelector<HTMLElement>("dialog.om-epm-dialog[open]");
  return createPortal(children, getGameToastStack(dialog ?? portalRoot));
}
