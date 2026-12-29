import { createContext } from "react";

// The read-only web view does not receive the conversation's notify prop.
export const EditorFeedback = createContext<(() => void) | null>(null);
