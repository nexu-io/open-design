/**
 * Deterministic 53-bit double-FNV-1a integer hash (exact JS safe integer).
 * Emitted as sorted delta-encoded numeric literals at build time for zero-bloat
 * `isKnownMessage()` lookups without embedding 7,600+ source strings or
 * alphanumeric tokens in the entry bundle.
 */
export function hashMessageKey(key: string): number {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < key.length; i++) {
    const code = key.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code;
    h2 = Math.imul(h2, 0x85ebca6b);
    h2 = (h2 << 13) | (h2 >>> 19);
  }
  return (h1 >>> 0) * 0x200000 + (h2 & 0x1fffff);
}
