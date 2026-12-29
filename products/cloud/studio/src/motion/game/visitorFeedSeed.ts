import { readStorage, writeStorage } from '../../gameHostBoundary/storage';

const FEED_SEED_SESSION_KEY = 'om.game-feed.seed.v1';

export function createVisitorFeedSeed(): string {
  try {
    const existing = readStorage('session', FEED_SEED_SESSION_KEY)?.trim();
    if (existing) return existing;
  } catch {
    // fail-open: The session seed may be unavailable.
  }
  let generated = '';
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      generated = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    }
  } catch {
    // fail-open: Fall back to Math.random below.
  }
  if (!generated) {
    generated = `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
  }
  try {
    writeStorage('session', FEED_SEED_SESSION_KEY, generated);
  } catch {
    // fail-open: Ignore quota/sandbox failures.
  }
  return generated;
}
