import { createContext, useContext } from "react";
import type { BoundGameHost } from "./types";

const GameHostContext = createContext<BoundGameHost | null>(null);
export const GameHostProvider = GameHostContext.Provider;

export function useGameHost(): BoundGameHost {
  const host = useContext(GameHostContext);
  if (!host || host.signal.aborted) throw new Error("Game host is not mounted");
  return host;
}
