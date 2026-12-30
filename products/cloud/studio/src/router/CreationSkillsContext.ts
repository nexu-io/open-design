import { createContext } from 'react';

// The creation surface owns this library so its draft and navigation stay in place.
export const CreationSkillsContext = createContext<((trigger: HTMLElement) => void) | null>(null);
