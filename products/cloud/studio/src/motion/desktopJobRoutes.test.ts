// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import { findMediaStudio, studioScenes } from '../../../shared/studio-catalog';
import { desktopJobScene } from './mediaJobReporter';
import { readWorkspacePage } from './workspacePageRouting';

// Changes to this list require coordination with desktop and gateway document policies.
const paths = [
  '/create/text-to-image', '/create/image-edit', '/create/remove-background', '/create/image-blend', '/create/relight',
  '/create/text-to-video', '/create/image-to-video', '/create/video-camera-control', '/create/video-multi-shot',
  '/design/text-to-image', '/design/image-edit', '/design/remove-background', '/design/image-blend', '/design/relight',
  '/cinema/text-to-video', '/cinema/image-to-video', '/cinema/video-camera-control', '/cinema/video-multi-shot',
];

it('keeps desktop job paths aligned with the media catalog and both Studio mounts', () => {
  const catalog = [
    ...studioScenes.filter(scene => scene.modality === 'image' || scene.modality === 'video').map(scene => '/create/' + scene.id),
    ...['design', 'cinema'].flatMap(id => findMediaStudio(id)!.scenes.map(scene => '/' + id + '/' + scene)),
  ];
  expect(catalog.sort()).toEqual([...paths].sort());
  for (const prefix of ['', '/studio']) {
    if (prefix) document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta({
      origin: location.origin, pagePrefix: prefix, apiPrefix: '/studio/_api/site', authPrefix: '/studio/_api/game', assetPrefix: '/studio',
    }));
    resetPublicBaseCache();
    try {
      for (const path of paths) {
        const id = path.split('/')[2];
        expect(desktopJobScene(prefix + path)).toBe(id);
        const modality = studioScenes.find(scene => scene.id === id)!.modality;
        expect(readWorkspacePage('', '', prefix + path), prefix + path).toMatchObject({
          notFound: false,
          studio: { studio: { surface: 'media', id: modality === 'image' ? 'design' : 'cinema' }, scene: { id, modality } },
        });
      }
      for (const path of ['/assets', '/sound/music', '/create/character', '/create/image-edit/', '/cinema/relight', '/design/text-to-video']) {
        expect(desktopJobScene(prefix + path)).toBeUndefined();
      }
      expect(desktopJobScene((prefix ? '' : '/studio') + '/create/text-to-image')).toBeUndefined();
    } finally {
      document.querySelector('meta[name="od-public-base"]')?.remove();
      resetPublicBaseCache();
    }
  }
});
