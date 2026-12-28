import { createContext, useContext, type ReactNode } from 'react';

// The host supplies account controls only for an active conversation.
export const SessionActionsContext = createContext<ReactNode>(null);

export const SessionActionsInViewer = createContext(false);

export function SessionActions({ viewer = false }: { viewer?: boolean }) {
  const actions = useContext(SessionActionsContext);
  const inViewer = useContext(SessionActionsInViewer);
  return viewer === inViewer ? actions : null;
}
