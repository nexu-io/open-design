import { createContext } from 'react';
import type { UploadedSeedReference } from './adsStudioSeed';

// The workspace owns the account-scoped draft and the route transition.
export const AdsPhotoHandoff = createContext<((photo: UploadedSeedReference) => void) | null>(null);
