import deltas from 'virtual:game-locale/known';
import { hashMessageKey } from '../../../../shared/message-key.ts';

let known: Set<number> | undefined;

export function isKnownMessage(key: string) {
  if (!known) {
    known = new Set();
    let hash = 0;
    for (const delta of deltas) {
      hash += delta;
      known.add(hash);
    }
  }
  return known.has(hashMessageKey(key));
}
