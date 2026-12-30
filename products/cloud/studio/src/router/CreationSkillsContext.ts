import { createContext, type ReactNode } from 'react';

// Keep the library in the creation slot without importing composer code into the shell.
export type CreationLibrary = {
  trigger: HTMLElement;
  render: (close: () => void, setDetailOpen: (open: boolean) => void) => ReactNode;
};
export const CreationSkillsContext = createContext<((library: CreationLibrary) => void | (() => void)) | null>(null);
