import { createContext, useContext, type ReactNode } from 'react';

/**
 * Lets a wrapper (the remix trial) put its own game picture into the feed stage while the feed keeps
 * its side rail (next game, like, remix, 1-click reskin toggle, share, more). `stage` null means the
 * feed plays its own frames; `railTarget` moves the rail somewhere else in the page; `reskin` adds a
 * toggle button directly below Remix to open/close the 1-click reskin panel.
 */
export interface GameStageOverride {
  stage: ReactNode | null;
  /** Where the side rail goes instead of its usual spot inside the stage; null keeps it in place. */
  railTarget?: HTMLElement | null;
  /** Toggle button rendered directly below Remix in the side rail for templates with quick reskin. */
  reskin?: {
    open: boolean;
    onToggle: () => void;
  };
}

export const GameStageOverrideContext = createContext<GameStageOverride | null>(null);

export const useGameStageOverride = () => useContext(GameStageOverrideContext);
