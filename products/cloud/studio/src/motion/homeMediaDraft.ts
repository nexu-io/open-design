import type { AssetDraft } from './AssetComposer';

// Only assign slots when a pair fits. A lone end frame keeps its position,
// and an oversized selection remains editable in the normal reference tray.
export function asFramePair(items: AssetDraft['references']): AssetDraft['references'] {
  if (items.length !== 2) return items;
  const [a, b] = items;
  const reversed = a.reference.role === 'last_frame' || b.reference.role === 'first_frame';
  const [first, last] = reversed ? [b, a] : [a, b];
  if (!reversed && first.reference.role === 'first_frame' && last.reference.role === 'last_frame') return items;
  return [
    { ...first, reference: { ...first.reference, role: 'first_frame' } },
    { ...last, reference: { ...last.reference, role: 'last_frame' } },
  ];
}
