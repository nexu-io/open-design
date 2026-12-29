import { createContext } from 'react';

// Undefined keeps the standalone UI library's default portal destination.
export const PortalContainer = createContext<HTMLElement | undefined>(undefined);
