import { describe, expect, it } from 'vitest';

import {
  buildHomeMediaComposer,
  metadataForHomeMediaComposer,
} from '../src/components/home-hero/media-surfaces';
import {
  IMAGE_MODELS,
  VIDEO_MODELS,
  withoutManagedCloudMedia,
} from '../src/media/models';

describe('Home image composer metadata', () => {
  it('persists the default Vela model into project metadata', () => {
    const composer = buildHomeMediaComposer('image', []);

    expect(metadataForHomeMediaComposer('image', composer.inputs, [])).toEqual({
      kind: 'image',
      imageModel: 'vela/gpt-image-2',
    });
  });

  it('preserves an explicitly selected OpenAI BYOK model', () => {
    const composer = buildHomeMediaComposer('image', [], { model: 'gpt-image-2' });

    expect(metadataForHomeMediaComposer('image', composer.inputs, [])).toEqual({
      kind: 'image',
      imageModel: 'gpt-image-2',
    });
  });

  it('offers 1K and 2K resolution options aligned with Cloud capabilities', () => {
    const composer = buildHomeMediaComposer('image', []);
    const resField = composer.fields.find((field) => field.name === 'resolution');
    expect(resField?.type).toBe('select');
    expect(resField?.options).toEqual(['1k', '2k']);
    expect(composer.inputs.resolution).toBe('2k');
  });
});

describe('Home media composer with managed cloud turned off (#9729)', () => {
  const imageModels = withoutManagedCloudMedia(IMAGE_MODELS, true);
  const videoModels = withoutManagedCloudMedia(VIDEO_MODELS, true);

  it('never offers or defaults to a managed model', () => {
    const image = buildHomeMediaComposer('image', [], {}, [], { imageModels, videoModels });
    const imageField = image.fields.find((field) => field.name === 'model');
    expect(imageField?.options?.some((id) => id.startsWith('vela/'))).toBe(false);
    expect(String(image.inputs.model)).not.toMatch(/^vela\//);
    expect(imageModels.some((model) => model.id === image.inputs.model)).toBe(true);

    const video = buildHomeMediaComposer('video', [], {}, [], { imageModels, videoModels });
    const videoField = video.fields.find((field) => field.name === 'model');
    expect(videoField?.options?.some((id) => id.startsWith('vela/'))).toBe(false);
  });

  it('replaces a restored managed selection with an offered model', () => {
    const composer = buildHomeMediaComposer('image', [], { model: 'vela/seedream-5.5' }, [], { imageModels, videoModels });
    expect(String(composer.inputs.model)).not.toMatch(/^vela\//);
    expect(metadataForHomeMediaComposer('image', composer.inputs, [])).toMatchObject({
      imageModel: composer.inputs.model,
    });
  });
});
