import { act } from 'react';
import { type Root } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { AssetsPage } from './AssetsPage';
import { uploadLibraryAsset } from './assetClient';
import { fixture } from './assetPageFixtures';

import type { ComponentProps } from 'react';
import type { AssetComposer } from './AssetComposer';
interface FrameUploadContext {
  root: Root;
  container: HTMLDivElement;
  flush: () => Promise<void>;
  layout: 'sidebar' | 'dock' | undefined;
  uploadReference: (role: 'first_frame' | 'last_frame') => void;
  uploadFiles: NonNullable<ComponentProps<typeof AssetComposer>['onUploadFiles']>;
}

export function registerFrameUploadCases(context: () => FrameUploadContext) {
  it('routes home video uploads to their requested frame slots even when the end frame is picked first', async () => {
    const { root, container, flush } = context();
    const { mediaEditorDestination } = await import('./creativeStudios');
    const model = {
      id: 'opendesign:magi-2', provider: 'opendesign', modelId: 'magi-2', label: 'Magi-2',
      modality: 'video' as const, mode: 'text-to-video', source: 'live' as const, maxInputImages: 2,
    };
    const catalog = { models: [model], status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] } };
    const remember = vi.fn();
    await act(async () => root.render(<AssetsPage active studio={{
      destination: mediaEditorDestination('image-to-video', model.id),
      catalog: { catalog, failed: false, retry: vi.fn() }, remember, chooseModel: vi.fn(),
      homeMediaControls: { mode: 'Video generation', feature: 'First & end frames', scrollRef: { current: null } },
    }} />));
    await flush();
    expect(context().layout).toBe('dock');
    const input = container.querySelector<HTMLInputElement>('input[data-reference-upload="true"]')!;
    for (const role of ['last_frame', 'first_frame'] as const) {
      context().uploadReference(role);
      expect(input.multiple).toBe(false);
      vi.mocked(uploadLibraryAsset).mockResolvedValueOnce(fixture(role));
      const file = new File(['image'], role + '.png', { type: 'image/png' });
      Object.defineProperty(input, 'files', { configurable: true, value: [file] });
      await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
      await flush();
    }
    expect(remember.mock.lastCall?.[0].references).toMatchObject([
      { reference: { assetId: 'first_frame', role: 'first_frame' } },
      { reference: { assetId: 'last_frame', role: 'last_frame' } },
    ]);
  });

  it('assigns first_frame and last_frame roles for dropped/pasted files in video frames mode and rejects extras', async () => {
    const { root, flush } = context();
    const { mediaEditorDestination } = await import('./creativeStudios');
    const dualFrameVideo = {
      id: 'opendesign:seedance-2.5', provider: 'opendesign', modelId: 'seedance-2.5',
      label: 'Seedance 2.5', modality: 'video' as const, mode: 'image-to-video', source: 'live' as const,
      supportsImageReference: true, maxInputImages: 4,
      capabilities: { video: { firstFrame: true, lastFrame: true, referenceImages: true, maxReferenceImages: 4 } },
    };
    const remember = vi.fn();
    const studio = {
      destination: mediaEditorDestination('image-to-video', dualFrameVideo.id),
      catalog: {
        catalog: { models: [dualFrameVideo], status: { routes: {}, providers: [{ id: 'opendesign', label: 'OpenDesign Cloud', available: true }] } },
        failed: false, retry: vi.fn(),
      },
      remember,
      chooseModel: vi.fn(),
    };

    await act(async () => root.render(<AssetsPage active studio={studio} />)); await flush();
    const frameA = { ...fixture('frame-a'), name: 'Frame A' };
    const frameB = { ...fixture('frame-b'), name: 'Frame B' };
    vi.mocked(uploadLibraryAsset).mockResolvedValueOnce(frameA).mockResolvedValueOnce(frameB);

    // Drop 3 images into frames mode: assigns first_frame + last_frame and skips the 3rd with a toast.
    await act(async () => {
      context().uploadFiles([
        new File(['a'], 'a.png', { type: 'image/png' }),
        new File(['b'], 'b.png', { type: 'image/png' }),
        new File(['c'], 'c.png', { type: 'image/png' }),
      ], 'drop', { mode: 'frames', supportsEndFrame: true });
    });
    await flush();

    expect(uploadLibraryAsset).toHaveBeenCalledTimes(2);
    expect(remember.mock.lastCall?.[0].references).toEqual([
      { name: frameA.name, reference: { assetId: frameA.id, versionId: frameA.currentVersionId, role: 'first_frame' } },
      { name: frameB.name, reference: { assetId: frameB.id, versionId: frameB.currentVersionId, role: 'last_frame' } },
    ]);
    expect(document.body.textContent).toContain('Reference limit reached.');

    // Pasting another image once both frame slots are filled does not upload a 3rd file.
    await act(async () => {
      context().uploadFiles([new File(['d'], 'd.png', { type: 'image/png' })], 'paste', { mode: 'frames', supportsEndFrame: true });
    });
    await flush();
    expect(uploadLibraryAsset).toHaveBeenCalledTimes(2);
  });

}
