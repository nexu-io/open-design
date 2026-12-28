import { create } from 'zustand';

// Null while the route or workspace is resolving. The initial wallet fallback is not an impression.
export const usePricingSurface = create<'plans' | 'wallet' | null>(() => null);
