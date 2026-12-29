import { useEffect } from 'react';
import { guardLaneDraft } from '../utils/motionLane';
export { useUnsentContent } from '../motion/unsentContent';

export const modelCatalogAvailable = true;

export function useGameDraftGuard(hasUnsavedInput: boolean): void {
  useEffect(() => hasUnsavedInput ? guardLaneDraft() : undefined, [hasUnsavedInput]);
}

// Standalone Studio owns its session and billing UI. The mounted Game product
// replaces these hooks with live snapshots from the shell.
export function useGameSessionRetry(): { pending: boolean; retry: () => void } | null {
  return null;
}

export function useGameDraftReady(): boolean {
  return false;
}

export function useGameBillingAvailable(): boolean {
  return true;
}
