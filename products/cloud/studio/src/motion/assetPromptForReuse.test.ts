import { expect, it } from 'vitest';
import { buildCapabilityPrompt } from '../../../shared/capability-registry';
import { imageFeaturePrompt } from '../../../shared/image-features';
import { videoFeaturePrompt } from '../../../shared/video-features';
import { assetPromptForReuse, extractPresetOptionsFromPrompt } from './assetPromptForReuse';

it('extracts preset choices from expanded capability prompts when capabilityOptions is absent', () => {
  const multiShot = buildCapabilityPrompt('multi-shot', 'A courier crosses a bridge.', { shots: '4', style: 'match' });
  expect(extractPresetOptionsFromPrompt(multiShot, 'video')).toEqual({ shots: '4', style: 'match' });
  const relight = buildCapabilityPrompt('relight', 'Keep logo sharp.', { direction: 'back', temperature: 'cool', mood: 'neon' });
  expect(extractPresetOptionsFromPrompt(relight, 'image')).toEqual({ direction: 'back', temperature: 'cool', mood: 'neon' });
});

it('extracts the Chinese supplement from legacy cutout prompts, including already stacked prompts', () => {
  const note = '保留发丝和玻璃边缘。\n保留原本的阴影。';
  const submitted = imageFeaturePrompt('remove-background', note);
  expect(assetPromptForReuse(submitted, 'image')).toBe(note);
  expect(assetPromptForReuse(imageFeaturePrompt('remove-background', submitted), 'image')).toBe(note);
});

it('unwraps capability-registry prefixes for cutout, blend, relight, multi-shot, camera control, and native audio', () => {
  const note = 'Keep the rim glow subtle.';
  expect(assetPromptForReuse(buildCapabilityPrompt('remove-background', note), 'image')).toBe(note);
  expect(assetPromptForReuse(buildCapabilityPrompt('remove-background', ''), 'image')).toBe('');
  expect(assetPromptForReuse(buildCapabilityPrompt('image-blend', note), 'image')).toBe(note);
  expect(assetPromptForReuse(buildCapabilityPrompt('relight', note, { direction: 'back', temperature: 'cool', mood: 'neon' }), 'image')).toBe(note);
  expect(assetPromptForReuse(buildCapabilityPrompt('multi-shot', 'An astronaut crosses a ridge.', { shots: '4', style: 'match' }), 'video')).toBe('An astronaut crosses a ridge.');
  expect(assetPromptForReuse(buildCapabilityPrompt('camera-control', 'A vintage camera.', { movement: 'orbit', pace: 'slow' }), 'video')).toBe('A vintage camera.');
  expect(assetPromptForReuse(buildCapabilityPrompt('native-audio', 'Rain on tin roof.', { audioStyle: 'ambience' }), 'video')).toBe('Rain on tin roof.');
});

it('restores an empty supplement for both optional image features', () => {
  expect(assetPromptForReuse(imageFeaturePrompt('remove-background', ''), 'image')).toBe('');
  expect(assetPromptForReuse(imageFeaturePrompt('relight', '', { direction: 'back', temperature: 'cool', mood: 'neon' }), 'image')).toBe('');
});

it('unwraps a legacy prompt composed in multiple feature scenes of the same modality', () => {
  const note = '让角色走进夜市。';
  const character = 'Keep the character from the reference images consistent: the same face, hairstyle, body shape, skin tone, outfit and distinguishing features. ' + note;
  const relight = imageFeaturePrompt('relight', character, { direction: 'right', temperature: 'neutral', mood: 'moonlight' });
  expect(assetPromptForReuse(character, 'image')).toBe(note);
  expect(assetPromptForReuse(relight, 'image')).toBe(note);
});

it('preserves ordinary prompts, near matches, and instructions embedded in the description', () => {
  const ordinary = 'Camera direction: pan across a lake. Scene: a bird takes flight.';
  const wrapped = videoFeaturePrompt('camera-control', ordinary, { movement: 'pan', pace: 'dynamic' });
  expect(assetPromptForReuse(ordinary, 'video')).toBe(ordinary);
  expect(assetPromptForReuse(wrapped, 'video')).toBe(ordinary);
  expect(assetPromptForReuse(wrapped, 'audio')).toBe(wrapped);
  expect(assetPromptForReuse(`Hold on the title card. ${wrapped}`, 'video')).toBe(`Hold on the title card. ${wrapped}`);
});
