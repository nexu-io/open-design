import { act } from 'react';
import { vi } from 'vitest';
import type { LibraryAsset } from '../../../shared/asset-library';

export function fixture(id: string): LibraryAsset {
  return { id, name: `Picture ${id}`, modality: 'image', createdAt: 1, updatedAt: 1, currentVersionId: `${id}-v1`, versions: [{ id: `${id}-v1`, createdAt: 1, source: 'upload', filename: `${id}.png`, mimeType: 'image/png', bytes: 1024, sha256: id, references: [] }] };
}
export function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

export function prepareGalleryVideos(records: Map<string, LibraryAsset>) {
  for (const asset of records.values()) {
    asset.modality = 'video';
    Object.assign(asset.versions[0], { filename: `${asset.id}.mp4`, mimeType: 'video/mp4', duration: 10 });
  }
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  return { pause, play };
}

export async function hoverCard(card: HTMLElement, pointerType = 'mouse') {
  await act(async () => card.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType })));
}
