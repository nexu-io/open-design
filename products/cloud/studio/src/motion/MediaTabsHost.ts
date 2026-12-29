import { createContext } from 'react';

/** Workspace media tools share the action row. Standalone pages keep their own tabs. */
export const MediaTabsHost = createContext<HTMLDivElement | null>(null);
