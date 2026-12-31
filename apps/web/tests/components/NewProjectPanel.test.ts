import { describe, expect, it } from 'vitest';

import { supportedModels } from '../../src/components/NewProjectPanel';
import { AUDIO_MODELS_BY_KIND, IMAGE_MODELS, VIDEO_MODELS } from '../../src/media/models';

describe('NewProjectPanel image provider visibility', () => {
  it('offers PixelDojo for generation and reference images without changing defaults', () => {
    for (const surface of ['image', 'video'] as const) {
      const models = supportedModels(surface, surface === 'image' ? IMAGE_MODELS : VIDEO_MODELS);
      const routes = models.filter((model) => model.provider === 'pixeldojo');
      expect(routes.map((model) => model.id)).toEqual(['pixeldojo/p-' + surface]);
      expect(routes[0]?.default).toBeFalsy();
      expect(routes[0]?.caps).toEqual(surface === 'image' ? ['t2i', 'i2i'] : ['t2v', 'i2v']);
    }
  });

  it('shows Vela image models without exposing Codex image models', () => {
    const imageModels = supportedModels('image', IMAGE_MODELS);
    expect(imageModels.some((model) => model.provider === 'vela')).toBe(true);
    expect(imageModels.map((model) => String(model.provider))).not.toContain('codex');
  });

  it('shows Nano Banana in supported image models', () => {
    const models = supportedModels('image', IMAGE_MODELS);
    expect(models.some((model) => model.provider === 'nanobanana')).toBe(true);
    expect(models.some((model) => model.id === 'gemini-3.1-flash-image-preview')).toBe(true);
  });

  it('shows ElevenLabs speech models in supported audio models', () => {
    const models = supportedModels('audio', AUDIO_MODELS_BY_KIND.speech);
    expect(models.some((model) => model.provider === 'elevenlabs')).toBe(true);
    expect(models.some((model) => model.id === 'elevenlabs-v3')).toBe(true);
  });

  it('shows ElevenLabs sound effects models in supported audio models', () => {
    const models = supportedModels('audio', AUDIO_MODELS_BY_KIND.sfx);
    expect(models.some((model) => model.id === 'elevenlabs-sfx')).toBe(true);
  });

  it('shows OpenRouter in supported image models', () => {
    const models = supportedModels('image', IMAGE_MODELS);
    expect(models.some((model) => model.provider === 'openrouter')).toBe(true);
  });

  it('shows OpenRouter in supported video models', () => {
    const models = supportedModels('video', VIDEO_MODELS);
    expect(models.some((model) => model.provider === 'openrouter')).toBe(true);
  });
});
