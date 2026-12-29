import { createContext, useContext } from "react";

// Without a provider Base UI keeps its normal document portal. Explicit
// containers, inline surfaces and native dialogs still take precedence.
const PortalContainerContext = createContext<HTMLElement | undefined>(undefined);
export const StudioPortalProvider = PortalContainerContext.Provider;

export function useStudioPortalContainer() {
  return useContext(PortalContainerContext);
}
