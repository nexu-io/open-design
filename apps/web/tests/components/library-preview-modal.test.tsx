// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { LibraryAsset } from '@open-design/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { LibraryPreviewModal } from '../../src/components/LibraryPreviewModal';
import { libraryAssetThumbnailUrl } from '../../src/providers/registry';

const asset: LibraryAsset = {
  id: 'png', kind: 'image', storage: 'owned', mime: 'image/png',
  width: 1024, height: 1024, size: 2260000,
  sourceTitle: 'PNG fixture', contentHash: 'fixture',
  capturedAt: 0, archivedDate: '2026-12-08', createdAt: 0, updatedAt: 0,
  tags: [], sources: [],
};
const props = { hasPrev: false, hasNext: false, onPrev() {}, onNext() {}, onClose() {}, onDelete() {} };

describe('Library image detail preview', () => {
  afterEach(cleanup);

  it('keeps a loaded thumbnail visible until the high-priority full image loads', () => {
    const { rerender } = render(<LibraryPreviewModal asset={asset} {...props} />);
    const raw = document.querySelector<HTMLImageElement>('img[src="/api/library/assets/png/raw"]')!;
    const thumb = document.querySelector<HTMLImageElement>('img[src="/api/library/assets/png/raw?thumbnail=1"]')!;
    expect(raw).toBeTruthy();
    expect(thumb).toBeTruthy();
    expect(raw.style.visibility).toBe('hidden');
    expect(raw.getAttribute('fetchpriority')).toBe('high');
    expect(screen.getByRole('status')).toHaveTextContent('Loading');
    fireEvent.load(thumb);
    expect(thumb.style.visibility).toBe('visible');
    expect(raw.style.visibility).toBe('hidden');
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.load(raw);
    expect(raw.style.visibility).toBe('visible');
    expect(thumb.isConnected).toBe(false);
    expect(screen.getByRole('link', { name: 'Download' }).getAttribute('href')).toBe('/api/library/assets/png/raw');

    rerender(<LibraryPreviewModal asset={{ ...asset, id: 'other' }} {...props} />);
    const next = document.querySelector<HTMLImageElement>('img[src="/api/library/assets/other/raw"]')!;
    expect(next.style.visibility).toBe('hidden');
    expect(screen.getByRole('status')).toHaveTextContent('Loading');
  });

  it('does not issue a second request for images that are already small or unsupported', () => {
    expect(libraryAssetThumbnailUrl({ ...asset, width: 256, height: 256 })).toBe('/api/library/assets/png/raw');
    expect(libraryAssetThumbnailUrl({ ...asset, mime: 'image/svg+xml' })).toBe('/api/library/assets/png/raw');
  });

  it('does not show broken image elements when both thumbnail and original fail', () => {
    render(<LibraryPreviewModal asset={asset} {...props} />);
    const raw = document.querySelector<HTMLImageElement>('img[src="/api/library/assets/png/raw"]')!;
    const thumb = document.querySelector<HTMLImageElement>('img[src="/api/library/assets/png/raw?thumbnail=1"]')!;
    fireEvent.error(thumb);
    fireEvent.error(raw);
    expect(raw.style.visibility).toBe('hidden');
    expect(thumb.style.visibility).toBe('hidden');
    expect(screen.getByRole('status')).toHaveTextContent('Preview unavailable');
  });

  it('still reveals the original if the thumbnail fails', () => {
    render(<LibraryPreviewModal asset={asset} {...props} />);
    const raw = document.querySelector<HTMLImageElement>('img[src="/api/library/assets/png/raw"]')!;
    const thumb = document.querySelector<HTMLImageElement>('img[src="/api/library/assets/png/raw?thumbnail=1"]')!;
    fireEvent.error(thumb);
    expect(screen.getByRole('status')).toHaveTextContent('Loading');
    fireEvent.load(raw);
    expect(raw.style.visibility).toBe('visible');
    expect(thumb.isConnected).toBe(false);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
