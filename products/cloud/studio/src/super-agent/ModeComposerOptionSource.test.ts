import { describe, expect, it } from 'vitest';
import type { Model } from '../../../shared/gateway';
import { applyModeOptionPatch, buildModeContextTags, DEFAULT_MODE_COMPOSER_OPTIONS, designScenarioOptionsPatch, type ModeComposerOptions } from './ModeComposerControls';
import { findSuperAgentMode, type SuperAgentCreationModeId } from './ModeResourceShowcase';

function optionsFor(mode: SuperAgentCreationModeId, options = DEFAULT_MODE_COMPOSER_OPTIONS) {
  const tags = buildModeContextTags(findSuperAgentMode(mode)!, options, [], text => text);
  return Object.fromEntries(tags.map(tag => [tag.optionKey, [tag.source, tag.label]]));
}

describe('composer option sources', () => {
  it('distinguishes an untouched motion duration from confirming exactly the same duration', () => {
    expect(optionsFor('motion').motionDuration).toEqual(['default', '15s']);
    const confirmed = applyModeOptionPatch(DEFAULT_MODE_COMPOSER_OPTIONS, { motionDuration: '15s' }, ['motionDuration']);
    expect(optionsFor('motion', confirmed).motionDuration).toEqual(['explicit', '15s']);
    expect(optionsFor('motion', confirmed).motionFps).toEqual(['default', '30fps']);
  });

  it('keeps a chosen genre independent of the default game format and orientation', () => {
    const options = applyModeOptionPatch(DEFAULT_MODE_COMPOSER_OPTIONS, { gameGenre: 'shooter' }, ['mode', 'gameGenre']);
    expect(optionsFor('game', options)).toMatchObject({
      mode: ['explicit', 'Game'],
      gameGenre: ['explicit', 'Shooter'],
      gameOrientation: ['default', '9:16'],
      gamePlayableAd: ['default', 'Ad-revenue game'],
    });
    const viral = applyModeOptionPatch(options, { gamePlayableAd: false }, ['gamePlayableAd']);
    expect(optionsFor('game', viral).gamePlayableAd).toEqual(['explicit', 'Viral game']);
  });

  it('preserves only directly chosen fields when a design module supplies related defaults', () => {
    const selected = applyModeOptionPatch(DEFAULT_MODE_COMPOSER_OPTIONS, designScenarioOptionsPatch('mobile-app'), ['designScenario']);
    expect(optionsFor('design', selected)).toMatchObject({
      designScenario: ['explicit', 'Mobile App'],
      designViewport: ['default', 'Mobile'],
    });
    const deck = applyModeOptionPatch(selected, designScenarioOptionsPatch('deck'), ['designScenario']);
    const withoutNotes = applyModeOptionPatch(deck, { deckSpeakerNotes: false }, ['deckSpeakerNotes']);
    expect(optionsFor('design', withoutNotes).deckSpeakerNotes).toEqual(['explicit', 'Speaker notes: Off']);
    expect(optionsFor('design', withoutNotes)).not.toHaveProperty('designViewport');
  });

  it('keeps clone URLs and viewport options out of unrelated design requests', () => {
    const clone = applyModeOptionPatch(DEFAULT_MODE_COMPOSER_OPTIONS, {
      ...designScenarioOptionsPatch('web-clone'), webReferenceUrl: 'https://example.org/',
    }, ['webReferenceUrl']);
    expect(optionsFor('design', clone).webReferenceUrl).toEqual(['explicit', 'https://example.org/']);
    const prototype = applyModeOptionPatch(clone, designScenarioOptionsPatch('prototype'), ['designScenario']);
    const tags = optionsFor('design', prototype);
    expect(tags).not.toHaveProperty('webReferenceUrl');
    expect(tags).not.toHaveProperty('designViewport');
    expect(tags).not.toHaveProperty('designInteraction');
    expect(tags).toHaveProperty('designMotion');
  });

  it('keeps the effective auto model and its geometry neutral until each control is confirmed', () => {
    const model: Model = {
      id: 'test-image', modelId: 'test-image', provider: 'account', label: 'Fixture image', modality: 'image',
      mode: 'text-to-image', source: 'builtin', defaults: { aspect_ratio: '1:1', resolution: '1K' },
      generationOptions: {
        delivery: 'provider',
        fields: [
          { key: 'aspect_ratio', label: 'Aspect ratio', kind: 'choice', choices: [{ value: '1:1', label: '1:1' }] },
          { key: 'resolution', label: 'Resolution', kind: 'choice', choices: [{ value: '1K', label: '1K' }] },
        ],
      },
    };
    const summarize = (options: ModeComposerOptions) =>
      buildModeContextTags(findSuperAgentMode('design')!, options, [model], text => text)
        .filter(tag => tag.optionKey === 'imageModelId' || tag.optionKey?.startsWith('imageParams.'))
        .map(tag => [tag.optionKey, tag.source, tag.label]);
    expect(summarize(DEFAULT_MODE_COMPOSER_OPTIONS)).toEqual([
      ['imageModelId', 'default', 'Fixture image'],
      ['imageParams.aspect_ratio', 'default', '1:1'],
      ['imageParams.resolution', 'default', '1K'],
    ]);
    const ratio = applyModeOptionPatch(DEFAULT_MODE_COMPOSER_OPTIONS, {
      imageParams: { aspect_ratio: '1:1', resolution: '1K' },
    }, ['imageParams.aspect_ratio']);
    const auto = applyModeOptionPatch(ratio, { imageModelId: 'auto' }, ['imageModelId']);
    expect(summarize(auto)).toEqual([
      ['imageModelId', 'explicit', 'Auto'],
      ['imageParams.aspect_ratio', 'explicit', '1:1'],
      ['imageParams.resolution', 'default', '1K'],
    ]);
  });

  it('retains selected advanced fields beyond the first four media choices', () => {
    const imageParams = { aspect_ratio: '1:1', quality: 'high', num_images: 4, negative_prompt: 'no borders', seed: 42 };
    const explicit = Object.keys(imageParams).map(key => `imageParams.${key}`);
    const options = applyModeOptionPatch(DEFAULT_MODE_COMPOSER_OPTIONS, { imageParams }, explicit);
    const tags = buildModeContextTags(findSuperAgentMode('image')!, options, [], text => text);
    expect(tags.filter(tag => tag.source === 'explicit').map(tag => tag.optionKey).sort()).toEqual(explicit.sort());
  });

  it.each([
    ['website', { webReferenceUrl: 'https://example.com/source' }, 'webReferenceUrl'],
    ['coding', { codingFocus: 'general' }, 'codingFocus'],
    ['deck', { deckDensity: 'visual' }, 'deckDensity'],
    ['audio', { audioType: 'music' }, 'audioType'],
    ['research', { researchCitations: false }, 'researchCitations'],
    ['visualization', { vizLiveData: false }, 'vizLiveData'],
    ['media', { mediaSubMode: 'video' }, 'mediaSubMode'],
    ['image', { imageModelId: 'auto' }, 'imageModelId'],
    ['design', { designFormat: 'html', designScenario: 'webgl', webglInteraction: 'orbit' }, 'webglInteraction'],
    ['design', { designFormat: 'html', designScenario: 'document', docPaper: 'letter' }, 'docPaper'],
    ['design', { designFormat: 'html', designScenario: 'web-clone', cloneFidelity: 'faithful' }, 'cloneFidelity'],
    ['design', { designFormat: 'html', designScenario: 'live-artifact', liveDataView: 'kpi' }, 'liveDataView'],
  ] as const)('exposes only the confirmed %s setting %j as explicit', (mode, patch, field) => {
    const options = applyModeOptionPatch(DEFAULT_MODE_COMPOSER_OPTIONS, patch, [field]);
    const tags = buildModeContextTags(findSuperAgentMode(mode)!, options, [], text => text);
    expect(tags.filter(tag => tag.source === 'explicit').map(tag => tag.optionKey)).toEqual([field]);
  });

  it('tracks individual model parameters across sibling updates and restores defaults on reset', () => {
    const pick = (prev: ModeComposerOptions, imageParams: Record<string, unknown>, explicitKeys: string[]) =>
      applyModeOptionPatch(prev, { imageParams }, explicitKeys);
    const ratio = pick(DEFAULT_MODE_COMPOSER_OPTIONS, { aspect_ratio: '1:1', seed: 42 }, ['imageParams.aspect_ratio']);
    expect(optionsFor('design', ratio)['imageParams.aspect_ratio']).toEqual(['explicit', '1:1']);
    expect(optionsFor('design', ratio)['imageParams.seed']?.[0]).toBe('default');
    const both = pick(ratio, { aspect_ratio: '1:1', seed: 42 }, ['imageParams.seed']);
    expect(optionsFor('design', both)['imageParams.seed']?.[0]).toBe('explicit');
    const cleared = pick(both, {}, []);
    expect(cleared.explicitOptionKeys).toEqual([]);
    expect(optionsFor('design', cleared)['imageParams.aspect_ratio']).toBeUndefined();
    expect(optionsFor('design', cleared)['imageParams.seed']).toBeUndefined();
  });
});
