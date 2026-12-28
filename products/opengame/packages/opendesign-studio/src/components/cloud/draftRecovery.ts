import { createContext } from 'react';

// Only the mounted editor owns the draft. A host replacing the viewer can ask
// for the unsaved text, never for a project, an access token or an editor.
export type ReadRevokedDraft = () => Promise<string | null>;
export const DraftRecoveryContext = createContext<((read: ReadRevokedDraft) => () => void) | null>(null);
