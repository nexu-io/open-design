import { createContext, useCallback, useContext, useState, type MouseEvent, type ReactNode, type RefObject } from "react";
import type { PanelId } from "./panelRegistry";

interface PreviewExpansion {
  maximized: boolean;
  triggerRef: RefObject<HTMLButtonElement | null>;
  toggle: (event: MouseEvent<HTMLElement>) => void;
}

type HeaderSlots = Partial<Record<PanelId, { node: HTMLElement; expansion?: PreviewExpansion }>>;
const HeaderContext = createContext<{
  slots: HeaderSlots;
  register: (id: PanelId, node: HTMLElement | null, expansion?: PreviewExpansion) => void;
} | null>(null);

/** Portals keep panel-owned controls and state together across Dockview's separate roots. */
export function DockHeaderSlotsProvider({ children }: { children: ReactNode }) {
  const [slots, setSlots] = useState<HeaderSlots>({});
  const register = useCallback((id: PanelId, node: HTMLElement | null, expansion?: PreviewExpansion) => {
    setSlots((previous) => {
      if (previous[id]?.node === (node ?? undefined) && previous[id]?.expansion === expansion) return previous;
      const next = { ...previous };
      if (node) next[id] = { node, expansion };
      else delete next[id];
      return next;
    });
  }, []);
  return <HeaderContext.Provider value={{ slots, register }}>{children}</HeaderContext.Provider>;
}

export function DockHeaderSlot({ id, expansion }: { id: PanelId; expansion?: PreviewExpansion }) {
  const register = useContext(HeaderContext)?.register;
  const ref = useCallback((node: HTMLDivElement | null) => register?.(id, node, expansion), [id, register, expansion]);
  return <div ref={ref} data-panel-header-controls={id} className="flex items-center h-full" />;
}

export function useDockHeaderSlot(id: PanelId) {
  return useContext(HeaderContext)?.slots[id]?.node ?? null;
}

export function usePreviewExpansion() {
  return useContext(HeaderContext)?.slots.preview?.expansion;
}
