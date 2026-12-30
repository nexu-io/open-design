import { type AssetReferenceRole } from '../../../shared/asset-library';
import { type AssetDraft } from './AssetComposer';

export const mergeDraftReference = (
  current: AssetDraft['references'],
  item: AssetDraft['references'][number],
  targetRole: AssetReferenceRole | undefined,
  attachLimit: number,
): AssetDraft['references'] => {
  if (targetRole === 'first_frame' || targetRole === 'last_frame') {
    const tagged = { ...item, reference: { assetId: item.reference.assetId, versionId: item.reference.versionId, role: targetRole } };
    const existingFirst = current.find(r => r.reference.role === 'first_frame') ?? current.find(r => r.reference.role !== 'last_frame');
    const existingLast = current.find(r => r.reference.role === 'last_frame');
    const nextFirst = targetRole === 'first_frame'
      ? tagged
      : existingFirst
        ? { ...existingFirst, reference: { assetId: existingFirst.reference.assetId, versionId: existingFirst.reference.versionId, role: 'first_frame' as const } }
        : undefined;
    const nextLast = targetRole === 'last_frame' ? tagged : existingLast;
    return [...(nextFirst ? [nextFirst] : []), ...(nextLast ? [nextLast] : [])].slice(0, attachLimit);
  }
  const tagged = targetRole === 'reference'
    ? { ...item, reference: { assetId: item.reference.assetId, versionId: item.reference.versionId, role: 'reference' as const } }
    : item;
  if (current.some(existing => existing.reference.assetId === tagged.reference.assetId && existing.reference.versionId === tagged.reference.versionId)) return current;
  if (current.length >= attachLimit) return current;
  return [...current, tagged];
};

export function openVideoFrameSlots(live: Pick<AssetDraft, 'references'> & { attachLimit: number }, supportsEndFrame: boolean) {
  const hasFirst = live.references.some(r => r.reference.role === 'first_frame' || r.reference.role !== 'last_frame');
  const hasLast = live.references.some(r => r.reference.role === 'last_frame');
  const occupied = (hasFirst ? 1 : 0) + (hasLast ? 1 : 0);
  const remaining = Math.max(0, live.attachLimit - occupied);
  const open: AssetReferenceRole[] = [
    ...(!hasFirst ? ['first_frame' as const] : []),
    ...(supportsEndFrame && !hasLast ? ['last_frame' as const] : []),
  ];
  return open.slice(0, remaining);
}
